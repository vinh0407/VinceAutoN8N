import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { v4 as uuidv4 } from 'uuid';
import { globalWorkflowStore } from '../storage/store.js';
import { globalCloudBackup } from '../storage/cloud-backup.js';
import { globalMMOVault } from '../storage/mmo-vault.js';
import { globalAutoCommentStore } from '../storage/auto-comment-store.js';
import { globalSocialPublisher, PublishPlatform } from './social-publisher.js';
import { globalAIRouter } from '../ai/router.js';
import { extractDocumentOrOCR } from '../utils/doc-ocr-parser.js';
import {
  downloadVideoNoWatermark,
  extractAudioFromVideo,
  transcribeAudioToText,
  rewriteScriptWithAI,
  synthesizeVietnameseSpeech,
  renderFinalVideos,
  processFullVideoInChapters,
  concatVideoPartsToFull,
  replaceAudioBrandSignature,
  translateAndCleanCaption,
  getMediaWorkDir,
  getQrDonatePath,
  getPodcastBgPath,
  PODCAST_BG_YOUTUBE_URL,
  probeDurationSec,
  detectVietnameseLanguage,
  TtsEnginePreference,
  VideoOrientation,
  VideoSourcePlatform,
  VideoTargetPlatform,
} from '../utils/video-pipeline.js';
import { AI_VIDEO_MODELS, AIVideoModelId, generateOpenSourceAIVideo } from '../utils/ai-video-gen.js';
import {
  fetchTodayRemoteJobs,
  formatRemoteJobsMessage,
  RemoteJobCategory,
} from '../utils/remote-job-finder.js';
import {
  getChinaVideoDriveConfig,
  uploadVideoToGoogleDrive,
  cleanupOldPipelineMedia,
} from '../utils/gdrive-storage.js';

export interface IAntigravityChatMsg {
  role: 'user' | 'assistant';
  content: string;
  at: string;
}

export interface IAntigravitySession {
  id: string;
  title: string;
  projectRepo: string; // e.g. "vinh0407/VinceAutoN8N"
  projectName: string;
  messages: IAntigravityChatMsg[];
  createdAt: string;
  updatedAt: string;
}

export interface IMemoryItem {
  id: string;
  kind: 'text' | 'link' | 'photo' | 'document' | 'image_gen' | 'pin';
  content: string;
  summary?: string;
  at: string;
}

interface IAntigravityStoreData {
  activeSessionByChat: Record<string, string>;
  activeRepoByChat: Record<string, string>;
  activeModelByChat?: Record<string, { providerId: string; model: string }>;
  activeVideoModelByChat?: Record<string, AIVideoModelId>;
  activeAntigravityModelByChat?: Record<string, string>;
  preferredTitleByChat?: Record<string, string>;
  memoryByChat?: Record<string, IMemoryItem[]>;
  sessions: IAntigravitySession[];
}

export interface IProviderPreset {
  id: string;
  label: string;
  envKey: string;
  models: Array<{ id: string; tag: string; vision?: boolean }>;
}

const PROVIDER_CATALOG: IProviderPreset[] = [
  {
    id: 'omni',
    label: '⚡ OmniRouter Thống Nhất (Gom Toàn Bộ — Tự Chuyển Khi Hết Token)',
    envKey: '',
    models: [
      { id: 'omni-auto', tag: '⚡ Tùy Cơ Ứng Biến (OpenCode → OpenRouter 550B → Cloudflare → NVIDIA)' },
      { id: 'omni-code', tag: '💻 Ưu Tiên Code (North Code / DeepSeek V4.1 / R1 / Kimi K3.1)' },
      { id: 'omni-fast', tag: '🚀 Siêu Nhanh <1s (Cloudflare Fast → OpenRouter → MiMo)' },
    ],
  },
  {
    id: 'opencode',
    label: '✨ Ghim Riêng: OpenCode Zen',
    envKey: 'OPENCODE2_API_KEY',
    models: [
      { id: 'deepseek-v4.1-flash-free', tag: '💻 DeepSeek V4.1 Flash' },
      { id: 'glm-5.3-flash-free', tag: '🧠 GLM 5.3 Flash' },
      { id: 'nemotron-3.5-super-vl-free', tag: '🖼️ Nemotron 3.5 Super VL', vision: true },
    ],
  },
  {
    id: 'openrouter',
    label: '🏆 Ghim Riêng: OpenRouter (550B)',
    envKey: 'OPENROUTER_API_KEY',
    models: [
      { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', tag: '🧠 Nemotron 550B Ultra' },
      { id: 'nvidia/nemotron-3.5-super-vl:free', tag: '🖼️ Xem Ảnh / PDF', vision: true },
      { id: 'openrouter/free', tag: '⚡ OpenRouter Auto Free' },
    ],
  },
  {
    id: 'cloudflare',
    label: '⚡ Ghim Riêng: Cloudflare Workers AI',
    envKey: 'CLOUDFLARE_AI_API_KEY',
    models: [
      { id: '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b', tag: '🧠 DeepSeek R1 32B' },
      { id: '@cf/meta/llama-3.2-11b-vision-instruct', tag: '🖼️ Llama 3.2 Vision', vision: true },
      { id: '@cf/meta/llama-3.1-8b-instruct-fp8-fast', tag: '⚡ Siêu Nhanh (<1s)' },
    ],
  },
  {
    id: 'nvidia',
    label: '🚀 Ghim Riêng: NVIDIA NIM',
    envKey: 'NVIDIA_NIM_API_KEY',
    models: [
      { id: 'moonshotai/kimi-k3.1-pro', tag: '💻 Kimi K3.1 Pro' },
      { id: 'nvidia/nemotron-3.5-super-vl-120b-a12b', tag: '🖼️ Vision 120B', vision: true },
      { id: 'nvidia/cosmos-reason2-8b', tag: '🎬 Cosmos Video AI', vision: true },
    ],
  },
];

const DEFAULT_REPO = process.env.GITHUB_DEFAULT_REPO || 'vinh0407/VinceAutoN8N';
const GOOGLE_PRIMARY_EMAIL = process.env.GOOGLE_PRIMARY_EMAIL || 'thu.dvc75@gmail.com';
const ANTIGRAVITY_REMOTE_URL =
  process.env.ANTIGRAVITY_REMOTE_URL ||
  'https://accounts.google.com/AccountChooser?Email=thu.dvc75%40gmail.com&continue=https%3A%2F%2Fantigravity.google.com%2Fr%2Fa56b13c9-4923-4674-ab00-5398b153516d-v2';
const GEMINI_PRO_URL = `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(GOOGLE_PRIMARY_EMAIL)}&continue=${encodeURIComponent('https://gemini.google.com/app')}`;
const GOOGLE_FLOW_URL = `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(GOOGLE_PRIMARY_EMAIL)}&continue=${encodeURIComponent('https://labs.google/fx/tools/flow')}`;
const GOOGLE_WHISK_URL = `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(GOOGLE_PRIMARY_EMAIL)}&continue=${encodeURIComponent('https://labs.google/fx/tools/whisk')}`;

export interface IStudioJob {
  id: string;
  kind:
    | 'gemini_image'
    | 'flow_video'
    | 'pc_screenshot'
    | 'agy_prompt'
    | 'agy_switch_model'
    | 'pc_switch_tab'
    | 'pc_open_app';
  chatId: string;
  prompt: string;
  rawIdea: string;
  email: string;
  model?: string;
  status: 'queued' | 'processing' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
  error?: string;
}

export interface IVideoPipelineState {
  sourceUrl: string;
  platform: VideoSourcePlatform;
  title: string;
  videoPath: string;
  durationSec: number;
  audioPath?: string;
  transcript?: string;
  editedScript?: string;
  voicePath?: string;
  splitSeconds: number; // 0 = no split, 120 / 150 / 180
  maxSourceSeconds: number; // 0 = FULL entire video, >0 = first N seconds
  addVietsub: boolean;
  blurBackground: boolean;
  ttsEngine: TtsEnginePreference;
  ttsVoice: string;
  enableDubbing?: boolean; // false = keep original video audio
  dubLanguage?: 'vi' | 'en' | 'zh';
  workMode?: 'video' | 'podcast';
  publishTargets?: { facebook: boolean; tiktok: boolean; youtube: boolean };
  lastRenderedParts?: Array<{ partIndex: number; totalParts: number; filePath: string; fileName?: string; driveFileId?: string; driveFileUrl?: string }>;
  fullVideoPath?: string;
  fullDriveFileId?: string;
  fullDriveFileUrl?: string;
  isPodcastMode?: boolean;
  approved?: boolean;
  selectedPlatforms?: PublishPlatform[];
  updatedAt: number;
}

export interface IBatchVideoState {
  urls: string[];
  intervalHours: number;
  workMode: 'video' | 'podcast';
  addVietsub: boolean;
  enableDubbing: boolean;
  ttsVoice: string;
  dubLanguage: 'vi' | 'en' | 'zh';
  publishTargets: { facebook: boolean; tiktok: boolean; youtube: boolean };
  updatedAt: number;
}

class AntigravityBotEngine {
  private pendingInput = new Map<
    string,
    { type: 'editcode' | 'createfile' | 'set_title' | 'studio_image' | 'studio_video' | 'agy_prompt' | 'pc_open_app' | 'aff_link' | 'video_link' | 'vp_manual_edit' | 'qr_upload' | 'vp_custom_minutes' | 'cfg_proxy' | 'cfg_yt_api' | 'cfg_tt_api' | 'cmt_add' | 'cmt_reply_rule'; expiresAt: number }
  >();
  private videoPipelineByChat = new Map<string, IVideoPipelineState>();
  private batchVideoByChat = new Map<string, IBatchVideoState>();
  private studioJobs: IStudioJob[] = [];
  private lastBridgeHeartbeatAt = 0;
  private bridgeEmail = GOOGLE_PRIMARY_EMAIL;

  isStudioBridgeOnline(): boolean {
    return Date.now() - this.lastBridgeHeartbeatAt < 35_000;
  }

  getStudioBridgeStatus() {
    const online = this.isStudioBridgeOnline();
    return {
      online,
      email: this.bridgeEmail,
      queued: this.studioJobs.filter((j) => j.status === 'queued').length,
      processing: this.studioJobs.filter((j) => j.status === 'processing').length,
      lastSeenAgoSec: this.lastBridgeHeartbeatAt ? Math.round((Date.now() - this.lastBridgeHeartbeatAt) / 1000) : null,
    };
  }

  enqueueStudioJob(kind: IStudioJob['kind'], chatId: string, prompt: string, rawIdea: string, model?: string): IStudioJob {
    const now = new Date().toISOString();
    const job: IStudioJob = {
      id: `st_${uuidv4().slice(0, 8)}`,
      kind,
      chatId,
      prompt: prompt.slice(0, 1200),
      rawIdea: rawIdea.slice(0, 400),
      email: GOOGLE_PRIMARY_EMAIL,
      ...(model ? { model } : {}),
      status: 'queued',
      createdAt: now,
      updatedAt: now,
    };
    this.studioJobs.push(job);
    if (this.studioJobs.length > 50) {
      this.studioJobs.splice(0, this.studioJobs.length - 50);
    }
    return job;
  }

  heartbeatAndClaimStudioJob(email?: string): { online: boolean; job: IStudioJob | null } {
    this.lastBridgeHeartbeatAt = Date.now();
    if (email && email.trim()) this.bridgeEmail = email.trim();
    // Auto-release stale processing jobs (> 6 minutes)
    const staleCutoff = Date.now() - 6 * 60 * 1000;
    for (const j of this.studioJobs) {
      if (j.status === 'processing' && new Date(j.updatedAt).getTime() < staleCutoff) {
        j.status = 'failed';
        j.error = 'Timeout (>6m)';
      }
    }
    const next = this.studioJobs.find((j) => j.status === 'queued') || null;
    if (next) {
      next.status = 'processing';
      next.updatedAt = new Date().toISOString();
    }
    return { online: true, job: next };
  }

  completeStudioJob(id: string, ok: boolean, error?: string): IStudioJob | null {
    const job = this.studioJobs.find((j) => j.id === id) || null;
    if (!job) return null;
    job.status = ok ? 'completed' : 'failed';
    job.updatedAt = new Date().toISOString();
    if (error) job.error = error.slice(0, 400);
    return job;
  }

  private getHonorific(data: IAntigravityStoreData, chatKey: string): string {
    return (data.preferredTitleByChat?.[chatKey] || '').trim() || 'Sếp';
  }

  private storePath(): string {
    return path.join(globalWorkflowStore.getDataDir(), 'antigravity-chats.json');
  }

  private readStore(): IAntigravityStoreData {
    try {
      const p = this.storePath();
      if (!fs.existsSync(p)) {
        return { activeSessionByChat: {}, activeRepoByChat: {}, sessions: [] };
      }
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      return {
        activeSessionByChat: parsed.activeSessionByChat || {},
        activeRepoByChat: parsed.activeRepoByChat || {},
        activeModelByChat: parsed.activeModelByChat || {},
        activeVideoModelByChat: parsed.activeVideoModelByChat || {},
        activeAntigravityModelByChat: parsed.activeAntigravityModelByChat || {},
        preferredTitleByChat: parsed.preferredTitleByChat || {},
        memoryByChat: parsed.memoryByChat || {},
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
      };
    } catch {
      return { activeSessionByChat: {}, activeRepoByChat: {}, activeModelByChat: {}, activeAntigravityModelByChat: {}, preferredTitleByChat: {}, memoryByChat: {}, sessions: [] };
    }
  }

  private resolveSelectedLLM(chatKey: string, requireVision = false): { providerLabel: string; baseUrl?: string; apiKey?: string; model?: string; explicitProvider: string } {
    const data = this.readStore();
    const creds = globalWorkflowStore.getCredentials() || {};
    const selected = data.activeModelByChat?.[chatKey] || { providerId: 'omni', model: 'omni-auto' };

    if (selected.providerId === 'omni' || selected.providerId === 'auto') {
      const labelMap: Record<string, string> = {
        'omni-code': '⚡ OmniRouter (Ưu Tiên Code — Tự Chuyển Khi Hết Token)',
        'omni-fast': '🚀 OmniRouter (Siêu Nhanh <1s — Tự Chuyển Khi Hết Token)',
      };
      return {
        providerLabel: labelMap[selected.model] || '⚡ OmniRouter Tự Động (Gom Toàn Bộ Provider)',
        model: selected.model || 'omni-auto',
        explicitProvider: 'agy',
      };
    }

    const opencodeKey = String(creds.OPENCODE2_API_KEY || process.env.OPENCODE2_API_KEY || '').trim();
    const openRouterKey = String(creds.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();
    const cfKey = String(creds.CLOUDFLARE_AI_API_KEY || process.env.CLOUDFLARE_AI_API_KEY || '').trim();
    const cfAccount = String(creds.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const nvidiaKey = String(creds.NVIDIA_NIM_API_KEY || process.env.NVIDIA_NIM_API_KEY || '').trim();

    const pickProvider = (pid: string, model: string) => {
      if (pid === 'opencode' && opencodeKey) {
        const m = requireVision && !model.includes('vl') ? 'nemotron-3.5-super-vl-free' : model;
        return { providerLabel: `OpenCode (${m})`, baseUrl: 'https://opencode.ai/zen/v1', apiKey: opencodeKey, model: m, explicitProvider: 'openai' };
      }
      if (pid === 'openrouter' && openRouterKey) {
        const m = requireVision && !model.includes('vl') && !model.includes('gemma-4') ? 'nvidia/nemotron-3.5-super-vl:free' : model;
        return { providerLabel: `OpenRouter (${m})`, baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: m, explicitProvider: 'openai' };
      }
      if (pid === 'cloudflare' && cfKey && cfAccount) {
        const m = requireVision && !model.includes('vision') ? '@cf/meta/llama-3.2-11b-vision-instruct' : model;
        return { providerLabel: `Cloudflare AI (${m})`, baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`, apiKey: cfKey, model: m, explicitProvider: 'openai' };
      }
      if (pid === 'nvidia' && nvidiaKey) {
        const m = requireVision && !model.includes('vl') && !model.includes('cosmos') ? 'nvidia/nemotron-3.5-super-vl-120b-a12b' : model;
        return { providerLabel: `NVIDIA NIM (${m})`, baseUrl: 'https://integrate.api.nvidia.com/v1', apiKey: nvidiaKey, model: m, explicitProvider: 'openai' };
      }
      return null;
    };

    return (
      pickProvider(selected.providerId, selected.model) ||
      pickProvider('opencode', requireVision ? 'nemotron-3.5-super-vl-free' : 'deepseek-v4.1-flash-free') ||
      pickProvider('openrouter', requireVision ? 'nvidia/nemotron-3.5-super-vl:free' : 'nvidia/nemotron-3-ultra-550b-a55b:free') ||
      pickProvider('cloudflare', requireVision ? '@cf/meta/llama-3.2-11b-vision-instruct' : '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b') ||
      pickProvider('nvidia', 'nvidia/nemotron-3.5-super-vl-120b-a12b') || {
        providerLabel: 'Auto AGY Free',
        explicitProvider: 'agy',
      }
    );
  }

  private async downloadTelegramFile(botToken: string, fileId: string): Promise<{ buffer: Buffer; filePath: string } | null> {
    try {
      const info = await axios.get(`https://api.telegram.org/bot${botToken}/getFile`, {
        params: { file_id: fileId },
        timeout: 10000,
      });
      const fp = String(info.data?.result?.file_path || '');
      if (!fp) return null;
      const bin = await axios.get(`https://api.telegram.org/file/bot${botToken}/${fp}`, {
        responseType: 'arraybuffer',
        timeout: 20000,
      });
      return { buffer: Buffer.from(bin.data), filePath: fp };
    } catch {
      return null;
    }
  }

  private extractReadableTextFromBuffer(buf: Buffer, fileName: string): string {
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.pdf')) {
      // Lightweight PDF text stream extractor (works without native binaries on Render Free)
      const latin = buf.toString('latin1');
      const chunks = latin.match(/\(([^()\\]{3,200})\)/g) || [];
      const extracted = chunks
        .map((c) => c.slice(1, -1).replace(/[^\x20-\x7E\u00C0-\u024F\u1E00-\u1EFF]/g, ' '))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      return extracted.slice(0, 8000) || '(File PDF dạng ảnh scan — hãy chụp ảnh trang PDF gửi trực tiếp để Vision Model đọc chữ!)';
    }
    return buf.toString('utf8').slice(0, 10000);
  }

  private writeStore(data: IAntigravityStoreData) {
    const p = this.storePath();
    const dir = path.dirname(p);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(p, JSON.stringify(data, null, 2));
    void globalCloudBackup.push();
  }

  private formatVNTime(iso: string): string {
    try {
      return new Date(iso).toLocaleString('vi-VN', {
        timeZone: 'Asia/Ho_Chi_Minh',
        hour: '2-digit',
        minute: '2-digit',
        day: '2-digit',
        month: '2-digit',
      });
    } catch {
      return iso.slice(0, 16);
    }
  }

  private recordMemory(
    data: IAntigravityStoreData,
    chatKey: string,
    kind: IMemoryItem['kind'],
    content: string,
    summary?: string
  ) {
    const clean = content.trim();
    if (!clean) return;
    data.memoryByChat = data.memoryByChat || {};
    const list = data.memoryByChat[chatKey] || [];
    const last = list[list.length - 1];
    if (last && last.kind === kind && last.content === clean) return;
    list.push({
      id: uuidv4().slice(0, 8),
      kind,
      content: clean.slice(0, 1500),
      summary: summary ? summary.trim().slice(0, 600) : undefined,
      at: new Date().toISOString(),
    });
    if (list.length > 300) list.splice(0, list.length - 300);
    data.memoryByChat[chatKey] = list;
  }

  private buildMemoryContext(
    data: IAntigravityStoreData,
    chatKey: string,
    currentQuery: string,
    currentSessionId: string
  ): string {
    const memList = data.memoryByChat?.[chatKey] || [];
    const candidates: Array<{ key: string; text: string; at: string; priority: number }> = [];

    // 1. All saved long-term memory items (links, photos, documents, pinned notes, past messages)
    for (const m of memList) {
      const tag =
        m.kind === 'photo'
          ? 'Ảnh Sếp gửi'
          : m.kind === 'document'
            ? 'Tài liệu Sếp gửi'
            : m.kind === 'link'
              ? 'Link Sếp gửi'
              : m.kind === 'pin'
                ? 'Ghi nhớ Sếp dặn'
                : m.kind === 'image_gen'
                  ? 'Yêu cầu vẽ ảnh'
                  : 'Tin Sếp gửi';
      const detail = m.summary ? `${m.content} | Nội dung/Tóm tắt: ${m.summary}` : m.content;
      candidates.push({
        key: `mem:${m.id}`,
        text: `[${this.formatVNTime(m.at)} • ${tag}] ${detail}`,
        at: m.at,
        priority: m.kind === 'pin' ? 3 : m.kind === 'document' || m.kind === 'photo' || m.kind === 'link' ? 2 : 1,
      });
    }

    // 2. Also include user messages from older sessions (or earlier in current session beyond last 14 turns)
    for (const s of data.sessions.slice(0, 15)) {
      const msgs = s.id === currentSessionId ? s.messages.slice(0, Math.max(0, s.messages.length - 14)) : s.messages;
      for (const msg of msgs) {
        if (msg.role !== 'user') continue;
        const snippet = msg.content.trim().slice(0, 400);
        if (!snippet) continue;
        candidates.push({
          key: `sess:${s.id}:${msg.at}:${snippet.slice(0, 24)}`,
          text: `[${this.formatVNTime(msg.at)} • Phiên "${s.title}"] Sếp từng nhắn: ${snippet}`,
          at: msg.at,
          priority: 1,
        });
      }
    }

    if (candidates.length === 0) return '';

    const normalize = (str: string) =>
      str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd');

    const stopWords = new Set(['sep', 'em', 'toi', 'minh', 'anh', 'ban', 'nay', 'kia', 'gi', 'nao', 'cua', 'cho', 'voi', 'cac', 'nhung', 'lai', 'nho', 'gui', 'hoi', 'co', 'khong', 'la', 'duoc', 'the', 'nhu', 've', 'trong']);
    const tokens = Array.from(
      new Set(
        normalize(currentQuery)
          .split(/[^a-z0-9./:_-]+/)
          .filter((t) => t.length >= 2 && !stopWords.has(t))
      )
    );

    const scored = candidates.map((c, idx) => {
      const normText = normalize(c.text);
      let hits = 0;
      for (const tok of tokens) {
        if (normText.includes(tok)) hits += tok.length >= 5 ? 3 : 2;
      }
      return { ...c, hits, idx };
    });

    const picked = new Map<string, string>();
    // Always include top 8 keyword-matched items
    for (const item of [...scored].filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits || b.at.localeCompare(a.at)).slice(0, 8)) {
      picked.set(item.key, item.text);
    }
    // Always include all pinned notes (up to 6 latest) + 8 most recent saved items so vague recall ("nãy sếp gửi gì?") always works
    for (const item of [...scored].filter((x) => x.priority === 3).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 6)) {
      picked.set(item.key, item.text);
    }
    for (const item of [...scored].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10)) {
      if (picked.size >= 16) break;
      picked.set(item.key, item.text);
    }

    let out = '';
    for (const line of picked.values()) {
      const clipped = line.length > 320 ? `${line.slice(0, 320)}...` : line;
      if (out.length + clipped.length + 2 > 2600) break;
      out += `- ${clipped}\n`;
    }
    return out.trim();
  }

  private getGitHubToken(): string {
    const creds = globalWorkflowStore.getCredentials() || {};
    return String(
      process.env.GITHUB_TOKEN ||
        process.env.GITHUB_BACKUP_TOKEN ||
        creds.GITHUB_TOKEN ||
        creds.GITHUB_BACKUP_TOKEN ||
        ''
    ).trim();
  }

  private ghHeaders(token: string) {
    return {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'vinceauto-antigravity-bot',
    };
  }

  private getOrCreateSession(chatKey: string, forceNew = false): { data: IAntigravityStoreData; session: IAntigravitySession } {
    const data = this.readStore();
    const repo = data.activeRepoByChat[chatKey] || DEFAULT_REPO;
    const activeId = data.activeSessionByChat[chatKey];
    let session = !forceNew && activeId ? data.sessions.find((s) => s.id === activeId) : undefined;
    if (!session) {
      const now = new Date().toISOString();
      session = {
        id: `ag_${uuidv4().slice(0, 8)}`,
        title: `Phiên mới (${repo.split('/').pop() || repo})`,
        projectRepo: repo,
        projectName: repo,
        messages: [],
        createdAt: now,
        updatedAt: now,
      };
      data.sessions.unshift(session);
      if (data.sessions.length > 40) data.sessions.length = 40;
      data.activeSessionByChat[chatKey] = session.id;
      this.writeStore(data);
    }
    return { data, session };
  }

  private async listGitHubRepos(): Promise<Array<{ fullName: string; isPrivate: boolean }>> {
    const token = this.getGitHubToken();
    const list: Array<{ fullName: string; isPrivate: boolean }> = [{ fullName: DEFAULT_REPO, isPrivate: false }];
    if (!token) return list;
    try {
      const res = await axios.get('https://api.github.com/user/repos', {
        headers: this.ghHeaders(token),
        params: { sort: 'updated', per_page: 10 },
        timeout: 10000,
      });
      if (Array.isArray(res.data)) {
        for (const r of res.data) {
          const fullName = String(r.full_name || '');
          if (fullName && !list.some((x) => x.fullName === fullName)) {
            list.push({ fullName, isPrivate: Boolean(r.private) });
          }
        }
      }
    } catch {
      // keep default repo
    }
    return list;
  }

  private async listRepoFiles(repo: string, dirPath = ''): Promise<Array<{ name: string; path: string; type: 'dir' | 'file' }>> {
    const cleanDir = dirPath.replace(/^\/+|\/+$/g, '');
    const token = this.getGitHubToken();
    try {
      const url = `https://api.github.com/repos/${repo}/contents/${cleanDir}`;
      const res = await axios.get(url, {
        headers: token ? this.ghHeaders(token) : { Accept: 'application/vnd.github+json', 'User-Agent': 'vinceauto-antigravity-bot' },
        timeout: 10000,
      });
      if (Array.isArray(res.data)) {
        return res.data
          .map((item: any) => ({
            name: String(item.name),
            path: String(item.path),
            type: (item.type === 'dir' ? 'dir' : 'file') as 'dir' | 'file',
          }))
          .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1))
          .slice(0, 18);
      }
    } catch {
      // fallback to local workspace if running locally on same repo
      if (repo === DEFAULT_REPO) {
        try {
          const rootDir = path.resolve(globalWorkflowStore.getDataDir(), '..');
          const target = path.resolve(rootDir, cleanDir);
          if (target.startsWith(rootDir) && fs.existsSync(target) && fs.statSync(target).isDirectory()) {
            return fs
              .readdirSync(target, { withFileTypes: true })
              .filter((e) => !['node_modules', '.git', 'dist', '.playwright-cli'].includes(e.name))
              .map((e) => ({
                name: e.name,
                path: cleanDir ? `${cleanDir}/${e.name}` : e.name,
                type: (e.isDirectory() ? 'dir' : 'file') as 'dir' | 'file',
              }))
              .slice(0, 18);
          }
        } catch {
          // ignore
        }
      }
    }
    return [];
  }

  private async readRepoFile(repo: string, filePath: string): Promise<{ content: string; sha?: string; source: 'github' | 'local' } | null> {
    const cleanPath = filePath.replace(/^\/+/, '');
    const token = this.getGitHubToken();
    try {
      const res = await axios.get(`https://api.github.com/repos/${repo}/contents/${cleanPath}`, {
        headers: token ? this.ghHeaders(token) : { Accept: 'application/vnd.github+json', 'User-Agent': 'vinceauto-antigravity-bot' },
        timeout: 12000,
      });
      if (res.data?.content) {
        const content = Buffer.from(String(res.data.content), 'base64').toString('utf8');
        return { content, sha: String(res.data.sha || ''), source: 'github' };
      }
    } catch {
      // fallback local
      if (repo === DEFAULT_REPO) {
        try {
          const rootDir = path.resolve(globalWorkflowStore.getDataDir(), '..');
          const full = path.resolve(rootDir, cleanPath);
          if (full.startsWith(rootDir) && fs.existsSync(full) && fs.statSync(full).isFile()) {
            return { content: fs.readFileSync(full, 'utf8'), source: 'local' };
          }
        } catch {
          // ignore
        }
      }
    }
    return null;
  }

  private async commitRepoFile(
    repo: string,
    filePath: string,
    newContent: string,
    commitMessage: string,
    existingSha?: string
  ): Promise<{ ok: boolean; commitUrl?: string; error?: string }> {
    const cleanPath = filePath.replace(/^\/+/, '');
    const token = this.getGitHubToken();
    if (!token) {
      return {
        ok: false,
        error:
          'Chưa có GITHUB_TOKEN (quyền repo) trên Render Environment nên chưa thể commit lên GitHub khi tắt máy. Hãy thêm biến GITHUB_TOKEN vào Render Dashboard!',
      };
    }
    try {
      let sha = existingSha;
      if (!sha) {
        try {
          const check = await axios.get(`https://api.github.com/repos/${repo}/contents/${cleanPath}`, {
            headers: this.ghHeaders(token),
            timeout: 10000,
          });
          sha = check.data?.sha;
        } catch {
          // new file
        }
      }
      const res = await axios.put(
        `https://api.github.com/repos/${repo}/contents/${cleanPath}`,
        {
          message: commitMessage,
          content: Buffer.from(newContent, 'utf8').toString('base64'),
          ...(sha ? { sha } : {}),
        },
        { headers: this.ghHeaders(token), timeout: 15000 }
      );
      return { ok: true, commitUrl: res.data?.commit?.html_url || `https://github.com/${repo}/blob/main/${cleanPath}` };
    } catch (err: any) {
      return { ok: false, error: err?.response?.data?.message || err?.message || 'GitHub commit error' };
    }
  }

  /**
   * Handle any incoming message/callback sent to @VinceUng_bot (Antigravity Mobile Mode).
   * Returns true if handled.
   */
  async handleUpdate(
    botToken: string,
    payload: {
      chatId: number | string;
      text?: string;
      callbackData?: string;
      callbackQueryId?: string;
      sender?: string;
      photoFileId?: string;
      documentFileId?: string;
      documentName?: string;
      videoFileId?: string;
    }
  ): Promise<boolean> {
    const chatKey = String(payload.chatId);
    const raw = String(payload.text || '').trim();
    const cbData = String(payload.callbackData || '').trim();
    const chinaVideoToken = String(
      globalWorkflowStore.getCredentials()?.CHINA_VIDEO_BOT_TOKEN || process.env.CHINA_VIDEO_BOT_TOKEN || ''
    ).trim();
    const affMeoToken = String(
      globalWorkflowStore.getCredentials()?.AFF_MEO_BOT_TOKEN || process.env.AFF_MEO_BOT_TOKEN || ''
    ).trim();
    const catnAiToken = String(
      globalWorkflowStore.getCredentials()?.CATNAI_BOT_TOKEN || process.env.CATNAI_BOT_TOKEN || ''
    ).trim();
    const isChinaVideoBot =
      botToken.startsWith('8971292781:') || (Boolean(chinaVideoToken) && botToken === chinaVideoToken);
    const isAffMeoBot =
      botToken.startsWith('9116580784:') || (Boolean(affMeoToken) && botToken === affMeoToken);
    const isCatnAiBot =
      botToken.startsWith('8280330775:') || (Boolean(catnAiToken) && botToken === catnAiToken);
    const isUtilityBot = isChinaVideoBot || isAffMeoBot || isCatnAiBot;

    const reply = async (text: string, inlineKeyboard?: Array<Array<{ text: string; callback_data?: string; url?: string }>>) => {
      const safeText = text.length > 3950 ? `${text.slice(0, 3920)}\n...(đã rút gọn)` : text;
      const body = {
        chat_id: payload.chatId,
        text: safeText,
        ...(inlineKeyboard ? { reply_markup: { inline_keyboard: inlineKeyboard } } : {}),
      };
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          await axios.post(`https://api.telegram.org/bot${botToken}/sendMessage`, body, { timeout: 20000 });
          return;
        } catch (err: any) {
          const desc = err?.response?.data?.description || err?.message || 'sendMessage error';
          console.error(`[TelegramReply] bot=${botToken.split(':')[0]} attempt=${attempt} error: ${desc}`);
          if (attempt < 2) await new Promise((r) => setTimeout(r, 800));
        }
      }
    };

    const answerCb = async (text?: string) => {
      if (!payload.callbackQueryId) return;
      await axios
        .post(
          `https://api.telegram.org/bot${botToken}/answerCallbackQuery`,
          { callback_query_id: payload.callbackQueryId, text: text || 'OK' },
          { timeout: 10000 }
        )
        .catch(() => undefined);
    };

    const showTitleSetupPrompt = async (isFirstSetup = false) => {
      const data = this.readStore();
      const current = data.preferredTitleByChat?.[chatKey];
      const header = isFirstSetup
        ? `👋 Dạ xin chào! Em là *Vince* — trợ lý cá nhân tận tình & tỉ mỉ của mình ạ.\n\nTrước khi bắt đầu, em nên gọi mình là gì để xưng hô cho thật tự nhiên ạ?`
        : `🏷️ Dạ, em là *Vince* (hiện đang gọi là "${current || 'chưa chọn'}"). Em nên đổi cách gọi thành gì ạ?`;
      await reply(header, [
        [
          { text: '👑 Boss', callback_data: 'ag:set_title:Boss' },
          { text: '💼 Sếp', callback_data: 'ag:set_title:Sếp' },
          { text: '🤝 Anh', callback_data: 'ag:set_title:Anh' },
        ],
        [{ text: '✏️ Tự nhập cách gọi khác', callback_data: 'ag:set_title_custom' }],
      ]);
    };

    const showMainMenu = async () => {
      if (isCatnAiBot) {
        const postsSheetUrl =
          globalMMOVault.read().sheets.videoKoc?.url ||
          'https://docs.google.com/spreadsheets/d/1-77Er_AWE7xOZID2jBC0JOKBpBt4BLo4zPtSI6as764/edit';
        const fbUrl = 'https://www.facebook.com/1282948524895927';
        const hasCatTikTok = Boolean(
          globalWorkflowStore.getCredentials()?.TIKTOK_CATNAI_ACCESS_TOKEN || process.env.TIKTOK_CATNAI_ACCESS_TOKEN
        );
        const baseUrl = String(process.env.RENDER_EXTERNAL_URL || 'https://vinceauto-backend.onrender.com').replace(/\/$/, '');
        await reply(
          `🐱 **LOÀI MÈO GẮN LINK — ĐĂNG NHANH (@CatnAI_bot)**\n` +
            `• Chỉ cần **gửi thẳng Link Video** hoặc **gửi File Video** vào đây (gửi nhiều link tự cách nhau **1 tiếng/bài**)!\n` +
            `• Kênh đang kết nối: ✅ Facebook **Loài mèo gắn link** | ${hasCatTikTok ? '✅ TikTok đã kết nối' : '⬜ TikTok chưa kết nối'}\n` +
            `• Tự động giữ nguyên video gốc + 1 bình luận ảnh mã QR + 5×5 link Aff.`,
          [
            [
              { text: '🐱 Mở Trang Loài mèo gắn link', url: fbUrl },
              { text: '📝 Sheet Bài Đã Đăng', url: postsSheetUrl },
            ],
            [
              {
                text: hasCatTikTok ? '🔄 Đổi acc TikTok (Con mèo)' : '🎵 Kết nối acc TikTok (Con mèo)',
                url: `${baseUrl}/auth/tiktok?bot=catnai`,
              },
            ],
          ]
        );
        return;
      }
      if (isAffMeoBot) {
        const vault = globalMMOVault.read();
        const affSheetUrl =
          vault.sheets.shopee?.url ||
          'https://docs.google.com/spreadsheets/d/1Kwu1NVcbW5SkMiAtm_XXxC_eJriSr-SiSFDqmkfJpiY/edit';
        const postsSheetUrl =
          vault.sheets.videoKoc?.url ||
          'https://docs.google.com/spreadsheets/d/1-77Er_AWE7xOZID2jBC0JOKBpBt4BLo4zPtSI6as764/edit';
        const driveCfg = getChinaVideoDriveConfig();
        const totalLinks = vault.links.length;
        const publishedCount = globalSocialPublisher.readAll().filter((p) => p.status === 'published' || p.status === 'notified').length;
        await reply(
          `🛒 **KHO LINK AFF & BÀI VIẾT (@Aff_meo_bot)**\n` +
            `• Kho link Aff hiện có: **${totalLinks} link** (tự đồng bộ sang Google Sheet & dùng chung cho @chinavietsub_bot)\n` +
            `• Bài viết/Video đã đăng: **${publishedCount} bài**\n` +
            `• Gửi trực tiếp **1 hoặc nhiều link Shopee/Aff** hoặc **file .CSV/.TXT** vào đây để lưu ngay!`,
          [
            [
              { text: '🛒 Gửi link Aff / CSV', callback_data: 'ag:aff_link_mode' },
              { text: `📋 Xem link Aff (${totalLinks})`, callback_data: 'ag:aff_list' },
            ],
            [
              { text: '📊 Sheet Link Aff', url: affSheetUrl },
              { text: '📝 Sheet Bài Viết Đã Đăng', url: postsSheetUrl },
            ],
            [
              { text: '☁️ Kho Google Drive', url: driveCfg.rootFolderUrl },
            ],
            [
              { text: '📥 Drive Video Gốc', url: driveCfg.rawFolderUrl || driveCfg.rootFolderUrl },
              { text: '✅ Drive Video Đã Chỉnh', url: driveCfg.editedFolderUrl || driveCfg.rootFolderUrl },
            ],
          ]
        );
        return;
      }
      if (isChinaVideoBot) {
        const hasQr = fs.existsSync(getQrDonatePath());
        const driveCfg = getChinaVideoDriveConfig();
        const cmtCfg = globalAutoCommentStore.read();
        await reply(
          `🎬 **VIDEO & PODCAST STUDIO (@chinavietsub_bot)**\n` +
            `• **Gửi Link** (YouTube / TikTok / Facebook / Douyin / phimai.upco.vn) HOẶC **Gửi File Video** trực tiếp vào đây!\n` +
            `• Có thể **🚀 ĐĂNG NGAY** (giữ video & âm thanh gốc, tự dịch caption + xóa credit cũ) hoặc chọn **Chỉnh sửa / Tách âm Podcast**.\n` +
            `• Auto CMT: ${cmtCfg.randomAffLinkEnabled ? '🎲 Link Random BẬT' : '⬜ Link tuần tự'} • Auto Reply: ${cmtCfg.autoReplyEnabled ? '🤖 BẬT' : '⬜ TẮT'} • Mã QR: ${hasQr ? '✅' : '⬜'}`,
          [
            [
              { text: '🎬 Gửi Link / Gửi Video', callback_data: 'ag:video_link_mode' },
              { text: '💬 Lập trình Auto CMT', callback_data: 'ag:cmt_menu' },
            ],
            [
              { text: '☁️ Drive ChinaVideo', url: driveCfg.rootFolderUrl },
              { text: `💳 ${hasQr ? 'Đổi' : 'Cài'} Mã QR`, callback_data: 'ag:qr_upload_mode' },
            ],
            [
              { text: '⚙️ Cài Proxy / API 24/7 (YouTube & TikTok)', callback_data: 'ag:cfg_cloud_menu' },
            ],
          ]
        );
        return;
      }
      const { data, session } = this.getOrCreateSession(chatKey);
      const title = this.getHonorific(data, chatKey);
      const llm = this.resolveSelectedLLM(chatKey);
      const agyModel = data.activeAntigravityModelByChat?.[chatKey] || 'pro';
      const bridgeOnline = this.isStudioBridgeOnline();
      await reply(
        `🤖 Trợ lý Vince — Xin chào ${title}!\n` +
          `• Xưng hô: em – ${title}\n` +
          `• AI: ${llm.providerLabel}\n` +
          `• Cầu nối PC Antigravity: ${bridgeOnline ? '🟢 Online' : '⚪ Offline'} | Model AGY: ${agyModel}\n` +
          `• Google AI Pro: ${GOOGLE_PRIMARY_EMAIL}\n` +
          `• Phiên: ${session.title} (${session.messages.length} tin)`,
        [
          [
            { text: '📸 Chụp màn hình PC', callback_data: 'ag:pc_screenshot' },
            { text: '💬 Prompt Antigravity', callback_data: 'ag:agy_prompt' },
          ],
          [
            { text: '🔄 Đổi tab / cửa sổ', callback_data: 'ag:pc_tab_menu' },
            { text: '🖥️ Mở ứng dụng', callback_data: 'ag:pc_app_menu' },
          ],
          [
            { text: `🧠 Đổi Model AGY (${agyModel})`, callback_data: 'ag:agy_model_menu' },
            { text: '💼 Kiếm job hôm nay', callback_data: 'ag:jobs_today:all' },
          ],
          [
            { text: '🚀 Mở Antigravity', url: ANTIGRAVITY_REMOTE_URL },
            { text: '🎨 Studio Ảnh/Video AI', callback_data: 'ag:studio' },
          ],
          [
            { text: '✨ Gemini Pro', url: GEMINI_PRO_URL },
            { text: '🎬 Google Flow (Veo 3)', url: GOOGLE_FLOW_URL },
          ],
          [
            { text: '⚡ Chế độ AI', callback_data: 'ag:providers' },
            { text: '💬 Lịch sử', callback_data: 'ag:history' },
            { text: '🆕 Mới', callback_data: 'ag:newchat' },
          ],
          [
            { text: `🏷️ Đổi xưng hô (${title})`, callback_data: 'ag:title_menu' },
          ],
        ]
      );
    };

    const sendMediaFile = async (method: 'sendVideo' | 'sendAudio', field: 'video' | 'audio', filePath: string, caption: string) => {
      try {
        const stat = fs.statSync(filePath);
        if (stat.size > 49 * 1024 * 1024) {
          await reply(`⚠️ File quá 49MB (${(stat.size / 1024 / 1024).toFixed(1)}MB) nên Telegram giới hạn tải trực tiếp. File đã lưu tại: \`${path.basename(filePath)}\``);
          return false;
        }
        const buf = fs.readFileSync(filePath);
        const mime = method === 'sendVideo' ? 'video/mp4' : 'audio/mpeg';
        const form = new FormData();
        form.append('chat_id', String(payload.chatId));
        form.append('caption', caption.slice(0, 1000));
        form.append(field, new Blob([buf], { type: mime }), path.basename(filePath));
        await axios.post(`https://api.telegram.org/bot${botToken}/${method}`, form, {
          timeout: 180000,
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
        });
        return true;
      } catch (err: any) {
        await reply(`⚠️ Chưa gửi được file lên Telegram (${err?.message || 'timeout'}), nhưng file đã xử lý xong tại \`${path.basename(filePath)}\`.`);
        return false;
      }
    };

    const getPublishTargets = (st: IVideoPipelineState) => {
      if (!st.publishTargets) {
        st.publishTargets = { facebook: true, tiktok: true, youtube: true };
      }
      return st.publishTargets;
    };

    const formatPublishTargetsShort = (t: { facebook: boolean; tiktok: boolean; youtube: boolean }) => {
      const list = [t.facebook ? 'FB' : '', t.tiktok ? 'TikTok' : '', t.youtube ? 'YT' : ''].filter(Boolean);
      return list.length > 0 ? list.join(' + ') : 'Chưa chọn kênh';
    };

    const publishDirectToCatnAiPage = async (st: IVideoPipelineState, sourceNote?: string) => {
      const cleanTitle = await translateAndCleanCaption(st.title, 'Loài mèo gắn link');
      st.title = cleanTitle;
      await reply(
        `${sourceNote ? `${sourceNote}\n\n` : ''}` +
          `🚀 **ĐANG ĐĂNG THẲNG LÊN FANPAGE "LOÀI MÈO GẮN LINK"**\n` +
          `• Tiêu đề: **${cleanTitle || '(Giữ trống — chỉ gắn hashtag)'}**\n` +
          `• Chế độ: Giữ nguyên video & âm thanh gốc (không chỉnh sửa) + tự bình luận 5 link Aff từ kho @Aff_meo_bot\n` +
          `⏳ Vui lòng chờ vài giây...`
      );
      const hasCatTikTok = Boolean(
        globalWorkflowStore.getCredentials()?.TIKTOK_CATNAI_ACCESS_TOKEN || process.env.TIKTOK_CATNAI_ACCESS_TOKEN
      );
      const catPlatforms: PublishPlatform[] = hasCatTikTok ? ['facebook_full', 'tiktok_full'] : ['facebook_full'];
      globalSocialPublisher.schedulePartsEvery2Hours({
        chatId: chatKey,
        botToken,
        title: cleanTitle,
        parts: [{ partIndex: 0, totalParts: 1, filePath: st.videoPath }],
        platforms: catPlatforms,
        intervalHours: 2,
        fullVideoPath: st.videoPath,
        sourceUrl: st.sourceUrl,
        targetFacebookPageId: '1282948524895927',
        targetFacebookPageName: 'Loài mèo gắn link',
        targetTikTokKey: 'catnai',
      });
    };

    const askVideoDurationPrompt = async (st: IVideoPipelineState, headerNote?: string) => {
      const totalSec = Math.round(st.durationSec || 0);
      const mins = Math.floor(totalSec / 60);
      const secs = totalSec % 60;
      const durText = mins > 0 ? `${mins}p${secs}s` : `${secs}s`;
      const est = (sec: number) => Math.max(1, Math.ceil(Math.max(1, totalSec) / sec));
      const t = getPublishTargets(st);
      const targetShort = formatPublishTargetsShort(t);
      await reply(
        `${headerNote ? `${headerNote}\n\n` : ''}` +
          `⏱️ **BƯỚC 1 — CHỌN THÔNG SỐ & SỐ PHÚT MỖI PHẦN**\n` +
          `• Video: **${replaceAudioBrandSignature(st.title).slice(0, 85)}** (${durText})\n` +
          `• Kênh đăng ngay: **${targetShort}** (chạm nút bên dưới để bật/tắt 1, 2 hoặc 3 kênh)\n` +
          `• Chọn **FULL** → đăng toàn bộ các kênh đã bật\n` +
          `• Chọn **Tách phút** → TikTok tách từng phần, FB & YT đăng FULL\n\n` +
          `👉 Hoặc bấm ngay nút lớn **🚀 ĐĂNG NGAY** bên trên nếu không cần chỉnh sửa!`,
        [
          [{ text: `🚀 ĐĂNG NGAY — FULL GỐC (${targetShort})`, callback_data: 'ag:vp_publish_now:quick_full' }],
          [
            { text: `${t.facebook ? '✅' : '⬜'} Facebook`, callback_data: 'ag:vp_pub_plat:fb:dur' },
            { text: `${t.tiktok ? '✅' : '⬜'} TikTok`, callback_data: 'ag:vp_pub_plat:tt:dur' },
            { text: `${t.youtube ? '✅' : '⬜'} YouTube`, callback_data: 'ag:vp_pub_plat:yt:dur' },
          ],
          [{ text: `🎬 Chọn FULL (${durText}) → Mở tùy chọn Video / Podcast`, callback_data: 'ag:vp_dur:full' }],
          [
            { text: `⏱️ 2p/phần (→ ${est(120)}p)`, callback_data: 'ag:vp_dur:120' },
            { text: `⏱️ 3p/phần (→ ${est(180)}p)`, callback_data: 'ag:vp_dur:180' },
          ],
          [
            { text: `⏱️ 5p/phần (→ ${est(300)}p)`, callback_data: 'ag:vp_dur:300' },
            { text: `⏱️ 10p/phần (→ ${est(600)}p)`, callback_data: 'ag:vp_dur:600' },
          ],
          [
            { text: '✏️ Tự nhập số phút', callback_data: 'ag:vp_dur:custom' },
            { text: '💬 Auto CMT', callback_data: 'ag:cmt_menu' },
          ],
        ]
      );
    };

    const showApprovalPublishBoard = async (st: IVideoPipelineState, headerNote?: string) => {
      const parts = st.lastRenderedParts || [];
      const defaultPlats: PublishPlatform[] = ['facebook_full', 'youtube_full', 'tiktok', 'youtube_shorts', 'facebook_reels'];
      const plats: PublishPlatform[] = st.selectedPlatforms && st.selectedPlatforms.length > 0 ? st.selectedPlatforms : defaultPlats;
      st.selectedPlatforms = plats;
      const hasFbFull = plats.includes('facebook_full');
      const hasYtFull = plats.includes('youtube_full');
      const hasTt = plats.includes('tiktok');
      const hasYtShort = plats.includes('youtube_shorts');
      const hasFbReels = plats.includes('facebook_reels');
      const driveFolderUrl = getChinaVideoDriveConfig().editedFolderUrl || getChinaVideoDriveConfig().rootFolderUrl;
      const driveLinks = parts
        .filter((p) => p.driveFileUrl)
        .map((p) => `• Phần ${p.partIndex}: ${p.driveFileUrl}`);
      const brandedTitle = replaceAudioBrandSignature(st.title);
      await reply(
        `${headerNote ? `${headerNote}\n\n` : ''}` +
          `☁️ **ĐÃ DUYỆT & UP ${parts.length}/${parts.length} VIDEO LÊN GOOGLE DRIVE (Video_Da_Chinh_Sua)**\n` +
          `• Tiêu đề: **${brandedTitle}** (${parts.length} phần)\n` +
          (st.fullDriveFileUrl ? `• Bản FULL (YouTube/Facebook): ${st.fullDriveFileUrl}\n` : '') +
          (driveLinks.length > 0 ? `${driveLinks.join('\n')}\n\n` : `• Thư mục Drive: ${driveFolderUrl}\n\n`) +
          `📱 **Chọn nền tảng đăng** (chạm để bật/tắt):\n` +
          `• **Đăng FULL (1 video trọn bộ):** ${[hasYtFull ? 'YouTube FULL' : '', hasFbFull ? 'Facebook FULL' : ''].filter(Boolean).join(' + ') || 'Tắt'}\n` +
          `• **Đăng Từng Phần (Phần 1, Phần 2...):** ${[hasTt ? 'TikTok' : '', hasYtShort ? 'YT Shorts' : '', hasFbReels ? 'FB Reels' : ''].filter(Boolean).join(' + ') || 'Tắt'}\n\n` +
          `👉 Bấm **🚀 Đăng Ngay & Hẹn Giờ** để đăng ngay bản FULL (YT/FB) + Phần 1 (TikTok/Shorts/Reels), các phần sau tự cách nhau **+2 tiếng**!`,
        [
          [
            { text: `${hasYtFull ? '✅' : '⬜'} YouTube (FULL)`, callback_data: 'ag:vp_plat:youtube_full' },
            { text: `${hasFbFull ? '✅' : '⬜'} Facebook (FULL)`, callback_data: 'ag:vp_plat:facebook_full' },
          ],
          [
            { text: `${hasTt ? '✅' : '⬜'} TikTok (Phần)`, callback_data: 'ag:vp_plat:tiktok' },
            { text: `${hasYtShort ? '✅' : '⬜'} YT Shorts`, callback_data: 'ag:vp_plat:youtube_shorts' },
            { text: `${hasFbReels ? '✅' : '⬜'} FB Reels`, callback_data: 'ag:vp_plat:facebook_reels' },
          ],
          [{ text: `🚀 Đăng FULL + Phần 1 NGAY & Hẹn giờ (+2h/phần)`, callback_data: 'ag:vp_schedule_2h' }],
          [{ text: '☁️ Mở Drive Video_Da_Chinh_Sua', url: driveFolderUrl }],
        ]
      );
    };

    const showAutoCommentMenu = async (headerNote?: string) => {
      const cfg = globalAutoCommentStore.read();
      const customLines =
        cfg.customComments.length > 0
          ? cfg.customComments.map((c, i) => `  ${i + 1}. ${c.slice(0, 80)}`).join('\n')
          : '  (Chưa có bình luận mẫu riêng — đang dùng mặc định)';
      const ruleLines =
        cfg.replyRules.length > 0
          ? cfg.replyRules.map((r, i) => `  ${i + 1}. [${r.keyword}] → ${r.replyTemplate.slice(0, 70)}`).join('\n')
          : '  (Chưa có mẫu trả lời)';
      await reply(
        `${headerNote ? `${headerNote}\n\n` : ''}` +
          `💬 **LẬP TRÌNH AUTO CMT & TỰ TRẢ LỜI BÌNH LUẬN**\n` +
          `• 🎲 Cmt link random trong kho: **${cfg.randomAffLinkEnabled ? 'BẬT (Random)' : 'TẮT (Tuần tự)'}** (${cfg.affLinkCount} link/bài)\n` +
          `• 🤖 Tool tự trả lời CMT theo mẫu: **${cfg.autoReplyEnabled ? '🟢 ĐANG BẬT (quét 5p/lần)' : '⚪ ĐANG TẮT'}**\n\n` +
          `📝 **Bình luận tự động thêm:**\n${customLines}\n\n` +
          `🤖 **Mẫu tự trả lời bình luận:**\n${ruleLines}`,
        [
          [
            { text: '➕ Thêm bình luận mẫu', callback_data: 'ag:cmt_add' },
            { text: `🎲 Link random: ${cfg.randomAffLinkEnabled ? 'BẬT' : 'TẮT'}`, callback_data: 'ag:cmt_random_toggle' },
          ],
          [
            { text: `🤖 Tự trả lời CMT: ${cfg.autoReplyEnabled ? 'BẬT' : 'TẮT'}`, callback_data: 'ag:cmt_autoreply_toggle' },
            { text: '📝 Thêm mẫu trả lời', callback_data: 'ag:cmt_reply_rule' },
          ],
          [
            { text: '🗑️ Xóa bình luận mẫu', callback_data: 'ag:cmt_clear' },
            { text: '🏠 Menu chính', callback_data: 'ag:menu' },
          ],
        ]
      );
    };

    const showBatchVideoBoard = async (b: IBatchVideoState) => {
      const targetShort = formatPublishTargetsShort(b.publishTargets);
      const isPodcast = b.workMode === 'podcast';
      const langMap: Record<string, string> = { vi: '🇻🇳 Tiếng Việt', en: '🇺🇸 English', zh: '🇨🇳 Tiếng Trung' };
      const langLabel = langMap[b.dubLanguage || 'vi'] || '🇻🇳 Tiếng Việt';
      const n = b.urls.length;
      const rows: Array<Array<{ text: string; callback_data: string }>> = [
        [{ text: `🚀 ĐĂNG ĐÃ CHỈNH (${n} video • cách ${b.intervalHours}h)`, callback_data: 'ag:vb_run:edited' }],
        [{ text: `⚡ ĐĂNG NGAY GỐC (${n} video • cách ${b.intervalHours}h)`, callback_data: 'ag:vb_run:original' }],
        [
          { text: `${b.publishTargets.facebook ? '✅' : '⬜'} Facebook`, callback_data: 'ag:vb_plat:fb' },
          { text: `${b.publishTargets.tiktok ? '✅' : '⬜'} TikTok`, callback_data: 'ag:vb_plat:tt' },
          { text: `${b.publishTargets.youtube ? '✅' : '⬜'} YouTube`, callback_data: 'ag:vb_plat:yt' },
        ],
        [
          { text: `${!isPodcast ? '✅ ' : ''}🎬 Đăng Video`, callback_data: 'ag:vb_mode:video' },
          { text: `${isPodcast ? '✅ ' : ''}🎧 Tách âm Podcast`, callback_data: 'ag:vb_mode:podcast' },
        ],
        [
          { text: `🇻🇳 Vietsub: ${b.addVietsub ? 'CÓ' : 'KHÔNG'}`, callback_data: 'ag:vb_sub' },
          { text: `🗣️ Lồng tiếng: ${b.enableDubbing ? 'CÓ (AI)' : 'KHÔNG (Gốc)'}`, callback_data: 'ag:vb_dub' },
        ],
        [
          { text: `⏱️ Cách nhau: ${b.intervalHours}h/bài`, callback_data: 'ag:vb_interval' },
          { text: `🌐 Ngôn ngữ: ${langLabel}`, callback_data: 'ag:vb_lang' },
        ],
      ];
      await reply(
        `📦 **CÀI ĐẶT ĐĂNG HÀNG LOẠT — ${n} LINK VIDEO**\n` +
          `• Kênh đăng: **${targetShort}** | Khoảng cách: **${b.intervalHours} tiếng / 1 bài** (bài 1 đăng ngay)\n` +
          `• Chế độ khi chọn ĐÃ CHỈNH: **${isPodcast ? '🎧 Podcast' : '🎬 Video'}** • Vietsub **${b.addVietsub ? 'CÓ' : 'KHÔNG'}** • Lồng tiếng **${b.enableDubbing ? 'CÓ (AI)' : 'KHÔNG (Gốc)'}** • Ngôn ngữ **${langLabel}**\n` +
          `• Danh sách:\n${b.urls.slice(0, 6).map((u, i) => `  ${i + 1}. ${u.slice(0, 60)}`).join('\n')}${n > 6 ? `\n  … và ${n - 6} link khác` : ''}\n\n` +
          `👉 Chọn **🚀 ĐĂNG ĐÃ CHỈNH** để tự chỉnh sửa toàn bộ **${n}/${n} video**, hoặc **⚡ ĐĂNG NGAY GỐC** để đăng thẳng video gốc:`,
        rows
      );
    };

    const showVideoPipelineBoard = async (st: IVideoPipelineState, headerNote?: string) => {
      const totalSec = Math.round(st.durationSec || 0);
      const isFull = st.splitSeconds === 0;
      const estParts = !isFull ? Math.max(1, Math.ceil(Math.max(1, totalSec) / st.splitSeconds)) : 1;
      const t = getPublishTargets(st);
      const targetShort = formatPublishTargetsShort(t);
      const splitLabel = isFull
        ? `FULL (${targetShort})`
        : `${(st.splitSeconds / 60).toFixed(st.splitSeconds % 60 === 0 ? 0 : 1)}p/phần (${[t.tiktok ? `TikTok ${estParts}p` : '', t.facebook ? 'FB FULL' : '', t.youtube ? 'YT FULL' : ''].filter(Boolean).join(' • ') || 'Chưa chọn kênh'})`;
      const mode = st.workMode || 'video';
      const isPodcast = mode === 'podcast';
      const dubOn = st.enableDubbing === true;
      const langMap: Record<string, string> = { vi: '🇻🇳 Tiếng Việt', en: '🇺🇸 English', zh: '🇨🇳 Tiếng Trung' };
      const langLabel = langMap[st.dubLanguage || 'vi'] || '🇻🇳 Tiếng Việt';
      const subLabel = st.addVietsub ? 'CÓ' : 'KHÔNG';
      const dubLabel = dubOn ? 'CÓ (AI)' : 'KHÔNG (Âm gốc)';
      const statusText =
        `${headerNote ? `${headerNote}\n\n` : ''}` +
        `⚙️ **CHẾ ĐỘ: ${isPodcast ? '🎧 TÁCH ÂM LÀM PODCAST' : '🎬 ĐĂNG VIDEO'}**\n` +
        `• Tiêu đề: **${replaceAudioBrandSignature(st.title).slice(0, 85)}**\n` +
        `• Kênh đăng ngay: **${targetShort}**\n` +
        `• Thông số đăng: **${splitLabel}**\n` +
        `• Vietsub: **${subLabel}** | Lồng tiếng: **${dubLabel}**` +
        (dubOn ? `\n• Giọng: **${st.ttsVoice === 'random' ? '🎲 Random' : st.ttsVoice}** | Ngôn ngữ: **${langLabel}**` : '') +
        `\n\n👉 Chạm nút kênh để bật/tắt (1, 2 hoặc 3 kênh), rồi bấm nút lớn **🚀 ĐĂNG NGAY** bên trên để chạy & đăng luôn:`;

      const rows: Array<Array<{ text: string; callback_data: string }>> = [
        [{ text: `🚀 ĐĂNG NGAY — ĐÃ CHỈNH (${isPodcast ? 'PODCAST' : 'VIDEO'} • ${targetShort})`, callback_data: 'ag:vp_publish_now:edited' }],
        [{ text: `⚡ ĐĂNG NGAY — GỐC (${targetShort})`, callback_data: 'ag:vp_publish_now:original' }],
        [
          { text: `${t.facebook ? '✅' : '⬜'} Facebook`, callback_data: 'ag:vp_pub_plat:fb:board' },
          { text: `${t.tiktok ? '✅' : '⬜'} TikTok`, callback_data: 'ag:vp_pub_plat:tt:board' },
          { text: `${t.youtube ? '✅' : '⬜'} YouTube`, callback_data: 'ag:vp_pub_plat:yt:board' },
        ],
        [
          { text: `${!isPodcast ? '✅ ' : ''}🎬 Đăng Video`, callback_data: 'ag:vp_mode:video' },
          { text: `${isPodcast ? '✅ ' : ''}🎧 Tách âm Podcast`, callback_data: 'ag:vp_mode:podcast' },
        ],
        [
          { text: `🇻🇳 Vietsub: ${subLabel}`, callback_data: 'ag:vp_sub' },
          { text: `🗣️ Lồng tiếng: ${dubLabel}`, callback_data: 'ag:vp_dub_toggle' },
        ],
      ];
      if (dubOn) {
        rows.push([
          { text: `🎙️ Giọng: ${st.ttsVoice === 'random' ? '🎲 Random' : st.ttsVoice}`, callback_data: 'ag:vp_voice_menu' },
          { text: `🌐 Ngôn ngữ: ${langLabel}`, callback_data: 'ag:vp_lang_toggle' },
        ]);
      }
      rows.push([
        { text: `⏱️ Đổi số phút`, callback_data: 'ag:vp_dur_menu' },
        { text: '💬 Lập trình Auto CMT', callback_data: 'ag:cmt_menu' },
      ]);
      rows.push([
        { text: '👀 Xem trước rồi mới duyệt', callback_data: isPodcast ? 'ag:vp_podcast:vertical' : 'ag:vp_full:vertical' },
        { text: '🎬 Video khác', callback_data: 'ag:video_link_mode' },
      ]);
      await reply(statusText, rows);
    };

    const handleAffLinkSubmission = async (inputText: string) => {
      const title = this.getHonorific(this.readStore(), chatKey);
      const urls = Array.from(new Set(inputText.match(/https?:\/\/[^\s]+/gi) || []));
      if (urls.length === 0) {
        await reply(`⚠️ Dạ ${title}, em chưa thấy đường link nào trong tin nhắn. ${title} dán link (https://...) gửi lại giúp em nhé!`);
        return;
      }
      let syncedCount = 0;
      const savedLines: string[] = [];
      for (const u of urls) {
        const plat = /shopee|shp\.ee/i.test(u)
          ? 'shopee'
          : /tiktok/i.test(u)
            ? 'tiktok'
            : /facebook|fb\./i.test(u)
              ? 'facebook'
              : /youtube|youtu\.be/i.test(u)
                ? 'youtube'
                : 'other';
        const item = await globalMMOVault.addLink({
          platform: plat,
          originalUrl: u,
          note: `Gửi từ nút Gửi link aff (${title})`,
          chatId: chatKey,
        });
        if (item.syncedToSheet) syncedCount++;
        savedLines.push(`• ${u}`);
      }
      const summary = globalMMOVault.getRevenueSummary();
      const sheetUrl = globalMMOVault.read().sheets.shopee?.url || '';
      if (!isUtilityBot) {
        const data = this.readStore();
        this.recordMemory(data, chatKey, 'link', `Đã lưu ${urls.length} link aff vào Google Sheet: ${urls.join(', ')}`);
        this.writeStore(data);
      }

      if (isAffMeoBot) {
        const postsSheetUrl =
          globalMMOVault.read().sheets.videoKoc?.url ||
          'https://docs.google.com/spreadsheets/d/1-77Er_AWE7xOZID2jBC0JOKBpBt4BLo4zPtSI6as764/edit';
        const driveCfg = getChinaVideoDriveConfig();
        await reply(
          `✅ Đã nhận **${urls.length} link Affiliate** (Shopee / TikTok Shop) và lưu nguyên link vào Google Sheet!\n` +
            `📦 Kho hiện có: **${summary.totalLinks} link** (${summary.shopeeLinksCount} Shopee • ${urls.filter((u) => /tiktok/i.test(u)).length} TikTok Shop mới thêm)\n` +
            `📊 Đồng bộ Google Sheet: ${syncedCount}/${urls.length} dòng thành công.\n\n` +
            `${savedLines.slice(0, 12).join('\n')}` +
            (savedLines.length > 12 ? `\n… và ${savedLines.length - 12} link khác đã lưu đầy đủ.` : ''),
          [
            [
              { text: '🛒 Gửi thêm link Aff', callback_data: 'ag:aff_link_mode' },
              { text: `📋 Xem link Aff (${summary.totalLinks})`, callback_data: 'ag:aff_list' },
            ],
            [
              { text: '📊 Sheet Link Aff', url: sheetUrl || 'https://docs.google.com/spreadsheets/d/1Kwu1NVcbW5SkMiAtm_XXxC_eJriSr-SiSFDqmkfJpiY/edit' },
              { text: '📝 Sheet Bài Viết Đã Đăng', url: postsSheetUrl },
            ],
            [{ text: '☁️ Kho Google Drive', url: driveCfg.rootFolderUrl }],
          ]
        );
        return;
      }

      await reply(
        `✅ Dạ ${title}, em Vince đã nhận **${urls.length} link mới** và lưu vào Google Sheet!\n` +
          `📦 Kho hiện đã có **${summary.totalLinks} link** (${summary.shopeeLinksCount} link Shopee Aff).\n` +
          `📊 Đồng bộ Google Sheet: ${syncedCount}/${urls.length} dòng thành công.\n\n` +
          `${savedLines.slice(0, 6).join('\n')}`,
        [
          [
            { text: '🛒 Gửi thêm link aff', callback_data: 'ag:aff_link_mode' },
            { text: '🎬 Link video', callback_data: 'ag:video_link_mode' },
          ],
          ...(sheetUrl ? [[{ text: '📊 Mở Google Sheet Kho Link', url: sheetUrl }]] : []),
          [{ text: '🏠 Menu Vince', callback_data: 'ag:menu' }],
        ]
      );
    };

    const dispatchGitHubVideoWorker = async (opts: {
      videoUrl: string;
      orientation?: 'vertical' | 'horizontal';
      splitSec?: number;
      voice?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      const ghTok = this.getGitHubToken();
      if (!ghTok) return { ok: false, error: 'Chưa cấu hình GITHUB_TOKEN' };
      try {
        await axios.post(
          `https://api.github.com/repos/${DEFAULT_REPO}/actions/workflows/chinavideo-worker.yml/dispatches`,
          {
            ref: 'main',
            inputs: {
              chat_id: chatKey,
              video_url: opts.videoUrl,
              orientation: opts.orientation || 'vertical',
              split_sec: String(opts.splitSec ?? 45),
              voice: opts.voice || 'khanh_vy',
            },
          },
          { headers: this.ghHeaders(ghTok), timeout: 15000 }
        );
        return { ok: true };
      } catch (err: any) {
        return { ok: false, error: err?.response?.data?.message || err?.message || 'GitHub Actions dispatch error' };
      }
    };

    const handleVideoLinkDownload = async (inputText: string) => {
      const allUrls = Array.from(
        new Set((inputText.match(/https?:\/\/[^\s]+/gi) || []).map((u) => u.replace(/[),.;]+$/, '')))
      );
      if (allUrls.length === 0) {
        await reply('⚠️ Chưa thấy link video hợp lệ. Hãy gửi link từ YouTube, Facebook, Douyin, TikTok hoặc phimai.upco.vn!');
        return;
      }

      // LAZY FIFO QUEUE (0đ, tiết kiệm chi phí):
      // Không tải trước khi gửi link! Ghi thẳng link vào hàng đợi + Google Sheet (link mới nằm sau),
      // chỉ tải từng video đúng lúc đến giờ đăng, đăng xong tự xóa file tạm + xóa dòng chờ trên Sheet.
      if (isCatnAiBot) {
        const hasCatTikTok = Boolean(
          globalWorkflowStore.getCredentials()?.TIKTOK_CATNAI_ACCESS_TOKEN || process.env.TIKTOK_CATNAI_ACCESS_TOKEN
        );
        const catPlatforms: PublishPlatform[] = hasCatTikTok ? ['facebook_full', 'tiktok_full'] : ['facebook_full'];
        const q = globalSocialPublisher.enqueueLazyVideoLinks({
          chatId: chatKey,
          botToken,
          urls: allUrls,
          platforms: catPlatforms,
          intervalHours: 1,
          lazyEditOptions: { mode: 'original' },
          targetFacebookPageId: '1282948524895927',
          targetFacebookPageName: 'Loài mèo gắn link',
          targetTikTokKey: 'catnai',
        });
        const firstTime = q.jobs[0]?.scheduledAt
          ? new Date(q.jobs[0].scheduledAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
          : 'ngay bây giờ';
        await reply(
          `📥 **ĐÃ THÊM ${allUrls.length} LINK VÀO TAB \`HangCho_ConMeo\` (Loài mèo gắn link)**\n` +
            `• Cơ chế tiết kiệm: **KHÔNG tải trước** — đến giờ mới tải đúng video đó, đăng xong tự xóa khỏi Sheet & dọn file tạm!\n` +
            `• Link mới tự xếp **sau** các link cũ (cách nhau **1 tiếng / 1 bài**)\n` +
            `• Kênh đăng: ✅ Facebook **Loài mèo gắn link (1282948524895927)**${hasCatTikTok ? ' + ✅ TikTok Con mèo' : ''}\n` +
            `• Bài tiếp theo bắt đầu lúc: **${firstTime}**`
        );
        return;
      }

      // @chinavietsub_bot: save link(s) immediately & show interactive Settings Board WITHOUT downloading first!
      const batchState: IBatchVideoState = {
        urls: allUrls,
        intervalHours: 1,
        workMode: 'video',
        addVietsub: true,
        enableDubbing: true,
        ttsVoice: 'random',
        dubLanguage: 'vi',
        publishTargets: { facebook: true, tiktok: true, youtube: true },
        updatedAt: Date.now(),
      };
      this.batchVideoByChat.set(chatKey, batchState);
      await showBatchVideoBoard(batchState);
      return;

      const videoUrl = allUrls[0];
      await reply(`⏳ Đang tải video **KHÔNG LOGO** từ:\n${videoUrl}\n(Chờ vài giây nhé!)`);
      try {
        const dl = await downloadVideoNoWatermark(videoUrl);
        const state: IVideoPipelineState = {
          sourceUrl: videoUrl,
          platform: dl.platform,
          title: dl.title,
          videoPath: dl.filePath,
          durationSec: dl.durationSec,
          splitSeconds: 150,
          maxSourceSeconds: 0,
          addVietsub: true,
          blurBackground: true,
          ttsEngine: 'auto',
          ttsVoice: 'random',
          updatedAt: Date.now(),
        };
        this.videoPipelineByChat.set(chatKey, state);

        // Log video link to chatbot memory only on main assistant bot (ChinaVideo bot is stateless)
        if (!isChinaVideoBot) {
          const data = this.readStore();
          this.recordMemory(data, chatKey, 'link', `Video không logo (${dl.platform}): ${dl.title} — ${videoUrl}`);
          this.writeStore(data);
        }

        // Auto-upload raw video to Google Drive ChinaVideo/Video_Goc + clean old temp files
        const rawDrive = await uploadVideoToGoogleDrive(dl.filePath, 'Video_Goc', dl.fileName).catch(() => ({ uploaded: false } as any));
        cleanupOldPipelineMedia(45);

        // Send downloaded watermark-free video right to Telegram (skip upload if >49MB, go straight to pipeline board!)
        if (dl.sizeBytes <= 48 * 1024 * 1024) {
          await sendMediaFile(
            'sendVideo',
            'video',
            dl.filePath,
            `✅ Video KHÔNG LOGO (${dl.platform.toUpperCase()} • ${Math.round(dl.durationSec)}s): ${dl.title}`
          );
        }
        if (isCatnAiBot) {
          await publishDirectToCatnAiPage(
            state,
            `✅ Đã tải xong video không logo (${(dl.sizeBytes / 1024 / 1024).toFixed(1)} MB)!`
          );
          return;
        }
        await askVideoDurationPrompt(
          state,
          `✅ Đã tải xong video không logo (${(dl.sizeBytes / 1024 / 1024).toFixed(1)} MB)!` +
            (rawDrive?.uploaded && rawDrive.fileUrl ? `\n☁️ Đã lưu Google Drive (Video_Goc): ${rawDrive.fileUrl}` : '')
        );
      } catch (err: any) {
        // Automatic 0-VND failover to GitHub Actions 7GB RAM Worker when Render Free cannot download YouTube/heavy video
        const gha = await dispatchGitHubVideoWorker({ videoUrl, orientation: 'vertical', splitSec: 45, voice: 'khanh_vy' });
        if (gha.ok) {
          await reply(
            `🚀 Server Render bị giới hạn với link này → đã **tự động chuyển sang GitHub Actions Cloud (7 GB RAM • 0đ)**!\n` +
              `• Hệ thống đang tự chạy: Tải video → Tách âm thanh → Dịch/Đổi Tiểu Vinh review → Lồng tiếng KorvaTTS → Cắt clip + Vietsub + Mã QR.\n` +
              `⏳ Video thành phẩm sẽ tự gửi thẳng về đây sau khoảng **2–4 phút** (kể cả khi tắt máy tính)!`
          );
          return;
        }
        await reply(
          `❌ Chưa tải được video này:\n${err?.message || 'Lỗi tải video'}\n\nKiểm tra lại link công khai hoặc thử gửi trực tiếp file video nhé!`,
          [[{ text: '🎬 Thử lại Link video', callback_data: 'ag:video_link_mode' }, { text: '🏠 Menu chính', callback_data: 'ag:menu' }]]
        );
      }
    };

    const showMediaStudioMenu = async () => {
      const data = this.readStore();
      const title = this.getHonorific(data, chatKey);
      const vidModelId: AIVideoModelId = data.activeVideoModelByChat?.[chatKey] || 'wan2.2';
      const vidSpec = AI_VIDEO_MODELS[vidModelId] || AI_VIDEO_MODELS['wan2.2'];
      const bridge = this.getStudioBridgeStatus();
      const bridgeLine = bridge.online
        ? `🟢 Cầu nối Gemini Pro & Flow (${bridge.email}): ĐANG ONLINE`
        : `⚪ Cầu nối máy tính (${GOOGLE_PRIMARY_EMAIL}): Đang tắt`;
      await reply(
        `🎬 STUDIO ẢNH & VIDEO AI — TRỢ LÝ VINCE\n` +
          `• Model Video đang chọn: **${vidSpec.name}**\n` +
          `• Tài khoản Google AI Pro: ${GOOGLE_PRIMARY_EMAIL}\n` +
          `• ${bridgeLine}\n\n` +
          `Hỗ trợ 4 model tạo video AI hàng đầu:\n` +
          `• **Wan 2.2** (Alibaba) • **HunyuanVideo-1.5** (Tencent)\n` +
          `• **LTX-Video** (Lightricks) • **Google Flow Veo 3**`,
        [
          [
            { text: '🎨 Tạo Ảnh AI (Gemini Pro)', callback_data: 'ag:studio_image' },
            { text: `🎬 Tạo Video (${vidSpec.id})`, callback_data: 'ag:studio_video' },
          ],
          [
            { text: '🎞️ Chọn Model Video (Wan2.2 / Hunyuan / LTX)', callback_data: 'ag:vid_models' },
          ],
          [
            { text: '✨ Mở Gemini Pro', url: GEMINI_PRO_URL },
            { text: '🎥 Mở Google Flow (Veo 3)', url: GOOGLE_FLOW_URL },
          ],
          [
            { text: '🖌️ Mở Google Whisk', url: GOOGLE_WHISK_URL },
            { text: '⬅️ Menu Vince', callback_data: 'ag:menu' },
          ],
        ]
      );
    };

    const runGenerateImage = async (promptRaw: string) => {
      const { data, session } = this.getOrCreateSession(chatKey);
      const title = this.getHonorific(data, chatKey);
      const cleanIdea = promptRaw.trim();
      if (!cleanIdea) {
        await reply(`🎨 Dạ ${title}, cách dùng: \`/veanh Chú mèo phi hành gia trên sao Hỏa phong cách 4K điện ảnh\``);
        return;
      }

      void axios
        .post(`https://api.telegram.org/bot${botToken}/sendChatAction`, { chat_id: payload.chatId, action: 'upload_photo' }, { timeout: 5000 })
        .catch(() => undefined);

      // Step 1: Craft a studio-grade English prompt for Imagen 4 / Gemini Pro & Flux
      const llm = this.resolveSelectedLLM(chatKey, false);
      let enhancedPrompt = cleanIdea;
      try {
        const pRes = await globalAIRouter.routeAndExecute(
          [
            {
              role: 'system',
              content:
                'You are an expert Google Imagen 4 / Gemini Pro visual prompt engineer. Rewrite the user idea into ONE rich, vivid English image generation prompt (lighting, camera lens, composition, ultra-detailed). Output ONLY the prompt text, no quotes, no explanation, max 350 characters.',
            },
            { role: 'user', content: cleanIdea },
          ],
          'auto',
          llm.explicitProvider,
          { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model, temperature: 0.4, timeoutMs: 10000 }
        );
        if (pRes.text && pRes.text.trim().length >= 8) {
          enhancedPrompt = pRes.text.trim().replace(/^["'`]+|["'`]+$/g, '').slice(0, 450);
        }
      } catch {
        // fallback to raw prompt
      }

      // If local Google Studio Bridge (thu.dvc75@gmail.com) is ONLINE, queue real Gemini Pro Imagen 4 render!
      if (this.isStudioBridgeOnline()) {
        const job = this.enqueueStudioJob('gemini_image', String(payload.chatId), enhancedPrompt, cleanIdea);
        await reply(
          `✨ Dạ ${title}, Cầu nối **Google Gemini Pro (${GOOGLE_PRIMARY_EMAIL})** đang 🟢 ONLINE!\n` +
            `• Em Vince đã đẩy lệnh tạo ảnh thật (mã \`${job.id}\`) sang tài khoản Gemini Pro của ${title}.\n` +
            `• Prompt Imagen 4: \`${enhancedPrompt}\`\n\n` +
            `⏳ Ảnh gốc từ Gemini Pro sẽ được gửi thẳng về Telegram trong khoảng ~15–40 giây ạ!`
        );
      } else {
        // Step 2 (Bridge offline): Generate instant preview image right in Telegram (Cloudflare Flux 1 Schnell -> Pollinations)
        const creds = globalWorkflowStore.getCredentials() || {};
        const cfKey = String(creds.CLOUDFLARE_AI_API_KEY || process.env.CLOUDFLARE_AI_API_KEY || '').trim();
        const cfAccount = String(creds.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
        let sent = false;
        if (cfKey && cfAccount) {
          try {
            const imgRes = await axios.post(
              `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
              { prompt: enhancedPrompt },
              { headers: { Authorization: `Bearer ${cfKey}` }, timeout: 30000 }
            );
            const b64 = imgRes.data?.result?.image;
            if (b64) {
              const form = new FormData();
              form.append('chat_id', String(payload.chatId));
              form.append('caption', `🎨 Dạ ${title}, em Vince đã tạo xong ảnh xem trước cho: "${cleanIdea}"`);
              form.append('photo', new Blob([Buffer.from(b64, 'base64')], { type: 'image/jpeg' }), 'vince_ai_image.jpg');
              await axios.post(`https://api.telegram.org/bot${botToken}/sendPhoto`, form, { timeout: 25000 });
              sent = true;
            }
          } catch {
            // fallback to Pollinations
          }
        }
        if (!sent) {
          const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(enhancedPrompt)}?width=1024&height=1024&nologo=true`;
          await axios
            .post(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
              chat_id: payload.chatId,
              photo: fallbackUrl,
              caption: `🎨 Dạ ${title}, em Vince đã tạo xong ảnh xem trước cho: "${cleanIdea}"`,
            })
            .catch(async () => reply(`🎨 Dạ ${title}, link ảnh xem trước của ${title} ạ:\n${fallbackUrl}`));
        }

        // Step 3: Send Gemini Pro / Imagen 4 prompt card with 1-tap links to thu.dvc75@gmail.com
        await reply(
          `✨ Nếu ${title} muốn render bản **Gemini Pro / Imagen 4** (${GOOGLE_PRIMARY_EMAIL}), ${title} bật \`start-google-studio-bridge.bat\` trên máy để em tự chạy, hoặc chạm copy prompt chuẩn dưới đây rồi bấm mở Gemini Pro ạ:\n\n` +
            `\`${enhancedPrompt}\``,
          [
            [
              { text: '✨ Mở Gemini Pro (thu.dvc75)', url: GEMINI_PRO_URL },
              { text: '🎬 Mở Google Flow', url: GOOGLE_FLOW_URL },
            ],
            [
              { text: '🎬 Biến ảnh này thành Video Flow', callback_data: 'ag:studio_video' },
              { text: '🎨 Tạo ảnh khác', callback_data: 'ag:studio_image' },
            ],
          ]
        );
      }

      // Save to session + long-term memory only on main assistant bot (ChinaVideo bot has no chat memory)
      if (!isChinaVideoBot) {
        const nowIso = new Date().toISOString();
        session.messages.push({ role: 'user', content: `[${title} yêu cầu tạo ảnh AI]: ${cleanIdea}`, at: nowIso });
        session.messages.push({ role: 'assistant', content: `Em Vince đã tạo ảnh AI và xuất prompt Gemini Pro/Imagen 4: ${enhancedPrompt}`, at: nowIso });
        this.recordMemory(data, chatKey, 'image_gen', `Tạo ảnh AI: ${cleanIdea}`, `Prompt Gemini Pro/Imagen 4: ${enhancedPrompt}`);
        session.updatedAt = nowIso;
        this.writeStore(data);
      }
    };

    const runGenerateVideo = async (promptRaw: string) => {
      const { data, session } = this.getOrCreateSession(chatKey);
      const title = this.getHonorific(data, chatKey);
      const cleanIdea = promptRaw.trim();
      if (!cleanIdea) {
        await reply(`🎬 Dạ ${title}, cách dùng: \`/taovideo Video quảng cáo nước hoa sang trọng quay slow-motion 9:16 dưới ánh đèn vàng\``);
        return;
      }

      void axios
        .post(`https://api.telegram.org/bot${botToken}/sendChatAction`, { chat_id: payload.chatId, action: 'typing' }, { timeout: 5000 })
        .catch(() => undefined);

      const llm = this.resolveSelectedLLM(chatKey, false);
      const aiRes = await globalAIRouter.routeAndExecute(
        [
          {
            role: 'system',
            content:
              `Tên của bạn là Vince — trợ lý đạo diễn video AI chuyên viết prompt cho Google Flow (Veo 3) & Gemini Pro.\n` +
              `Luôn xưng "em" và gọi người dùng là "${title}".\n` +
              `Với ý tưởng video của ${title}, hãy trả lời gọn đẹp trên điện thoại theo đúng 4 phần:\n` +
              `1. 🎬 Prompt chuẩn Google Flow / Veo 3 (tiếng Anh — bọc trong cặp dấu \`...\` để chạm 1 cái là copy, ghi rõ chủ thể, hành động, chuyển động máy quay, ánh sáng, phong cách điện ảnh, tỉ lệ khung hình và âm thanh/SFX).\n` +
              `2. 📐 Thông số gợi ý trong Google Flow (Aspect ratio 9:16 hay 16:9, chế độ Text-to-Video hay Frames-to-Video, độ dài).\n` +
              `3. 🎞️ Kịch bản mở rộng 2 cảnh tiếp theo (nếu ${title} muốn nối cảnh bằng Scene Builder trong Flow).\n` +
              `4. Kết thúc bằng 1 câu hỏi ngắn xem ${title} có muốn em tạo luôn ảnh khung hình đầu tiên (Keyframe) để đưa vào Flow không.`,
          },
          { role: 'user', content: `Ý tưởng video AI: ${cleanIdea}` },
        ],
        'auto',
        llm.explicitProvider,
        { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model, temperature: 0.4, timeoutMs: 12000 }
      );

      // Extract the English cinematic video prompt inside backticks if available
      const backtickMatch = aiRes.text.match(/`([^`]{20,700})`/);
      const veoPrompt = (backtickMatch?.[1] || cleanIdea).trim();
      const selectedModelId: AIVideoModelId = data.activeVideoModelByChat?.[chatKey] || 'wan2.2';
      const selectedSpec = AI_VIDEO_MODELS[selectedModelId] || AI_VIDEO_MODELS['wan2.2'];
      const isHorizontal = /(ngang|16:9|youtube|landscape)/i.test(cleanIdea);

      if (selectedModelId !== 'google-flow') {
        const gen = await generateOpenSourceAIVideo({
          modelId: selectedModelId,
          prompt: veoPrompt,
          orientation: isHorizontal ? 'horizontal' : 'vertical',
        });
        if (gen.ok && gen.filePath) {
          await sendMediaFile(
            'sendVideo',
            'video',
            gen.filePath,
            `🎬 Dạ ${title}, video AI tạo bởi **${gen.providerUsed}** (${isHorizontal ? '16:9 Ngang' : '9:16 Dọc'}):\n${cleanIdea}`
          );
          await reply(`✅ Đã render xong bằng **${selectedSpec.name}**!\n\n${aiRes.text}`, [
            [
              { text: '🎞️ Đổi Model Video AI', callback_data: 'ag:vid_models' },
              { text: '🎬 Tạo video khác', callback_data: 'ag:studio_video' },
            ],
          ]);
        } else {
          await reply(
            `🎬 Dạ ${title}, em Vince đã chuẩn bị Prompt tối ưu cho **${selectedSpec.name}** (${isHorizontal ? '16:9 Ngang' : '9:16 Dọc'}):\n\n${aiRes.text}\n\n` +
              `💡 *Ghi chú:* Để render thẳng MP4 tự động bằng **${selectedSpec.name}**, ${title} thêm \`HF_TOKEN\` (miễn phí tại huggingface.co/settings/tokens) hoặc \`FAL_KEY\` vào Render — hoặc bấm nút dưới để chạy miễn phí trên HuggingFace Space / Google Flow ngay ạ!`,
            [
              [
                { text: `🚀 Chạy ${selectedSpec.id} trên HF Space`, url: selectedSpec.hfSpaceUrl },
                { text: '🎬 Mở Google Flow (Veo 3)', url: GOOGLE_FLOW_URL },
              ],
              [
                { text: '🎞️ Đổi Model (Wan2.2 / Hunyuan / LTX)', callback_data: 'ag:vid_models' },
                { text: '🎨 Tạo ảnh Keyframe', callback_data: 'ag:studio_image' },
              ],
            ]
          );
        }
      } else if (this.isStudioBridgeOnline()) {
        const job = this.enqueueStudioJob('flow_video', String(payload.chatId), veoPrompt, cleanIdea);
        await reply(
          `🎬 Dạ ${title}, Cầu nối **Google Flow — Veo 3 (${GOOGLE_PRIMARY_EMAIL})** đang 🟢 ONLINE!\n` +
            `• Em Vince đã tự động đẩy lệnh render video thật (mã \`${job.id}\`) sang Google Flow.\n` +
            `• Video MP4 xong em sẽ gửi thẳng về Telegram cho ${title} trong ~1–3 phút ạ!\n\n${aiRes.text}`,
          [
            [
              { text: '🎬 Mở Google Flow — Veo 3', url: GOOGLE_FLOW_URL },
              { text: '🎞️ Đổi Model Video AI', callback_data: 'ag:vid_models' },
            ],
          ]
        );
      } else {
        await reply(
          `🎬 Dạ ${title}, em Vince đã chuẩn bị xong gói Prompt Video AI chuẩn **Google Flow (Veo 3)** cho tài khoản \`${GOOGLE_PRIMARY_EMAIL}\`:\n\n${aiRes.text}`,
          [
            [
              { text: '🎬 Mở Google Flow — Veo 3 (thu.dvc75)', url: GOOGLE_FLOW_URL },
              { text: '✨ Mở Gemini Pro', url: GEMINI_PRO_URL },
            ],
            [
              { text: '🎞️ Đổi Model (Wan2.2 / Hunyuan / LTX)', callback_data: 'ag:vid_models' },
              { text: '🎨 Tạo ảnh Keyframe', callback_data: 'ag:studio_image' },
            ],
          ]
        );
      }

      if (!isChinaVideoBot) {
        const nowIso = new Date().toISOString();
        session.messages.push({ role: 'user', content: `[${title} yêu cầu tạo video AI Google Flow]: ${cleanIdea}`, at: nowIso });
        session.messages.push({ role: 'assistant', content: aiRes.text, at: nowIso });
        this.recordMemory(data, chatKey, 'text', `Tạo video AI Google Flow: ${cleanIdea}`, aiRes.text.slice(0, 450));
        session.updatedAt = nowIso;
        this.writeStore(data);
      }
    };

    const showProvidersMenu = async () => {
      const llm = this.resolveSelectedLLM(chatKey);
      const buttons = PROVIDER_CATALOG.map((p) => [{ text: p.label, callback_data: `ag:prov:${p.id}` }]);
      buttons.push([{ text: '⬅️ Menu chính', callback_data: 'ag:menu' }]);
      await reply(
        `🤖 CHỌN AI PROVIDER (Đang dùng: ${llm.providerLabel})\nChọn nhà cung cấp để xem danh sách Model (Code / Ảnh / PDF / Video):`,
        buttons
      );
    };

    const showModelsForProvider = async (providerId: string) => {
      const preset = PROVIDER_CATALOG.find((p) => p.id === providerId);
      if (!preset) return showProvidersMenu();
      const buttons = preset.models.map((m, idx) => [
        { text: `${m.tag}`, callback_data: `ag:setm:${providerId}:${idx}` },
      ]);
      buttons.push([
        { text: '⬅️ Đổi Provider', callback_data: 'ag:providers' },
        { text: '🏠 Menu chính', callback_data: 'ag:menu' },
      ]);
      await reply(`🎯 MODELS CỦA ${preset.label}:\nBấm chọn model bạn muốn dùng ngay:`, buttons);
    };

    const showProjectsMenu = async () => {
      const repos = await this.listGitHubRepos();
      const vinceProjects = globalWorkflowStore.getProjects();
      const buttons: Array<Array<{ text: string; callback_data: string }>> = [];

      for (const r of repos.slice(0, 6)) {
        buttons.push([{ text: `📦 GitHub: ${r.fullName}`, callback_data: `ag:sel_repo:${r.fullName}` }]);
      }
      for (const p of vinceProjects.slice(0, 5)) {
        buttons.push([{ text: `⚡ VinceAuto: ${p.name.slice(0, 32)}`, callback_data: `ag:sel_vince:${p.id}` }]);
      }
      buttons.push([{ text: '⬅️ Menu chính', callback_data: 'ag:menu' }]);

      await reply(
        `📁 DANH SÁCH PROJECT & REPOSITORY (${repos.length} GitHub • ${vinceProjects.length} VinceAuto)\nChọn dự án để Antigravity làm việc:`,
        buttons
      );
    };

    const showHistoryMenu = async () => {
      const data = this.readStore();
      if (data.sessions.length === 0) {
        await reply('💬 Chưa có lịch sử chat nào. Nhắn bất kỳ câu hỏi/yêu cầu code nào để bắt đầu!', [
          [{ text: '⬅️ Menu chính', callback_data: 'ag:menu' }],
        ]);
        return;
      }
      const buttons: Array<Array<{ text: string; callback_data: string }>> = data.sessions.slice(0, 8).map((s) => [
        {
          text: `💬 ${s.title.slice(0, 30)} (${s.messages.length} tin)`,
          callback_data: `ag:open_chat:${s.id}`,
        },
      ]);
      buttons.push([
        { text: '🆕 Tạo Chat Mới', callback_data: 'ag:newchat' },
        { text: '⬅️ Menu chính', callback_data: 'ag:menu' },
      ]);
      await reply(`💬 LỊCH SỬ CHAT ANTIGRAVITY (${data.sessions.length} phiên)\nBấm chọn phiên để xem lại & chat tiếp:`, buttons);
    };

    const showFilesMenu = async (dirPath = '') => {
      const data = this.readStore();
      const repo = data.activeRepoByChat[chatKey] || DEFAULT_REPO;
      const entries = await this.listRepoFiles(repo, dirPath);
      if (entries.length === 0) {
        await reply(`📂 Không tìm thấy file nào ở "${repo}/${dirPath}".`, [[{ text: '⬅️ Menu chính', callback_data: 'ag:menu' }]]);
        return;
      }
      const buttons: Array<Array<{ text: string; callback_data: string }>> = [];
      for (const item of entries.slice(0, 12)) {
        const cb = item.type === 'dir' ? `ag:files:${item.path}` : `ag:read:${item.path}`;
        if (cb.length <= 62) {
          buttons.push([{ text: `${item.type === 'dir' ? '📁' : '📄'} ${item.name}`, callback_data: cb }]);
        }
      }
      buttons.push([{ text: '⬅️ Menu chính', callback_data: 'ag:menu' }]);
      await reply(`📂 ${repo}/${dirPath || '(root)'}\nBấm để mở thư mục hoặc đọc file (hoặc gõ /read <đường_dẫn>):`, buttons);
    };

    const runEditOrCreateFile = async (mode: 'editcode' | 'createfile', input: string) => {
      const sep = input.indexOf('|');
      if (sep === -1) {
        await reply(
          mode === 'editcode'
            ? '⚠️ Cú pháp: `/editcode đường_dẫn_file | yêu cầu sửa`\nVD: `/editcode README.md | Thêm mục hướng dẫn bot Telegram`'
            : '⚠️ Cú pháp: `/createfile đường_dẫn_file | mô tả nội dung`\nVD: `/createfile docs/notes.md | Viết ghi chú dự án`'
        );
        return;
      }
      const filePath = input.slice(0, sep).trim();
      const instruction = input.slice(sep + 1).trim();
      const data = this.readStore();
      const repo = data.activeRepoByChat[chatKey] || DEFAULT_REPO;

      await reply(`⚡ Antigravity Cloud đang ${mode === 'editcode' ? 'đọc & sửa' : 'tạo mới'} file \`${filePath}\` trong \`${repo}\`...`);
      const existing = mode === 'editcode' ? await this.readRepoFile(repo, filePath) : null;
      if (mode === 'editcode' && !existing) {
        await reply(`❌ Không tìm thấy file \`${filePath}\` trong repo \`${repo}\`. Dùng /files để kiểm tra đường dẫn.`);
        return;
      }

      const aiRes = await globalAIRouter.routeAndExecute(
        [
          {
            role: 'system',
            content:
              'Bạn là Antigravity Senior Engineer. Chỉ trả về TOÀN BỘ nội dung file code/text hoàn chỉnh sau khi chỉnh sửa (KHÔNG bọc ``` markdown, KHÔNG giải thích thừa).',
          },
          {
            role: 'user',
            content:
              mode === 'editcode'
                ? `File: ${filePath}\nYêu cầu sửa: ${instruction}\n\nNội dung hiện tại:\n${existing!.content.slice(0, 14000)}`
                : `Tạo file mới: ${filePath}\nMô tả yêu cầu: ${instruction}`,
          },
        ],
        'auto',
        'agy',
        { temperature: 0.15 }
      );

      const newContent = aiRes.text.replace(/^```[a-zA-Z0-9_-]*\n?/, '').replace(/\n?```$/, '').trim();
      const commitRes = await this.commitRepoFile(
        repo,
        filePath,
        newContent,
        `feat(antigravity-mobile): ${instruction.slice(0, 65)}`,
        existing?.sha
      );

      if (commitRes.ok) {
        await reply(
          `✅ ĐÃ ${mode === 'editcode' ? 'SỬA' : 'TẠO'} FILE & COMMIT THẲNG LÊN GITHUB (KHÔNG CẦN BẬT MÁY)!\n` +
            `• Repo: ${repo}\n` +
            `• File: ${filePath}\n` +
            `• Commit: ${commitRes.commitUrl}\n` +
            `🚀 Render/Vercel sẽ tự động deploy bản mới sau ~1–2 phút!`,
          [[{ text: '📂 Xem Files', callback_data: 'ag:files:' }, { text: '⬅️ Menu chính', callback_data: 'ag:menu' }]]
        );
      } else {
        await reply(
          `⚠️ AGY Agent đã sinh xong code cho \`${filePath}\`, nhưng chưa commit được lên GitHub:\n${commitRes.error}\n\n📄 Đoạn code xem trước:\n${newContent.slice(0, 1500)}`
        );
      }
    };

    // 1. Handle Inline Keyboard Callbacks (ag:...)
    if (cbData.startsWith('ag:')) {
      const parts = cbData.split(':');
      const action = parts[1];
      const val = parts.slice(2).join(':');

      if (action === 'pc_screenshot') {
        const job = this.enqueueStudioJob('pc_screenshot', chatKey, 'capture', 'Chụp màn hình PC');
        await answerCb('Đã gửi lệnh chụp màn hình!');
        if (this.isStudioBridgeOnline()) {
          await reply(`📸 Đang chụp màn hình PC và gửi về đây... (Job \`${job.id}\`)`);
        } else {
          await reply(
            `⚠️ Đã xếp lệnh chụp màn hình (\`${job.id}\`), nhưng **Cầu nối PC đang Offline**.\n` +
              `Hãy mở \`start-pc-antigravity-bridge.bat\` trên máy tính Windows để bot chụp & gửi ảnh ngay!`
          );
        }
        return true;
      }
      if (action === 'agy_prompt') {
        const agyModel = this.readStore().activeAntigravityModelByChat?.[chatKey] || 'pro';
        this.pendingInput.set(chatKey, { type: 'agy_prompt', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Nhập prompt gửi Antigravity');
        await reply(
          `💬 Nhập nội dung **prompt** bạn muốn gửi vào **Antigravity** (Model đang chọn: **${agyModel}**):\n` +
            `*(Hoặc dùng nhanh: \`/agy <nội dung prompt>\`)*`
        );
        return true;
      }
      if (action === 'agy_model_menu') {
        const cur = this.readStore().activeAntigravityModelByChat?.[chatKey] || 'pro';
        await answerCb();
        await reply(
          `🧠 **Chọn Model Antigravity**\n• Đang dùng: **${cur}**\nChọn model mới bên dưới:`,
          [
            [{ text: `${cur === 'flash_lite' ? '✅ ' : ''}⚡ Flash Lite (nhanh, nhẹ)`, callback_data: 'ag:agy_model:flash_lite' }],
            [{ text: `${cur === 'flash' ? '✅ ' : ''}🚀 Flash (cân bằng)`, callback_data: 'ag:agy_model:flash' }],
            [{ text: `${cur === 'pro' ? '✅ ' : ''}🧠 Pro (mạnh nhất)`, callback_data: 'ag:agy_model:pro' }],
            [{ text: '🏠 Menu chính', callback_data: 'ag:menu' }],
          ]
        );
        return true;
      }
      if (action === 'agy_model') {
        const nextModel = ['flash_lite', 'flash', 'pro'].includes(val) ? val : 'pro';
        const data = this.readStore();
        data.activeAntigravityModelByChat = data.activeAntigravityModelByChat || {};
        data.activeAntigravityModelByChat[chatKey] = nextModel;
        this.writeStore(data);
        this.enqueueStudioJob('agy_switch_model', chatKey, nextModel, 'Đổi model Antigravity', nextModel);
        await answerCb(`Đã chuyển Model AGY -> ${nextModel}`);
        await reply(
          `✅ Đã đổi Model Antigravity sang **${nextModel}**!` +
            (this.isStudioBridgeOnline() ? '' : '\n⚠️ Cầu nối PC đang Offline — mở `start-pc-antigravity-bridge.bat` để áp dụng trên PC.'),
          [
            [
              { text: '💬 Gửi prompt Antigravity', callback_data: 'ag:agy_prompt' },
              { text: '📸 Chụp màn hình PC', callback_data: 'ag:pc_screenshot' },
            ],
            [{ text: '🏠 Menu chính', callback_data: 'ag:menu' }],
          ]
        );
        return true;
      }
      if (action === 'pc_tab_menu') {
        await answerCb();
        await reply(
          `🔄 **Đổi Tab / Cửa sổ trên PC**\nChọn thao tác chuyển nhanh (xong sẽ chụp ảnh gửi về ngay):`,
          [
            [
              { text: '🔄 Tab tiếp (Ctrl+Tab)', callback_data: 'ag:pc_tab:ctrl_tab' },
              { text: '⬅️ Tab trước (Ctrl+Shift+Tab)', callback_data: 'ag:pc_tab:ctrl_shift_tab' },
            ],
            [
              { text: '🪟 Đổi cửa sổ (Alt+Tab)', callback_data: 'ag:pc_tab:alt_tab' },
              { text: '📸 Chụp màn hình', callback_data: 'ag:pc_screenshot' },
            ],
            [{ text: '🏠 Menu chính', callback_data: 'ag:menu' }],
          ]
        );
        return true;
      }
      if (action === 'pc_tab') {
        const mode = ['ctrl_tab', 'ctrl_shift_tab', 'alt_tab'].includes(val) ? val : 'ctrl_tab';
        const job = this.enqueueStudioJob('pc_switch_tab', chatKey, mode, `Đổi tab (${mode})`);
        await answerCb(`Đang chuyển (${mode})...`);
        await reply(
          this.isStudioBridgeOnline()
            ? `🔄 Đang đổi tab/cửa sổ (\`${mode}\`, Job \`${job.id}\`) và chụp ảnh xác nhận...`
            : `⚠️ Đã xếp lệnh đổi tab (\`${job.id}\`), nhưng Cầu nối PC đang Offline — hãy bật \`start-pc-antigravity-bridge.bat\` trên Windows.`
        );
        return true;
      }
      if (action === 'pc_app_menu') {
        await answerCb();
        await reply(
          `🖥️ **Mở Ứng Dụng trên PC**\nChọn app mở nhanh hoặc gõ tên app bất kỳ:`,
          [
            [
              { text: '🚀 Antigravity', callback_data: 'ag:pc_app:antigravity' },
              { text: '🌐 Chrome', callback_data: 'ag:pc_app:chrome' },
            ],
            [
              { text: '✈️ Telegram', callback_data: 'ag:pc_app:telegram' },
              { text: '📁 File Explorer', callback_data: 'ag:pc_app:explorer' },
            ],
            [
              { text: '⌨️ Gõ tên app khác', callback_data: 'ag:pc_app_custom' },
              { text: '🏠 Menu chính', callback_data: 'ag:menu' },
            ],
          ]
        );
        return true;
      }
      if (action === 'pc_app') {
        const appKey = (val || 'antigravity').trim();
        const job = this.enqueueStudioJob('pc_open_app', chatKey, appKey, `Mở app ${appKey}`);
        await answerCb(`Đang mở ${appKey}...`);
        await reply(
          this.isStudioBridgeOnline()
            ? `🖥️ Đang mở **${appKey}** trên PC (Job \`${job.id}\`) và chụp ảnh xác nhận...`
            : `⚠️ Đã xếp lệnh mở **${appKey}** (\`${job.id}\`), nhưng Cầu nối PC đang Offline — hãy bật \`start-pc-antigravity-bridge.bat\` trên Windows.`
        );
        return true;
      }
      if (action === 'pc_app_custom') {
        this.pendingInput.set(chatKey, { type: 'pc_open_app', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Nhập tên app muốn mở');
        await reply('⌨️ Gõ tên ứng dụng muốn mở trên PC (vd: `notepad`, `calc`, `code`, `capcut`, `spotify`):');
        return true;
      }
      if (action === 'jobs_today') {
        const cat = (['all', 'ai', 'video', 'marketing'].includes(val) ? val : 'all') as RemoteJobCategory;
        const labelMap: Record<RemoteJobCategory, string> = {
          all: 'Tất cả mới nhất',
          ai: 'AI / Automation',
          video: 'Design / Video',
          marketing: 'Marketing / Content',
        };
        await answerCb(`Đang săn job ${labelMap[cat]}...`);
        const jobs = await fetchTodayRemoteJobs({ category: cat, limit: 8 });
        await reply(formatRemoteJobsMessage(jobs, labelMap[cat]), [
          [
            { text: `${cat === 'all' ? '✅ ' : ''}🌐 Tất cả`, callback_data: 'ag:jobs_today:all' },
            { text: `${cat === 'ai' ? '✅ ' : ''}🤖 AI / Auto`, callback_data: 'ag:jobs_today:ai' },
          ],
          [
            { text: `${cat === 'video' ? '✅ ' : ''}🎨 Design / Video`, callback_data: 'ag:jobs_today:video' },
            { text: `${cat === 'marketing' ? '✅ ' : ''}📣 Marketing`, callback_data: 'ag:jobs_today:marketing' },
          ],
          [{ text: '🏠 Menu chính', callback_data: 'ag:menu' }],
        ]);
        return true;
      }
      if (action === 'menu') {
        await answerCb();
        await showMainMenu();
        return true;
      }
      if (action === 'providers') {
        await answerCb('Đang mở danh sách Provider...');
        await showProvidersMenu();
        return true;
      }
      if (action === 'prov') {
        await answerCb();
        await showModelsForProvider(val);
        return true;
      }
      if (action === 'setm') {
        const [pid, idxStr] = val.split(':');
        const preset = PROVIDER_CATALOG.find((p) => p.id === pid);
        const chosen = preset?.models[Number(idxStr)];
        if (preset && chosen) {
          const data = this.readStore();
          data.activeModelByChat = data.activeModelByChat || {};
          data.activeModelByChat[chatKey] = { providerId: preset.id, model: chosen.id };
          this.writeStore(data);
          await answerCb(`Đã chuyển sang ${chosen.id}`);
          await reply(`✅ Đã chuyển AI sang:\n• Provider: ${preset.label}\n• Model: ${chosen.id}\n• Năng lực: ${chosen.tag}`, [
            [{ text: '🤖 Đổi Model khác', callback_data: 'ag:providers' }, { text: '🏠 Menu chính', callback_data: 'ag:menu' }],
          ]);
        }
        return true;
      }
      if (action === 'projects') {
        await answerCb('Đang tải danh sách Project...');
        await showProjectsMenu();
        return true;
      }
      if (action === 'history') {
        await answerCb('Đang tải lịch sử chat...');
        await showHistoryMenu();
        return true;
      }
      if (action === 'newchat') {
        await answerCb('Đã tạo phiên chat mới');
        this.getOrCreateSession(chatKey, true);
        await reply('🆕 Đã bắt đầu phiên chat Antigravity mới! Hãy nhắn yêu cầu của bạn:', [
          [{ text: '📁 Đổi Project', callback_data: 'ag:projects' }, { text: '⬅️ Menu chính', callback_data: 'ag:menu' }],
        ]);
        return true;
      }
      if (action === 'sel_repo') {
        const data = this.readStore();
        data.activeRepoByChat[chatKey] = val;
        this.writeStore(data);
        await answerCb(`Đã chọn ${val}`);
        await reply(`✅ Đã chuyển Project sang GitHub Repo: ${val}`, [
          [{ text: '📂 Duyệt File Code', callback_data: 'ag:files:' }, { text: '✏️ Sửa Code Cloud', callback_data: 'ag:edit_hint' }],
        ]);
        return true;
      }
      if (action === 'sel_vince') {
        const proj = globalWorkflowStore.getProject(val);
        const wfs = globalWorkflowStore.getWorkflowsByProject(val);
        const lines = wfs.map((w, i) => `${i + 1}. ${w.active ? '🟢' : '⚪'} ${w.name}`).join('\n');
        await answerCb('Đã mở dự án VinceAuto');
        await reply(
          `⚡ Dự án VinceAuto: ${proj?.name || val}\n(${wfs.length} workflows)\n\n${lines || '(Trống)'}\n\nGõ /workflows để hiện nút Chạy / Sửa / Xóa từng workflow.`,
          [[{ text: '⬅️ Danh sách Project', callback_data: 'ag:projects' }]]
        );
        return true;
      }
      if (action === 'open_chat') {
        const data = this.readStore();
        const found = data.sessions.find((s) => s.id === val);
        if (!found) {
          await answerCb('Không tìm thấy phiên chat');
          return true;
        }
        data.activeSessionByChat[chatKey] = found.id;
        data.activeRepoByChat[chatKey] = found.projectRepo;
        this.writeStore(data);
        const preview = found.messages
          .slice(-4)
          .map((m) => `${m.role === 'user' ? '👤 Bạn' : '🤖 AGY'}: ${m.content.slice(0, 260)}`)
          .join('\n\n');
        await answerCb('Đã mở phiên chat');
        await reply(
          `💬 Đã mở lại phiên: ${found.title}\n📁 Project: ${found.projectRepo}\n\n${preview || '(Chưa có tin nhắn)'}\n\n👉 Nhắn tiếp bên dưới để tiếp tục cuộc trò chuyện này!`,
          [[{ text: '🆕 Tạo Chat Mới', callback_data: 'ag:newchat' }, { text: '⬅️ Menu chính', callback_data: 'ag:menu' }]]
        );
        return true;
      }
      if (action === 'files') {
        await answerCb('Đang đọc thư mục...');
        await showFilesMenu(val);
        return true;
      }
      if (action === 'read') {
        const data = this.readStore();
        const repo = data.activeRepoByChat[chatKey] || DEFAULT_REPO;
        await answerCb('Đang đọc file...');
        const f = await this.readRepoFile(repo, val);
        if (!f) {
          await reply(`❌ Không đọc được file ${val} trong ${repo}.`);
          return true;
        }
        await reply(`📄 ${repo}/${val} (${f.source}):\n\n${f.content.slice(0, 3500)}`, [
          [{ text: '✏️ Sửa file này', callback_data: 'ag:edit_hint' }, { text: '📂 Quay lại Files', callback_data: 'ag:files:' }],
        ]);
        return true;
      }
      if (action === 'edit_hint') {
        this.pendingInput.set(chatKey, { type: 'editcode', expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Nhập đường dẫn | yêu cầu sửa');
        await reply('✏️ Nhắn theo mẫu:\n`đường_dẫn_file | yêu cầu chỉnh sửa`\nVD: `README.md | Thêm mô tả cho @VinceUng_bot`');
        return true;
      }
      if (action === 'create_hint') {
        this.pendingInput.set(chatKey, { type: 'createfile', expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Nhập đường dẫn | mô tả file mới');
        await reply('✨ Nhắn theo mẫu:\n`đường_dẫn_file | mô tả nội dung file mới`\nVD: `docs/mobile-guide.md | Hướng dẫn dùng bot trên điện thoại`');
        return true;
      }
      if (action === 'title_menu') {
        await answerCb();
        await showTitleSetupPrompt(false);
        return true;
      }
      if (action === 'set_title') {
        const chosenTitle = val.trim().slice(0, 30) || 'Sếp';
        const data = this.readStore();
        data.preferredTitleByChat = data.preferredTitleByChat || {};
        data.preferredTitleByChat[chatKey] = chosenTitle;
        this.writeStore(data);
        await answerCb(`Em sẽ gọi là ${chosenTitle}`);
        await reply(
          `✅ Dạ ${chosenTitle}! Em là Vince — từ giờ em sẽ luôn gọi ${chosenTitle} là "${chosenTitle}" và xưng "em" ạ.\n\n${chosenTitle} cần em hỗ trợ việc gì cứ nhắn trực tiếp cho em nhé!`,
          [[{ text: '🏠 Menu Vince', callback_data: 'ag:menu' }]]
        );
        return true;
      }
      if (action === 'set_title_custom') {
        this.pendingInput.set(chatKey, { type: 'set_title', expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Nhập cách gọi mong muốn');
        await reply('✏️ Dạ, em là Vince. Em nên gọi mình là gì ạ? Nhắn trực tiếp danh xưng (VD: `Boss Vinh`, `Sếp`, `Anh Vinh`):');
        return true;
      }
      if (action === 'studio') {
        await answerCb();
        await showMediaStudioMenu();
        return true;
      }
      if (action === 'vid_models') {
        const data = this.readStore();
        const title = this.getHonorific(data, chatKey);
        const cur = data.activeVideoModelByChat?.[chatKey] || 'wan2.2';
        await answerCb('Chọn Model Video AI');
        await reply(
          `🎞️ Dạ ${title}, chọn Model Tạo Video AI (hiện tại: **${AI_VIDEO_MODELS[cur]?.name || cur}**):`,
          [
            [{ text: `${cur === 'wan2.2' ? '✅ ' : ''}🎬 Wan 2.2 (Alibaba — Điện ảnh)`, callback_data: 'ag:set_vid_model:wan2.2' }],
            [{ text: `${cur === 'hunyuan1.5' ? '✅ ' : ''}🎥 HunyuanVideo-1.5 (Tencent — 8.3B)`, callback_data: 'ag:set_vid_model:hunyuan1.5' }],
            [{ text: `${cur === 'ltx-video' ? '✅ ' : ''}⚡ LTX-Video (Lightricks — Siêu nhanh)`, callback_data: 'ag:set_vid_model:ltx-video' }],
            [{ text: `${cur === 'google-flow' ? '✅ ' : ''}✨ Google Flow — Veo 3 (${GOOGLE_PRIMARY_EMAIL})`, callback_data: 'ag:set_vid_model:google-flow' }],
            [{ text: '⬅️ Quay lại Studio', callback_data: 'ag:studio' }],
          ]
        );
        return true;
      }
      if (action === 'set_vid_model') {
        const chosen = (['wan2.2', 'hunyuan1.5', 'ltx-video', 'google-flow'].includes(val) ? val : 'wan2.2') as AIVideoModelId;
        const data = this.readStore();
        data.activeVideoModelByChat = data.activeVideoModelByChat || {};
        data.activeVideoModelByChat[chatKey] = chosen;
        this.writeStore(data);
        const spec = AI_VIDEO_MODELS[chosen];
        const title = this.getHonorific(data, chatKey);
        await answerCb(`Đã chọn ${spec.name}`);
        await reply(
          `✅ Dạ ${title}, em Vince đã đổi Model tạo video AI sang **${spec.name}**!\n• ${spec.tag}\n• Repo: ${spec.githubUrl}`,
          [
            [{ text: '🎬 Tạo Video AI ngay', callback_data: 'ag:studio_video' }, { text: '🎞️ Đổi Model khác', callback_data: 'ag:vid_models' }],
          ]
        );
        return true;
      }
      if (action === 'studio_image') {
        const title = this.getHonorific(this.readStore(), chatKey);
        this.pendingInput.set(chatKey, { type: 'studio_image', expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Nhập ý tưởng ảnh AI');
        await reply(`🎨 Dạ ${title}, ${title} muốn em Vince tạo ảnh gì ạ?\n(Cứ mô tả tự nhiên bằng tiếng Việt, em sẽ vừa vẽ ảnh gửi ngay lên đây vừa xuất Prompt chuẩn Gemini Pro / Imagen 4 ạ!)`);
        return true;
      }
      if (action === 'studio_video') {
        const title = this.getHonorific(this.readStore(), chatKey);
        this.pendingInput.set(chatKey, { type: 'studio_video', expiresAt: Date.now() + 10 * 60 * 1000 });
        await answerCb('Nhập ý tưởng video AI');
        await reply(`🎬 Dạ ${title}, ${title} muốn làm video AI chủ đề gì ạ?\n(Mô tả ngắn gọn, em Vince sẽ lên Prompt đạo diễn chuẩn Google Flow Veo 3 + góc máy + âm thanh cho tài khoản ${GOOGLE_PRIMARY_EMAIL} ạ!)`);
        return true;
      }
      if (action === 'podcast_mode') {
        this.pendingInput.set(chatKey, { type: 'video_link', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Chế độ Video Audio / Podcast');
        await reply(
          `🎧 **CHẾ ĐỘ TẠO VIDEO AUDIO / PODCAST**\n` +
            `• Video nền không tiếng: ${PODCAST_BG_YOUTUBE_URL} (${fs.existsSync(getPodcastBgPath()) ? '✅ Đã tải sẵn 720p silent loop' : '⬜ Đang chờ tải'})\n\n` +
            `👉 Hãy gửi **Link video nguồn** (YouTube/TikTok/FB/Douyin...) hoặc **File Video/Audio**, sau đó bấm **🎧 Podcast Audio Dọc 9:16** hoặc **🎧 Podcast Audio Ngang 16:9**!\n` +
            `Hệ thống sẽ tự tách tiếng → lọc & đổi thành **Tiểu Vinh review** → tạo giọng AI mới → chạy trên nền video YouTube không tiếng + Vietsub + Mã QR cuối video!`
        );
        return true;
      }
      if (action === 'cmt_menu') {
        await answerCb('Lập trình Auto CMT');
        await showAutoCommentMenu();
        return true;
      }
      if (action === 'cmt_add') {
        this.pendingInput.set(chatKey, { type: 'cmt_add', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Nhập bình luận mẫu');
        await reply(
          `➕ Nhắn **nội dung bình luận mẫu** bạn muốn bot tự động bình luận dưới mỗi video!\n` +
            `(Mẹo: chèn \`{{RANDOM_AFF_LINK}}\` nếu muốn tự chèn 1 link ngẫu nhiên từ kho link của bạn.)`
        );
        return true;
      }
      if (action === 'cmt_random_toggle') {
        const cfg = globalAutoCommentStore.toggleRandomAffLinks();
        void globalCloudBackup.push();
        await answerCb(`Link random: ${cfg.randomAffLinkEnabled ? 'BẬT' : 'TẮT'}`);
        await showAutoCommentMenu(`✅ Đã ${cfg.randomAffLinkEnabled ? 'BẬT chế độ lấy link random trong kho' : 'TẮT random (lấy theo thứ tự)'}!`);
        return true;
      }
      if (action === 'cmt_autoreply_toggle') {
        const cfg = globalAutoCommentStore.toggleAutoReply();
        void globalCloudBackup.push();
        await answerCb(`Tự trả lời CMT: ${cfg.autoReplyEnabled ? 'BẬT' : 'TẮT'}`);
        await showAutoCommentMenu(`✅ Đã ${cfg.autoReplyEnabled ? 'BẬT Tool tự trả lời bình luận theo mẫu (quét mỗi 5 phút)' : 'TẮT Tool tự trả lời bình luận'}!`);
        return true;
      }
      if (action === 'cmt_reply_rule') {
        this.pendingInput.set(chatKey, { type: 'cmt_reply_rule', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Thêm mẫu trả lời CMT');
        await reply(
          `📝 Nhắn **mẫu tự trả lời bình luận** theo định dạng \`từ khóa | câu trả lời\`:\n` +
            `• VD 1: \`xin link,giá,mua | Dạ gửi bạn link ưu đãi tại đây nhé: {{RANDOM_AFF_LINK}}\`\n` +
            `• VD 2: \`* | Cảm ơn bạn đã ủng hộ Tiểu Vinh review! Xem thêm ưu đãi: {{RANDOM_AFF_LINK}}\``
        );
        return true;
      }
      if (action === 'cmt_clear') {
        globalAutoCommentStore.clearCustomComments();
        void globalCloudBackup.push();
        await answerCb('Đã xóa bình luận mẫu');
        await showAutoCommentMenu('🗑️ Đã xóa danh sách bình luận mẫu riêng.');
        return true;
      }
      if (action === 'cfg_cloud_menu') {
        const creds = globalWorkflowStore.getCredentials() || {};
        const hasProxy = Boolean(creds.YT_PROXY_URL || process.env.YT_PROXY_URL);
        const hasYtApi = Boolean(
          (creds.YOUTUBE_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID) &&
            (creds.YOUTUBE_CLIENT_SECRET || process.env.YOUTUBE_CLIENT_SECRET) &&
            (creds.YOUTUBE_REFRESH_TOKEN || process.env.YOUTUBE_REFRESH_TOKEN)
        );
        const hasTtApi = Boolean(creds.TIKTOK_ACCESS_TOKEN || process.env.TIKTOK_ACCESS_TOKEN);
        await answerCb('Cài đặt Cloud 24/7');
        await reply(
          `⚙️ **CÀI ĐẶT PROXY & API ĐĂNG 24/7 (TẮT MÁY VẪN CHẠY)**\n` +
            `• 🌐 Proxy YouTube (\`YT_PROXY_URL\`): ${hasProxy ? '✅ Đã cài' : '⬜ Chưa cài'}\n` +
            `• 📺 YouTube Data API v3 (0đ — Đăng FULL & Shorts): ${hasYtApi ? '✅ Đã cài' : '⬜ Chưa cài'}\n` +
            `• 🎵 TikTok Content API (Đẩy Bản nháp điện thoại): ${hasTtApi ? '✅ Đã cài' : '⬜ Chưa cài'}\n` +
            `• 📘 Facebook Fanpage (Tiểu Vinh review): ✅ Đã cài sẵn\n\n` +
            `👉 Chọn mục bên dưới để dán cấu hình (tự lưu mã hóa lên Cloud Backup):`,
          [
            [{ text: `🌐 ${hasProxy ? 'Đổi' : 'Cài'} Proxy YouTube (Fake IP VN)`, callback_data: 'ag:cfg_proxy' }],
            [{ text: `📺 ${hasYtApi ? 'Đổi' : 'Cài'} YouTube Data API v3`, callback_data: 'ag:cfg_yt_api' }],
            [{ text: `🎵 ${hasTtApi ? 'Đổi' : 'Cài'} TikTok API Token`, callback_data: 'ag:cfg_tt_api' }],
            [{ text: '🏠 Menu chính', callback_data: 'ag:menu' }],
          ]
        );
        return true;
      }
      if (action === 'cfg_proxy') {
        this.pendingInput.set(chatKey, { type: 'cfg_proxy', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Nhập Proxy YouTube');
        await reply(
          `🌐 Dán địa chỉ **Proxy IP Việt Nam** vào đây:\n` +
            `• Mẫu: \`http://user:pass@ip:port\` hoặc \`socks5://user:pass@ip:port\`\n` +
            `• Gõ \`off\` nếu muốn tắt Proxy.`
        );
        return true;
      }
      if (action === 'cfg_yt_api') {
        this.pendingInput.set(chatKey, { type: 'cfg_yt_api', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Nhập YouTube Data API v3');
        const baseUrl = String(process.env.RENDER_EXTERNAL_URL || 'https://vinceauto-backend.onrender.com').replace(/\/$/, '');
        await reply(
          `📺 **CÀI YOUTUBE DATA API v3 (100% API chính thức, không dùng Playwright)**\n\n` +
            `Dán theo **1 trong 2 cách**:\n` +
            `• **Cách dễ (2 phần — 1 chạm tự lấy Refresh Token):**\n` +
            `  \`CLIENT_ID | CLIENT_SECRET\`\n` +
            `  *(Thêm Redirect URI trong Google Cloud Console: \`${baseUrl}/auth/youtube/callback\`)*\n` +
            `• **Hoặc dán đủ 3 phần:**\n` +
            `  \`CLIENT_ID | CLIENT_SECRET | REFRESH_TOKEN\``
        );
        return true;
      }
      if (action === 'cfg_tt_api') {
        this.pendingInput.set(chatKey, { type: 'cfg_tt_api', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Nhập TikTok Content Posting API');
        const baseUrl = String(process.env.RENDER_EXTERNAL_URL || 'https://vinceauto-backend.onrender.com').replace(/\/$/, '');
        await reply(
          `🎵 **CÀI TIKTOK CONTENT POSTING API v2 (100% API chính thức, không dùng Playwright)**\n\n` +
            `Dán theo **1 trong 2 cách**:\n` +
            `• **Cách khuyên dùng (2 phần — tự gia hạn token 24/7):**\n` +
            `  \`CLIENT_KEY | CLIENT_SECRET\`\n` +
            `  *(Thêm Redirect URI trong TikTok for Developers: \`${baseUrl}/auth/tiktok/callback\`)*\n` +
            `• **Hoặc dán trực tiếp Access Token (1 phần):**\n` +
            `  \`TIKTOK_ACCESS_TOKEN\``
        );
        return true;
      }
      if (action === 'qr_upload_mode') {
        this.pendingInput.set(chatKey, { type: 'qr_upload', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Gửi ảnh Mã QR');
        await reply('💳 Hãy gửi **1 tấm ảnh Mã QR ủng hộ** vào đây! Em sẽ lưu cố định và tự động ghép 3 giây ở cuối mọi video xuất bản.');
        return true;
      }
      if (action === 'aff_list') {
        const vault = globalMMOVault.read();
        const affSheetUrl =
          vault.sheets.shopee?.url ||
          'https://docs.google.com/spreadsheets/d/1Kwu1NVcbW5SkMiAtm_XXxC_eJriSr-SiSFDqmkfJpiY/edit';
        const postsSheetUrl =
          vault.sheets.videoKoc?.url ||
          'https://docs.google.com/spreadsheets/d/1-77Er_AWE7xOZID2jBC0JOKBpBt4BLo4zPtSI6as764/edit';
        const driveCfg = getChinaVideoDriveConfig();
        const recent = vault.links.slice(0, 15);
        await answerCb(`Kho có ${vault.links.length} link Aff`);
        const body =
          recent.length === 0
            ? '📭 Kho link Affiliate hiện đang trống. Hãy dán link Shopee/Aff hoặc gửi file `.CSV` vào đây!'
            : recent
                .map((l, idx) => `${idx + 1}. ${l.affiliateUrl || l.originalUrl}`)
                .join('\n');
        await reply(
          `📋 **DANH SÁCH LINK AFFILIATE MỚI NHẤT** (Tổng: **${vault.links.length} link**)\n\n${body}`,
          [
            [
              { text: '📊 Mở Sheet Link Aff', url: affSheetUrl },
              { text: '📝 Sheet Bài Viết Đã Đăng', url: postsSheetUrl },
            ],
            [
              { text: '☁️ Kho Google Drive', url: driveCfg.rootFolderUrl },
              { text: '🏠 Menu', callback_data: 'ag:menu' },
            ],
          ]
        );
        return true;
      }
      if (action === 'aff_link_mode') {
        this.pendingInput.set(chatKey, { type: 'aff_link', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Gửi link Affiliate');
        if (isAffMeoBot) {
          await reply(
            `🛒 Hãy dán **1 hoặc nhiều link Affiliate** (Shopee / TikTok Shop / Lazada...) hoặc gửi file **.CSV** vào đây!\n` +
              `Hệ thống sẽ tự lưu nguyên link vào **Google Sheet (01_Kho_Link_Shopee_Affiliate)** và báo số lượng kho ngay.`
          );
          return true;
        }
        const title = this.getHonorific(this.readStore(), chatKey);
        await reply(
          `🛒 Dạ ${title}, hãy gửi **1 hoặc nhiều link Affiliate** (Shopee / TikTok Shop / Lazada...) vào đây!\n` +
            `Em Vince sẽ tự động lưu vào **Google Sheet (01_Kho_Link_Shopee_Affiliate)** và báo số lượng kho ngay ạ.`
        );
        return true;
      }
      if (action === 'video_link_mode') {
        const title = this.getHonorific(this.readStore(), chatKey);
        this.pendingInput.set(chatKey, { type: 'video_link', expiresAt: Date.now() + 15 * 60 * 1000 });
        await answerCb('Gửi link video không logo');
        await reply(
          `🎬 Dạ ${title}, hãy dán **link video** từ một trong 5 nguồn sau:\n` +
            `• YouTube\n• Facebook\n• Douyin\n• TikTok\n• phimai.upco.vn\n\n` +
            `Em Vince sẽ tải video **KHÔNG LOGO** rồi mở đủ các bước: Tách âm thanh → Văn bản → Sửa văn bản → Lồng tiếng Việt → Cắt clip nhỏ + Vietsub (Ngang 16:9 / Dọc 9:16) ạ!`
        );
        return true;
      }
      if (action === 'vb_plat' || action === 'vb_mode' || action === 'vb_sub' || action === 'vb_dub' || action === 'vb_interval' || action === 'vb_lang' || action === 'vb_run') {
        const b = this.batchVideoByChat.get(chatKey);
        if (!b || b.urls.length === 0) {
          await answerCb('Phiên hàng loạt đã trống');
          await reply('⚠️ Phiên nhiều link đã hết hạn. Hãy dán lại các link video cần đăng nhé!');
          return true;
        }
        if (action === 'vb_plat') {
          if (val === 'fb') b.publishTargets.facebook = !b.publishTargets.facebook;
          else if (val === 'tt') b.publishTargets.tiktok = !b.publishTargets.tiktok;
          else if (val === 'yt') b.publishTargets.youtube = !b.publishTargets.youtube;
          b.updatedAt = Date.now();
          await answerCb(`Kênh: ${formatPublishTargetsShort(b.publishTargets)}`);
          await showBatchVideoBoard(b);
          return true;
        }
        if (action === 'vb_mode') {
          b.workMode = val === 'podcast' ? 'podcast' : 'video';
          b.updatedAt = Date.now();
          await answerCb(b.workMode === 'podcast' ? 'Chế độ Podcast' : 'Chế độ Video');
          await showBatchVideoBoard(b);
          return true;
        }
        if (action === 'vb_sub') {
          b.addVietsub = !b.addVietsub;
          b.updatedAt = Date.now();
          await answerCb(`Vietsub: ${b.addVietsub ? 'CÓ' : 'KHÔNG'}`);
          await showBatchVideoBoard(b);
          return true;
        }
        if (action === 'vb_dub') {
          b.enableDubbing = !b.enableDubbing;
          b.updatedAt = Date.now();
          await answerCb(`Lồng tiếng: ${b.enableDubbing ? 'CÓ' : 'KHÔNG'}`);
          await showBatchVideoBoard(b);
          return true;
        }
        if (action === 'vb_interval') {
          b.intervalHours = b.intervalHours === 1 ? 2 : b.intervalHours === 2 ? 3 : 1;
          b.updatedAt = Date.now();
          await answerCb(`Cách nhau: ${b.intervalHours}h`);
          await showBatchVideoBoard(b);
          return true;
        }
        if (action === 'vb_lang') {
          const langs: Array<'vi' | 'en' | 'zh'> = ['vi', 'en', 'zh'];
          b.dubLanguage = langs[(langs.indexOf(b.dubLanguage) + 1) % langs.length];
          b.updatedAt = Date.now();
          await answerCb(`Ngôn ngữ: ${b.dubLanguage.toUpperCase()}`);
          await showBatchVideoBoard(b);
          return true;
        }
        if (action === 'vb_run') {
          const t = b.publishTargets;
          if (!t.facebook && !t.tiktok && !t.youtube) {
            await answerCb('Chưa chọn kênh!');
            await reply('⚠️ Hãy bật ít nhất 1 kênh (Facebook, TikTok hoặc YouTube)!');
            await showBatchVideoBoard(b);
            return true;
          }
          const isOrig = val === 'original';
          const targetPlatforms: PublishPlatform[] = [];
          if (t.facebook) targetPlatforms.push('facebook_full');
          if (t.youtube) targetPlatforms.push('youtube_full');
          if (t.tiktok) targetPlatforms.push('tiktok_full');
          const targetShort = formatPublishTargetsShort(t);
          await answerCb(isOrig ? `Đã xếp hàng GỐC ${b.urls.length} link!` : `Đã xếp hàng ĐÃ CHỈNH ${b.urls.length} link!`);
          const q = globalSocialPublisher.enqueueLazyVideoLinks({
            chatId: chatKey,
            botToken,
            urls: b.urls,
            platforms: targetPlatforms,
            intervalHours: b.intervalHours,
            startNow: true,
            targetFacebookPageId: '1357489464122442',
            targetFacebookPageName: 'Tiểu Vinh review',
            targetTikTokKey: 'tieuvinh',
            lazyEditOptions: isOrig
              ? { mode: 'original' }
              : {
                  mode: 'edited',
                  workMode: b.workMode,
                  addVietsub: b.addVietsub,
                  enableDubbing: b.enableDubbing,
                  ttsVoice: b.ttsVoice || 'random',
                  dubLanguage: b.dubLanguage || 'vi',
                },
          });
          const firstTime = q.jobs[0]?.scheduledAt
            ? new Date(q.jobs[0].scheduledAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })
            : 'ngay bây giờ';
          await reply(
            `📥 **ĐÃ XẾP ${b.urls.length} LINK VÀO TAB \`HangCho_ChineseVideo\` (Tiểu Vinh review • ${isOrig ? 'GỐC' : 'ĐÃ CHỈNH'})**\n` +
              `• Kênh đăng: **${targetShort}** | Cách nhau: **${b.intervalHours} tiếng / 1 bài**\n` +
              `• Cơ chế tiết kiệm: **KHÔNG tải trước** — link mới tự nằm sau link cũ, đến giờ mới tải 1 video, đăng xong tự xóa khỏi Sheet & dọn file tạm!\n` +
              `• Bài đầu tiên trong lượt này đăng lúc: **${firstTime}**`
          );
          return true;
        }
      }
      if (action === 'vp_dur' || action === 'vp_dur_menu' || action === 'vp_mode' || action === 'vp_dub_toggle' || action === 'vp_lang_toggle' || action === 'vp_pub_plat' || action === 'vp_publish_now' || action === 'vp_approve' || action === 'vp_approve_auto' || action === 'vp_auto_all' || action === 'vp_reject' || action === 'vp_plat' || action === 'vp_audio' || action === 'vp_stt' || action === 'vp_ai_edit' || action === 'vp_manual_edit' || action === 'vp_tts' || action === 'vp_voice_menu' || action === 'vp_set_voice' || action === 'vp_split' || action === 'vp_sub' || action === 'vp_blur' || action === 'vp_schedule_2h' || action === 'vp_render' || action === 'vp_full' || action === 'vp_podcast') {
        const title = this.getHonorific(this.readStore(), chatKey);
        const st = this.videoPipelineByChat.get(chatKey);
        if (!st || !fs.existsSync(st.videoPath)) {
          await answerCb('Chưa có video');
          await reply(`⚠️ Dạ ${title}, phiên video hiện tại đã trống. Bấm **🎬 Link video** để gửi link video mới giúp em nhé!`, [
            [{ text: '🎬 Link video', callback_data: 'ag:video_link_mode' }],
          ]);
          return true;
        }

        if (action === 'vp_mode') {
          st.workMode = val === 'podcast' ? 'podcast' : 'video';
          // Default: Podcast defaults to dubbing ON (user can still toggle OFF to use original audio), Video defaults to original audio (user can toggle ON)
          if (st.enableDubbing === undefined) st.enableDubbing = st.workMode === 'podcast';
          st.updatedAt = Date.now();
          await answerCb(st.workMode === 'podcast' ? 'Chế độ Podcast' : 'Chế độ Đăng Video');
          await showVideoPipelineBoard(st);
          return true;
        }

        if (action === 'vp_dub_toggle') {
          st.enableDubbing = !(st.enableDubbing === true);
          st.updatedAt = Date.now();
          await answerCb(st.enableDubbing ? 'Lồng tiếng: CÓ' : 'Lồng tiếng: KHÔNG (Âm gốc)');
          await showVideoPipelineBoard(st);
          return true;
        }

        if (action === 'vp_lang_toggle') {
          const langs: Array<'vi' | 'en' | 'zh'> = ['vi', 'en', 'zh'];
          const idx = langs.indexOf(st.dubLanguage || 'vi');
          st.dubLanguage = langs[(idx + 1) % langs.length];
          st.updatedAt = Date.now();
          await answerCb(`Ngôn ngữ: ${st.dubLanguage.toUpperCase()}`);
          await showVideoPipelineBoard(st);
          return true;
        }

        if (action === 'vp_pub_plat') {
          const [platKey, screen] = val.split(':');
          const t = getPublishTargets(st);
          if (platKey === 'fb') t.facebook = !t.facebook;
          else if (platKey === 'tt') t.tiktok = !t.tiktok;
          else if (platKey === 'yt') t.youtube = !t.youtube;
          st.updatedAt = Date.now();
          await answerCb(`Kênh đăng: ${formatPublishTargetsShort(t)}`);
          if (screen === 'dur') await askVideoDurationPrompt(st);
          else await showVideoPipelineBoard(st);
          return true;
        }

        if (action === 'vp_publish_now') {
          const t = getPublishTargets(st);
          if (!t.facebook && !t.tiktok && !t.youtube) {
            await answerCb('Chưa chọn kênh đăng!');
            await reply('⚠️ Bạn đang tắt cả 3 kênh! Hãy chạm bật ít nhất **1 kênh** (Facebook, TikTok hoặc YouTube) rồi bấm **🚀 ĐĂNG NGAY** nhé.');
            await showVideoPipelineBoard(st);
            return true;
          }
          const isOriginal = val === 'original' || val === 'quick_full';
          const isQuickFull = val === 'quick_full';
          const useDubbing = isOriginal ? false : st.enableDubbing === true;
          const useVietsub = isOriginal ? false : st.addVietsub;
          const usePodcast = isOriginal ? false : st.workMode === 'podcast';
          const effectiveSplit = isQuickFull ? 0 : st.splitSeconds;
          const isPodcastMode = usePodcast;
          const isFull = effectiveSplit === 0;
          const chapterSec = isFull ? 0 : Math.max(45, effectiveSplit);
          const cleanTitle = await translateAndCleanCaption(st.title);
          st.title = cleanTitle;
          const targetShort = formatPublishTargetsShort(t);
          await answerCb(isOriginal ? `Đăng NGAY GỐC (${targetShort})!` : `Đăng NGAY ĐÃ CHỈNH (${targetShort})!`);
          await reply(
            `🚀 **ĐANG XỬ LÝ & ĐĂNG NGAY — ${isOriginal ? 'BẢN GỐC' : `ĐÃ CHỈNH (${isPodcastMode ? 'PODCAST' : 'VIDEO'})`}**\n` +
              `• Caption đã dịch & xóa credit cũ: **${cleanTitle}**\n` +
              `• Kênh đăng đã chọn: **${targetShort}**\n` +
              `• Quy tắc đăng: **${isFull ? `ĐĂNG FULL không duyệt (${targetShort})` : [t.tiktok ? 'TikTok tách phút' : '', t.facebook ? 'Facebook FULL' : '', t.youtube ? 'YouTube FULL' : ''].filter(Boolean).join(' • ')}**\n` +
              `• Tùy chọn: Vietsub **${useVietsub ? 'CÓ' : 'KHÔNG'}** • Lồng tiếng **${useDubbing ? 'CÓ' : 'KHÔNG (Âm gốc)'}**\n\n` +
              `⏳ Đang xử lý & đẩy lên các nền tảng...`
          );
          try {
            let parts: Array<{ partIndex: number; totalParts: number; filePath: string; fileName?: string; driveFileId?: string; driveFileUrl?: string }> = [];
            if (isOriginal && isFull) {
              // Fast path: publish 100% original downloaded file straight away (zero re-encode!)
              parts = [{ partIndex: 0, totalParts: 1, filePath: st.videoPath, fileName: path.basename(st.videoPath) }];
            } else {
              const batch = await processFullVideoInChapters({
                sourceVideoPath: st.videoPath,
                orientation: 'vertical',
                targetPlatform: 'tiktok',
                chapterSeconds: chapterSec,
                maxSourceSeconds: 0,
                ttsEngine: st.ttsEngine,
                ttsVoice: st.ttsVoice || 'random',
                enableDubbing: useDubbing,
                dubLanguage: st.dubLanguage || 'vi',
                addVietsub: useVietsub,
                blurBackground: st.blurBackground,
                usePodcastBackground: isPodcastMode,
              });
              parts = batch.parts.map((p) => ({
                partIndex: p.partIndex,
                totalParts: p.totalParts,
                filePath: p.filePath,
                fileName: p.fileName,
                driveFileId: undefined as string | undefined,
                driveFileUrl: undefined as string | undefined,
              }));
            }
            if (parts.length === 0) {
              await reply('⚠️ Không xử lý được video từ nguồn này.');
              return true;
            }
            const safeName = cleanTitle.replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 45) || 'TieuVinhReview';
            const fullPath = await concatVideoPartsToFull(parts.map((p) => p.filePath), `${safeName}_FULL`);
            st.fullVideoPath = fullPath || parts[0].filePath;
            const targetPlatforms: PublishPlatform[] = [];
            if (t.facebook) targetPlatforms.push('facebook_full');
            if (t.youtube) targetPlatforms.push('youtube_full');
            if (t.tiktok) targetPlatforms.push(isFull ? 'tiktok_full' : 'tiktok');

            globalSocialPublisher.schedulePartsEvery2Hours({
              chatId: chatKey,
              botToken,
              title: cleanTitle,
              parts,
              platforms: targetPlatforms,
              intervalHours: 2,
              fullVideoPath: st.fullVideoPath,
              sourceUrl: st.sourceUrl,
            });
            cleanupOldPipelineMedia(45);
            const summaryLines: string[] = [];
            if (isFull) {
              summaryLines.push(`• **${targetShort}:** ⏰ ĐANG ĐĂNG BẢN FULL NGAY (không cần duyệt)`);
            } else {
              const fullChans = [t.facebook ? 'Facebook' : '', t.youtube ? 'YouTube' : ''].filter(Boolean).join(' + ');
              if (fullChans) summaryLines.push(`• **${fullChans}:** ⏰ ĐANG ĐĂNG BẢN FULL NGAY`);
              if (t.tiktok) summaryLines.push(`• **TikTok:** ⏰ ĐANG ĐĂNG PHẦN 1 NGAY, các phần 2..${parts.length} hẹn giờ cách nhau **+2 tiếng**`);
            }
            await reply(
              `🎉 **ĐÃ KÍCH HOẠT ĐĂNG NGAY!**\n` +
                `• Tiêu đề: **${cleanTitle}**\n` +
                summaryLines.join('\n')
            );
          } catch (err: any) {
            await reply(`❌ Lỗi khi đăng ngay: ${err?.message}`);
          }
          return true;
        }

        if (action === 'vp_dur_menu') {
          await answerCb('Chọn thời lượng muốn làm');
          await askVideoDurationPrompt(st);
          return true;
        }

        if (action === 'vp_dur') {
          if (val === 'custom') {
            this.pendingInput.set(chatKey, { type: 'vp_custom_minutes', expiresAt: Date.now() + 10 * 60 * 1000 });
            await answerCb('Nhập số phút mỗi video');
            await reply('✏️ Nhập **số phút cho mỗi video** (VD: `5` → video 30p sẽ tách thành **6 video × 5p**, hoặc gõ `full` để giữ 1 video nguyên bản):');
            return true;
          }
          st.maxSourceSeconds = 0; // Always process the ENTIRE video!
          st.splitSeconds = val === 'full' ? 0 : Math.max(60, Number(val) || 300);
          st.updatedAt = Date.now();
          const estCount = st.splitSeconds > 0 ? Math.max(1, Math.ceil(Math.max(1, st.durationSec || 60) / st.splitSeconds)) : 1;
          const chosenLabel =
            st.splitSeconds > 0
              ? `Cắt toàn bộ thành ${estCount} video × ${Math.round(st.splitSeconds / 60)} phút`
              : 'FULL (1 video nguyên bản)';
          await answerCb(`Đã chọn: ${chosenLabel}`);
          await showVideoPipelineBoard(
            st,
            `✅ Bước 1: **${chosenLabel}**!\n⚙️ **BƯỚC 2:** Chọn thông số (giọng đọc, Vietsub, nền mờ) rồi bấm chạy — bot sẽ gửi hết **${estCount}/${estCount} video** cho bạn xem rồi mới hiện nút **✅ Duyệt**:`
          );
          return true;
        }

        if (action === 'vp_voice_menu') {
          await answerCb('Chọn giọng đọc AI');
          await reply(
            `🎙️ Chọn giọng đọc AI Tiếng Việt (mặc định: 🎲 Random 1 giọng bất kỳ):`,
            [
              [{ text: '🎲 Random 1 giọng bất kỳ (Khuyên dùng)', callback_data: 'ag:vp_set_voice:auto:random' }],
              [
                { text: '🎙️ KorvaTTS: Khánh Vy (Nữ)', callback_data: 'ag:vp_set_voice:korvatts:khanh_vy' },
                { text: '🎙️ KorvaTTS: Ngọc Huyền (Nữ)', callback_data: 'ag:vp_set_voice:korvatts:ngoc_huyen' },
              ],
              [
                { text: '🎙️ KorvaTTS: Bảo Kim (Nữ)', callback_data: 'ag:vp_set_voice:korvatts:bao_kim' },
                { text: '🎙️ KorvaTTS: Hoàng Nam (Nam)', callback_data: 'ag:vp_set_voice:korvatts:hoang_nam' },
              ],
              [
                { text: '🎙️ KorvaTTS: Quang Huy (Nam)', callback_data: 'ag:vp_set_voice:korvatts:quang_huy' },
                { text: '🦜 VieNeu-TTS (v3 Turbo/v4)', callback_data: 'ag:vp_set_voice:vieneu:default' },
              ],
            ]
          );
          return true;
        }

        if (action === 'vp_set_voice') {
          const [eng, vName] = val.split(':');
          st.ttsEngine = (['auto', 'korvatts', 'vieneu', 'edge', 'google'].includes(eng) ? eng : 'auto') as TtsEnginePreference;
          st.ttsVoice = vName || 'khanh_vy';
          st.voicePath = undefined; // re-synthesize with newly chosen voice
          st.updatedAt = Date.now();
          await answerCb(`Đã chọn ${st.ttsEngine}:${st.ttsVoice}`);
          await showVideoPipelineBoard(st, `🎙️ Đã đổi giọng đọc AI sang **${st.ttsEngine.toUpperCase()} (${st.ttsVoice})**!`);
          return true;
        }

        if (action === 'vp_split') {
          const cycle = [150, 180, 120, 60, 45, 0];
          const idx = cycle.indexOf(st.splitSeconds);
          st.splitSeconds = cycle[(idx + 1) % cycle.length];
          st.updatedAt = Date.now();
          const lbl = st.splitSeconds >= 60 ? `${(st.splitSeconds / 60).toFixed(st.splitSeconds % 60 === 0 ? 0 : 1)} phút/clip` : st.splitSeconds ? `${st.splitSeconds}s/clip` : 'Giữ nguyên 1 clip';
          await answerCb(lbl);
          await showVideoPipelineBoard(st, `✂️ Đã đổi độ dài mỗi video nhỏ: **${lbl}**`);
          return true;
        }

        if (action === 'vp_blur') {
          st.blurBackground = !st.blurBackground;
          st.updatedAt = Date.now();
          await answerCb(st.blurBackground ? 'Nền mờ 9:16' : 'Full 9:16');
          await showVideoPipelineBoard(st, `🌫️ Đã đổi kiểu khung dọc TikTok sang: **${st.blurBackground ? 'Lớp nền mờ (Blur Background)' : 'Full 9:16'}**.`);
          return true;
        }

        if (action === 'vp_approve' || action === 'vp_approve_auto') {
          const isAutoPublish = action === 'vp_approve_auto';
          const parts = st.lastRenderedParts || [];
          if (parts.length === 0) {
            await answerCb('Chưa có video nào để duyệt');
            await reply('⚠️ Chưa có video thành phẩm nào để duyệt. Hãy chạy quy trình tạo video trước nhé!');
            return true;
          }
          await answerCb(isAutoPublish ? 'Duyệt toàn bộ & đăng ngay!' : 'Đang duyệt, ghép bản FULL & up Drive...');
          await reply(`✅ ĐÃ DUYỆT TOÀN BỘ **${parts.length} phần**! Đang ghép bản FULL (YouTube/Facebook) & upload Google Drive \`Video_Da_Chinh_Sua\`...`);
          const safeTitle = replaceAudioBrandSignature(st.title).replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 45) || 'VinhVinhAudio';
          const fullPath = await concatVideoPartsToFull(parts.map((p) => p.filePath), `${safeTitle}_FULL`);
          if (fullPath) {
            st.fullVideoPath = fullPath;
            const upFull = await uploadVideoToGoogleDrive(fullPath, 'Video_Da_Chinh_Sua', `${safeTitle}_FULL.mp4`).catch(() => ({ uploaded: false } as any));
            if (upFull?.uploaded) {
              st.fullDriveFileId = upFull.fileId;
              st.fullDriveFileUrl = upFull.fileUrl;
            }
          }
          for (const p of parts) {
            const uploadName = `${safeTitle}_Phan_${p.partIndex}.mp4`;
            const up = await uploadVideoToGoogleDrive(p.filePath, 'Video_Da_Chinh_Sua', uploadName).catch(() => ({ uploaded: false } as any));
            if (up?.uploaded) {
              p.driveFileId = up.fileId;
              p.driveFileUrl = up.fileUrl;
            }
          }
          st.approved = true;
          const allPlatforms: PublishPlatform[] =
            st.selectedPlatforms && st.selectedPlatforms.length > 0
              ? st.selectedPlatforms
              : ['facebook_full', 'youtube_full', 'tiktok', 'youtube_shorts', 'facebook_reels'];
          st.selectedPlatforms = allPlatforms;
          st.updatedAt = Date.now();

          if (isAutoPublish) {
            globalSocialPublisher.schedulePartsEvery2Hours({
              chatId: chatKey,
              botToken,
              title: replaceAudioBrandSignature(st.title),
              parts,
              platforms: allPlatforms,
              intervalHours: 2,
              fullVideoPath: st.fullVideoPath,
              fullDriveFileId: st.fullDriveFileId,
            });
            const branded = replaceAudioBrandSignature(st.title).slice(0, 60);
            await reply(
              `🚀 **ĐÃ DUYỆT TOÀN BỘ & KÍCH HOẠT ĐĂNG NGAY!**\n` +
                `• Tiêu đề: **${branded}**\n` +
                `• **YouTube (FULL) + Facebook (FULL):** ⏰ ĐANG ĐĂNG BẢN FULL NGAY\n` +
                `• **TikTok + YT Shorts + FB Reels:** ⏰ ĐANG ĐĂNG PHẦN 1 NGAY, các phần 2..${parts.length} hẹn giờ cách nhau **+2 tiếng**\n` +
                `• Đăng xong tự xóa bản nháp Drive & cập nhật Google Sheet!`
            );
            return true;
          }
          await showApprovalPublishBoard(st);
          return true;
        }

        if (action === 'vp_auto_all') {
          const isPodcastMode = val !== 'movie';
          const chapterSec = st.splitSeconds === 0 ? 0 : Math.max(45, st.splitSeconds || 150);
          const estParts = chapterSec === 0 ? 1 : Math.max(1, Math.ceil((st.durationSec || 60) / chapterSec));
          const brandedTitle = replaceAudioBrandSignature(st.title);
          await answerCb(`Duyệt toàn bộ (${estParts} phần) — không cần xem trước!`);
          await reply(
            `⚡ **CHẾ ĐỘ DUYỆT TOÀN BỘ (${isPodcastMode ? 'PODCAST' : 'PHIM'}) — TỰ ĐỘNG 100% (KHÔNG GỬI XEM TRƯỚC)**\n` +
              `• Video: **${brandedTitle.slice(0, 80)}**\n` +
              `• Số phần dự kiến: **${estParts} phần** (${chapterSec === 0 ? 'FULL' : `${(chapterSec / 60).toFixed(chapterSec % 60 === 0 ? 0 : 1)}p/phần`})\n` +
              `• Quy trình tự động: Xử lý đủ ${estParts} phần → Ghép bản **FULL** → Up Google Drive → **Đăng ngay FULL (YouTube/Facebook) + Phần 1 (TikTok/YT Shorts/FB Reels)** → Hẹn giờ Phần 2..${estParts} (+2 tiếng/phần)!\n\n` +
              `⏳ Đang xử lý ngầm, xong em sẽ tự đăng & báo kết quả ngay tại đây!`
          );
          try {
            const batch = await processFullVideoInChapters({
              sourceVideoPath: st.videoPath,
              orientation: 'vertical',
              targetPlatform: 'tiktok',
              chapterSeconds: chapterSec,
              maxSourceSeconds: 0,
              ttsEngine: st.ttsEngine,
              ttsVoice: st.ttsVoice || 'random',
              addVietsub: st.addVietsub,
              blurBackground: st.blurBackground,
              usePodcastBackground: isPodcastMode,
              // Skip sending preview videos to Telegram — auto-approve straight to publish!
            });
            const parts = batch.parts.map((p) => ({
              partIndex: p.partIndex,
              totalParts: p.totalParts,
              filePath: p.filePath,
              fileName: p.fileName,
              driveFileId: undefined as string | undefined,
              driveFileUrl: undefined as string | undefined,
            }));
            if (parts.length === 0) {
              await reply('⚠️ Không trích xuất được phần video nào từ nguồn này.');
              return true;
            }
            const safeTitle = brandedTitle.replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().slice(0, 45) || 'VinhVinhAudio';
            const fullPath = await concatVideoPartsToFull(parts.map((p) => p.filePath), `${safeTitle}_FULL`);
            st.fullVideoPath = fullPath || parts[0].filePath;
            if (st.fullVideoPath) {
              const upFull = await uploadVideoToGoogleDrive(st.fullVideoPath, 'Video_Da_Chinh_Sua', `${safeTitle}_FULL.mp4`).catch(() => ({ uploaded: false } as any));
              if (upFull?.uploaded) {
                st.fullDriveFileId = upFull.fileId;
                st.fullDriveFileUrl = upFull.fileUrl;
              }
            }
            for (const p of parts) {
              const up = await uploadVideoToGoogleDrive(p.filePath, 'Video_Da_Chinh_Sua', `${safeTitle}_Phan_${p.partIndex}.mp4`).catch(() => ({ uploaded: false } as any));
              if (up?.uploaded) {
                p.driveFileId = up.fileId;
                p.driveFileUrl = up.fileUrl;
              }
            }
            st.lastRenderedParts = parts;
            st.approved = true;
            const allPlatforms: PublishPlatform[] = ['facebook_full', 'youtube_full', 'tiktok', 'youtube_shorts', 'facebook_reels'];
            st.selectedPlatforms = allPlatforms;
            st.updatedAt = Date.now();

            globalSocialPublisher.schedulePartsEvery2Hours({
              chatId: chatKey,
              botToken,
              title: brandedTitle,
              parts,
              platforms: allPlatforms,
              intervalHours: 2,
              fullVideoPath: st.fullVideoPath,
              fullDriveFileId: st.fullDriveFileId,
            });
            cleanupOldPipelineMedia(45);

            const scheduleLines = [
              `• **${brandedTitle.slice(0, 45)} (FULL)** [YouTube + Facebook]: ⏰ ĐĂNG NGAY LẬP TỨC`,
              ...parts.map((p, idx) => `• **${brandedTitle.slice(0, 45)} — Phần ${p.partIndex}** [TikTok + YT Shorts + FB Reels]: ⏰ ${idx === 0 ? 'ĐĂNG NGAY LẬP TỨC' : `+${idx * 2} tiếng`}`),
            ];
            await reply(
              `🎉 **ĐÃ DUYỆT TOÀN BỘ & LÊN LỊCH ĐĂNG XONG (${parts.length} PHẦN + 1 BẢN FULL)!**\n` +
                `• Giọng: **${batch.voiceName}**\n\n` +
                `${scheduleLines.join('\n')}\n\n` +
                `✅ Đăng xong phần nào sẽ tự dọn Drive & ghi Google Sheet Bài Viết Đã Đăng!`
            );
          } catch (err: any) {
            await reply(`❌ Lỗi khi chạy Duyệt Toàn Bộ: ${err?.message}`);
          }
          return true;
        }

        if (action === 'vp_plat') {
          const targetPlat = val as PublishPlatform;
          const allowed: PublishPlatform[] = ['facebook_full', 'youtube_full', 'tiktok', 'youtube_shorts', 'facebook_reels', 'facebook', 'youtube'];
          if (allowed.includes(targetPlat)) {
            const cur = new Set<PublishPlatform>(
              st.selectedPlatforms && st.selectedPlatforms.length > 0
                ? st.selectedPlatforms
                : ['facebook_full', 'youtube_full', 'tiktok', 'youtube_shorts', 'facebook_reels']
            );
            if (cur.has(targetPlat)) {
              cur.delete(targetPlat);
            } else {
              cur.add(targetPlat);
            }
            st.selectedPlatforms = Array.from(cur);
            st.updatedAt = Date.now();
            await answerCb(`Đã ${cur.has(targetPlat) ? 'BẬT' : 'TẮT'} ${targetPlat.toUpperCase()}`);
            await showApprovalPublishBoard(st, `🔄 Đã cập nhật kênh đăng!`);
          }
          return true;
        }

        if (action === 'vp_reject') {
          const parts = st.lastRenderedParts || [];
          for (const p of parts) {
            if (p.filePath && fs.existsSync(p.filePath)) {
              try { fs.unlinkSync(p.filePath); } catch { /* ignore */ }
            }
          }
          st.lastRenderedParts = undefined;
          st.approved = false;
          st.updatedAt = Date.now();
          await answerCb('Đã từ chối & xóa bản nháp');
          await showVideoPipelineBoard(st, `❌ Đã từ chối & xóa **${parts.length} bản nháp**! Bạn có thể đổi giọng / chỉnh thông số bên dưới rồi chạy lại nhé.`);
          return true;
        }

        if (action === 'vp_schedule_2h') {
          const partsToSchedule =
            st.lastRenderedParts && st.lastRenderedParts.length > 0
              ? st.lastRenderedParts
              : [{ partIndex: 1, totalParts: 1, filePath: st.videoPath }];
          const chosenPlatforms: PublishPlatform[] =
            st.selectedPlatforms && st.selectedPlatforms.length > 0 ? st.selectedPlatforms : ['facebook', 'tiktok', 'youtube'];
          if (chosenPlatforms.length === 0) {
            await answerCb('Hãy chọn ít nhất 1 nền tảng!');
            await showApprovalPublishBoard(st, '⚠️ Hãy bật ít nhất 1 nền tảng (Facebook / TikTok / YouTube) trước khi đăng!');
            return true;
          }
          const scheduled = globalSocialPublisher.schedulePartsEvery2Hours({
            chatId: chatKey,
            botToken,
            title: replaceAudioBrandSignature(st.title),
            parts: partsToSchedule,
            platforms: chosenPlatforms,
            intervalHours: 2,
            fullVideoPath: st.fullVideoPath,
            fullDriveFileId: st.fullDriveFileId,
          });
          const affInfo = globalSocialPublisher.buildFiveAffLinksComment();
          const branded = replaceAudioBrandSignature(st.title).slice(0, 50);
          const fullPlats = chosenPlatforms.filter((p) => p === 'facebook_full' || p === 'youtube_full');
          const shortPlats = chosenPlatforms.filter((p) => p !== 'facebook_full' && p !== 'youtube_full');
          const lines: string[] = [];
          if (fullPlats.length > 0) {
            lines.push(`• **${branded} (FULL)** [${fullPlats.join(' + ').toUpperCase()}]: ⏰ ĐĂNG NGAY LẬP TỨC`);
          }
          if (shortPlats.length > 0) {
            partsToSchedule.forEach((p, idx) => {
              const when = idx === 0 ? 'ĐĂNG NGAY LẬP TỨC' : `+${idx * 2} tiếng`;
              lines.push(`• **${branded} — Phần ${p.partIndex}** [${shortPlats.join(' + ').toUpperCase()}]: ⏰ ${when}`);
            });
          }
          await answerCb(`Đang đăng Phần 1/${partsToSchedule.length} liền!`);
          await reply(
            `🚀 **ĐÃ KÍCH HOẠT ĐĂNG VIDEO 1/${partsToSchedule.length} NGAY & HẸN GIỜ (+2H/PHẦN)!**\n` +
              `📱 Nền tảng đã chọn: **${chosenPlatforms.map((p) => p.toUpperCase()).join(' + ')}**\n\n` +
              `${lines.join('\n')}\n\n` +
              `✅ Video nào đăng xong sẽ **tự xóa khỏi Drive** & **cập nhật Google Sheet** kèm link video + ${affInfo.count} link Aff!\n` +
              `🏷️ Hashtag TikTok: \`#xuhuong #ai #tieuvinhreview\`\n` +
              `🛒 Bình luận Facebook & YouTube:\n${affInfo.text}`
          );
          return true;
        }

        if (action === 'vp_sub') {
          st.addVietsub = !st.addVietsub;
          st.updatedAt = Date.now();
          await answerCb(st.addVietsub ? 'Đã BẬT Vietsub' : 'Đã TẮT Vietsub');
          await showVideoPipelineBoard(st, `🇻🇳 Đã ${st.addVietsub ? 'BẬT' : 'TẮT'} tự động gắn Vietsub vào video.`);
          return true;
        }

        if (action === 'vp_manual_edit') {
          this.pendingInput.set(chatKey, { type: 'vp_manual_edit', expiresAt: Date.now() + 15 * 60 * 1000 });
          await answerCb('Nhập văn bản mới');
          await reply(
            `✏️ Dạ ${title}, hãy nhắn **văn bản tiếng Việt mới** (hoặc nhắn yêu cầu sửa, VD: \`sửa: viết hài hước hơn\`) để em cập nhật cho giọng đọc & Vietsub ạ!\n\n` +
              `📄 Văn bản hiện tại:\n${(st.editedScript || st.transcript || '(Chưa tách văn bản)').slice(0, 1500)}`
          );
          return true;
        }

        if (action === 'vp_audio') {
          await answerCb('Đang tách âm thanh...');
          await reply(`🎵 Dạ ${title}, em Vince đang tách âm thanh MP3 từ video...`);
          try {
            const { audioPath } = await extractAudioFromVideo(st.videoPath);
            st.audioPath = audioPath;
            st.updatedAt = Date.now();
            await sendMediaFile('sendAudio', 'audio', audioPath, `🎵 Âm thanh đã tách từ: ${st.title}`);
            await showVideoPipelineBoard(st, '✅ Bước 2: Đã tách âm thanh MP3 xong!');
          } catch (err: any) {
            await reply(`❌ Dạ ${title}, lỗi tách âm thanh: ${err?.message}`);
          }
          return true;
        }

        if (action === 'vp_stt') {
          await answerCb('Đang chuyển âm thanh -> văn bản...');
          await reply(`📝 Dạ ${title}, em Vince đang chạy Whisper AI chuyển âm thanh thành văn bản...`);
          try {
            if (!st.audioPath || !fs.existsSync(st.audioPath)) {
              const { audioPath } = await extractAudioFromVideo(st.videoPath);
              st.audioPath = audioPath;
            }
            const stt = await transcribeAudioToText(st.audioPath);
            st.transcript = stt.text;
            st.updatedAt = Date.now();
            await reply(`📝 Dạ ${title}, văn bản trích xuất (${stt.engine}):\n\n${stt.text.slice(0, 3200)}`);
            await showVideoPipelineBoard(st, '✅ Bước 3: Đã chuyển âm thanh thành văn bản!');
          } catch (err: any) {
            await reply(`❌ Dạ ${title}, lỗi chuyển âm thanh thành văn bản: ${err?.message}`);
          }
          return true;
        }

        if (action === 'vp_ai_edit') {
          await answerCb('AI đang sửa văn bản...');
          await reply(`🤖 Dạ ${title}, em Vince đang dịch Việt hóa & biên tập lại lời thoại cuốn hút...`);
          try {
            if (!st.transcript) {
              if (!st.audioPath || !fs.existsSync(st.audioPath)) {
                const { audioPath } = await extractAudioFromVideo(st.videoPath);
                st.audioPath = audioPath;
              }
              const stt = await transcribeAudioToText(st.audioPath);
              st.transcript = stt.text;
            }
            st.editedScript = await rewriteScriptWithAI(st.transcript);
            st.updatedAt = Date.now();
            await reply(`✏️ Dạ ${title}, kịch bản sau khi AI biên tập lại:\n\n${st.editedScript.slice(0, 3200)}`);
            await showVideoPipelineBoard(st, '✅ Bước 4: Đã sửa đổi & Việt hóa văn bản xong!');
          } catch (err: any) {
            await reply(`❌ Dạ ${title}, lỗi biên tập văn bản: ${err?.message}`);
          }
          return true;
        }

        if (action === 'vp_tts') {
          await answerCb('Đang tạo giọng lồng tiếng Việt...');
          const scriptToRead = (st.editedScript || st.transcript || '').trim();
          if (!scriptToRead) {
            await reply(`⚠️ Dạ ${title}, chưa có văn bản để đọc. Hãy bấm **📝 Âm thanh → Văn bản** hoặc **✏️ Tự sửa văn bản** trước ạ!`);
            return true;
          }
          await reply(`🗣️ Dạ ${title}, em Vince đang chuyển văn bản thành giọng đọc tiếng Việt...`);
          try {
            const tts = await synthesizeVietnameseSpeech(scriptToRead, { engine: st.ttsEngine, voice: st.ttsVoice });
            st.voicePath = tts.voicePath;
            st.updatedAt = Date.now();
            await sendMediaFile('sendAudio', 'audio', tts.voicePath, `🗣️ Giọng lồng tiếng Việt mới (${tts.engine})`);
            await showVideoPipelineBoard(st, '✅ Bước 5: Đã chuyển văn bản thành âm thanh lồng tiếng Việt!');
          } catch (err: any) {
            await reply(`❌ Dạ ${title}, lỗi tạo giọng đọc TTS: ${err?.message}`);
          }
          return true;
        }

        if (action === 'vp_render') {
          const [orientRaw, platRaw] = val.split(':');
          const orientation: VideoOrientation = orientRaw === 'horizontal' ? 'horizontal' : 'vertical';
          const targetPlatform: VideoTargetPlatform = (['tiktok', 'youtube', 'facebook', 'douyin'].includes(platRaw)
            ? platRaw
            : orientation === 'vertical'
              ? 'tiktok'
              : 'youtube') as VideoTargetPlatform;
          await answerCb(`Đang xuất video ${orientation === 'vertical' ? '9:16 Dọc' : '16:9 Ngang'}...`);
          await reply(
            `🎬 Dạ ${title}, em Vince đang render video **${orientation === 'vertical' ? 'Dọc 9:16 (TikTok / YT Reels / Douyin)' : 'Ngang 16:9 (YouTube / Facebook)'}**` +
              `${st.splitSeconds ? ` • Cắt mỗi ${st.splitSeconds}s` : ''}${st.addVietsub ? ' • Kèm Vietsub' : ''}...`
          );
          try {
            const parts = await renderFinalVideos({
              sourceVideoPath: st.videoPath,
              voiceAudioPath: st.voicePath,
              vietsubText: st.addVietsub ? st.editedScript || st.transcript : undefined,
              orientation,
              targetPlatform,
              splitSeconds: st.splitSeconds,
              blurBackground: st.blurBackground,
            });
            st.lastRenderedParts = parts.map((p) => ({ partIndex: p.partIndex, totalParts: p.totalParts, filePath: p.filePath }));
            const affComment = globalSocialPublisher.buildFiveAffLinksComment();
            const driveLinks: string[] = [];
            for (const p of parts) {
              const up = await uploadVideoToGoogleDrive(p.filePath, 'Video_Da_Chinh_Sua', p.fileName).catch(() => ({ uploaded: false } as any));
              if (up?.uploaded && up.fileUrl) driveLinks.push(`• Phần ${p.partIndex}/${p.totalParts}: ${up.fileUrl}`);
              const cap = globalSocialPublisher.buildCaption(st.title, p.partIndex, p.totalParts, orientation === 'vertical' ? 'tiktok' : 'facebook');
              await sendMediaFile(
                'sendVideo',
                'video',
                p.filePath,
                `${cap}\n(${p.aspectRatio} • ${p.durationSec}s${p.hasVietsub ? ' • Vietsub' : ''}${p.hasNewVoice ? ' • Lồng tiếng AI' : ''})`
              );
            }
            cleanupOldPipelineMedia(45);
            if (driveLinks.length > 0) {
              await reply(`☁️ Đã lưu ${driveLinks.length} video chỉnh sửa vào Google Drive (ChinaVideo/Video_Da_Chinh_Sua):\n${driveLinks.join('\n')}`);
            }
            if (orientation === 'horizontal') {
              await reply(`💬 Bình luận 5 link bán hàng cho Facebook / YouTube:\n\n${affComment.text}`);
            }
            await showVideoPipelineBoard(st, `🎉 Đã xuất thành công ${parts.length} video (${orientation === 'vertical' ? '9:16 Dọc' : '16:9 Ngang'})! Bấm **⏰ Hẹn giờ đăng mỗi 2 tiếng** để xếp lịch ngay!`);
          } catch (err: any) {
            await reply(`❌ Dạ ${title}, lỗi render video: ${err?.message}`);
          }
          return true;
        }

        if (action === 'vp_full' || action === 'vp_podcast') {
          const isPodcastMode = action === 'vp_podcast';
          const orientation: VideoOrientation = val === 'horizontal' ? 'horizontal' : 'vertical';
          const targetPlatform: VideoTargetPlatform = orientation === 'vertical' ? 'tiktok' : 'youtube';
          const chapterSec = st.splitSeconds === 0 ? 0 : Math.max(45, st.splitSeconds || 150);
          const estParts = chapterSec === 0 ? 1 : Math.max(1, Math.ceil((st.durationSec || 60) / chapterSec));
          const partLenText = chapterSec === 0 ? 'FULL nguyên bản' : `mỗi video ~${(chapterSec / 60).toFixed(chapterSec % 60 === 0 ? 0 : 1)} phút`;
          await answerCb(isPodcastMode ? `Đang tạo ${estParts} video Podcast...` : `Đang cắt & làm ${estParts} video...`);
          await reply(
            `${isPodcastMode ? '🎧' : '⚡'} Bắt đầu xử lý **TOÀN BỘ VIDEO** (${Math.round(st.durationSec || 0)}s → **${estParts} video**, ${partLenText}):\n` +
              `• Cắt liên tiếp từ đầu đến hết video gốc (0:00 → hết)\n` +
              `• Nhận diện giọng nói: Whisper Large V3 Turbo (tự chia nhỏ 75s)\n` +
              `• Lọc & đổi credit cũ → **Tiểu Vinh review** (hoặc dịch tiếng nước ngoài)\n` +
              `• Giọng đọc: **${st.ttsVoice === 'random' ? '🎲 Random 1 giọng AI bất kỳ' : st.ttsVoice}**\n` +
              `• Hình nền: ${isPodcastMode ? 'Nền YouTube không tiếng (ga9c_-Q6HtE)' : 'Video gốc'} • ${orientation === 'vertical' ? 'Dọc 9:16 (Nền mờ)' : 'Ngang 16:9'} + Vietsub + Mã QR\n\n` +
              `⏳ Em sẽ gửi đủ **cả ${estParts}/${estParts} video** cho bạn xem trước, xong hết mới hiện nút **✅ Duyệt**!`
          );
          try {
            const affComment = globalSocialPublisher.buildFiveAffLinksComment();
            const batch = await processFullVideoInChapters({
              sourceVideoPath: st.videoPath,
              orientation,
              targetPlatform,
              chapterSeconds: chapterSec,
              maxSourceSeconds: st.maxSourceSeconds || 0,
              ttsEngine: st.ttsEngine,
              ttsVoice: st.ttsVoice || 'random',
              addVietsub: st.addVietsub,
              blurBackground: st.blurBackground,
              usePodcastBackground: isPodcastMode,
              onPartReady: async ({ part, ttsEngineUsed, voiceName }) => {
                const cap = globalSocialPublisher.buildCaption(st.title, part.partIndex, part.totalParts, orientation === 'vertical' ? 'tiktok' : 'facebook');
                await sendMediaFile(
                  'sendVideo',
                  'video',
                  part.filePath,
                  `${isPodcastMode ? '🎧 [Podcast Audio] ' : ''}${cap}\n(🎙️ ${voiceName} • ${ttsEngineUsed} • ${part.durationSec}s • Vietsub + QR)`
                );
              },
            });
            st.lastRenderedParts = batch.parts.map((p) => ({ partIndex: p.partIndex, totalParts: p.totalParts, filePath: p.filePath, fileName: p.fileName }));
            st.approved = false;
            cleanupOldPipelineMedia(45);
            await reply(
              `🎬 **ĐÃ TÁCH & GỬI XONG TOÀN BỘ ${batch.parts.length} PHẦN** (giọng random: **${batch.voiceName}**)\n` +
                `• Video: **${st.title}** (Phần 1 → Phần ${batch.parts.length})\n` +
                `• Bình luận 5 link Aff dự kiến:\n${affComment.text}\n\n` +
                `👉 Bạn xem lại các phần trên rồi bấm **✅ Duyệt** (tự up toàn bộ lên Drive ` +
                `\`Video_Da_Chinh_Sua\` để hẹn giờ đăng) hoặc **❌ Từ chối** (xóa nháp & làm lại):`,
              [
                [
                  { text: `⚡ Duyệt Toàn Bộ & Đăng Ngay (${batch.parts.length}p + FULL)`, callback_data: 'ag:vp_approve_auto' },
                ],
                [
                  { text: `✅ Duyệt & Chọn Kênh (${batch.parts.length} phần)`, callback_data: 'ag:vp_approve' },
                  { text: '❌ Từ chối & Làm lại', callback_data: 'ag:vp_reject' },
                ],
              ]
            );
          } catch (err: any) {
            await reply(`❌ Lỗi khi chạy quy trình: ${err?.message}`);
          }
          return true;
        }
      }
      if (action === 'workflows') {
        await answerCb();
        return false; // let TelegramPollingManager handle /workflows inline buttons
      }
    }

    // 2. Pending interactive prompt (Edit/Create file, Custom Honorific, Studio Image/Video, Aff Link, Video Link)
    const pending = this.pendingInput.get(chatKey);
    if (pending && pending.expiresAt > Date.now() && raw && !raw.startsWith('/')) {
      this.pendingInput.delete(chatKey);
      if (pending.type === 'set_title') {
        const chosenTitle = raw.trim().slice(0, 30) || 'Sếp';
        const data = this.readStore();
        data.preferredTitleByChat = data.preferredTitleByChat || {};
        data.preferredTitleByChat[chatKey] = chosenTitle;
        this.writeStore(data);
        await reply(
          `✅ Dạ ${chosenTitle}! Em là Vince — em đã lưu cách xưng hô mới ("em – ${chosenTitle}") rồi ạ. ${chosenTitle} cần em hỗ trợ việc gì cứ nhắn ngay nhé!`,
          [[{ text: '🏠 Menu Vince', callback_data: 'ag:menu' }]]
        );
        return true;
      }
      if (pending.type === 'aff_link') {
        await handleAffLinkSubmission(raw);
        return true;
      }
      if (pending.type === 'video_link') {
        await handleVideoLinkDownload(raw);
        return true;
      }
      if (pending.type === 'vp_manual_edit') {
        const st = this.videoPipelineByChat.get(chatKey);
        if (st) {
          if (/^(?:sửa|edit|chỉnh)\s*:/i.test(raw)) {
            const instr = raw.replace(/^(?:sửa|edit|chỉnh)\s*:/i, '').trim();
            st.editedScript = await rewriteScriptWithAI(st.editedScript || st.transcript || '', instr);
          } else {
            st.editedScript = raw;
          }
          st.voicePath = undefined; // reset TTS so new script will be synthesized
          st.updatedAt = Date.now();
          await showVideoPipelineBoard(st, `✅ Đã cập nhật văn bản mới (${st.editedScript.length} ký tự)! Bấm **🗣️ Văn bản → Âm thanh** hoặc **📱 Xuất Dọc / 🖥️ Xuất Ngang** nhé!`);
        }
        return true;
      }
      if (pending.type === 'vp_custom_minutes') {
        const st = this.videoPipelineByChat.get(chatKey);
        if (st) {
          st.maxSourceSeconds = 0; // Always process full video sequentially
          if (/^full$/i.test(raw.trim())) {
            st.splitSeconds = 0;
          } else {
            const mins = parseFloat(raw.replace(',', '.'));
            st.splitSeconds = !Number.isNaN(mins) && mins > 0 ? Math.max(60, Math.round(mins * 60)) : 300;
          }
          st.updatedAt = Date.now();
          const estCount = st.splitSeconds > 0 ? Math.max(1, Math.ceil(Math.max(1, st.durationSec || 60) / st.splitSeconds)) : 1;
          const chosenLabel =
            st.splitSeconds > 0
              ? `Cắt toàn bộ thành ${estCount} video × ${(st.splitSeconds / 60).toFixed(st.splitSeconds % 60 === 0 ? 0 : 1)} phút`
              : 'FULL (1 video nguyên bản)';
          await showVideoPipelineBoard(
            st,
            `✅ Bước 1: **${chosenLabel}**!\n⚙️ **BƯỚC 2:** Chọn thông số rồi bấm chạy — bot sẽ gửi hết **${estCount}/${estCount} video** cho bạn xem rồi mới hiện nút **✅ Duyệt**:`
          );
        }
        return true;
      }
      if (pending.type === 'cmt_add') {
        const cfg = globalAutoCommentStore.addCustomComment(raw);
        void globalCloudBackup.push();
        await showAutoCommentMenu(`✅ Đã thêm bình luận mẫu (#${cfg.customComments.length})!`);
        return true;
      }
      if (pending.type === 'cmt_reply_rule') {
        const segs = raw.split('|').map((s) => s.trim());
        if (segs.length < 2 || !segs[1]) {
          await reply('⚠️ Hãy nhập đúng mẫu `từ khóa | câu trả lời` (VD: `xin link,giá | Gửi bạn link ưu đãi: {{RANDOM_AFF_LINK}}`)!');
          return true;
        }
        globalAutoCommentStore.addReplyRule(segs[0], segs.slice(1).join(' | '));
        void globalCloudBackup.push();
        await showAutoCommentMenu(`✅ Đã thêm mẫu tự trả lời cho từ khóa \`${segs[0]}\`!`);
        return true;
      }
      if (pending.type === 'cfg_proxy') {
        const valClean = raw.trim();
        const nextVal = /^off$/i.test(valClean) ? '' : valClean;
        globalWorkflowStore.setCredentials({ YT_PROXY_URL: nextVal });
        process.env.YT_PROXY_URL = nextVal;
        void globalCloudBackup.push();
        await reply(
          nextVal
            ? `✅ Đã lưu **Proxy YouTube (\`YT_PROXY_URL\`)** & đồng bộ Cloud Backup!\nTừ giờ tải YouTube trên Cloud sẽ đi qua Proxy này.`
            : `✅ Đã tắt **Proxy YouTube**.`,
          [[{ text: '⚙️ Xem Cài đặt 24/7', callback_data: 'ag:cfg_cloud_menu' }, { text: '🏠 Menu', callback_data: 'ag:menu' }]]
        );
        return true;
      }
      if (pending.type === 'cfg_yt_api') {
        const segs = raw.split('|').map((s) => s.trim()).filter(Boolean);
        const baseUrl = String(process.env.RENDER_EXTERNAL_URL || 'https://vinceauto-backend.onrender.com').replace(/\/$/, '');
        if (segs.length === 2) {
          globalWorkflowStore.setCredentials({
            YOUTUBE_CLIENT_ID: segs[0],
            YOUTUBE_CLIENT_SECRET: segs[1],
          });
          process.env.YOUTUBE_CLIENT_ID = segs[0];
          process.env.YOUTUBE_CLIENT_SECRET = segs[1];
          void globalCloudBackup.push();
          await reply(
            `✅ Đã lưu **YouTube Client ID & Client Secret**!\n\n` +
              `👉 Bấm nút bên dưới để **Đăng nhập Google 1 chạm** — server sẽ tự lấy & lưu \`YOUTUBE_REFRESH_TOKEN\` 24/7 cho bạn:`,
            [[{ text: '🔗 Đăng nhập Google kết nối YouTube ngay', url: `${baseUrl}/auth/youtube` }]]
          );
          return true;
        }
        if (segs.length < 3) {
          await reply('⚠️ Hãy gửi `CLIENT_ID | CLIENT_SECRET` (2 phần) hoặc `CLIENT_ID | CLIENT_SECRET | REFRESH_TOKEN` (3 phần)!');
          return true;
        }
        globalWorkflowStore.setCredentials({
          YOUTUBE_CLIENT_ID: segs[0],
          YOUTUBE_CLIENT_SECRET: segs[1],
          YOUTUBE_REFRESH_TOKEN: segs[2],
        });
        process.env.YOUTUBE_CLIENT_ID = segs[0];
        process.env.YOUTUBE_CLIENT_SECRET = segs[1];
        process.env.YOUTUBE_REFRESH_TOKEN = segs[2];
        void globalCloudBackup.push();
        await reply(
          `✅ Đã lưu **YouTube Data API v3** & đồng bộ Cloud Backup!\nTừ giờ bot tự đăng **YouTube FULL & YouTube Shorts** qua API chính thức 24/7!`,
          [[{ text: '⚙️ Xem Cài đặt 24/7', callback_data: 'ag:cfg_cloud_menu' }, { text: '🏠 Menu', callback_data: 'ag:menu' }]]
        );
        return true;
      }
      if (pending.type === 'cfg_tt_api') {
        const segs = raw.split('|').map((s) => s.trim()).filter(Boolean);
        const baseUrl = String(process.env.RENDER_EXTERNAL_URL || 'https://vinceauto-backend.onrender.com').replace(/\/$/, '');
        if (segs.length === 2) {
          globalWorkflowStore.setCredentials({
            TIKTOK_CLIENT_KEY: segs[0],
            TIKTOK_CLIENT_SECRET: segs[1],
          });
          process.env.TIKTOK_CLIENT_KEY = segs[0];
          process.env.TIKTOK_CLIENT_SECRET = segs[1];
          void globalCloudBackup.push();
          await reply(
            `✅ Đã lưu **TikTok Client Key & Client Secret**!\n\n` +
              `👉 Bấm nút bên dưới để **Đăng nhập TikTok 1 chạm** — server sẽ tự lấy Access Token + Refresh Token (tự gia hạn 24/7):`,
            [[{ text: '🔗 Đăng nhập TikTok kết nối API ngay', url: `${baseUrl}/auth/tiktok` }]]
          );
          return true;
        }
        if (segs.length >= 3) {
          globalWorkflowStore.setCredentials({
            TIKTOK_CLIENT_KEY: segs[0],
            TIKTOK_CLIENT_SECRET: segs[1],
            TIKTOK_REFRESH_TOKEN: segs[2],
          });
          process.env.TIKTOK_CLIENT_KEY = segs[0];
          process.env.TIKTOK_CLIENT_SECRET = segs[1];
          process.env.TIKTOK_REFRESH_TOKEN = segs[2];
          void globalCloudBackup.push();
          await reply(
            `✅ Đã lưu **TikTok Client Key + Secret + Refresh Token** & đồng bộ Cloud Backup!`,
            [[{ text: '⚙️ Xem Cài đặt 24/7', callback_data: 'ag:cfg_cloud_menu' }, { text: '🏠 Menu', callback_data: 'ag:menu' }]]
          );
          return true;
        }
        const tok = raw.trim();
        globalWorkflowStore.setCredentials({ TIKTOK_ACCESS_TOKEN: tok });
        process.env.TIKTOK_ACCESS_TOKEN = tok;
        void globalCloudBackup.push();
        await reply(
          `✅ Đã lưu **TikTok Content Posting API Token** & đồng bộ Cloud Backup!\nTừ giờ bot tự đẩy video thẳng vào **Bản nháp (Inbox/Draft)** trên app TikTok điện thoại 24/7!`,
          [[{ text: '⚙️ Xem Cài đặt 24/7', callback_data: 'ag:cfg_cloud_menu' }, { text: '🏠 Menu', callback_data: 'ag:menu' }]]
        );
        return true;
      }
      if (pending.type === 'qr_upload') {
        await reply('💳 Hãy gửi **ảnh Mã QR** (dạng hình ảnh) chứ không phải văn bản nhé!');
        return true;
      }
      if (pending.type === 'studio_image') {
        await runGenerateImage(raw);
        return true;
      }
      if (pending.type === 'studio_video') {
        await runGenerateVideo(raw);
        return true;
      }
      if (pending.type === 'agy_prompt') {
        const agyModel = this.readStore().activeAntigravityModelByChat?.[chatKey] || 'pro';
        const job = this.enqueueStudioJob('agy_prompt', chatKey, raw, raw.slice(0, 200), agyModel);
        await reply(
          `🚀 Đã gửi prompt vào **Antigravity** (Model: **${agyModel}**, Job \`${job.id}\`).\n` +
            (this.isStudioBridgeOnline()
              ? '⏳ Cầu nối PC đang thực thi và sẽ gửi ảnh xác nhận về ngay!'
              : '⚠️ Cầu nối PC đang Offline — hãy chạy `start-pc-antigravity-bridge.bat` trên Windows để thực thi lệnh này.')
        );
        return true;
      }
      if (pending.type === 'pc_open_app') {
        const appName = raw.trim();
        const job = this.enqueueStudioJob('pc_open_app', chatKey, appName, `Mở app ${appName}`);
        await reply(
          this.isStudioBridgeOnline()
            ? `🖥️ Đang mở **${appName}** trên PC (Job \`${job.id}\`) và chụp ảnh xác nhận...`
            : `⚠️ Đã xếp lệnh mở **${appName}** (\`${job.id}\`), nhưng Cầu nối PC đang Offline — hãy bật \`start-pc-antigravity-bridge.bat\` trên Windows.`
        );
        return true;
      }
      await runEditOrCreateFile(pending.type, raw);
      return true;
    }

    // 3. Slash Commands
    if (raw.startsWith('/')) {
      const m = raw.match(/^\/([a-zA-Z0-9_]+)(?:@[a-zA-Z0-9_]+)?(?:\s+([\s\S]+))?$/);
      const cmd = (m?.[1] || '').toLowerCase();
      const arg = (m?.[2] || '').trim();

      if (cmd === 'screen' || cmd === 'chupmanhinh') {
        const job = this.enqueueStudioJob('pc_screenshot', chatKey, 'capture', 'Chụp màn hình PC');
        await reply(
          this.isStudioBridgeOnline()
            ? `📸 Đang chụp màn hình PC... (Job \`${job.id}\`)`
            : `⚠️ Đã xếp lệnh chụp màn hình (\`${job.id}\`), nhưng Cầu nối PC đang Offline — hãy chạy \`start-pc-antigravity-bridge.bat\` trên Windows!`
        );
        return true;
      }
      if (cmd === 'agy') {
        const agyModel = this.readStore().activeAntigravityModelByChat?.[chatKey] || 'pro';
        if (arg) {
          const job = this.enqueueStudioJob('agy_prompt', chatKey, arg, arg.slice(0, 200), agyModel);
          await reply(
            `🚀 Đã gửi prompt vào **Antigravity** (Model: **${agyModel}**, Job \`${job.id}\`).` +
              (this.isStudioBridgeOnline() ? '' : '\n⚠️ Cầu nối PC đang Offline — hãy chạy `start-pc-antigravity-bridge.bat` trên Windows.')
          );
        } else {
          this.pendingInput.set(chatKey, { type: 'agy_prompt', expiresAt: Date.now() + 15 * 60 * 1000 });
          await reply(`💬 Nhập prompt bạn muốn gửi vào **Antigravity** (Model: **${agyModel}**):`);
        }
        return true;
      }
      if (cmd === 'agymodel') {
        const cur = this.readStore().activeAntigravityModelByChat?.[chatKey] || 'pro';
        await reply(
          `🧠 **Chọn Model Antigravity**\n• Đang dùng: **${cur}**`,
          [
            [{ text: `${cur === 'flash_lite' ? '✅ ' : ''}⚡ Flash Lite (nhanh, nhẹ)`, callback_data: 'ag:agy_model:flash_lite' }],
            [{ text: `${cur === 'flash' ? '✅ ' : ''}🚀 Flash (cân bằng)`, callback_data: 'ag:agy_model:flash' }],
            [{ text: `${cur === 'pro' ? '✅ ' : ''}🧠 Pro (mạnh nhất)`, callback_data: 'ag:agy_model:pro' }],
            [{ text: '🏠 Menu chính', callback_data: 'ag:menu' }],
          ]
        );
        return true;
      }
      if (cmd === 'tab') {
        const lower = arg.toLowerCase();
        const mode = lower === 'alt' || lower === 'window' ? 'alt_tab' : lower === 'prev' || lower === 'back' ? 'ctrl_shift_tab' : 'ctrl_tab';
        const job = this.enqueueStudioJob('pc_switch_tab', chatKey, mode, `Đổi tab (${mode})`);
        await reply(
          this.isStudioBridgeOnline()
            ? `🔄 Đang đổi tab/cửa sổ (\`${mode}\`, Job \`${job.id}\`)...`
            : `⚠️ Đã xếp lệnh đổi tab (\`${job.id}\`), nhưng Cầu nối PC đang Offline — hãy bật \`start-pc-antigravity-bridge.bat\`.`
        );
        return true;
      }
      if (cmd === 'open') {
        if (arg) {
          const job = this.enqueueStudioJob('pc_open_app', chatKey, arg, `Mở app ${arg}`);
          await reply(
            this.isStudioBridgeOnline()
              ? `🖥️ Đang mở **${arg}** trên PC (Job \`${job.id}\`)...`
              : `⚠️ Đã xếp lệnh mở **${arg}** (\`${job.id}\`), nhưng Cầu nối PC đang Offline — hãy bật \`start-pc-antigravity-bridge.bat\`.`
          );
        } else {
          this.pendingInput.set(chatKey, { type: 'pc_open_app', expiresAt: Date.now() + 15 * 60 * 1000 });
          await reply('⌨️ Gõ tên ứng dụng muốn mở trên PC (vd: `chrome`, `notepad`, `capcut`, `code`):');
        }
        return true;
      }
      if (cmd === 'aff' || cmd === 'linkaff' || cmd === 'guilinkaff') {
        if (arg) {
          await handleAffLinkSubmission(arg);
        } else {
          const title = this.getHonorific(this.readStore(), chatKey);
          this.pendingInput.set(chatKey, { type: 'aff_link', expiresAt: Date.now() + 15 * 60 * 1000 });
          await reply(`🛒 Dạ ${title}, gửi 1 hoặc nhiều link Affiliate vào đây để em Vince lưu vào Google Sheet nhé!`);
        }
        return true;
      }
      if (cmd === 'linkvideo' || cmd === 'taivideo' || cmd === 'dlvideo') {
        if (arg) {
          await handleVideoLinkDownload(arg);
        } else {
          const title = this.getHonorific(this.readStore(), chatKey);
          this.pendingInput.set(chatKey, { type: 'video_link', expiresAt: Date.now() + 15 * 60 * 1000 });
          await reply(`🎬 Dạ ${title}, gửi link video (YouTube / Facebook / Douyin / TikTok / phimai.upco.vn) vào đây để em tải KHÔNG LOGO & xử lý ạ!`);
        }
        return true;
      }
      if (cmd === 'start') {
        if (isUtilityBot) {
          await showMainMenu();
          return true;
        }
        const data = this.readStore();
        if (!data.preferredTitleByChat?.[chatKey]) {
          await showTitleSetupPrompt(true);
        } else {
          await showMainMenu();
        }
        return true;
      }
      if (cmd === 'setup' || cmd === 'xungho' || cmd === 'ten') {
        if (isUtilityBot) {
          await showMainMenu();
          return true;
        }
        if (arg) {
          const chosenTitle = arg.slice(0, 30);
          const data = this.readStore();
          data.preferredTitleByChat = data.preferredTitleByChat || {};
          data.preferredTitleByChat[chatKey] = chosenTitle;
          this.writeStore(data);
          await reply(`✅ Dạ ${chosenTitle}! Em là Vince — từ giờ em sẽ gọi là "${chosenTitle}" và xưng "em" ạ.`);
          return true;
        }
        await showTitleSetupPrompt(false);
        return true;
      }
      if (cmd === 'jobs' || cmd === 'job' || cmd === 'kiemjob') {
        const kw = arg.trim();
        const label = kw ? `Từ khóa: "${kw}"` : 'Tất cả mới nhất';
        const jobs = await fetchTodayRemoteJobs({ keyword: kw, limit: 8 });
        await reply(formatRemoteJobsMessage(jobs, label), [
          [
            { text: '🌐 Tất cả', callback_data: 'ag:jobs_today:all' },
            { text: '🤖 AI / Auto', callback_data: 'ag:jobs_today:ai' },
          ],
          [
            { text: '🎨 Design / Video', callback_data: 'ag:jobs_today:video' },
            { text: '📣 Marketing', callback_data: 'ag:jobs_today:marketing' },
          ],
          [{ text: '🏠 Menu chính', callback_data: 'ag:menu' }],
        ]);
        return true;
      }
      if (cmd === 'menu' || cmd === 'help' || cmd === 'antigravity') {
        await showMainMenu();
        return true;
      }
      if (cmd === 'studio' || cmd === 'gemini') {
        await showMediaStudioMenu();
        return true;
      }
      if (cmd === 'model' || cmd === 'provider' || cmd === 'providers') {
        await showProvidersMenu();
        return true;
      }
      if (cmd === 'nho' || cmd === 'ghinho' || cmd === 'memory') {
        const data = this.readStore();
        const title = this.getHonorific(data, chatKey);
        if (arg) {
          this.recordMemory(data, chatKey, 'pin', arg);
          this.writeStore(data);
          await reply(`📌 Dạ ${title}, em Vince đã ghi nhớ cẩn thận vào bộ nhớ lâu dài:\n• "${arg}"\n\nSau này ${title} chỉ cần hỏi lại là em nhắc ngay ạ.`);
          return true;
        }
        const list = (data.memoryByChat?.[chatKey] || []).slice(-12).reverse();
        if (list.length === 0) {
          await reply(`🧠 Dạ ${title}, bộ nhớ hiện chưa có mục nào. ${title} cứ nhắn tin, gửi ảnh/tài liệu/link hoặc dùng \`/nho <nội dung>\` là em Vince sẽ lưu lại đầy đủ ạ.`);
          return true;
        }
        const lines = list.map((m, i) => `${i + 1}. [${this.formatVNTime(m.at)}] ${m.content.slice(0, 120)}`).join('\n');
        await reply(`🧠 Dạ ${title}, đây là ${list.length} nội dung gần nhất em Vince đang ghi nhớ (tổng ${(data.memoryByChat?.[chatKey] || []).length} mục):\n\n${lines}\n\n👉 ${title} có thể hỏi lại bất kỳ mục nào hoặc gõ \`/nho <nội dung>\` để ghim thêm ạ.`);
        return true;
      }
      if (cmd === 'veanh' || cmd === 'image' || cmd === 'anh' || cmd === 'taoanh') {
        await runGenerateImage(arg);
        return true;
      }
      if (cmd === 'taovideo' || cmd === 'video' || cmd === 'flow' || cmd === 'veo') {
        if (!arg) {
          await showMediaStudioMenu();
          return true;
        }
        await runGenerateVideo(arg);
        return true;
      }
      if (cmd === 'projects' || cmd === 'duan') {
        await showProjectsMenu();
        return true;
      }
      if (cmd === 'history' || cmd === 'lichsu') {
        await showHistoryMenu();
        return true;
      }
      if (cmd === 'newchat' || cmd === 'moi') {
        this.getOrCreateSession(chatKey, true);
        await reply('🆕 Đã tạo phiên chat Antigravity mới! Nhắn yêu cầu của bạn ngay bên dưới:');
        return true;
      }
      if (cmd === 'files' || cmd === 'ls') {
        await showFilesMenu(arg);
        return true;
      }
      if (cmd === 'read' || cmd === 'cat') {
        if (!arg) {
          await reply('⚠️ VD: `/read package.json`');
          return true;
        }
        const data = this.readStore();
        const repo = data.activeRepoByChat[chatKey] || DEFAULT_REPO;
        const f = await this.readRepoFile(repo, arg);
        if (!f) {
          await reply(`❌ Không tìm thấy file \`${arg}\` trong \`${repo}\`.`);
          return true;
        }
        await reply(`📄 ${repo}/${arg}:\n\n${f.content.slice(0, 3600)}`);
        return true;
      }
      if (cmd === 'editcode') {
        await runEditOrCreateFile('editcode', arg);
        return true;
      }
      if (cmd === 'createfile') {
        await runEditOrCreateFile('createfile', arg);
        return true;
      }
      // Let existing workflow/MMO commands (/workflows, /create, /doanhthu, /videoqc...) fall through to TelegramPollingManager!
      return false;
    }

    // 3a. Direct Video File Upload (Cơ chế 2: Gửi trực tiếp File Video vào @chinavietsub_bot)
    if (payload.videoFileId) {
      await reply('⏳ Đang tải file video trực tiếp từ Telegram để đưa vào quy trình xử lý...');
      const file = await this.downloadTelegramFile(botToken, payload.videoFileId);
      if (!file) {
        await reply('❌ Không tải được file video từ Telegram (Telegram giới hạn bot tải file ≤ 20MB; nếu video nặng hơn hãy gửi Link video nhé!).');
        return true;
      }
      const outPath = path.join(getMediaWorkDir(), `upload_tg_${Date.now()}.mp4`);
      fs.writeFileSync(outPath, file.buffer);
      const dur = await probeDurationSec(outPath);
      const state: IVideoPipelineState = {
        sourceUrl: 'telegram_upload',
        platform: 'direct',
        title: raw || 'Video tải lên trực tiếp',
        videoPath: outPath,
        durationSec: dur,
        splitSeconds: 150,
        maxSourceSeconds: 0,
        addVietsub: true,
        blurBackground: true,
        ttsEngine: 'auto',
        ttsVoice: 'random',
        updatedAt: Date.now(),
      };
      this.videoPipelineByChat.set(chatKey, state);
      if (isCatnAiBot) {
        await publishDirectToCatnAiPage(state, `✅ Đã nhận video gửi trực tiếp (${(file.buffer.length / 1024 / 1024).toFixed(1)} MB)!`);
        return true;
      }
      await askVideoDurationPrompt(state, `✅ Đã nhận video gửi trực tiếp (${(file.buffer.length / 1024 / 1024).toFixed(1)} MB)!`);
      return true;
    }

    // 3b. Multimodal Photo: QR Donate Setup (for @chinavietsub_bot) OR Image Editing / PaddleOCR
    if (payload.photoFileId) {
      const pendingQr = this.pendingInput.get(chatKey);
      if (isChinaVideoBot || (pendingQr && pendingQr.type === 'qr_upload' && pendingQr.expiresAt > Date.now())) {
        this.pendingInput.delete(chatKey);
        const file = await this.downloadTelegramFile(botToken, payload.photoFileId);
        if (!file) {
          await reply('❌ Không tải được ảnh Mã QR từ Telegram. Hãy gửi lại ảnh nhé!');
          return true;
        }
        const qrPath = getQrDonatePath();
        fs.writeFileSync(qrPath, file.buffer);
        await reply(
          '✅ Đã lưu **ảnh Mã QR ủng hộ** thành công!\nTừ giờ mọi video cắt xong sẽ tự động ghép thêm 3 giây ảnh Mã QR này ở cuối video.',
          [[{ text: '🏠 Menu chính', callback_data: 'ag:menu' }]]
        );
        return true;
      }
      const photoTitle = this.getHonorific(this.readStore(), chatKey);
      const llm = this.resolveSelectedLLM(chatKey, true);
      const isEditRequest = /(sửa ảnh|chỉnh ảnh|chỉnh sửa|đổi nền|thay nền|biến thành|phong cách|anime|pixar|edit|background|vẽ lại|làm đẹp|thêm chữ|xóa vật)/i.test(raw);
      await reply(
        isEditRequest
          ? `🎨 Dạ ${photoTitle}, em Vince đang chỉnh sửa ảnh AI theo yêu cầu "${raw}"...`
          : `🖼️ Dạ ${photoTitle}, em Vince đang chạy PaddleOCR & phân tích ảnh bằng ${llm.providerLabel}...`
      );

      const file = await this.downloadTelegramFile(botToken, payload.photoFileId);
      if (!file) {
        await reply(`❌ Dạ ${photoTitle}, em chưa tải được ảnh từ Telegram, ${photoTitle} thử gửi lại giúp em nhé.`);
        return true;
      }

      const dataUrl = `data:image/jpeg;base64,${file.buffer.toString('base64')}`;

      if (isEditRequest) {
        // Step 1: Ask Vision LLM to craft a precise English img2img / Flux edit prompt preserving the subject
        const promptBuild = await globalAIRouter.routeAndExecute(
          [
            {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: `Describe this image briefly and rewrite the user's edit request into ONE concise, high-quality English image-generation/editing prompt (no explanation, prompt only). User request: "${raw}"`,
                },
                { type: 'image_url', image_url: { url: dataUrl } },
              ],
            },
          ],
          'auto',
          llm.explicitProvider,
          { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model, temperature: 0.3 }
        );
        const editPrompt = promptBuild.text.trim().slice(0, 600);

        const creds = globalWorkflowStore.getCredentials() || {};
        const cfKey = String(creds.CLOUDFLARE_AI_API_KEY || process.env.CLOUDFLARE_AI_API_KEY || '').trim();
        const cfAccount = String(creds.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
        let sentEdited = false;

        if (cfKey && cfAccount) {
          // Try Cloudflare Stable Diffusion img2img first (uses original photo pixels!), then Flux 1 Schnell
          try {
            const img2imgRes = await axios.post(
              `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/runwayml/stable-diffusion-v1-5-img2img`,
              { prompt: editPrompt, image: Array.from(file.buffer), strength: 0.65, num_steps: 20 },
              { headers: { Authorization: `Bearer ${cfKey}` }, responseType: 'arraybuffer', timeout: 35000 }
            );
            const form = new FormData();
            form.append('chat_id', String(payload.chatId));
            form.append('caption', `✨ Dạ Sếp, ảnh đã chỉnh sửa xong (Cloudflare Img2Img): ${raw}`);
            form.append('photo', new Blob([Buffer.from(img2imgRes.data)], { type: 'image/png' }), 'edited.png');
            await axios.post(`https://api.telegram.org/bot${botToken}/sendPhoto`, form, { timeout: 25000 });
            sentEdited = true;
          } catch {
            try {
              const fluxRes = await axios.post(
                `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
                { prompt: editPrompt },
                { headers: { Authorization: `Bearer ${cfKey}` }, timeout: 30000 }
              );
              const b64 = fluxRes.data?.result?.image;
              if (b64) {
                const form = new FormData();
                form.append('chat_id', String(payload.chatId));
                form.append('caption', `✨ Dạ Sếp, ảnh đã chỉnh sửa xong (Cloudflare Flux 1): ${raw}`);
                form.append('photo', new Blob([Buffer.from(b64, 'base64')], { type: 'image/jpeg' }), 'edited_flux.jpg');
                await axios.post(`https://api.telegram.org/bot${botToken}/sendPhoto`, form, { timeout: 25000 });
                sentEdited = true;
              }
            } catch {
              // fallback below
            }
          }
        }

        if (!sentEdited) {
          const fallbackUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(editPrompt)}?width=1024&height=1024&nologo=true`;
          await axios
            .post(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
              chat_id: payload.chatId,
              photo: fallbackUrl,
              caption: `✨ Dạ Sếp, ảnh đã chỉnh sửa xong: ${raw}`,
            })
            .catch(async () => reply(`✨ Dạ Sếp, link ảnh đã chỉnh sửa của Sếp ạ:\n${fallbackUrl}`));
        }

        // Persist photo edit request into session & long-term memory
        const { data, session } = this.getOrCreateSession(chatKey);
        const nowIso = new Date().toISOString();
        session.messages.push({ role: 'user', content: `[Sếp gửi ảnh yêu cầu chỉnh sửa]: ${raw}`, at: nowIso });
        session.messages.push({ role: 'assistant', content: `Em đã chỉnh sửa ảnh theo yêu cầu "${raw}" (prompt: ${editPrompt.slice(0, 200)}).`, at: nowIso });
        this.recordMemory(data, chatKey, 'photo', `Ảnh Sếp gửi để chỉnh sửa: ${raw}`, editPrompt.slice(0, 350));
        session.updatedAt = nowIso;
        this.writeStore(data);
        return true;
      }

      // OCR via PaddleOCR (if installed on host) + Vision LLM analysis
      const ocrRes = await extractDocumentOrOCR(file.buffer, 'photo.jpg');
      const ocrSnippet = ocrRes.engine === 'paddleocr' && ocrRes.text ? `\n\n[PaddleOCR trích xuất chữ]:\n${ocrRes.text}` : '';
      const promptText =
        (raw || 'Hãy đọc toàn bộ chữ (OCR) và phân tích chi tiết nội dung ảnh này bằng tiếng Việt.') + ocrSnippet;

      const aiRes = await globalAIRouter.routeAndExecute(
        [
          {
            role: 'system',
            content:
              `Tên của bạn là Vince — nhân viên trợ lý riêng tận tình & tỉ mỉ. Luôn gọi người dùng là "${photoTitle}" và xưng "em". Đọc kỹ chữ/chi tiết trong ảnh và trình bày gọn gàng bằng tiếng Việt.`,
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: promptText },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
        'auto',
        llm.explicitProvider,
        { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model, temperature: 0.25 }
      );

      // Persist photo & analysis into session + long-term memory
      const { data, session } = this.getOrCreateSession(chatKey);
      const nowIso = new Date().toISOString();
      session.messages.push({
        role: 'user',
        content: `[${photoTitle} gửi ảnh]${raw ? ` Ghi chú: ${raw}` : ''}`,
        at: nowIso,
      });
      session.messages.push({ role: 'assistant', content: aiRes.text, at: nowIso });
      this.recordMemory(
        data,
        chatKey,
        'photo',
        raw ? `Ảnh ${photoTitle} gửi (${raw})` : `Ảnh ${photoTitle} gửi`,
        `${ocrRes.text ? `[OCR: ${ocrRes.text.slice(0, 200)}] ` : ''}${aiRes.text.slice(0, 420)}`
      );
      session.updatedAt = nowIso;
      this.writeStore(data);

      await reply(`🖼️ ${aiRes.text}`);
      return true;
    }

    // 3c. Document: CSV Affiliate Links -> Google Sheet OR Video File OR MarkItDown/OCR Reader
    if (payload.documentFileId) {
      const fileName = payload.documentName || 'document.txt';
      const lowerName = fileName.toLowerCase();

      // YouTube Netscape cookies.txt upload -> auto-save YOUTUBE_COOKIES_B64 (encrypted backup to Gist!)
      if (lowerName.endsWith('.txt') && /cookie/i.test(lowerName)) {
        const file = await this.downloadTelegramFile(botToken, payload.documentFileId);
        if (!file) {
          await reply('❌ Không tải được file cookies.txt từ Telegram. Hãy gửi lại nhé!');
          return true;
        }
        const txt = file.buffer.toString('utf-8');
        if (!txt.includes('youtube.com') && !txt.includes('Netscape HTTP Cookie')) {
          await reply('⚠️ File này không đúng định dạng Netscape `cookies.txt` của YouTube. Hãy xuất từ trang youtube.com bằng extension **Get cookies.txt LOCALLY** rồi gửi lại nhé!');
          return true;
        }
        const b64 = file.buffer.toString('base64');
        const cookiePath = path.join(globalWorkflowStore.getDataDir(), 'bin', 'yt_cookies.txt');
        if (!fs.existsSync(path.dirname(cookiePath))) fs.mkdirSync(path.dirname(cookiePath), { recursive: true });
        fs.writeFileSync(cookiePath, file.buffer);
        globalWorkflowStore.setCredentials({ YOUTUBE_COOKIES_B64: b64 });
        process.env.YOUTUBE_COOKIES_B64 = b64;
        void globalCloudBackup.push();
        await reply(
          '✅ Đã nạp **Cookie YouTube** thành công & lưu mã hóa lên Cloud!\n' +
            'Từ giờ `@chinavietsub_bot` có thể tải video YouTube 24/7 trên Render kể cả khi tắt máy. Hãy gửi link YouTube test ngay nhé!'
        );
        return true;
      }

      // CSV Affiliate Link Import -> Google Sheet (01_Kho_Link_Shopee_Affiliate)
      if (lowerName.endsWith('.csv') || (isUtilityBot && lowerName.endsWith('.txt'))) {
        if (isCatnAiBot) {
          await reply('🛒 Link Affiliate & file CSV bạn gửi sang bot riêng **@Aff_meo_bot** nhé! Ở đây chỉ nhận Link Video / file Video để đăng thẳng lên Fanpage **Loài mèo gắn link**.');
          return true;
        }
        if (isChinaVideoBot) {
          await reply('🛒 Từ giờ link Affiliate & file CSV bạn gửi sang bot riêng **@Aff_meo_bot** nhé!');
          return true;
        }
        await reply(`📊 Đang đọc file "${fileName}" và lưu toàn bộ link Affiliate vào Google Sheet...`);
        const file = await this.downloadTelegramFile(botToken, payload.documentFileId);
        if (!file) {
          await reply('❌ Không tải được file CSV từ Telegram. Hãy gửi lại giúp em nhé!');
          return true;
        }
        const csvText = file.buffer.toString('utf-8');
        await handleAffLinkSubmission(csvText);
        return true;
      }

      // Direct video sent as Document (.mp4 / .mov / .mkv)
      if (/\.(mp4|mov|mkv|webm)$/i.test(lowerName)) {
        await reply(`⏳ Đang tải file video "${fileName}" từ Telegram...`);
        const file = await this.downloadTelegramFile(botToken, payload.documentFileId);
        if (!file) {
          await reply('❌ Không tải được file video (giới hạn Telegram Bot ≤ 20MB; video lớn hơn hãy gửi Link video nhé!).');
          return true;
        }
        const outPath = path.join(getMediaWorkDir(), `upload_doc_${Date.now()}.mp4`);
        fs.writeFileSync(outPath, file.buffer);
        const dur = await probeDurationSec(outPath);
        const state: IVideoPipelineState = {
          sourceUrl: 'telegram_upload',
          platform: 'direct',
          title: raw || fileName.replace(/\.[^.]+$/, ''),
          videoPath: outPath,
          durationSec: dur,
          splitSeconds: 150,
          maxSourceSeconds: 0,
          addVietsub: true,
          blurBackground: true,
          ttsEngine: 'auto',
          ttsVoice: 'random',
          updatedAt: Date.now(),
        };
        this.videoPipelineByChat.set(chatKey, state);
        if (isCatnAiBot) {
          await publishDirectToCatnAiPage(state, `✅ Đã nhận file video "${fileName}" (${(file.buffer.length / 1024 / 1024).toFixed(1)} MB)!`);
          return true;
        }
        await askVideoDurationPrompt(state, `✅ Đã nhận file video "${fileName}" (${(file.buffer.length / 1024 / 1024).toFixed(1)} MB)!`);
        return true;
      }

      const docStore = this.readStore();
      const docTitle = this.getHonorific(docStore, chatKey);
      const llm = this.resolveSelectedLLM(chatKey, false);
      await reply(`📄 Dạ ${docTitle}, em Vince đang đọc tài liệu "${fileName}" bằng MarkItDown/OCR & phân tích với ${llm.providerLabel}...`);
      const file = await this.downloadTelegramFile(botToken, payload.documentFileId);
      if (!file) {
        await reply(`❌ Dạ ${docTitle}, em chưa tải được file từ Telegram, ${docTitle} thử gửi lại giúp em nhé.`);
        return true;
      }
      const parsedDoc = await extractDocumentOrOCR(file.buffer, fileName);
      const aiRes = await globalAIRouter.routeAndExecute(
        [
          {
            role: 'system',
            content:
              `Tên của bạn là Vince — nhân viên trợ lý riêng tận tình & tỉ mỉ, chuyên phân tích tài liệu (Word/Excel/PowerPoint/PDF/Code). Luôn gọi người dùng là "${docTitle}" và xưng "em", trình bày sạch đẹp bằng tiếng Việt.`,
          },
          {
            role: 'user',
            content: `File: ${fileName} (Engine: ${parsedDoc.engine})\nYêu cầu của ${docTitle}: ${raw || 'Tóm tắt chi tiết nội dung chính, rút ra các điểm quan trọng và đề xuất hành động.'}\n\nNội dung trích xuất:\n${parsedDoc.text}`,
          },
        ],
        'auto',
        llm.explicitProvider,
        { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model, temperature: 0.25 }
      );

      // Persist document & analysis into session + long-term memory
      const { data, session } = this.getOrCreateSession(chatKey);
      const nowIso = new Date().toISOString();
      session.messages.push({
        role: 'user',
        content: `[${docTitle} gửi tài liệu: ${fileName}]${raw ? ` Yêu cầu: ${raw}` : ''}`,
        at: nowIso,
      });
      session.messages.push({ role: 'assistant', content: aiRes.text, at: nowIso });
      this.recordMemory(
        data,
        chatKey,
        'document',
        `Tài liệu "${fileName}"${raw ? ` (${raw})` : ''}`,
        `${aiRes.text.slice(0, 420)} | Trích đoạn gốc: ${parsedDoc.text.slice(0, 180)}`
      );
      session.updatedAt = nowIso;
      this.writeStore(data);

      await reply(`📄 [${fileName}]\n\n${aiRes.text}`);
      return true;
    }

    // 4. Free-form Vince AI Chat (with natural-language Image/Video AI routing, persistent memory & honorific)
    if (raw) {
      if (isAffMeoBot) {
        if (/https?:\/\/[^\s]+/i.test(raw)) {
          await handleAffLinkSubmission(raw);
          return true;
        }
        await showMainMenu();
        return true;
      }
      if (isCatnAiBot) {
        if (/https?:\/\/[^\s]+/i.test(raw)) {
          if (/(shopee|shp\.ee|lazada|s\.click)/i.test(raw)) {
            await reply('🛒 Link Affiliate bạn gửi sang bot riêng **@Aff_meo_bot** nhé! Ở đây chỉ cần dán Link Video để đăng thẳng lên Fanpage **Loài mèo gắn link**.');
          } else {
            await handleVideoLinkDownload(raw);
          }
          return true;
        }
        await showMainMenu();
        return true;
      }
      if (isChinaVideoBot) {
        if (/https?:\/\/[^\s]+/i.test(raw)) {
          if (/(shopee|shp\.ee|lazada|s\.click)/i.test(raw)) {
            await reply('🛒 Link Affiliate từ giờ bạn gửi vào bot riêng **@Aff_meo_bot** nhé! Ở đây chỉ nhận Link Video (YouTube / TikTok / Facebook / Douyin / phimai.upco.vn).');
          } else {
            await handleVideoLinkDownload(raw);
          }
          return true;
        }
        const nlImg = raw.match(/^(?:(?:hãy\s+)?(?:tạo ảnh|vẽ ảnh|tạo hình)(?:\s+ai)?)\s+([\s\S]{3,})$/i);
        if (nlImg) {
          await runGenerateImage(nlImg[1]);
          return true;
        }
        const nlVid = raw.match(/^(?:(?:hãy\s+)?(?:tạo video|làm video|tạo clip)(?:\s+ai|\s+veo|\s+flow)?)\s+([\s\S]{3,})$/i);
        if (nlVid) {
          await runGenerateVideo(nlVid[1]);
          return true;
        }
        await showMainMenu();
        return true;
      }
      const nlImgMatch = raw.match(/^(?:(?:em\s+|vince\s+)?(?:hãy\s+)?(?:tạo ảnh|vẽ ảnh|tạo hình|vẽ giúp|tạo bức ảnh)(?:\s+ai)?(?:\s+cho\s+\S+)?)\s+([\s\S]{3,})$/i);
      if (nlImgMatch) {
        await runGenerateImage(nlImgMatch[1]);
        return true;
      }
      const nlVidMatch = raw.match(/^(?:(?:em\s+|vince\s+)?(?:hãy\s+)?(?:tạo video|làm video|tạo clip|làm clip)(?:\s+ai|\s+veo|\s+flow)?(?:\s+cho\s+\S+)?)\s+([\s\S]{3,})$/i);
      if (nlVidMatch) {
        await runGenerateVideo(nlVidMatch[1]);
        return true;
      }

      // Immediately show "typing..." in Telegram so user sees instant responsiveness
      void axios
        .post(`https://api.telegram.org/bot${botToken}/sendChatAction`, { chat_id: payload.chatId, action: 'typing' }, { timeout: 5000 })
        .catch(() => undefined);

      const { data, session } = this.getOrCreateSession(chatKey);
      const hasConfiguredTitle = Boolean((data.preferredTitleByChat?.[chatKey] || '').trim());
      const title = this.getHonorific(data, chatKey);
      const llm = this.resolveSelectedLLM(chatKey, false);
      const now = new Date().toISOString();
      if (session.messages.length === 0) {
        session.title = raw.slice(0, 42);
      }

      // Build long-term memory recall BEFORE pushing current message (so recall finds past items cleanly)
      const memoryContext = this.buildMemoryContext(data, chatKey, raw, session.id);

      session.messages.push({ role: 'user', content: raw, at: now });
      if (session.messages.length > 200) {
        session.messages.splice(0, session.messages.length - 200);
      }

      // Auto-record what user sent into persistent long-term memory (synced encrypted to GitHub Gist)
      const isPinRequest = /(nhớ giúp|ghi nhớ|lưu lại|đừng quên|nhớ kỹ|nhớ nhé|nhớ giùm|note lại)/i.test(raw);
      const hasLink = /https?:\/\/\S+/i.test(raw);
      if (isPinRequest) {
        this.recordMemory(data, chatKey, 'pin', raw);
      } else if (hasLink) {
        this.recordMemory(data, chatKey, 'link', raw);
      } else if (raw.length >= 6) {
        this.recordMemory(data, chatKey, 'text', raw);
      }

      const historyMessages = session.messages.slice(-14).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const memoryBlock = memoryContext
        ? `\n\n[BỘ NHỚ LỊCH SỬ ${title.toUpperCase()} ĐÃ GỬI (Dùng để trả lời chính xác khi ${title} hỏi lại)]\n${memoryContext}`
        : '';

      const aiRes = await globalAIRouter.routeAndExecute(
        [
          {
            role: 'system',
            content:
              `[SOUL — TRỢ LÝ RIÊNG TÊN VINCE (TẬN TÌNH & TỈ MỈ)]\n` +
              `Tên của bạn là Vince — nhân viên / trợ lý AI riêng tận tình và tỉ mỉ.\n` +
              `Quy tắc xưng hô BẮT BUỘC:\n` +
              `- Luôn xưng "em" (hoặc "em Vince" khi giới thiệu) và gọi người dùng là "${title}" một cách lễ phép, chuyên nghiệp, chân thành và tự nhiên (TUYỆT ĐỐI không gọi "bạn").\n` +
              `Phong cách làm việc:\n` +
              `1. Ghi nhớ chuẩn xác: Luôn đối chiếu kỹ lịch sử hội thoại và mục [BỘ NHỚ LỊCH SỬ] bên dưới. Khi ${title} hỏi lại bất kỳ tin nhắn, link, ảnh, tài liệu hay dặn dò nào trước đó, hãy trích dẫn chính xác, đầy đủ.\n` +
              `2. Tận tình: Thấu hiểu kỹ mục đích công việc của ${title}, giải thích rõ ràng từng bước để ${title} dễ quyết định và áp dụng ngay, không bao giờ trả lời cộc lốc hay máy móc.\n` +
              `3. Tỉ mỉ: Trình bày sạch đẹp bằng gạch đầu dòng ngắn gọn, chú ý các chi tiết quan trọng và lưu ý nhỏ dễ bị bỏ sót.\n` +
              `4. Gọn gàng trên điện thoại: Đi thẳng vào trọng tâm, dễ đọc nhanh, cuối câu có thể hỏi nhẹ 1 câu xem ${title} cần em xử lý thêm bước tiếp theo không.\n` +
              `5. Trả lời bằng tiếng Việt tự nhiên (trừ khi ${title} yêu cầu ngôn ngữ khác).` +
              memoryBlock,
          },
          ...historyMessages,
        ],
        'auto',
        llm.explicitProvider,
        { baseUrl: llm.baseUrl, apiKey: llm.apiKey, model: llm.model, temperature: 0.35, timeoutMs: 12000 }
      );

      session.messages.push({ role: 'assistant', content: aiRes.text, at: new Date().toISOString() });
      session.updatedAt = new Date().toISOString();
      this.writeStore(data);

      if (!hasConfiguredTitle) {
        await reply(
          `${aiRes.text}\n\n—\n🏷️ Em là Vince, tiện thể cho em hỏi em nên gọi mình là gì để xưng hô cho chuẩn ạ?`,
          [
            [
              { text: '👑 Boss', callback_data: 'ag:set_title:Boss' },
              { text: '💼 Sếp', callback_data: 'ag:set_title:Sếp' },
              { text: '🤝 Anh', callback_data: 'ag:set_title:Anh' },
            ],
            [{ text: '✏️ Tự nhập cách gọi khác', callback_data: 'ag:set_title_custom' }],
          ]
        );
      } else {
        await reply(aiRes.text);
      }
      return true;
    }

    return false;
  }
}

export const globalAntigravityBot = new AntigravityBotEngine();
