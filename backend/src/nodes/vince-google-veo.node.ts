import axios from 'axios';
import { INodeType, IExecutionContext, INodeExecutionData, INode } from '../engine/types.js';
import { ExpressionEvaluator } from '../engine/expression.js';
import { globalAccountsStore } from '../storage/accounts-store.js';
import { generateOpenSourceAIVideo, AIVideoModelId } from '../utils/ai-video-gen.js';

export class VinceGoogleVeoNode implements INodeType {
  description = {
    name: 'vince.googleVeo',
    displayName: 'Google Veo AI Video (Google Studio Pro)',
    icon: 'Video',
    category: 'ai' as const,
    description:
      'Tạo video AI quảng cáo & giải trí bằng Google Veo 2 / Veo 3 thông qua tài khoản chính Google Studio Pro (OAuth) hoặc Google AI Studio Key',
    version: 1,
    properties: [
      {
        name: 'mode',
        displayName: 'Mục Đích Video',
        type: 'options' as const,
        default: 'ad_video',
        options: [
          { name: 'Video Quảng Cáo / Chạy Ads (9:16 Chốt Đơn)', value: 'ad_video' },
          { name: 'Video AI Giải Trí Viral (TikTok / Reels / Shorts)', value: 'entertainment_video' },
          { name: 'Showcase Sản Phẩm Shopee / TikTok Shop', value: 'product_showcase' },
        ],
        required: true,
      },
      {
        name: 'model',
        displayName: 'Model Tạo Video AI',
        type: 'options' as const,
        default: 'wan2.2',
        options: [
          { name: '🎬 Wan 2.2 (Alibaba MoE A14B — Điện Ảnh)', value: 'wan2.2' },
          { name: '🎥 HunyuanVideo-1.5 (Tencent 8.3B — Thực Tế)', value: 'hunyuan1.5' },
          { name: '⚡ LTX-Video (Lightricks — Render Siêu Nhanh)', value: 'ltx-video' },
          { name: '✨ Google Veo 3 (Google Flow / Studio Pro — Có Âm Thanh)', value: 'veo-3.0-generate-preview' },
          { name: 'Google Veo 2 (Ổn Định)', value: 'veo-2.0-generate-001' },
        ],
        required: true,
      },
      {
        name: 'aspectRatio',
        displayName: 'Tỷ Lệ Khung Hình',
        type: 'options' as const,
        default: '9:16',
        options: [
          { name: '9:16 Dọc (TikTok / Reels / YouTube Shorts)', value: '9:16' },
          { name: '16:9 Ngang (YouTube / TVC)', value: '16:9' },
          { name: '1:1 Vuông (Facebook Feed Ads)', value: '1:1' },
        ],
        required: true,
      },
      {
        name: 'durationSeconds',
        displayName: 'Thời Lượng (Giây)',
        type: 'number' as const,
        default: 8,
      },
      {
        name: 'prompt',
        displayName: 'Prompt Tạo Video (Tiếng Anh hoặc Tiếng Việt)',
        type: 'string' as const,
        default: '{{ $json.videoPrompt || $json.aiResponse || $json.text || "Cinematic product commercial video, 4K, studio lighting" }}',
        required: true,
      },
      {
        name: 'apiKey',
        displayName: 'Google Studio Pro OAuth Token (ya29...) hoặc AI Studio Key (để trống tự lấy từ Kho Tài Khoản)',
        type: 'string' as const,
        default: '',
        placeholder: 'ya29.... hoặc AIza...',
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
      const mode = String(node.parameters.mode || 'ad_video');
      const model = String(node.parameters.model || 'veo-3.0-generate-preview');
      const aspectRatio = String(node.parameters.aspectRatio || '9:16');
      const durationSeconds = Number(node.parameters.durationSeconds || 8);

      const evaluatedPrompt = String(
        ExpressionEvaluator.evaluate(node.parameters.prompt, item, context, i) ||
          item.json.videoPrompt ||
          item.json.aiResponse ||
          item.json.text ||
          'Cinematic viral commercial video, 4K, vibrant studio lighting'
      ).trim();

      // Open-source Video Models: Wan 2.2, HunyuanVideo-1.5, LTX-Video
      if (model === 'wan2.2' || model === 'hunyuan1.5' || model === 'ltx-video') {
        const gen = await generateOpenSourceAIVideo({
          modelId: model as AIVideoModelId,
          prompt: evaluatedPrompt,
          orientation: aspectRatio === '16:9' ? 'horizontal' : 'vertical',
        });
        results.push({
          json: {
            ...item.json,
            mode,
            model: gen.model.name,
            modelId: model,
            githubUrl: gen.model.githubUrl,
            hfSpaceUrl: gen.model.hfSpaceUrl,
            aspectRatio,
            prompt: evaluatedPrompt,
            status: gen.ok ? 'completed' : 'ready_on_hf_space',
            providerUsed: gen.providerUsed,
            filePath: gen.filePath || '',
            videoUrl: gen.videoUrl || gen.model.hfSpaceUrl,
            note: gen.ok ? `Đã render video bằng ${gen.providerUsed}` : gen.error,
            createdAt: new Date().toISOString(),
          },
        });
        continue;
      }

      const googleAccount = globalAccountsStore.getDefaultByPlatform('google');
      const rawAuth = String(
        node.parameters.apiKey ||
          googleAccount?.token ||
          context.credentials?.GOOGLE_STUDIO_PRO_TOKEN ||
          context.credentials?.GEMINI_API_KEY ||
          process.env.GOOGLE_STUDIO_PRO_TOKEN ||
          process.env.GEMINI_API_KEY ||
          ''
      ).trim();

      const isOAuth = rawAuth.startsWith('ya29.');
      const hasApiKey = rawAuth.startsWith('AIza');
      const studioDirectUrl = 'https://aistudio.google.com/generate-video';
      const flowDirectUrl = 'https://labs.google/fx/tools/flow';

      let status = 'ready_in_google_studio_pro';
      let operationName = '';
      let videoUrl = '';
      let apiNote =
        'Đã chuẩn hóa kịch bản & prompt cho Google Veo 3 (Google Studio Pro). Gắn Google OAuth Token (ya29...) hoặc Google AI Studio Key trong mục Tài khoản để tự render API, hoặc dán prompt trực tiếp vào Google AI Studio / Flow.';

      if (isOAuth || hasApiKey) {
        try {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:predictLongRunning${
            hasApiKey ? `?key=${encodeURIComponent(rawAuth)}` : ''
          }`;
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (isOAuth) headers.Authorization = `Bearer ${rawAuth}`;

          context.log(`[GoogleVeo] Calling ${model} (${aspectRatio}, ${durationSeconds}s) via ${isOAuth ? 'Google Studio Pro OAuth' : 'AI Studio Key'}...`);
          const resp = await axios.post(
            endpoint,
            {
              instances: [{ prompt: evaluatedPrompt }],
              parameters: {
                aspectRatio,
                durationSeconds: Math.min(Math.max(durationSeconds, 5), 8),
                personGeneration: 'allow_adult',
              },
            },
            { headers, timeout: 25000 }
          );

          operationName = String(resp.data?.name || '');
          status = operationName ? 'rendering_in_google_veo' : 'submitted_to_google_veo';
          apiNote = `Google Veo (${model}) đã tiếp nhận lệnh render thành công! Operation: ${operationName}`;

          // Quick poll once after 4s in case fast preview finishes
          if (operationName) {
            const opUrl = `https://generativelanguage.googleapis.com/v1beta/${operationName}${
              hasApiKey ? `?key=${encodeURIComponent(rawAuth)}` : ''
            }`;
            try {
              const pollRes = await axios.get(opUrl, { headers, timeout: 10000 });
              const uri =
                pollRes.data?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri ||
                pollRes.data?.response?.predictions?.[0]?.videoUri ||
                '';
              if (uri) {
                videoUrl = String(uri);
                status = 'completed';
                apiNote = 'Video AI từ Google Veo đã render xong!';
              }
            } catch {
              // Still rendering asynchronously
            }
          }
        } catch (err: any) {
          const errMsg = err?.response?.data?.error?.message || err?.message || 'Google Veo API error';
          context.log(`[GoogleVeo] API notice: ${errMsg}`);
          status = 'prompt_ready_fallback';
          apiNote = `Google Veo API phản hồi: "${errMsg}". Prompt chuẩn điện ảnh đã sẵn sàng để bạn bấm 1 chạm chạy trực tiếp trên tài khoản Google Studio Pro (${studioDirectUrl}).`;
        }
      }

      results.push({
        json: {
          ...item.json,
          videoEngine: 'Google Veo (Google Studio Pro)',
          model,
          mode,
          aspectRatio,
          durationSeconds,
          videoPrompt: evaluatedPrompt,
          status,
          operationName,
          videoUrl,
          studioDirectUrl,
          flowDirectUrl,
          apiNote,
          generatedAt: new Date().toISOString(),
        },
      });
    }

    return results;
  }
}
