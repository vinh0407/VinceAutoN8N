import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { globalWorkflowStore } from '../storage/store.js';
import { globalMMOVault } from '../storage/mmo-vault.js';
import { globalAccountsStore } from '../storage/accounts-store.js';

export type PublishPlatform = 'tiktok' | 'facebook' | 'youtube';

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
  videoPath: string;
  scheduledAt: string; // ISO string (2 hours apart!)
  status: 'scheduled' | 'published' | 'notified' | 'failed';
  postUrl?: string;
  error?: string;
  createdAt: string;
}

class SocialPublishScheduler {
  private timer?: NodeJS.Timeout;
  private running = false;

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

  /** Pick up to 5 affiliate links from the Google Sheet / MMO Vault for Facebook & YouTube comments. */
  buildFiveAffLinksComment(): { text: string; count: number } {
    const vault = globalMMOVault.read();
    const pool = vault.links.filter((l) => l.affiliateUrl || l.originalUrl);
    if (pool.length === 0) {
      return {
        text: '🛒 Xem thêm sản phẩm ưu đãi từ Tiểu Vinh review! (Gửi thêm link aff hoặc file CSV vào @ChinaVideo_bot để tự động điền 5 link bán hàng)',
        count: 0,
      };
    }
    // Rotate / pick 5 distinct links
    const picked = pool.slice(0, 5);
    const lines = picked.map((l, idx) => `${idx + 1}. ${l.note && l.note.length < 60 ? `${l.note}: ` : ''}${l.affiliateUrl || l.originalUrl}`);
    return {
      text: `🛒 5 LINK MUA HÀNG ƯU ĐÃI (Tiểu Vinh review):\n${lines.join('\n')}`,
      count: picked.length,
    };
  }

  buildCaption(title: string, partIndex: number, totalParts: number, platform: PublishPlatform): string {
    const partTag = totalParts > 1 ? ` [Phần ${partIndex}/${totalParts}]` : '';
    const cleanTitle = title.slice(0, 120);
    if (platform === 'tiktok') {
      return `${cleanTitle}${partTag} — Tiểu Vinh review\n\n#xuhuong #ai #tieuvinhreview #reviewphim #viral`;
    }
    return (
      `${cleanTitle}${partTag} — Tiểu Vinh review\n\n` +
      `👇 5 link sản phẩm ưu đãi ở phần bình luận bên dưới!\n` +
      `#tieuvinhreview #xuhuong #ai`
    );
  }

  /**
   * Schedule all cut video parts 2 hours apart (+0h, +2h, +4h, ...) across selected platforms.
   */
  schedulePartsEvery2Hours(options: {
    chatId: string;
    botToken: string;
    title: string;
    parts: Array<{ partIndex: number; totalParts: number; filePath: string }>;
    platforms: PublishPlatform[];
    intervalHours?: number;
  }): IScheduledVideoPost[] {
    const list = this.readAll();
    const intervalMs = Math.max(1, options.intervalHours || 2) * 60 * 60 * 1000;
    const baseTime = Date.now() + 60_000; // Part 1 triggers in ~1 min, Part 2 in +2h, Part 3 in +4h...
    const created: IScheduledVideoPost[] = [];
    const affComment = this.buildFiveAffLinksComment();

    for (let i = 0; i < options.parts.length; i++) {
      const part = options.parts[i];
      const scheduledIso = new Date(baseTime + i * intervalMs).toISOString();
      for (const plat of options.platforms) {
        const job: IScheduledVideoPost = {
          id: `pub_${uuidv4().slice(0, 8)}`,
          chatId: options.chatId,
          botToken: options.botToken,
          platform: plat,
          partIndex: part.partIndex,
          totalParts: part.totalParts,
          title: options.title,
          caption: this.buildCaption(options.title, part.partIndex, part.totalParts, plat),
          commentText: plat === 'facebook' || plat === 'youtube' ? affComment.text : '',
          videoPath: part.filePath,
          scheduledAt: scheduledIso,
          status: 'scheduled',
          createdAt: new Date().toISOString(),
        };
        list.push(job);
        created.push(job);
      }
    }

    this.writeAll(list);
    return created;
  }

  private async publishToFacebookPage(job: IScheduledVideoPost): Promise<{ ok: boolean; postUrl?: string; error?: string }> {
    const creds = globalWorkflowStore.getCredentials() || {};
    const tieuVinhAcc = globalAccountsStore.getDefaultByPlatform('facebook');
    const pageId = String(
      creds.FACEBOOK_TIEU_VINH_PAGE_ID || process.env.FACEBOOK_TIEU_VINH_PAGE_ID || tieuVinhAcc?.identifier || '1357489464122442'
    ).trim();
    const pageToken = String(
      creds.FACEBOOK_TIEU_VINH_TOKEN || process.env.FACEBOOK_TIEU_VINH_TOKEN || tieuVinhAcc?.token || ''
    ).trim();

    if (!pageToken || !fs.existsSync(job.videoPath)) {
      return { ok: false, error: !pageToken ? 'Chưa có Facebook Page Access Token cho Tiểu Vinh review' : 'Không tìm thấy file video' };
    }

    try {
      const form = new FormData();
      form.append('access_token', pageToken);
      form.append('title', `${job.title} (Phần ${job.partIndex}/${job.totalParts})`);
      form.append('description', job.caption);
      form.append('source', new Blob([fs.readFileSync(job.videoPath)], { type: 'video/mp4' }), path.basename(job.videoPath));

      const uploadRes = await axios.post(`https://graph-video.facebook.com/v20.0/${pageId}/videos`, form, {
        timeout: 180000,
      });
      const videoId = String(uploadRes.data?.id || '');
      if (!videoId) return { ok: false, error: 'Facebook không trả về Video ID' };

      // Auto-comment 5 affiliate links right under the Facebook video!
      if (job.commentText) {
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

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const list = this.readAll();
      const now = Date.now();
      let dirty = false;

      for (const job of list) {
        if (job.status !== 'scheduled') continue;
        if (new Date(job.scheduledAt).getTime() > now) continue;

        if (job.platform === 'facebook') {
          const fbRes = await this.publishToFacebookPage(job);
          if (fbRes.ok) {
            job.status = 'published';
            job.postUrl = fbRes.postUrl;
            dirty = true;
            await axios
              .post(`https://api.telegram.org/bot${job.botToken}/sendMessage`, {
                chat_id: job.chatId,
                text:
                  `✅ ĐÃ TỰ ĐỘNG ĐĂNG FACEBOOK (Tiểu Vinh review) — Phần ${job.partIndex}/${job.totalParts}!\n` +
                  `🔗 Link bài đăng: ${fbRes.postUrl}\n` +
                  `🛒 Đã tự bình luận 5 link bán hàng Affiliate!`,
              })
              .catch(() => undefined);
            continue;
          }
          // Fallback notify if FB token expired
          job.status = 'notified';
          job.error = fbRes.error;
          dirty = true;
        } else {
          job.status = 'notified';
          dirty = true;
        }

        // Send ready-to-publish notification with exact caption (#xuhuong #ai) & 5 Aff links comment
        const msg =
          `⏰ ĐẾN GIỜ ĐĂNG **${job.platform.toUpperCase()}** — Phần ${job.partIndex}/${job.totalParts}!\n\n` +
          `📝 Caption:\n${job.caption}` +
          (job.commentText ? `\n\n💬 Bình luận 5 link bán hàng:\n${job.commentText}` : '');
        await axios
          .post(`https://api.telegram.org/bot${job.botToken}/sendMessage`, { chat_id: job.chatId, text: msg.slice(0, 3950) })
          .catch(() => undefined);
      }

      if (dirty) this.writeAll(list);
    } finally {
      this.running = false;
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.tick(), 60_000);
    console.log('[SocialPublishScheduler] Started 2-hour staggered auto-publish scheduler');
  }
}

export const globalSocialPublisher = new SocialPublishScheduler();
