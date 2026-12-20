import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { globalWorkflowStore } from './store.js';

export interface IAutoReplyRule {
  id: string;
  keyword: string; // '*' matches any comment, or comma-separated keywords like 'xin link,giá,mua'
  replyTemplate: string; // supports {{RANDOM_AFF_LINK}} placeholder
  enabled: boolean;
  createdAt: string;
}

export interface IAutoCommentConfig {
  randomAffLinkEnabled: boolean;
  affLinkCount: number; // default 5
  customComments: string[]; // extra custom comments posted under videos
  autoReplyEnabled: boolean;
  replyRules: IAutoReplyRule[];
  repliedCommentIds: string[]; // dedup so we never reply twice to the same FB comment
  updatedAt: string;
}

const DEFAULT_CONFIG: IAutoCommentConfig = {
  randomAffLinkEnabled: true,
  affLinkCount: 5,
  customComments: [],
  autoReplyEnabled: false,
  replyRules: [
    {
      id: 'rule_default_link',
      keyword: 'link,mua,ở đâu,xin,giá,bao nhiêu',
      replyTemplate: 'Dạ cảm ơn bạn đã quan tâm! Mình gửi bạn link sản phẩm ưu đãi chính hãng tại đây nhé: {{RANDOM_AFF_LINK}}',
      enabled: true,
      createdAt: new Date().toISOString(),
    },
  ],
  repliedCommentIds: [],
  updatedAt: new Date().toISOString(),
};

class AutoCommentStore {
  private filePath(): string {
    return path.join(globalWorkflowStore.getDataDir(), 'auto-comment-config.json');
  }

  read(): IAutoCommentConfig {
    try {
      const p = this.filePath();
      if (!fs.existsSync(p)) return { ...DEFAULT_CONFIG, replyRules: [...DEFAULT_CONFIG.replyRules], customComments: [], repliedCommentIds: [] };
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      return {
        ...DEFAULT_CONFIG,
        ...parsed,
        customComments: Array.isArray(parsed.customComments) ? parsed.customComments : [],
        replyRules: Array.isArray(parsed.replyRules) ? parsed.replyRules : [...DEFAULT_CONFIG.replyRules],
        repliedCommentIds: Array.isArray(parsed.repliedCommentIds) ? parsed.repliedCommentIds : [],
      };
    } catch {
      return { ...DEFAULT_CONFIG, replyRules: [...DEFAULT_CONFIG.replyRules], customComments: [], repliedCommentIds: [] };
    }
  }

  write(cfg: IAutoCommentConfig): IAutoCommentConfig {
    const p = this.filePath();
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cfg.repliedCommentIds = (cfg.repliedCommentIds || []).slice(-500);
    cfg.updatedAt = new Date().toISOString();
    fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
    return cfg;
  }

  addCustomComment(text: string): IAutoCommentConfig {
    const cfg = this.read();
    const clean = text.trim();
    if (clean) cfg.customComments.push(clean);
    return this.write(cfg);
  }

  clearCustomComments(): IAutoCommentConfig {
    const cfg = this.read();
    cfg.customComments = [];
    return this.write(cfg);
  }

  toggleRandomAffLinks(): IAutoCommentConfig {
    const cfg = this.read();
    cfg.randomAffLinkEnabled = !cfg.randomAffLinkEnabled;
    return this.write(cfg);
  }

  toggleAutoReply(): IAutoCommentConfig {
    const cfg = this.read();
    cfg.autoReplyEnabled = !cfg.autoReplyEnabled;
    return this.write(cfg);
  }

  addReplyRule(keyword: string, replyTemplate: string): IAutoCommentConfig {
    const cfg = this.read();
    cfg.replyRules.push({
      id: `rule_${uuidv4().slice(0, 6)}`,
      keyword: keyword.trim() || '*',
      replyTemplate: replyTemplate.trim(),
      enabled: true,
      createdAt: new Date().toISOString(),
    });
    return this.write(cfg);
  }

  matchReplyRule(commentText: string, randomAffUrl: string): string | null {
    const cfg = this.read();
    if (!cfg.autoReplyEnabled) return null;
    const lower = (commentText || '').toLowerCase();
    for (const r of cfg.replyRules) {
      if (!r.enabled || !r.replyTemplate) continue;
      const kws = r.keyword
        .split(',')
        .map((k) => k.trim().toLowerCase())
        .filter(Boolean);
      const matched = kws.includes('*') || kws.some((kw) => lower.includes(kw));
      if (matched) {
        return r.replyTemplate.replace(/\{\{\s*RANDOM_AFF_LINK\s*\}\}/gi, randomAffUrl || '');
      }
    }
    return null;
  }

  markReplied(commentId: string) {
    const cfg = this.read();
    if (!cfg.repliedCommentIds.includes(commentId)) {
      cfg.repliedCommentIds.push(commentId);
      this.write(cfg);
    }
  }
}

export const globalAutoCommentStore = new AutoCommentStore();
