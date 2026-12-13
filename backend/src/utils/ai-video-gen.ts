import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { globalWorkflowStore } from '../storage/store.js';

export type AIVideoModelId = 'wan2.2' | 'hunyuan1.5' | 'ltx-video' | 'google-flow';

export interface IAIVideoModelSpec {
  id: AIVideoModelId;
  name: string;
  vendor: string;
  githubUrl: string;
  hfModelId: string;
  hfSpaceUrl: string;
  falEndpoint: string;
  tag: string;
}

export const AI_VIDEO_MODELS: Record<AIVideoModelId, IAIVideoModelSpec> = {
  'wan2.2': {
    id: 'wan2.2',
    name: 'Wan 2.2 (MoE A14B / TI2V-5B)',
    vendor: 'Alibaba Wan-Video',
    githubUrl: 'https://github.com/Wan-Video/Wan2.2',
    hfModelId: 'Wan-AI/Wan2.2-T2V-A14B',
    hfSpaceUrl: 'https://huggingface.co/spaces/Wan-AI/Wan2.2-5B',
    falEndpoint: 'https://queue.fal.run/fal-ai/wan/v2.2-a14b/text-to-video',
    tag: '🎬 Điện ảnh cao cấp • Chuyển động mượt',
  },
  'hunyuan1.5': {
    id: 'hunyuan1.5',
    name: 'HunyuanVideo-1.5 (8.3B DiT)',
    vendor: 'Tencent Hunyuan',
    githubUrl: 'https://github.com/Tencent-Hunyuan/HunyuanVideo-1.5',
    hfModelId: 'tencent/HunyuanVideo-1.5',
    hfSpaceUrl: 'https://huggingface.co/spaces/tencent/HunyuanVideo-1.5',
    falEndpoint: 'https://queue.fal.run/fal-ai/hunyuan-video',
    tag: '🎥 Ánh sáng thực tế • Hỗ trợ Trung/Anh',
  },
  'ltx-video': {
    id: 'ltx-video',
    name: 'LTX-Video (Real-Time DiT)',
    vendor: 'Lightricks',
    githubUrl: 'https://github.com/Lightricks/ltx-video',
    hfModelId: 'Lightricks/LTX-Video',
    hfSpaceUrl: 'https://huggingface.co/spaces/Lightricks/LTX-Video-Distilled',
    falEndpoint: 'https://queue.fal.run/fal-ai/ltx-video',
    tag: '⚡ Render siêu nhanh • Hợp TikTok/Reels',
  },
  'google-flow': {
    id: 'google-flow',
    name: 'Google Flow (Veo 3 — Gemini Pro)',
    vendor: 'Google DeepMind',
    githubUrl: 'https://labs.google/fx/tools/flow',
    hfModelId: 'veo-3.0-generate-preview',
    hfSpaceUrl: 'https://labs.google/fx/tools/flow',
    falEndpoint: '',
    tag: '✨ Có âm thanh SFX • Tài khoản thu.dvc75',
  },
};

export interface IGeneratedAIVideoResult {
  ok: boolean;
  model: IAIVideoModelSpec;
  providerUsed: string;
  filePath?: string;
  videoUrl?: string;
  error?: string;
}

function getOutputDir(): string {
  const dir = path.join(globalWorkflowStore.getDataDir(), 'media', 'ai-video');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

async function downloadBinaryToFile(url: string, outPath: string, headers: Record<string, string> = {}): Promise<boolean> {
  const res = await axios.get(url, { responseType: 'arraybuffer', timeout: 120000, headers });
  const buf = Buffer.from(res.data);
  if (buf.length < 10_000) return false;
  fs.writeFileSync(outPath, buf);
  return true;
}

/**
 * Generate a real MP4 video using Wan 2.2, HunyuanVideo-1.5, or LTX-Video.
 * Tries in order:
 *  1. LOCAL_VIDEO_API_URL (if user runs ComfyUI / Diffusers GPU server)
 *  2. HuggingFace Router Inference API (if HF_TOKEN is set — supports Wan2.2 / HunyuanVideo / LTX-Video via fal-ai/replicate providers on HF!)
 *  3. fal.ai Queue API (if FAL_KEY is set)
 *  4. SiliconFlow Video API (if SILICONFLOW_API_KEY is set, for Wan 2.2)
 */
export async function generateOpenSourceAIVideo(options: {
  modelId: AIVideoModelId;
  prompt: string;
  orientation?: 'vertical' | 'horizontal';
}): Promise<IGeneratedAIVideoResult> {
  const spec = AI_VIDEO_MODELS[options.modelId] || AI_VIDEO_MODELS['wan2.2'];
  const creds = globalWorkflowStore.getCredentials() || {};
  const hfToken = String(creds.HF_TOKEN || creds.HUGGINGFACE_TOKEN || process.env.HF_TOKEN || process.env.HUGGINGFACE_TOKEN || '').trim();
  const falKey = String(creds.FAL_KEY || process.env.FAL_KEY || '').trim();
  const siliconKey = String(creds.SILICONFLOW_API_KEY || process.env.SILICONFLOW_API_KEY || '').trim();
  const localApi = String(creds.LOCAL_VIDEO_API_URL || process.env.LOCAL_VIDEO_API_URL || '').replace(/\/+$/, '');

  const isVertical = options.orientation !== 'horizontal';
  const width = isVertical ? 480 : 832;
  const height = isVertical ? 832 : 480;
  const outPath = path.join(getOutputDir(), `${spec.id.replace(/[^a-z0-9]/gi, '_')}_${Date.now()}.mp4`);

  // 1. Local GPU Server (ComfyUI / FastAPI wrapper)
  if (localApi) {
    try {
      const res = await axios.post(
        `${localApi}/generate-video`,
        { model: spec.id, prompt: options.prompt, width, height },
        { responseType: 'arraybuffer', timeout: 180000 }
      );
      if (Buffer.from(res.data).length > 10_000) {
        fs.writeFileSync(outPath, Buffer.from(res.data));
        return { ok: true, model: spec, providerUsed: `Local GPU (${spec.name})`, filePath: outPath };
      }
    } catch {
      // fall through
    }
  }

  // 2. HuggingFace Router Inference API (if HF_TOKEN configured)
  if (hfToken && spec.id !== 'google-flow') {
    const hfRouterUrls = [
      `https://router.huggingface.co/hf-inference/models/${spec.hfModelId}`,
      `https://router.huggingface.co/fal-ai/fal-ai/${spec.id === 'wan2.2' ? 'wan/v2.2-a14b/text-to-video' : spec.id === 'hunyuan1.5' ? 'hunyuan-video' : 'ltx-video'}`,
    ];
    for (const u of hfRouterUrls) {
      try {
        const res = await axios.post(
          u,
          { inputs: options.prompt, prompt: options.prompt, parameters: { width, height } },
          {
            headers: { Authorization: `Bearer ${hfToken}`, 'Content-Type': 'application/json' },
            responseType: 'arraybuffer',
            timeout: 150000,
          }
        );
        const ct = String(res.headers['content-type'] || '');
        if (ct.includes('video') || Buffer.from(res.data).length > 50_000) {
          fs.writeFileSync(outPath, Buffer.from(res.data));
          return { ok: true, model: spec, providerUsed: `HuggingFace Router (${spec.name})`, filePath: outPath };
        }
        const parsed = JSON.parse(Buffer.from(res.data).toString('utf8'));
        const vidUrl = parsed?.video?.url || parsed?.url || '';
        if (vidUrl && (await downloadBinaryToFile(vidUrl, outPath))) {
          return { ok: true, model: spec, providerUsed: `HuggingFace Router (${spec.name})`, filePath: outPath, videoUrl: vidUrl };
        }
      } catch {
        // try next endpoint
      }
    }
  }

  // 3. fal.ai API (if FAL_KEY configured)
  if (falKey && spec.falEndpoint) {
    try {
      const submit = await axios.post(
        spec.falEndpoint,
        { prompt: options.prompt, aspect_ratio: isVertical ? '9:16' : '16:9' },
        { headers: { Authorization: `Key ${falKey}`, 'Content-Type': 'application/json' }, timeout: 30000 }
      );
      const statusUrl = String(submit.data?.status_url || '');
      const responseUrl = String(submit.data?.response_url || '');
      let videoUrl = String(submit.data?.video?.url || '');

      if (!videoUrl && statusUrl && responseUrl) {
        const deadline = Date.now() + 150_000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 4000));
          const st = await axios.get(statusUrl, { headers: { Authorization: `Key ${falKey}` }, timeout: 15000 });
          if (st.data?.status === 'COMPLETED') {
            const finalRes = await axios.get(responseUrl, { headers: { Authorization: `Key ${falKey}` }, timeout: 20000 });
            videoUrl = String(finalRes.data?.video?.url || '');
            break;
          }
          if (st.data?.status === 'FAILED') break;
        }
      }
      if (videoUrl && (await downloadBinaryToFile(videoUrl, outPath))) {
        return { ok: true, model: spec, providerUsed: `fal.ai (${spec.name})`, filePath: outPath, videoUrl };
      }
    } catch {
      // fall through
    }
  }

  // 4. SiliconFlow (Wan 2.2)
  if (siliconKey && spec.id === 'wan2.2') {
    try {
      const submit = await axios.post(
        'https://api.siliconflow.cn/v1/video/submit',
        { model: 'Wan-AI/Wan2.2-T2V-A14B', prompt: options.prompt, image_size: isVertical ? '720x1280' : '1280x720' },
        { headers: { Authorization: `Bearer ${siliconKey}`, 'Content-Type': 'application/json' }, timeout: 30000 }
      );
      const reqId = String(submit.data?.requestId || '');
      if (reqId) {
        const deadline = Date.now() + 150_000;
        while (Date.now() < deadline) {
          await new Promise((r) => setTimeout(r, 5000));
          const st = await axios.post(
            'https://api.siliconflow.cn/v1/video/status',
            { requestId: reqId },
            { headers: { Authorization: `Bearer ${siliconKey}`, 'Content-Type': 'application/json' }, timeout: 15000 }
          );
          const url = String(st.data?.results?.videos?.[0]?.url || '');
          if (url && (await downloadBinaryToFile(url, outPath))) {
            return { ok: true, model: spec, providerUsed: `SiliconFlow (${spec.name})`, filePath: outPath, videoUrl: url };
          }
          if (st.data?.status === 'Failed') break;
        }
      }
    } catch {
      // fall through
    }
  }

  return {
    ok: false,
    model: spec,
    providerUsed: 'prompt-ready',
    error: `Chưa có HF_TOKEN / FAL_KEY (hoặc LOCAL_VIDEO_API_URL) để render trực tiếp ${spec.name} từ Render Cloud. Bạn có thể bấm mở miễn phí trên HuggingFace Space hoặc thêm HF_TOKEN miễn phí vào Render Environment.`,
  };
}
