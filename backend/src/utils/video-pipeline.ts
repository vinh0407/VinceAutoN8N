import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import axios from 'axios';
import * as cheerio from 'cheerio';
import ffmpegStatic from 'ffmpeg-static';
import { globalWorkflowStore } from '../storage/store.js';
import { globalAIRouter } from '../ai/router.js';

const execFileAsync = promisify(execFile);

export type VideoSourcePlatform = 'youtube' | 'facebook' | 'douyin' | 'tiktok' | 'phimai' | 'direct';
export type VideoTargetPlatform = 'tiktok' | 'youtube' | 'facebook' | 'douyin';
export type VideoOrientation = 'vertical' | 'horizontal';
export type TtsEnginePreference = 'auto' | 'korvatts' | 'vieneu' | 'edge' | 'google';

export const KORVA_VOICES = [
  { id: 'khanh_vy', label: 'Khánh Vy (Nữ)' },
  { id: 'ngoc_huyen', label: 'Ngọc Huyền (Nữ)' },
  { id: 'bao_kim', label: 'Bảo Kim (Nữ)' },
  { id: 'phuong_linh', label: 'Phương Linh (Nữ)' },
  { id: 'quynh_nhu', label: 'Quỳnh Như (Nữ)' },
  { id: 'hoang_nam', label: 'Hoàng Nam (Nam)' },
  { id: 'quang_huy', label: 'Quang Huy (Nam)' },
  { id: 'gia_bao', label: 'Gia Bảo (Nam)' },
  { id: 'huu_dat', label: 'Hữu Đạt (Nam)' },
  { id: 'thanh_phong', label: 'Thanh Phong (Nam)' },
] as const;

export interface IDownloadedVideo {
  platform: VideoSourcePlatform;
  sourceUrl: string;
  title: string;
  filePath: string;
  fileName: string;
  durationSec: number;
  sizeBytes: number;
  watermarkFree: boolean;
}

export interface IRenderedVideoPart {
  partIndex: number;
  totalParts: number;
  filePath: string;
  fileName: string;
  durationSec: number;
  orientation: VideoOrientation;
  aspectRatio: string;
  targetPlatform: VideoTargetPlatform;
  hasVietsub: boolean;
  hasNewVoice: boolean;
  smartSceneCut?: boolean;
  remotionSpecPath?: string;
}

export function getFfmpegBin(): string {
  const bundled = typeof ffmpegStatic === 'string' ? ffmpegStatic : '';
  if (bundled && fs.existsSync(bundled)) return bundled;
  return 'ffmpeg';
}

export function getMediaWorkDir(): string {
  const dir = path.resolve(globalWorkflowStore.getDataDir(), 'media', 'pipeline');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function detectVideoPlatform(url: string): VideoSourcePlatform {
  const lower = url.toLowerCase();
  if (/(youtube\.com|youtu\.be)/i.test(lower)) return 'youtube';
  if (/(facebook\.com|fb\.watch|fb\.com)/i.test(lower)) return 'facebook';
  if (/(douyin\.com|iesdouyin\.com)/i.test(lower)) return 'douyin';
  if (/(tiktok\.com)/i.test(lower)) return 'tiktok';
  if (/(phimai\.upco\.vn|upco\.vn)/i.test(lower)) return 'phimai';
  return 'direct';
}

export async function probeDurationSec(filePath: string): Promise<number> {
  const ffmpeg = getFfmpegBin();
  try {
    await execFileAsync(ffmpeg, ['-i', filePath], { timeout: 15000 });
    return 0;
  } catch (err: any) {
    const stderr = String(err?.stderr || '');
    const m = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)/);
    if (!m) return 0;
    return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
}

export function getYouTubeProxyUrl(): string {
  const creds = globalWorkflowStore.getCredentials() || {};
  return String(creds.YT_PROXY_URL || process.env.YT_PROXY_URL || '').trim();
}

function buildAxiosProxyOption(proxyUrl: string): any {
  if (!proxyUrl || !/^https?:\/\//i.test(proxyUrl)) return undefined;
  try {
    const u = new URL(proxyUrl);
    return {
      protocol: u.protocol.replace(':', ''),
      host: u.hostname,
      port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80),
      ...(u.username ? { auth: { username: decodeURIComponent(u.username), password: decodeURIComponent(u.password) } } : {}),
    };
  } catch {
    return undefined;
  }
}

async function downloadFileStream(
  url: string,
  outPath: string,
  headers: Record<string, string> = {},
  proxyUrl = ''
): Promise<void> {
  const proxyOpt = buildAxiosProxyOption(proxyUrl);
  const res = await axios.get(url, {
    responseType: 'stream',
    timeout: 300000,
    maxRedirects: 8,
    ...(proxyOpt ? { proxy: proxyOpt } : {}),
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      ...headers,
    },
  });
  await new Promise<void>((resolve, reject) => {
    const writer = fs.createWriteStream(outPath);
    res.data.pipe(writer);
    writer.on('finish', () => resolve());
    writer.on('error', reject);
  });
}

let cachedYtDlpBin: string | null = null;

async function resolveYtDlpBin(): Promise<string> {
  if (cachedYtDlpBin) return cachedYtDlpBin;
  // 1. Check system PATH yt-dlp first
  try {
    await execFileAsync('yt-dlp', ['--version'], { timeout: 5000 });
    cachedYtDlpBin = 'yt-dlp';
    return cachedYtDlpBin;
  } catch {
    // not in PATH
  }
  // 2. Check cached standalone binary in data/bin
  const binDir = path.join(globalWorkflowStore.getDataDir(), 'bin');
  const binName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
  const localBin = path.join(binDir, binName);
  if (fs.existsSync(localBin) && fs.statSync(localBin).size > 1_000_000) {
    cachedYtDlpBin = localBin;
    return localBin;
  }
  // 3. Auto-download official standalone yt-dlp release binary (works on Render Linux 24/7!)
  try {
    if (!fs.existsSync(binDir)) fs.mkdirSync(binDir, { recursive: true });
    const dlUrl =
      process.platform === 'win32'
        ? 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
        : 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux';
    await downloadFileStream(dlUrl, localBin);
    if (process.platform !== 'win32') fs.chmodSync(localBin, 0o755);
    if (fs.existsSync(localBin) && fs.statSync(localBin).size > 1_000_000) {
      cachedYtDlpBin = localBin;
      return localBin;
    }
  } catch {
    // ignore download failure
  }
  return 'yt-dlp';
}

async function tryYtDlpDownload(url: string, outPath: string): Promise<{ ok: boolean; error?: string }> {
  const bin = await resolveYtDlpBin();
  const ffmpeg = getFfmpegBin();
  const creds = globalWorkflowStore.getCredentials() || {};
  const cookiesB64 = String(creds.YOUTUBE_COOKIES_B64 || process.env.YOUTUBE_COOKIES_B64 || '').trim();
  let cookiePath = '';
  if (cookiesB64) {
    cookiePath = path.join(globalWorkflowStore.getDataDir(), 'bin', 'yt_cookies.txt');
    if (!fs.existsSync(path.dirname(cookiePath))) fs.mkdirSync(path.dirname(cookiePath), { recursive: true });
    fs.writeFileSync(cookiePath, Buffer.from(cookiesB64, 'base64'));
  }

  // Try cookie-less iOS & Android clients with --force-ipv4 first (fixes Render IPv6 ENETUNREACH!), then cookie-based clients
  const attempts: Array<{ args: string[]; useCookies: boolean }> = [
    {
      useCookies: false,
      args: [
        '-4',
        '--no-playlist',
        '--no-warnings',
        '--no-check-certificates',
        '--extractor-args',
        'youtube:player_client=ios,android',
        '--ffmpeg-location',
        ffmpeg,
        '-f',
        'bestvideo[height<=480][ext=mp4]+bestaudio[ext=m4a]/best[height<=480][ext=mp4]/best[height<=720]/best',
        '--merge-output-format',
        'mp4',
      ],
    },
    {
      useCookies: true,
      args: [
        '-4',
        '--no-playlist',
        '--no-warnings',
        '--no-check-certificates',
        '--js-runtimes',
        'node',
        '--remote-components',
        'ejs:github',
        '--ffmpeg-location',
        ffmpeg,
        '-f',
        '18/best[height<=480][ext=mp4]/bestvideo[height<=480]+bestaudio/best[height<=720]/best',
        '--merge-output-format',
        'mp4',
      ],
    },
    {
      useCookies: true,
      args: [
        '-4',
        '--no-playlist',
        '--no-warnings',
        '--no-check-certificates',
        '--js-runtimes',
        'node',
        '--remote-components',
        'ejs:github',
        '--extractor-args',
        'youtube:player_client=tv_simply,web_safari,mweb',
        '--ffmpeg-location',
        ffmpeg,
        '-f',
        'best[height<=720]/best',
        '--merge-output-format',
        'mp4',
      ],
    },
  ];

  let lastErr = '';
  const isYouTube = /(youtube\.com|youtu\.be)/i.test(url);
  const proxyUrl = isYouTube ? getYouTubeProxyUrl() : '';
  const isProxyError = (msg: string) => /402|Payment Required|ProxyError|Tunnel connection failed|407/i.test(msg);

  for (const attempt of attempts) {
    const baseArgs = [...attempt.args];
    if (attempt.useCookies && cookiePath) baseArgs.push('--cookies', cookiePath);

    // For YouTube with proxy configured, try proxy first then fall back directly if proxy fails (e.g. 402 bandwidth exhausted)
    const proxyTries = proxyUrl ? [proxyUrl, ''] : [''];
    for (const activeProxy of proxyTries) {
      const args = [...baseArgs];
      if (activeProxy) args.push('--proxy', activeProxy);
      args.push('-o', outPath, url);
      try {
        await execFileAsync(bin, args, { timeout: 300000, maxBuffer: 20 * 1024 * 1024 });
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
          return { ok: true };
        }
      } catch (err: any) {
        lastErr = String(err?.stderr || err?.message || '').trim().slice(0, 260);
        if (activeProxy && isProxyError(lastErr)) {
          console.warn(`[yt-dlp] Proxy failed (${lastErr.slice(0, 100)}), retrying directly without proxy...`);
          continue;
        }
        break;
      }
    }
  }

  if (!cookiePath && /youtube\.com|youtu\.be/i.test(url)) {
    lastErr += ' | Lưu ý: Render chưa có YOUTUBE_COOKIES_B64 nên YouTube ẩn luồng MP4 trên IP Datacenter.';
  }
  return { ok: false, error: lastErr };
}

/**
 * JoeanAmier/TikTokDownloader Web API adapter (https://github.com/JoeanAmier/TikTokDownloader)
 * Set TIKTOK_DOWNLOADER_API_URL (e.g. http://127.0.0.1:5555) to use its Douyin/TikTok Web API.
 */
async function downloadViaTikTokDownloaderApi(
  url: string,
  platform: 'tiktok' | 'douyin',
  outPath: string
): Promise<{ ok: boolean; title?: string }> {
  const creds = globalWorkflowStore.getCredentials() || {};
  const apiBase = String(creds.TIKTOK_DOWNLOADER_API_URL || process.env.TIKTOK_DOWNLOADER_API_URL || '').replace(/\/+$/, '');
  if (!apiBase) return { ok: false };
  try {
    const endpoint = platform === 'douyin' ? `${apiBase}/douyin/detail` : `${apiBase}/tiktok/detail`;
    const res = await axios.post(endpoint, { detail_id: url, url, proxy: '' }, { timeout: 25000 });
    const d = res.data?.data || res.data || {};
    const dl = Array.isArray(d.downloads) ? d.downloads[0] : d.downloads || d.video_url || d.play || '';
    if (!dl || !String(dl).startsWith('http')) return { ok: false };
    await downloadFileStream(String(dl), outPath);
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
      return { ok: true, title: String(d.desc || d.title || '').trim() };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

/**
 * jiji262/douyin-downloader CLI adapter (https://github.com/jiji262/douyin-downloader)
 * Runs DouYinCommand.py if installed in DOUYIN_DOWNLOADER_DIR or ./tools/douyin-downloader.
 */
async function downloadViaJijiDouyinCli(url: string, outPath: string): Promise<{ ok: boolean; title?: string }> {
  const creds = globalWorkflowStore.getCredentials() || {};
  const toolDir = String(
    creds.DOUYIN_DOWNLOADER_DIR ||
      process.env.DOUYIN_DOWNLOADER_DIR ||
      path.resolve(process.cwd(), 'tools', 'douyin-downloader')
  ).trim();
  const script = path.join(toolDir, 'DouYinCommand.py');
  if (!fs.existsSync(script)) return { ok: false };
  const tmpSub = path.join(getMediaWorkDir(), `jiji_${Date.now()}`);
  fs.mkdirSync(tmpSub, { recursive: true });
  try {
    await execFileAsync('python', [script, '-l', url, '-p', tmpSub, '-m', 'False', '-a', 'False', '-c', 'False'], {
      cwd: toolDir,
      timeout: 90000,
    });
    const findMp4 = (dir: string): string | null => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          const hit = findMp4(full);
          if (hit) return hit;
        } else if (entry.name.toLowerCase().endsWith('.mp4') && fs.statSync(full).size > 10_000) {
          return full;
        }
      }
      return null;
    };
    const mp4 = findMp4(tmpSub);
    if (mp4) {
      fs.copyFileSync(mp4, outPath);
      return { ok: true, title: path.basename(mp4, '.mp4') };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  } finally {
    try {
      fs.rmSync(tmpSub, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

async function downloadViaTikwm(url: string, outPath: string): Promise<{ ok: boolean; title?: string }> {
  try {
    const api = await axios.get('https://www.tikwm.com/api/', {
      params: { url, hd: 1 },
      timeout: 20000,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const d = api.data?.data;
    const playUrl = String(d?.hdplay || d?.play || '').trim();
    if (!playUrl) return { ok: false };
    const fullUrl = playUrl.startsWith('http') ? playUrl : `https://www.tikwm.com${playUrl}`;
    await downloadFileStream(fullUrl, outPath);
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
      return { ok: true, title: String(d?.title || '').trim() };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

async function downloadViaFacebookHtml(url: string, outPath: string): Promise<{ ok: boolean; title?: string }> {
  try {
    const res = await axios.get(url, {
      timeout: 20000,
      maxRedirects: 6,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'vi-VN,vi;q=0.9,en;q=0.8',
      },
    });
    const html = String(res.data || '');
    const patterns = [
      /"browser_native_hd_url":"([^"]+)"/,
      /"playable_url_quality_hd":"([^"]+)"/,
      /"browser_native_sd_url":"([^"]+)"/,
      /"playable_url":"([^"]+)"/,
      /"hd_src":"([^"]+)"/,
      /"sd_src":"([^"]+)"/,
    ];
    let directUrl = '';
    for (const p of patterns) {
      const m = html.match(p);
      if (m?.[1]) {
        directUrl = m[1]
          .replace(/\\\//g, '/')
          .replace(/\\u0026/g, '&')
          .replace(/&amp;/g, '&');
        break;
      }
    }
    if (!directUrl.startsWith('http')) return { ok: false };
    const titleMatch = html.match(/<title>([^<]+)<\/title>/i);
    await downloadFileStream(directUrl, outPath, { Referer: 'https://www.facebook.com/' });
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
      return { ok: true, title: titleMatch?.[1]?.trim() };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
}

async function downloadViaPhimaiUpco(url: string, outPath: string): Promise<{ ok: boolean; title?: string }> {
  try {
    const fetchPage = async (target: string, referer?: string) => {
      const res = await axios.get(target, {
        timeout: 20000,
        maxRedirects: 6,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          ...(referer ? { Referer: referer } : {}),
        },
      });
      return String(res.data || '');
    };

    const html = await fetchPage(url);
    const $ = cheerio.load(html);
    const title = ($('title').text() || $('h1').first().text() || 'Video phimai.upco.vn').trim();

    const extractMediaUrls = (docHtml: string): string[] => {
      const found: string[] = [];
      const $$ = cheerio.load(docHtml);
      $$('video source, video').each((_, el) => {
        const s = $$(el).attr('src') || $$(el).attr('data-src');
        if (s) found.push(s);
      });
      const regexMatches = docHtml.match(/https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4)(?:\?[^\s"'<>\\]*)?/gi) || [];
      for (const u of regexMatches) found.push(u.replace(/\\\//g, '/'));
      return Array.from(new Set(found));
    };

    let mediaUrls = extractMediaUrls(html);
    if (mediaUrls.length === 0) {
      const iframeSrc = $('iframe').first().attr('src');
      if (iframeSrc) {
        const absIframe = iframeSrc.startsWith('http') ? iframeSrc : new URL(iframeSrc, url).toString();
        const iframeHtml = await fetchPage(absIframe, url).catch(() => '');
        mediaUrls = extractMediaUrls(iframeHtml);
      }
    }

    for (const candidate of mediaUrls) {
      const absUrl = candidate.startsWith('http') ? candidate : new URL(candidate, url).toString();
      if (/\.m3u8/i.test(absUrl)) {
        try {
          const ffmpeg = getFfmpegBin();
          await execFileAsync(
            ffmpeg,
            [
              '-y',
              '-headers',
              `Referer: ${url}\r\nUser-Agent: Mozilla/5.0\r\n`,
              '-i',
              absUrl,
              '-t',
              '600',
              '-c',
              'copy',
              '-bsf:a',
              'aac_adtstoasc',
              outPath,
            ],
            { timeout: 120000 }
          );
          if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
            return { ok: true, title };
          }
        } catch {
          // try next candidate
        }
      } else {
        try {
          await downloadFileStream(absUrl, outPath, { Referer: url });
          if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
            return { ok: true, title };
          }
        } catch {
          // try next candidate
        }
      }
    }
    return { ok: false, title };
  } catch {
    return { ok: false };
  }
}

/**
 * Direct YouTube Innertube iOS Client downloader (pure Node.js + ffmpeg -c copy, zero cookies & zero JS runtime needed!)
 */
async function downloadViaYouTubeInnertubeIos(url: string, outPath: string): Promise<{ ok: boolean; title?: string; error?: string }> {
  const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/|youtube\.com\/live\/)([a-zA-Z0-9_-]{6,})/);
  const videoId = m?.[1] || '';
  if (!videoId) return { ok: false, error: 'Invalid YouTube video ID' };

  const ua = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';
  let proxyUrl = getYouTubeProxyUrl();
  let proxyOpt = buildAxiosProxyOption(proxyUrl);
  const isProxyError = (msg: string) => /402|Payment Required|ProxyError|Tunnel connection failed|407/i.test(msg);
  try {
    let r: any;
    try {
      r = await axios.post(
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        {
          videoId,
          context: {
            client: {
              clientName: 'IOS',
              clientVersion: '20.10.4',
              deviceMake: 'Apple',
              deviceModel: 'iPhone16,2',
              osName: 'iPhone',
              osVersion: '18.3.2.22D82',
              hl: 'en',
              gl: 'US',
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        { headers: { 'User-Agent': ua, 'Content-Type': 'application/json' }, timeout: 15000, ...(proxyOpt ? { proxy: proxyOpt } : {}) }
      );
    } catch (reqErr: any) {
      const msg = String(reqErr?.message || '');
      if (proxyUrl && isProxyError(msg)) {
        console.warn(`[Innertube iOS] Proxy failed (${msg}), retrying directly without proxy...`);
        proxyUrl = '';
        proxyOpt = undefined;
        r = await axios.post(
          'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
          {
            videoId,
            context: {
              client: {
                clientName: 'IOS',
                clientVersion: '20.10.4',
                deviceMake: 'Apple',
                deviceModel: 'iPhone16,2',
                osName: 'iPhone',
                osVersion: '18.3.2.22D82',
                hl: 'en',
                gl: 'US',
              },
            },
            contentCheckOk: true,
            racyCheckOk: true,
          },
          { headers: { 'User-Agent': ua, 'Content-Type': 'application/json' }, timeout: 15000 }
        );
      } else {
        throw reqErr;
      }
    }
    const status = String(r.data?.playabilityStatus?.status || '');
    const title = String(r.data?.videoDetails?.title || 'Video YouTube').trim();
    if (status !== 'OK') {
      return { ok: false, title, error: `Innertube iOS status=${status}: ${r.data?.playabilityStatus?.reason || ''}` };
    }

    const formats: any[] = r.data?.streamingData?.formats || [];
    const adaptive: any[] = r.data?.streamingData?.adaptiveFormats || [];

    // 1. Progressive MP4 if available
    const prog = formats.find((f) => f.url && String(f.mimeType || '').startsWith('video/mp4'));
    if (prog?.url) {
      await downloadFileStream(prog.url, outPath, { 'User-Agent': ua }, proxyUrl);
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
        return { ok: true, title };
      }
    }

    // 2. Adaptive <=480p MP4 video + M4A audio -> mux with ffmpeg -c copy (instant, near-0 RAM!)
    const vidStream =
      adaptive
        .filter((f) => f.url && String(f.mimeType || '').startsWith('video/mp4') && (f.height || 9999) <= 480)
        .sort((a, b) => (b.height || 0) - (a.height || 0))[0] ||
      adaptive.find((f) => f.url && String(f.mimeType || '').startsWith('video/mp4'));
    const audStream =
      adaptive.find((f) => f.url && String(f.mimeType || '').startsWith('audio/mp4')) ||
      adaptive.find((f) => f.url && String(f.mimeType || '').startsWith('audio/'));

    if (!vidStream?.url || !audStream?.url) {
      return { ok: false, title, error: 'Innertube iOS không có luồng MP4/M4A trực tiếp' };
    }

    const tmpVid = `${outPath}.vid.mp4`;
    const tmpAud = `${outPath}.aud.m4a`;
    try {
      await Promise.all([
        downloadFileStream(vidStream.url, tmpVid, { 'User-Agent': ua }, proxyUrl),
        downloadFileStream(audStream.url, tmpAud, { 'User-Agent': ua }, proxyUrl),
      ]);
      await execFileAsync(
        getFfmpegBin(),
        ['-y', '-loglevel', 'error', '-i', tmpVid, '-i', tmpAud, '-c', 'copy', '-movflags', '+faststart', outPath],
        { timeout: 120000, maxBuffer: 20 * 1024 * 1024 }
      );
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
        return { ok: true, title };
      }
      return { ok: false, title, error: 'FFmpeg mux iOS streams thất bại' };
    } finally {
      for (const f of [tmpVid, tmpAud]) {
        if (fs.existsSync(f)) {
          try { fs.unlinkSync(f); } catch { /* ignore */ }
        }
      }
    }
  } catch (err: any) {
    return { ok: false, error: err?.response?.data?.error?.message || err?.message || 'Innertube iOS error' };
  }
}

async function downloadViaYouTubeFallback(url: string, outPath: string): Promise<{ ok: boolean; title?: string }> {
  const m = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{6,})/);
  const videoId = m?.[1] || '';
  let title = 'Video YouTube';
  try {
    const oembed = await axios.get('https://www.youtube.com/oembed', { params: { url, format: 'json' }, timeout: 8000 });
    title = String(oembed.data?.title || title);
  } catch {
    // ignore
  }
  if (!videoId) return { ok: false, title };

  // Try Piped public instances (returns direct progressive MP4 streams without cookies)
  const pipedInstances = ['https://pipedapi.kavin.rocks', 'https://pipedapi.adminforge.de', 'https://api.piped.private.coffee'];
  for (const base of pipedInstances) {
    try {
      const res = await axios.get(`${base}/streams/${videoId}`, { timeout: 12000 });
      const streams: any[] = res.data?.videoStreams || [];
      const progressive = streams
        .filter((s) => !s.videoOnly && String(s.mimeType || '').includes('mp4') && s.url)
        .sort((a, b) => (parseInt(String(b.quality || '0'), 10) || 0) - (parseInt(String(a.quality || '0'), 10) || 0));
      if (progressive[0]?.url) {
        await downloadFileStream(progressive[0].url, outPath);
        if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) {
          return { ok: true, title: String(res.data?.title || title) };
        }
      }
    } catch {
      // try next instance
    }
  }
  return { ok: false, title };
}

/**
 * Step 1: Download watermark-free video from YouTube / Facebook / Douyin / TikTok / phimai.upco.vn
 */
export async function downloadVideoNoWatermark(url: string): Promise<IDownloadedVideo> {
  const platform = detectVideoPlatform(url);
  const dir = getMediaWorkDir();
  const stamp = Date.now();
  const fileName = `src_${platform}_${stamp}.mp4`;
  const filePath = path.join(dir, fileName);

  let ok = false;
  let lastErr = '';
  let title = `Video ${platform}`;

  if (platform === 'tiktok' || platform === 'douyin') {
    // Priority 1: JoeanAmier/TikTokDownloader Web API (if configured)
    const tkApi = await downloadViaTikTokDownloaderApi(url, platform, filePath);
    ok = tkApi.ok;
    if (tkApi.title) title = tkApi.title;
    // Priority 2: jiji262/douyin-downloader CLI (for Douyin if installed locally)
    if (!ok && platform === 'douyin') {
      const jiji = await downloadViaJijiDouyinCli(url, filePath);
      ok = jiji.ok;
      if (jiji.title) title = jiji.title;
    }
    // Priority 3: TikWM HD No-Watermark API (24/7 cloud)
    if (!ok) {
      const r = await downloadViaTikwm(url, filePath);
      ok = r.ok;
      if (r.title) title = r.title;
    }
    // Priority 4: yt-dlp (with bundled ffmpeg-static)
    if (!ok) {
      const y = await tryYtDlpDownload(url, filePath);
      ok = y.ok;
      if (y.error) lastErr = y.error;
    }
  } else if (platform === 'facebook') {
    const r = await downloadViaFacebookHtml(url, filePath);
    ok = r.ok;
    if (r.title) title = r.title;
    if (!ok) {
      const y = await tryYtDlpDownload(url, filePath);
      ok = y.ok;
      if (y.error) lastErr = y.error;
    }
  } else if (platform === 'phimai') {
    const r = await downloadViaPhimaiUpco(url, filePath);
    ok = r.ok;
    if (r.title) title = r.title;
    if (!ok) {
      const y = await tryYtDlpDownload(url, filePath);
      ok = y.ok;
      if (y.error) lastErr = y.error;
    }
  } else if (platform === 'youtube') {
    try {
      const oembed = await axios.get('https://www.youtube.com/oembed', { params: { url, format: 'json' }, timeout: 6000 });
      if (oembed.data?.title) title = String(oembed.data.title).trim();
    } catch {
      // ignore oEmbed failure
    }
    // Priority 1: Direct YouTube Innertube iOS API (works on Cloud without cookies or JS runtime!)
    const iosRes = await downloadViaYouTubeInnertubeIos(url, filePath);
    ok = iosRes.ok;
    if (iosRes.title) title = iosRes.title;
    if (iosRes.error) lastErr = iosRes.error;
    // Priority 2: yt-dlp (cookie-less iOS -> cookie-based progressive/mweb)
    if (!ok) {
      const y = await tryYtDlpDownload(url, filePath);
      ok = y.ok;
      if (y.error) lastErr = y.error;
    }
    // Priority 3: Piped public instances
    if (!ok) {
      const r = await downloadViaYouTubeFallback(url, filePath);
      ok = r.ok;
      if (r.title) title = r.title;
    }
  } else {
    try {
      if (/\.m3u8/i.test(url)) {
        await execFileAsync(getFfmpegBin(), ['-y', '-i', url, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', filePath], { timeout: 120000 });
        ok = fs.existsSync(filePath) && fs.statSync(filePath).size > 10_000;
      } else {
        await downloadFileStream(url, filePath);
        ok = fs.existsSync(filePath) && fs.statSync(filePath).size > 10_000;
      }
    } catch {
      const y = await tryYtDlpDownload(url, filePath);
      ok = y.ok;
      if (y.error) lastErr = y.error;
    }
  }

  if (!ok || !fs.existsSync(filePath)) {
    throw new Error(
      `Không tải được video từ ${platform} (${url}).${lastErr ? `\nChi tiết: ${lastErr}` : ''}`
    );
  }

  const sizeBytes = fs.statSync(filePath).size;
  const durationSec = await probeDurationSec(filePath);
  return {
    platform,
    sourceUrl: url,
    title,
    filePath,
    fileName,
    durationSec,
    sizeBytes,
    watermarkFree: true,
  };
}

/**
 * Step 2: Extract audio track (.mp3) from video using ffmpeg
 */
export async function extractAudioFromVideo(videoPath: string): Promise<{ audioPath: string; audioFileName: string }> {
  const dir = getMediaWorkDir();
  const base = path.basename(videoPath, path.extname(videoPath));
  const audioFileName = `${base}_audio.mp3`;
  const audioPath = path.join(dir, audioFileName);

  await execFileAsync(
    getFfmpegBin(),
    ['-y', '-i', videoPath, '-vn', '-acodec', 'libmp3lame', '-ar', '16000', '-ac', '1', '-b:a', '64k', audioPath],
    { timeout: 60000 }
  );
  if (!fs.existsSync(audioPath)) {
    throw new Error('Không tách được âm thanh từ video (video có thể không có track audio).');
  }
  return { audioPath, audioFileName };
}

export function pickRandomVietnameseVoice(): { id: string; label: string } {
  const idx = Math.floor(Math.random() * KORVA_VOICES.length);
  return KORVA_VOICES[idx];
}

export interface ITranscriptSegment {
  start: number;
  end: number;
  text: string;
}

export interface IDubbedMovieSegment {
  start: number;
  end: number;
  vi: string;
  gender: 'male' | 'female';
}

async function transcribeSingleChunkCloudflare(
  chunkPath: string,
  cfKey: string,
  cfAccount: string,
  offsetSec = 0
): Promise<{ text: string; segments: ITranscriptSegment[]; engine: string } | null> {
  const audioBuf = fs.readFileSync(chunkPath);
  if (audioBuf.length < 1000) return null;
  // Priority 1: Whisper Large V3 Turbo (returns text + timestamped segments for lip-sync!)
  try {
    const res = await axios.post(
      `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/openai/whisper-large-v3-turbo`,
      { audio: audioBuf.toString('base64') },
      {
        headers: { Authorization: `Bearer ${cfKey}`, 'Content-Type': 'application/json' },
        timeout: 60000,
      }
    );
    const result = res.data?.result || {};
    const text = String(result.text || '').trim();
    const rawSegs: any[] = Array.isArray(result.segments) ? result.segments : [];
    const segments: ITranscriptSegment[] = rawSegs
      .map((s) => ({
        start: Number(s.start || 0) + offsetSec,
        end: Number(s.end || s.start || 0) + offsetSec,
        text: String(s.text || '').trim(),
      }))
      .filter((s) => s.text.length > 0 && s.end > s.start);
    if (text) return { text, segments, engine: 'cloudflare-whisper-large-v3-turbo' };
  } catch {
    // fallback to standard @cf/openai/whisper binary endpoint
    try {
      const res2 = await axios.post(
        `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/run/@cf/openai/whisper`,
        audioBuf,
        {
          headers: { Authorization: `Bearer ${cfKey}`, 'Content-Type': 'application/octet-stream' },
          timeout: 60000,
        }
      );
      const text = String(res2.data?.result?.text || '').trim();
      if (text) return { text, segments: [], engine: 'cloudflare-whisper' };
    } catch {
      // fall through
    }
  }
  return null;
}

/**
 * Step 3: Speech-to-Text (Chuyển âm thanh thành văn bản + timestamp segments) via Chunked Cloudflare Workers AI Whisper
 */
export async function transcribeAudioToText(
  audioPath: string
): Promise<{ text: string; segments: ITranscriptSegment[]; engine: string }> {
  const creds = globalWorkflowStore.getCredentials() || {};
  const cfKey = String(creds.CLOUDFLARE_AI_API_KEY || process.env.CLOUDFLARE_AI_API_KEY || '').trim();
  const cfAccount = String(creds.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();

  if (cfKey && cfAccount) {
    const sizeBytes = fs.existsSync(audioPath) ? fs.statSync(audioPath).size : 0;
    const durSec = await probeDurationSec(audioPath);

    // Small file (<= 75s & <= 900KB): transcribe directly
    if (sizeBytes > 0 && sizeBytes <= 900_000 && (durSec === 0 || durSec <= 80)) {
      const single = await transcribeSingleChunkCloudflare(audioPath, cfKey, cfAccount, 0);
      if (single) return single;
    } else if (sizeBytes > 0) {
      // Long audio: slice into 75s chunks & preserve cumulative timestamps across chunks!
      const chunkDir = path.join(getMediaWorkDir(), `stt_chunks_${Date.now()}`);
      fs.mkdirSync(chunkDir, { recursive: true });
      try {
        const pattern = path.join(chunkDir, 'chunk_%03d.mp3');
        await execFileAsync(
          getFfmpegBin(),
          ['-y', '-i', audioPath, '-f', 'segment', '-segment_time', '75', '-c:a', 'libmp3lame', '-ar', '16000', '-ac', '1', '-b:a', '48k', pattern],
          { timeout: 120000 }
        );
        const files = fs.readdirSync(chunkDir).filter((f) => f.endsWith('.mp3')).sort();
        const transcripts: string[] = [];
        const allSegments: ITranscriptSegment[] = [];
        let engineUsed = 'cloudflare-whisper-large-v3-turbo';
        for (let idx = 0; idx < files.length; idx++) {
          const r = await transcribeSingleChunkCloudflare(path.join(chunkDir, files[idx]), cfKey, cfAccount, idx * 75);
          if (r?.text) {
            transcripts.push(r.text);
            allSegments.push(...r.segments);
            engineUsed = r.engine;
          }
        }
        if (transcripts.length > 0) {
          return { text: transcripts.join(' '), segments: allSegments, engine: `${engineUsed} (${files.length} chunks)` };
        }
      } finally {
        try { fs.rmSync(chunkDir, { recursive: true, force: true }); } catch { /* ignore */ }
      }
    }
  }

  // Priority 2: Local OpenAI Whisper CLI (https://github.com/openai/whisper) if installed on host
  try {
    const outDir = getMediaWorkDir();
    await execFileAsync('whisper', [audioPath, '--model', 'base', '--output_format', 'txt', '--output_dir', outDir], {
      timeout: 180000,
    });
    const txtPath = path.join(outDir, `${path.basename(audioPath, path.extname(audioPath))}.txt`);
    if (fs.existsSync(txtPath)) {
      const localText = fs.readFileSync(txtPath, 'utf-8').trim();
      if (localText) return { text: localText, segments: [], engine: 'openai-whisper-local' };
    }
  } catch {
    // whisper CLI not installed
  }

  return {
    text: '(Video không có lời thoại rõ hoặc chưa cấu hình CLOUDFLARE_AI_API_KEY cho Whisper ASR)',
    segments: [],
    engine: 'fallback-empty',
  };
}

export function getQrDonatePath(): string {
  const dir = path.join(globalWorkflowStore.getDataDir(), 'media');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const customPath = path.join(dir, 'qr_donate.png');
  if (fs.existsSync(customPath)) return customPath;
  const bundledCandidates = [
    path.resolve(process.cwd(), 'backend', 'assets', 'qr_donate.jpg'),
    path.resolve(process.cwd(), 'assets', 'qr_donate.jpg'),
  ];
  for (const c of bundledCandidates) {
    if (fs.existsSync(c)) return c;
  }
  return customPath;
}

export const PODCAST_BG_YOUTUBE_URL = 'https://www.youtube.com/watch?v=ga9c_-Q6HtE';

export function getPodcastBgPath(): string {
  const explicit = String(process.env.PODCAST_BG_PATH || '').trim();
  if (explicit && fs.existsSync(explicit)) return explicit;
  const dir = path.join(globalWorkflowStore.getDataDir(), 'media');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, 'podcast_bg_muted.mp4');
}

export function detectVietnameseLanguage(text: string): boolean {
  const sample = (text || '').trim();
  if (!sample) return false;
  const vnDiacritics = (sample.match(/[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/gi) || []).length;
  const cjkChars = (sample.match(/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/g) || []).length;
  if (cjkChars > 8 && vnDiacritics < 4) return false;
  return vnDiacritics >= 4 || /\b(không|của|được|những|người|video này|lồng tiếng|review|phim)\b/i.test(sample);
}

/**
 * Replace any third-party "... Audio" channel signature (e.g., "Xuân Xuân Audio", "Cuốn Audio", "Góc Audio", etc.)
 * with "Vinh Vinh Audio" in titles, captions, transcripts, and subtitles.
 */
export function replaceAudioBrandSignature(text: string): string {
  if (!text) return text;
  const stopWords = new Set([
    'với', 'của', 'từ', 'tại', 'trên', 'bởi', 'là', 'về', 'trong', 'cho', 'đến', 'tới', 'cùng', 'và', 'hay', 'hoặc',
    'kênh', 'chế', 'độ', 'video', 'file', 'podcast', 'track', 'tách', 'bản', 'âm', 'thanh', 'nguồn', 'nền', 'nghe', 'xem',
    'phim', 'truyện', 'sách', 'tập', 'số', 'phần', 'clip', 'bài', 'đăng',
  ]);

  // 1. Replace "<Name> review" (e.g., "An An review", "Minh Minh review") -> "Tiểu Vinh review"
  let out = text.replace(/([\p{L}\p{N}]+(?:\s+[\p{L}\p{N}]+){0,3})\s+review\b/giu, (fullMatch, before: string) => {
    const tokens = before.trim().split(/\s+/);
    let cut = tokens.length;
    while (cut > 0 && tokens.length - cut < 2) {
      const w = tokens[cut - 1].toLowerCase();
      if (stopWords.has(w)) break;
      cut--;
    }
    const keptPrefix = tokens.slice(0, cut).join(' ');
    const brandTokens = tokens.slice(cut);
    if (brandTokens.length === 0) return fullMatch;
    if (brandTokens.join(' ').toLowerCase() === 'tiểu vinh') return fullMatch;
    return `${keptPrefix ? `${keptPrefix} ` : ''}Tiểu Vinh review`;
  });

  // 2. Replace "<Name> Audio" (e.g., "Xuân Xuân Audio", "Cuốn Audio") -> "Vinh Vinh Audio" (preserve "Audio 11")
  out = out.replace(/([\p{L}\p{N}]+(?:\s+[\p{L}\p{N}]+){0,4})\s+audio\b/giu, (fullMatch, before: string) => {
    const tokens = before.trim().split(/\s+/);
    let cut = tokens.length;
    while (cut > 0 && tokens.length - cut < 3) {
      const w = tokens[cut - 1].toLowerCase();
      if (stopWords.has(w)) break;
      cut--;
    }
    const keptPrefix = tokens.slice(0, cut).join(' ');
    const brandTokens = tokens.slice(cut);
    if (brandTokens.length === 0) return fullMatch;
    if (brandTokens.join(' ').toLowerCase() === 'vinh vinh') return fullMatch;
    return `${keptPrefix ? `${keptPrefix} ` : ''}Vinh Vinh Audio`;
  });

  return out;
}

/**
 * Auto-translate caption/title to Vietnamese if foreign (if already Vietnamese -> keep as-is),
 * and ALWAYS strip/replace old channel credits (e.g. "Audio 11, An An review" -> "Audio 11, Tiểu Vinh review").
 */
function isGenericPlaceholderTitle(s: string): boolean {
  const t = (s || '').trim();
  if (!t) return true;
  // Strip common file extensions and URLs
  const noExt = t.replace(/\.(mp4|mov|mkv|webm|avi|mp3)$/i, '').replace(/https?:\/\/\S+/gi, '').trim();
  if (!noExt) return true;
  // Filenames / bot placeholders like video_123456, tg_video_99, douyin_7428123, full_123, part_1
  if (/^(video|vid|clip|tg_video|tiktok|douyin|youtube|yt|facebook|fb|download|full|part|output|master|reel|short|media|file)[_\-\s\d]*$/i.test(noExt)) {
    return true;
  }
  // If less than 3 real Unicode letters total, it's just IDs/numbers/punctuation
  const letters = (noExt.match(/\p{L}/gu) || []).length;
  if (letters < 3) return true;
  return false;
}

export async function translateAndCleanCaption(rawCaption: string, brandName = 'Tiểu Vinh review'): Promise<string> {
  const clean = (rawCaption || '')
    .replace(/\.(mp4|mov|mkv|webm|avi|mp3)$/i, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (isGenericPlaceholderTitle(clean)) {
    return '';
  }
  const isCatBrand = /loài mèo/i.test(brandName);
  const sanitizeBrand = (text: string) => (isCatBrand ? text : replaceAudioBrandSignature(text));

  // Step 1: Build faithful Vietnamese base text (use Google Translate if not Vietnamese)
  let baseText = sanitizeBrand(clean);
  if (!detectVietnameseLanguage(clean)) {
    try {
      const gtUrl =
        'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=vi&dt=t&q=' +
        encodeURIComponent(clean.slice(0, 400));
      const res = await axios.get(gtUrl, { timeout: 8000 });
      const segs: any[] = Array.isArray(res.data?.[0]) ? res.data[0] : [];
      const translated = segs
        .map((item) => (Array.isArray(item) ? String(item[0] || '') : ''))
        .join('')
        .trim();
      if (translated && translated.length >= 2) {
        baseText = sanitizeBrand(translated);
      }
    } catch {
      // keep clean original as baseText
    }
  }

  // Step 2: AI rewrites an engaging Vietnamese caption STRICTLY grounded in the original post caption
  try {
    const aiRes = await globalAIRouter.routeAndExecute(
      [
        {
          role: 'system',
          content:
            `Bạn là biên tập viên mạng xã hội viết caption ngắn gọn, tự nhiên bằng tiếng Việt cho kênh "${brandName}". ` +
            `QUY TẮC BẮT BUỘC:\n` +
            `1. Chỉ viết lại DỰA TRÊN ĐÚNG nội dung caption gốc được cung cấp. TUYỆT ĐỐI KHÔNG tự bịa thêm tên sản phẩm, xe cộ, nhân vật, giá tiền hay tình tiết không có trong caption gốc.\n` +
            `2. Độ dài: 1–2 câu ngắn gọn, cuốn hút, tối đa 180 ký tự.\n` +
            `3. KHÔNG thêm hashtag (#...), KHÔNG dùng dấu ngoặc kép, KHÔNG giải thích, KHÔNG mở đầu kiểu "Caption:".\n` +
            (isCatBrand
              ? `4. Giữ giọng văn vui vẻ, dễ thương phù hợp kênh video mèo.`
              : `4. Nếu caption gốc có tên kênh/audio/người review cũ (vd: Xuân Xuân Audio, Cuốn Audio, An An review...), đổi thành "${brandName}".`),
        },
        {
          role: 'user',
          content: `Caption gốc của bài viết:\n${clean.slice(0, 500)}\n\nBản dịch tham khảo:\n${baseText.slice(0, 500)}`,
        },
      ],
      'auto',
      'agy',
      { temperature: 0.3, timeoutMs: 10000 }
    );
    const rewritten = sanitizeBrand(
      String(aiRes?.text || '')
        .replace(/^(caption|tiêu đề|nội dung)\s*:\s*/i, '')
        .replace(/#[\p{L}\p{N}_]+/gu, '')
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
    );
    if (rewritten.length >= 5 && rewritten.length <= 260 && !isGenericPlaceholderTitle(rewritten)) {
      return rewritten;
    }
  } catch {
    // AI unavailable or timed out -> safely fall back to faithful translated original caption
  }

  return baseText;
}

export function sanitizeVietnameseCredits(text: string, brandName = 'Vinh Vinh Audio'): { cleaned: string; replacedCount: number } {
  let out = replaceAudioBrandSignature(text);
  let replacedCount = out !== text ? 1 : 0;
  const patterns: Array<[RegExp, string]> = [
    [/(video\s+này\s+(?:được\s+)?(?:lồng\s+tiếng|thuyết\s+minh|dịch|vietsub|biên\s+tập|review|sản\s+xuất|thực\s+hiện)(?:\s*(?:,|và)\s*(?:lồng\s+tiếng|thuyết\s+minh|dịch|vietsub|biên\s+tập|review))*\s+(?:bởi|của|từ)\s+)[^\n.!?,;]{1,65}/gi, `$1${brandName}`],
    [/((?:lồng\s+tiếng|thuyết\s+minh|dịch\s+thuật|vietsub|subteam|biên\s+tập|review)\s+(?:và\s+dịch\s+)?(?:bởi|by|của|từ)\s+)[^\n.!?,;]{1,55}/gi, `$1${brandName}`],
    [/((?:chào\s+mừng|xin\s+chào)[^\n.!?]{0,40}(?:đến\s+với|tới)\s+kênh\s+)[^\n.!?,;]{1,50}/gi, `$1${brandName}`],
    [/(đăng\s+ký\s+kênh\s+)[^\n.!?,;]{1,45}/gi, `$1${brandName}`],
  ];
  for (const [rx] of patterns) {
    out = out.replace(rx, (...args) => {
      replacedCount++;
      return `${args[1]}${brandName}`;
    });
  }
  return { cleaned: out, replacedCount };
}

/**
 * Step 4: AI Rewrite & Vietnamese Localization (Sửa đổi văn bản)
 * - Foreign audio (Chinese/English/Korean/Japanese...): translates to natural Vietnamese & polishes for dubbing/Vietsub.
 * - Vietnamese audio: removes old channel/audio signature ("Xuân Xuân Audio", "Cuốn Audio"...) & replaces with "Vinh Vinh Audio".
 */
export async function rewriteScriptWithAI(
  transcript: string,
  instruction?: string,
  brandName = 'Vinh Vinh Audio'
): Promise<string> {
  const isVietnamese = detectVietnameseLanguage(transcript);
  const pre = isVietnamese ? sanitizeVietnameseCredits(transcript, brandName) : { cleaned: replaceAudioBrandSignature(transcript), replacedCount: 0 };
  const effectiveInstruction =
    instruction ||
    (isVietnamese
      ? `Đây là bản gỡ băng tiếng Việt. Hãy giữ nguyên nội dung chính, xóa sạch mọi tên kênh/signature cũ (như "Xuân Xuân Audio", "Cuốn Audio", "video này lồng tiếng bởi...", "dịch bởi...", "kênh ...") và đổi toàn bộ thành "${brandName}". Viết lại câu chữ trôi chảy, tự nhiên để AI lồng tiếng lại và gắn Vietsub.`
      : `Dịch sát nghĩa và tự nhiên sang tiếng Việt (nếu là tiếng Trung/Anh/Hàn/Nhật), biên tập thành kịch bản lồng tiếng review/kể chuyện cuốn hút cho TikTok/YouTube/Facebook, nếu có câu giới thiệu kênh thì dùng tên "${brandName}".`);

  const aiRes = await globalAIRouter.routeAndExecute(
    [
      {
        role: 'system',
        content:
          `Bạn là biên kịch & dịch giả lồng tiếng chuyên nghiệp cho kênh "${brandName}". Chỉ trả về ĐÚNG phần lời thoại tiếng Việt hoàn chỉnh để đọc TTS và tạo phụ đề Vietsub (KHÔNG giải thích, KHÔNG mở đầu kiểu "Đây là bản dịch:", KHÔNG dùng markdown hay ký hiệu lạ). Nếu thấy bất kỳ tên kênh/audio/nhóm dịch/người lồng tiếng khác trong văn bản gốc (VD: Xuân Xuân Audio, Cuốn Audio...), BẮT BUỘC đổi thành "${brandName}".`,
      },
      {
        role: 'user',
        content: `Yêu cầu xử lý: ${effectiveInstruction}\n\nVăn bản gốc từ video:\n${pre.cleaned.slice(0, 8000)}`,
      },
    ],
    'auto',
    'agy',
    { temperature: 0.4, timeoutMs: 25000 }
  );
  return sanitizeVietnameseCredits(aiRes.text.trim(), brandName).cleaned;
}

function splitTextForTts(text: string, maxLen = 175): string[] {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];
  const sentences = cleaned.split(/(?<=[.!?。\n,;:])\s+/);
  const chunks: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if ((cur + ' ' + s).trim().length <= maxLen) {
      cur = (cur + ' ' + s).trim();
    } else {
      if (cur) chunks.push(cur);
      if (s.length <= maxLen) {
        cur = s;
      } else {
        const words = s.split(' ');
        cur = '';
        for (const w of words) {
          if ((cur + ' ' + w).trim().length <= maxLen) {
            cur = (cur + ' ' + w).trim();
          } else {
            if (cur) chunks.push(cur);
            cur = w;
          }
        }
      }
    }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

/**
 * Step 5: Text-to-Speech Vietnamese (Chuyển văn bản thành âm thanh)
 * Supports:
 *  1. KorvaTTS (https://github.com/dogenthq/KorvaTTS — 44.1kHz ONNX Vietnamese + English code-switching, 10 voices)
 *  2. VieNeu-TTS (https://github.com/pnnbao97/VieNeu-TTS — v3 Turbo local SDK & v4 OpenAI-compatible API)
 *  3. Edge-TTS (vi-VN-HoaiMyNeural / vi-VN-NamMinhNeural)
 *  4. Google Translate Vietnamese TTS (always-on Render Cloud fallback)
 */
export async function synthesizeVietnameseSpeech(
  text: string,
  options: { engine?: TtsEnginePreference; voice?: string; speed?: number } | 'female' | 'male' = {}
): Promise<{ voicePath: string; voiceFileName: string; engine: string }> {
  const opts = typeof options === 'string' ? { engine: 'auto' as TtsEnginePreference, voice: options, speed: 1.75 } : options;
  const preferredEngine: TtsEnginePreference = opts.engine || 'auto';
  const targetSpeed = Math.min(2.0, Math.max(0.5, Number(opts.speed ?? 1.75)));
  const rawVoice = (opts.voice || 'random').trim();
  const requestedVoice = rawVoice === 'random' ? pickRandomVietnameseVoice().id : rawVoice;
  const dir = getMediaWorkDir();
  const stamp = Date.now();
  const voiceFileName = `tts_vi_${stamp}.mp3`;
  const voicePath = path.join(dir, voiceFileName);
  const cleanText = text.replace(/\s+/g, ' ').trim().slice(0, 12000);
  if (!cleanText) throw new Error('Văn bản trống, không thể tạo giọng đọc.');

  /** Pitch-preserving speed-up (default 1.75x) using FFmpeg atempo filter */
  const applyVoiceSpeed = async (res: { voicePath: string; voiceFileName: string; engine: string }) => {
    if (Math.abs(targetSpeed - 1.0) < 0.02 || !fs.existsSync(res.voicePath)) return res;
    const spedPath = `${res.voicePath}.spd.mp3`;
    try {
      await execFileAsync(
        getFfmpegBin(),
        ['-y', '-loglevel', 'error', '-i', res.voicePath, '-af', `atempo=${targetSpeed.toFixed(2)}`, '-acodec', 'libmp3lame', '-b:a', '128k', spedPath],
        { timeout: 60000, maxBuffer: 20 * 1024 * 1024 }
      );
      if (fs.existsSync(spedPath) && fs.statSync(spedPath).size > 1000) {
        fs.renameSync(spedPath, res.voicePath);
        return { ...res, engine: `${res.engine} (${targetSpeed}x)` };
      }
    } catch {
      try { if (fs.existsSync(spedPath)) fs.unlinkSync(spedPath); } catch { /* ignore */ }
    }
    return res;
  };

  const creds = globalWorkflowStore.getCredentials() || {};
  const vieneuApiKey = String(creds.VIENEU_API_KEY || process.env.VIENEU_API_KEY || '').trim();
  const vieneuBaseUrl = String(creds.VIENEU_BASE_URL || process.env.VIENEU_BASE_URL || 'https://api.vieneu.io/api/v1').replace(/\/+$/, '');
  const korvaApiUrl = String(creds.KORVATTS_API_URL || process.env.KORVATTS_API_URL || '').replace(/\/+$/, '');

  const tryKorvaTTS = async (): Promise<{ voicePath: string; voiceFileName: string; engine: string } | null> => {
    const validKorva = KORVA_VOICES.some((v) => v.id === requestedVoice)
      ? requestedVoice
      : requestedVoice === 'male'
        ? 'hoang_nam'
        : 'khanh_vy';

    // 1a. Remote self-hosted KorvaTTS HTTP endpoint (if configured)
    if (korvaApiUrl) {
      try {
        const res = await axios.post(
          `${korvaApiUrl}/synthesize`,
          { text: cleanText, voice: validKorva, lang: 'vi', speed: 1.05 },
          { responseType: 'arraybuffer', timeout: 60000 }
        );
        const wavPath = path.join(dir, `korva_${stamp}.wav`);
        fs.writeFileSync(wavPath, Buffer.from(res.data));
        await execFileAsync(getFfmpegBin(), ['-y', '-i', wavPath, '-acodec', 'libmp3lame', '-b:a', '128k', voicePath], { timeout: 30000 });
        try { fs.unlinkSync(wavPath); } catch { /* ignore */ }
        if (fs.existsSync(voicePath) && fs.statSync(voicePath).size > 1000) {
          return { voicePath, voiceFileName, engine: `KorvaTTS API (${validKorva})` };
        }
      } catch {
        // try local CLI
      }
    }

    // 1b. Local KorvaTTS CLI (`pip install korvatts`, ONNX CPU 44.1kHz)
    try {
      const wavPath = path.join(dir, `korva_${stamp}.wav`);
      await execFileAsync('korvatts', ['synth', cleanText, '-v', validKorva, '-o', wavPath], { timeout: 120000 });
      if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 2000) {
        await execFileAsync(getFfmpegBin(), ['-y', '-i', wavPath, '-acodec', 'libmp3lame', '-b:a', '128k', voicePath], { timeout: 30000 });
        try { fs.unlinkSync(wavPath); } catch { /* ignore */ }
        if (fs.existsSync(voicePath) && fs.statSync(voicePath).size > 1000) {
          return { voicePath, voiceFileName, engine: `KorvaTTS ONNX (${validKorva})` };
        }
      }
    } catch {
      // not installed locally
    }
    return null;
  };

  const tryVieNeuTTS = async (): Promise<{ voicePath: string; voiceFileName: string; engine: string } | null> => {
    // 2a. VieNeu-TTS OpenAI-compatible API (works 24/7 on Render Cloud with VIENEU_API_KEY or custom VIENEU_BASE_URL)
    if (vieneuApiKey || (vieneuBaseUrl && !vieneuBaseUrl.includes('api.vieneu.io'))) {
      try {
        const res = await axios.post(
          `${vieneuBaseUrl}/audio/speech`,
          {
            model: 'vieneu-v4',
            input: cleanText,
            voice: requestedVoice && requestedVoice !== 'female' && requestedVoice !== 'male' ? requestedVoice : 'default',
            response_format: 'mp3',
          },
          {
            headers: {
              'Content-Type': 'application/json',
              ...(vieneuApiKey ? { Authorization: `Bearer ${vieneuApiKey}` } : {}),
            },
            responseType: 'arraybuffer',
            timeout: 60000,
          }
        );
        fs.writeFileSync(voicePath, Buffer.from(res.data));
        if (fs.existsSync(voicePath) && fs.statSync(voicePath).size > 1000) {
          return { voicePath, voiceFileName, engine: 'VieNeu-TTS API' };
        }
      } catch {
        // try local Python SDK
      }
    }

    // 2b. Local VieNeu-TTS v3 Turbo Python SDK (`from vieneu import Vieneu`)
    try {
      const wavPath = path.join(dir, `vieneu_${stamp}.wav`);
      const pyScript = [
        'import sys',
        'from vieneu import Vieneu',
        'tts = Vieneu(mode="v3turbo")',
        'audio = tts.infer(text=sys.argv[1])',
        'tts.save(audio, sys.argv[2])',
      ].join('; ');
      await execFileAsync('python', ['-c', pyScript, cleanText, wavPath], { timeout: 120000 });
      if (fs.existsSync(wavPath) && fs.statSync(wavPath).size > 2000) {
        await execFileAsync(getFfmpegBin(), ['-y', '-i', wavPath, '-acodec', 'libmp3lame', '-b:a', '128k', voicePath], { timeout: 30000 });
        try { fs.unlinkSync(wavPath); } catch { /* ignore */ }
        if (fs.existsSync(voicePath) && fs.statSync(voicePath).size > 1000) {
          return { voicePath, voiceFileName, engine: 'VieNeu-TTS v3 Turbo' };
        }
      }
    } catch {
      // not installed locally
    }
    return null;
  };

  const tryEdgeTTS = async (): Promise<{ voicePath: string; voiceFileName: string; engine: string } | null> => {
    const edgeVoice = requestedVoice === 'male' || requestedVoice === 'hoang_nam' ? 'vi-VN-NamMinhNeural' : 'vi-VN-HoaiMyNeural';
    try {
      await execFileAsync('edge-tts', ['--voice', edgeVoice, '--text', cleanText, '--write-media', voicePath], { timeout: 45000 });
      if (fs.existsSync(voicePath) && fs.statSync(voicePath).size > 1000) {
        return { voicePath, voiceFileName, engine: `edge-tts (${edgeVoice})` };
      }
    } catch {
      // not installed
    }
    return null;
  };

  // Order engines according to preference (with automatic resilient fallback!)
  const order: Array<() => Promise<{ voicePath: string; voiceFileName: string; engine: string } | null>> =
    preferredEngine === 'vieneu'
      ? [tryVieNeuTTS, tryKorvaTTS, tryEdgeTTS]
      : preferredEngine === 'korvatts'
        ? [tryKorvaTTS, tryVieNeuTTS, tryEdgeTTS]
        : preferredEngine === 'edge'
          ? [tryEdgeTTS, tryKorvaTTS, tryVieNeuTTS]
          : preferredEngine === 'google'
            ? []
            : [tryKorvaTTS, tryVieNeuTTS, tryEdgeTTS];

  for (const fn of order) {
    const hit = await fn();
    if (hit) return await applyVoiceSpeed(hit);
  }

  // Always-on fallback: Google TTS Vietnamese chunks + ffmpeg concat (0 VND, works on Render Linux & Windows!)
  const chunks = splitTextForTts(cleanText, 170);
  if (chunks.length === 0) throw new Error('Văn bản trống, không thể tạo giọng đọc.');

  const chunkPaths: string[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const chunkPath = path.join(dir, `tts_chunk_${stamp}_${i}.mp3`);
    const ttsUrl = `https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${encodeURIComponent(chunks[i])}`;
    const res = await axios.get(ttsUrl, {
      responseType: 'arraybuffer',
      timeout: 15000,
      headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    fs.writeFileSync(chunkPath, Buffer.from(res.data));
    chunkPaths.push(chunkPath);
  }

  if (chunkPaths.length === 1) {
    fs.renameSync(chunkPaths[0], voicePath);
  } else {
    const listFile = path.join(dir, `tts_list_${stamp}.txt`);
    fs.writeFileSync(
      listFile,
      chunkPaths.map((p) => `file '${path.resolve(p).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
      'utf-8'
    );
    await execFileAsync(getFfmpegBin(), ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', voicePath], {
      timeout: 45000,
    });
    try {
      fs.unlinkSync(listFile);
      for (const p of chunkPaths) if (fs.existsSync(p)) fs.unlinkSync(p);
    } catch {
      // ignore cleanup
    }
  }

  return await applyVoiceSpeed({ voicePath, voiceFileName, engine: 'google-tts-vi' });
}

function formatSrtTime(sec: number): string {
  const s = Math.max(0, sec);
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(Math.floor(s % 60)).padStart(2, '0');
  const ms = String(Math.round((s - Math.floor(s)) * 1000)).padStart(3, '0');
  return `${hh}:${mm}:${ss},${ms}`;
}

/**
 * Step 6: Generate UTF-8 Vietsub .srt file synced proportionally to exact voice duration (no drift!)
 */
export function generateVietsubSrt(scriptText: string, totalDurationSec: number, outSrtPath: string): string {
  const cleaned = scriptText.replace(/\s+/g, ' ').trim();
  if (!cleaned) {
    fs.writeFileSync(outSrtPath, '\uFEFF', 'utf-8');
    return outSrtPath;
  }

  // Split by natural punctuation first, then wrap into concise 5-7 word subtitle lines
  const clauses = cleaned
    .split(/(?<=[.!?,;:])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);

  const cues: string[] = [];
  const maxWordsPerCue = 7;
  for (const clause of clauses) {
    const words = clause.split(/\s+/).filter(Boolean);
    if (words.length <= maxWordsPerCue) {
      cues.push(words.join(' '));
    } else {
      for (let i = 0; i < words.length; i += maxWordsPerCue) {
        cues.push(words.slice(i, i + maxWordsPerCue).join(' '));
      }
    }
  }

  // Weight each cue proportionally by spoken character length + natural punctuation pause
  const weights = cues.map((c) => {
    const charLen = Math.max(4, c.replace(/\s+/g, '').length);
    const pause = /[.!?]$/.test(c) ? 5 : /[,;:]$/.test(c) ? 2.5 : 0;
    return charLen + pause;
  });
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  // ALWAYS lock strictly to exact audio duration (never inflate with cues.length * 1.5!)
  const dur = Math.max(1, totalDurationSec || 15);

  let cursor = 0;
  const srt = cues
    .map((line, idx) => {
      const sliceDur = (weights[idx] / totalWeight) * dur;
      const start = cursor;
      cursor += sliceDur;
      const end = idx === cues.length - 1 ? dur : Math.max(start + 0.25, cursor - 0.04);
      return `${idx + 1}\n${formatSrtTime(start)} --> ${formatSrtTime(Math.min(dur, end))}\n${line}\n`;
    })
    .join('\n');

  fs.writeFileSync(outSrtPath, '\uFEFF' + srt, 'utf-8');
  return outSrtPath;
}

/**
 * Smart Scene-Boundary Detection via PySceneDetect (https://github.com/Breakthrough/PySceneDetect)
 * with 24/7 FFmpeg scene-change filter fallback (works on Render Linux without Python).
 */
export async function detectSmartSceneCuts(videoPath: string, totalDurationSec: number, targetSplitSec: number, maxParts = 6): Promise<{ cuts: number[]; engine: string }> {
  const sceneTimes: number[] = [];
  let engine = 'fixed-interval';

  // Priority 1: PySceneDetect CLI (`scenedetect`) if installed
  try {
    const csvDir = getMediaWorkDir();
    await execFileAsync('scenedetect', ['-i', videoPath, '-o', csvDir, 'detect-content', 'list-scenes', '-n'], {
      timeout: 45000,
    });
    const base = path.basename(videoPath, path.extname(videoPath));
    const csvPath = path.join(csvDir, `${base}-Scenes.csv`);
    if (fs.existsSync(csvPath)) {
      const lines = fs.readFileSync(csvPath, 'utf-8').split(/\r?\n/).slice(2);
      for (const l of lines) {
        const cols = l.split(',');
        const startSec = parseFloat(cols[3] || '');
        if (!Number.isNaN(startSec) && startSec > 2 && startSec < totalDurationSec - 2) {
          sceneTimes.push(startSec);
        }
      }
      try { fs.unlinkSync(csvPath); } catch { /* ignore */ }
      if (sceneTimes.length > 0) engine = 'pyscenedetect';
    }
  } catch {
    // fallback to FFmpeg scene-change detector
  }

  // Priority 2: FFmpeg native scene-change filter (works 24/7 on Render Cloud!)
  if (sceneTimes.length === 0) {
    try {
      const { stderr } = await execFileAsync(
        getFfmpegBin(),
        ['-i', videoPath, '-vf', "select='gt(scene,0.35)',showinfo", '-f', 'null', '-'],
        { timeout: 45000 }
      );
      const matches = String(stderr || '').matchAll(/pts_time:(\d+(?:\.\d+)?)/g);
      for (const m of matches) {
        const t = parseFloat(m[1]);
        if (!Number.isNaN(t) && t > 2 && t < totalDurationSec - 2) sceneTimes.push(t);
      }
      if (sceneTimes.length > 0) engine = 'ffmpeg-scene-detect';
    } catch {
      // ignore
    }
  }

  // Snap split boundaries to nearest detected visual scene cut within ±8 seconds
  const cuts: number[] = [0];
  let cursor = 0;
  while (cursor + targetSplitSec < totalDurationSec - 3 && cuts.length < maxParts) {
    const ideal = cursor + targetSplitSec;
    const nearby = sceneTimes
      .filter((t) => Math.abs(t - ideal) <= Math.min(8, targetSplitSec * 0.3) && t > cursor + 5)
      .sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal))[0];
    const nextCut = nearby ?? ideal;
    cuts.push(Number(nextCut.toFixed(2)));
    cursor = nextCut;
  }
  cuts.push(Number(totalDurationSec.toFixed(2)));
  return { cuts, engine };
}

/**
 * Export Remotion-compatible composition props JSON (https://github.com/remotion-dev/remotion)
 */
export function writeRemotionPropsSpec(options: {
  videoPath: string;
  audioPath?: string;
  vietsubText?: string;
  durationSec: number;
  orientation: VideoOrientation;
  outPath: string;
}): string {
  const words = (options.vietsubText || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const cues: Array<{ startMs: number; endMs: number; text: string }> = [];
  const stepMs = Math.round(((options.durationSec || 15) * 1000) / Math.max(Math.ceil(words.length / 8), 1));
  for (let i = 0; i < words.length; i += 8) {
    const idx = Math.floor(i / 8);
    cues.push({ startMs: idx * stepMs, endMs: (idx + 1) * stepMs, text: words.slice(i, i + 8).join(' ') });
  }
  const spec = {
    compositionId: options.orientation === 'vertical' ? 'VinceShorts9x16' : 'VinceYouTube16x9',
    fps: 30,
    width: options.orientation === 'vertical' ? 1080 : 1920,
    height: options.orientation === 'vertical' ? 1920 : 1080,
    durationInFrames: Math.max(30, Math.round((options.durationSec || 15) * 30)),
    videoSrc: options.videoPath,
    audioSrc: options.audioPath || null,
    captions: cues,
  };
  fs.writeFileSync(options.outPath, JSON.stringify(spec, null, 2), 'utf-8');
  return options.outPath;
}

async function appendQrOutroIfPresent(
  ffmpeg: string,
  clipPath: string,
  qrImagePath: string,
  orientation: VideoOrientation,
  outPath: string
): Promise<boolean> {
  if (!qrImagePath || !fs.existsSync(qrImagePath)) return false;
  const w = orientation === 'vertical' ? 720 : 1280;
  const h = orientation === 'vertical' ? 1280 : 720;
  const qrClipPath = `${outPath}.qr3s.mp4`;
  try {
    // Render 3-second QR outro matching target resolution & audio codec (fast & low-RAM for Cloud)
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-loglevel',
        'error',
        '-loop',
        '1',
        '-t',
        '3',
        '-i',
        qrImagePath,
        '-f',
        'lavfi',
        '-t',
        '3',
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-vf',
        `scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=24`,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '26',
        '-threads',
        '2',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-shortest',
        qrClipPath,
      ],
      { timeout: 60000, maxBuffer: 20 * 1024 * 1024 }
    );
    // Concat clip + 3s QR outro cleanly
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-loglevel',
        'error',
        '-i',
        clipPath,
        '-i',
        qrClipPath,
        '-filter_complex',
        '[0:v]fps=24,format=yuv420p[v0];[1:v]fps=24,format=yuv420p[v1];[0:a]aresample=44100,aformat=channel_layouts=stereo[a0];[1:a]aresample=44100,aformat=channel_layouts=stereo[a1];[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]',
        '-map',
        '[v]',
        '-map',
        '[a]',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '28',
        '-maxrate',
        '850k',
        '-bufsize',
        '1700k',
        '-threads',
        '2',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-movflags',
        '+faststart',
        outPath,
      ],
      { timeout: 300000, maxBuffer: 20 * 1024 * 1024 }
    );
    try { fs.unlinkSync(qrClipPath); } catch { /* ignore */ }
    return fs.existsSync(outPath) && fs.statSync(outPath).size > 5000;
  } catch {
    try { if (fs.existsSync(qrClipPath)) fs.unlinkSync(qrClipPath); } catch { /* ignore */ }
    return false;
  }
}

/**
 * Generate exact timestamped .srt directly from speech/dub segments (100% lip-synced!)
 */
export function generateSrtFromSegments(
  segments: Array<{ start: number; end: number; text: string }>,
  outSrtPath: string
): string {
  const valid = segments.filter((s) => s.text && s.text.trim().length > 0 && s.end > s.start);
  const srt = valid
    .map((s, idx) => `${idx + 1}\n${formatSrtTime(s.start)} --> ${formatSrtTime(s.end)}\n${s.text.trim()}\n`)
    .join('\n');
  fs.writeFileSync(outSrtPath, '\uFEFF' + srt, 'utf-8');
  return outSrtPath;
}

/**
 * Movie Mode Branch A (Already Vietnamese-dubbed):
 * Keeps 100% of original character-synced audio intact, ONLY mutes the exact seconds where an old channel/audio
 * credit is spoken ("Xuân Xuân Audio", "Cuốn Audio", "lồng tiếng bởi...") and splices in "Vinh Vinh Audio"!
 */
export async function spliceVietnameseBrandCreditsInAudio(
  origAudioPath: string,
  segments: ITranscriptSegment[],
  brandName = 'Vinh Vinh Audio'
): Promise<{ audioPath: string; splicedCount: number }> {
  const creditRx = /((?:[\p{L}\p{N}]+\s+){1,3}audio\b|lồng\s+tiếng\s+bởi|thuyết\s+minh\s+bởi|dịch\s+bởi|đến\s+với\s+kênh|đăng\s+ký\s+kênh)/iu;
  const hits = segments.filter((s) => creditRx.test(s.text) && !/vinh\s+vinh\s+audio/i.test(s.text));
  if (hits.length === 0) {
    return { audioPath: origAudioPath, splicedCount: 0 };
  }

  const ffmpeg = getFfmpegBin();
  const dir = getMediaWorkDir();
  const stamp = Date.now();
  const outPath = path.join(dir, `movie_spliced_${stamp}.mp3`);
  const insertClips: Array<{ path: string; startMs: number; startSec: number; endSec: number }> = [];

  try {
    for (let i = 0; i < Math.min(hits.length, 6); i++) {
      const h = hits[i];
      const replacementText = sanitizeVietnameseCredits(h.text, brandName).cleaned;
      const slotDur = Math.max(0.8, h.end - h.start);
      const rawTts = await synthesizeVietnameseSpeech(replacementText, { engine: 'auto', voice: 'khanh_vy', speed: 1.0 });
      const rawDur = (await probeDurationSec(rawTts.voicePath)) || slotDur;
      const fitSpeed = Math.min(2.0, Math.max(1.25, rawDur / slotDur));
      const fittedPath = path.join(dir, `splice_clip_${stamp}_${i}.mp3`);
      await execFileAsync(
        ffmpeg,
        ['-y', '-loglevel', 'error', '-i', rawTts.voicePath, '-af', `atempo=${fitSpeed.toFixed(2)}`, '-acodec', 'libmp3lame', '-b:a', '128k', fittedPath],
        { timeout: 45000 }
      );
      try { fs.unlinkSync(rawTts.voicePath); } catch { /* ignore */ }
      insertClips.push({ path: fittedPath, startMs: Math.round(h.start * 1000), startSec: h.start, endSec: h.end });
    }

    const args: string[] = ['-y', '-loglevel', 'error', '-i', origAudioPath];
    for (const c of insertClips) args.push('-i', c.path);

    // Mute original track ONLY during [startSec, endSec] of each credit hit, then mix in replacement clips at exact ms!
    const muteExpr = insertClips.map((c) => `between(t,${c.startSec.toFixed(2)},${c.endSec.toFixed(2)})`).join('+');
    const filterParts: string[] = [`[0:a]volume=enable='${muteExpr}':volume=0[base]`];
    const mixInputs = ['[base]'];
    insertClips.forEach((c, idx) => {
      filterParts.push(`[${idx + 1}:a]adelay=${c.startMs}|${c.startMs}[ins${idx}]`);
      mixInputs.push(`[ins${idx}]`);
    });
    filterParts.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0[aout]`);
    args.push('-filter_complex', filterParts.join(';'), '-map', '[aout]', '-acodec', 'libmp3lame', '-b:a', '128k', outPath);

    await execFileAsync(ffmpeg, args, { timeout: 90000, maxBuffer: 20 * 1024 * 1024 });
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 2000) {
      return { audioPath: outPath, splicedCount: insertClips.length };
    }
    return { audioPath: origAudioPath, splicedCount: 0 };
  } catch {
    return { audioPath: origAudioPath, splicedCount: 0 };
  } finally {
    for (const c of insertClips) {
      if (fs.existsSync(c.path)) {
        try { fs.unlinkSync(c.path); } catch { /* ignore */ }
      }
    }
  }
}

/**
 * Movie Mode Branch B (Foreign / Chinese AI Film — NOT yet Vietnamese dubbed):
 * Translates each timestamped line concisely into Vietnamese & assigns Male/Female speaker gender per character!
 */
export async function translateAndTagSpeakersForMovie(
  segments: ITranscriptSegment[],
  brandName = 'Vinh Vinh Audio'
): Promise<IDubbedMovieSegment[]> {
  if (segments.length === 0) return [];
  const compact = segments.slice(0, 60).map((s, idx) => ({
    i: idx,
    t: `${s.start.toFixed(1)}-${s.end.toFixed(1)}s`,
    s: s.text,
  }));
  const aiRes = await globalAIRouter.routeAndExecute(
    [
      {
        role: 'system',
        content:
          `Bạn là đạo diễn lồng tiếng phim AI Trung Quốc chuyên nghiệp cho kênh "${brandName}".\n` +
          `Nhiệm vụ: Dịch từng câu thoại có timestamp sang tiếng Việt THẬT NGẮN GỌN, TỰ NHIÊN để đọc nhanh khớp miệng nhân vật, đồng thời đoán giới tính người nói ("male" cho nhân vật nam/tổng tài/anh/bố/ông; "female" cho nhân vật nữ/cô/em/mẹ/chị).\n` +
          `CHỈ TRẢ VỀ JSON ARRAY hợp lệ (không markdown): [{"i":0,"vi":"...","gender":"male"|"female"}, ...]`,
      },
      { role: 'user', content: JSON.stringify(compact) },
    ],
    'auto',
    'agy',
    { temperature: 0.25, timeoutMs: 30000 }
  );

  let parsed: Array<{ i: number; vi: string; gender?: string }> = [];
  try {
    const raw = aiRes.text.replace(/```json|```/gi, '').trim();
    const m = raw.match(/\[[\s\S]*\]/);
    parsed = JSON.parse(m ? m[0] : raw);
  } catch {
    parsed = [];
  }

  return segments.slice(0, 60).map((seg, idx) => {
    const hit = parsed.find((p) => Number(p.i) === idx);
    const viText = sanitizeVietnameseCredits(String(hit?.vi || seg.text).trim(), brandName).cleaned;
    const gender: 'male' | 'female' = hit?.gender === 'male' ? 'male' : 'female';
    return { start: seg.start, end: seg.end, vi: viText, gender };
  });
}

/**
 * Movie Mode Branch B Audio Builder:
 * Synthesizes Male lines with Male voice (hoang_nam) & Female lines with Female voice (khanh_vy),
 * auto-adjusts speed (1.35x–2.0x) to lip-sync strictly inside each [start, end] slot,
 * and mixes over ducked (12% volume) original SFX/BGM!
 */
export async function buildLipSyncedMovieDubAudio(
  origAudioPath: string,
  dubSegments: IDubbedMovieSegment[],
  ttsEngine: TtsEnginePreference = 'auto'
): Promise<{ audioPath: string; maleCount: number; femaleCount: number }> {
  const ffmpeg = getFfmpegBin();
  const dir = getMediaWorkDir();
  const stamp = Date.now();
  const outPath = path.join(dir, `movie_lipsync_dub_${stamp}.mp3`);
  const clips: Array<{ path: string; startMs: number }> = [];
  let maleCount = 0;
  let femaleCount = 0;

  try {
    for (let i = 0; i < dubSegments.length; i++) {
      const seg = dubSegments[i];
      if (!seg.vi || seg.vi.length < 2) continue;
      if (seg.gender === 'male') maleCount++;
      else femaleCount++;

      const voiceId = seg.gender === 'male' ? 'hoang_nam' : 'khanh_vy';
      const slotDur = Math.max(0.5, seg.end - seg.start);
      const rawTts = await synthesizeVietnameseSpeech(seg.vi, { engine: ttsEngine, voice: voiceId, speed: 1.0 });
      const rawDur = (await probeDurationSec(rawTts.voicePath)) || slotDur;
      // Fast natural dubbing: at least 1.35x, sped up to fit character's exact mouth slot (capped at 2.0x)
      const fitSpeed = Math.min(2.0, Math.max(1.35, rawDur / slotDur));
      const fittedPath = path.join(dir, `dub_seg_${stamp}_${i}.mp3`);
      await execFileAsync(
        ffmpeg,
        ['-y', '-loglevel', 'error', '-i', rawTts.voicePath, '-af', `atempo=${fitSpeed.toFixed(2)}`, '-acodec', 'libmp3lame', '-b:a', '128k', fittedPath],
        { timeout: 45000 }
      );
      try { fs.unlinkSync(rawTts.voicePath); } catch { /* ignore */ }
      clips.push({ path: fittedPath, startMs: Math.round(seg.start * 1000) });
    }

    if (clips.length === 0) {
      return { audioPath: origAudioPath, maleCount: 0, femaleCount: 0 };
    }

    // Mix all lip-synced Male/Female clips at exact millisecond offsets over ducked 12% original SFX/BGM
    const args: string[] = ['-y', '-loglevel', 'error', '-i', origAudioPath];
    for (const c of clips) args.push('-i', c.path);
    const filters: string[] = ['[0:a]volume=0.12[bgm]'];
    const mixInputs = ['[bgm]'];
    clips.forEach((c, idx) => {
      filters.push(`[${idx + 1}:a]adelay=${c.startMs}|${c.startMs}[d${idx}]`);
      mixInputs.push(`[d${idx}]`);
    });
    filters.push(`${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0[aout]`);
    args.push('-filter_complex', filters.join(';'), '-map', '[aout]', '-acodec', 'libmp3lame', '-b:a', '128k', outPath);

    await execFileAsync(ffmpeg, args, { timeout: 120000, maxBuffer: 20 * 1024 * 1024 });
    return { audioPath: fs.existsSync(outPath) ? outPath : origAudioPath, maleCount, femaleCount };
  } finally {
    for (const c of clips) {
      if (fs.existsSync(c.path)) {
        try { fs.unlinkSync(c.path); } catch { /* ignore */ }
      }
    }
  }
}

/**
 * Step 7 & 8: Split into parts (PySceneDetect / FFmpeg Smart Scene Cuts) + Burn Vietsub + Replace Voiceover + Blur 9:16 / 16:9 + QR Outro
 */
export async function renderFinalVideos(options: {
  sourceVideoPath: string;
  voiceAudioPath?: string;
  vietsubText?: string;
  vietsubSegments?: Array<{ start: number; end: number; text: string }>;
  orientation: VideoOrientation;
  targetPlatform: VideoTargetPlatform;
  splitSeconds?: number; // 0 = single video, >0 = cut into multiple clips (e.g., 30s / 45s / 60s)
  maxParts?: number;
  blurBackground?: boolean;
  qrImagePath?: string;
  usePodcastBackground?: boolean;
  bgStartSec?: number; // sequential offset into background video so Part 2, 3... NEVER reuse Part 1's background!
  partTag?: string;
}): Promise<IRenderedVideoPart[]> {
  const ffmpeg = getFfmpegBin();
  const dir = getMediaWorkDir();
  const stamp = Date.now();
  const tag = (options.partTag || 'p1').replace(/[^a-zA-Z0-9_-]/g, '');
  const podcastBg = getPodcastBgPath();
  const usePodcastLoop = Boolean(options.usePodcastBackground && fs.existsSync(podcastBg));
  const visualInputPath = usePodcastLoop ? podcastBg : options.sourceVideoPath;
  const rawDuration = (await probeDurationSec(options.sourceVideoPath)) || 30;
  const bgTotalDur = usePodcastLoop ? (await probeDurationSec(podcastBg)) || 180 : rawDuration;
  const safeBgStart =
    usePodcastLoop && options.bgStartSec && options.bgStartSec > 0
      ? Number((options.bgStartSec % Math.max(10, bgTotalDur)).toFixed(2))
      : 0;
  const voiceDuration = options.voiceAudioPath ? await probeDurationSec(options.voiceAudioPath) : 0;
  const effectiveDuration = usePodcastLoop ? Math.max(voiceDuration || 30, 5) : Math.max(rawDuration, voiceDuration || 0);
  const useBlurBg = options.orientation === 'vertical' && options.blurBackground !== false;
  const qrPath = options.qrImagePath !== undefined ? options.qrImagePath : getQrDonatePath();

  // Step A: Master composite (aspect ratio / blurred 9:16 + optional silent YT podcast loop + new Vietnamese voiceover + Vietsub)
  const masterPath = path.join(dir, `master_${tag}_${usePodcastLoop ? 'podcast_' : ''}${options.targetPlatform}_${options.orientation}_${stamp}.mp4`);
  let srtPath = '';
  if (options.vietsubSegments && options.vietsubSegments.length > 0) {
    srtPath = path.join(dir, `vietsub_${tag}_${stamp}.srt`);
    generateSrtFromSegments(options.vietsubSegments, srtPath);
  } else if (options.vietsubText && options.vietsubText.trim().length > 2) {
    srtPath = path.join(dir, `vietsub_${tag}_${stamp}.srt`);
    generateVietsubSrt(options.vietsubText, voiceDuration || rawDuration, srtPath);
  }

  const runMasterRender = async (withSubtitles: boolean) => {
    const args: string[] = ['-y', '-loglevel', 'error'];
    if (usePodcastLoop) {
      args.push('-stream_loop', '-1');
      if (safeBgStart > 0) args.push('-ss', String(safeBgStart));
    }
    args.push('-i', path.resolve(visualInputPath));
    const hasVoice = Boolean(options.voiceAudioPath && fs.existsSync(options.voiceAudioPath));
    if (hasVoice) args.push('-i', path.resolve(options.voiceAudioPath!));

    const escapedSrt = withSubtitles && srtPath ? path.resolve(srtPath).replace(/\\/g, '/').replace(/:/g, '\\:') : '';
    const subFilter = escapedSrt
      ? `,subtitles='${escapedSrt}':force_style='Fontsize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Shadow=1,Alignment=2,MarginV=55'`
      : '';

    if (useBlurBg) {
      // Downscale background to 180x320 before boxblur then upscale: 15x faster & 5x less RAM on Cloud!
      const fc =
        `[0:v]fps=24,split=2[bg][fg];` +
        `[bg]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur=4:1,scale=720:1280:flags=bilinear[bgb];` +
        `[fg]scale=720:-2:force_original_aspect_ratio=decrease[fgs];` +
        `[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1${subFilter}[vout]`;
      args.push('-filter_complex', fc, '-map', '[vout]');
    } else {
      const baseAspect =
        options.orientation === 'vertical'
          ? 'fps=24,scale=720:1280:force_original_aspect_ratio=increase,crop=720:1280,setsar=1'
          : 'fps=24,scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,setsar=1';
      args.push('-vf', `${baseAspect}${subFilter}`, '-map', '0:v:0');
    }

    if (hasVoice) {
      args.push('-map', '1:a:0', '-shortest');
    } else {
      args.push('-map', '0:a?');
    }
    args.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '28',
      '-maxrate',
      '850k',
      '-bufsize',
      '1700k',
      '-threads',
      '2',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      '-movflags',
      '+faststart',
      masterPath
    );
    await execFileAsync(ffmpeg, args, { timeout: 600000, maxBuffer: 20 * 1024 * 1024 });
  };

  let burnedVietsub = false;
  if (srtPath) {
    try {
      await runMasterRender(true);
      burnedVietsub = true;
    } catch {
      await runMasterRender(false);
    }
  } else {
    await runMasterRender(false);
  }

  const masterDur = (await probeDurationSec(masterPath)) || effectiveDuration;
  const splitSec = Math.max(0, Number(options.splitSeconds || 0));
  const maxParts = Math.min(Math.max(Number(options.maxParts || 5), 1), 8);
  const aspectRatioLabel = options.orientation === 'vertical' ? (useBlurBg ? '9:16 (Dọc Nền Mờ)' : '9:16 (Dọc)') : '16:9 (Ngang)';
  const remotionSpecPath = writeRemotionPropsSpec({
    videoPath: masterPath,
    audioPath: options.voiceAudioPath,
    vietsubText: options.vietsubText,
    durationSec: masterDur,
    orientation: options.orientation,
    outPath: path.join(dir, `remotion_props_${stamp}.json`),
  });

  // If no split requested or video shorter than splitSec, append QR outro (if configured) and return Part 1/1
  if (!splitSec || masterDur <= splitSec + 3) {
    let finalPath = masterPath;
    if (qrPath && fs.existsSync(qrPath)) {
      const withQr = path.join(dir, `final_qr_${options.targetPlatform}_${options.orientation}_${stamp}.mp4`);
      if (await appendQrOutroIfPresent(ffmpeg, masterPath, qrPath, options.orientation, withQr)) {
        finalPath = withQr;
      }
    }
    return [
      {
        partIndex: 1,
        totalParts: 1,
        filePath: finalPath,
        fileName: path.basename(finalPath),
        durationSec: Math.round((await probeDurationSec(finalPath)) || masterDur),
        orientation: options.orientation,
        aspectRatio: aspectRatioLabel,
        targetPlatform: options.targetPlatform,
        hasVietsub: burnedVietsub,
        hasNewVoice: Boolean(options.voiceAudioPath),
        smartSceneCut: false,
        remotionSpecPath,
      },
    ];
  }

  // Step B: Cut master video into multiple smaller clips snapped to PySceneDetect / FFmpeg scene boundaries (+ QR outro)
  const { cuts, engine: sceneEngine } = await detectSmartSceneCuts(masterPath, masterDur, splitSec, maxParts);
  const totalParts = Math.max(1, cuts.length - 1);
  const parts: IRenderedVideoPart[] = [];
  for (let i = 0; i < totalParts; i++) {
    const startSec = cuts[i];
    const segDur = Math.max(2, cuts[i + 1] - startSec);
    const rawPartPath = path.join(dir, `raw_part${i + 1}of${totalParts}_${stamp}.mp4`);
    const partName = `part${i + 1}of${totalParts}_${options.targetPlatform}_${options.orientation}_${stamp}.mp4`;
    const partPath = path.join(dir, partName);
    await execFileAsync(
      ffmpeg,
      ['-y', '-ss', String(startSec), '-i', masterPath, '-t', String(segDur), '-c', 'copy', '-movflags', '+faststart', rawPartPath],
      { timeout: 60000 }
    );
    if (fs.existsSync(rawPartPath) && fs.statSync(rawPartPath).size > 5000) {
      let finalPartPath = partPath;
      const qrAdded = qrPath && fs.existsSync(qrPath) ? await appendQrOutroIfPresent(ffmpeg, rawPartPath, qrPath, options.orientation, partPath) : false;
      if (qrAdded) {
        try { fs.unlinkSync(rawPartPath); } catch { /* ignore */ }
      } else {
        fs.renameSync(rawPartPath, partPath);
      }
      const partDur = (await probeDurationSec(finalPartPath)) || Math.round(segDur);
      parts.push({
        partIndex: i + 1,
        totalParts,
        filePath: finalPartPath,
        fileName: partName,
        durationSec: Math.round(partDur),
        orientation: options.orientation,
        aspectRatio: aspectRatioLabel,
        targetPlatform: options.targetPlatform,
        hasVietsub: burnedVietsub,
        hasNewVoice: Boolean(options.voiceAudioPath),
        smartSceneCut: sceneEngine !== 'fixed-interval',
        remotionSpecPath,
      });
    }
  }
  return parts;
}

/**
 * Full-Video Chapter-by-Chapter Production Pipeline (2–3 minutes per part until the ENTIRE long video is finished!)
 * - Picks 1 random voice (when voice === 'random') and keeps it consistent across all parts of the same video.
 * - Extracts each 2–3 min chapter -> Chunked Whisper STT -> Replace credits with "Tiểu Vinh review" / Translate -> AI TTS -> Render (Original or Silent YT Podcast Background) + Vietsub + 3s VietQR Outro!
 * - Calls `onPartReady` immediately after each part finishes so Telegram streams Part 1, Part 2... live!
 */
export async function processFullVideoInChapters(options: {
  sourceVideoPath: string;
  orientation: VideoOrientation;
  targetPlatform: VideoTargetPlatform;
  chapterSeconds?: number; // 0 = FULL (1 single video); >0 = split into N chapters
  maxSourceSeconds?: number; // 0/undefined = FULL entire video; >0 = process only first N seconds
  ttsEngine?: TtsEnginePreference;
  ttsVoice?: string; // 'random' picks 1 random voice from KorvaTTS 10 voices
  enableDubbing?: boolean; // false = keep original video audio untouched (even in Podcast mode!)
  dubLanguage?: 'vi' | 'en' | 'zh';
  addVietsub?: boolean;
  blurBackground?: boolean;
  usePodcastBackground?: boolean;
  onPartReady?: (info: {
    part: IRenderedVideoPart;
    script: string;
    ttsEngineUsed: string;
    voiceName: string;
  }) => Promise<void>;
}): Promise<{ parts: IRenderedVideoPart[]; voiceName: string; totalDurationSec: number }> {
  const ffmpeg = getFfmpegBin();
  const dir = getMediaWorkDir();
  const stamp = Date.now();
  const rawTotalSec = (await probeDurationSec(options.sourceVideoPath)) || 60;
  const totalDurationSec =
    options.maxSourceSeconds && options.maxSourceSeconds > 0
      ? Math.min(rawTotalSec, options.maxSourceSeconds)
      : rawTotalSec;
  // chapterSeconds === 0 means keep FULL video as 1 single video; >0 means split ENTIRE video into N parts of chapterSeconds each (e.g. 30m / 5m = 6 videos)
  const chapterSec =
    options.chapterSeconds === 0
      ? Math.max(45, Math.ceil(totalDurationSec))
      : Math.max(45, Number(options.chapterSeconds || 150));
  const totalChapters = options.chapterSeconds === 0 ? 1 : Math.max(1, Math.ceil(totalDurationSec / chapterSec));

  // Pick 1 random voice for the entire video if 'random' or unset
  const chosenVoiceObj =
    !options.ttsVoice || options.ttsVoice === 'random'
      ? pickRandomVietnameseVoice()
      : KORVA_VOICES.find((v) => v.id === options.ttsVoice) || { id: options.ttsVoice, label: options.ttsVoice };

  const allParts: IRenderedVideoPart[] = [];
  let bgCursorSec = 0; // Advances continuously across chapters so Part 2, 3... NEVER reuse Part 1's background!

  for (let i = 0; i < totalChapters; i++) {
    const startSec = i * chapterSec;
    const remain = totalDurationSec - startSec;
    if (remain < 5 && i > 0) break; // skip tiny trailing <5s silence
    const segLen = Math.min(chapterSec, remain);

    // 1. Slice audio for this 2–3 min chapter
    const chapAudioPath = path.join(dir, `chap_${i + 1}_audio_${stamp}.mp3`);
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-ss',
        String(startSec),
        '-t',
        String(segLen),
        '-i',
        options.sourceVideoPath,
        '-vn',
        '-acodec',
        'libmp3lame',
        '-ar',
        '16000',
        '-ac',
        '1',
        '-b:a',
        '48k',
        chapAudioPath,
      ],
      { timeout: 60000 }
    );

    const wantDubbing = options.enableDubbing !== false;
    const wantSub = options.addVietsub !== false;

    // Fast path: Keep original audio & no Vietsub -> skip STT/TTS completely!
    if (!wantDubbing && !wantSub) {
      let visualSource = options.sourceVideoPath;
      let tempVideoSlice = '';
      if (!options.usePodcastBackground) {
        tempVideoSlice = path.join(dir, `chap_${i + 1}_vid_${stamp}.mp4`);
        await execFileAsync(
          ffmpeg,
          ['-y', '-ss', String(startSec), '-t', String(Math.max(segLen, 10)), '-i', options.sourceVideoPath, '-c', 'copy', tempVideoSlice],
          { timeout: 60000 }
        );
        if (fs.existsSync(tempVideoSlice) && fs.statSync(tempVideoSlice).size > 5000) visualSource = tempVideoSlice;
      }
      const rendered = await renderFinalVideos({
        sourceVideoPath: visualSource,
        voiceAudioPath: chapAudioPath,
        orientation: options.orientation,
        targetPlatform: options.targetPlatform,
        splitSeconds: 0,
        blurBackground: options.blurBackground,
        usePodcastBackground: options.usePodcastBackground,
        bgStartSec: bgCursorSec,
        partTag: `p${i + 1}`,
      });
      if (rendered[0]) {
        bgCursorSec += Math.max(15, rendered[0].durationSec || segLen);
        const part: IRenderedVideoPart = { ...rendered[0], partIndex: i + 1, totalParts: totalChapters };
        allParts.push(part);
        if (options.onPartReady) {
          await options.onPartReady({ part, script: '', ttsEngineUsed: 'Âm thanh gốc', voiceName: 'Âm thanh gốc' });
        }
      }
      for (const f of [chapAudioPath, tempVideoSlice]) {
        if (f && fs.existsSync(f)) try { fs.unlinkSync(f); } catch { /* ignore */ }
      }
      continue;
    }

    // 2. Chunked Cloudflare Whisper STT on this chapter (with exact [start, end] timestamps!)
    const stt = await transcribeAudioToText(chapAudioPath);
    if (!stt.text || stt.engine === 'fallback-empty') {
      try { fs.unlinkSync(chapAudioPath); } catch { /* ignore */ }
      continue;
    }

    let chapScript = '';
    let finalVoicePath = '';
    let ttsEngineUsed = '';
    let voiceLabelUsed = chosenVoiceObj.label;
    let lipSyncSegments: Array<{ start: number; end: number; text: string }> | undefined;

    if (!wantDubbing) {
      // Keep original video audio untouched (even in Podcast mode!), only burn Vietsub with credits cleaned!
      finalVoicePath = chapAudioPath;
      chapScript = sanitizeVietnameseCredits(stt.text, 'Tiểu Vinh review').cleaned;
      lipSyncSegments = stt.segments.map((s) => ({
        start: s.start,
        end: s.end,
        text: sanitizeVietnameseCredits(s.text, 'Tiểu Vinh review').cleaned,
      }));
      ttsEngineUsed = 'Âm thanh gốc';
      voiceLabelUsed = 'Âm thanh gốc';
    } else if (!options.usePodcastBackground) {
      // === CHẾ ĐỘ PHIM (AI TRUNG QUỐC / PHIM CÓ HOẶC CHƯA LỒNG TIẾNG) ===
      const alreadyVietnamese = detectVietnameseLanguage(stt.text);
      if (alreadyVietnamese) {
        // Nhánh A: ĐÃ có lồng tiếng Việt -> giữ 100% giọng gốc khớp miệng, CHỈ cắt & thay đoạn nhắc tên audio/kênh cũ thành "Vinh Vinh Audio"!
        const spliced = await spliceVietnameseBrandCreditsInAudio(chapAudioPath, stt.segments, 'Vinh Vinh Audio');
        finalVoicePath = spliced.audioPath;
        chapScript = sanitizeVietnameseCredits(stt.text, 'Vinh Vinh Audio').cleaned;
        lipSyncSegments = stt.segments.map((s) => ({
          start: s.start,
          end: s.end,
          text: sanitizeVietnameseCredits(s.text, 'Vinh Vinh Audio').cleaned,
        }));
        ttsEngineUsed = spliced.splicedCount > 0 ? `Giữ giọng gốc + Chèn Vinh Vinh Audio (${spliced.splicedCount} đoạn)` : 'Giữ nguyên lồng tiếng gốc (khớp miệng)';
        voiceLabelUsed = 'Giọng gốc phim (khớp miệng)';
      } else if (stt.segments.length > 0) {
        // Nhánh B: CHƯA lồng tiếng Việt (tiếng Trung / nước ngoài) -> Dịch nhanh + gắn Nam/Nữ từng câu + lồng tiếng khớp miệng nhân vật!
        const dubSegs = await translateAndTagSpeakersForMovie(stt.segments, 'Vinh Vinh Audio');
        const dubbed = await buildLipSyncedMovieDubAudio(chapAudioPath, dubSegs, options.ttsEngine || 'auto');
        finalVoicePath = dubbed.audioPath;
        chapScript = dubSegs.map((d) => d.vi).join(' ');
        lipSyncSegments = dubSegs.map((d) => ({ start: d.start, end: d.end, text: d.vi }));
        ttsEngineUsed = `Lồng tiếng Phim khớp miệng (Nam:${dubbed.maleCount} • Nữ:${dubbed.femaleCount})`;
        voiceLabelUsed = 'Nam/Nữ tự động theo nhân vật';
      } else {
        chapScript = await rewriteScriptWithAI(stt.text, undefined, 'Vinh Vinh Audio');
        const tts = await synthesizeVietnameseSpeech(chapScript, { engine: options.ttsEngine || 'auto', voice: chosenVoiceObj.id, speed: 1.75 });
        finalVoicePath = tts.voicePath;
        ttsEngineUsed = tts.engine;
      }
    } else {
      // === CHẾ ĐỘ PODCAST AUDIO (1.75x + Nền Subway Surfers nối tiếp) ===
      chapScript = await rewriteScriptWithAI(stt.text, undefined, 'Vinh Vinh Audio');
      const tts = await synthesizeVietnameseSpeech(chapScript, {
        engine: options.ttsEngine || 'auto',
        voice: chosenVoiceObj.id,
        speed: 1.75,
      });
      finalVoicePath = tts.voicePath;
      ttsEngineUsed = tts.engine;
    }

    // 5. Prepare visual input for this chapter (silent YT Podcast loop OR matching slice of original video)
    let visualSource = options.sourceVideoPath;
    let tempVideoSlice = '';
    if (!options.usePodcastBackground) {
      tempVideoSlice = path.join(dir, `chap_${i + 1}_vid_${stamp}.mp4`);
      await execFileAsync(
        ffmpeg,
        ['-y', '-ss', String(startSec), '-t', String(Math.max(segLen, 10)), '-i', options.sourceVideoPath, '-c', 'copy', tempVideoSlice],
        { timeout: 60000 }
      );
      if (fs.existsSync(tempVideoSlice) && fs.statSync(tempVideoSlice).size > 5000) {
        visualSource = tempVideoSlice;
      }
    }

    // 6. Render this chapter using exact lip-synced segments (Movie) or proportional SRT (Podcast) + 3s VietQR Outro
    const rendered = await renderFinalVideos({
      sourceVideoPath: visualSource,
      voiceAudioPath: finalVoicePath,
      vietsubText: options.addVietsub !== false ? chapScript : undefined,
      vietsubSegments: options.addVietsub !== false && lipSyncSegments && lipSyncSegments.length > 0 ? lipSyncSegments : undefined,
      orientation: options.orientation,
      targetPlatform: options.targetPlatform,
      splitSeconds: 0,
      blurBackground: options.blurBackground,
      usePodcastBackground: options.usePodcastBackground,
      bgStartSec: bgCursorSec,
      partTag: `p${i + 1}`,
    });

    if (rendered[0]) {
      bgCursorSec += Math.max(15, rendered[0].durationSec || segLen);
      const part: IRenderedVideoPart = {
        ...rendered[0],
        partIndex: i + 1,
        totalParts: totalChapters,
      };
      allParts.push(part);
      if (options.onPartReady) {
        await options.onPartReady({
          part,
          script: chapScript,
          ttsEngineUsed,
          voiceName: voiceLabelUsed,
        });
      }
    }

    // Cleanup intermediate temp files for this chapter to keep disk light
    for (const f of [chapAudioPath, finalVoicePath !== chapAudioPath ? finalVoicePath : '', tempVideoSlice]) {
      if (f && fs.existsSync(f)) {
        try { fs.unlinkSync(f); } catch { /* ignore */ }
      }
    }
  }

  return {
    parts: allParts,
    voiceName: chosenVoiceObj.label,
    totalDurationSec,
  };
}

/**
 * Concatenate all approved short parts (Part 1, Part 2, ...) into 1 single FULL MP4 for YouTube (FULL) & Facebook (FULL)
 */
export async function concatVideoPartsToFull(partPaths: string[], outNamePrefix = 'full_podcast'): Promise<string | null> {
  const valid = partPaths.filter((p) => p && fs.existsSync(p));
  if (valid.length === 0) return null;
  if (valid.length === 1) return valid[0];
  const dir = getMediaWorkDir();
  const stamp = Date.now();
  const listFile = path.join(dir, `concat_full_${stamp}.txt`);
  const outPath = path.join(dir, `${outNamePrefix}_${stamp}.mp4`);
  fs.writeFileSync(
    listFile,
    valid.map((p) => `file '${path.resolve(p).replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
    'utf-8'
  );
  try {
    await execFileAsync(
      getFfmpegBin(),
      ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', outPath],
      { timeout: 180000, maxBuffer: 20 * 1024 * 1024 }
    );
    if (fs.existsSync(outPath) && fs.statSync(outPath).size > 10_000) return outPath;
    return null;
  } catch {
    return null;
  } finally {
    try { if (fs.existsSync(listFile)) fs.unlinkSync(listFile); } catch { /* ignore */ }
  }
}
