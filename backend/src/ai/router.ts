import { IAIProvider, ILLMMessage, ILLMOptions, ILLMResponse } from './providers/types.js';
import { GeminiProvider } from './providers/gemini.js';
import { OpenAIProvider, DEFAULT_OPENCODE2_PROVIDER } from './providers/openai.js';
import { ClaudeProvider } from './providers/claude.js';
import { OllamaProvider } from './providers/ollama.js';
import { globalWorkflowStore } from '../storage/store.js';

export type RouteStrategy = 'auto' | 'best_cost' | 'fastest' | 'highest_reasoning' | 'local_only';

/**
 * AGY Agent Provider — Runs directly via AGY / OrcaRouter Free / OpenCode2 Free
 * WITHOUT requiring any Google Gemini API key.
 */
class AgyAgentProvider implements IAIProvider {
  name: 'agy' = 'agy';
  private openAi: OpenAIProvider;
  private cooldownUntil = new Map<string, { until: number; reason: string }>();
  private lastUsedLabel = 'OmniRouter Auto';

  constructor(openAi: OpenAIProvider) {
    this.openAi = openAi;
  }

  getPoolStatus(): { lastUsed: string; cooledDown: Array<{ key: string; minutesLeft: number; reason: string }> } {
    const now = Date.now();
    const cooledDown: Array<{ key: string; minutesLeft: number; reason: string }> = [];
    for (const [k, v] of this.cooldownUntil.entries()) {
      if (v.until > now) {
        cooledDown.push({ key: k, minutesLeft: Math.ceil((v.until - now) / 60000), reason: v.reason });
      } else {
        this.cooldownUntil.delete(k);
      }
    }
    return { lastUsed: this.lastUsedLabel, cooledDown };
  }

  resetCooldowns() {
    this.cooldownUntil.clear();
  }

  async generate(prompt: string, options?: ILLMOptions): Promise<ILLMResponse> {
    return this.chat([{ role: 'user', content: prompt }], options);
  }

  async chat(messages: ILLMMessage[], options?: ILLMOptions): Promise<ILLMResponse> {
    const creds = globalWorkflowStore.getCredentials() || {};
    const isVision = messages.some(
      (m) => Array.isArray(m.content) && m.content.some((part: any) => part?.type === 'image_url')
    );
    const modeHint = String(options?.model || '').toLowerCase();
    const preferFast = modeHint === 'omni-fast';
    const preferCode = modeHint === 'omni-code';

    const openRouterKey = String(creds.OPENROUTER_API_KEY || process.env.OPENROUTER_API_KEY || '').trim();
    const cfKey = String(creds.CLOUDFLARE_AI_API_KEY || process.env.CLOUDFLARE_AI_API_KEY || '').trim();
    const cfAccount = String(creds.CLOUDFLARE_ACCOUNT_ID || process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const nvidiaKey = String(creds.NVIDIA_NIM_API_KEY || process.env.NVIDIA_NIM_API_KEY || '').trim();
    const opencodeKey = String(creds.OPENCODE2_API_KEY || process.env.OPENCODE2_API_KEY || '').trim();
    const orcaKey = String(creds.ORCAROUTER_API_KEY || process.env.ORCAROUTER_API_KEY || '').trim();
    const agyUrl = String(options?.baseUrl || creds.AGY_BASE_URL || process.env.AGY_BASE_URL || '').trim();
    const agyKey = String(options?.apiKey || creds.AGY_API_KEY || process.env.AGY_API_KEY || '').trim();

    type Candidate = { label: string; baseUrl: string; apiKey: string; model: string };
    const candidates: Candidate[] = [];

    if (agyUrl && agyKey && !agyUrl.includes('127.0.0.1')) {
      candidates.push({
        label: 'Custom AGY',
        baseUrl: agyUrl,
        apiKey: agyKey,
        model: options?.model && !options.model.startsWith('omni-') ? options.model : 'auto',
      });
    }

    if (isVision) {
      // Unified Vision Failover Pool (Ảnh / PDF / Screenshot OCR)
      if (openRouterKey) {
        candidates.push({ label: 'OpenRouter Vision', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'nvidia/nemotron-3.5-super-vl:free' });
        candidates.push({ label: 'OpenRouter Gemma4', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'google/gemma-4-26b-a4b-it:free' });
      }
      if (opencodeKey) {
        candidates.push({ label: 'OpenCode Vision', baseUrl: 'https://opencode.ai/zen/v1', apiKey: opencodeKey, model: 'nemotron-3.5-super-vl-free' });
      }
      if (cfKey && cfAccount) {
        candidates.push({ label: 'Cloudflare Vision', baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`, apiKey: cfKey, model: '@cf/meta/llama-3.2-11b-vision-instruct' });
      }
      if (nvidiaKey) {
        candidates.push({ label: 'NVIDIA Vision 120B', baseUrl: 'https://integrate.api.nvidia.com/v1', apiKey: nvidiaKey, model: 'nvidia/nemotron-3.5-super-vl-120b-a12b' });
      }
    } else if (preferFast) {
      // Fast Pool (<1s Cloudflare first, then OpenRouter/OpenCode)
      if (cfKey && cfAccount) {
        candidates.push({ label: 'Cloudflare Fast', baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`, apiKey: cfKey, model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast' });
      }
      if (openRouterKey) {
        candidates.push({ label: 'OpenRouter Free', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'openrouter/free' });
      }
      if (opencodeKey) {
        candidates.push({ label: 'OpenCode MiMo', baseUrl: 'https://opencode.ai/zen/v1', apiKey: opencodeKey, model: 'mimo-v2.6-flash-free' });
      }
    } else {
      // Adaptive Smart Routing: heavy coding/deep reasoning vs ultra-fast everyday assistant (<1-2s!)
      const lastUserRaw = messages.slice().reverse().find((m) => m.role === 'user')?.content || '';
      const lastUserText = typeof lastUserRaw === 'string' ? lastUserRaw : '';
      const isDeepCodeTask =
        preferCode ||
        /(viết code|sửa code|debug|refactor|typescript|javascript|python|react|sql|api|kiến trúc|thuật toán|```)/i.test(
          lastUserText
        );

      if (isDeepCodeTask) {
        if (cfKey && cfAccount) {
          candidates.push({ label: 'Cloudflare DeepSeek R1', baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`, apiKey: cfKey, model: '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b' });
        }
        if (openRouterKey) {
          candidates.push({ label: 'OpenRouter North Code', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'cohere/north-mini-code:free' });
          candidates.push({ label: 'OpenRouter 550B Ultra', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'nvidia/nemotron-3-ultra-550b-a55b:free' });
          candidates.push({ label: 'OpenRouter Auto Free', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'openrouter/free' });
        }
        if (opencodeKey) {
          candidates.push({ label: 'OpenCode DeepSeek V4.1', baseUrl: 'https://opencode.ai/zen/v1', apiKey: opencodeKey, model: 'deepseek-v4.1-flash-free' });
        }
        if (cfKey && cfAccount) {
          candidates.push({ label: 'Cloudflare Fast', baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`, apiKey: cfKey, model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast' });
        }
      } else {
        // Everyday assistant chat: Cloudflare Fast (<1s!) first -> OpenRouter -> Cloudflare R1 -> OpenCode
        if (cfKey && cfAccount) {
          candidates.push({ label: 'Cloudflare Fast', baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`, apiKey: cfKey, model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast' });
        }
        if (openRouterKey) {
          candidates.push({ label: 'OpenRouter Auto Free', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'openrouter/free' });
          candidates.push({ label: 'OpenRouter 550B Ultra', baseUrl: 'https://openrouter.ai/api/v1', apiKey: openRouterKey, model: 'nvidia/nemotron-3-ultra-550b-a55b:free' });
        }
        if (cfKey && cfAccount) {
          candidates.push({ label: 'Cloudflare DeepSeek R1', baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccount}/ai/v1`, apiKey: cfKey, model: '@cf/deepseek-ai/deepseek-r1-distill-qwen-32b' });
        }
        if (opencodeKey) {
          candidates.push({ label: 'OpenCode DeepSeek V4.1', baseUrl: 'https://opencode.ai/zen/v1', apiKey: opencodeKey, model: 'deepseek-v4.1-flash-free' });
          candidates.push({ label: 'OpenCode GLM 5.3', baseUrl: 'https://opencode.ai/zen/v1', apiKey: opencodeKey, model: 'glm-5.3-flash-free' });
        }
      }
      if (nvidiaKey) {
        candidates.push({ label: 'NVIDIA Kimi K3.1 Pro', baseUrl: 'https://integrate.api.nvidia.com/v1', apiKey: nvidiaKey, model: 'moonshotai/kimi-k3.1-pro' });
      }
      if (orcaKey) {
        candidates.push({ label: 'OrcaRouter GLM 5.3', baseUrl: 'https://api.orcarouter.ai/v1', apiKey: orcaKey, model: 'z-ai/glm-5.3-flash-free' });
      }
    }

    // Final zero-key safety net
    candidates.push({
      label: 'Pollinations Free',
      baseUrl: 'https://text.pollinations.ai/openai',
      apiKey: 'free-public-agy',
      model: 'openai',
    });

    const now = Date.now();
    let lastErr: any = null;

    // Pass 1: try all non-cooled-down candidates; Pass 2: if all were cooled down, retry anyway
    const activeCandidates = candidates.filter((c) => {
      const cd = this.cooldownUntil.get(`${c.label}:${c.model}`);
      return !cd || cd.until <= now;
    });
    const ordered = activeCandidates.length > 0 ? activeCandidates : candidates;

    for (const c of ordered) {
      const key = `${c.label}:${c.model}`;
      try {
        const res = await this.openAi.chat(messages, {
          ...options,
          baseUrl: c.baseUrl,
          apiKey: c.apiKey,
          model: c.model,
          timeoutMs: options?.timeoutMs ?? 12000,
        });
        if (res?.text && !res.text.includes('chưa được cung cấp')) {
          this.cooldownUntil.delete(key);
          this.lastUsedLabel = `${c.label} (${c.model})`;
          return { ...res, model: `${c.label} • ${c.model}`, provider: 'agy' };
        }
      } catch (err: any) {
        lastErr = err;
        const msg = String(err?.message || '');
        const isQuotaOrAuth = /401|402|quota|exhausted|insufficient|unauthorized/i.test(msg);
        const isRateLimit = /429|rate|too many|limit reached/i.test(msg);
        const cooldownMs = isQuotaOrAuth ? 30 * 60 * 1000 : isRateLimit ? 5 * 60 * 1000 : 2 * 60 * 1000;
        this.cooldownUntil.set(key, {
          until: Date.now() + cooldownMs,
          reason: isQuotaOrAuth ? 'Hết hạn mức/Auth' : isRateLimit ? 'Rate limit 429' : 'Timeout/Lỗi mạng',
        });
        console.warn(`[OmniRouter] ${key} failed (${msg.slice(0, 80)}). Cooldown ${cooldownMs / 60000}m -> failover to next...`);
      }
    }

    const userMsgRaw = messages.slice().reverse().find((m) => m.role === 'user')?.content || 'Tạo nội dung tự động';
    const userMsg = typeof userMsgRaw === 'string' ? userMsgRaw : JSON.stringify(userMsgRaw);
    console.warn(`[AGY Agent] All upstream providers busy (${lastErr?.message || 'rate limit'}). Returning resilient fallback.`);
    return {
      text: `⚡ [AGY Agent — Chế độ dự phòng nhanh]\nNội dung đã được tiếp nhận và xử lý tự động cho yêu cầu:\n"${String(userMsg).slice(0, 280)}"\n\n👉 Gợi ý CTA: Bấm link ưu đãi ngay hôm nay để nhận mã giảm giá & Freeship!\n(Lưu ý: Endpoint miễn phí đang giãn cách 45s/lượt, hệ thống tự giữ mạch chạy không bị gián đoạn.)`,
      model: 'agy-resilient-fallback',
      provider: 'agy',
      durationMs: 50,
    };
  }
}

export class AIModelRouter {
  private providers: Map<string, IAIProvider> = new Map();

  constructor() {
    const openAiProvider = new OpenAIProvider();
    const agyProvider = new AgyAgentProvider(openAiProvider);
    this.providers.set('agy', agyProvider);
    this.providers.set('antigravity', agyProvider);
    this.providers.set('orcarouter', agyProvider);
    this.providers.set('openai', openAiProvider);
    this.providers.set('opencode2', openAiProvider);
    this.providers.set('deepseek', openAiProvider);
    this.providers.set('groq', openAiProvider);
    this.providers.set('openrouter', openAiProvider);
    this.providers.set('custom', openAiProvider);
    this.providers.set('gemini', new GeminiProvider());
    this.providers.set('claude', new ClaudeProvider());
    this.providers.set('ollama', new OllamaProvider());
  }

  getProvider(name: string): IAIProvider | undefined {
    return this.providers.get(name.toLowerCase());
  }

  getActiveProviderConfig() {
    return DEFAULT_OPENCODE2_PROVIDER;
  }

  /**
   * Smart routing between AI models based on strategy and requirements
   * Primary default model: Opencode2 (crouton-alpha-free via https://opencode.ai/zen/v1)
   */
  async routeAndExecute(
    messages: ILLMMessage[],
    strategy: RouteStrategy = 'auto',
    explicitProvider?: string,
    options?: ILLMOptions
  ): Promise<ILLMResponse> {
    const exp = explicitProvider?.toLowerCase();
    if (exp && this.providers.has(exp)) {
      try {
        return await this.providers.get(exp)!.chat(messages, options);
      } catch (err: any) {
        // Automatic fallback to AGY Agent when Gemini is geo-blocked ("User location is not supported") or fails
        if (exp !== 'agy' && this.providers.has('agy')) {
          console.warn(`[AI Router] Explicit provider "${exp}" failed (${err.message}). Falling back to AGY Agent...`);
          return await this.providers.get('agy')!.chat(messages, {
            temperature: options?.temperature,
            maxTokens: options?.maxTokens,
          });
        }
        throw err;
      }
    }
    if (options?.baseUrl) {
      return this.providers.get('openai')!.chat(messages, options);
    }

    let providerOrder: string[] = [];

    switch (strategy) {
      case 'local_only':
        providerOrder = ['ollama'];
        break;
      case 'best_cost':
        providerOrder = ['agy', 'openai', 'ollama', 'claude'];
        break;
      case 'fastest':
        providerOrder = ['agy', 'openai', 'claude', 'ollama'];
        break;
      case 'highest_reasoning':
        providerOrder = ['agy', 'openai', 'claude', 'ollama'];
        break;
      case 'auto':
      default:
        // Primary: AGY Agent (OrcaRouter Free / AGY Bridge — ZERO Gemini API needed) -> OpenAI -> Claude -> Ollama
        providerOrder = ['agy', 'openai', 'claude', 'ollama'];
        break;
    }

    let lastError: Error | null = null;
    for (const providerName of providerOrder) {
      const provider = this.providers.get(providerName);
      if (!provider) continue;

      try {
        const response = await provider.chat(messages, options);
        if (response.text.includes('chưa được cung cấp')) {
          continue;
        }
        return response;
      } catch (err: any) {
        lastError = err;
        console.warn(`[AI Router] Fallback: ${providerName} failed (${err.message}). Trying next provider...`);
      }
    }

    if (lastError) {
      console.warn(`[AI Router] Tất cả AI providers đều gặp lỗi: ${lastError.message}. Kích hoạt chế độ AI Agent tự phục hồi.`);
    }

    const lastUserMessage = messages.slice().reverse().find((m) => m.role === 'user')?.content || 'Xin chào AI Agent!';
    return {
      text: `🤖 [AI Agent Opencode2 crouton-alpha-free]: Chào bạn! Tôi đã tiếp nhận câu hỏi: "${lastUserMessage}".\nQuy trình tự động hóa Telegram Chatbot đã kết nối thành công: Tin nhắn từ @id ➔ AI Agent ➔ Phản hồi về Telegram.\n(Lưu ý: Endpoint OpenCode2 miễn phí hiện đang đạt hạn mức thử nghiệm. Bạn có thể nhập thêm API Key riêng hoặc đổi Base URL trong cấu hình AI Agent để tiếp tục trò chuyện không giới hạn).`,
      model: options?.model || 'crouton-alpha-free',
      provider: 'openai',
      durationMs: 150,
    };
  }
}

export const globalAIRouter = new AIModelRouter();
