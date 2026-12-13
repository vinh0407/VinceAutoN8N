import { INodeType, IExecutionContext, INodeExecutionData, INode } from '../engine/types.js';
import { ExpressionEvaluator } from '../engine/expression.js';
import {
  detectVideoPlatform,
  downloadVideoNoWatermark,
  extractAudioFromVideo,
  transcribeAudioToText,
  rewriteScriptWithAI,
  synthesizeVietnameseSpeech,
  renderFinalVideos,
  VideoOrientation,
  VideoTargetPlatform,
} from '../utils/video-pipeline.js';

export class VinceVideoEditorNode implements INodeType {
  description = {
    name: 'vince.videoEditor',
    displayName: 'Studio Video Đa Nền Tảng (Tải Không Logo • Tách Audio • Vietsub • Lồng Tiếng • Cắt Clip)',
    icon: 'Scissors',
    category: 'automation' as const,
    description:
      'Tải video không logo (YouTube/Facebook/Douyin/TikTok/phimai.upco.vn) -> Tách âm thanh -> Chuyển âm thanh thành văn bản -> AI sửa văn bản -> Lồng tiếng Việt -> Cắt nhiều clip nhỏ + Vietsub (Ngang 16:9 / Dọc 9:16)',
    version: 2,
    properties: [
      {
        name: 'mode',
        displayName: 'Chế Độ Xử Lý',
        type: 'options' as const,
        default: 'full_pipeline',
        options: [
          { name: '🚀 Full Pipeline (Tải -> Tách -> STT -> Sửa -> TTS -> Cắt + Vietsub)', value: 'full_pipeline' },
          { name: '⬇️ Chỉ Tải Video Không Logo', value: 'download_only' },
          { name: '🎵 Tách Âm Thanh + Chuyển Thành Văn Bản (STT)', value: 'extract_and_stt' },
          { name: '✂️ Cắt Ngắn & Xuất Video (Ngang / Dọc + Vietsub)', value: 'cut_vertical_tiktok' },
          { name: '🎵 Tách Âm Thanh MP3', value: 'extract_audio' },
        ],
        required: true,
      },
      {
        name: 'videoUrl',
        displayName: 'Link Video (YouTube / Facebook / Douyin / TikTok / phimai.upco.vn)',
        type: 'string' as const,
        default: '{{ $json.videoUrl || $json.url || $json.text || "" }}',
        placeholder: 'https://www.tiktok.com/... hoặc https://youtu.be/... hoặc https://phimai.upco.vn/...',
        required: true,
      },
      {
        name: 'targetPlatform',
        displayName: 'Nền Tảng Đăng Video',
        type: 'options' as const,
        default: 'tiktok',
        options: [
          { name: 'TikTok / YT Reels / Douyin', value: 'tiktok' },
          { name: 'YouTube', value: 'youtube' },
          { name: 'Facebook Reels / Video', value: 'facebook' },
          { name: 'Douyin', value: 'douyin' },
        ],
      },
      {
        name: 'orientation',
        displayName: 'Khung Hình Video',
        type: 'options' as const,
        default: 'vertical',
        options: [
          { name: '📱 Dọc 9:16 (TikTok / YT Shorts / Reels)', value: 'vertical' },
          { name: '🖥️ Ngang 16:9 (YouTube / Facebook)', value: 'horizontal' },
        ],
      },
      {
        name: 'splitSeconds',
        displayName: 'Cắt Thành Nhiều Video Nhỏ (giây/clip, 0 = giữ nguyên)',
        type: 'number' as const,
        default: 45,
      },
      {
        name: 'rewriteInstruction',
        displayName: 'Yêu Cầu Sửa Văn Bản / Dịch Việt Hóa',
        type: 'string' as const,
        default: 'Dịch sang tiếng Việt tự nhiên, viết lại cuốn hút cho TikTok/Reels, bỏ từ thừa.',
      },
      {
        name: 'ttsEngine',
        displayName: 'Engine Giọng Đọc AI Tiếng Việt',
        type: 'options' as const,
        default: 'auto',
        options: [
          { name: '⚡ Tự động (KorvaTTS → VieNeu-TTS → Cloud)', value: 'auto' },
          { name: '🎙️ KorvaTTS (ONNX 44.1kHz — Code-switching Việt/Anh)', value: 'korvatts' },
          { name: '🦜 VieNeu-TTS (v3 Turbo / v4 API — 48kHz)', value: 'vieneu' },
          { name: '☁️ Cloud TTS (Render 24/7)', value: 'google' },
        ],
      },
      {
        name: 'ttsVoice',
        displayName: 'Giọng Đọc (KorvaTTS: khanh_vy, ngoc_huyen, bao_kim, hoang_nam, quang_huy...)',
        type: 'string' as const,
        default: 'khanh_vy',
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
      const mode = String(item.json.editMode || node.parameters.mode || 'full_pipeline');
      const rawInput = String(
        ExpressionEvaluator.evaluate(node.parameters.videoUrl || node.parameters.youtubeUrl, item, context, i) ||
          item.json.videoUrl ||
          item.json.url ||
          item.json.text ||
          ''
      ).trim();

      const urlMatch = rawInput.match(/https?:\/\/[^\s]+/i);
      const videoUrl = urlMatch ? urlMatch[0] : rawInput;
      const sourcePlatform = detectVideoPlatform(videoUrl);
      const targetPlatform = (String(item.json.targetPlatform || node.parameters.targetPlatform || 'tiktok') as VideoTargetPlatform);
      const orientation = (String(item.json.orientation || node.parameters.orientation || 'vertical') as VideoOrientation);
      const splitSeconds = Number(item.json.splitSeconds ?? node.parameters.splitSeconds ?? 45);
      const rewriteInstruction = String(item.json.rewriteInstruction || node.parameters.rewriteInstruction || '');

      if (!videoUrl.startsWith('http')) {
        results.push({
          json: {
            ...item.json,
            status: 'missing_url',
            error: 'Chưa có link video hợp lệ (YouTube / Facebook / Douyin / TikTok / phimai.upco.vn).',
          },
        });
        continue;
      }

      context.log(`[VideoPipeline] 1/6 Đang tải video không logo từ ${sourcePlatform}: ${videoUrl}`);
      const downloaded = await downloadVideoNoWatermark(videoUrl);

      if (mode === 'download_only') {
        results.push({
          json: {
            ...item.json,
            status: 'downloaded_no_watermark',
            sourcePlatform,
            videoUrl,
            title: downloaded.title,
            durationSec: downloaded.durationSec,
            filePath: downloaded.filePath,
            fileName: downloaded.fileName,
            mediaApiPath: `/api/media/pipeline/${downloaded.fileName}`,
            watermarkFree: true,
          },
        });
        continue;
      }

      context.log('[VideoPipeline] 2/6 Đang tách âm thanh MP3...');
      const { audioPath, audioFileName } = await extractAudioFromVideo(downloaded.filePath);

      if (mode === 'extract_audio') {
        results.push({
          json: {
            ...item.json,
            status: 'audio_extracted',
            sourcePlatform,
            videoUrl,
            title: downloaded.title,
            audioPath,
            audioFileName,
            mediaApiPath: `/api/media/pipeline/${audioFileName}`,
          },
        });
        continue;
      }

      context.log('[VideoPipeline] 3/6 Đang chuyển âm thanh thành văn bản (Whisper ASR)...');
      const stt = await transcribeAudioToText(audioPath);

      if (mode === 'extract_and_stt') {
        results.push({
          json: {
            ...item.json,
            status: 'transcribed',
            sourcePlatform,
            videoUrl,
            title: downloaded.title,
            audioFileName,
            transcript: stt.text,
            sttEngine: stt.engine,
          },
        });
        continue;
      }

      context.log('[VideoPipeline] 4/6 Đang sửa đổi văn bản / Việt hóa bằng AI...');
      const rewrittenScript = await rewriteScriptWithAI(stt.text, rewriteInstruction || undefined);

      context.log('[VideoPipeline] 5/6 Đang chuyển văn bản thành âm thanh lồng tiếng Việt (KorvaTTS / VieNeu-TTS)...');
      const ttsEngine = (String(item.json.ttsEngine || node.parameters.ttsEngine || 'auto') as any);
      const ttsVoice = String(item.json.ttsVoice || node.parameters.ttsVoice || 'khanh_vy');
      const tts = await synthesizeVietnameseSpeech(rewrittenScript, { engine: ttsEngine, voice: ttsVoice });

      context.log(`[VideoPipeline] 6/6 Đang ghép giọng + Vietsub + cắt clip (${orientation} / ${targetPlatform})...`);
      const parts = await renderFinalVideos({
        sourceVideoPath: downloaded.filePath,
        voiceAudioPath: tts.voicePath,
        vietsubText: rewrittenScript,
        orientation,
        targetPlatform,
        splitSeconds,
      });

      results.push({
        json: {
          ...item.json,
          status: 'completed_full_pipeline',
          sourcePlatform,
          targetPlatform,
          orientation,
          videoUrl,
          title: downloaded.title,
          durationSec: downloaded.durationSec,
          audioFileName,
          transcript: stt.text,
          rewrittenScript,
          voiceFileName: tts.voiceFileName,
          ttsEngine: tts.engine,
          partsCount: parts.length,
          parts: parts.map((p) => ({
            ...p,
            mediaApiPath: `/api/media/pipeline/${p.fileName}`,
          })),
          processedAt: new Date().toISOString(),
        },
      });
    }

    return results;
  }
}
