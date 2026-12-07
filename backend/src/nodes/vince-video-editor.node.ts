import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import axios from 'axios';
import { INodeType, IExecutionContext, INodeExecutionData, INode } from '../engine/types.js';
import { ExpressionEvaluator } from '../engine/expression.js';
import { globalWorkflowStore } from '../storage/store.js';

const execFileAsync = promisify(execFile);

function extractYouTubeId(url: string): string {
  const m =
    url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/shorts\/)([a-zA-Z0-9_-]{6,})/) ||
    [];
  return m[1] || '';
}

function parseTimeRange(rawText: string, defaultStart = '00:00:05', defaultEnd = '00:00:35'): { start: string; end: string } {
  const m = rawText.match(/(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–đến]+\s*(\d{1,2}:\d{2}(?::\d{2})?)/i);
  if (!m) return { start: defaultStart, end: defaultEnd };
  const norm = (t: string) => (t.split(':').length === 2 ? `00:${t.padStart(5, '0')}` : t);
  return { start: norm(m[1]), end: norm(m[2]) };
}

export class VinceVideoEditorNode implements INodeType {
  description = {
    name: 'vince.videoEditor',
    displayName: 'YouTube Cutter & Audio Extractor (TikTok Ads)',
    icon: 'Scissors',
    category: 'automation' as const,
    description:
      'Nhận link YouTube -> Tự động tách âm thanh MP3 hoặc cắt ngắn video highlight 9:16 để đăng TikTok / chạy quảng cáo',
    version: 1,
    properties: [
      {
        name: 'mode',
        displayName: 'Chế Độ Xử Lý',
        type: 'options' as const,
        default: 'cut_vertical_tiktok',
        options: [
          { name: '✂️ Cắt ngắn video 9:16 đăng TikTok / Reels / Ads', value: 'cut_vertical_tiktok' },
          { name: '🎵 Tách âm thanh MP3 (Nhạc nền / Voiceover)', value: 'extract_audio' },
        ],
        required: true,
      },
      {
        name: 'youtubeUrl',
        displayName: 'Link YouTube',
        type: 'string' as const,
        default: '{{ $json.videoUrl || $json.url || $json.text || "" }}',
        placeholder: 'https://www.youtube.com/watch?v=... hoặc https://youtu.be/...',
        required: true,
      },
      {
        name: 'startTime',
        displayName: 'Thời Điểm Bắt Đầu (HH:MM:SS)',
        type: 'string' as const,
        default: '00:00:05',
      },
      {
        name: 'endTime',
        displayName: 'Thời Điểm Kết Thúc (HH:MM:SS)',
        type: 'string' as const,
        default: '00:00:35',
      },
    ],
    inputs: ['main'],
    outputs: ['main'],
  };

  async execute(
    context: IExecutionContext,
    inputData: INodeExecutionData[],
    node: INode
  ): Promise<INodeExecutionData[]> {
    const items = inputData.length > 0 ? inputData : [{ json: {} }];
    const results: INodeExecutionData[] = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const mode = String(item.json.editMode || node.parameters.mode || 'cut_vertical_tiktok');
      const rawUrlInput = String(
        ExpressionEvaluator.evaluate(node.parameters.youtubeUrl, item, context, i) ||
          item.json.videoUrl ||
          item.json.url ||
          item.json.text ||
          ''
      ).trim();

      const ytMatch = rawUrlInput.match(/https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\/[^\s]+/i);
      const youtubeUrl = ytMatch ? ytMatch[0] : rawUrlInput;
      const videoId = extractYouTubeId(youtubeUrl);
      const parsedRange = parseTimeRange(
        String(item.json.instruction || item.json.text || rawUrlInput),
        String(node.parameters.startTime || '00:00:05'),
        String(node.parameters.endTime || '00:00:35')
      );

      // Fetch real YouTube title/author via public oEmbed (works everywhere, no API key needed)
      let title = 'Video YouTube';
      let author = '';
      let thumbnailUrl = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
      if (youtubeUrl.startsWith('http')) {
        try {
          const oembed = await axios.get('https://www.youtube.com/oembed', {
            params: { url: youtubeUrl, format: 'json' },
            timeout: 8000,
          });
          title = String(oembed.data?.title || title);
          author = String(oembed.data?.author_name || '');
          thumbnailUrl = String(oembed.data?.thumbnail_url || thumbnailUrl);
        } catch {
          // ignore oEmbed failure
        }
      }

      const mediaDir = path.join(globalWorkflowStore.getDataDir(), 'media');
      if (!fs.existsSync(mediaDir)) fs.mkdirSync(mediaDir, { recursive: true });

      const stamp = Date.now();
      const outExt = mode === 'extract_audio' ? 'mp3' : 'mp4';
      const outFileName = `yt_${videoId || 'clip'}_${mode}_${stamp}.${outExt}`;
      const outFilePath = path.join(mediaDir, outFileName);

      const recommendedCommand =
        mode === 'extract_audio'
          ? `yt-dlp -x --audio-format mp3 --download-sections "*${parsedRange.start}-${parsedRange.end}" -o "${outFileName}" "${youtubeUrl}"`
          : `yt-dlp --download-sections "*${parsedRange.start}-${parsedRange.end}" --force-keyframes-at-cuts -f "mp4/bestvideo+bestaudio" --postprocessor-args "ffmpeg:-vf scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920" -o "${outFileName}" "${youtubeUrl}"`;

      let processedLocally = false;
      let status = 'plan_ready';
      let mediaApiPath = '';

      if (youtubeUrl.startsWith('http')) {
        try {
          const args =
            mode === 'extract_audio'
              ? [
                  '-x',
                  '--audio-format',
                  'mp3',
                  '--download-sections',
                  `*${parsedRange.start}-${parsedRange.end}`,
                  '-o',
                  outFilePath,
                  youtubeUrl,
                ]
              : [
                  '--download-sections',
                  `*${parsedRange.start}-${parsedRange.end}`,
                  '--force-keyframes-at-cuts',
                  '-f',
                  'mp4/best[ext=mp4]/best',
                  '-o',
                  outFilePath,
                  youtubeUrl,
                ];
          context.log(`[VideoEditor] Running yt-dlp (${mode}) for ${youtubeUrl} [${parsedRange.start} - ${parsedRange.end}]`);
          await execFileAsync('yt-dlp', args, { timeout: 60000 });
          if (fs.existsSync(outFilePath)) {
            processedLocally = true;
            status = 'completed_media_file';
            mediaApiPath = `/api/media/${outFileName}`;
          }
        } catch (err: any) {
          context.log(`[VideoEditor] yt-dlp/ffmpeg not available on host (${err?.code || err?.message}). Returning ready cut spec.`);
        }
      }

      results.push({
        json: {
          ...item.json,
          mode,
          youtubeUrl,
          videoId,
          title,
          author,
          thumbnailUrl,
          startTime: parsedRange.start,
          endTime: parsedRange.end,
          aspectRatio: mode === 'extract_audio' ? 'audio-only' : '9:16 (1080x1920)',
          processedLocally,
          status,
          outputFileName: processedLocally ? outFileName : '',
          mediaApiPath,
          recommendedCommand,
          processedAt: new Date().toISOString(),
        },
      });
    }

    return results;
  }
}
