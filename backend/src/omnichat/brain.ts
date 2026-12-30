import axios from 'axios';
import { OmniChatStore, stripDiacritics } from './store.js';
import { handleTaskCommand } from './tasks-report.js';
import { OmniChannel, OmniConfig, OmniQuickFaq } from './types.js';

export const FALLBACK_MODELS = ['deepseek-v4-flash', 'claude-haiku-5-5', 'deepseek-v4.1-flash'];
const MAX_HISTORY = 6;
const MAX_MSG_CHARS = 500;
const MODEL_MEMO_MS = 30 * 60_000;
const DEFAULT_WAIT_REPLY = 'Dạ câu này em xin phép kiểm tra lại rồi báo anh/chị ngay ạ.';

const unavailableModels = new Map<string, number>();
let cachedModelList: { luc: number; models: Array<{ id: string; ten: string; dat: boolean }> } = {
  luc: 0,
  models: [],
};

const isModelUnavailable = (err: any) =>
  (err?.status === 404 || err?.status === 400) &&
  /không bán model|model_not_found|\/v1\/chat\/models/i.test(String(err?.message || ''));

function buildModelOrder(...choices: string[]): string[] {
  const now = Date.now();
  const isFreshDead = (m: string) => {
    const t = unavailableModels.get(m);
    return Boolean(t && now - t < MODEL_MEMO_MS);
  };
  const unique = [...new Set(choices.filter(Boolean))];
  const live = [...new Set([...unique.filter((m) => !isFreshDead(m)), ...FALLBACK_MODELS.filter((m) => !isFreshDead(m))])];
  return live.length ? live : [...FALLBACK_MODELS];
}

export async function fetchAvailableModels(baseUrl: string, apiKey: string) {
  if (cachedModelList.models.length && Date.now() - cachedModelList.luc < MODEL_MEMO_MS) {
    return cachedModelList.models;
  }
  const base = String(baseUrl || 'https://revidapi.com').replace(/\/+$/, '');
  try {
    const headers: Record<string, string> = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const res = await axios.get(`${base}/v1/chat/models`, { headers, timeout: 10_000 });
    const raw: any[] = res.data?.data || [];
    const models = raw
      .filter((m) => m?.id && !m.free)
      .sort((a, b) => (a.credits_out_per_m || 0) - (b.credits_out_per_m || 0))
      .map((m) => ({
        id: String(m.id),
        ten: String(m.label || m.id),
        dat: (m.credits_out_per_m || 0) > 1000,
      }));
    if (models.length) {
      cachedModelList = { luc: Date.now(), models };
      for (const m of models) unavailableModels.delete(m.id);
    }
    return cachedModelList.models;
  } catch {
    return cachedModelList.models;
  }
}

export function stripReasoning(raw: string): string {
  let s = String(raw || '').replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '').trim();
  const metaRe =
    /^(?:(?:người dùng|khách(?: hàng)?|user|the user)\s+(?:hỏi|muốn|đang|vừa|is|wants|asked|asks)|(?:tôi|mình|em) (?:sẽ|cần|nên) (?:trả lời|viết|giữ|kiểm tra)|i(?:'ll| will| should| need to| must)\b|let me\b|okay[,.]|ok[,.] |so the user\b|i'm going to\b)/iu;
  for (let i = 0; i < 3; i++) {
    const [first, ...rest] = s.split(/\n+/);
    if (!rest.length || !metaRe.test(first.trim())) break;
    s = rest.join('\n').trim();
  }
  s = s
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/`([^`]+)`/g, '$1');
  return s.trim();
}

export function isShortFollowUp(text: string): boolean {
  const t = String(text || '').trim();
  return (
    t.length < 18 ||
    /(?<!\p{L})(?:cái (?:này|đó|kia)|mẫu (?:này|đó|kia)|nó|loại (?:này|đó)|sp này)(?!\p{L})/iu.test(t)
  );
}

function matchQuickFaq(list: OmniQuickFaq[], text: string): string | null {
  const norm = stripDiacritics(text.toLowerCase()).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const item of list || []) {
    const triggers = String(item.khi || '')
      .split('|')
      .map((x) => stripDiacritics(x.toLowerCase()).trim())
      .filter(Boolean);
    if (triggers.some((t) => norm === t || norm.includes(t))) return item.tra;
  }
  return null;
}

function isWithinWorkingHours(range: string): boolean {
  const m = /^(\d\d):(\d\d)-(\d\d):(\d\d)$/.exec(String(range || '').trim());
  if (!m) return true;
  const vn = new Date(Date.now() + 7 * 3600_000);
  const mins = vn.getUTCHours() * 60 + vn.getUTCMinutes();
  const a = Number(m[1]) * 60 + Number(m[2]);
  const b = Number(m[3]) * 60 + Number(m[4]);
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b;
}

function extractCustomerInfo(text: string, fallbackName?: string, existing?: Record<string, string>) {
  const found: Record<string, string> = {};
  const phone = /(?:\+?84|0)(?:[\s.-]?\d){9}\b/.exec(text);
  if (phone) found['SĐT'] = phone[0].replace(/[\s.-]/g, '');
  const email = /[\w.+-]+@[\w-]+\.[\w.]+/.exec(text);
  if (email) found['Email'] = email[0];
  const name = /(?:tên (?:em|anh|chị|mình|tôi) là|(?:em|anh|chị|mình|tôi) tên(?: là)?)\s+([\p{L} ]{2,30}?)(?=[,.!?\n]|$)/iu.exec(text);
  if (name) found['Tên'] = name[1].trim();
  const addr = /(?:địa chỉ(?: (?:em|anh|chị|mình|của \S+))?(?: là)?|giao (?:về|tới|đến|cho \S+ ở)|ship (?:về|tới|đến)|nhà (?:em|anh|chị|mình) ở)[:\s]+([^\n]{6,160})/i.exec(text);
  if (addr) {
    const cleaned = addr[1]
      .replace(/[\s,.!]*(?:nhé|nha|nhá|ạ|nhe|đó|nhen|với|giúp (?:em|mình)|luôn)?[\s.!?]*$/iu, '')
      .trim();
    const looksLikeQuestion = /\?|(?<!\p{L})(?:đâu|gì|nào|không|ko|chưa|nhớ)(?!\p{L})/iu.test(cleaned);
    const looksLikeAddr =
      /\d|(?<!\p{L})(?:đường|phố|phường|xã|quận|huyện|tp|thành phố|tỉnh|thôn|ấp|ngõ|hẻm|kiệt)(?!\p{L})/iu.test(cleaned);
    if (cleaned.length >= 6 && !looksLikeQuestion && looksLikeAddr) found['Địa chỉ'] = cleaned;
  }
  if (!found['Tên'] && !existing?.['Tên'] && fallbackName) {
    found['Tên'] = String(fallbackName).replace(/ · .*$/, '');
  }
  return found;
}

export class OmniBrain {
  private seenIds = new Map<string, number>();
  private lastCall = new Map<string, number>();
  private waiting = new Map<string, number>();
  private cache = new Map<string, { chu: string; luc: number }>();
  public modelWarning = '';
  public sendChannelFn: ((kenh: OmniChannel, ma: string, chu: string, loai?: 'rieng' | 'nhom') => Promise<void>) | null = null;

  constructor(private store: OmniChatStore) {}

  private isDuplicate(msgId?: string): boolean {
    if (!msgId) return false;
    const now = Date.now();
    for (const [k, t] of this.seenIds) {
      if (now - t > 600_000) this.seenIds.delete(k);
    }
    if (this.seenIds.has(msgId)) return true;
    this.seenIds.set(msgId, now);
    return false;
  }

  private async callAI(
    cfg: OmniConfig,
    model: string,
    payload: {
      cau: string;
      doan: string[];
      coTaiLieu: boolean;
      lichSu: Array<{ role: 'user' | 'assistant'; content: string }>;
      tenNguoi?: string;
      ghiNho: Record<string, string>;
      kenh: string;
    },
    timeoutMs: number
  ): Promise<{ chu: string; token: number }> {
    const base = String(cfg.coSo || 'https://revidapi.com').replace(/\/+$/, '');
    const apiKey = String(cfg.khoa || process.env.REVIDAPI_KEY || '').trim();
    if (!apiKey) {
      throw Object.assign(new Error('Chưa cấu hình API Key trong OmniChat (hoặc REVIDAPI_KEY).'), { status: 401 });
    }

    // Primary: RevidAPI /v1/kenh-chat/tra-loi when pointed at revidapi.com
    if (base.includes('revidapi.com')) {
      try {
        const res = await axios.post(
          `${base}/v1/kenh-chat/tra-loi`,
          {
            cau: payload.cau,
            doan: payload.doan,
            co_tai_lieu: payload.coTaiLieu,
            vai_tro: cfg.vaiTro,
            lich_su: payload.lichSu,
            ten_nguoi: payload.tenNguoi,
            ghi_nho: payload.ghiNho,
            kenh: payload.kenh,
            model,
            max_tokens: Math.max(cfg.toiDaRa || 800, 600),
          },
          {
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            timeout: timeoutMs,
          }
        );
        return {
          chu: stripReasoning(res.data?.choices?.[0]?.message?.content || ''),
          token: Number(res.data?.usage?.prompt_tokens || 0) + Number(res.data?.usage?.completion_tokens || 0),
        };
      } catch (err: any) {
        const status = err?.response?.status;
        const msg = err?.response?.data?.error?.message || err?.message || `HTTP ${status}`;
        if (status && status !== 404) {
          throw Object.assign(new Error(msg), { status });
        }
        // If endpoint missing, fall through to OpenAI-compatible /v1/chat/completions
      }
    }

    // OpenAI-compatible fallback (works with RevidAPI, OpenRouter, OmniRoute, NVIDIA, etc.)
    const sysLines = [
      cfg.vaiTro,
      'Chỉ trả lời ngắn gọn, lịch sự bằng tiếng Việt, không dùng markdown đậm/tiêu đề.',
      'Nếu khách tự cung cấp thông tin mới (SĐT, tên, địa chỉ, nhu cầu), cuối câu có thể gắn [[NHO: Khóa=Giá trị]].',
    ];
    if (payload.coTaiLieu) {
      sysLines.push(
        payload.doan.length
          ? `Tài liệu tham khảo (chỉ trả lời dựa trên thông tin này, không bịa):\n---\n${payload.doan.join('\n---\n')}\n---`
          : 'Không tìm thấy đoạn tài liệu khớp. Nếu câu hỏi cần thông tin cụ thể của shop, hãy nói em sẽ kiểm tra lại rồi báo ngay.'
      );
    }
    if (Object.keys(payload.ghiNho).length) {
      sysLines.push(`Thông tin khách đã biết: ${JSON.stringify(payload.ghiNho)}`);
    }

    try {
      const res = await axios.post(
        `${base}/v1/chat/completions`,
        {
          model,
          max_tokens: Math.max(cfg.toiDaRa || 800, 600),
          messages: [
            { role: 'system', content: sysLines.join('\n') },
            ...payload.lichSu,
            { role: 'user', content: payload.cau },
          ],
        },
        {
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          timeout: timeoutMs,
        }
      );
      return {
        chu: stripReasoning(res.data?.choices?.[0]?.message?.content || ''),
        token: Number(res.data?.usage?.prompt_tokens || 0) + Number(res.data?.usage?.completion_tokens || 0),
      };
    } catch (err: any) {
      const status = err?.response?.status;
      const msg = err?.response?.data?.error?.message || err?.message || `HTTP ${status || 'error'}`;
      throw Object.assign(new Error(msg), { status });
    }
  }

  private async escalateToOwner(khoa: string, question: string, name?: string, loai?: 'rieng' | 'nhom'): Promise<boolean> {
    const cfg = this.store.getConfig();
    if (!cfg.chuyenChu || !cfg.baoChu?.kenh || !this.sendChannelFn || loai === 'nhom') return false;
    const { so } = this.store.createOrAppendTicket(khoa, question, name || '');
    const kenh = khoa.split(':')[0];
    const label =
      ({ zalo: 'Zalo', zalo2: 'Zalo 2', zalo3: 'Zalo 3', 'zalo-oa': 'Zalo OA', fb: 'Fanpage', telegram: 'Telegram', web: 'Web' } as Record<string, string>)[kenh] || kenh;
    try {
      await this.sendChannelFn(
        cfg.baoChu.kenh,
        cfg.baoChu.ma,
        `#${so} · ${name || 'Khách'} (${label}) hỏi:\n${question.slice(0, 600)}\n\nTrả lời khách: gõ #${so} rồi nội dung.`
      );
      return true;
    } catch (e: any) {
      this.store.log({ kenh: 'chu', loi: `Không báo được chủ: ${e?.message || e}` });
      return false;
    }
  }

  private async handleOwnerOrStaffCommand(kenh: OmniChannel, ma: string, text: string, name?: string): Promise<string | undefined> {
    const cfg = this.store.getConfig();
    const trimmed = text.trim();

    if (cfg.maChu && trimmed.toUpperCase() === cfg.maChu) {
      this.store.updateConfig({ baoChu: { kenh, ma: String(ma), ten: name || '', luc: Date.now() } });
      return 'Đã nối tài khoản Chủ shop. Câu hỏi bot chưa trả lời được sẽ gửi về đây kèm mã #số. Trả lời khách: #số nội dung.';
    }

    const isOwner = Boolean(cfg.baoChu && cfg.baoChu.kenh === kenh && cfg.baoChu.ma === String(ma));
    const linkMatch = /^#\s?t[oôố]i\s+(\S+)$/i.exec(trimmed);
    if (linkMatch && !isOwner) {
      const nv = cfg.nhanVien.find((n) => String(n.ma || '').toUpperCase() === linkMatch[1].toUpperCase());
      if (!nv) return `Không thấy nhân viên mã ${linkMatch[1]}. Kiểm tra mã trên bảng Nhân viên.`;
      this.store.updateConfig({
        nvKenh: { ...cfg.nvKenh, [nv.id]: { kenh, ma: String(ma), luc: Date.now() } },
      });
      return `Chào ${nv.ten}. Từ giờ việc chủ giao và nhắc hạn sẽ gửi về đây. Gõ #ds xem việc của mình, #xong <mã> khi xong.`;
    }

    const staffId = !isOwner
      ? Object.entries(cfg.nvKenh || {}).find(([, k]) => k.kenh === kenh && k.ma === String(ma))?.[0] || null
      : null;
    if (!isOwner && !staffId) return undefined;

    const cmdResult = handleTaskCommand(this.store, trimmed, Date.now(), staffId);
    if (cmdResult) {
      if (typeof cmdResult === 'string') return cmdResult;
      const { reply, task } = cmdResult;
      if (!staffId && task.nguoiId && cfg.nvKenh[task.nguoiId] && /^Đã tạo/.test(reply)) {
        const dest = cfg.nvKenh[task.nguoiId];
        this.sendChannelFn?.(
          dest.kenh,
          dest.ma,
          `📌 Việc mới từ chủ: ${task.ten}${task.han ? ` (hạn ${task.han.split('-').reverse().slice(0, 2).join('/')})` : ''}. Xong gõ: #xong ${task.id.slice(-4)}`
        ).catch(() => {});
      }
      if (staffId && cfg.baoChu?.kenh && /^Đã đánh dấu xong/.test(reply)) {
        const nvName = cfg.nhanVien.find((n) => n.id === staffId)?.ten || 'Nhân viên';
        this.sendChannelFn?.(cfg.baoChu.kenh, cfg.baoChu.ma, `✅ ${nvName} báo xong: ${task.ten}`).catch(() => {});
      }
      return reply;
    }

    if (!isOwner) {
      return trimmed.startsWith('#') ? 'Gõ #ds xem việc của mình, #xong <mã> khi xong.' : undefined;
    }

    const replyTicket = /^#\s?(\d{3,6})\s+([\s\S]+)$/.exec(trimmed);
    if (!replyTicket) {
      return trimmed.startsWith('#') ? 'Gõ đúng dạng: #số nội dung (ví dụ: #1001 Dạ bên em có ship COD ạ).' : undefined;
    }

    const ticket = this.store.getTicket(replyTicket[1]);
    if (!ticket) return `Không thấy vé #${replyTicket[1]} (vé chỉ giữ 3 ngày).`;
    const answer = replyTicket[2].trim();
    const [custKenh, ...custMaParts] = ticket.khoa.split(':');
    const custMa = custMaParts.join(':');
    const conv = this.store.getConversation(ticket.khoa);

    try {
      await this.sendChannelFn?.(custKenh as OmniChannel, custMa, answer, conv?.loai);
      this.store.recordMessage(custKenh as OmniChannel, custMa, { vai: 'nhan_vien', chu: answer, nguon: 'Chủ shop' });
      if (Date.now() - ticket.luc >= 30 * 60_000) {
        this.store.recordLearned(ticket.hoi, answer, 'cho', ticket.khoa);
      }
      this.store.closeTicket(ticket.so);
      return `Đã gửi cho ${ticket.ten || 'khách'} (#${ticket.so}). Câu này đã vào mục chờ duyệt để bot học.`;
    } catch (e: any) {
      return `Chưa gửi được cho khách #${ticket.so}: ${e?.message || e}`;
    }
  }

  async reply(
    kenh: OmniChannel,
    ma: string,
    text: string,
    opts: { msgId?: string; tenNguoi?: string; tenCuoc?: string; loai?: 'rieng' | 'nhom'; maNguoi?: string; forceTest?: boolean } = {}
  ): Promise<string | null> {
    const cfg = this.store.getConfig();
    const cleanText = String(text || '').trim();
    if (!cleanText || (!opts.forceTest && this.isDuplicate(opts.msgId))) return null;

    if (!opts.forceTest) {
      const cmdReply = await this.handleOwnerOrStaffCommand(kenh, ma, cleanText, opts.tenCuoc || opts.tenNguoi);
      if (cmdReply !== undefined) return cmdReply;
    }

    const khoa = this.store.recordMessage(kenh, ma, {
      vai: 'khach',
      chu: opts.tenNguoi ? `${opts.tenNguoi}: ${cleanText}` : cleanText,
      ten: opts.tenCuoc,
      loai: opts.loai,
    });

    if (!opts.forceTest) {
      if (!cfg.bat) return null;
      if (this.store.isTakenOver(khoa)) return null;
      if (cfg.botImKhiGiao && this.store.getConversation(khoa)?.giao) return null;
      if ((cfg.boQua || []).includes(khoa)) return null;
      if (!isWithinWorkingHours(cfg.gio)) {
        if (cfg.ngoaiGio) this.store.recordMessage(kenh, ma, { vai: 'bot', chu: cfg.ngoaiGio, token: 0, nguon: 'ngoài giờ' });
        return cfg.ngoaiGio || null;
      }

      const waitMs = 3000 - (Date.now() - (this.lastCall.get(khoa) || 0));
      if (waitMs > 0) {
        if ((this.waiting.get(khoa) || 0) >= 2) return null;
        this.waiting.set(khoa, (this.waiting.get(khoa) || 0) + 1);
        await new Promise((r) => setTimeout(r, waitMs));
        this.waiting.set(khoa, Math.max(0, (this.waiting.get(khoa) || 1) - 1));
      }
      this.lastCall.set(khoa, Date.now());
    }

    // 1. Quick FAQ (0 token)
    const quick = matchQuickFaq(cfg.hoiNhanh, cleanText);
    if (quick) {
      this.store.recordMessage(kenh, ma, { vai: 'bot', chu: quick, token: 0, nguon: 'hỏi nhanh' });
      return quick;
    }

    // 2. Short follow-up context chaining
    const prevCustomerMsg = this.store
      .getRecentContext(khoa, 4)
      .slice(0, -1)
      .reverse()
      .find((m) => m.vai === 'khach')?.chu;
    const searchQuery = isShortFollowUp(cleanText) && prevCustomerMsg
      ? `${prevCustomerMsg.slice(0, 300)} ${cleanText}`
      : cleanText;

    // 3. 6-hour response cache
    const cacheKey = !isShortFollowUp(cleanText)
      ? `${stripDiacritics(cleanText.toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim()}|${this.store.getDocSignature()}`
      : '';
    if (cacheKey && !opts.forceTest) {
      const hit = this.cache.get(cacheKey);
      if (hit && Date.now() - hit.luc < 6 * 3600_000) {
        this.store.recordMessage(kenh, ma, { vai: 'bot', chu: hit.chu, token: 0, nguon: 'nhớ đệm' });
        return hit.chu;
      }
    }

    // 4. Local RAG document search (max 3 chunks / 2400 chars)
    const chunks = this.store.searchDocs(searchQuery);
    const hasDocs = this.store.listDocs().length > 0;
    const isQuestion = /\?|(?<!\p{L})(?:không|ko|k|chưa|gì|nào|sao|bao nhiêu|bao lâu|mấy|đâu|có .+ ko)(?!\p{L})/iu.test(cleanText);
    if (hasDocs && !chunks.length && isQuestion) {
      this.store.recordLearned(cleanText, '', 'thieu', khoa);
      if (!opts.forceTest && (await this.escalateToOwner(khoa, cleanText, opts.tenCuoc || opts.tenNguoi, opts.loai))) {
        const wait = cfg.cauCho || DEFAULT_WAIT_REPLY;
        this.store.recordMessage(kenh, ma, { vai: 'bot', chu: wait, token: 0, nguon: 'chuyển chủ' });
        return wait;
      }
    }

    // 5. Auto-extract customer memory
    const personKey = opts.maNguoi ? `${kenh}:${opts.maNguoi}` : khoa;
    const existingMem = this.store.getMemory(personKey);
    const extracted = extractCustomerInfo(
      cleanText,
      opts.loai === 'nhom' ? opts.tenNguoi : opts.tenCuoc,
      existingMem
    );
    const memory = Object.keys(extracted).length ? this.store.setMemory(personKey, extracted) : existingMem;

    const history = this.store
      .getRecentContext(khoa, MAX_HISTORY + 1)
      .slice(0, -1)
      .map((m) => ({
        role: (m.vai === 'khach' ? 'user' : 'assistant') as 'user' | 'assistant',
        content: m.chu.slice(0, MAX_MSG_CHARS),
      }));

    try {
      const order = buildModelOrder(cfg.model, cfg.modelDuPhong);
      let result: { chu: string; token: number } | null = null;
      let usedModel = order[0];
      let retriesLeft = cfg.modelDuPhong && cfg.modelDuPhong !== cfg.model ? 1 : 0;

      for (let i = 0; i < order.length; i++) {
        const m = order[i];
        try {
          result = await this.callAI(
            cfg,
            m,
            {
              cau: cleanText.slice(0, 3800),
              doan: chunks.map((c) => c.chu),
              coTaiLieu: hasDocs,
              lichSu: history,
              tenNguoi: opts.tenNguoi,
              ghiNho: memory,
              kenh,
            },
            i === 0 ? Math.max(5, cfg.hanGiay || 12) * 1000 : 30_000
          );
          usedModel = m;
          break;
        } catch (err: any) {
          if (isModelUnavailable(err)) {
            unavailableModels.set(m, Date.now());
            if (i < order.length - 1) continue;
          } else if (!err?.status && retriesLeft-- > 0) {
            continue;
          }
          throw err;
        }
      }
      if (!result) return null;

      // Extract [[NHO: key=val; ...]] from AI reply
      const memMatch = /\[\[NHO:([\s\S]*?)\]\]/.exec(result.chu);
      let answer = result.chu.replace(/\[\[NHO:[\s\S]*?(?:\]\]|$)/g, '').trim();
      if (memMatch) {
        const patch: Record<string, string> = {};
        for (const pair of memMatch[1].split(';')) {
          const [k, ...v] = pair.split('=');
          const key = k?.trim();
          const val = v.join('=').trim();
          if (key && val && key.length <= 30 && !/^(?:không|chưa|n\/a|null|-)$/i.test(val)) {
            patch[key] = val;
          }
        }
        if (Object.keys(patch).length) this.store.setMemory(personKey, patch);
      }

      const skipped = [cfg.model, cfg.modelDuPhong].filter((m) => m && m !== usedModel && unavailableModels.has(m));
      this.modelWarning = skipped.length
        ? `Model ${[...new Set(skipped)].join(', ')} ngừng bán — bot đang tạm dùng ${usedModel}.`
        : '';

      if (!answer) return null;
      if (hasDocs && chunks.length && /chưa có thông tin|không có thông tin|chưa rõ|để em (?:kiểm tra|báo)/iu.test(answer)) {
        this.store.recordLearned(cleanText, '', 'thieu', khoa);
        if (!opts.forceTest) await this.escalateToOwner(khoa, cleanText, opts.tenCuoc || opts.tenNguoi, opts.loai);
      }
      if (cacheKey && chunks.length && !Object.values(memory).some((v) => v && answer.includes(v))) {
        if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(cacheKey, { chu: answer, luc: Date.now() });
      }
      const sourceNames = [...new Set(chunks.map((c) => c.nguon))].join(', ');
      this.store.recordMessage(kenh, ma, {
        vai: 'bot',
        chu: answer,
        token: result.token,
        nguon: sourceNames || usedModel,
      });
      return answer;
    } catch (err: any) {
      const msg = String(err?.message || err);
      this.store.log({ kenh, cuoc: ma, vao: cleanText, loi: msg });
      if (err?.status === 403 || isModelUnavailable(err)) {
        this.modelWarning = msg;
        return null;
      }
      if (err?.status === 402) return null;
      if (cfg.khiLoi) {
        this.store.recordMessage(kenh, ma, { vai: 'bot', chu: cfg.khiLoi, token: 0, nguon: 'fallback' });
      }
      return cfg.khiLoi || null;
    }
  }
}
