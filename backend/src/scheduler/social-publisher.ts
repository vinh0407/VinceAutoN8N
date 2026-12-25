import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { globalWorkflowStore } from '../storage/store.js';
import { globalCloudBackup } from '../storage/cloud-backup.js';
import { globalMMOVault } from '../storage/mmo-vault.js';
import { globalAccountsStore } from '../storage/accounts-store.js';
import { globalAutoCommentStore } from '../storage/auto-comment-store.js';
import { deleteFileFromGoogleDrive } from '../utils/gdrive-storage.js';
import {
  downloadVideoNoWatermark,
  processFullVideoInChapters,
  replaceAudioBrandSignature,
  translateAndCleanCaption,
} from '../utils/video-pipeline.js';

export type PublishPlatform =
  | 'tiktok'
  | 'tiktok_full'
  | 'youtube_shorts'
  | 'facebook_reels'
  | 'facebook_full'
  | 'youtube_full'
  | 'facebook'
  | 'youtube';

export interface ILazyEditOptions {
  mode: 'original' | 'edited';
  workMode?: 'video' | 'podcast';
  addVietsub?: boolean;
  enableDubbing?: boolean;
  ttsVoice?: string;
  dubLanguage?: 'vi' | 'en' | 'zh';
}

export interface IScheduledVideoPost {
  id: string;
  chatId: string;
  botToken: string;
  platform: PublishPlatform;
  partIndex: number;
  totalParts: number;
  title: string;
  caption: string;
  commentText: string; // 5 affiliate links for Facebook / YouTube
  affLinks?: string[];
  videoPath: string;
  driveFileId?: string;
  sourceUrl?: string;
  lazyEditOptions?: ILazyEditOptions;
  targetFacebookPageId?: string;
  targetFacebookPageName?: string;
  targetTikTokKey?: 'tieuvinh' | 'catnai';
  scheduledAt: string; // ISO string (Part 1 = immediate, then 2 hours apart!)
  status: 'scheduled' | 'published' | 'notified' | 'failed';
  postUrl?: string;
  deletedFromDrive?: boolean;
  loggedToSheet?: boolean;
  error?: string;
  createdAt: string;
}

class SocialPublishScheduler {
  private timer?: NodeJS.Timeout;
  private running = false;
  private runningSince = 0;

  private filePath(): string {
    return path.join(globalWorkflowStore.getDataDir(), 'scheduled-posts.json');
  }

  readAll(): IScheduledVideoPost[] {
    try {
      const p = this.filePath();
      if (!fs.existsSync(p)) return [];
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeAll(list: IScheduledVideoPost[]) {
    const p = this.filePath();
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(p, JSON.stringify(list.slice(-200), null, 2));
  }

  /** Locate the permanent MoMo VietQR donate image (works on both local PC and Render Cloud). */
  private getBundledQrImagePath(): string | null {
    const candidates = [
      path.resolve(globalWorkflowStore.getDataDir(), 'media', 'qr_donate.jpg'),
      path.resolve(globalWorkflowStore.getDataDir(), 'media', 'qr_donate.png'),
      path.resolve(process.cwd(), 'assets', 'qr_donate.jpg'),
      path.resolve(process.cwd(), 'backend', 'assets', 'qr_donate.jpg'),
    ];
    return candidates.find((p) => fs.existsSync(p)) || null;
  }

  /** Build N separate comments, each containing M affiliate links (shuffled from @Aff_meo_bot vault). */
  private buildAffCommentBatches(numComments = 5, linksPerComment = 5): string[] {
    const cfg = globalAutoCommentStore.read();
    const vault = globalMMOVault.read();
    const pool = vault.links.filter((l) => l.affiliateUrl || l.originalUrl);
    if (pool.length === 0) return [];

    const ordered = cfg.randomAffLinkEnabled
      ? [...pool].sort(() => Math.random() - 0.5)
      : [...pool];

    const comments: string[] = [];
    for (let c = 0; c < numComments; c++) {
      const lines: string[] = [];
      for (let j = 0; j < linksPerComment; j++) {
        const idx = (c * linksPerComment + j) % ordered.length;
        const item = ordered[idx];
        const url = item.affiliateUrl || item.originalUrl;
        const label = item.note && item.note.length < 55 ? `${item.note}: ` : '';
        lines.push(`${j + 1}. ${label}${url}`);
      }
      comments.push(`🛒 Gợi ý sản phẩm ưu đãi (#${c + 1}/5):\n${lines.join('\n')}`);
    }
    return comments;
  }

  /** Pick up to N affiliate links (randomly shuffled if randomAffLinkEnabled is ON) + any custom Auto-Comment templates! */
  buildFiveAffLinksComment(): { text: string; count: number; urls: string[]; extraComments: string[] } {
    const cfg = globalAutoCommentStore.read();
    const vault = globalMMOVault.read();
    const pool = vault.links.filter((l) => l.affiliateUrl || l.originalUrl);
    const ordered = cfg.randomAffLinkEnabled
      ? [...pool].sort(() => Math.random() - 0.5)
      : pool;
    const countLimit = Math.max(1, Math.min(10, cfg.affLinkCount || 5));
    const picked = ordered.slice(0, countLimit);
    const urls = picked.map((l) => l.affiliateUrl || l.originalUrl);
    const randomOne = urls[0] || '';
    const extraComments = (cfg.customComments || [])
      .map((c) => c.replace(/\{\{\s*RANDOM_AFF_LINK\s*\}\}/gi, randomOne).trim())
      .filter(Boolean);

    if (picked.length === 0) {
      return {
        text: extraComments[0] || '🛒 Xem thêm sản phẩm ưu đãi từ Tiểu Vinh review! (Gửi thêm link aff vào @Aff_meo_bot để tự động điền link)',
        count: 0,
        urls: [],
        extraComments: extraComments.slice(1),
      };
    }
    const lines = picked.map((l, idx) => `${idx + 1}. ${l.note && l.note.length < 60 ? `${l.note}: ` : ''}${l.affiliateUrl || l.originalUrl}`);
    const prefix = extraComments.length > 0 ? `${extraComments[0]}\n\n` : '';
    return {
      text: `${prefix}🛒 ${picked.length} LINK MUA HÀNG ƯU ĐÃI${cfg.randomAffLinkEnabled ? ' (Random từ kho)' : ''}:\n${lines.join('\n')}`,
      count: picked.length,
      urls,
      extraComments: extraComments.slice(1),
    };
  }

  buildCaption(title: string, partIndex: number, totalParts: number, platform: PublishPlatform, brandName?: string): string {
    const isFull = platform === 'facebook_full' || platform === 'youtube_full' || platform === 'tiktok_full' || partIndex === 0;
    const partTag = isFull ? ' (FULL)' : ` — Phần ${partIndex}`;
    const cleanTitle = replaceAudioBrandSignature(title || '').trim().slice(0, 120);
    if (brandName && /loài mèo gắn link/i.test(brandName)) {
      const titleBlock = cleanTitle ? `${cleanTitle}\n\n` : '';
      if (platform === 'tiktok' || platform === 'tiktok_full') {
        return `${titleBlock}#xuhuong #videoAI #loaimeoganlink`;
      }
      return (
        `${titleBlock}` +
        `👇 Link sản phẩm ưu đãi ở phần bình luận bên dưới!\n` +
        `#xuhuong #videoAI #loaimeoganlink #viral #review`
      );
    }
    if (platform === 'tiktok' || platform === 'tiktok_full') {
      const head = cleanTitle ? `${cleanTitle}${partTag} | Tiểu Vinh review` : `Tiểu Vinh review${partTag}`;
      return `${head}\n\n#xuhuong #videoAI #ai #tieuvinhreview #vinhvinhaudio #viral`;
    }
    if (platform === 'youtube_shorts' || platform === 'facebook_reels') {
      return (
        `${cleanTitle}${partTag} | Tiểu Vinh review\n\n` +
        `👇 Link sản phẩm ưu đãi ở phần bình luận bên dưới!\n` +
        `#xuhuong #ai #tieuvinhreview #shorts #reels`
      );
    }
    return (
      `${cleanTitle}${partTag} | Tiểu Vinh review\n\n` +
      `👇 Link sản phẩm ưu đãi ở phần bình luận bên dưới!\n` +
      `#tieuvinhreview #vinhvinhaudio #xuhuong #ai`
    );
  }

  /**
   * Schedule approved video parts:
   * - YouTube (FULL) & Facebook (FULL): 1 single FULL video published IMMEDIATELY!
   * - TikTok, YouTube Shorts & Facebook Reels: Phần 1 IMMEDIATELY, Phần 2 (+2h), Phần 3 (+4h)...
   */
  schedulePartsEvery2Hours(options: {
    chatId: string;
    botToken: string;
    title: string;
    parts: Array<{ partIndex: number; totalParts: number; filePath: string; driveFileId?: string }>;
    platforms: PublishPlatform[];
    intervalHours?: number;
    fullVideoPath?: string;
    fullDriveFileId?: string;
    sourceUrl?: string;
    targetFacebookPageId?: string;
    targetFacebookPageName?: string;
    targetTikTokKey?: 'tieuvinh' | 'catnai';
    startDelayMs?: number;
  }): IScheduledVideoPost[] {
    const list = this.readAll();
    const intervalMs = Math.max(1, options.intervalHours || 2) * 60 * 60 * 1000;
    const baseTime = Date.now() + Math.max(0, options.startDelayMs || 0);
    const created: IScheduledVideoPost[] = [];
    const affComment = this.buildFiveAffLinksComment();
    const brandedTitle = replaceAudioBrandSignature(options.title);

    const fullPlatforms = options.platforms.filter(
      (p) => p === 'facebook_full' || p === 'youtube_full' || p === 'tiktok_full'
    );
    const shortPlatforms = options.platforms.filter(
      (p) => p !== 'facebook_full' && p !== 'youtube_full' && p !== 'tiktok_full'
    );

    // Protect scheduled video files in data/media/scheduled/ so cleanupOldPipelineMedia(45) NEVER deletes Part 2..N before +2h/+4h/+6h!
    const scheduledDir = path.resolve(globalWorkflowStore.getDataDir(), 'media', 'scheduled');
    if (!fs.existsSync(scheduledDir)) fs.mkdirSync(scheduledDir, { recursive: true });
    const preserveFile = (srcPath: string, tag: string): string => {
      if (!srcPath || !fs.existsSync(srcPath)) return srcPath;
      const dest = path.join(scheduledDir, `${tag}_${Date.now()}_${path.basename(srcPath)}`);
      try {
        fs.copyFileSync(srcPath, dest);
        return dest;
      } catch {
        return srcPath;
      }
    };

    // 1. Schedule 1 single FULL video for YouTube (FULL) & Facebook (FULL) — publishes IMMEDIATELY!
    const rawFullPath = options.fullVideoPath || options.parts[0]?.filePath || '';
    const effectiveFullPath = rawFullPath && fullPlatforms.length > 0 ? preserveFile(rawFullPath, 'full') : rawFullPath;
    if (effectiveFullPath && fullPlatforms.length > 0) {
      for (const plat of fullPlatforms) {
        const job: IScheduledVideoPost = {
          id: `pub_${uuidv4().slice(0, 8)}`,
          chatId: options.chatId,
          botToken: options.botToken,
          platform: plat,
          partIndex: 0, // 0 = FULL video
          totalParts: 1,
          title: brandedTitle,
          caption: this.buildCaption(brandedTitle, 0, 1, plat, options.targetFacebookPageName),
          commentText: affComment.text,
          affLinks: affComment.urls,
          videoPath: effectiveFullPath,
          driveFileId: options.fullDriveFileId,
          sourceUrl: options.sourceUrl,
          targetFacebookPageId: options.targetFacebookPageId,
          targetFacebookPageName: options.targetFacebookPageName,
          targetTikTokKey: options.targetTikTokKey,
          scheduledAt: new Date(baseTime).toISOString(),
          status: 'scheduled',
          createdAt: new Date().toISOString(),
        };
        list.push(job);
        created.push(job);
      }
    }

    // 2. Schedule short parts (Phần 1, Phần 2, Phần 3...) for TikTok, YouTube Shorts & Facebook Reels (+2h apart)
    for (let i = 0; i < options.parts.length; i++) {
      const part = options.parts[i];
      const protectedPartPath = shortPlatforms.length > 0 ? preserveFile(part.filePath, `p${part.partIndex}`) : part.filePath;
      const scheduledIso = new Date(baseTime + i * intervalMs).toISOString();
      for (const plat of shortPlatforms) {
        const job: IScheduledVideoPost = {
          id: `pub_${uuidv4().slice(0, 8)}`,
          chatId: options.chatId,
          botToken: options.botToken,
          platform: plat,
          partIndex: part.partIndex,
          totalParts: part.totalParts,
          title: brandedTitle,
          caption: this.buildCaption(brandedTitle, part.partIndex, part.totalParts, plat),
          commentText: plat === 'tiktok' ? '' : affComment.text,
          affLinks: affComment.urls,
          videoPath: protectedPartPath,
          driveFileId: part.driveFileId,
          sourceUrl: options.sourceUrl,
          scheduledAt: scheduledIso,
          status: 'scheduled',
          createdAt: new Date().toISOString(),
        };
        list.push(job);
        created.push(job);
      }
    }

    this.writeAll(list);
    // Immediately kick off FULL video + Part 1 publishing!
    void this.tick();
    return created;
  }

  /**
   * ZERO-COST LAZY FIFO QUEUE:
   * - Does NOT download videos up front!
   * - Appends new link(s) to the END of the bot's queue (spaced intervalHours apart).
   * - Mirrors every queued link into Google Sheet (03_Video_TikTok_Reels_KOC).
   * - Only downloads & processes ONE video right when its scheduled time arrives,
   *   then deletes local temp MP4 + removes the link row from Google Sheet!
   */
  enqueueLazyVideoLinks(options: {
    chatId: string;
    botToken: string;
    urls: string[];
    platforms: PublishPlatform[];
    intervalHours?: number;
    startNow?: boolean;
    lazyEditOptions?: ILazyEditOptions;
    targetFacebookPageId?: string;
    targetFacebookPageName?: string;
    targetTikTokKey?: 'tieuvinh' | 'catnai';
  }): { jobs: IScheduledVideoPost[]; count: number } {
    const list = this.readAll();
    const intervalMs = Math.max(0.5, options.intervalHours || 1) * 60 * 60 * 1000;
    const isCatnAiTarget = (t: {
      targetTikTokKey?: string;
      targetFacebookPageId?: string;
      targetFacebookPageName?: string;
    }) =>
      t.targetTikTokKey === 'catnai' ||
      String(t.targetFacebookPageId || '').trim() === '1282948524895927' ||
      /loài mèo/i.test(t.targetFacebookPageName || '');
    const isCatnAi = isCatnAiTarget(options);

    // Deduplicate: skip URLs that are already pending for this same bot!
    const existingForBot = list.filter(
      (j) => j.status === 'scheduled' && (isCatnAi ? isCatnAiTarget(j) : !isCatnAiTarget(j))
    );
    const existingUrls = new Set(existingForBot.map((j) => (j.sourceUrl || '').trim()));
    const freshUrls = Array.from(new Set(options.urls.map((u) => u.trim()).filter(Boolean))).filter(
      (u) => !existingUrls.has(u)
    );
    const urlsToQueue = freshUrls.length > 0 ? freshUrls : Array.from(new Set(options.urls.map((u) => u.trim()).filter(Boolean)));

    // If startNow is true (e.g. user clicked Publish Edited / Publish Original), start #1 RIGHT NOW!
    // Otherwise append after the latest valid scheduled time (never more than 12h in the future).
    let startMs = Date.now();
    if (!options.startNow && existingForBot.length > 0) {
      let maxScheduledMs = Date.now();
      for (const j of existingForBot) {
        const t = new Date(j.scheduledAt).getTime();
        if (t > maxScheduledMs) maxScheduledMs = t;
      }
      startMs = Math.min(maxScheduledMs + intervalMs, Date.now() + 12 * 60 * 60 * 1000);
    }
    const created: IScheduledVideoPost[] = [];
    const affComment = this.buildFiveAffLinksComment();

    urlsToQueue.forEach((rawUrl, i) => {
      const vUrl = rawUrl.trim();
      const scheduledIso = new Date(startMs + i * intervalMs).toISOString();
      const groupId = `q_${uuidv4().slice(0, 8)}`;
      for (const plat of options.platforms) {
        const job: IScheduledVideoPost = {
          id: `${groupId}_${plat}`,
          chatId: options.chatId,
          botToken: options.botToken,
          platform: plat,
          partIndex: 0,
          totalParts: 1,
          title: '',
          caption: '',
          commentText: affComment.text,
          affLinks: affComment.urls,
          videoPath: '',
          sourceUrl: vUrl,
          lazyEditOptions: options.lazyEditOptions || { mode: 'original' },
          targetFacebookPageId: options.targetFacebookPageId,
          targetFacebookPageName: options.targetFacebookPageName,
          targetTikTokKey: options.targetTikTokKey,
          scheduledAt: scheduledIso,
          status: 'scheduled',
          createdAt: new Date().toISOString(),
        };
        list.push(job);
        created.push(job);
        // Mirror queued link into the bot's dedicated queue tab (HangCho_ChineseVideo or HangCho_ConMeo)
        const queueCategory = isCatnAi ? 'queueCatnAi' : 'queueChinaVideo';
        void globalMMOVault
          .syncRowToGoogleSheet(queueCategory, [
            job.id,
            scheduledIso,
            `${isCatnAi ? 'Loài mèo' : 'Tiểu Vinh'} • ${plat}`,
            vUrl,
            (affComment.urls || []).join(' | '),
            `(${options.lazyEditOptions?.mode === 'edited' ? 'ĐÃ CHỈNH' : 'GỐC'})`,
            '⏳ Chờ đến giờ mới tải',
            '',
          ])
          .catch(() => undefined);
      }
    });

    this.writeAll(list);
    void this.tick();
    return { jobs: created, count: urlsToQueue.length };
  }

  /** Repack all currently scheduled jobs starting RIGHT NOW (+0h, +1h, +2h...) and remove duplicates. */
  repackQueueNow(intervalHours = 1): { kept: number; removed: number } {
    const list = this.readAll();
    const intervalMs = Math.max(0.5, intervalHours) * 60 * 60 * 1000;
    const scheduled = list.filter((j) => j.status === 'scheduled');
    const others = list.filter((j) => j.status !== 'scheduled');

    const seen = new Set<string>();
    const kept: IScheduledVideoPost[] = [];
    let removed = 0;
    let cursor = Date.now();

    const groups = new Map<string, IScheduledVideoPost[]>();
    for (const j of scheduled) {
      const urlKey = `${j.botToken.split(':')[0]}|${(j.sourceUrl || j.title || j.id).trim()}`;
      const dupKey = `${urlKey}|${j.platform}`;
      if (seen.has(dupKey)) {
        removed++;
        continue;
      }
      seen.add(dupKey);
      const arr = groups.get(urlKey) || [];
      arr.push(j);
      groups.set(urlKey, arr);
    }

    for (const jobs of groups.values()) {
      const iso = new Date(cursor).toISOString();
      for (const j of jobs) {
        j.scheduledAt = iso;
        kept.push(j);
      }
      cursor += intervalMs;
    }

    this.writeAll([...others, ...kept]);
    void this.tick();
    return { kept: kept.length, removed };
  }

  private async publishToFacebookPage(job: IScheduledVideoPost): Promise<{ ok: boolean; postUrl?: string; error?: string }> {
    const creds = globalWorkflowStore.getCredentials() || {};
    const customPageId = String(job.targetFacebookPageId || '').trim();
    const targetPageId =
      customPageId ||
      String(creds.FACEBOOK_TIEU_VINH_PAGE_ID || process.env.FACEBOOK_TIEU_VINH_PAGE_ID || '1357489464122442').trim();
    const isCatnAiPage =
      job.targetTikTokKey === 'catnai' ||
      customPageId === '1282948524895927' ||
      /loài mèo/i.test(job.targetFacebookPageName || '');
    const pageAcc = isCatnAiPage
      ? globalAccountsStore.findByPlatformAndIdentifier('facebook', '1282948524895927') ||
        globalAccountsStore.findByPlatformAndIdentifier('facebook', 'loài mèo')
      : globalAccountsStore.findByPlatformAndIdentifier('facebook', targetPageId) ||
        globalAccountsStore.findByPlatformAndIdentifier('facebook', 'tiểu vinh');
    const pageId = String(pageAcc?.identifier || targetPageId).trim();
    const pageToken = isCatnAiPage
      ? String(creds.FACEBOOK_CATNAI_TOKEN || process.env.FACEBOOK_CATNAI_TOKEN || pageAcc?.token || '').trim()
      : String(creds.FACEBOOK_TIEU_VINH_TOKEN || process.env.FACEBOOK_TIEU_VINH_TOKEN || pageAcc?.token || '').trim();
    const pageLabel = isCatnAiPage ? 'Loài mèo gắn link (1282948524895927)' : 'Tiểu Vinh review (1357489464122442)';

    if (!pageToken || !fs.existsSync(job.videoPath)) {
      return {
        ok: false,
        error: !pageToken
          ? `Chưa có Facebook Page Access Token cho ${pageLabel}`
          : `Không tìm thấy file video: ${path.basename(job.videoPath)}`,
      };
    }

    try {
      const form = new FormData();
      form.append('access_token', pageToken);
      const labelTag = isCatnAiPage ? '' : job.partIndex === 0 ? ' (FULL)' : ` (Phần ${job.partIndex})`;
      form.append('title', `${replaceAudioBrandSignature(job.title)}${labelTag}`.slice(0, 250));
      form.append('description', job.caption);
      form.append('source', new Blob([fs.readFileSync(job.videoPath)], { type: 'video/mp4' }), path.basename(job.videoPath));

      const uploadRes = await axios.post(`https://graph-video.facebook.com/v20.0/${pageId}/videos`, form, {
        timeout: 300000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      });
      const videoId = String(uploadRes.data?.id || '');
      if (!videoId) return { ok: false, error: 'Facebook không trả về Video ID' };

      // 1. Auto-comment 1 MoMo VietQR image comment & attempt to pin it (works for BOTH Tiểu Vinh review & Loài mèo gắn link!)
      const qrPath = this.getBundledQrImagePath();
      const brandLabel = isCatnAiPage ? 'Loài mèo gắn link' : 'Tiểu Vinh review';
      if (qrPath) {
        try {
          const qrForm = new FormData();
          qrForm.append('access_token', pageToken);
          qrForm.append('message', `☕ Ủng hộ ${brandLabel} qua MoMo VietQR nhé! Cảm ơn mọi người rất nhiều ❤️`);
          const mime = qrPath.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
          qrForm.append('source', new Blob([fs.readFileSync(qrPath)], { type: mime }), path.basename(qrPath));
          const qrRes = await axios.post(`https://graph.facebook.com/v20.0/${videoId}/comments`, qrForm, {
            timeout: 30000,
            maxBodyLength: Infinity,
            maxContentLength: Infinity,
          });
          const qrCommentId = String(qrRes.data?.id || '').trim();
          if (qrCommentId) {
            // Try pinning the QR comment (Facebook Graph API may restrict programmatic pin on some Pages)
            await axios
              .post(
                `https://graph.facebook.com/v20.0/${qrCommentId}`,
                { is_pinned: true, access_token: pageToken },
                { timeout: 10000 }
              )
              .catch(() => undefined);
          }
        } catch {
          // ignore QR comment error so video publish stays successful
        }
      }

      // 2. Auto-comment 5 separate comments, EACH containing 5 affiliate links!
      const affBatches = this.buildAffCommentBatches(5, 5);
      if (affBatches.length > 0) {
        for (const msgText of affBatches) {
          await axios
            .post(
              `https://graph.facebook.com/v20.0/${videoId}/comments`,
              { message: msgText, access_token: pageToken },
              { timeout: 15000 }
            )
            .catch(() => undefined);
          await new Promise((r) => setTimeout(r, 800));
        }
      } else if (job.commentText) {
        await axios
          .post(
            `https://graph.facebook.com/v20.0/${videoId}/comments`,
            { message: job.commentText, access_token: pageToken },
            { timeout: 15000 }
          )
          .catch(() => undefined);
      }

      return { ok: true, postUrl: `https://www.facebook.com/${pageId}/videos/${videoId}` };
    } catch (err: any) {
      return { ok: false, error: err?.response?.data?.error?.message || err?.message || 'Facebook upload error' };
    }
  }

  private async publishToYouTubeDataApi(job: IScheduledVideoPost): Promise<{ ok: boolean; postUrl?: string; error?: string; notConfigured?: boolean }> {
    const creds = globalWorkflowStore.getCredentials() || {};
    const clientId = String(creds.YOUTUBE_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID || '').trim();
    const clientSecret = String(creds.YOUTUBE_CLIENT_SECRET || process.env.YOUTUBE_CLIENT_SECRET || '').trim();
    const refreshToken = String(creds.YOUTUBE_REFRESH_TOKEN || process.env.YOUTUBE_REFRESH_TOKEN || '').trim();
    if (!clientId || !clientSecret || !refreshToken) {
      return { ok: false, notConfigured: true, error: 'Chưa cấu hình YouTube Data API v3 (YOUTUBE_CLIENT_ID / SECRET / REFRESH_TOKEN)' };
    }
    if (!job.videoPath || !fs.existsSync(job.videoPath)) {
      return { ok: false, error: `Không tìm thấy file video: ${path.basename(job.videoPath || '')}` };
    }

    try {
      // 1. Exchange refresh_token -> fresh access_token
      const tokRes = await axios.post(
        'https://oauth2.googleapis.com/token',
        new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token',
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 }
      );
      const accessToken = String(tokRes.data?.access_token || '').trim();
      if (!accessToken) return { ok: false, error: 'Không lấy được YouTube OAuth access_token' };

      const isShorts = job.platform === 'youtube_shorts';
      const labelTag = job.partIndex === 0 ? '(FULL)' : `— Phần ${job.partIndex}`;
      const rawTitle = `${replaceAudioBrandSignature(job.title)} ${labelTag}${isShorts ? ' #Shorts' : ''}`;
      const videoTitle = rawTitle.slice(0, 98);
      const description = job.commentText ? `${job.caption}\n\n${job.commentText}` : job.caption;
      const videoBuf = fs.readFileSync(job.videoPath);

      // 2. Initiate Resumable Upload
      const initRes = await axios.post(
        'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        {
          snippet: {
            title: videoTitle,
            description: description.slice(0, 4800),
            tags: ['vinhvinhaudio', 'podcast', 'xuhuong', 'ai', ...(isShorts ? ['shorts'] : [])],
            categoryId: '24',
          },
          status: {
            privacyStatus: 'public',
            selfDeclaredMadeForKids: false,
          },
        },
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Length': String(videoBuf.length),
            'X-Upload-Content-Type': 'video/mp4',
          },
          timeout: 20000,
        }
      );
      const uploadUrl = String(initRes.headers?.location || '').trim();
      if (!uploadUrl) return { ok: false, error: 'YouTube API không trả về Resumable Upload URL' };

      // 3. Upload MP4 binary
      const upRes = await axios.put(uploadUrl, videoBuf, {
        headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(videoBuf.length) },
        timeout: 300000,
        maxBodyLength: Infinity,
        maxContentLength: Infinity,
      });
      const videoId = String(upRes.data?.id || '').trim();
      if (!videoId) return { ok: false, error: 'YouTube API không trả về Video ID sau khi upload' };

      // 4. Auto-comment 5 Affiliate links under the YouTube video
      if (job.commentText) {
        await axios
          .post(
            'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet',
            {
              snippet: {
                videoId,
                topLevelComment: { snippet: { textOriginal: job.commentText } },
              },
            },
            { headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' }, timeout: 15000 }
          )
          .catch(() => undefined);
      }

      return {
        ok: true,
        postUrl: isShorts ? `https://www.youtube.com/shorts/${videoId}` : `https://youtu.be/${videoId}`,
      };
    } catch (err: any) {
      return { ok: false, error: err?.response?.data?.error?.message || err?.message || 'YouTube Data API v3 upload error' };
    }
  }

  private async refreshTikTokAccessTokenIfPossible(targetTikTokKey: 'tieuvinh' | 'catnai' = 'tieuvinh'): Promise<string> {
    const creds = globalWorkflowStore.getCredentials() || {};
    const clientKey = String(creds.TIKTOK_CLIENT_KEY || process.env.TIKTOK_CLIENT_KEY || '').trim();
    const clientSecret = String(creds.TIKTOK_CLIENT_SECRET || process.env.TIKTOK_CLIENT_SECRET || '').trim();
    const isCatnAi = targetTikTokKey === 'catnai';
    const refreshEnv = isCatnAi ? 'TIKTOK_CATNAI_REFRESH_TOKEN' : 'TIKTOK_REFRESH_TOKEN';
    const accessEnv = isCatnAi ? 'TIKTOK_CATNAI_ACCESS_TOKEN' : 'TIKTOK_ACCESS_TOKEN';
    const refreshToken = String(creds[refreshEnv] || process.env[refreshEnv] || '').trim();
    if (!clientKey || !clientSecret || !refreshToken) return '';
    try {
      const res = await axios.post(
        'https://open.tiktokapis.com/v2/oauth/token/',
        new URLSearchParams({
          client_key: clientKey,
          client_secret: clientSecret,
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 }
      );
      const newAccess = String(res.data?.access_token || '').trim();
      const newRefresh = String(res.data?.refresh_token || refreshToken).trim();
      if (newAccess) {
        globalWorkflowStore.setCredentials({
          [accessEnv]: newAccess,
          [refreshEnv]: newRefresh,
        });
        process.env[accessEnv] = newAccess;
        process.env[refreshEnv] = newRefresh;
        void globalCloudBackup.push();
        return newAccess;
      }
    } catch {
      // ignore refresh error, caller will report token error
    }
    return '';
  }

  private async publishToTikTokContentApi(job: IScheduledVideoPost): Promise<{ ok: boolean; postUrl?: string; error?: string; notConfigured?: boolean }> {
    const creds = globalWorkflowStore.getCredentials() || {};
    const tkKey: 'tieuvinh' | 'catnai' =
      job.targetTikTokKey === 'catnai' || /loài mèo/i.test(job.targetFacebookPageName || '') ? 'catnai' : 'tieuvinh';
    const accessEnv = tkKey === 'catnai' ? 'TIKTOK_CATNAI_ACCESS_TOKEN' : 'TIKTOK_ACCESS_TOKEN';
    let accessToken = String(creds[accessEnv] || process.env[accessEnv] || '').trim();
    if (!accessToken) {
      accessToken = await this.refreshTikTokAccessTokenIfPossible(tkKey);
    }
    if (!accessToken) {
      const authHint = tkKey === 'catnai' ? '/auth/tiktok?bot=catnai' : '/auth/tiktok';
      return {
        ok: false,
        notConfigured: true,
        error: `Chưa kết nối tài khoản TikTok cho ${tkKey === 'catnai' ? 'Loài mèo gắn link (@CatnAI_bot)' : 'Tiểu Vinh review (@chinavietsub_bot)'} (bấm https://vinceauto-backend.onrender.com${authHint})`,
      };
    }
    if (!job.videoPath || !fs.existsSync(job.videoPath)) {
      return { ok: false, error: `Không tìm thấy file video: ${path.basename(job.videoPath || '')}` };
    }

    const doUpload = async (token: string) => {
      const videoBuf = fs.readFileSync(job.videoPath);
      const size = videoBuf.length;
      // TikTok Content Posting API v2: single chunk allowed up to 64MB; otherwise split into 10MB chunks
      const maxSingleChunk = 64 * 1024 * 1024;
      const chunkSize = size <= maxSingleChunk ? size : 10 * 1024 * 1024;
      const totalChunkCount = Math.ceil(size / chunkSize);
      const safeTitle = String(job.caption || job.title || '').replace(/\s+/g, ' ').trim().slice(0, 2100);
      const headers = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
      };
      const sourceInfo = {
        source: 'FILE_UPLOAD',
        video_size: size,
        chunk_size: chunkSize,
        total_chunk_count: totalChunkCount,
      };

      // Step 1: Prefer DIRECT POST (no manual Inbox/Draft approval needed!)
      // Try PUBLIC_TO_EVERYONE first; if unaudited Sandbox restricts it, auto-retry SELF_ONLY; fallback to Inbox/Draft.
      let uploadUrl = '';
      let publishId = '';
      let modeLabel = 'Direct Post (Công khai — không cần duyệt)';
      const attempts: Array<{ url: string; body: any; label: string }> = [
        {
          url: 'https://open.tiktokapis.com/v2/post/publish/video/init/',
          body: {
            post_info: {
              title: safeTitle,
              privacy_level: 'PUBLIC_TO_EVERYONE',
              disable_duet: false,
              disable_comment: false,
              disable_stitch: false,
            },
            source_info: sourceInfo,
          },
          label: 'Direct Post (Công khai — không cần duyệt)',
        },
        {
          url: 'https://open.tiktokapis.com/v2/post/publish/video/init/',
          body: {
            post_info: {
              title: safeTitle,
              privacy_level: 'SELF_ONLY',
              disable_duet: false,
              disable_comment: false,
              disable_stitch: false,
            },
            source_info: sourceInfo,
          },
          label: 'Direct Post (Riêng tư — chế độ Sandbox không cần duyệt)',
        },
        {
          url: 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/',
          body: { source_info: sourceInfo },
          label: 'Hộp thư Bản nháp TikTok (Dự phòng)',
        },
      ];

      let lastInitErr = '';
      for (const att of attempts) {
        try {
          const initRes = await axios.post(att.url, att.body, { headers, timeout: 20000 });
          const u = String(initRes.data?.data?.upload_url || '').trim();
          const pid = String(initRes.data?.data?.publish_id || '').trim();
          if (u) {
            uploadUrl = u;
            publishId = pid;
            modeLabel = att.label;
            break;
          }
          lastInitErr = String(initRes.data?.error?.message || 'TikTok API không trả về upload_url');
        } catch (initErr: any) {
          if (initErr?.response?.status === 401) throw initErr;
          lastInitErr = String(
            initErr?.response?.data?.error?.message || initErr?.response?.data?.message || initErr?.message || 'init error'
          );
          console.warn(`[TikTokAPI] init failed (${att.label}): ${lastInitErr}`);
        }
      }

      if (!uploadUrl) {
        if (/spam_risk_too_many_pending_share/i.test(lastInitErr)) {
          const accLabel = tkKey === 'catnai' ? 'Loài mèo (@CatnAI_bot)' : 'Tiểu Vinh review (@chinavietsub_bot)';
          return {
            ok: false,
            error:
              `TikTok ${accLabel} đang đầy Hộp thư bản nháp Sandbox (giới hạn spam_risk_too_many_pending_share của TikTok API — không có API tự xóa). ` +
              `Mở app TikTok → Hộp thư → xóa/đăng bớt bản nháp cũ, hoặc chờ 24h / chờ TikTok duyệt Production (7721422606443808776 đang In review).`,
          };
        }
        return { ok: false, error: lastInitErr || 'TikTok API không trả về upload_url' };
      }

      // Step 2: PUT MP4 chunks directly to TikTok
      for (let i = 0; i < totalChunkCount; i++) {
        const start = i * chunkSize;
        const end = Math.min(size, start + chunkSize);
        const chunk = videoBuf.subarray(start, end);
        await axios.put(uploadUrl, chunk, {
          headers: {
            'Content-Type': 'video/mp4',
            'Content-Length': String(chunk.length),
            'Content-Range': `bytes ${start}-${end - 1}/${size}`,
          },
          timeout: 300000,
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
        });
      }

      return {
        ok: true,
        postUrl: `Đã đăng TikTok • ${modeLabel} • ID: ${publishId}`,
      };
    };

    try {
      return await doUpload(accessToken);
    } catch (err: any) {
      const status = err?.response?.status;
      if (status === 401) {
        const refreshed = await this.refreshTikTokAccessTokenIfPossible(tkKey);
        if (refreshed) {
          try {
            return await doUpload(refreshed);
          } catch (retryErr: any) {
            return {
              ok: false,
              error: retryErr?.response?.data?.error?.message || retryErr?.message || 'TikTok Content Posting API error',
            };
          }
        }
      }
      return {
        ok: false,
        error: err?.response?.data?.error?.message || err?.response?.data?.message || err?.message || 'TikTok Content Posting API error',
      };
    }
  }

  async tick() {
    // Safety valve: never let a hung download/ffmpeg job freeze the queue forever (>3 min)
    if (this.running && Date.now() - this.runningSince < 3 * 60 * 1000) return;
    if (this.running) {
      console.warn('[SocialPublishScheduler] Previous tick hung >3m — force-releasing lock!');
    }
    this.running = true;
    this.runningSince = Date.now();
    try {
      const list = this.readAll();
      const now = Date.now();
      const dueJobs = list
        .filter((j) => j.status === 'scheduled' && new Date(j.scheduledAt).getTime() <= now)
        .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime());

      for (const job of dueJobs) {
        if (job.status !== 'scheduled') continue;

        const isFbPlatform = job.platform === 'facebook' || job.platform === 'facebook_full' || job.platform === 'facebook_reels';
        const isYtPlatform = job.platform === 'youtube' || job.platform === 'youtube_full' || job.platform === 'youtube_shorts';
        const partLabel = job.partIndex === 0 ? '(FULL)' : `— Phần ${job.partIndex}`;
        console.log(`[SocialPublishScheduler] Executing due job ${job.id} platform=${job.platform} title="${job.title}" scheduledAt=${job.scheduledAt}`);

        // LAZY DOWNLOAD: if videoPath is empty OR local file missing, download RIGHT NOW when it's due!
        const isCatnAiJob =
          job.targetTikTokKey === 'catnai' || /loài mèo/i.test(job.targetFacebookPageName || '');
        const brandName = isCatnAiJob ? 'Loài mèo gắn link' : 'Tiểu Vinh review';
        let downloadedTempPath = '';
        const withTimeout = <T>(p: Promise<T>, ms: number, label: string): Promise<T> =>
          Promise.race([
            p,
            new Promise<T>((_, rej) => setTimeout(() => rej(new Error(`Timeout sau ${Math.round(ms / 1000)}s (${label})`)), ms)),
          ]);

        if ((!job.videoPath || !fs.existsSync(job.videoPath)) && job.sourceUrl) {
          try {
            console.log(`[SocialPublishScheduler] Lazy-downloading ${job.id} from sourceUrl...`);
            const dl = await withTimeout(downloadVideoNoWatermark(job.sourceUrl), 65_000, 'download');
            if (dl?.filePath && fs.existsSync(dl.filePath)) {
              let finalPath = dl.filePath;
              const cleanTitle = await withTimeout(translateAndCleanCaption(dl.title, brandName), 12_000, 'caption').catch(() => dl.title);
              job.title = cleanTitle;
              job.caption = this.buildCaption(cleanTitle, job.partIndex, job.totalParts, job.platform, brandName);

              // Run editing pipeline ONLY if user chose 'edited' mode (hard 90s cap; fallback to original video if Render Free RAM/CPU times out)
              if (job.lazyEditOptions?.mode === 'edited') {
                try {
                  const edited = await withTimeout(
                    processFullVideoInChapters({
                      sourceVideoPath: dl.filePath,
                      orientation: 'vertical',
                      targetPlatform: 'tiktok',
                      chapterSeconds: 0,
                      maxSourceSeconds: 0,
                      ttsEngine: 'auto',
                      ttsVoice: job.lazyEditOptions.ttsVoice || 'random',
                      enableDubbing: job.lazyEditOptions.enableDubbing === true,
                      dubLanguage: job.lazyEditOptions.dubLanguage || 'vi',
                      addVietsub: job.lazyEditOptions.addVietsub !== false,
                      blurBackground: true,
                      usePodcastBackground: job.lazyEditOptions.workMode === 'podcast',
                    }),
                    90_000,
                    'edit'
                  );
                  if (edited.parts.length > 0 && edited.parts[0].filePath) {
                    finalPath = edited.parts[0].filePath;
                    // Delete raw downloaded video immediately once edited output exists!
                    if (finalPath !== dl.filePath && fs.existsSync(dl.filePath)) {
                      try { fs.unlinkSync(dl.filePath); } catch { /* ignore */ }
                    }
                  }
                } catch (editErr: any) {
                  console.warn(`[SocialPublishScheduler] Edit failed/timed out for ${job.id} (${editErr?.message}) — falling back to original video!`);
                }
              }

              job.videoPath = finalPath;
              downloadedTempPath = finalPath;
              this.writeAll(list);
              // Share downloaded file with sibling platform jobs for the same sourceUrl due right now
              for (const sib of list) {
                if (sib.id !== job.id && sib.status === 'scheduled' && sib.sourceUrl === job.sourceUrl && !sib.videoPath) {
                  sib.videoPath = finalPath;
                  sib.title = cleanTitle;
                  sib.caption = this.buildCaption(cleanTitle, sib.partIndex, sib.totalParts, sib.platform, brandName);
                }
              }
              this.writeAll(list);
            }
          } catch (dlErr: any) {
            console.warn(`[SocialPublishScheduler] Lazy-download failed for ${job.id}: ${dlErr?.message}`);
            job.error = String(dlErr?.message || 'Lỗi tải video từ link nguồn');
          }
        }

        let pubRes: { ok: boolean; postUrl?: string; error?: string; notConfigured?: boolean };
        if (!job.videoPath || !fs.existsSync(job.videoPath)) {
          pubRes = { ok: false, error: job.error || `Không tải được video từ link nguồn (${job.sourceUrl || 'thiếu URL'})` };
        } else if (isFbPlatform) {
          pubRes = await this.publishToFacebookPage(job);
        } else if (isYtPlatform) {
          pubRes = await this.publishToYouTubeDataApi(job);
        } else {
          pubRes = await this.publishToTikTokContentApi(job);
        }

        if (pubRes.ok) {
          job.status = 'published';
          job.postUrl = pubRes.postUrl;
          const affStr = (job.affLinks || []).join(' | ');
          const isCatnAiJob = job.targetTikTokKey === 'catnai' || /loài mèo/i.test(job.targetFacebookPageName || '');
          const queueCategory = isCatnAiJob ? 'queueCatnAi' : 'queueChinaVideo';
          // Log published post link + original link into the separate published-links sheet (03_Video_TikTok_Reels_KOC)
          const sheetSync = await globalMMOVault.syncRowToGoogleSheet('videoKoc', [
            job.id,
            new Date().toISOString(),
            `${isCatnAiJob ? 'Loài mèo' : 'Tiểu Vinh'} • ${job.platform}`,
            pubRes.postUrl || job.sourceUrl || path.basename(job.videoPath),
            affStr,
            `${job.title} ${partLabel}${job.sourceUrl ? ` | Gốc: ${job.sourceUrl}` : ''}`,
            'Đã đăng & Đã xóa hàng chờ',
          ]);
          job.loggedToSheet = sheetSync.synced;
          // Remove pending queue row from the bot's dedicated queue tab to save space!
          void globalMMOVault.removeRowFromGoogleSheet(queueCategory, job.id).catch(() => undefined);
          const stillPendingSameDrive = job.driveFileId
            ? list.some((other) => other.id !== job.id && other.driveFileId === job.driveFileId && other.status === 'scheduled')
            : false;
          if (job.driveFileId && !stillPendingSameDrive) {
            job.deletedFromDrive = await deleteFileFromGoogleDrive(job.driveFileId);
          }
          // Clean local temporary/scheduled copy only when no other scheduled job still needs it
          const stillPendingSameLocal = list.some(
            (other) => other.id !== job.id && other.videoPath === job.videoPath && other.status === 'scheduled'
          );
          if (!stillPendingSameLocal && job.videoPath && fs.existsSync(job.videoPath)) {
            if (job.videoPath.includes(`${path.sep}scheduled${path.sep}`) || job.videoPath === downloadedTempPath) {
              try { fs.unlinkSync(job.videoPath); } catch { /* ignore */ }
            }
          }
          this.writeAll(list);
          const remainingForBot = list.filter(
            (other) => other.status === 'scheduled' && other.botToken === job.botToken
          );
          const remainingUniqueVideos = new Set(
            remainingForBot.map((other) => other.sourceUrl || other.title || other.id)
          ).size;
          await axios
            .post(`https://api.telegram.org/bot${job.botToken}/sendMessage`, {
              chat_id: job.chatId,
              text:
                `✅ ĐÃ ĐĂNG **${job.platform.toUpperCase()}**: **${job.title || '(Không tiêu đề)'} ${partLabel}**!\n` +
                `🔗 Link video: ${pubRes.postUrl || '(Đã đăng thành công)'}\n` +
                (isFbPlatform ? `🛒 Đã tự bình luận 1 ảnh MoMo QR + 5×5 link Affiliate!\n` : '') +
                `📦 Còn lại: **${remainingUniqueVideos} video chưa đăng** (${remainingForBot.length} lượt chờ đến giờ)\n` +
                `📊 Cập nhật Google Sheet: ${job.loggedToSheet ? '✅ Đã ghi & xóa khỏi hàng đợi' : '⚠️ Chưa đồng bộ'}\n` +
                `🗑️ Dọn Google Drive: ${job.deletedFromDrive ? '✅ Đã xóa bản nháp khỏi Drive' : '⏳ Chờ xong các kênh khác'}`,
            })
            .catch(() => undefined);
          continue;
        }

        // Upload failed -> mark notified with EXACT error so user knows why
        job.status = 'notified';
        job.error = pubRes.error;
        this.writeAll(list);
        const remainingFail = list.filter(
          (other) => other.status === 'scheduled' && other.botToken === job.botToken
        );
        const remainingFailUnique = new Set(
          remainingFail.map((other) => other.sourceUrl || other.title || other.id)
        ).size;

        const errNote = job.error ? `\n⚠️ Lý do chưa đăng tự động được: ${job.error}\n` : '';
        const msg =
          `⏰ ĐẾN GIỜ ĐĂNG **${job.platform.toUpperCase()}** — **${job.title || '(Không tiêu đề)'} ${partLabel}**!\n${errNote}` +
          `📦 Còn lại: **${remainingFailUnique} video chưa đăng** (${remainingFail.length} lượt chờ đến giờ)\n\n` +
          `📝 Caption:\n${job.caption}` +
          (job.commentText ? `\n\n💬 Bình luận 5 link bán hàng:\n${job.commentText}` : '');
        await axios
          .post(`https://api.telegram.org/bot${job.botToken}/sendMessage`, {
            chat_id: job.chatId,
            text: msg.slice(0, 3950),
            ...(pubRes.notConfigured
              ? {
                  reply_markup: {
                    inline_keyboard: [[{ text: '⚙️ Cài API YouTube / TikTok ngay', callback_data: 'ag:cfg_cloud_menu' }]],
                  },
                }
              : {}),
          })
          .catch(() => undefined);
      }
    } finally {
      this.running = false;
      this.runningSince = 0;
    }
  }

  /**
   * Auto-reply to new Facebook Fanpage comments using keyword -> template rules (runs every 5 min when enabled)
   */
  async pollAndAutoReplyFacebookComments(): Promise<{ checked: number; replied: number }> {
    const cfg = globalAutoCommentStore.read();
    if (!cfg.autoReplyEnabled) return { checked: 0, replied: 0 };
    const creds = globalWorkflowStore.getCredentials() || {};
    const targetPageId = String(creds.FACEBOOK_TIEU_VINH_PAGE_ID || process.env.FACEBOOK_TIEU_VINH_PAGE_ID || '1357489464122442').trim();
    const tieuVinhAcc =
      globalAccountsStore.findByPlatformAndIdentifier('facebook', targetPageId) ||
      globalAccountsStore.findByPlatformAndIdentifier('facebook', 'tiểu vinh');
    const pageId = String(tieuVinhAcc?.identifier || targetPageId).trim();
    const pageToken = String(creds.FACEBOOK_TIEU_VINH_TOKEN || process.env.FACEBOOK_TIEU_VINH_TOKEN || tieuVinhAcc?.token || '').trim();
    if (!pageToken) return { checked: 0, replied: 0 };

    let checked = 0;
    let replied = 0;
    try {
      const postsRes = await axios.get(
        `https://graph.facebook.com/v20.0/${pageId}/feed?fields=id,comments.limit(15){id,message,from}&limit=8&access_token=${encodeURIComponent(pageToken)}`,
        { timeout: 15000 }
      );
      const posts: any[] = postsRes.data?.data || [];
      const vaultLinks = globalMMOVault.read().links.map((l) => l.affiliateUrl || l.originalUrl).filter(Boolean);
      for (const post of posts) {
        const comments: any[] = post?.comments?.data || [];
        for (const cmt of comments) {
          checked++;
          const cid = String(cmt?.id || '');
          const fromId = String(cmt?.from?.id || '');
          const msg = String(cmt?.message || '').trim();
          if (!cid || !msg || fromId === pageId) continue;
          if (globalAutoCommentStore.read().repliedCommentIds.includes(cid)) continue;
          const randomLink = vaultLinks.length > 0 ? vaultLinks[Math.floor(Math.random() * vaultLinks.length)] : '';
          const replyText = globalAutoCommentStore.matchReplyRule(msg, randomLink);
          if (!replyText) continue;
          await axios
            .post(`https://graph.facebook.com/v20.0/${cid}/comments`, { message: replyText, access_token: pageToken }, { timeout: 15000 })
            .then(() => {
              globalAutoCommentStore.markReplied(cid);
              replied++;
            })
            .catch(() => undefined);
        }
      }
    } catch {
      // ignore transient graph errors
    }
    return { checked, replied };
  }

  start() {
    if (this.timer) return;
    // Immediately run tick() on boot so overdue scheduled jobs never sit idle!
    void this.tick();
    this.timer = setInterval(() => void this.tick(), 60_000);
    setInterval(() => void this.pollAndAutoReplyFacebookComments(), 5 * 60_000);
    console.log('[SocialPublishScheduler] Started 2-hour auto-publish + 5-min Auto-Reply Comment scheduler');
  }
}

export const globalSocialPublisher = new SocialPublishScheduler();
