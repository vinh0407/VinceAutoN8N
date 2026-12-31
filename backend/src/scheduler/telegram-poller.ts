import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { globalWorkflowStore } from '../storage/store.js';
import { globalCloudBackup } from '../storage/cloud-backup.js';
import { globalMMOVault } from '../storage/mmo-vault.js';
import { globalAntigravityBot } from './antigravity-bot.js';
import { WorkflowRunner } from '../engine/runner.js';
import { IWorkflow, INode } from '../engine/types.js';
import { AIWorkflowBuilder } from '../ai/workflow-builder.js';
import { globalAIRouter } from '../ai/router.js';

/**
 * TelegramPollingManager
 * ----------------------
 * Keeps every *published* (active) workflow that contains a Telegram bot
 * listening 24/7 via Telegram long-polling (getUpdates). This works on any
 * host (localhost, Render, VPS) without needing a public webhook URL, and
 * restarts automatically whenever the backend boots, because the "active"
 * flag is persisted in workflows.json.
 *
 * Any Telegram user who messages the bot triggers the workflow; the payload
 * exposes chatId / text / sender so the reply goes back to that same user.
 */

interface PollerState {
  token: string;
  workflowIds: string[];
  offset: number;
  running: boolean;
  controller?: AbortController;
}

const TRIGGER_TYPES = new Set(['trigger.chat', 'trigger.appEvent', 'trigger.telegram', 'trigger.webhook']);

function isTelegramTrigger(node: INode, wf: IWorkflow): boolean {
  if (node.disabled || !node.type?.startsWith('trigger.')) return false;
  const type = node.type.toLowerCase();
  const name = (node.name || '').toLowerCase();
  const app = String(node.parameters?.app || '').toLowerCase();
  if (type.includes('telegram') || name.includes('telegram') || app.includes('telegram')) return true;
  // Generic chat/webhook trigger counts if the workflow replies through a Telegram node
  const hasTelegramAction = wf.nodes.some((n) => !n.disabled && n.type?.toLowerCase().includes('telegram') && !n.type.startsWith('trigger.'));
  return TRIGGER_TYPES.has(node.type) && node.type !== 'trigger.webhook' && hasTelegramAction;
}

function resolveEnvTokenExpression(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (!trimmed.includes('{{')) return trimmed;
  const creds = globalWorkflowStore.getCredentials() || {};
  const matches = trimmed.matchAll(/\$env\.([A-Z0-9_]+)/g);
  for (const m of matches) {
    const key = m[1];
    const val = String(creds[key] || process.env[key] || '').trim();
    if (val) return val;
  }
  return '';
}

function resolveBotToken(wf: IWorkflow, trigger: INode): string {
  const fromTrigger = resolveEnvTokenExpression(trigger.parameters?.botToken);
  if (fromTrigger) return fromTrigger;
  for (const n of wf.nodes) {
    if (
      n.type?.toLowerCase().includes('telegram') ||
      n.name?.toLowerCase().includes('telegram') ||
      String(n.parameters?.app || '').toLowerCase().includes('telegram')
    ) {
      const candidate = resolveEnvTokenExpression(n.parameters?.botToken);
      if (candidate) return candidate;
    }
  }
  const creds = globalWorkflowStore.getCredentials() || {};
  return String(creds.TELEGRAM_BOT_TOKEN || process.env.TELEGRAM_BOT_TOKEN || '').trim();
}

export class TelegramPollingManager {
  private pollers: Map<string, PollerState> = new Map();
  private webhookTokens: Map<string, { token: string; workflowIds: string[] }> = new Map();
  private recentEvents: string[] = [];
  private processedUpdates: Set<number> = new Set();
  private pendingActions = new Map<string, { type: 'edit' | 'replace' | 'create' | 'code'; workflowId?: string; expiresAt: number }>();
  private lastLinkContext = new Map<string, { sheetId?: string; videoUrl?: string; platform?: string; instruction: string }>();

  private record(msg: string) {
    const line = `[${new Date().toISOString()}] ${msg}`;
    this.recentEvents.unshift(line);
    if (this.recentEvents.length > 20) this.recentEvents.length = 20;
    console.log(msg);
  }

  start() {
    this.refresh();
  }

  /** Re-scan active workflows and (re)start/stop pollers as needed. */
  refresh() {
    if (String(process.env.DISABLE_TELEGRAM_POLLER || '').toLowerCase() === 'true') {
      console.log('[TelegramPoller] Disabled via DISABLE_TELEGRAM_POLLER=true (standby failover mode).');
      return;
    }
    const wanted = new Map<string, string[]>(); // token -> workflowIds

    for (const wf of globalWorkflowStore.getWorkflows()) {
      if (!wf.active) continue;
      const trigger = wf.nodes.find((n) => isTelegramTrigger(n, wf));
      if (!trigger) continue;
      const token = resolveBotToken(wf, trigger);
      if (!token) {
        console.warn(`[TelegramPoller] Workflow "${wf.name}" is published but has no Bot Token configured.`);
        continue;
      }
      const list = wanted.get(token) || [];
      list.push(wf.id);
      wanted.set(token, list);
    }

    // Also auto-listen on all configured dedicated MMO & Video AI bots (4-bot architecture)
    const creds = globalWorkflowStore.getCredentials() || {};
    const onlyKeysRaw = String(process.env.LOCAL_ONLY_BOT_KEYS || '').trim();
    if (onlyKeysRaw) {
      wanted.clear();
      for (const k of onlyKeysRaw.split(',').map((s) => s.trim()).filter(Boolean)) {
        const tok = String(creds[k] || process.env[k] || '').trim();
        if (tok && tok.includes(':')) wanted.set(tok, []);
      }
    } else {
      const excludeKeys = new Set(
        String(process.env.EXCLUDE_BOT_KEYS || '')
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      );
      const dedicatedEnvKeys = [
        'ANTIGRAVITY_BOT_TOKEN',
        'CHINA_VIDEO_BOT_TOKEN',
        'AFF_MEO_BOT_TOKEN',
        'CATNAI_BOT_TOKEN',
        'SHOPEE_TELEGRAM_BOT_TOKEN',
        'FLASH_SALE_TELEGRAM_BOT_TOKEN',
        'VIDEO_AI_TELEGRAM_BOT_TOKEN',
        'MMO_ADMIN_TELEGRAM_BOT_TOKEN',
      ].filter((k) => !excludeKeys.has(k));
      for (const envKey of dedicatedEnvKeys) {
        const tok = String(creds[envKey] || process.env[envKey] || '').trim();
        if (tok && tok.includes(':') && !wanted.has(tok)) {
          wanted.set(tok, []);
        }
      }
    }

    // Stop pollers no longer needed
    for (const [token, state] of this.pollers) {
      if (!wanted.has(token)) {
        state.running = false;
        state.controller?.abort();
        this.pollers.delete(token);
        console.log(`[TelegramPoller] Stopped bot ${token.split(':')[0]}`);
      }
    }

    // Start / update pollers or webhook (webhook on Render HTTPS wakes server even when browser is closed & Render sleeps)
    const publicHttpsUrl = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
    const useWebhook = publicHttpsUrl.startsWith('https://');

    for (const [token, workflowIds] of wanted) {
      const botId = token.split(':')[0];
      this.webhookTokens.set(botId, { token, workflowIds });
      if (useWebhook) {
        // Register per-bot Telegram webhook so Telegram wakes Render 24/7 even when laptop is OFF!
        const webhookUrl = `${publicHttpsUrl}/webhook/telegram/${botId}`;
        axios
          .post(`https://api.telegram.org/bot${token}/setWebhook`, {
            url: webhookUrl,
            allowed_updates: ['message', 'edited_message', 'channel_post', 'callback_query'],
          })
          .then(() => this.record(`[TelegramWebhook] Registered ${webhookUrl} for bot ${botId} (${workflowIds.length} workflow)`))
          .catch((err) => this.record(`[TelegramWebhook] setWebhook error: ${err.response?.data?.description || err.message}`));
        continue;
      }

      const existing = this.pollers.get(token);
      if (existing) {
        existing.workflowIds = workflowIds;
        continue;
      }
      const state: PollerState = { token, workflowIds, offset: 0, running: true };
      this.pollers.set(token, state);
      // Clear any stale Render webhook before long-polling so local PC bot receives updates reliably
      axios
        .post(`https://api.telegram.org/bot${token}/deleteWebhook`, { drop_pending_updates: false }, { timeout: 10000 })
        .catch(() => undefined)
        .finally(() => {
          this.loop(state).catch((err) => console.error('[TelegramPoller] loop crashed:', err?.message));
        });
    }
  }

  /** Handle an incoming Telegram Webhook update (used on Render HTTPS 24/7 when laptop is OFF). */
  async handleWebhookUpdate(update: any, botId?: string) {
    let entry = botId ? this.webhookTokens.get(botId) : undefined;
    if (!entry) {
      // Fallback: match first registered webhook token or resolve from active workflows
      entry = Array.from(this.webhookTokens.values())[0];
    }
    if (!entry) {
      const activeTelegramWfs = globalWorkflowStore
        .getWorkflows()
        .filter((wf) => wf.active && wf.nodes.some((n) => isTelegramTrigger(n, wf)));
      for (const wf of activeTelegramWfs) {
        const trigger = wf.nodes.find((n) => isTelegramTrigger(n, wf));
        const tok = trigger ? resolveBotToken(wf, trigger) : '';
        if (tok && (!botId || tok.startsWith(`${botId}:`))) {
          entry = { token: tok, workflowIds: activeTelegramWfs.map((w) => w.id) };
          break;
        }
      }
    }
    if (!entry?.token) {
      console.warn(`[TelegramWebhook] No matching bot token found for botId=${botId || 'default'}`);
      return;
    }
    const previewTxt = String(update?.callback_query?.data || update?.message?.text || update?.message?.caption || '[media]').slice(0, 60);
    console.log(`[TelegramWebhook] Incoming bot=${botId || entry.token.split(':')[0]} chat=${update?.message?.chat?.id || update?.callback_query?.message?.chat?.id || '?'} text="${previewTxt}"`);
    await this.dispatch(
      { token: entry.token, workflowIds: entry.workflowIds, offset: 0, running: true },
      update
    );
  }

  getStatus() {
    return Array.from(this.pollers.values()).map((p) => ({
      botId: p.token.split(':')[0],
      workflowIds: p.workflowIds,
      running: p.running,
      recentEvents: this.recentEvents.slice(0, 10),
    }));
  }

  stop() {
    for (const state of this.pollers.values()) {
      state.running = false;
      state.controller?.abort();
    }
    this.pollers.clear();
  }

  private async loop(state: PollerState) {
    const base = `https://api.telegram.org/bot${state.token}`;
    // getUpdates does not work while a webhook is set; remove it (keeps pending updates).
    try {
      await axios.post(`${base}/deleteWebhook`, { drop_pending_updates: false }, { timeout: 15000 });
    } catch (err: any) {
      console.warn(`[TelegramPoller] deleteWebhook: ${err.response?.data?.description || err.message}`);
    }
    console.log(`[TelegramPoller] Listening for bot ${state.token.split(':')[0]} (${state.workflowIds.length} workflow)`);

    let backoff = 1000;
    while (state.running) {
      state.controller = new AbortController();
      try {
        const res = await axios.get(`${base}/getUpdates`, {
          params: { offset: state.offset, timeout: 25, allowed_updates: JSON.stringify(['message', 'edited_message', 'channel_post', 'callback_query']) },
          timeout: 35000,
          signal: state.controller.signal,
        });
        backoff = 1000;
        const updates: any[] = res.data?.result || [];
        for (const update of updates) {
          state.offset = update.update_id + 1;
          this.dispatch(state, update).catch((err) => console.error('[TelegramPoller] dispatch error:', err?.message));
        }
      } catch (err: any) {
        if (!state.running) break;
        const status = err.response?.status;
        const desc = err.response?.data?.description || err.message;
        if (status === 401 || status === 404) {
          console.error(`[TelegramPoller] Invalid bot token (${desc}). Stopping poller.`);
          state.running = false;
          this.pollers.delete(state.token);
          break;
        }
        if (status === 409) {
          // Another getUpdates consumer or webhook exists; try to clear and retry
          await axios.post(`${base}/deleteWebhook`).catch(() => undefined);
        }
        console.warn(`[TelegramPoller] getUpdates error: ${desc}. Retry in ${backoff}ms`);
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30000);
      }
    }
  }

  private async dispatch(state: PollerState, update: any) {
    if (typeof update?.update_id === 'number') {
      if (this.processedUpdates.has(update.update_id)) return;
      this.processedUpdates.add(update.update_id);
      if (this.processedUpdates.size > 500) {
        const first = this.processedUpdates.values().next().value;
        if (first !== undefined) this.processedUpdates.delete(first);
      }
    }
    const msg = update.message || update.edited_message || update.channel_post || update.callback_query?.message;
    if (!msg) return;
    const from = update.callback_query?.from || msg.from || {};
    const text = update.callback_query?.data || msg.text || msg.caption || '';
    if (from.is_bot) return;

    const payload = {
      ...update,
      message: msg,
      chatId: msg.chat?.id,
      text,
      userQuery: text,
      sender: [from.first_name, from.last_name].filter(Boolean).join(' ') || from.username || 'Người dùng',
      username: from.username || '',
      userId: from.id,
      messageId: msg.message_id,
      replyToMessageId: msg.message_id,
      callbackQueryId: update.callback_query?.id || '',
      callbackData: update.callback_query?.data || '',
      photoFileId: Array.isArray(msg.photo) && msg.photo.length > 0 ? msg.photo[msg.photo.length - 1].file_id : '',
      documentFileId: msg.document?.file_id || '',
      documentName: msg.document?.file_name || '',
      videoFileId: msg.video?.file_id || '',
    };

    let effectiveBotToken = state.token && state.token !== 'webhook' ? state.token : '';
    if (!effectiveBotToken) {
      for (const wfId of state.workflowIds) {
        const wf = globalWorkflowStore.getWorkflow(wfId);
        if (!wf || !wf.active) continue;
        const trigger = wf.nodes.find((n) => isTelegramTrigger(n, wf));
        const tok = trigger ? resolveBotToken(wf, trigger) : '';
        if (tok) {
          effectiveBotToken = tok;
          break;
        }
      }
    }

    const agToken = String(
      globalWorkflowStore.getCredentials()?.ANTIGRAVITY_BOT_TOKEN || process.env.ANTIGRAVITY_BOT_TOKEN || ''
    ).trim();
    const chinaVideoToken = String(
      globalWorkflowStore.getCredentials()?.CHINA_VIDEO_BOT_TOKEN || process.env.CHINA_VIDEO_BOT_TOKEN || ''
    ).trim();
    const affMeoToken = String(
      globalWorkflowStore.getCredentials()?.AFF_MEO_BOT_TOKEN || process.env.AFF_MEO_BOT_TOKEN || ''
    ).trim();
    const catnAiToken = String(
      globalWorkflowStore.getCredentials()?.CATNAI_BOT_TOKEN || process.env.CATNAI_BOT_TOKEN || ''
    ).trim();
    const isAntigravityBot =
      Boolean(effectiveBotToken) &&
      ((agToken && effectiveBotToken === agToken) ||
        (chinaVideoToken && effectiveBotToken === chinaVideoToken) ||
        (affMeoToken && effectiveBotToken === affMeoToken) ||
        (catnAiToken && effectiveBotToken === catnAiToken) ||
        effectiveBotToken.startsWith('9037152052:') ||
        effectiveBotToken.startsWith('9058410602:') ||
        effectiveBotToken.startsWith('8971292781:') ||
        effectiveBotToken.startsWith('9116580784:') ||
        effectiveBotToken.startsWith('8280330775:') ||
        payload.callbackData.startsWith('ag:'));

    if (isAntigravityBot) {
      // Allow ag:workflows button to fall through into /workflows inline buttons
      if (payload.callbackData === 'ag:workflows') {
        payload.text = '/workflows';
        payload.callbackData = '';
      } else if (await globalAntigravityBot.handleUpdate(effectiveBotToken, payload)) {
        return;
      }
    }

    if (await this.tryHandleControlCommand(effectiveBotToken, payload)) {
      return;
    }

    for (const wfId of state.workflowIds) {
      const wf = globalWorkflowStore.getWorkflow(wfId);
      if (!wf || !wf.active) continue;
      const trigger = wf.nodes.find((n) => isTelegramTrigger(n, wf));
      const botToken = trigger ? resolveBotToken(wf, trigger) : '';

      // Show "typing..." in Telegram while AI Agent is thinking on long/hard questions
      let typingTimer: NodeJS.Timeout | undefined;
      if (botToken && payload.chatId) {
        const sendTyping = () =>
          axios
            .post(`https://api.telegram.org/bot${botToken}/sendChatAction`, {
              chat_id: payload.chatId,
              action: 'typing',
            })
            .catch(() => undefined);
        void sendTyping();
        typingTimer = setInterval(() => void sendTyping(), 4500);
      }

      try {
        const summary = await WorkflowRunner.execute(wf, {
          executionMode: 'trigger',
          startNodeId: trigger?.id,
          initialData: [{ json: payload }],
          credentials: globalWorkflowStore.getCredentials(),
        });
        globalWorkflowStore.addExecution(summary);
        this.record(`[TelegramPoller] "${wf.name}" handled message from chat ${payload.chatId}: ${summary.status}${summary.error ? ' (' + summary.error + ')' : ''}`);
        if (summary.status === 'error' && botToken && payload.chatId) {
          const errText = summary.error || 'Lỗi không xác định khi chạy workflow';
          await axios
            .post(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              chat_id: payload.chatId,
              text: `⚠️ Bot chưa thể trả lời do lỗi cấu hình/API:\n${errText}\n\n👉 Vui lòng mở VinceAuto kiểm tra lại API Key (nếu dùng Gemini hãy lấy key dạng AIza... hoặc tạo key mới trên Google AI Studio).`,
              reply_to_message_id: payload.messageId,
            })
            .catch(() => undefined);
        }
      } catch (err: any) {
        this.record(`[TelegramPoller] Workflow "${wf.name}" failed: ${err.message}`);
        if (botToken && payload.chatId) {
          await axios
            .post(`https://api.telegram.org/bot${botToken}/sendMessage`, {
              chat_id: payload.chatId,
              text: `⚠️ Lỗi hệ thống khi xử lý tin nhắn: ${err.message}`,
              reply_to_message_id: payload.messageId,
            })
            .catch(() => undefined);
        }
      } finally {
        if (typingTimer) clearInterval(typingTimer);
      }
    }
  }

  private resolveGeminiApiKey(): string {
    const creds = globalWorkflowStore.getCredentials();
    if (creds?.GEMINI_API_KEY && String(creds.GEMINI_API_KEY).trim()) {
      return String(creds.GEMINI_API_KEY).trim();
    }
    if (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) {
      return process.env.GEMINI_API_KEY.trim();
    }
    for (const wf of globalWorkflowStore.getWorkflows()) {
      for (const n of wf.nodes || []) {
        const k = String(n.parameters?.apiKey || '').trim();
        if (k && (String(n.parameters?.provider || '').toLowerCase() === 'gemini' || String(n.parameters?.model || '').startsWith('gemini'))) {
          return k;
        }
      }
    }
    return '';
  }

  private workflowInlineButtons(wf: IWorkflow) {
    return [
      [
        { text: '▶️ Chạy', callback_data: `cb:run:${wf.id}` },
        { text: wf.active ? '⚪ Tắt' : '🟢 Bật', callback_data: `cb:toggle:${wf.id}` },
      ],
      [
        { text: '✏️ Sửa', callback_data: `cb:edit:${wf.id}` },
        { text: '🔄 Thay thế', callback_data: `cb:replace:${wf.id}` },
        { text: '🗑️ Xóa', callback_data: `cb:del_ask:${wf.id}` },
      ],
    ];
  }

  private async tryHandleControlCommand(botToken: string, payload: Record<string, any>): Promise<boolean> {
    const raw = String(payload.text || '').trim();
    const cbData = String(payload.callbackData || '').trim();
    const cbId = String(payload.callbackQueryId || '').trim();
    const chatKey = String(payload.chatId || '');

    const extraAdmins = (process.env.TELEGRAM_ADMIN_IDS || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const isOwner =
      String(payload.userId) === '1869249751' ||
      String(payload.chatId) === '1869249751' ||
      String(payload.username || '').toLowerCase() === 'ungvinh0407' ||
      extraAdmins.includes(String(payload.userId));

    const reply = async (text: string, inlineKeyboard?: Array<Array<{ text: string; callback_data: string }>>) => {
      if (!botToken || !payload.chatId) return;
      const body: Record<string, any> = {
        chat_id: payload.chatId,
        text: text.slice(0, 4000),
      };
      if (!cbId && payload.messageId) body.reply_to_message_id = payload.messageId;
      if (inlineKeyboard && inlineKeyboard.length > 0) {
        body.reply_markup = { inline_keyboard: inlineKeyboard };
      }
      await axios.post(`https://api.telegram.org/bot${botToken}/sendMessage`, body).catch(() => undefined);
    };

    const answerCb = async (text?: string) => {
      if (!botToken || !cbId) return;
      await axios
        .post(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
          callback_query_id: cbId,
          ...(text ? { text } : {}),
        })
        .catch(() => undefined);
    };

    const runWorkflowAndReport = async (target: IWorkflow, extraInput: Record<string, any> = {}) => {
      await reply(`🚀 Đang chạy workflow: "${target.name}"...`);
      try {
        const summary = await WorkflowRunner.execute(target, {
          executionMode: 'manual',
          initialData: [{ json: { ...payload, ...extraInput, triggeredBy: 'telegram_command' } }],
          credentials: globalWorkflowStore.getCredentials(),
        });
        globalWorkflowStore.addExecution(summary);
        if (summary.status === 'success') {
          await reply(`✅ Hoàn tất "${target.name}" trong ${summary.durationMs}ms!`, this.workflowInlineButtons(target));
        } else {
          await reply(`❌ Workflow "${target.name}" gặp lỗi:\n${summary.error || 'Lỗi không xác định'}`, this.workflowInlineButtons(target));
        }
      } catch (err: any) {
        await reply(`❌ Lỗi khi chạy "${target.name}": ${err.message}`);
      }
    };

    const createWorkflowFromPrompt = async (promptText: string, replaceTarget?: IWorkflow, editTarget?: IWorkflow) => {
      const apiKey = this.resolveGeminiApiKey();
      const effectivePrompt = editTarget ? `/update ${promptText}` : promptText;
      const plan = await AIWorkflowBuilder.buildFromPrompt(effectivePrompt, editTarget, 'gemini', {
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
        model: 'gemini-3.1-flash-lite-preview',
        apiKey,
      });

      const baseWf = editTarget || replaceTarget;
      const now = new Date().toISOString();
      const wfToSave: IWorkflow = {
        ...plan.workflow,
        id: baseWf ? baseWf.id : `wf_tg_${uuidv4().slice(0, 8)}`,
        name: plan.workflow.name || promptText.slice(0, 60),
        projectId: baseWf?.projectId || globalWorkflowStore.getProjects()[0]?.id,
        active: baseWf ? baseWf.active : false,
        createdAt: baseWf?.createdAt || now,
        updatedAt: now,
      };
      globalWorkflowStore.saveWorkflow(wfToSave, editTarget ? 'Sửa qua Telegram' : replaceTarget ? 'Thay thế qua Telegram' : 'Tạo mới qua Telegram');
      this.refresh();
      void globalCloudBackup.push();

      const nodeLines = wfToSave.nodes.map((n, idx) => `${idx + 1}. ${n.name}`).join('\n');
      const actionLabel = editTarget ? '✏️ Đã SỬA' : replaceTarget ? '🔄 Đã THAY THẾ' : '✨ Đã TẠO MỚI';
      await reply(
        `${actionLabel} workflow: "${wfToSave.name}"\n\n📌 Các bước (${wfToSave.nodes.length} nodes):\n${nodeLines}`,
        this.workflowInlineButtons(wfToSave)
      );
    };

    const runCodeAssistant = async (codePrompt: string) => {
      await reply('💻 AGY Agent đang viết code theo yêu cầu của bạn...');
      try {
        const res = await globalAIRouter.routeAndExecute(
          [
            {
              role: 'system',
              content:
                'Bạn là AGY Agent — Senior Software Engineer hỗ trợ viết code trực tiếp qua Telegram. Hãy viết code sạch, ngắn gọn, chạy được ngay (JavaScript/TypeScript/Python/Google Apps Script/SQL) và giải thích ngắn gọn bằng tiếng Việt.',
            },
            { role: 'user', content: codePrompt },
          ],
          'auto',
          'agy',
          { temperature: 0.2 }
        );
        await reply(`💻 Kết quả Code từ AGY Agent (${res.model}):\n\n${res.text}`);
      } catch (err: any) {
        await reply(`❌ Chưa thể gọi AGY Agent viết code: ${err.message}`);
      }
    };

    const formatRevenueReport = () => {
      const s = globalMMOVault.getRevenueSummary();
      const fmt = (n: number) => `${Math.round(n).toLocaleString('vi-VN')} đ`;
      const sourceLines = Object.entries(s.bySource)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `• ${k}: ${fmt(v)}`)
        .join('\n');
      const recentLines = s.recentRevenues
        .map((r) => `• [${r.date}] +${fmt(r.amount)} (${r.source})${r.note ? ` — ${r.note}` : ''}`)
        .join('\n');
      return (
        `💰 BÁO CÁO DOANH THU MMO (AGY Agent)\n` +
        `━━━━━━━━━━━━━━━━━━━━\n` +
        `📅 Hôm nay: ${fmt(s.totalToday)}\n` +
        `🗓️ Tháng này: ${fmt(s.totalMonth)}\n` +
        `🏆 Tổng tích lũy: ${fmt(s.totalAll)} (${s.orderCount} giao dịch)\n\n` +
        `📊 Theo kênh kiếm tiền:\n${sourceLines || '• Chưa có giao dịch — ghi nhanh bằng: /ghidoanhthu 250000 | Shopee | Đơn tai nghe'}\n\n` +
        `🔗 Kho Link đã lưu: ${s.totalLinks} link (Shopee: ${s.shopeeLinksCount} • Video: ${s.videoLinksCount})\n` +
        `☁️ Đồng bộ Google Sheet (${s.ownerEmail}): ${s.hasSheetWebhook ? '🟢 Đã kết nối tự động' : '⚪ Chưa dán Web App URL'}\n` +
        (recentLines ? `\n🕒 Giao dịch gần nhất:\n${recentLines}` : '')
      );
    };

    // 1. Handle Inline Button Callbacks (cb:...)
    if (cbData.startsWith('cb:')) {
      if (!isOwner) {
        await answerCb('Chỉ chủ sở hữu mới có quyền thao tác.');
        return true;
      }
      const parts = cbData.split(':');
      const action = parts[1];
      const targetId = parts.slice(2).join(':');
      const wf = targetId ? globalWorkflowStore.getWorkflow(targetId) : undefined;

      if (action === 'cancel') {
        this.pendingActions.delete(chatKey);
        await answerCb('Đã hủy');
        await reply('👌 Đã hủy thao tác.');
        return true;
      }
      if (action === 'create_hint') {
        this.pendingActions.set(chatKey, { type: 'create', expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Nhập prompt tạo workflow');
        await reply('✨ Hãy gửi mô tả workflow bạn muốn tạo (VD: "Tải video TikTok từ Google Sheet, lưu Drive, AI viết caption rồi hẹn 20h đăng Facebook").');
        return true;
      }
      if (action === 'code_hint') {
        this.pendingActions.set(chatKey, { type: 'code', expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Nhập yêu cầu code');
        await reply('💻 Hãy gửi yêu cầu viết code của bạn (JS, Python, Apps Script, SQL...).');
        return true;
      }
      if (action === 'show_revenue') {
        await answerCb('Đang tải báo cáo doanh thu...');
        await reply(formatRevenueReport(), [
          [
            { text: '📋 Xem Kho Link', callback_data: 'cb:show_vault' },
            { text: '🔄 Làm mới', callback_data: 'cb:show_revenue' },
          ],
        ]);
        return true;
      }
      if (action === 'show_vault') {
        await answerCb('Đang mở kho link...');
        const v = globalMMOVault.read();
        const top = v.links.slice(0, 8);
        const body =
          top.length > 0
            ? top
                .map(
                  (l, idx) =>
                    `${idx + 1}. [${l.platform.toUpperCase()}] ${l.syncedToSheet ? '🟢 Sheet' : '💾 Kho'}\n${l.affiliateUrl || l.originalUrl}`
                )
                .join('\n\n')
            : '📭 Kho link đang trống. Gửi bất kỳ link Shopee hoặc TikTok nào vào đây để tự lưu!';
        await reply(`📦 KHO LƯU TRỮ LINK (${v.links.length} link):\n\n${body}`, [
          [{ text: '💰 Xem /doanhthu', callback_data: 'cb:show_revenue' }],
        ]);
        return true;
      }
      if (action === 'yt_cut_video' || action === 'yt_extract_audio') {
        const ctx = this.lastLinkContext.get(chatKey);
        if (!ctx?.videoUrl) {
          await answerCb('Chưa có link YouTube');
          await reply('⚠️ Hãy gửi link YouTube trước rồi bấm lại nút này.');
          return true;
        }
        const targetId = action === 'yt_extract_audio' ? 'wf_vid_04_youtube_extract_audio' : 'wf_vid_03_youtube_cut_tiktok_ads';
        const targetWf =
          globalWorkflowStore.getWorkflow(targetId) ||
          globalWorkflowStore.getWorkflows().find((w) => w.nodes.some((n) => n.type === 'vince.videoEditor'));
        if (!targetWf) {
          await answerCb('Không tìm thấy workflow cắt YouTube');
          return true;
        }
        await answerCb(action === 'yt_extract_audio' ? 'Đang tách âm thanh MP3...' : 'Đang cắt ngắn 9:16 TikTok Ads...');
        await runWorkflowAndReport(targetWf, {
          videoUrl: ctx.videoUrl,
          url: ctx.videoUrl,
          instruction: ctx.instruction,
          editMode: action === 'yt_extract_audio' ? 'extract_audio' : 'cut_vertical_tiktok',
          chatId: String(payload.chatId || chatKey),
        });
        return true;
      }
      if (action === 'run' && wf) {
        await answerCb('Đang chạy...');
        await runWorkflowAndReport(wf);
        return true;
      }
      if (action === 'toggle' && wf) {
        const nextActive = !wf.active;
        globalWorkflowStore.saveWorkflow({ ...wf, active: nextActive, updatedAt: new Date().toISOString() });
        this.refresh();
        void globalCloudBackup.push();
        await answerCb(nextActive ? 'Đã bật' : 'Đã tắt');
        await reply(`${nextActive ? '🟢 Đã BẬT' : '⚪ Đã TẮT'} workflow: "${wf.name}".`, this.workflowInlineButtons({ ...wf, active: nextActive }));
        return true;
      }
      if ((action === 'edit' || action === 'replace') && wf) {
        this.pendingActions.set(chatKey, { type: action, workflowId: wf.id, expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Hãy gửi prompt yêu cầu');
        await reply(
          action === 'edit'
            ? `✏️ Bạn đang SỬA workflow "${wf.name}".\nHãy nhắn yêu cầu chỉnh sửa ở tin nhắn tiếp theo (VD: "Thêm nút hẹn giờ đăng 20h và lưu Google Drive").`
            : `🔄 Bạn đang THAY THẾ hoàn toàn workflow "${wf.name}".\nHãy nhắn mô tả workflow mới ở tin nhắn tiếp theo.`,
          [[{ text: '❌ Hủy', callback_data: 'cb:cancel' }]]
        );
        return true;
      }
      if (action === 'del_ask' && wf) {
        await answerCb('Xác nhận xóa?');
        await reply(`⚠️ Bạn có chắc muốn XÓA workflow "${wf.name}" không?`, [
          [
            { text: '✅ Xác nhận Xóa', callback_data: `cb:del_yes:${wf.id}` },
            { text: '❌ Hủy', callback_data: 'cb:cancel' },
          ],
        ]);
        return true;
      }
      if (action === 'del_yes' && wf) {
        globalWorkflowStore.deleteWorkflow(wf.id);
        this.refresh();
        void globalCloudBackup.push();
        await answerCb('Đã xóa workflow');
        await reply(`🗑️ Đã xóa workflow: "${wf.name}".`);
        return true;
      }
      if (action === 'bind_sheet') {
        const ctx = this.lastLinkContext.get(chatKey);
        if (ctx?.sheetId) {
          globalWorkflowStore.setCredentials({ GOOGLE_SHEET_ID: ctx.sheetId });
          let updatedCount = 0;
          for (const w of globalWorkflowStore.getWorkflows()) {
            let touched = false;
            const nextNodes = w.nodes.map((n) => {
              if (n.type.toLowerCase().includes('googlesheets') || String(n.parameters?.app || '').toLowerCase() === 'googlesheets') {
                touched = true;
                return { ...n, parameters: { ...n.parameters, spreadsheetId: ctx.sheetId } };
              }
              return n;
            });
            if (touched) {
              globalWorkflowStore.saveWorkflow({ ...w, nodes: nextNodes, updatedAt: new Date().toISOString() }, 'Gắn Google Sheet từ Telegram');
              updatedCount++;
            }
          }
          void globalCloudBackup.push();
          await answerCb('Đã gắn Sheet!');
          await reply(`✅ Đã lưu Google Sheet ID \`${ctx.sheetId}\` làm mặc định và cập nhật cho ${updatedCount} workflow có Google Sheets.`);
        }
        return true;
      }
      if (action === 'run_video_link') {
        const ctx = this.lastLinkContext.get(chatKey);
        const videoWf = globalWorkflowStore
          .getWorkflows()
          .find((w) => /video|facebook|tiktok|reup/i.test(w.name));
        await answerCb('Đang chạy...');
        if (videoWf && ctx) {
          await runWorkflowAndReport(videoWf, {
            platform: ctx.platform || 'TikTok',
            videoUrl: ctx.videoUrl || '',
            url: ctx.videoUrl || '',
            instruction: ctx.instruction,
          });
        } else {
          await reply('⚠️ Chưa có workflow Video nào. Bấm nút tạo workflow mới ngay bên dưới nhé:', [
            [{ text: '✨ Tạo Workflow Video mới', callback_data: 'cb:create_from_link' }],
          ]);
        }
        return true;
      }
      if (action === 'create_from_link') {
        const ctx = this.lastLinkContext.get(chatKey);
        await answerCb('Đang tạo workflow...');
        if (ctx) {
          await createWorkflowFromPrompt(ctx.instruction);
        }
        return true;
      }
      if (action === 'save_task') {
        const ctx = this.lastLinkContext.get(chatKey);
        if (ctx) {
          const savedTask = globalWorkflowStore.saveTask({
            title: ctx.videoUrl
              ? `Nhiệm vụ ${ctx.platform || 'Video'}: ${ctx.instruction.slice(0, 50)}`
              : `Nhiệm vụ Sheet: ${ctx.instruction.slice(0, 50)}`,
            description: ctx.instruction,
            enabled: true,
          });
          void globalCloudBackup.push();
          await answerCb('Đã lưu nhiệm vụ!');
          await reply(`📋 Đã thêm nhiệm vụ vào VinceAuto:\n• ${savedTask.title}\n• Trạng thái: Đã lên lịch / Sẵn sàng`);
        }
        return true;
      }

      await answerCb();
      return true;
    }

    // 2. Check pending interactive prompt (user clicked Edit / Replace / Create / Code button)
    const pending = this.pendingActions.get(chatKey);
    if (isOwner && pending && pending.expiresAt > Date.now() && raw && !raw.startsWith('/')) {
      this.pendingActions.delete(chatKey);
      if (pending.type === 'create') {
        await reply('✨ Đang thiết kế workflow mới bằng AI Gemini...');
        await createWorkflowFromPrompt(raw);
        return true;
      }
      if (pending.type === 'code') {
        await runCodeAssistant(raw);
        return true;
      }
      const targetWf = pending.workflowId ? globalWorkflowStore.getWorkflow(pending.workflowId) : undefined;
      if (targetWf) {
        await reply(pending.type === 'edit' ? `✏️ Đang sửa workflow "${targetWf.name}"...` : `🔄 Đang thay thế workflow "${targetWf.name}"...`);
        await createWorkflowFromPrompt(raw, pending.type === 'replace' ? targetWf : undefined, pending.type === 'edit' ? targetWf : undefined);
        return true;
      }
    }

    // 3. Slash Commands
    const match = raw.match(/^\/([a-zA-Z0-9_]+)(?:\s+([\s\S]+))?$/);
    if (match) {
      const cmd = match[1].toLowerCase();
      const arg = (match[2] || '').trim();

      const controlCmds = new Set([
        'help', 'lenh', 'menu',
        'workflows', 'list', 'danhsach',
        'status', 'trangthai',
        'run', 'chay',
        'on', 'bat', 'off', 'tat',
        'create', 'tao',
        'edit', 'sua',
        'replace', 'thaythe',
        'delete', 'xoa',
        'code', 'addcode',
        'task', 'nhiemvu',
      ]);
      if (!controlCmds.has(cmd)) return false;

      if (!isOwner) {
        await reply('🔒 Chỉ chủ sở hữu (@ungvinh0407) mới có quyền điều khiển workflow.');
        return true;
      }

      const workflows = globalWorkflowStore.getWorkflows();

      if (cmd === 'help' || cmd === 'lenh' || cmd === 'menu') {
        await reply(
          [
            '🤖 TRỢ LÝ ĐIỀU KHIỂN VINCEAUTO QUA TELEGRAM:',
            '• /workflows — Xem danh sách & nút Chạy / Bật / Sửa / Xóa',
            '• /create <mô tả> — Tạo workflow mới bằng AI',
            '• /edit <số> | <yêu cầu> — Sửa workflow có sẵn',
            '• /replace <số> | <mô tả mới> — Thay thế hoàn toàn workflow',
            '• /delete <số> — Xóa workflow',
            '• /run <số> · /on <số> · /off <số> — Chạy / Bật / Tắt',
            '• /code <yêu cầu> — Nhờ AI viết code (JS, Python, Apps Script...)',
            '• /addcode <số> | <yêu cầu> — Thêm Code Node vào workflow',
            '• /task <nội dung> — Giao nhiệm vụ tự động mới',
            '• Gửi trực tiếp link Google Sheet hoặc link TikTok/Facebook/YouTube kèm yêu cầu để bot tự xử lý!',
          ].join('\n'),
          [
            [
              { text: '✨ Tạo Workflow Mới', callback_data: 'cb:create_hint' },
              { text: '💻 Viết Code', callback_data: 'cb:code_hint' },
            ],
          ]
        );
        return true;
      }

      if (cmd === 'workflows' || cmd === 'list' || cmd === 'danhsach') {
        if (workflows.length === 0) {
          await reply('📭 Hiện chưa có workflow nào trong VinceAuto.', [
            [{ text: '✨ Tạo Workflow Mới', callback_data: 'cb:create_hint' }],
          ]);
          return true;
        }
        await reply(`📋 Có ${workflows.length} workflow trong VinceAuto. Bấm nút bên dưới từng workflow để điều khiển nhanh:`);
        for (let i = 0; i < Math.min(workflows.length, 8); i++) {
          const w = workflows[i];
          await reply(
            `${i + 1}. ${w.active ? '🟢 Đang bật' : '⚪ Tạm tắt'} — ${w.name}\n(${w.nodes?.length || 0} bước)`,
            this.workflowInlineButtons(w)
          );
        }
        return true;
      }

      if (cmd === 'status' || cmd === 'trangthai') {
        const activeCount = workflows.filter((w) => w.active).length;
        const recent = globalWorkflowStore.getHistory().slice(0, 3);
        const recentLines =
          recent.length > 0
            ? recent.map((e) => `• ${e.status === 'success' ? '✅' : '❌'} ${e.workflowName} (${e.durationMs}ms)`).join('\n')
            : '• Chưa có lượt chạy nào gần đây.';
        await reply(`📊 Trạng thái VinceAuto:\n• Tổng workflow: ${workflows.length} (🟢 Đang bật: ${activeCount})\n• Nhiệm vụ (Tasks): ${globalWorkflowStore.getTasks().length}\n\n🕒 Lượt chạy gần nhất:\n${recentLines}`);
        return true;
      }

      if (cmd === 'create' || cmd === 'tao') {
        if (!arg) {
          this.pendingActions.set(chatKey, { type: 'create', expiresAt: Date.now() + 10 * 60 * 1000 });
          await reply('✨ Hãy gửi mô tả workflow bạn muốn tạo:');
          return true;
        }
        await reply('✨ Đang thiết kế workflow mới bằng AI Gemini...');
        await createWorkflowFromPrompt(arg);
        return true;
      }

      if (cmd === 'code') {
        if (!arg) {
          this.pendingActions.set(chatKey, { type: 'code', expiresAt: Date.now() + 10 * 60 * 1000 });
          await reply('💻 Hãy gửi yêu cầu viết code của bạn:');
          return true;
        }
        await runCodeAssistant(arg);
        return true;
      }

      if (cmd === 'doanhthu' || cmd === 'dt' || cmd === 'revenue' || cmd === 'thongke' || cmd === 'baocao') {
        await reply(formatRevenueReport(), [
          [
            { text: '📋 Xem Kho Link', callback_data: 'cb:show_vault' },
            { text: '🔄 Cập nhật', callback_data: 'cb:show_revenue' },
          ],
        ]);
        return true;
      }

      if (cmd === 'ghidoanhthu' || cmd === 'addrev' || cmd === 'thu') {
        if (!arg) {
          await reply('💡 Cách ghi doanh thu:\n`/ghidoanhthu 350000 | Shopee Affiliate | Đơn tai nghe ANC`\nhoặc ngắn gọn: `/ghidoanhthu 200000`');
          return true;
        }
        const parts = arg.split('|').map((p) => p.trim());
        const numericAmount = Number(String(parts[0] || '').replace(/[^\d.-]/g, ''));
        if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
          await reply('⚠️ Số tiền không hợp lệ. VD: `/ghidoanhthu 250000 | Shopee Affiliate | Đơn hàng #1`');
          return true;
        }
        const source = parts[1] || 'Shopee Affiliate';
        const note = parts.slice(2).join(' | ') || 'Ghi nhận qua Telegram';
        const saved = await globalMMOVault.addRevenue({ amount: numericAmount, source, note });
        void globalCloudBackup.push();
        await reply(
          `✅ Đã ghi nhận doanh thu: +${saved.amount.toLocaleString('vi-VN')} đ\n• Kênh: ${saved.source}\n• Ghi chú: ${saved.note}\n• Google Sheet: ${saved.syncedToSheet ? '🟢 Đã đẩy lên 05_BaoCao_DoanhThu_MMO' : '💾 Đã lưu Kho nội bộ'}`,
          [[{ text: '💰 Xem tổng /doanhthu', callback_data: 'cb:show_revenue' }]]
        );
        return true;
      }

      if (cmd === 'kholink' || cmd === 'kho' || cmd === 'vault') {
        const v = globalMMOVault.read();
        const top = v.links.slice(0, 8);
        const body =
          top.length > 0
            ? top
                .map(
                  (l, idx) =>
                    `${idx + 1}. [${l.platform.toUpperCase()}] ${l.syncedToSheet ? '🟢 Sheet' : '💾 Kho'}\n${l.affiliateUrl || l.originalUrl}`
                )
                .join('\n\n')
            : '📭 Kho link đang trống. Gửi link Shopee hoặc TikTok vào đây để tự lưu vào Google Sheet!';
        await reply(`📦 KHO LƯU TRỮ LINK (${v.links.length} link):\n\n${body}`, [
          [{ text: '💰 Xem /doanhthu', callback_data: 'cb:show_revenue' }],
        ]);
        return true;
      }

      if (cmd === 'videoqc' || cmd === 'taovideo' || cmd === 'veo' || cmd === 'videogiaitri' || cmd === 'giaitri') {
        const isEnt = cmd === 'videogiaitri' || cmd === 'giaitri';
        if (!arg) {
          await reply(
            isEnt
              ? '🍿 Cách dùng: `/videogiaitri Mèo béo nấu phở phong cách Pixar ASMR`\nBot sẽ gọi AGY Agent + Google Veo 3 (Google Studio Pro) tạo video giải trí 9:16.'
              : '🎥 Cách dùng: `/videoqc Tai nghe chống ồn giảm 50% cho dân văn phòng`\nBot sẽ gọi AGY Agent + Google Veo 3 (Google Studio Pro) tạo video quảng cáo 9:16.'
          );
          return true;
        }
        const wfId = isEnt ? 'wf_vid_02_google_veo_entertainment' : 'wf_vid_01_google_veo_ads';
        const targetWf =
          globalWorkflowStore.getWorkflow(wfId) ||
          globalWorkflowStore.getWorkflows().find((w) => w.nodes.some((n) => n.type === 'vince.googleVeo'));
        if (!targetWf) {
          await reply('⚠️ Chưa tìm thấy workflow Google Veo 3.');
          return true;
        }
        await reply(isEnt ? '🍿 Đang khởi chạy AGY Agent + Google Veo 3 (Video Giải Trí)...' : '🎥 Đang khởi chạy AGY Agent + Google Veo 3 (Video Quảng Cáo)...');
        await runWorkflowAndReport(targetWf, {
          instruction: arg,
          text: arg,
          chatId: String(payload.chatId || chatKey),
        });
        return true;
      }

      if (cmd === 'task' || cmd === 'nhiemvu') {
        if (!arg) {
          await reply('⚠️ Vui lòng nhập nội dung nhiệm vụ. VD: /task Tải video TikTok từ Sheet lúc 20h mỗi ngày');
          return true;
        }
        const savedTask = globalWorkflowStore.saveTask({
          title: arg.slice(0, 64),
          description: arg,
          enabled: true,
        });
        void globalCloudBackup.push();
        await reply(`📋 Đã lưu nhiệm vụ mới:\n• ${savedTask.title}\n• Bạn có thể gửi thêm link Sheet / TikTok bất kỳ lúc nào.`);
        return true;
      }

      const resolveTargetByQuery = (qStr: string): IWorkflow | undefined => {
        const cleanQ = qStr.trim();
        if (!cleanQ) return undefined;
        const num = Number(cleanQ);
        if (Number.isInteger(num) && num >= 1 && num <= workflows.length) {
          return workflows[num - 1];
        }
        const q = cleanQ.toLowerCase();
        return workflows.find((w) => w.id.toLowerCase() === q || w.name.toLowerCase().includes(q));
      };

      if (cmd === 'edit' || cmd === 'sua' || cmd === 'replace' || cmd === 'thaythe' || cmd === 'addcode') {
        const sepIdx = arg.indexOf('|');
        const firstSpace = arg.indexOf(' ');
        const targetQuery = sepIdx !== -1 ? arg.slice(0, sepIdx).trim() : firstSpace !== -1 ? arg.slice(0, firstSpace).trim() : arg;
        const instruction = sepIdx !== -1 ? arg.slice(sepIdx + 1).trim() : firstSpace !== -1 ? arg.slice(firstSpace + 1).trim() : '';
        const target = resolveTargetByQuery(targetQuery);
        if (!target) {
          await reply(`⚠️ Không tìm thấy workflow "${targetQuery}". Gửi /workflows để xem số thứ tự.`);
          return true;
        }
        if (!instruction) {
          this.pendingActions.set(chatKey, {
            type: cmd === 'replace' || cmd === 'thaythe' ? 'replace' : 'edit',
            workflowId: target.id,
            expiresAt: Date.now() + 10 * 60 * 1000,
          });
          await reply(`👉 Hãy nhắn yêu cầu chi tiết cho workflow "${target.name}" ở tin nhắn tiếp theo:`);
          return true;
        }
        if (cmd === 'addcode') {
          await reply(`💻 AGY Agent đang tạo Code Node cho "${target.name}"...`);
          let jsCode = `// ${instruction}\nreturn items.map(item => ({ json: { ...item.json, processedByCode: true } }));`;
          try {
            const codeRes = await globalAIRouter.routeAndExecute(
              [
                { role: 'system', content: 'Chỉ trả về đoạn code JavaScript thuần (không markdown ```) cho node automation.code nhận biến items và trả về mảng items.' },
                { role: 'user', content: instruction },
              ],
              'auto',
              'agy',
              { temperature: 0.1 }
            );
            jsCode = codeRes.text.replace(/^```[a-z]*\n?/i, '').replace(/```$/i, '').trim() || jsCode;
          } catch {
            // keep default jsCode
          }
          const lastNode = target.nodes[target.nodes.length - 1];
          const codeNode: INode = {
            id: `node_code_${Date.now()}`,
            name: `Code: ${instruction.slice(0, 28)}`,
            type: 'automation.code',
            position: [lastNode ? lastNode.position[0] + 300 : 380, lastNode ? lastNode.position[1] : 240],
            parameters: { code: jsCode },
          };
          const updatedWf: IWorkflow = {
            ...target,
            nodes: [...target.nodes, codeNode],
            connections: lastNode ? [...target.connections, { source: lastNode.id, target: codeNode.id }] : target.connections,
            updatedAt: new Date().toISOString(),
          };
          globalWorkflowStore.saveWorkflow(updatedWf, 'Thêm Code Node qua Telegram');
          void globalCloudBackup.push();
          await reply(`✅ Đã thêm Code Node vào "${target.name}"!`, this.workflowInlineButtons(updatedWf));
          return true;
        }
        await reply(cmd === 'replace' || cmd === 'thaythe' ? `🔄 Đang thay thế "${target.name}"...` : `✏️ Đang sửa "${target.name}"...`);
        await createWorkflowFromPrompt(
          instruction,
          cmd === 'replace' || cmd === 'thaythe' ? target : undefined,
          cmd === 'edit' || cmd === 'sua' ? target : undefined
        );
        return true;
      }

      const target = resolveTargetByQuery(arg);
      if (!target) {
        await reply(`⚠️ Không tìm thấy workflow "${arg}". Gửi /workflows để xem số thứ tự.`);
        return true;
      }

      if (cmd === 'delete' || cmd === 'xoa') {
        globalWorkflowStore.deleteWorkflow(target.id);
        this.refresh();
        void globalCloudBackup.push();
        await reply(`🗑️ Đã xóa workflow: "${target.name}".`);
        return true;
      }

      if (cmd === 'on' || cmd === 'bat' || cmd === 'off' || cmd === 'tat') {
        const nextActive = cmd === 'on' || cmd === 'bat';
        globalWorkflowStore.saveWorkflow({ ...target, active: nextActive, updatedAt: new Date().toISOString() });
        this.refresh();
        void globalCloudBackup.push();
        await reply(`${nextActive ? '🟢 Đã BẬT' : '⚪ Đã TẮT'} workflow: "${target.name}".`, this.workflowInlineButtons({ ...target, active: nextActive }));
        return true;
      }

      if (cmd === 'run' || cmd === 'chay') {
        await runWorkflowAndReport(target);
        return true;
      }
    }

    // 4. Smart Natural-Language Link & Task Detection for Owner (Shopee / Google Sheet / TikTok / Facebook / YouTube)
    if (isOwner && raw && !raw.startsWith('/')) {
      const shopeeMatches = Array.from(
        new Set(
          Array.from(raw.matchAll(/https?:\/\/(?:vn\.)?(?:shopee\.vn|shope\.ee|s\.shopee\.vn)\/[^\s]+/gi)).map((m) =>
            m[0].replace(/[.,;!?)]+$/, '')
          )
        )
      );
      const sheetMatch = raw.match(/https?:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/i);
      const videoMatch = raw.match(/https?:\/\/(?:www\.|m\.|vm\.|vt\.)?(?:tiktok\.com|facebook\.com|fb\.watch|youtube\.com|youtu\.be|instagram\.com)\/[^\s]+/i);

      if (shopeeMatches.length > 0) {
        const noteText = raw
          .replace(/https?:\/\/(?:vn\.)?(?:shopee\.vn|shope\.ee|s\.shopee\.vn)\/[^\s]+/gi, '')
          .trim();
        const savedItems = [];
        for (const shopeeUrl of shopeeMatches) {
          const item = await globalMMOVault.addLink({
            platform: 'shopee',
            originalUrl: shopeeUrl,
            note: noteText || 'Link Shopee từ Telegram',
            chatId: String(payload.chatId || chatKey),
          });
          savedItems.push(item);
        }
        void globalCloudBackup.push();

        const summary = globalMMOVault.getRevenueSummary();
        const syncedCount = savedItems.filter((x) => x.syncedToSheet).length;
        const linkLines = savedItems
          .map((item, idx) => `${idx + 1}. ${item.affiliateUrl || item.originalUrl} (${item.syncedToSheet ? '🟢 Sheet' : '💾 Kho'})`)
          .join('\n');

        await reply(
          `✅ Đã nhận ${savedItems.length} link mới` +
            (syncedCount > 0 ? ` và lưu vào Google Sheet (01_Kho_Link_Shopee_Affiliate)` : ` và lưu vào kho`) +
            `!\n` +
            `📦 Kho hiện tại đang có: ${summary.shopeeLinksCount} link.\n\n` +
            `🔗 Chi tiết vừa lưu:\n${linkLines}`,
          [
            [
              { text: '📦 Xem Kho Link', callback_data: 'cb:show_vault' },
              { text: '💰 Xem /doanhthu', callback_data: 'cb:show_revenue' },
            ],
          ]
        );
        return true;
      }

      if (sheetMatch) {
        const sheetId = sheetMatch[1];
        this.lastLinkContext.set(chatKey, { sheetId, instruction: raw });
        await reply(
          `📊 Đã nhận Google Sheet ID:\n\`${sheetId}\`\n\nBạn muốn làm gì với Sheet này?`,
          [
            [{ text: '🔗 Gắn vào Workflow Google Sheets', callback_data: 'cb:bind_sheet' }],
            [
              { text: '✨ Tạo Workflow mới', callback_data: 'cb:create_from_link' },
              { text: '📋 Lưu thành Nhiệm vụ', callback_data: 'cb:save_task' },
            ],
          ]
        );
        return true;
      }

      if (videoMatch) {
        const videoUrl = videoMatch[0];
        const lowerUrl = videoUrl.toLowerCase();
        const platform = lowerUrl.includes('tiktok')
          ? 'TikTok'
          : lowerUrl.includes('youtube') || lowerUrl.includes('youtu.be')
          ? 'YouTube'
          : lowerUrl.includes('instagram')
          ? 'Instagram'
          : 'Facebook';
        this.lastLinkContext.set(chatKey, { videoUrl, platform, instruction: raw });

        if (/chạy ngay|thực hiện ngay|đăng ngay/i.test(raw)) {
          const videoWf = globalWorkflowStore.getWorkflows().find((w) => /video|facebook|tiktok|reup/i.test(w.name));
          if (videoWf) {
            await runWorkflowAndReport(videoWf, { platform, videoUrl, url: videoUrl, instruction: raw });
            return true;
          }
        }

        const ytButtons =
          platform === 'YouTube'
            ? [
                [
                  { text: '✂️ Cắt ngắn 9:16 đăng TikTok Ads', callback_data: 'cb:yt_cut_video' },
                  { text: '🎵 Tách âm thanh MP3', callback_data: 'cb:yt_extract_audio' },
                ],
              ]
            : [];

        await reply(
          `🎬 Đã nhận link **${platform}**:\n${videoUrl}` +
            (platform === 'YouTube' ? '\n💡 Mẹo: Có thể gửi kèm khung giờ VD `0:15-0:45` để cắt đúng đoạn hay!' : '') +
            `\n\nChọn hành động nhanh:`,
          [
            ...ytButtons,
            [{ text: '🚀 Chạy Workflow Video ngay', callback_data: 'cb:run_video_link' }],
            [
              { text: '📋 Lưu thành Nhiệm vụ', callback_data: 'cb:save_task' },
              { text: '✨ Tạo Workflow mới', callback_data: 'cb:create_from_link' },
            ],
          ]
        );
        return true;
      }

      if (/^(tạo workflow|tạo dự án|tạo luồng)\s+/i.test(raw)) {
        await reply('✨ Đang thiết kế workflow mới bằng AI Gemini...');
        await createWorkflowFromPrompt(raw);
        return true;
      }
    }

    return false;
  }
}

export const globalTelegramPoller = new TelegramPollingManager();
