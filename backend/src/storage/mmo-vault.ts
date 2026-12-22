import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { globalWorkflowStore } from './store.js';
import { globalAccountsStore } from './accounts-store.js';

export type SheetCategory =
  | 'shopee'
  | 'flashSale'
  | 'videoKoc'
  | 'queueChinaVideo'
  | 'queueCatnAi'
  | 'digitalFreelance'
  | 'revenue';

export interface IVaultLinkItem {
  id: string;
  platform: 'shopee' | 'tiktok' | 'facebook' | 'youtube' | 'instagram' | 'sheet' | 'other';
  originalUrl: string;
  affiliateUrl?: string;
  subId?: string;
  note: string;
  chatId?: string;
  syncedToSheet: boolean;
  createdAt: string;
}

export interface IRevenueItem {
  id: string;
  amount: number;
  source: string; // Shopee Affiliate, TikTok KOC, Sản phẩm số, Freelance, SEO/AdSense
  note: string;
  date: string; // YYYY-MM-DD
  syncedToSheet: boolean;
  createdAt: string;
}

export interface IMMOVaultData {
  ownerEmail: string;
  folderUrl: string;
  appsScriptWebhookUrl: string;
  affiliateId: string;
  sheets: Record<SheetCategory, { name: string; spreadsheetId: string; url: string }>;
  links: IVaultLinkItem[];
  revenues: IRevenueItem[];
}

export const GOOGLE_APPS_SCRIPT_CODE = `/**
 * =========================================================================
 * VINCEAUTO — TỰ ĐỘNG TẠO KHO LƯU TRỮ RIÊNG & 5 GOOGLE SHEETS TÁCH BIỆT
 * Tài khoản: thu.dvc75@gmail.com
 *
 * HƯỚNG DẪN 30 GIÂY:
 * 1. Mở https://script.new (đã đăng nhập thu.dvc75@gmail.com)
 * 2. Xóa code cũ, dán toàn bộ code này vào và bấm Lưu (Ctrl+S)
 * 3. Chọn hàm "setupVinceAutoKhoMMO" trên thanh công cụ -> bấm Chạy (Run) -> Cấp quyền
 * 4. Bấm "Triển khai" (Deploy) -> "Triển khai mới" (New deployment) -> Loại: "Ứng dụng web" (Web app)
 *    - Thực thi dưới tư cách: Tôi (thu.dvc75@gmail.com)
 *    - Ai có quyền truy cập: Bất kỳ ai (Anyone)
 *    -> Copy URL Web App dán vào VinceAuto -> XONG VĨNH VIỄN (không bao giờ hết hạn token)!
 * =========================================================================
 */

const FOLDER_NAME = '📦 VinceAuto — Kho Lưu Trữ MMO (thu.dvc75)';

const SHEET_SPECS = {
  shopee: {
    fileName: '01_Kho_Link_Shopee_Affiliate',
    tab: 'ShopeeAffiliate',
    color: '#ea580c',
    headers: ['ID', 'Thời Gian', 'Link Gốc Shopee', 'Link Affiliate', 'Sub ID', 'Ghi Chú', 'Trạng Thái'],
  },
  flashSale: {
    fileName: '02_FlashSale_DangBai_Auto',
    tab: 'FlashSaleDeals',
    color: '#dc2626',
    headers: ['ID', 'Thời Gian', 'Tên Deal', 'Giá Sale', 'Giảm %', 'Link Affiliate', 'Kênh Đăng'],
  },
  videoKoc: {
    fileName: '03_Video_TikTok_Reels_KOC',
    tab: 'VideoKOC',
    color: '#7c3aed',
    headers: ['ID', 'Thời Gian', 'Nền Tảng', 'Link Video / Sản Phẩm', 'Link Affiliate', 'Hook / Ghi Chú', 'Trạng Thái'],
  },
  queueChinaVideo: {
    fileName: '06_HangCho_Video_2Bot',
    tab: 'HangCho_ChineseVideo',
    color: '#2563eb',
    headers: ['ID', 'Thời Gian Đăng', 'Bot / Nền Tảng', 'Link Video Gốc', 'Link Aff (5 link)', 'Chế Độ Chỉnh', 'Trạng Thái', 'Link Ảnh/Drive (nếu sửa lại)'],
  },
  queueCatnAi: {
    fileName: '06_HangCho_Video_2Bot',
    tab: 'HangCho_ConMeo',
    color: '#ec4899',
    headers: ['ID', 'Thời Gian Đăng', 'Bot / Nền Tảng', 'Link Video Gốc', 'Link Aff (5 link)', 'Chế Độ Chỉnh', 'Trạng Thái', 'Link Ảnh/Drive (nếu sửa lại)'],
  },
  digitalFreelance: {
    fileName: '04_Digital_SEO_Freelance',
    tab: 'LeadsAndSEO',
    color: '#0284c7',
    headers: ['ID', 'Thời Gian', 'Loại (Digital/SEO/Freelance)', 'Tiêu Đề / Khách Hàng', 'Link / Liên Hệ', 'Giá Trị Dự Kiến', 'Trạng Thái'],
  },
  revenue: {
    fileName: '05_BaoCao_DoanhThu_MMO',
    tab: 'DoanhThu',
    color: '#16a34a',
    headers: ['ID', 'Ngày', 'Số Tiền (VND)', 'Kênh Kiếm Tiền', 'Ghi Chú', 'Thời Điểm Ghi Nhận'],
  },
};

function setupVinceAutoKhoMMO() {
  const props = PropertiesService.getScriptProperties();
  let folder;
  const existingFolders = DriveApp.getFoldersByName(FOLDER_NAME);
  folder = existingFolders.hasNext() ? existingFolders.next() : DriveApp.createFolder(FOLDER_NAME);

  const created = { folderUrl: folder.getUrl(), sheets: {} };

  Object.keys(SHEET_SPECS).forEach(function (key) {
    const spec = SHEET_SPECS[key];
    const existingId = props.getProperty('SHEET_' + key);
    let ss;
    if (existingId) {
      try { ss = SpreadsheetApp.openById(existingId); } catch (e) { ss = null; }
    }
    if (!ss) {
      ss = SpreadsheetApp.create(spec.fileName);
      const file = DriveApp.getFileById(ss.getId());
      folder.addFile(file);
      DriveApp.getRootFolder().removeFile(file);
      const sheet = ss.getActiveSheet();
      sheet.setName(spec.tab);
      sheet.appendRow(spec.headers);
      sheet.setFrozenRows(1);
      const headerRange = sheet.getRange(1, 1, 1, spec.headers.length);
      headerRange.setBackground(spec.color).setFontColor('#ffffff').setFontWeight('bold');
      sheet.autoResizeColumns(1, spec.headers.length);
      props.setProperty('SHEET_' + key, ss.getId());
    }
    created.sheets[key] = { id: ss.getId(), url: ss.getUrl(), name: spec.fileName };
  });

  Logger.log('✅ ĐÃ TẠO XONG KHO LƯU TRỮ & 5 GOOGLE SHEETS:');
  Logger.log(JSON.stringify(created, null, 2));
  return created;
}

function getOrCreateQueueSheetByCategory(category) {
  const props = PropertiesService.getScriptProperties();
  const spec = SHEET_SPECS[category];
  if (!spec) return null;

  const isQueuePair = category === 'queueChinaVideo' || category === 'queueCatnAi';
  const propKey = isQueuePair ? 'SHEET_QUEUE_2BOT' : ('SHEET_' + category);
  let ssId = props.getProperty(propKey);
  let ss = null;
  if (ssId) {
    try { ss = SpreadsheetApp.openById(ssId); } catch (e) { ss = null; }
  }
  if (!ss) {
    let folderIt = DriveApp.getFoldersByName(FOLDER_NAME);
    let folder = folderIt.hasNext() ? folderIt.next() : DriveApp.createFolder(FOLDER_NAME);
    ss = SpreadsheetApp.create(spec.fileName);
    const file = DriveApp.getFileById(ss.getId());
    folder.addFile(file);
    DriveApp.getRootFolder().removeFile(file);
    props.setProperty(propKey, ss.getId());
    if (isQueuePair) {
      props.setProperty('SHEET_queueChinaVideo', ss.getId());
      props.setProperty('SHEET_queueCatnAi', ss.getId());
    }
  }

  let sheet = ss.getSheetByName(spec.tab);
  if (!sheet) {
    const first = ss.getSheets()[0];
    if (first && first.getLastRow() === 0 && (first.getName() === 'Sheet1' || first.getName() === 'Trang tính1')) {
      sheet = first;
      sheet.setName(spec.tab);
    } else {
      sheet = ss.insertSheet(spec.tab);
    }
    sheet.appendRow(spec.headers);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, spec.headers.length).setBackground(spec.color).setFontColor('#ffffff').setFontWeight('bold');
    sheet.autoResizeColumns(1, spec.headers.length);
  }
  return { ss: ss, sheet: sheet, id: ss.getId(), url: ss.getUrl() };
}

function compactSheetRows(sheet) {
  const values = sheet.getDataRange().getValues();
  let removed = 0;
  for (let i = values.length - 1; i >= 1; i--) {
    const row = values[i];
    const isEmpty = row.every(function (c) { return String(c || '').trim() === ''; });
    const status = String(row[6] || '').toLowerCase();
    const isDone = status.indexOf('đã đăng') !== -1 || status.indexOf('đã xóa') !== -1;
    if (isEmpty || isDone) {
      sheet.deleteRow(i + 1);
      removed++;
    }
  }
  return removed;
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents || '{}');
    const category = body.category || 'shopee';

    if (body.action === 'uploadVideo' && body.base64Data) {
      const subName = body.subfolder === 'Video_Da_Chinh_Sua' ? 'Video_Da_Chinh_Sua' : 'Video_Goc';
      let rootIt = DriveApp.getFoldersByName('ChinaVideo');
      let rootFolder = rootIt.hasNext() ? rootIt.next() : DriveApp.createFolder('ChinaVideo');
      let subIt = rootFolder.getFoldersByName(subName);
      let targetFolder = subIt.hasNext() ? subIt.next() : rootFolder.createFolder(subName);
      if (body.folderId) {
        try { targetFolder = DriveApp.getFolderById(body.folderId); } catch (ex) {}
      }
      const bytes = Utilities.base64Decode(body.base64Data);
      const blob = Utilities.newBlob(bytes, body.mimeType || 'video/mp4', body.fileName || ('video_' + Date.now() + '.mp4'));
      const saved = targetFolder.createFile(blob);
      return ContentService.createTextOutput(
        JSON.stringify({ ok: true, fileId: saved.getId(), fileUrl: saved.getUrl(), folderUrl: targetFolder.getUrl(), rootFolderUrl: rootFolder.getUrl() })
      ).setMimeType(ContentService.MimeType.JSON);
    }
    if (body.action === 'deleteVideo' && body.fileId) {
      try {
        DriveApp.getFileById(body.fileId).setTrashed(true);
        return ContentService.createTextOutput(JSON.stringify({ ok: true, deleted: body.fileId })).setMimeType(ContentService.MimeType.JSON);
      } catch (ex) {
        return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(ex) })).setMimeType(ContentService.MimeType.JSON);
      }
    }

    if (body.action === 'delete' && body.id) {
      const target = getOrCreateQueueSheetByCategory(category);
      if (!target) return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unknown category' })).setMimeType(ContentService.MimeType.JSON);
      const values = target.sheet.getDataRange().getValues();
      let deleted = 0;
      for (let i = values.length - 1; i >= 1; i--) {
        if (String(values[i][0] || '').trim() === String(body.id).trim()) {
          target.sheet.deleteRow(i + 1);
          deleted++;
        }
      }
      return ContentService.createTextOutput(JSON.stringify({ ok: true, deleted: deleted, category: category })).setMimeType(ContentService.MimeType.JSON);
    }

    if (body.action === 'updateStatus' && body.id) {
      const target = getOrCreateQueueSheetByCategory(category);
      if (!target) return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unknown category' })).setMimeType(ContentService.MimeType.JSON);
      const values = target.sheet.getDataRange().getValues();
      let updated = 0;
      for (let i = 1; i < values.length; i++) {
        if (String(values[i][0] || '').trim() === String(body.id).trim()) {
          if (body.status !== undefined) target.sheet.getRange(i + 1, 7).setValue(body.status);
          if (body.driveOrAssetUrl !== undefined) target.sheet.getRange(i + 1, 8).setValue(body.driveOrAssetUrl);
          updated++;
        }
      }
      return ContentService.createTextOutput(JSON.stringify({ ok: true, updated: updated, category: category })).setMimeType(ContentService.MimeType.JSON);
    }

    if (body.action === 'listQueue') {
      const target = getOrCreateQueueSheetByCategory(category);
      if (!target) return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Unknown category' })).setMimeType(ContentService.MimeType.JSON);
      const values = target.sheet.getDataRange().getValues();
      const rows = [];
      for (let i = 1; i < values.length; i++) {
        const r = values[i];
        if (!String(r[0] || '').trim() && !String(r[3] || '').trim()) continue;
        rows.push({
          id: String(r[0] || ''),
          scheduledAt: String(r[1] || ''),
          platform: String(r[2] || ''),
          sourceUrl: String(r[3] || ''),
          affLinks: String(r[4] || ''),
          editMode: String(r[5] || ''),
          status: String(r[6] || ''),
          driveOrAssetUrl: String(r[7] || ''),
        });
      }
      return ContentService.createTextOutput(JSON.stringify({ ok: true, category: category, url: target.url, rows: rows })).setMimeType(ContentService.MimeType.JSON);
    }

    if (body.action === 'compact') {
      const cats = category === 'all' ? ['queueChinaVideo', 'queueCatnAi'] : [category];
      const result = {};
      cats.forEach(function (c) {
        const target = getOrCreateQueueSheetByCategory(c);
        if (target) result[c] = compactSheetRows(target.sheet);
      });
      return ContentService.createTextOutput(JSON.stringify({ ok: true, compacted: result })).setMimeType(ContentService.MimeType.JSON);
    }

    const row = Array.isArray(body.row) ? body.row : [new Date().toISOString(), JSON.stringify(body)];
    const target = getOrCreateQueueSheetByCategory(category);
    if (target) {
      target.sheet.appendRow(row);
      return ContentService.createTextOutput(
        JSON.stringify({ ok: true, category: category, spreadsheetId: target.id, url: target.url })
      ).setMimeType(ContentService.MimeType.JSON);
    }
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: 'Invalid category' }))
      .setMimeType(ContentService.MimeType.JSON);
  } catch (err) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: String(err) }))
      .setMimeType(ContentService.MimeType.JSON);
  }
}

function doGet() {
  const props = PropertiesService.getScriptProperties();
  const data = {};
  Object.keys(SHEET_SPECS).forEach(function (k) { data[k] = props.getProperty('SHEET_' + k) || ''; });
  return ContentService.createTextOutput(JSON.stringify({ ok: true, owner: 'thu.dvc75@gmail.com', sheets: data }))
    .setMimeType(ContentService.MimeType.JSON);
}
`;

function defaultVault(): IMMOVaultData {
  return {
    ownerEmail: 'thu.dvc75@gmail.com',
    folderUrl: '',
    appsScriptWebhookUrl: '',
    affiliateId: 'vinceauto_aff',
    sheets: {
      shopee: { name: '01_Kho_Link_Shopee_Affiliate', spreadsheetId: '', url: '' },
      flashSale: { name: '02_FlashSale_DangBai_Auto', spreadsheetId: '', url: '' },
      videoKoc: { name: '03_Video_TikTok_Reels_KOC', spreadsheetId: '', url: '' },
      queueChinaVideo: { name: '06_HangCho_Video_2Bot (Tab: HangCho_ChineseVideo)', spreadsheetId: '', url: '' },
      queueCatnAi: { name: '06_HangCho_Video_2Bot (Tab: HangCho_ConMeo)', spreadsheetId: '', url: '' },
      digitalFreelance: { name: '04_Digital_SEO_Freelance', spreadsheetId: '', url: '' },
      revenue: { name: '05_BaoCao_DoanhThu_MMO', spreadsheetId: '', url: '' },
    },
    links: [],
    revenues: [],
  };
}

class MMOVaultStore {
  private filePath(): string {
    return path.join(globalWorkflowStore.getDataDir(), 'mmo-vault.json');
  }

  read(): IMMOVaultData {
    try {
      const p = this.filePath();
      if (!fs.existsSync(p)) {
        const init = defaultVault();
        this.write(init);
        return init;
      }
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      return {
        ...defaultVault(),
        ...parsed,
        sheets: { ...defaultVault().sheets, ...(parsed.sheets || {}) },
        links: Array.isArray(parsed.links) ? parsed.links : [],
        revenues: Array.isArray(parsed.revenues) ? parsed.revenues : [],
      };
    } catch {
      return defaultVault();
    }
  }

  private write(data: IMMOVaultData) {
    const p = this.filePath();
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(p, JSON.stringify(data, null, 2));
  }

  updateConfig(patch: Partial<Pick<IMMOVaultData, 'ownerEmail' | 'folderUrl' | 'appsScriptWebhookUrl' | 'affiliateId'>> & { sheets?: Partial<IMMOVaultData['sheets']> }): IMMOVaultData {
    const cur = this.read();
    const next: IMMOVaultData = {
      ...cur,
      ownerEmail: patch.ownerEmail !== undefined ? patch.ownerEmail.trim() : cur.ownerEmail,
      folderUrl: patch.folderUrl !== undefined ? patch.folderUrl.trim() : cur.folderUrl,
      appsScriptWebhookUrl:
        patch.appsScriptWebhookUrl !== undefined ? patch.appsScriptWebhookUrl.trim() : cur.appsScriptWebhookUrl,
      affiliateId: patch.affiliateId !== undefined ? patch.affiliateId.trim() : cur.affiliateId,
      sheets: patch.sheets ? { ...cur.sheets, ...patch.sheets } : cur.sheets,
    };
    this.write(next);
    return next;
  }

  buildShopeeAffiliateUrl(rawUrl: string): { affiliateUrl: string; subId: string } {
    // User's Shopee links are already direct Affiliate links — preserve 100% verbatim without rewriting!
    return { affiliateUrl: rawUrl.trim(), subId: '' };
  }

  async removeRowFromGoogleSheet(category: SheetCategory, rowId: string): Promise<{ removed: boolean }> {
    const cur = this.read();
    const webhookUrl = String(
      cur.appsScriptWebhookUrl || globalWorkflowStore.getCredentials()?.APPS_SCRIPT_WEBHOOK_URL || process.env.APPS_SCRIPT_WEBHOOK_URL || ''
    ).trim();
    if (!webhookUrl || !rowId) return { removed: false };
    try {
      await axios.post(webhookUrl, { action: 'delete', category, id: rowId }, { timeout: 10000 });
      return { removed: true };
    } catch {
      return { removed: false };
    }
  }

  async updateRowInGoogleSheet(
    category: SheetCategory,
    rowId: string,
    patch: { status?: string; driveOrAssetUrl?: string }
  ): Promise<{ updated: boolean }> {
    const cur = this.read();
    const webhookUrl = String(
      cur.appsScriptWebhookUrl || globalWorkflowStore.getCredentials()?.APPS_SCRIPT_WEBHOOK_URL || process.env.APPS_SCRIPT_WEBHOOK_URL || ''
    ).trim();
    if (!webhookUrl || !rowId) return { updated: false };
    try {
      const res = await axios.post(
        webhookUrl,
        { action: 'updateStatus', category, id: rowId, ...patch },
        { timeout: 12000, maxRedirects: 5 }
      );
      return { updated: Boolean(res.data?.ok) };
    } catch {
      return { updated: false };
    }
  }

  async compactQueueSheet(category: SheetCategory | 'all' = 'all'): Promise<{ ok: boolean; compacted?: Record<string, number> }> {
    const cur = this.read();
    const webhookUrl = String(
      cur.appsScriptWebhookUrl || globalWorkflowStore.getCredentials()?.APPS_SCRIPT_WEBHOOK_URL || process.env.APPS_SCRIPT_WEBHOOK_URL || ''
    ).trim();
    if (!webhookUrl) return { ok: false };
    try {
      const res = await axios.post(webhookUrl, { action: 'compact', category }, { timeout: 15000, maxRedirects: 5 });
      return { ok: Boolean(res.data?.ok), compacted: res.data?.compacted };
    } catch {
      return { ok: false };
    }
  }

  async syncRowToGoogleSheet(category: SheetCategory, row: (string | number)[]): Promise<{ synced: boolean; sheetUrl?: string }> {
    const cur = this.read();
    const webhookUrl = String(
      cur.appsScriptWebhookUrl || globalWorkflowStore.getCredentials()?.APPS_SCRIPT_WEBHOOK_URL || process.env.APPS_SCRIPT_WEBHOOK_URL || ''
    ).trim();

    // Priority 1: Permanent Google Apps Script Web App URL (never expires!)
    if (webhookUrl && webhookUrl.startsWith('http')) {
      try {
        const res = await axios.post(
          webhookUrl,
          { category, row },
          { timeout: 15000, maxRedirects: 5 }
        );
        if (res.data?.ok) {
          if (res.data.spreadsheetId && !cur.sheets[category].spreadsheetId) {
            cur.sheets[category].spreadsheetId = String(res.data.spreadsheetId);
            cur.sheets[category].url = String(res.data.url || '');
            this.write(cur);
          }
          return { synced: true, sheetUrl: res.data.url || cur.sheets[category].url };
        }
        console.warn(`[MMOVault] Apps Script sync returned non-ok (${category}):`, res.data);
      } catch (err: any) {
        console.warn(`[MMOVault] Apps Script sync failed (${category}):`, err?.message);
      }
    } else {
      console.warn(`[MMOVault] No APPS_SCRIPT_WEBHOOK_URL configured for ${category}`);
    }

    // Priority 2: Direct Google Sheets API v4 (if Google OAuth ya29... token is present)
    const googleAcc = globalAccountsStore.getDefaultByPlatform('google');
    const token = googleAcc?.token?.trim() || '';
    const sheetId = cur.sheets[category]?.spreadsheetId;
    if (token.startsWith('ya29.') && sheetId) {
      try {
        await axios.post(
          `https://sheets.googleapis.com/v4/spreadsheets/${sheetId}/values/A1:append`,
          { values: [row] },
          {
            params: { valueInputOption: 'USER_ENTERED' },
            headers: { Authorization: `Bearer ${token}` },
            timeout: 12000,
          }
        );
        return { synced: true, sheetUrl: cur.sheets[category].url || `https://docs.google.com/spreadsheets/d/${sheetId}/edit` };
      } catch (err: any) {
        console.warn(`[MMOVault] Sheets API v4 sync failed (${category}):`, err?.message);
      }
    }

    return { synced: false };
  }

  async addLink(input: {
    platform: IVaultLinkItem['platform'];
    originalUrl: string;
    note?: string;
    chatId?: string;
  }): Promise<IVaultLinkItem> {
    const cur = this.read();
    const isShopee = input.platform === 'shopee';
    const aff = isShopee ? this.buildShopeeAffiliateUrl(input.originalUrl) : undefined;
    const item: IVaultLinkItem = {
      id: `lnk_${uuidv4().slice(0, 8)}`,
      platform: input.platform,
      originalUrl: input.originalUrl,
      affiliateUrl: aff?.affiliateUrl,
      subId: aff?.subId,
      note: (input.note || '').trim() || `Link ${input.platform} từ Telegram`,
      chatId: input.chatId,
      syncedToSheet: false,
      createdAt: new Date().toISOString(),
    };

    const category: SheetCategory =
      input.platform === 'shopee'
        ? 'shopee'
        : input.platform === 'tiktok' || input.platform === 'facebook' || input.platform === 'youtube' || input.platform === 'instagram'
          ? 'videoKoc'
          : 'shopee';

    const row =
      category === 'shopee'
        ? [item.id, item.createdAt, item.originalUrl, item.affiliateUrl || '', item.subId || '', item.note, 'Đã lưu từ Telegram']
        : [item.id, item.createdAt, item.platform, item.originalUrl, item.affiliateUrl || '', item.note, 'Chờ xử lý'];

    const syncRes = await this.syncRowToGoogleSheet(category, row);
    item.syncedToSheet = syncRes.synced;

    cur.links.unshift(item);
    if (cur.links.length > 500) cur.links.length = 500;
    this.write(cur);
    return item;
  }

  async addRevenue(input: { amount: number; source: string; note?: string; date?: string }): Promise<IRevenueItem> {
    const cur = this.read();
    const date = input.date || new Date().toISOString().slice(0, 10);
    const item: IRevenueItem = {
      id: `rev_${uuidv4().slice(0, 8)}`,
      amount: Math.max(0, Math.round(Number(input.amount) || 0)),
      source: (input.source || 'Shopee Affiliate').trim(),
      note: (input.note || '').trim(),
      date,
      syncedToSheet: false,
      createdAt: new Date().toISOString(),
    };

    const syncRes = await this.syncRowToGoogleSheet('revenue', [
      item.id,
      item.date,
      item.amount,
      item.source,
      item.note,
      item.createdAt,
    ]);
    item.syncedToSheet = syncRes.synced;

    cur.revenues.unshift(item);
    if (cur.revenues.length > 1000) cur.revenues.length = 1000;
    this.write(cur);
    return item;
  }

  getRevenueSummary() {
    const cur = this.read();
    const today = new Date().toISOString().slice(0, 10);
    const month = today.slice(0, 7);

    let totalToday = 0;
    let totalMonth = 0;
    let totalAll = 0;
    const bySource: Record<string, number> = {};

    for (const r of cur.revenues) {
      totalAll += r.amount;
      if (r.date === today) totalToday += r.amount;
      if (r.date.startsWith(month)) totalMonth += r.amount;
      bySource[r.source] = (bySource[r.source] || 0) + r.amount;
    }

    const shopeeLinksCount = cur.links.filter((l) => l.platform === 'shopee').length;
    const videoLinksCount = cur.links.filter((l) => ['tiktok', 'facebook', 'youtube', 'instagram'].includes(l.platform)).length;

    return {
      ownerEmail: cur.ownerEmail,
      hasSheetWebhook: Boolean(cur.appsScriptWebhookUrl),
      folderUrl: cur.folderUrl,
      totalToday,
      totalMonth,
      totalAll,
      orderCount: cur.revenues.length,
      bySource,
      totalLinks: cur.links.length,
      shopeeLinksCount,
      videoLinksCount,
      recentRevenues: cur.revenues.slice(0, 5),
      recentLinks: cur.links.slice(0, 5),
    };
  }
}

export const globalMMOVault = new MMOVaultStore();
