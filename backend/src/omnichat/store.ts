import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { globalWorkflowStore } from '../storage/store.js';
import {
  LearnedStatus,
  MessageRole,
  OmniChannel,
  OmniConfig,
  OmniConversation,
  OmniDbData,
  OmniDoc,
  OmniLearnedQA,
  OmniLogEntry,
  OmniMessage,
  OmniTaskItem,
  OmniTicket,
} from './types.js';

export const TAKEOVER_MINUTES = 120;
const RETENTION_DAYS = 90;
const CHUNK_SIZE = 700;
const CHUNK_OVERLAP = 120;
export const MAX_RAG_CHUNKS = 3;
export const MAX_RAG_CHARS = 2400;

const STOP_WORDS = new Set(
  (
    'la cua va co cho voi nhung cac mot nay do thi ma de duoc khong ' +
    'toi ban anh chi em minh oi a nhe nha the nao gi sao ko k vay ha shop ad admin'
  ).split(' ')
);

export function stripDiacritics(input: string): string {
  return String(input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D');
}

export function tokenize(input: string): string[] {
  return stripDiacritics(String(input || '').toLowerCase())
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

function chunkText(text: string): string[] {
  const clean = String(text || '')
    .replace(/\r/g, '')
    .replace(/[ \t]{3,}/g, '  ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!clean) return [];
  const out: string[] = [];
  for (let i = 0; i < clean.length; i += CHUNK_SIZE - CHUNK_OVERLAP) {
    let part = clean.slice(i, i + CHUNK_SIZE);
    const end = Math.max(part.lastIndexOf('. '), part.lastIndexOf('\n'));
    if (i + CHUNK_SIZE < clean.length && end > CHUNK_SIZE * 0.6) {
      part = part.slice(0, end + 1);
    }
    if (part.trim()) out.push(part.trim());
    if (i + CHUNK_SIZE >= clean.length) break;
  }
  return out;
}

export function defaultOmniConfig(): OmniConfig {
  return {
    bat: true,
    coSo: 'https://revidapi.com',
    khoa: '',
    model: 'deepseek-v4-flash',
    modelDuPhong: 'claude-haiku-5-5',
    hanGiay: 12,
    toiDaRa: 800,
    vaiTro: "Bạn là nhân viên tư vấn của cửa hàng. Xưng 'em', gọi khách là 'anh/chị'.",
    gio: '',
    ngoaiGio: '',
    khiLoi: '',
    hoiNhanh: [],
    the: [
      { id: 't1', ten: 'Khách mới', mau: '#1c7ed6' },
      { id: 't2', ten: 'Đang tư vấn', mau: '#f08c00' },
      { id: 't3', ten: 'Đã chốt đơn', mau: '#2f9e44' },
      {
        id: 't4',
        ten: 'Khách sỉ',
        mau: '#7048e8',
        tu: 'giá sỉ, lấy sỉ, mua sỉ, mua buôn, bán buôn, giá buôn, đại lý, số lượng lớn',
      },
      {
        id: 't5',
        ten: 'Khiếu nại',
        mau: '#e03131',
        tu: 'khiếu nại, hoàn tiền, trả hàng, hàng lỗi, bị hỏng, lừa đảo',
      },
    ],
    mau: [
      { tat: 'chao', chu: 'Dạ em chào anh/chị, em có thể hỗ trợ gì cho mình ạ?' },
      { tat: 'sdt', chu: 'Anh/chị cho em xin số điện thoại và địa chỉ nhận hàng để em lên đơn ạ.' },
      { tat: 'camon', chu: 'Dạ em cảm ơn anh/chị đã ủng hộ shop ạ!' },
    ],
    chuyenChu: false,
    cauCho: 'Dạ câu này em xin phép kiểm tra lại rồi báo anh/chị ngay ạ.',
    tuChiaKhach: false,
    botImKhiGiao: false,
    boQua: [],
    maChu: 'CHU-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    nvKenh: {},
    zalo: { traLoiNhom: false, tenGoi: '', daHieuRuiRo: false },
    zaloOA: {},
    facebook: { maXacMinh: crypto.randomBytes(12).toString('hex'), trang: [] },
    telegram: { token: '', traLoiNhom: false, tenGoi: '' },
    web: { ten: 'Tư vấn', mau: '#2f9e44', chao: 'Dạ em chào anh/chị, em có thể giúp gì ạ?' },
    chamSoc: { bat: false, buoc: [] },
    baoCao: { bat: false, gioSang: '07:30', gioToi: '21:00', gioNhacHan: '09:00' },
    nhanVien: [],
  };
}

function emptyDb(): OmniDbData {
  return {
    config: defaultOmniConfig(),
    docs: [],
    conversations: [],
    messages: [],
    memories: [],
    learned: [],
    tickets: { nextNo: 1000, items: {} },
    careLogs: [],
    tasks: [],
    logs: [],
    nextMessageId: 1,
    nextLearnedId: 1,
  };
}

/**
 * OmniChatStore — JSON file-backed storage (data/omnichat.json).
 * Works identically across Node 20/22/26 without requiring node:sqlite,
 * and integrates cleanly with VinceAuto CloudBackup (AES-256-GCM GitHub Gist).
 */
export class OmniChatStore {
  private data: OmniDbData;
  private saveTimer?: NodeJS.Timeout;

  constructor() {
    this.data = this.load();
    this.cleanupOld();
    const t = setInterval(() => this.cleanupOld(), 24 * 3600_000);
    t.unref?.();
  }

  private filePath(): string {
    return path.join(globalWorkflowStore.getDataDir(), 'omnichat.json');
  }

  private load(): OmniDbData {
    try {
      const p = this.filePath();
      if (!fs.existsSync(p)) return emptyDb();
      const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
      const def = defaultOmniConfig();
      return {
        ...emptyDb(),
        ...raw,
        config: {
          ...def,
          ...(raw?.config || {}),
          zalo: { ...def.zalo, ...(raw?.config?.zalo || {}) },
          zaloOA: { ...def.zaloOA, ...(raw?.config?.zaloOA || {}) },
          facebook: { ...def.facebook, ...(raw?.config?.facebook || {}) },
          telegram: { ...def.telegram, ...(raw?.config?.telegram || {}) },
          web: { ...def.web, ...(raw?.config?.web || {}) },
          chamSoc: { ...def.chamSoc, ...(raw?.config?.chamSoc || {}) },
          baoCao: { ...def.baoCao, ...(raw?.config?.baoCao || {}) },
        },
        tickets: raw?.tickets?.items ? raw.tickets : { nextNo: 1000, items: {} },
      };
    } catch {
      return emptyDb();
    }
  }

  reload(): void {
    this.data = this.load();
  }

  private persistNow(): void {
    try {
      const p = this.filePath();
      const dir = path.dirname(p);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const tmp = `${p}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
      fs.renameSync(tmp, p);
    } catch (e: any) {
      console.error('[OmniChatStore] Save failed:', e?.message || e);
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      this.persistNow();
    }, 150);
    this.saveTimer.unref?.();
  }

  flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = undefined;
    }
    this.persistNow();
  }

  // ---- Config ----
  getConfig(): OmniConfig {
    return this.data.config;
  }

  updateConfig(patch: Partial<OmniConfig>): OmniConfig {
    this.data.config = { ...this.data.config, ...patch };
    this.persistNow();
    return this.data.config;
  }

  // ---- Audit Logs ----
  log(entry: Omit<OmniLogEntry, 'luc'>): void {
    this.data.logs.push({
      luc: new Date().toISOString(),
      kenh: entry.kenh,
      cuoc: entry.cuoc,
      vao: entry.vao ? String(entry.vao).slice(0, 300) : undefined,
      ra: entry.ra ? String(entry.ra).slice(0, 300) : undefined,
      loi: entry.loi ? String(entry.loi).slice(0, 300) : undefined,
    });
    if (this.data.logs.length > 500) {
      this.data.logs = this.data.logs.slice(-300);
    }
    this.scheduleSave();
  }

  getLogs(limit = 100): OmniLogEntry[] {
    return this.data.logs.slice(-limit).reverse();
  }

  // ---- Retention Cleanup ----
  cleanupOld(): void {
    const cutoff = Date.now() - RETENTION_DAYS * 86400_000;
    this.data.messages = this.data.messages.filter((m) => m.luc >= cutoff);
    this.data.conversations = this.data.conversations.filter(
      (c) => c.luc >= cutoff || c.the.length > 0
    );
    const ticketCutoff = Date.now() - 3 * 86400_000;
    const keptTickets: Record<string, OmniTicket> = {};
    for (const [k, v] of Object.entries(this.data.tickets.items).slice(-200)) {
      if (v.luc >= ticketCutoff) keptTickets[k] = v;
    }
    this.data.tickets.items = keptTickets;
    this.data.careLogs = this.data.careLogs.filter((l) => l.luc >= cutoff);
    this.scheduleSave();
  }

  // ---- RAG Documents ----
  listDocs(): Array<{ ten: string; doan: number; kb: number; kyTu: number; luc: number }> {
    return [...this.data.docs]
      .sort((a, b) => b.luc - a.luc)
      .map((d) => ({
        ten: d.ten,
        doan: d.chunks.length,
        kb: Math.ceil(d.chu.length / 1024),
        kyTu: d.chu.length,
        luc: d.luc,
      }));
  }

  getDocSignature(): string {
    return this.data.docs.map((d) => `${d.ten}:${d.chu.length}`).join(',');
  }

  saveDoc(name: string, content: string): string {
    const cleanName = path
      .basename(String(name || 'tai-lieu'))
      .replace(/[^\p{L}\p{N}._-]+/gu, '-')
      .slice(0, 80);
    const finalName = /\.(txt|md|csv)$/i.test(cleanName) ? cleanName : `${cleanName}.txt`;
    const body = String(content || '');
    const doc: OmniDoc = { ten: finalName, chu: body, luc: Date.now(), chunks: chunkText(body) };
    const idx = this.data.docs.findIndex((d) => d.ten === finalName);
    if (idx >= 0) this.data.docs[idx] = doc;
    else this.data.docs.push(doc);
    this.persistNow();
    return finalName;
  }

  deleteDoc(name: string): void {
    this.data.docs = this.data.docs.filter((d) => d.ten !== name);
    this.persistNow();
  }

  /** BM25-inspired relevance search across chunked documents (zero external DB). */
  searchDocs(query: string, extraKeywords: string[] = []): Array<{ nguon: string; chu: string }> {
    const terms = [...new Set([...tokenize(query), ...extraKeywords.flatMap(tokenize)])].slice(0, 40);
    if (!terms.length || !this.data.docs.length) return [];

    const allChunks: Array<{ ten: string; chu: string; tokens: Set<string>; tf: Map<string, number> }> = [];
    const df = new Map<string, number>();

    for (const doc of this.data.docs) {
      for (const chu of doc.chunks) {
        const toks = tokenize(chu);
        const tf = new Map<string, number>();
        for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
        const unique = new Set(toks);
        for (const t of unique) df.set(t, (df.get(t) || 0) + 1);
        allChunks.push({ ten: doc.ten, chu, tokens: unique, tf });
      }
    }

    const total = allChunks.length || 1;
    const scored: Array<{ ten: string; chu: string; score: number; matched: string[] }> = [];

    for (const chunk of allChunks) {
      const matched = terms.filter((t) => chunk.tokens.has(t));
      if (!matched.length) continue;
      // Same coverage gate as original kho-tai-lieu.mjs
      const passesCoverage =
        matched.length >= Math.min(2, terms.length) || matched.some((t) => t.length >= 5);
      if (!passesCoverage) continue;

      let score = 0;
      for (const t of matched) {
        const tf = chunk.tf.get(t) || 0;
        const idf = Math.log(1 + (total - (df.get(t) || 0) + 0.5) / ((df.get(t) || 0) + 0.5));
        score += (tf / (tf + 1.2)) * idf;
      }
      scored.push({ ten: chunk.ten, chu: chunk.chu, score, matched });
    }

    scored.sort((a, b) => b.score - a.score || b.matched.length - a.matched.length);
    const results: Array<{ nguon: string; chu: string }> = [];
    let remaining = MAX_RAG_CHARS;
    for (const item of scored.slice(0, MAX_RAG_CHUNKS)) {
      if (remaining <= 100) break;
      results.push({ nguon: item.ten, chu: item.chu.slice(0, remaining) });
      remaining -= item.chu.length;
    }
    return results;
  }

  // ---- Conversations & Messages (Unified Inbox) ----
  private autoMatchTags(text: string): string[] {
    const clean = stripDiacritics(String(text || '').toLowerCase());
    const hit: string[] = [];
    for (const tag of this.data.config.the || []) {
      const keywords = String(tag.tu || '')
        .split(',')
        .map((k) => stripDiacritics(k.trim().toLowerCase()))
        .filter(Boolean);
      if (keywords.some((kw) => clean.includes(kw))) hit.push(tag.id);
    }
    return hit;
  }

  private pickLeastBusyStaff(): string | null {
    if (!this.data.config.tuChiaKhach || !this.data.config.nhanVien.length) return null;
    const cutoff = Date.now() - 86400_000;
    const load: Record<string, number> = {};
    for (const nv of this.data.config.nhanVien) load[nv.id] = 0;
    for (const c of this.data.conversations) {
      if (c.giao && c.luc > cutoff && c.giao in load) load[c.giao]++;
    }
    return Object.entries(load).sort((a, b) => a[1] - b[1])[0]?.[0] || null;
  }

  recordMessage(
    kenh: OmniChannel,
    ma: string,
    payload: {
      vai: MessageRole;
      chu: string;
      ten?: string;
      loai?: 'rieng' | 'nhom';
      token?: number;
      nguon?: string;
      anh?: string[];
    }
  ): string {
    const khoa = `${kenh}:${ma}`;
    const now = Date.now();
    const text = String(payload.chu || '');

    // If staff replies manually within 30m of a customer message, queue Q&A for bot learning
    if (payload.vai === 'nhan_vien' && text.trim().length >= 15) {
      const recent = this.data.messages
        .filter((m) => m.khoa === khoa)
        .slice(-4)
        .reverse()
        .find((m) => m.vai === 'khach');
      if (recent && now - recent.luc < 30 * 60_000) {
        this.recordLearned(recent.chu.replace(/^[^:\n]{1,40}: /, ''), text, 'cho', khoa);
      }
    }

    let conv = this.data.conversations.find((c) => c.khoa === khoa);
    if (!conv) {
      conv = {
        khoa,
        kenh,
        ma: String(ma),
        ten: payload.ten || String(ma),
        loai: payload.loai || 'rieng',
        chuaDoc: payload.vai === 'khach' ? 1 : 0,
        tinCuoi: text.slice(0, 120),
        luc: now,
        tiepQuanDen: 0,
        giao: null,
        the: [],
        xong: false,
      };
      this.data.conversations.push(conv);
    } else {
      if (payload.ten) conv.ten = payload.ten;
      if (payload.loai) conv.loai = payload.loai;
      if (payload.vai === 'khach') {
        conv.chuaDoc += 1;
        conv.xong = false;
      }
      if (payload.vai !== 'ghi_chu' && payload.vai !== 'loi') {
        conv.tinCuoi = text.slice(0, 120);
        conv.luc = now;
      }
    }

    if (payload.vai === 'khach' && kenh !== 'thu') {
      const newTags = this.autoMatchTags(text);
      if (newTags.length) conv.the = [...new Set([...conv.the, ...newTags])];
      if (!conv.giao) {
        const assignee = this.pickLeastBusyStaff();
        if (assignee) conv.giao = assignee;
      }
    }

    this.data.messages.push({
      id: this.data.nextMessageId++,
      khoa,
      vai: payload.vai,
      chu: text,
      luc: now,
      token: payload.token,
      nguon: payload.nguon,
      anh: payload.anh,
    });
    this.scheduleSave();
    return khoa;
  }

  recordInternalNote(khoa: string, chu: string, nguon?: string): void {
    this.data.messages.push({
      id: this.data.nextMessageId++,
      khoa,
      vai: 'ghi_chu',
      chu: String(chu || '').slice(0, 2000),
      luc: Date.now(),
      nguon: nguon || 'Chủ shop',
    });
    this.scheduleSave();
  }

  getConversation(khoa: string): OmniConversation | undefined {
    return this.data.conversations.find((c) => c.khoa === khoa);
  }

  getRecentContext(khoa: string, limit = 6): Array<{ vai: MessageRole; chu: string }> {
    return this.data.messages
      .filter((m) => m.khoa === khoa && m.vai !== 'loi' && m.vai !== 'ghi_chu')
      .slice(-limit)
      .map((m) => ({ vai: m.vai, chu: m.chu }));
  }

  listConversations(search = '', limit = 100, staffId: string | null = null) {
    const q = stripDiacritics(String(search || '').toLowerCase()).trim();
    const now = Date.now();
    return this.data.conversations
      .filter((c) => c.kenh !== 'thu')
      .filter((c) => !staffId || !c.giao || c.giao === staffId)
      .filter(
        (c) =>
          !q ||
          stripDiacritics(`${c.ten} ${c.tinCuoi} ${c.ma}`.toLowerCase()).includes(q)
      )
      .sort((a, b) => b.luc - a.luc)
      .slice(0, limit)
      .map((c) => {
        const lastMsg = this.data.messages
          .filter((m) => m.khoa === c.khoa && m.vai !== 'loi' && m.vai !== 'ghi_chu')
          .slice(-1)[0];
        return {
          ...c,
          vaiCuoi: lastMsg?.vai || null,
          tiepQuan: c.tiepQuanDen > now,
        };
      });
  }

  getMessages(khoa: string, limit = 200): OmniMessage[] {
    const conv = this.getConversation(khoa);
    if (conv) {
      conv.chuaDoc = 0;
      this.scheduleSave();
    }
    return this.data.messages.filter((m) => m.khoa === khoa).slice(-limit);
  }

  getWebRepliesAfter(sessionId: string, afterId: number): OmniMessage[] {
    const khoa = `web:${sessionId}`;
    const cutoff = Date.now() - 2 * 3600_000;
    return this.data.messages.filter(
      (m) =>
        m.khoa === khoa &&
        m.id > afterId &&
        m.luc >= cutoff &&
        (m.vai === 'bot' || m.vai === 'nhan_vien')
    );
  }

  isTakenOver(khoa: string): boolean {
    const conv = this.getConversation(khoa);
    return Boolean(conv && conv.tiepQuanDen > Date.now());
  }

  setTakeover(khoa: string, minutes = TAKEOVER_MINUTES): void {
    const conv = this.getConversation(khoa);
    if (conv) {
      conv.tiepQuanDen = Date.now() + minutes * 60_000;
      this.scheduleSave();
    }
  }

  releaseToBot(khoa: string): void {
    const conv = this.getConversation(khoa);
    if (conv) {
      conv.tiepQuanDen = 0;
      this.scheduleSave();
    }
  }

  assignStaff(khoa: string, staffId: string | null): void {
    const conv = this.getConversation(khoa);
    if (conv) {
      conv.giao = staffId || null;
      this.scheduleSave();
    }
  }

  unassignDeletedStaff(staffId: string): void {
    for (const c of this.data.conversations) {
      if (c.giao === staffId) c.giao = null;
    }
    this.scheduleSave();
  }

  setTags(khoa: string, tags: string[]): void {
    const conv = this.getConversation(khoa);
    if (conv) {
      conv.the = [...new Set(tags)];
      this.scheduleSave();
    }
  }

  removeTagFromAll(tagId: string): void {
    for (const c of this.data.conversations) {
      c.the = c.the.filter((id) => id !== tagId);
    }
    this.scheduleSave();
  }

  setDone(khoa: string, done: boolean): void {
    const conv = this.getConversation(khoa);
    if (conv) {
      conv.xong = done;
      this.scheduleSave();
    }
  }

  getTotalUnread(staffId: string | null = null): number {
    return this.data.conversations
      .filter((c) => c.kenh !== 'thu' && (!staffId || !c.giao || c.giao === staffId))
      .reduce((sum, c) => sum + (c.chuaDoc || 0), 0);
  }

  // ---- Customer Memory & CRM ----
  getMemory(nguoi: string): Record<string, string> {
    const rec = this.data.memories.find((m) => m.nguoi === nguoi);
    return rec ? { ...rec.ghiNho } : {};
  }

  setMemory(nguoi: string, patch: Record<string, string>): Record<string, string> {
    let rec = this.data.memories.find((m) => m.nguoi === nguoi);
    const merged = rec ? { ...rec.ghiNho } : {};
    for (const [k, v] of Object.entries(patch || {})) {
      const val = String(v ?? '').trim().slice(0, 300);
      const key = String(k).trim().slice(0, 40);
      if (!key) continue;
      if (val) merged[key] = val;
      else delete merged[key];
    }
    if (!rec) {
      rec = { nguoi, ghiNho: merged, luc: Date.now() };
      this.data.memories.push(rec);
    } else {
      rec.ghiNho = merged;
      rec.luc = Date.now();
    }
    this.scheduleSave();
    return { ...merged };
  }

  listCustomers() {
    const map = new Map<string, any>();
    for (const mem of this.data.memories) {
      if (mem.nguoi.startsWith('thu:')) continue;
      const conv = this.getConversation(mem.nguoi);
      const idx = mem.nguoi.indexOf(':');
      map.set(mem.nguoi, {
        khoa: mem.nguoi,
        kenh: mem.nguoi.slice(0, idx),
        ma: mem.nguoi.slice(idx + 1),
        ten: mem.ghiNho['Tên'] || conv?.ten || '',
        nho: mem.ghiNho,
        the: conv?.the || [],
        giao: conv?.giao || null,
        luc: Math.max(mem.luc, conv?.luc || 0),
        coChat: Boolean(conv),
        loai: conv?.loai || null,
      });
    }
    for (const conv of this.data.conversations) {
      if (conv.kenh === 'thu' || conv.loai === 'nhom' || map.has(conv.khoa)) continue;
      map.set(conv.khoa, {
        khoa: conv.khoa,
        kenh: conv.kenh,
        ma: conv.ma,
        ten: conv.ten,
        nho: {},
        the: conv.the,
        giao: conv.giao,
        luc: conv.luc,
        coChat: true,
        loai: conv.loai,
      });
    }
    return [...map.values()].sort((a, b) => b.luc - a.luc);
  }

  getLastCustomerMessageTime(khoa: string): number {
    let max = 0;
    for (const m of this.data.messages) {
      if (m.khoa === khoa && m.vai === 'khach' && m.luc > max) max = m.luc;
    }
    return max;
  }

  // ---- Learned Q&A Queue ----
  recordLearned(hoi: string, tra: string, trang: LearnedStatus, khoa?: string): void {
    const q = String(hoi || '').trim().slice(0, 600);
    const a = String(tra || '').trim().slice(0, 2000);
    if (q.length < 4) return;
    const existing = this.data.learned.find((x) => x.hoi === q && x.trang === trang);
    if (existing) {
      existing.tra = a;
      existing.luc = Date.now();
      existing.khoa = khoa;
    } else {
      this.data.learned.push({
        id: this.data.nextLearnedId++,
        hoi: q,
        tra: a,
        trang,
        khoa,
        luc: Date.now(),
      });
    }
    this.scheduleSave();
  }

  listLearned(status: LearnedStatus): OmniLearnedQA[] {
    return this.data.learned
      .filter((x) => x.trang === status)
      .sort((a, b) => b.luc - a.luc)
      .slice(0, 300);
  }

  updateLearned(id: number, patch: { hoi?: string; tra?: string; trang?: LearnedStatus | 'xoa' }): void {
    if (patch.trang === 'xoa') {
      this.data.learned = this.data.learned.filter((x) => x.id !== id);
    } else {
      const item = this.data.learned.find((x) => x.id === id);
      if (item) {
        if (patch.hoi !== undefined) item.hoi = patch.hoi;
        if (patch.tra !== undefined) item.tra = patch.tra;
        if (patch.trang !== undefined) item.trang = patch.trang;
        item.luc = Date.now();
      }
    }
    this.persistNow();
  }

  // ---- Owner Escalation Tickets ----
  createOrAppendTicket(khoa: string, hoi: string, ten: string): { so: string; ticket: OmniTicket } {
    const now = Date.now();
    const open = Object.entries(this.data.tickets.items).find(
      ([, v]) => v.khoa === khoa && !v.xong && now - v.luc < 600_000
    );
    if (open) {
      open[1].hoi += `\n${hoi}`;
      this.scheduleSave();
      return { so: open[0], ticket: open[1] };
    }
    const so = String(++this.data.tickets.nextNo);
    const ticket: OmniTicket = { so, khoa, hoi, ten: ten || '', luc: now };
    this.data.tickets.items[so] = ticket;
    this.scheduleSave();
    return { so, ticket };
  }

  getTicket(so: string): OmniTicket | undefined {
    return this.data.tickets.items[so];
  }

  closeTicket(so: string): void {
    if (this.data.tickets.items[so]) {
      this.data.tickets.items[so].xong = true;
      this.scheduleSave();
    }
  }

  // ---- Follow-up Care Logs ----
  hasCareLog(khoa: string, stepId: string, moc: number): boolean {
    return this.data.careLogs.some((l) => l.khoa === khoa && l.buoc === stepId && l.moc === moc);
  }

  addCareLog(khoa: string, stepId: string, moc: number, loi?: string): void {
    this.data.careLogs.push({ khoa, buoc: stepId, moc, luc: Date.now(), loi });
    this.scheduleSave();
  }

  getCareStats(days = 7): Record<string, { gui: number; loi: number }> {
    const cutoff = Date.now() - days * 86400_000;
    const stats: Record<string, { gui: number; loi: number }> = {};
    for (const l of this.data.careLogs) {
      if (l.luc < cutoff) continue;
      if (!stats[l.buoc]) stats[l.buoc] = { gui: 0, loi: 0 };
      if (l.loi) stats[l.buoc].loi++;
      else stats[l.buoc].gui++;
    }
    return stats;
  }

  // ---- Tasks (from #viec / #ds / #xong) ----
  listTasks(onlyStaffId: string | null = null): OmniTaskItem[] {
    return this.data.tasks.filter((t) => !onlyStaffId || t.nguoiId === onlyStaffId);
  }

  addTask(task: Omit<OmniTaskItem, 'id' | 'tao' | 'tt'>): OmniTaskItem {
    const item: OmniTaskItem = {
      ...task,
      id: `chat-cv-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      tt: 'can-lam',
      tao: Date.now(),
    };
    this.data.tasks.push(item);
    this.persistNow();
    return item;
  }

  markTaskDone(id: string): OmniTaskItem | null {
    const item = this.data.tasks.find((t) => t.id === id);
    if (!item) return null;
    item.tt = 'xong';
    item.xong = Date.now();
    this.persistNow();
    return item;
  }

  // ---- Analytics ----
  getStats(days = 7) {
    const cutoff = Date.now() - days * 86400_000;
    const byPerson: Record<string, { tin: number; cuoc: Set<string>; tong: number; lan: number }> = {};
    const waiting: Record<string, number> = {};

    for (const m of this.data.messages) {
      if (m.luc < cutoff || m.khoa.startsWith('thu:')) continue;
      if (m.vai === 'khach') {
        if (!waiting[m.khoa]) waiting[m.khoa] = m.luc;
        continue;
      }
      if (m.vai !== 'nhan_vien') continue;
      const key = m.nguon || 'Chủ shop';
      if (!byPerson[key]) byPerson[key] = { tin: 0, cuoc: new Set(), tong: 0, lan: 0 };
      byPerson[key].tin++;
      byPerson[key].cuoc.add(m.khoa);
      if (waiting[m.khoa]) {
        byPerson[key].tong += m.luc - waiting[m.khoa];
        byPerson[key].lan++;
        delete waiting[m.khoa];
      }
    }

    const byTag: Record<string, number> = {};
    const byStaff: Record<string, { cuoc: number; xong: number }> = {};
    for (const c of this.data.conversations) {
      if (c.luc < cutoff || c.kenh === 'thu') continue;
      for (const tid of c.the) byTag[tid] = (byTag[tid] || 0) + 1;
      if (c.giao) {
        if (!byStaff[c.giao]) byStaff[c.giao] = { cuoc: 0, xong: 0 };
        byStaff[c.giao].cuoc++;
        if (c.xong) byStaff[c.giao].xong++;
      }
    }

    return {
      nguoi: Object.entries(byPerson).map(([ten, n]) => ({
        ten,
        tin: n.tin,
        cuoc: n.cuoc.size,
        traLoiTb: n.lan ? Math.round(n.tong / n.lan / 1000) : null,
      })),
      the: byTag,
      theoNv: byStaff,
      chuaTraLoi: Object.keys(waiting).length,
      tongTaiLieu: this.data.docs.length,
      tongCuoc: this.data.conversations.filter((c) => c.kenh !== 'thu').length,
      tongKhach: this.listCustomers().length,
    };
  }
}

export const globalOmniStore = new OmniChatStore();
