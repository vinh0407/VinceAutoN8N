import crypto from 'crypto';
import axios from 'axios';
import type express from 'express';
import { OmniBrain, fetchAvailableModels } from './brain.js';
import { OmniChannelManager } from './channels.js';
import {
  DEPARTMENTS,
  hashStaffPassword,
  keepIfMasked,
  maskSecret,
} from './permissions.js';
import { globalOmniStore, stripDiacritics } from './store.js';
import { buildDeadlineReminder, buildOwnerReport, handleTaskCommand } from './tasks-report.js';
import { buildWebWidgetScript } from './web-widget.js';
import { LearnedStatus, OmniChannel, OmniConfig } from './types.js';

const omniBrain = new OmniBrain(globalOmniStore);
const omniChannels = new OmniChannelManager(globalOmniStore, omniBrain);

const webRateMap = new Map<string, number>();
const CHANNEL_WINDOWS: Record<string, [number, string]> = {
  fb: [24 * 3600_000, 'Fanpage: khách nhắn quá 24 giờ (Facebook cấm nhắn quảng cáo)'],
  'zalo-oa': [7 * 86400_000, 'Zalo OA: khách nhắn quá 7 ngày'],
};

const BROADCAST_STATE: {
  chay: boolean;
  dung: boolean;
  tong: number;
  xong: number;
  loi: number;
  batDau: number;
  ketThuc: number;
  chiTiet: Array<{ ten: string; kenh: string; loi: string }>;
} = {
  chay: false,
  dung: false,
  tong: 0,
  xong: 0,
  loi: 0,
  batDau: 0,
  ketThuc: 0,
  chiTiet: [],
};

const applyNameTokens = (template: string, fullName: string) => {
  const full = String(fullName || '').trim();
  const short = full.split(/\s+/).pop() || 'bạn';
  return template.replace(/\{ten_day_du\}/g, full || 'bạn').replace(/\{ten\}/g, short);
};

function sanitizeCsvCell(val: any): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function maskedConfig(cfg: OmniConfig) {
  return {
    ...cfg,
    khoa: maskSecret(cfg.khoa),
    zaloOA: {
      ...cfg.zaloOA,
      secretKey: maskSecret(cfg.zaloOA.secretKey),
      oaSecretKey: maskSecret(cfg.zaloOA.oaSecretKey),
      accessToken: maskSecret(cfg.zaloOA.accessToken),
      refreshToken: maskSecret(cfg.zaloOA.refreshToken),
    },
    facebook: {
      ...cfg.facebook,
      appSecret: maskSecret(cfg.facebook.appSecret),
      trang: (cfg.facebook.trang || []).map((t) => ({ ...t, token: maskSecret(t.token) })),
    },
    telegram: {
      ...cfg.telegram,
      token: maskSecret(cfg.telegram.token),
    },
    nhanVien: (cfg.nhanVien || []).map(({ id, ma, ten, boPhan, createdAt }) => ({ id, ma, ten, boPhan, createdAt })),
  };
}

function filterCustomers(search: string, tagId: string, onlyWithPhone: boolean) {
  const q = stripDiacritics(String(search || '').toLowerCase()).trim();
  return globalOmniStore.listCustomers().filter((k) => {
    if (tagId && !k.the.includes(tagId)) return false;
    if (onlyWithPhone && !k.nho?.['SĐT']) return false;
    if (!q) return true;
    return stripDiacritics([k.ten, k.ma, ...Object.values(k.nho || {})].join(' ').toLowerCase()).includes(q);
  });
}

function splitBroadcastTargets(list: any[]) {
  const send: any[] = [];
  const skipped: Record<string, number> = {};
  const bump = (reason: string) => {
    skipped[reason] = (skipped[reason] || 0) + 1;
  };
  for (const k of list) {
    if (!k.coChat) {
      bump('chưa có cuộc chat riêng (chỉ gặp trong nhóm)');
      continue;
    }
    if (k.loai === 'nhom') {
      bump('nhóm chat');
      continue;
    }
    if (k.kenh === 'web' || k.kenh === 'zalo' || k.kenh === 'zalo2' || k.kenh === 'zalo3') {
      bump('Website / kênh chưa bật gửi chủ động');
      continue;
    }
    const win = CHANNEL_WINDOWS[k.kenh];
    if (win && Date.now() - globalOmniStore.getLastCustomerMessageTime(k.khoa) > win[0]) {
      bump(win[1]);
      continue;
    }
    send.push(k);
  }
  return { send, skipped };
}

async function runBroadcast(targets: any[], message: string, gapSec: number) {
  Object.assign(BROADCAST_STATE, {
    chay: true,
    dung: false,
    tong: targets.length,
    xong: 0,
    loi: 0,
    batDau: Date.now(),
    ketThuc: 0,
    chiTiet: [],
  });
  for (let i = 0; i < targets.length; i++) {
    if (BROADCAST_STATE.dung) break;
    const k = targets[i];
    const body = applyNameTokens(message, k.ten);
    try {
      await omniChannels.send(k.kenh as OmniChannel, k.ma, body, k.loai);
      globalOmniStore.recordMessage(k.kenh as OmniChannel, k.ma, { vai: 'bot', chu: body, nguon: 'Gửi loạt' });
      BROADCAST_STATE.xong++;
    } catch (e: any) {
      BROADCAST_STATE.loi++;
      BROADCAST_STATE.chiTiet.push({
        ten: k.ten || k.ma,
        kenh: k.kenh,
        loi: String(e?.message || e).slice(0, 200),
      });
    }
    if (i < targets.length - 1 && !BROADCAST_STATE.dung) {
      const delay = gapSec * 1000 * (0.7 + Math.random() * 0.6);
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  Object.assign(BROADCAST_STATE, { chay: false, ketThuc: Date.now() });
  globalOmniStore.log({
    kenh: 'gui-loat',
    vao: `Gửi loạt xong: ${BROADCAST_STATE.xong}/${BROADCAST_STATE.tong}, lỗi ${BROADCAST_STATE.loi}${BROADCAST_STATE.dung ? ' (đã dừng)' : ''}`,
  });
}

// ---- Background Schedulers (Care sequences + Owner morning/evening reports) ----
let careRunning = false;
async function scanCareSequences() {
  const cfg = globalOmniStore.getConfig();
  if (careRunning || !cfg.chamSoc?.bat || !cfg.chamSoc.buoc?.length) return;
  careRunning = true;
  try {
    const now = Date.now();
    const MAX_OVERDUE_MS = 48 * 3600_000;
    const convs = globalOmniStore.listConversations('', 500, null);
    for (const conv of convs) {
      if (conv.loai === 'nhom' || conv.xong || conv.tiepQuan || conv.kenh === 'web') continue;
      if (conv.kenh === 'zalo' || conv.kenh === 'zalo2' || conv.kenh === 'zalo3') continue;
      const lastCustTs = globalOmniStore.getLastCustomerMessageTime(conv.khoa);
      if (!lastCustTs) continue;
      const win = CHANNEL_WINDOWS[conv.kenh];
      if (win && now - lastCustTs > win[0]) continue;

      for (const step of cfg.chamSoc.buoc) {
        if (!step.bat || !step.chu.trim()) continue;
        if (step.the && !conv.the.includes(step.the)) continue;
        const dueAt = lastCustTs + Math.max(1, step.gio) * 3600_000;
        if (now < dueAt || now - dueAt > MAX_OVERDUE_MS) continue;
        if (globalOmniStore.hasCareLog(conv.khoa, step.id, lastCustTs)) continue;

        const text = applyNameTokens(step.chu, conv.ten);
        try {
          await omniChannels.send(conv.kenh as OmniChannel, conv.ma, text, conv.loai);
          globalOmniStore.recordMessage(conv.kenh as OmniChannel, conv.ma, { vai: 'bot', chu: text, nguon: 'Chăm sóc tự động' });
          globalOmniStore.addCareLog(conv.khoa, step.id, lastCustTs);
        } catch (e: any) {
          globalOmniStore.addCareLog(conv.khoa, step.id, lastCustTs, String(e?.message || e).slice(0, 200));
        }
        break; // at most 1 follow-up step per scan per conversation
      }
    }
  } finally {
    careRunning = false;
  }
}

const sentReports = new Set<string>();
const remindedTasks = new Set<string>();
const remindedStaffTasks = new Set<string>();
let schedulersStarted = false;

function startOmniSchedulers() {
  if (schedulersStarted) return;
  schedulersStarted = true;
  const careTimer = setInterval(() => void scanCareSequences(), 10 * 60_000);
  careTimer.unref?.();
  const reportTimer = setInterval(async () => {
    const cfg = globalOmniStore.getConfig();
    if (!cfg.baoCao?.bat) return;
    const vn = new Date(Date.now() + 7 * 3600_000);
    const hhmm = `${String(vn.getUTCHours()).padStart(2, '0')}:${String(vn.getUTCMinutes()).padStart(2, '0')}`;
    const day = vn.toISOString().slice(0, 10);

    if (cfg.baoCao.gioSang && hhmm === cfg.baoCao.gioSang && !sentReports.has(`sang:${day}`) && cfg.baoChu?.kenh) {
      sentReports.add(`sang:${day}`);
      const text = buildOwnerReport(globalOmniStore, 'sang');
      await omniChannels.send(cfg.baoChu.kenh, cfg.baoChu.ma, text).catch((e) => globalOmniStore.log({ kenh: 'bao-cao', loi: e?.message }));
    }
    if (cfg.baoCao.gioToi && hhmm === cfg.baoCao.gioToi && !sentReports.has(`toi:${day}`) && cfg.baoChu?.kenh) {
      sentReports.add(`toi:${day}`);
      const text = buildOwnerReport(globalOmniStore, 'toi');
      await omniChannels.send(cfg.baoChu.kenh, cfg.baoChu.ma, text).catch((e) => globalOmniStore.log({ kenh: 'bao-cao', loi: e?.message }));
    }
    if (cfg.baoCao.gioNhacHan && hhmm >= cfg.baoCao.gioNhacHan) {
      if (cfg.baoChu?.kenh) {
        const msg = buildDeadlineReminder(globalOmniStore, Date.now(), remindedTasks);
        if (msg) await omniChannels.send(cfg.baoChu.kenh, cfg.baoChu.ma, msg).catch(() => {});
      }
      for (const [nvId, dest] of Object.entries(cfg.nvKenh || {})) {
        const msg = buildDeadlineReminder(globalOmniStore, Date.now(), remindedStaffTasks, nvId);
        if (msg) await omniChannels.send(dest.kenh, dest.ma, `${msg}\n\nXong gõ: #xong <mã>`).catch(() => {});
      }
    }
  }, 30_000);
  reportTimer.unref?.();
}

export function mountOmniChatPublicRoutes(app: express.Express) {
  startOmniSchedulers();

  // Website floating chat widget (CORS * so any customer site can embed)
  app.options(/^\/web\//, (_req, res) => {
    res.set({ 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' }).status(204).end();
  });

  app.get('/web/widget.js', (_req, res) => {
    const cfg = globalOmniStore.getConfig().web;
    res
      .set({
        'Access-Control-Allow-Origin': '*',
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'max-age=300',
      })
      .send(buildWebWidgetScript(cfg));
  });

  app.get('/web/tin', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    const sid = String(req.query.ma || '');
    const afterId = Number(req.query.sau) || 0;
    if (!/^[a-z0-9]{16,40}$/.test(sid)) return res.status(400).json({ loi: 'sai mã phiên' });
    const list = globalOmniStore.getWebRepliesAfter(sid, afterId).map(({ id, chu, anh }) => ({ id, chu, anh }));
    res.json({ tin: list });
  });

  app.post('/web/tin', (req, res) => {
    res.set('Access-Control-Allow-Origin', '*');
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    const count = (webRateMap.get(ip) || 0) + 1;
    if (count > 15) return res.status(429).json({ loi: 'Anh/chị nhắn nhanh quá, chờ một chút rồi gửi lại nhé.' });
    if (count === 1) {
      const t = setTimeout(() => webRateMap.delete(ip), 60_000);
      t.unref?.();
    }
    webRateMap.set(ip, count);

    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const sid = String(body.ma || '');
    const text = String(body.chu || '').trim().slice(0, 1000);
    if (!/^[a-z0-9]{16,40}$/.test(sid) || !text) return res.status(400).json({ loi: 'Tin trống hoặc sai mã phiên.' });
    res.json({ ok: true });
    void omniBrain.reply('web', sid, text, { tenCuoc: `Website ${sid.slice(0, 6)}`, loai: 'rieng' }).catch((e) => {
      globalOmniStore.log({ kenh: 'web', cuoc: sid, loi: String(e?.message || e) });
    });
  });

  // Public Webhooks (Facebook Fanpage, Zalo OA, Telegram)
  app.get('/webhook/omnichat/facebook', (req, res) => {
    const mode = String(req.query['hub.mode'] || '');
    const token = String(req.query['hub.verify_token'] || '');
    const challenge = String(req.query['hub.challenge'] || '');
    if (mode === 'subscribe' && token === globalOmniStore.getConfig().facebook.maXacMinh) {
      return res.status(200).send(challenge);
    }
    return res.status(403).send('sai mã xác minh');
  });

  app.post('/webhook/omnichat/facebook', (req, res) => {
    const raw: Buffer = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));
    if (!omniChannels.verifyFacebookSignature(raw, req.headers['x-hub-signature-256'] as string | undefined)) {
      return res.status(403).end();
    }
    res.status(200).send('ok');
    void omniChannels.handleFacebookWebhook(req.body).catch((e) => globalOmniStore.log({ kenh: 'fb', loi: e?.message }));
  });

  app.post('/webhook/omnichat/zalo-oa', (req, res) => {
    const raw: Buffer = (req as any).rawBody || Buffer.from(JSON.stringify(req.body || {}));
    if (!omniChannels.verifyZaloOASignature(raw, req.headers['x-zevent-signature'] as string | undefined)) {
      return res.status(403).end();
    }
    res.status(200).send('ok');
    void omniChannels.handleZaloOAWebhook(req.body).catch((e) => globalOmniStore.log({ kenh: 'zalo-oa', loi: e?.message }));
  });

  app.post('/webhook/omnichat/telegram', (req, res) => {
    res.status(200).send('ok');
    void omniChannels.handleTelegramWebhook(req.body).catch((e) => globalOmniStore.log({ kenh: 'telegram', loi: e?.message }));
  });
}

export function mountOmniChatApiRoutes(app: express.Express) {
  app.get('/api/omnichat/status', (_req, res) => {
    const cfg = globalOmniStore.getConfig();
    res.json({
      success: true,
      config: maskedConfig(cfg),
      channels: omniChannels.getStatus(),
      stats: globalOmniStore.getStats(7),
      unread: globalOmniStore.getTotalUnread(null),
      modelWarning: omniBrain.modelWarning,
      broadcast: { ...BROADCAST_STATE, chiTiet: BROADCAST_STATE.chiTiet.slice(-30) },
      departments: DEPARTMENTS,
    });
  });

  app.get('/api/omnichat/models', async (_req, res) => {
    const cfg = globalOmniStore.getConfig();
    const models = await fetchAvailableModels(cfg.coSo, cfg.khoa);
    res.json({ success: true, models });
  });

  app.post('/api/omnichat/config', (req, res) => {
    const cu = globalOmniStore.getConfig();
    const body = req.body || {};
    const patch: Partial<OmniConfig> = {
      bat: body.bat !== undefined ? Boolean(body.bat) : cu.bat,
      coSo: typeof body.coSo === 'string' && body.coSo.trim() ? body.coSo.trim() : cu.coSo,
      khoa: keepIfMasked(body.khoa, cu.khoa),
      model: typeof body.model === 'string' ? body.model.trim() : cu.model,
      modelDuPhong: typeof body.modelDuPhong === 'string' ? body.modelDuPhong.trim() : cu.modelDuPhong,
      hanGiay: body.hanGiay !== undefined ? Math.min(60, Math.max(5, Number(body.hanGiay) || 12)) : cu.hanGiay,
      toiDaRa: body.toiDaRa !== undefined ? Math.min(2000, Math.max(200, Number(body.toiDaRa) || 800)) : cu.toiDaRa,
      vaiTro: typeof body.vaiTro === 'string' ? body.vaiTro : cu.vaiTro,
      gio: typeof body.gio === 'string' ? body.gio.trim() : cu.gio,
      ngoaiGio: typeof body.ngoaiGio === 'string' ? body.ngoaiGio : cu.ngoaiGio,
      khiLoi: typeof body.khiLoi === 'string' ? body.khiLoi : cu.khiLoi,
      hoiNhanh: Array.isArray(body.hoiNhanh) ? body.hoiNhanh : cu.hoiNhanh,
      chuyenChu: body.chuyenChu !== undefined ? Boolean(body.chuyenChu) : cu.chuyenChu,
      cauCho: typeof body.cauCho === 'string' ? body.cauCho : cu.cauCho,
      tuChiaKhach: body.tuChiaKhach !== undefined ? Boolean(body.tuChiaKhach) : cu.tuChiaKhach,
      botImKhiGiao: body.botImKhiGiao !== undefined ? Boolean(body.botImKhiGiao) : cu.botImKhiGiao,
      boQua: Array.isArray(body.boQua) ? body.boQua.map(String) : cu.boQua,
    };
    if (body.zalo && typeof body.zalo === 'object') patch.zalo = { ...cu.zalo, ...body.zalo };
    if (body.zaloOA && typeof body.zaloOA === 'object') {
      patch.zaloOA = {
        ...cu.zaloOA,
        appId: body.zaloOA.appId ?? cu.zaloOA.appId,
        secretKey: keepIfMasked(body.zaloOA.secretKey, cu.zaloOA.secretKey),
        oaSecretKey: keepIfMasked(body.zaloOA.oaSecretKey, cu.zaloOA.oaSecretKey),
        accessToken: keepIfMasked(body.zaloOA.accessToken, cu.zaloOA.accessToken),
        refreshToken: keepIfMasked(body.zaloOA.refreshToken, cu.zaloOA.refreshToken),
        xacThucTen: body.zaloOA.xacThucTen ?? cu.zaloOA.xacThucTen,
        xacThucNoiDung: body.zaloOA.xacThucNoiDung ?? cu.zaloOA.xacThucNoiDung,
      };
    }
    if (body.facebook && typeof body.facebook === 'object') {
      const nextPages = Array.isArray(body.facebook.trang)
        ? body.facebook.trang.map((p: any) => {
            const old = cu.facebook.trang.find((x) => String(x.id) === String(p.id));
            return { ...old, ...p, token: keepIfMasked(p.token, old?.token) };
          })
        : cu.facebook.trang;
      patch.facebook = {
        ...cu.facebook,
        maXacMinh: body.facebook.maXacMinh || cu.facebook.maXacMinh,
        appSecret: keepIfMasked(body.facebook.appSecret, cu.facebook.appSecret),
        trang: nextPages,
      };
    }
    if (body.telegram && typeof body.telegram === 'object') {
      patch.telegram = {
        ...cu.telegram,
        ...body.telegram,
        token: keepIfMasked(body.telegram.token, cu.telegram.token),
      };
    }
    if (body.web && typeof body.web === 'object') patch.web = { ...cu.web, ...body.web };
    if (body.baoCao && typeof body.baoCao === 'object') patch.baoCao = { ...cu.baoCao, ...body.baoCao };
    const updated = globalOmniStore.updateConfig(patch);
    res.json({ success: true, config: maskedConfig(updated), channels: omniChannels.getStatus() });
  });

  // RAG Docs
  app.get('/api/omnichat/docs', (_req, res) => {
    res.json({ success: true, docs: globalOmniStore.listDocs() });
  });

  app.post('/api/omnichat/docs', (req, res) => {
    const { ten, chu } = req.body || {};
    if (!String(chu || '').trim()) return res.status(400).json({ success: false, error: 'Nội dung tài liệu trống.' });
    const saved = globalOmniStore.saveDoc(String(ten || 'tai-lieu.txt'), String(chu));
    res.json({ success: true, ten: saved, docs: globalOmniStore.listDocs() });
  });

  app.post('/api/omnichat/docs/url', async (req, res) => {
    const rawUrl = String(req.body?.url || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) return res.status(400).json({ success: false, error: 'URL phải bắt đầu bằng http(s)://' });
    try {
      const resp = await axios.get(rawUrl, { timeout: 15_000, responseType: 'text', maxContentLength: 2_000_000 });
      const text = String(resp.data || '')
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (!text) return res.status(400).json({ success: false, error: 'Không trích xuất được văn bản từ URL.' });
      const host = new URL(rawUrl).hostname.replace(/\./g, '-');
      const saved = globalOmniStore.saveDoc(String(req.body?.ten || `web-${host}.txt`), text);
      res.json({ success: true, ten: saved, docs: globalOmniStore.listDocs() });
    } catch (e: any) {
      res.status(400).json({ success: false, error: `Lỗi tải URL: ${e?.message || e}` });
    }
  });

  app.post('/api/omnichat/docs/delete', (req, res) => {
    globalOmniStore.deleteDoc(String(req.body?.ten || ''));
    res.json({ success: true, docs: globalOmniStore.listDocs() });
  });

  // Bot Test Sandbox
  app.post('/api/omnichat/test', async (req, res) => {
    const text = String(req.body?.cau || '').trim();
    if (!text) return res.status(400).json({ success: false, error: 'Nhập câu hỏi để thử bot.' });
    const chunks = globalOmniStore.searchDocs(text);
    const reply = await omniBrain.reply('thu', 'sandbox', text, { forceTest: true, tenCuoc: 'Thử bot', loai: 'rieng' });
    res.json({ success: true, reply, chunks, modelWarning: omniBrain.modelWarning });
  });

  // Unified Inbox
  app.get('/api/omnichat/inbox', (req, res) => {
    const tim = String(req.query.tim || '');
    const list = globalOmniStore.listConversations(tim, 150, null);
    res.json({ success: true, conversations: list, unread: globalOmniStore.getTotalUnread(null) });
  });

  app.get('/api/omnichat/inbox/messages', (req, res) => {
    const khoa = String(req.query.khoa || '');
    if (!khoa) return res.status(400).json({ success: false, error: 'Thiếu mã cuộc chat.' });
    res.json({
      success: true,
      conversation: globalOmniStore.getConversation(khoa) || null,
      messages: globalOmniStore.getMessages(khoa, 200),
      memory: globalOmniStore.getMemory(khoa),
    });
  });

  app.post('/api/omnichat/inbox/send', async (req, res) => {
    const { khoa, chu, laGhiChu } = req.body || {};
    const conv = globalOmniStore.getConversation(String(khoa || ''));
    const text = String(chu || '').trim();
    if (!conv || !text) return res.status(400).json({ success: false, error: 'Thiếu cuộc chat hoặc nội dung.' });
    if (laGhiChu) {
      globalOmniStore.recordInternalNote(conv.khoa, text, 'Chủ shop');
      return res.json({ success: true });
    }
    try {
      await omniChannels.send(conv.kenh, conv.ma, text, conv.loai);
      globalOmniStore.recordMessage(conv.kenh, conv.ma, { vai: 'nhan_vien', chu: text, nguon: 'Chủ shop' });
      globalOmniStore.setTakeover(conv.khoa);
      res.json({ success: true });
    } catch (e: any) {
      globalOmniStore.recordMessage(conv.kenh, conv.ma, { vai: 'loi', chu: `Chưa gửi tới khách: ${e?.message || e}` });
      res.status(502).json({ success: false, error: String(e?.message || e) });
    }
  });

  app.post('/api/omnichat/inbox/takeover', (req, res) => {
    const { khoa, hanhDong } = req.body || {};
    const conv = globalOmniStore.getConversation(String(khoa || ''));
    if (!conv) return res.status(404).json({ success: false, error: 'Không tìm thấy cuộc chat.' });
    if (hanhDong === 'tra') globalOmniStore.releaseToBot(conv.khoa);
    else if (hanhDong === 'xong') globalOmniStore.setDone(conv.khoa, true);
    else if (hanhDong === 'mo') globalOmniStore.setDone(conv.khoa, false);
    else globalOmniStore.setTakeover(conv.khoa);
    res.json({ success: true, conversation: globalOmniStore.getConversation(conv.khoa) });
  });

  app.post('/api/omnichat/inbox/assign', (req, res) => {
    const { khoa, nhanVienId, the } = req.body || {};
    const conv = globalOmniStore.getConversation(String(khoa || ''));
    if (!conv) return res.status(404).json({ success: false, error: 'Không tìm thấy cuộc chat.' });
    if (nhanVienId !== undefined) globalOmniStore.assignStaff(conv.khoa, nhanVienId || null);
    if (Array.isArray(the)) globalOmniStore.setTags(conv.khoa, the.map(String));
    res.json({ success: true, conversation: globalOmniStore.getConversation(conv.khoa) });
  });

  app.post('/api/omnichat/inbox/memory', (req, res) => {
    const { khoa, ghiNho } = req.body || {};
    if (!khoa || !ghiNho) return res.status(400).json({ success: false, error: 'Thiếu dữ liệu ghi nhớ.' });
    res.json({ success: true, memory: globalOmniStore.setMemory(String(khoa), ghiNho) });
  });

  // Learned Q&A Queue
  app.get('/api/omnichat/learned', (req, res) => {
    const trang = String(req.query.trang || 'cho') as LearnedStatus;
    res.json({ success: true, items: globalOmniStore.listLearned(trang) });
  });

  app.post('/api/omnichat/learned/update', (req, res) => {
    const { id, hoi, tra, trang } = req.body || {};
    if (!id) return res.status(400).json({ success: false, error: 'Thiếu id.' });
    globalOmniStore.updateLearned(Number(id), { hoi, tra, trang });
    if (trang === 'duyet' && hoi && tra) {
      const existing = globalOmniStore.listDocs().find((d) => d.ten === 'bot-tu-hoc.md');
      const prev = existing ? '' : '# Hỏi đáp bot đã học (chủ duyệt)\n';
      void prev;
      globalOmniStore.saveDoc('bot-tu-hoc.md', `# Hỏi đáp đã duyệt\n${globalOmniStore.listLearned('duyet').map((x) => `\nQ: ${x.hoi}\nA: ${x.tra}`).join('\n')}`);
    }
    res.json({ success: true });
  });

  // Staff CRUD (with department RBAC)
  app.post('/api/omnichat/staff', (req, res) => {
    const cfg = globalOmniStore.getConfig();
    const { hanhDong, id, ten, boPhan, ma } = req.body || {};
    if (hanhDong === 'them') {
      if (!String(ten || '').trim()) return res.status(400).json({ success: false, error: 'Nhập tên nhân viên.' });
      const rawPass = crypto.randomBytes(6).toString('base64url');
      const nextCode = String(ma || `NV${String(cfg.nhanVien.length + 1).padStart(2, '0')}`).toUpperCase();
      const member = {
        id: 'nv-' + crypto.randomBytes(4).toString('hex'),
        ma: nextCode,
        ten: String(ten).trim(),
        boPhan: boPhan || '',
        mkHash: hashStaffPassword(rawPass),
        createdAt: Date.now(),
      };
      globalOmniStore.updateConfig({ nhanVien: [...cfg.nhanVien, member] });
      return res.json({ success: true, member: { id: member.id, ma: member.ma, ten: member.ten, boPhan: member.boPhan }, matKhauMoi: rawPass });
    }
    if (hanhDong === 'doi-mk') {
      const target = cfg.nhanVien.find((n) => n.id === id);
      if (!target) return res.status(404).json({ success: false, error: 'Không thấy nhân viên.' });
      const rawPass = crypto.randomBytes(6).toString('base64url');
      const next = cfg.nhanVien.map((n) => (n.id === id ? { ...n, mkHash: hashStaffPassword(rawPass) } : n));
      globalOmniStore.updateConfig({ nhanVien: next });
      return res.json({ success: true, matKhauMoi: rawPass });
    }
    if (hanhDong === 'xoa') {
      globalOmniStore.updateConfig({ nhanVien: cfg.nhanVien.filter((n) => n.id !== id) });
      globalOmniStore.unassignDeletedStaff(String(id || ''));
      return res.json({ success: true });
    }
    res.status(400).json({ success: false, error: 'Hành động không hợp lệ.' });
  });

  // Tags & Canned Replies
  app.post('/api/omnichat/tags-templates', (req, res) => {
    const cfg = globalOmniStore.getConfig();
    const { the, mau } = req.body || {};
    if (Array.isArray(the)) {
      const oldIds = new Set(cfg.the.map((t) => t.id));
      const newIds = new Set(the.map((t: any) => String(t.id)));
      for (const oldId of oldIds) {
        if (!newIds.has(oldId)) globalOmniStore.removeTagFromAll(oldId);
      }
      globalOmniStore.updateConfig({ the });
    }
    if (Array.isArray(mau)) {
      globalOmniStore.updateConfig({ mau });
    }
    res.json({ success: true, config: maskedConfig(globalOmniStore.getConfig()) });
  });

  // Follow-up Care Sequences
  app.get('/api/omnichat/care', (_req, res) => {
    res.json({ success: true, chamSoc: globalOmniStore.getConfig().chamSoc, thongKe: globalOmniStore.getCareStats(7) });
  });

  app.post('/api/omnichat/care', (req, res) => {
    const { bat, buoc } = req.body || {};
    const list = Array.isArray(buoc) ? buoc.slice(0, 10) : globalOmniStore.getConfig().chamSoc.buoc;
    const updated = globalOmniStore.updateConfig({ chamSoc: { bat: Boolean(bat), buoc: list } });
    res.json({ success: true, chamSoc: updated.chamSoc });
  });

  // Customers CRM & Safe CSV Export
  app.get('/api/omnichat/customers', (req, res) => {
    const list = filterCustomers(String(req.query.tim || ''), String(req.query.the || ''), req.query.sdt === '1');
    res.json({ success: true, customers: list });
  });

  app.get('/api/omnichat/customers/csv', (req, res) => {
    const list = filterCustomers(String(req.query.tim || ''), String(req.query.the || ''), req.query.sdt === '1');
    const tagMap = new Map(globalOmniStore.getConfig().the.map((t) => [t.id, t.ten]));
    const rows = [
      ['Ten', 'Kenh', 'Ma', 'SDT', 'Email', 'DiaChi', 'The', 'LanNhanCuoi'].map(sanitizeCsvCell).join(','),
      ...list.map((c) =>
        [
          c.ten,
          c.kenh,
          c.ma,
          c.nho?.['SĐT'] || '',
          c.nho?.['Email'] || '',
          c.nho?.['Địa chỉ'] || '',
          (c.the || []).map((id: string) => tagMap.get(id) || id).join(' | '),
          c.luc ? new Date(c.luc).toISOString() : '',
        ]
          .map(sanitizeCsvCell)
          .join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="omnichat-customers.csv"');
    res.send('\uFEFF' + rows.join('\n'));
  });

  // Broadcast with channel window guards
  app.get('/api/omnichat/broadcast', (_req, res) => {
    res.json({ success: true, ...BROADCAST_STATE, chiTiet: BROADCAST_STATE.chiTiet.slice(-30) });
  });

  app.post('/api/omnichat/broadcast/stop', (_req, res) => {
    BROADCAST_STATE.dung = true;
    res.json({ success: true });
  });

  app.post('/api/omnichat/broadcast', (req, res) => {
    const { tim, the, sdt, chu, cach, thu } = req.body || {};
    const matched = filterCustomers(String(tim || ''), String(the || ''), Boolean(sdt));
    const { send, skipped } = splitBroadcastTargets(matched);
    const summary = {
      soGui: send.length,
      bo: skipped,
      mau: send[0] ? applyNameTokens(String(chu || ''), send[0].ten) : '',
    };
    if (thu) return res.json({ success: true, ...summary });
    if (!String(chu || '').trim()) return res.status(400).json({ success: false, error: 'Chưa nhập nội dung tin.' });
    if (!send.length) return res.status(400).json({ success: false, error: 'Không có khách hợp lệ để gửi trong bộ lọc này.' });
    if (BROADCAST_STATE.chay) return res.status(409).json({ success: false, error: 'Đang có lượt gửi loạt chạy.' });
    void runBroadcast(send, String(chu), Math.min(60, Math.max(3, Number(cach) || 5)));
    res.json({ success: true, ...summary });
  });

  // Tasks & Reports
  app.get('/api/omnichat/tasks', (_req, res) => {
    res.json({ success: true, tasks: globalOmniStore.listTasks(null) });
  });

  app.post('/api/omnichat/tasks/command', (req, res) => {
    const out = handleTaskCommand(globalOmniStore, String(req.body?.lenh || ''));
    if (!out) return res.status(400).json({ success: false, error: 'Dùng lệnh #viec Tên việc @Tên 30/10, #ds, hoặc #xong <mã>.' });
    res.json({
      success: true,
      reply: typeof out === 'string' ? out : out.reply,
      tasks: globalOmniStore.listTasks(null),
    });
  });

  app.post('/api/omnichat/tasks/done', (req, res) => {
    const item = globalOmniStore.markTaskDone(String(req.body?.id || ''));
    res.json({ success: Boolean(item), tasks: globalOmniStore.listTasks(null) });
  });

  app.get('/api/omnichat/report-preview', (req, res) => {
    const period = req.query.buoi === 'toi' ? 'toi' : 'sang';
    res.json({ success: true, text: buildOwnerReport(globalOmniStore, period) });
  });

  app.get('/api/omnichat/stats', (req, res) => {
    const days = Math.min(90, Math.max(1, Number(req.query.ngay) || 7));
    res.json({ success: true, stats: globalOmniStore.getStats(days) });
  });

  app.get('/api/omnichat/logs', (_req, res) => {
    res.json({ success: true, logs: globalOmniStore.getLogs(100) });
  });

  app.get('/api/omnichat/departments', (_req, res) => {
    res.json({ success: true, departments: DEPARTMENTS });
  });
}
