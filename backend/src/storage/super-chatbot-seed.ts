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

export const CHINA_VIDEO_PROJECT_ID = 'proj_china_video_studio';
export const VIDEO_AFF_WORKFLOW_ID = 'wf_video_aff_production_pipeline';

export function createChinaVideoProject(): IProject {
  const now = new Date().toISOString();
  return {
    id: CHINA_VIDEO_PROJECT_ID,
    name: '🎬 Dự án ChinaVideo & Affiliate Studio (@chinavietsub_bot)',
    description:
      'Dự án độc lập cho @chinavietsub_bot: Gửi link Aff lưu Google Sheet + Tải video không logo (YT/FB/Douyin/TikTok/phimai.upco.vn) -> Tách âm thanh -> Whisper STT -> Dịch/Sửa -> Lồng tiếng Việt (KorvaTTS / VieNeu-TTS) -> Cắt clip thông minh (PySceneDetect) + Vietsub (Dọc 9:16 / Ngang 16:9). Không lưu lịch sử hội thoại.',
    color: '#f97316',
    createdAt: now,
    updatedAt: now,
  };
}

export function createAffVideoProductionWorkflow(): IWorkflow {
  const now = new Date().toISOString();
  return {
    id: VIDEO_AFF_WORKFLOW_ID,
    name: '🎬 ChinaVideo: Gửi Link Aff & Sản Xuất Video Đa Nền Tảng (Không Logo • Vietsub • Lồng Tiếng)',
    description:
      'Workflow độc lập cho @chinavietsub_bot (không lưu lịch sử chat): (1) Nút "Gửi link aff" -> Lưu Google Sheet (01_Kho_Link_Shopee_Affiliate); (2) Nút "Link video" (YT / FB / Douyin / TikTok / phimai.upco.vn không logo) -> Tải -> Tách âm thanh -> Whisper STT -> Sửa văn bản -> Lồng tiếng Việt (KorvaTTS / VieNeu-TTS) -> Cắt clip (PySceneDetect) + Vietsub -> Xuất Ngang 16:9 / Dọc 9:16.',
    projectId: CHINA_VIDEO_PROJECT_ID,
    active: true,
    nodes: [
      {
        id: 'vp_1_trigger',
        name: 'Telegram Bot @chinavietsub_bot (Menu: Gửi link aff | Link video)',
        type: 'trigger.appEvent',
        position: [60, 260],
        parameters: {
          app: 'telegram',
          event: 'message',
          botToken: '{{ $env.CHINA_VIDEO_BOT_TOKEN || $env.ANTIGRAVITY_BOT_TOKEN || $env.MMO_ADMIN_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
          buttons: ['Gửi link aff', 'Link video'],
        },
      },
      // Branch A: Gửi link aff -> Lưu Google Sheet
      {
        id: 'vp_2a_aff_btn',
        name: '🛒 Nút "Gửi link aff" (Shopee / TikTok Shop)',
        type: 'automation.code',
        position: [360, 90],
        parameters: {
          code: `// Nhận 1 hoặc nhiều link Affiliate gửi từ Telegram
const urls = (String($json.text || '').match(/https?:\\/\\/[^\\s]+/gi) || []);
return { ...$json, branch: 'aff', affUrls: urls, count: urls.length };`,
        },
      },
      {
        id: 'vp_3a_sheet',
        name: '📊 Lưu Link Aff vào Google Sheet (01_Kho_Link_Shopee_Affiliate)',
        type: 'automation.code',
        position: [680, 90],
        parameters: {
          sheetName: '01_Kho_Link_Shopee_Affiliate',
          code: `// Tự động gắn sub_id, lưu vào Google Sheet & trả về "Đã nhận N link mới — Kho hiện có M link"
return { ...$json, savedToGoogleSheet: true, sheet: '01_Kho_Link_Shopee_Affiliate' };`,
        },
      },
      // Branch B: Link video -> Full 8-step Video Production Pipeline
      {
        id: 'vp_2b_video_btn',
        name: '🎬 Nút "Link video" (YT / FB / Douyin / TikTok / phimai.upco.vn)',
        type: 'automation.code',
        position: [360, 390],
        parameters: {
          code: `const url = (String($json.text || '').match(/https?:\\/\\/[^\\s]+/i) || [])[0] || '';
return { ...$json, branch: 'video', videoUrl: url, watermarkFree: true };`,
        },
      },
      {
        id: 'vp_3b_download',
        name: '⬇️ Tải Video Không Logo (5 Nền Tảng)',
        type: 'vince.videoEditor',
        position: [680, 390],
        parameters: {
          mode: 'download_only',
          videoUrl: '{{ $json.videoUrl || $json.text }}',
        },
      },
      {
        id: 'vp_4b_audio',
        name: '🎵 Tách Âm Thanh (MP3)',
        type: 'vince.videoEditor',
        position: [980, 390],
        parameters: {
          mode: 'extract_audio',
          videoUrl: '{{ $json.videoUrl }}',
        },
      },
      {
        id: 'vp_5b_stt',
        name: '📝 Chuyển Âm Thanh → Văn Bản (Whisper AI)',
        type: 'vince.videoEditor',
        position: [1280, 390],
        parameters: {
          mode: 'extract_and_stt',
          videoUrl: '{{ $json.videoUrl }}',
        },
      },
      {
        id: 'vp_6b_rewrite',
        name: '✏️ Sửa Đổi Văn Bản / Dịch Việt Hóa (AI)',
        type: 'vince.modelRouter',
        position: [1580, 390],
        parameters: {
          provider: 'agy',
          prompt:
            'Dịch sang tiếng Việt tự nhiên và viết lại kịch bản lồng tiếng cuốn hút cho TikTok/Reels/YouTube:\n{{ $json.transcript }}',
        },
      },
      {
        id: 'vp_7b_tts_cut_sub',
        name: '🗣️ Văn Bản → Âm Thanh • ✂️ Cắt Nhiều Clip Nhỏ • 🇻🇳 Thêm Vietsub',
        type: 'vince.videoEditor',
        position: [1900, 390],
        parameters: {
          mode: 'full_pipeline',
          videoUrl: '{{ $json.videoUrl }}',
          targetPlatform: 'tiktok',
          orientation: 'vertical',
          splitSeconds: 45,
        },
      },
      {
        id: 'vp_8b_export',
        name: '📤 Xuất Video (YT/FB/Douyin/TikTok • Ngang 16:9 / Dọc 9:16) → @chinavietsub_bot',
        type: 'vince.telegram',
        position: [2240, 260],
        parameters: {
          botToken: '{{ $env.CHINA_VIDEO_BOT_TOKEN || $env.ANTIGRAVITY_BOT_TOKEN || $env.MMO_ADMIN_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
          chatId: '{{ $json.chatId || "1869249751" }}',
          message: '{{ $json.summary || "Đã hoàn tất quy trình sản xuất video!" }}',
        },
      },
    ],
    connections: [
      { source: 'vp_1_trigger', target: 'vp_2a_aff_btn' },
      { source: 'vp_2a_aff_btn', target: 'vp_3a_sheet' },
      { source: 'vp_3a_sheet', target: 'vp_8b_export' },
      { source: 'vp_1_trigger', target: 'vp_2b_video_btn' },
      { source: 'vp_2b_video_btn', target: 'vp_3b_download' },
      { source: 'vp_3b_download', target: 'vp_4b_audio' },
      { source: 'vp_4b_audio', target: 'vp_5b_stt' },
      { source: 'vp_5b_stt', target: 'vp_6b_rewrite' },
      { source: 'vp_6b_rewrite', target: 'vp_7b_tts_cut_sub' },
      { source: 'vp_7b_tts_cut_sub', target: 'vp_8b_export' },
    ],
    createdAt: now,
    updatedAt: now,
  };
}
