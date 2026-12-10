import { IProject, IWorkflow } from '../engine/types.js';

export const SUPER_CHATBOT_PROJECT_ID = 'proj_super_chatbot';

export function createSuperChatbotProject(): IProject {
  const now = new Date().toISOString();
  return {
    id: SUPER_CHATBOT_PROJECT_ID,
    name: '🤖 Dự án Siêu Chatbot AI Đa Phương Thức (Antigravity + OpenCode)',
    description:
      'Dự án chuyên biệt chỉ dành cho Siêu Chatbot Telegram: Hỏi đáp thông minh, Chỉnh sửa & Vẽ ảnh AI (Img2Img / Flux), Đọc mọi file Word/Excel/PPTX/PDF/Ảnh bằng MarkItDown & PaddleOCR, ưu tiên model OpenCode & OpenRouter 550B.',
    color: '#38bdf8',
    createdAt: now,
    updatedAt: now,
  };
}

export function createSuperChatbotWorkflow(): IWorkflow {
  const now = new Date().toISOString();
  return {
    id: 'wf_super_chatbot_multimodal',
    name: '🤖 Siêu Chatbot AI (Hỏi Đáp • Chỉnh Ảnh • MarkItDown • PaddleOCR • OpenCode)',
    description:
      'Workflow chuẩn cho Chatbot đa phương thức 24/7: Nhận Tin nhắn / Ảnh / File PDF-Word-Excel -> Tự đọc bằng MarkItDown & PaddleOCR -> Định tuyến model xịn (OpenCode DeepSeek V4.1 / OpenRouter 550B / Cloudflare R1 / NVIDIA Kimi K3.1) -> Chỉnh sửa ảnh Img2Img/Flux -> Phản hồi về Telegram kèm Menu đổi Model.',
    projectId: SUPER_CHATBOT_PROJECT_ID,
    active: true,
    nodes: [
      {
        id: 'sc_1_trigger',
        name: 'Telegram Trigger (Hỏi Đáp • Ảnh • PDF • File)',
        type: 'trigger.appEvent',
        position: [80, 220],
        parameters: {
          app: 'telegram',
          event: 'message',
          botToken: '{{ $env.ANTIGRAVITY_BOT_TOKEN || $env.MMO_ADMIN_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
          note: 'Nhận mọi loại tin nhắn: văn bản, ảnh chụp, file PDF/Word/Excel/Code và nút bấm Menu.',
        },
      },
      {
        id: 'sc_2_classifier',
        name: 'Phân Loại Ý Định (Chat / Sửa Ảnh / Đọc File / OCR)',
        type: 'automation.code',
        position: [360, 220],
        parameters: {
          code: `const text = String($json.text || '').trim();
const hasPhoto = Boolean($json.photoFileId);
const hasDoc = Boolean($json.documentFileId);
const isImageEdit = hasPhoto && /(sửa ảnh|chỉnh ảnh|chỉnh sửa|đổi nền|biến thành|anime|pixar|edit|vẽ lại)/i.test(text);
const mode = isImageEdit ? 'image_edit' : hasPhoto ? 'vision_ocr' : hasDoc ? 'markitdown_doc' : 'smart_chat';
return { ...$json, mode, userPrompt: text || 'Phân tích nội dung gửi kèm' };`,
        },
      },
      {
        id: 'sc_3_parser',
        name: 'MarkItDown & PaddleOCR (Đọc Word / Excel / PDF / Ảnh)',
        type: 'automation.code',
        position: [650, 220],
        parameters: {
          code: `// Engine backend tự chạy Microsoft MarkItDown (DOCX/XLSX/PPTX/PDF -> Markdown)
// và PaddleOCR (trích xuất chữ tiếng Việt từ ảnh) kèm fallback Vision LLM 24/7.
return {
  ...$json,
  parserReady: true,
  parserEngines: ['markitdown', 'paddleocr', 'vision_llm'],
};`,
        },
      },
      {
        id: 'sc_4_ai',
        name: 'AI Router Ưu Tiên (OpenCode • OpenRouter 550B • Cloudflare • NVIDIA)',
        type: 'vince.modelRouter',
        position: [950, 220],
        parameters: {
          provider: 'agy',
          model: 'deepseek-v4.1-flash-free',
          baseUrl: 'https://opencode.ai/zen/v1',
          prompt:
            'Bạn là Siêu Trợ Lý AI Đa Phương Thức (Antigravity + OpenCode). Hãy trả lời sâu sắc, ngắn gọn, chính xác bằng tiếng Việt cho chế độ {{ $json.mode }}:\n{{ $json.userPrompt }}',
        },
      },
      {
        id: 'sc_5_image',
        name: 'Chỉnh Sửa & Vẽ Ảnh AI (Cloudflare Img2Img & Flux 1)',
        type: 'automation.code',
        position: [1250, 220],
        parameters: {
          code: `// Khi mode === 'image_edit' hoặc lệnh /veanh, Antigravity Bot tự gọi
// Cloudflare @cf/runwayml/stable-diffusion-v1-5-img2img hoặc @cf/black-forest-labs/flux-1-schnell
return {
  ...$json,
  imageEngine: 'Cloudflare Img2Img / Flux 1 Schnell',
};`,
        },
      },
      {
        id: 'sc_6_reply',
        name: 'Telegram: Phản Hồi Văn Bản / Ảnh Đã Sửa / Menu Đổi Model',
        type: 'vince.telegram',
        position: [1540, 220],
        parameters: {
          botToken: '{{ $env.ANTIGRAVITY_BOT_TOKEN || $env.MMO_ADMIN_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
          chatId: '{{ $json.chatId || "1869249751" }}',
          message: '{{ $json.aiResponse || $json.response || $json.text }}',
        },
      },
    ],
    connections: [
      { source: 'sc_1_trigger', target: 'sc_2_classifier' },
      { source: 'sc_2_classifier', target: 'sc_3_parser' },
      { source: 'sc_3_parser', target: 'sc_4_ai' },
      { source: 'sc_4_ai', target: 'sc_5_image' },
      { source: 'sc_5_image', target: 'sc_6_reply' },
    ],
    createdAt: now,
    updatedAt: now,
  };
}
