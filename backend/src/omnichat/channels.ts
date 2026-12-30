import crypto from 'crypto';
import axios from 'axios';
import { OmniBrain } from './brain.js';
import { OmniChatStore, stripDiacritics } from './store.js';
import { OmniChannel } from './types.js';

export class OmniChannelManager {
  constructor(private store: OmniChatStore, private brain: OmniBrain) {
    this.brain.sendChannelFn = (kenh, ma, chu, loai) => this.send(kenh, ma, chu, loai);
  }

  // ---- Signature Verification ----
  verifyZaloOASignature(rawBody: Buffer, signature?: string): boolean {
    const oa = this.store.getConfig().zaloOA;
    if (!oa.oaSecretKey) return true; // warned prominently in UI
    if (!signature) return false;
    try {
      const ts = String(JSON.parse(rawBody.toString('utf-8') || '{}').timestamp ?? '');
      const expected =
        'mac=' +
        crypto
          .createHash('sha256')
          .update(String(oa.appId || '') + rawBody.toString('utf-8') + ts + oa.oaSecretKey)
          .digest('hex');
      const a = Buffer.from(signature);
      const b = Buffer.from(expected);
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch {
      return false;
    }
  }

  verifyFacebookSignature(rawBody: Buffer, signature?: string): boolean {
    const secret = this.store.getConfig().facebook.appSecret;
    if (!secret) return true; // warned prominently in UI
    if (!signature) return false;
    const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }

  // ---- Zalo OA Token Refresh ----
  async refreshZaloOAToken(): Promise<string> {
    const cfg = this.store.getConfig();
    const oa = cfg.zaloOA;
    if (!oa.appId || !oa.secretKey || !oa.refreshToken) {
      throw new Error('Thiếu App ID, Secret Key hoặc Refresh Token của Zalo OA.');
    }
    const body = new URLSearchParams({
      refresh_token: oa.refreshToken,
      app_id: oa.appId,
      grant_type: 'refresh_token',
    });
    const res = await axios.post('https://oauth.zaloapp.com/v4/oa/access_token', body.toString(), {
      headers: { secret_key: oa.secretKey, 'Content-Type': 'application/x-www-form-urlencoded' },
      timeout: 15_000,
    });
    if (res.data?.error || !res.data?.access_token) {
      const msg = res.data?.error_description || res.data?.error_name || `Lỗi Zalo OA: ${res.data?.error}`;
      this.store.updateConfig({ zaloOA: { ...oa, loi: msg } });
      throw new Error(msg);
    }
    const nextToken = String(res.data.access_token);
    const nextRefresh = String(res.data.refresh_token || oa.refreshToken);
    const expiresIn = Number(res.data.expires_in || 86400);
    this.store.updateConfig({
      zaloOA: { ...oa, accessToken: nextToken, refreshToken: nextRefresh, hetHan: Date.now() + expiresIn * 1000, loi: '' },
    });
    return nextToken;
  }

  private async getZaloAccessToken(): Promise<string> {
    const oa = this.store.getConfig().zaloOA;
    if (oa.accessToken && (!oa.hetHan || oa.hetHan > Date.now() + 300_000)) {
      return oa.accessToken;
    }
    return this.refreshZaloOAToken();
  }

  // ---- Outbound Sending ----
  async send(kenh: OmniChannel, ma: string, text: string, _loai?: 'rieng' | 'nhom'): Promise<void> {
    const cfg = this.store.getConfig();
    if (kenh === 'web' || kenh === 'thu') {
      // Stored in inbox; web widget polls /web/tin
      return;
    }
    if (kenh === 'telegram') {
      const token = cfg.telegram.token;
      if (!token) throw new Error('Chưa cấu hình Telegram Bot Token.');
      await axios.post(
        `https://api.telegram.org/bot${token}/sendMessage`,
        { chat_id: ma, text },
        { timeout: 15_000 }
      );
      return;
    }
    if (kenh === 'zalo-oa') {
      const token = await this.getZaloAccessToken();
      const res = await axios.post(
        'https://openapi.zalo.me/v3.0/oa/message/cs',
        { recipient: { user_id: ma }, message: { text } },
        { headers: { access_token: token, 'Content-Type': 'application/json' }, timeout: 15_000 }
      );
      if (res.data?.error && res.data.error !== 0) {
        throw new Error(`Zalo OA (${res.data.error}): ${res.data.message || 'Gửi thất bại'}`);
      }
      return;
    }
    if (kenh === 'fb') {
      const [pageId, psid] = String(ma).split(':');
      const page = cfg.facebook.trang.find((t) => String(t.id) === String(pageId));
      if (!page?.token || !psid) throw new Error(`Không tìm thấy Fanpage token cho ${ma}.`);
      await axios.post(
        'https://graph.facebook.com/v21.0/me/messages',
        { recipient: { id: psid }, message: { text } },
        { params: { access_token: page.token }, timeout: 15_000 }
      );
      return;
    }
    if (kenh === 'zalo' || kenh === 'zalo2' || kenh === 'zalo3') {
      throw new Error('Zalo cá nhân (zca-js không chính thức) đang tắt mặc định để tránh khóa tài khoản — hãy dùng Zalo OA chính thức.');
    }
    throw new Error(`Kênh không hỗ trợ gửi: ${kenh}`);
  }

  // ---- Inbound Webhook Processors ----
  async handleZaloOAWebhook(body: any): Promise<void> {
    const eventName = String(body?.event_name || '');
    if (eventName === 'oa_send_text') {
      const uid = String(body?.recipient?.id || '');
      if (uid) this.store.setTakeover(`zalo-oa:${uid}`);
      return;
    }
    if (eventName !== 'user_send_text') return;
    const uid = String(body?.sender?.id || '');
    const text = String(body?.message?.text || '').trim();
    const msgId = String(body?.message?.msg_id || '');
    if (!uid || !text) return;

    const reply = await this.brain.reply('zalo-oa', uid, text, { msgId, maNguoi: uid, loai: 'rieng' });
    if (reply) {
      try {
        await this.send('zalo-oa', uid, reply);
      } catch (e: any) {
        this.store.recordMessage('zalo-oa', uid, { vai: 'loi', chu: `Chưa gửi tới khách: ${e?.message || e}` });
      }
    }
  }

  async handleFacebookWebhook(body: any): Promise<void> {
    if (body?.object !== 'page') return;
    const cfg = this.store.getConfig();
    for (const entry of body?.entry || []) {
      const pageId = String(entry?.id || '');
      const page = cfg.facebook.trang.find((t) => String(t.id) === pageId);

      // 1. Messenger messages
      for (const ev of entry?.messaging || []) {
        const senderId = String(ev?.sender?.id || '');
        const recipientId = String(ev?.recipient?.id || '');
        const text = String(ev?.message?.text || '').trim();
        const msgId = String(ev?.message?.mid || '');
        if (ev?.message?.is_echo) {
          if (recipientId && recipientId !== pageId) this.store.setTakeover(`fb:${pageId}:${recipientId}`);
          continue;
        }
        if (!senderId || !text || senderId === pageId) continue;
        const ma = `${pageId}:${senderId}`;
        const reply = await this.brain.reply('fb', ma, text, { msgId, maNguoi: senderId, loai: 'rieng' });
        if (reply) {
          try {
            await this.send('fb', ma, reply);
          } catch (e: any) {
            this.store.recordMessage('fb', ma, { vai: 'loi', chu: `Chưa gửi tới khách: ${e?.message || e}` });
          }
        }
      }

      // 2. Feed Comment -> Private DM automation
      if (page?.commentToDm && page.token) {
        for (const ch of entry?.changes || []) {
          if (ch?.field !== 'feed' || ch?.value?.item !== 'comment' || ch?.value?.verb !== 'add') continue;
          const commentId = String(ch.value.comment_id || '');
          const fromId = String(ch.value.from?.id || '');
          const fromName = String(ch.value.from?.name || '');
          const msg = String(ch.value.message || '').trim();
          if (!commentId || !msg || fromId === pageId) continue;

          const kwList = String(page.commentKeywords || '')
            .split(',')
            .map((k) => stripDiacritics(k.trim().toLowerCase()))
            .filter(Boolean);
          if (kwList.length) {
            const norm = stripDiacritics(msg.toLowerCase());
            if (!kwList.some((k) => norm.includes(k))) continue;
          }

          const shortName = fromName.split(/\s+/).pop() || 'bạn';
          const dmText = page.commentDmTemplate
            ? page.commentDmTemplate.replace(/\{ten\}/g, shortName)
            : await this.brain.reply('fb', `${pageId}:${fromId || commentId}`, msg, {
                msgId: `cmt-${commentId}`,
                tenNguoi: fromName,
                loai: 'rieng',
              });

          if (dmText) {
            try {
              await axios.post(
                `https://graph.facebook.com/v21.0/me/messages`,
                { recipient: { comment_id: commentId }, message: { text: dmText } },
                { params: { access_token: page.token }, timeout: 15_000 }
              );
            } catch (e: any) {
              this.store.log({ kenh: 'fb', cuoc: commentId, loi: `Private DM lỗi: ${e?.response?.data?.error?.message || e?.message}` });
            }
          }

          const pubLines = String(page.commentReplyTemplates || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean);
          if (pubLines.length) {
            const pick = pubLines[Math.floor(Math.random() * pubLines.length)].replace(/\{ten\}/g, shortName);
            await axios
              .post(`https://graph.facebook.com/v21.0/${commentId}/comments`, { message: pick }, { params: { access_token: page.token }, timeout: 15_000 })
              .catch(() => {});
          }
          if (page.hideComment) {
            await axios
              .post(`https://graph.facebook.com/v21.0/${commentId}`, { is_hidden: true }, { params: { access_token: page.token }, timeout: 15_000 })
              .catch(() => {});
          }
        }
      }
    }
  }

  async handleTelegramWebhook(body: any): Promise<void> {
    const msg = body?.message || body?.edited_message;
    const text = String(msg?.text || '').trim();
    const chatId = String(msg?.chat?.id || '');
    if (!chatId || !text) return;
    const cfg = this.store.getConfig();
    const isGroup = msg?.chat?.type === 'group' || msg?.chat?.type === 'supergroup';
    if (isGroup && !cfg.telegram.traLoiNhom) return;
    if (isGroup && cfg.telegram.tenGoi) {
      const norm = stripDiacritics(text.toLowerCase());
      const trigger = stripDiacritics(cfg.telegram.tenGoi.toLowerCase());
      if (!norm.includes(trigger)) return;
    }
    const name = [msg?.from?.first_name, msg?.from?.last_name].filter(Boolean).join(' ') || msg?.from?.username || chatId;
    const reply = await this.brain.reply('telegram', chatId, text, {
      msgId: `tg-${msg.message_id}`,
      tenNguoi: name,
      tenCuoc: isGroup ? msg.chat?.title || name : name,
      loai: isGroup ? 'nhom' : 'rieng',
      maNguoi: String(msg?.from?.id || chatId),
    });
    if (reply) {
      try {
        await this.send('telegram', chatId, reply);
      } catch (e: any) {
        this.store.recordMessage('telegram', chatId, { vai: 'loi', chu: `Chưa gửi tới Telegram: ${e?.message || e}` });
      }
    }
  }

  getStatus() {
    const cfg = this.store.getConfig();
    return {
      zalo: { trangThai: cfg.zalo.daHieuRuiRo ? 'chưa kết nối (zca-js tắt mặc định)' : 'chưa bật' },
      zaloOA: {
        trangThai: cfg.zaloOA.loi
          ? `lỗi: ${cfg.zaloOA.loi}`
          : cfg.zaloOA.accessToken
          ? 'đã cấu hình'
          : 'chưa kết nối',
      },
      facebook: {
        trangThai: cfg.facebook.trang.length ? `${cfg.facebook.trang.length} Fanpage` : 'chưa kết nối',
        thieuAppSecret: cfg.facebook.trang.length > 0 && !cfg.facebook.appSecret,
      },
      telegram: { trangThai: cfg.telegram.token ? 'đã cấu hình' : 'chưa kết nối' },
      web: { trangThai: 'sẵn sàng (/web/widget.js)' },
    };
  }
}
