export interface ILLMMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | Array<Record<string, any>>;
}

export interface ILLMOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  apiKey?: string;
  baseUrl?: string;
  systemPrompt?: string;
  timeoutMs?: number;
}

export interface ILLMResponse {
  text: string;
  model: string;
  provider: 'agy' | 'gemini' | 'openai' | 'claude' | 'ollama';
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  durationMs: number;
}

export interface IAIProvider {
  name: 'agy' | 'gemini' | 'openai' | 'claude' | 'ollama';
  chat(messages: ILLMMessage[], options?: ILLMOptions): Promise<ILLMResponse>;
  generate(prompt: string, options?: ILLMOptions): Promise<ILLMResponse>;
}
