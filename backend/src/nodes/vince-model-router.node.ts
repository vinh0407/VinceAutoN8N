import { INodeType, IExecutionContext, INodeExecutionData, INode } from '../engine/types.js';
import { ExpressionEvaluator } from '../engine/expression.js';
import { globalAIRouter } from '../ai/router.js';

export class VinceModelRouterNode implements INodeType {
  description = {
    name: 'vince.modelRouter',
    displayName: 'VinceAuto AI Model Router',
    icon: 'Cpu',
    category: 'vince' as const,
    description: 'Định tuyến thông minh giữa Gemini, OpenAI, Claude và Ollama',
    version: 1,
    properties: [
      {
        name: 'baseUrl',
        displayName: 'Base URL (Đường link API Endpoint)',
        type: 'string' as const,
        default: 'https://opencode.ai/zen/v1',
        placeholder: 'https://opencode.ai/zen/v1 hoặc https://api.openai.com/v1',
        required: true,
      },
      {
        name: 'model',
        displayName: 'Lựa chọn Model',
        type: 'options' as const,
        default: 'crouton-alpha-free',
        options: [
          { name: 'crouton-alpha-free (Opencode2 Miễn phí)', value: 'crouton-alpha-free' },
          { name: 'gpt-4o (OpenAI Omni Flagship)', value: 'gpt-4o' },
          { name: 'gpt-4o-mini (OpenAI Fast & Efficient)', value: 'gpt-4o-mini' },
          { name: 'o3-mini (OpenAI Reasoning)', value: 'o3-mini' },
          { name: 'gemini-2.0-flash (Google Gemini Flash)', value: 'gemini-2.0-flash' },
          { name: 'gemini-1.5-pro (Google Gemini Pro)', value: 'gemini-1.5-pro' },
          { name: 'claude-3-5-sonnet (Anthropic Claude)', value: 'claude-3-5-sonnet' },
          { name: 'deepseek-chat (DeepSeek V3)', value: 'deepseek-chat' },
          { name: 'deepseek-reasoner (DeepSeek R1)', value: 'deepseek-reasoner' },
          { name: 'llama3:latest (Local Ollama)', value: 'llama3' },
          { name: 'Custom Model (Tự nhập model khác)', value: 'custom' },
        ],
        required: true,
      },
      {
        name: 'customModel',
        displayName: 'Tên Model Tùy Chỉnh (Nếu chọn Custom)',
        type: 'string' as const,
        default: '',
        placeholder: 'Nhập tên model (VD: qwen2.5-coder:32b, mistral-large)...',
      },
      {
        name: 'apiKey',
        displayName: 'API Key (Tùy chọn, để trống dùng Credentials)',
        type: 'string' as const,
        default: '',
        placeholder: 'oc_sk_... hoặc sk-...',
      },
      {
        name: 'strategy',
        displayName: 'Routing Strategy',
        type: 'options' as const,
        default: 'auto',
        options: [
          { name: 'Tự động tối ưu (Auto Balanced)', value: 'auto' },
          { name: 'Tiết kiệm chi phí nhất (Best Cost / Free Ollama)', value: 'best_cost' },
          { name: 'Tốc độ phản hồi nhanh nhất (Fastest)', value: 'fastest' },
          { name: 'Tư duy logic sâu nhất (Highest Reasoning)', value: 'highest_reasoning' },
          { name: 'Chạy Offline / Local Only (Ollama)', value: 'local_only' },
        ],
        required: true,
      },
      {
        name: 'prompt',
        displayName: 'Prompt',
        type: 'string' as const,
        default: 'Hãy phân tích và tóm tắt thông tin sau:\n{{ JSON.stringify($json) }}',
        placeholder: 'Nhập prompt gửi cho AI...',
        required: true,
      },
      {
        name: 'systemPrompt',
        displayName: 'System Prompt (Optional)',
        type: 'string' as const,
        default: 'Bạn là chuyên gia phân tích dữ liệu tự động của VinceAuto.',
      },
      {
        name: 'temperature',
        displayName: 'Temperature',
        type: 'number' as const,
        default: 0.7,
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
    const results: INodeExecutionData[] = [];
    const items = inputData.length > 0 ? inputData : [{ json: {} }];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const evaluatedPrompt = ExpressionEvaluator.evaluate(node.parameters.prompt, item, context, i);
      const evaluatedSystem = ExpressionEvaluator.evaluate(node.parameters.systemPrompt, item, context, i);
      const strategy = node.parameters.strategy || 'auto';

      const incomingUserText =
        item.json.userQuery ||
        item.json.text ||
        item.json.message?.text ||
        item.json.prompt ||
        '';

      let promptToSend = evaluatedPrompt;
      if (!promptToSend || promptToSend.trim() === '') {
        promptToSend = incomingUserText || 'Xin chào AI Agent!';
      }

      const defaultSystem =
        'Bạn là trợ lý ảo AI thông minh trên Telegram. Hãy trả lời câu hỏi của người dùng một cách chính xác, khách quan, lịch sự và hữu ích.';
      const systemToSend = evaluatedSystem || defaultSystem;

      const messages: any[] = [];
      if (systemToSend) {
        messages.push({ role: 'system', content: systemToSend });
      }
      messages.push({ role: 'user', content: promptToSend });

      const baseUrl = node.parameters.baseUrl || process.env.OPENCODE2_BASE_URL || 'https://opencode.ai/zen/v1';
      const selectedModel = node.parameters.model === 'custom' && node.parameters.customModel
        ? node.parameters.customModel
        : (node.parameters.model || 'crouton-alpha-free');
      const apiKey = node.parameters.apiKey || context.credentials?.OPENCODE2_API_KEY || process.env.OPENCODE2_API_KEY;

      let explicitProvider: string | undefined = node.parameters.provider;
      const isAgyExplicit = explicitProvider?.toLowerCase() === 'agy' || explicitProvider?.toLowerCase() === 'orcarouter';
      const isCustomOpenAiGateway =
        !isAgyExplicit &&
        Boolean(baseUrl) &&
        !baseUrl.includes('generativelanguage.googleapis.com') &&
        !baseUrl.includes('api.anthropic.com') &&
        !baseUrl.includes('11434');
      if (isAgyExplicit) {
        explicitProvider = 'agy';
      } else if (isCustomOpenAiGateway) {
        explicitProvider = 'openai';
      } else if (!explicitProvider) {
        if (selectedModel.startsWith('gemini')) explicitProvider = 'gemini';
        else if (selectedModel.startsWith('claude')) explicitProvider = 'claude';
        else if (selectedModel.startsWith('llama') && !baseUrl.includes('groq')) explicitProvider = 'ollama';
        else explicitProvider = 'agy';
      }

      let response;
      try {
        response = await globalAIRouter.routeAndExecute(messages, strategy, explicitProvider, {
          temperature: Number(node.parameters.temperature ?? 0.7),
          maxTokens: Number(node.parameters.maxTokens ?? 1500),
          baseUrl: isAgyExplicit ? undefined : baseUrl,
          model: selectedModel,
          apiKey: isAgyExplicit ? undefined : apiKey,
        });
      } catch (primaryErr: any) {
        const fallbacks: any[] = Array.isArray(node.parameters.fallbackProviders) ? node.parameters.fallbackProviders : [];
        let lastErr = primaryErr;
        for (const fb of fallbacks) {
          if (!fb?.baseUrl || !fb?.apiKey || !fb?.defaultModel) continue;
          if (fb.baseUrl === baseUrl && fb.defaultModel === selectedModel) continue;
          try {
            response = await globalAIRouter.routeAndExecute(messages, strategy, 'openai', {
              temperature: Number(node.parameters.temperature ?? 0.7),
              baseUrl: fb.baseUrl,
              model: fb.defaultModel,
              apiKey: fb.apiKey,
            });
            break;
          } catch (fbErr: any) {
            lastErr = fbErr;
          }
        }
        // Final automatic fallback to AGY Agent (bypasses Gemini geo-block "User location is not supported")
        if (!response && explicitProvider !== 'agy') {
          try {
            response = await globalAIRouter.routeAndExecute(messages, strategy, 'agy', {
              temperature: Number(node.parameters.temperature ?? 0.7),
              maxTokens: Number(node.parameters.maxTokens ?? 1500),
            });
          } catch (agyErr: any) {
            lastErr = agyErr;
          }
        }
        if (!response) throw lastErr;
      }

      const chatId = item.json.chatId || item.json.message?.chat?.id || item.json.message?.from?.id;
      const replyToMessageId = item.json.replyToId || item.json.messageId || item.json.message?.message_id;
      const sender = item.json.sender || item.json.message?.from?.first_name || 'Khách hàng';

      results.push({
        json: {
          ...item.json,
          chatId,
          replyToMessageId,
          sender,
          userQuestion: promptToSend,
          aiResponse: response.text,
          response: response.text,
          text: response.text,
          aiModel: response.model,
          aiProvider: response.provider,
          aiDurationMs: response.durationMs,
          aiUsage: response.usage,
        },
      });
    }

    return results;
  }
}
