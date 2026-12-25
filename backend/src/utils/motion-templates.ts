import fs from 'fs';
import path from 'path';
import { getMediaWorkDir, replaceAudioBrandSignature } from './video-pipeline.js';

export interface IMotionRenderSpec {
  id: string;
  brandName: string;
  title: string;
  subtitle?: string;
  orientation: 'vertical' | 'horizontal';
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  hashtags: string[];
  remotionSpecPath: string;
  hyperframesHtmlPath: string;
}

/**
 * Generates ready-to-render Remotion composition metadata + HyperFrames HTML/CSS motion graphics
 * overlay for ChinaVideo (@chinavietsub_bot) — completing the 5/5 video editing stack:
 *   yt-dlp (download) + Whisper (subtitles) + FFmpeg (cut/export) + Remotion (compose) + HyperFrames (motion graphics)
 */
export function generateChinaVideoMotionAssets(opts: {
  id: string;
  title: string;
  subtitle?: string;
  orientation?: 'vertical' | 'horizontal';
  durationSec?: number;
  brandName?: string;
  hashtags?: string[];
}): IMotionRenderSpec {
  const orientation = opts.orientation || 'vertical';
  const width = orientation === 'vertical' ? 1080 : 1920;
  const height = orientation === 'vertical' ? 1920 : 1080;
  const fps = 30;
  const durationSec = Math.max(3, Math.round(opts.durationSec || 60));
  const brandName = opts.brandName || 'Tiểu Vinh review';
  const cleanTitle = replaceAudioBrandSignature(opts.title || brandName).slice(0, 110);
  const hashtags = opts.hashtags?.length ? opts.hashtags : ['#xuhuong', '#videoAI', '#tieuvinhreview'];

  const workDir = path.join(getMediaWorkDir(), 'motion');
  if (!fs.existsSync(workDir)) fs.mkdirSync(workDir, { recursive: true });

  // 1. Remotion composition spec (compatible with remotion-dev/remotion render props)
  const remotionSpecPath = path.join(workDir, `remotion_${opts.id}.json`);
  const remotionSpec = {
    compositionId: orientation === 'vertical' ? 'ChinaVideoVertical' : 'ChinaVideoHorizontal',
    width,
    height,
    fps,
    durationInFrames: durationSec * fps,
    props: {
      brandName,
      title: cleanTitle,
      subtitle: opts.subtitle || '',
      hashtags,
      lowerThird: { text: brandName, style: 'pill-dark' },
      outro: { durationSec: 3, cta: 'Link ưu đãi ở phần bình luận bên dưới' },
    },
    tools: ['yt-dlp', 'whisper', 'ffmpeg', 'remotion', 'hyperframes'],
  };
  fs.writeFileSync(remotionSpecPath, JSON.stringify(remotionSpec, null, 2), 'utf-8');

  // 2. HyperFrames animated HTML/CSS motion-graphics composition (for `npx hyperframes render`)
  const hyperframesHtmlPath = path.join(workDir, `hyperframes_${opts.id}.html`);
  const escapeHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(cleanTitle)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      width: ${width}px;
      height: ${height}px;
      overflow: hidden;
      background: transparent;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #fff;
      position: relative;
    }
    .brand-pill {
      position: absolute;
      top: ${orientation === 'vertical' ? '72px' : '40px'};
      left: ${orientation === 'vertical' ? '48px' : '48px'};
      padding: 12px 26px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.78);
      border: 2px solid rgba(244, 63, 94, 0.85);
      font-size: ${orientation === 'vertical' ? '30px' : '24px'};
      font-weight: 700;
      letter-spacing: 0.3px;
      animation: slideIn 0.6s cubic-bezier(0.22, 1, 0.36, 1) forwards;
    }
    .title-card {
      position: absolute;
      left: 48px;
      right: 48px;
      bottom: ${orientation === 'vertical' ? '260px' : '110px'};
      padding: 28px 34px;
      border-radius: 24px;
      background: linear-gradient(135deg, rgba(15, 23, 42, 0.88), rgba(30, 41, 59, 0.78));
      border-left: 8px solid #f43f5e;
      animation: fadeUp 0.7s ease-out forwards;
    }
    .title-card h1 {
      font-size: ${orientation === 'vertical' ? '46px' : '40px'};
      line-height: 1.25;
      margin-bottom: 14px;
    }
    .tags {
      font-size: ${orientation === 'vertical' ? '28px' : '22px'};
      color: #38bdf8;
      font-weight: 600;
    }
    @keyframes slideIn {
      from { transform: translateX(-40px); opacity: 0; }
      to { transform: translateX(0); opacity: 1; }
    }
    @keyframes fadeUp {
      from { transform: translateY(36px); opacity: 0; }
      to { transform: translateY(0); opacity: 1; }
    }
  </style>
</head>
<body data-composition="hyperframes" data-width="${width}" data-height="${height}" data-fps="${fps}" data-duration="${durationSec}">
  <div class="brand-pill">${escapeHtml(brandName)}</div>
  <div class="title-card">
    <h1>${escapeHtml(cleanTitle)}</h1>
    <div class="tags">${escapeHtml(hashtags.join(' '))}</div>
  </div>
</body>
</html>`;
  fs.writeFileSync(hyperframesHtmlPath, html, 'utf-8');

  return {
    id: opts.id,
    brandName,
    title: cleanTitle,
    subtitle: opts.subtitle,
    orientation,
    durationSec,
    width,
    height,
    fps,
    hashtags,
    remotionSpecPath,
    hyperframesHtmlPath,
  };
}

export const CHINA_VIDEO_TOOL_STACK = [
  { id: 'yt-dlp', role: 'Tải video không logo', status: 'active' },
  { id: 'whisper', role: 'Tạo phụ đề & chuyển giọng nói thành văn bản', status: 'active' },
  { id: 'ffmpeg', role: 'Cắt, ghép, làm mờ & xuất MP4', status: 'active' },
  { id: 'remotion', role: 'Dựng video (composition JSON/React)', status: 'integrated' },
  { id: 'hyperframes', role: 'Đồ họa động HTML/CSS overlay (title + lower-third)', status: 'integrated' },
] as const;
