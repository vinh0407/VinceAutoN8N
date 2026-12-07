import { IProject, IWorkflow } from '../engine/types.js';

export const VIDEO_AI_PROJECT_ID = 'proj_video_ai_studio';

export function createVideoAIStudioProject(): IProject {
  const now = new Date().toISOString();
  return {
    id: VIDEO_AI_PROJECT_ID,
    name: '🎬 Dự án Video AI Quảng Cáo, Giải Trí & Cắt YouTube → TikTok',
    description:
      '4 workflow chuyên tạo Video Quảng Cáo & Giải Trí bằng Google Veo 3 (Google Studio Pro) + tự động cắt ngắn video 9:16 hoặc tách âm thanh MP3 từ link YouTube để đăng TikTok chạy Ads.',
    color: '#ec4899',
    createdAt: now,
    updatedAt: now,
  };
}

export function createVideoAIStudioWorkflows(): IWorkflow[] {
  const now = new Date().toISOString();

  return [
    // 1. Tạo Video Quảng Cáo Chạy Ads (Google Veo 3 Studio Pro + AGY)
    {
      id: 'wf_vid_01_google_veo_ads',
      name: '🎥 1. Tạo Video Quảng Cáo Chạy Ads (Google Veo 3 Studio Pro)',
      description:
        'Nhận mô tả sản phẩm từ Telegram (/videoqc) -> AGY Agent viết kịch bản quảng cáo 3 phần (Hook 3s - Demo - CTA) & prompt điện ảnh chuẩn Google Veo 3 -> Render Video AI 9:16 bằng tài khoản Google Studio Pro -> Gửi kết quả về Telegram & đăng TikTok Ads.',
      projectId: VIDEO_AI_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'va_1_trigger',
          name: 'Telegram / Manual Trigger: Yêu Cầu Video Quảng Cáo',
          type: 'trigger.manual',
          position: [80, 220],
          parameters: {
            note: 'Gọi trực tiếp bằng lệnh /videoqc <sản phẩm> trên Telegram hoặc bấm Test workflow.',
          },
        },
        {
          id: 'va_2_agy',
          name: 'AGY Agent: Viết Kịch Bản Ads & Prompt Google Veo 3',
          type: 'vince.modelRouter',
          position: [370, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            baseUrl: 'https://api.orcarouter.ai/v1',
            prompt:
              'Bạn là Đạo diễn Video Quảng Cáo TikTok Ads & Chuyên gia Google Veo 3. Với yêu cầu: "{{ $json.instruction || $json.text || "Tai nghe Bluetooth chống ồn cao cấp cho dân văn phòng" }}", hãy viết:\n1) Prompt tiếng Anh siêu chi tiết chuẩn điện ảnh 4K (ánh sáng, góc máy, chuyển động, âm thanh) cho Google Veo 3 tỷ lệ 9:16.\n2) Caption chạy quảng cáo TikTok có Hook 3 giây đầu + CTA chốt đơn.',
          },
        },
        {
          id: 'va_3_veo',
          name: 'Google Veo 3 (Google Studio Pro): Tạo Video Quảng Cáo 9:16',
          type: 'vince.googleVeo',
          position: [680, 220],
          parameters: {
            mode: 'ad_video',
            model: 'veo-3.0-generate-preview',
            aspectRatio: '9:16',
            durationSeconds: 8,
            prompt: '{{ $json.aiResponse || $json.text }}',
          },
        },
        {
          id: 'va_4_tiktok',
          name: 'TikTok: Chuẩn Bị Đăng Video Chạy Ads',
          type: 'piece.tiktok.publish_video',
          position: [990, 140],
          parameters: {
            videoUrl: '{{ $json.videoUrl || "" }}',
            caption: '{{ $json.aiResponse || $json.videoPrompt }} #tiktokads #review #xuhuong',
          },
        },
        {
          id: 'va_5_tg',
          name: 'Telegram: Trả Video Veo 3 & Link Google Studio Pro',
          type: 'vince.telegram',
          position: [990, 310],
          parameters: {
            botToken: '{{ $env.VIDEO_AI_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '{{ $json.chatId || "1869249751" }}',
            message:
              '🎥 *VIDEO QUẢNG CÁO GOOGLE VEO 3 (STUDIO PRO)*\n• Trạng thái: {{ $json.status }}\n• Ghi chú: {{ $json.apiNote }}\n• Link mở Google Studio Pro: {{ $json.studioDirectUrl }}\n• Video URL: {{ $json.videoUrl || "(Mở Studio Pro để tải)" }}',
          },
        },
      ],
      connections: [
        { source: 'va_1_trigger', target: 'va_2_agy' },
        { source: 'va_2_agy', target: 'va_3_veo' },
        { source: 'va_3_veo', target: 'va_4_tiktok' },
        { source: 'va_3_veo', target: 'va_5_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 2. Tạo Video AI Giải Trí Viral (Google Veo 3 Studio Pro)
    {
      id: 'wf_vid_02_google_veo_entertainment',
      name: '🍿 2. Tạo Video AI Giải Trí Viral (Google Veo 3 — TikTok / Reels / Shorts)',
      description:
        'Chạy theo lịch hàng ngày hoặc qua lệnh /videogiaitri trên Telegram -> AGY Agent nghĩ ý tưởng giải trí triệu view (ASMR, thú cưng hài, Sci-Fi, POV...) -> Render bằng Google Veo 3 Studio Pro -> Đăng tự động lên TikTok/Reels.',
      projectId: VIDEO_AI_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 've_1_cron',
          name: 'Lịch Sáng Tạo Video Giải Trí (19:00 Hàng Ngày)',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '0 19 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 've_2_agy',
          name: 'AGY Agent: Nghĩ Ý Tưởng & Prompt Viral Veo 3',
          type: 'vince.modelRouter',
          position: [370, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            baseUrl: 'https://api.orcarouter.ai/v1',
            prompt:
              'Tạo 1 ý tưởng video giải trí siêu cuốn hút trên TikTok/Shorts (chủ đề: "{{ $json.instruction || "Mèo béo nấu ăn phong cách điện ảnh Pixar cực hài hước có hiệu ứng âm thanh ASMR" }}"). Xuất ra 1 đoạn prompt tiếng Anh chi tiết cho Google Veo 3 (9:16, 8s) + 1 tiêu đề viral tiếng Việt.',
          },
        },
        {
          id: 've_3_veo',
          name: 'Google Veo 3 (Google Studio Pro): Render Video Giải Trí 9:16',
          type: 'vince.googleVeo',
          position: [680, 220],
          parameters: {
            mode: 'entertainment_video',
            model: 'veo-3.0-generate-preview',
            aspectRatio: '9:16',
            durationSeconds: 8,
            prompt: '{{ $json.aiResponse || $json.text }}',
          },
        },
        {
          id: 've_4_tg',
          name: 'Telegram: Gửi Video Giải Trí & Prompt Hoàn Chỉnh',
          type: 'vince.telegram',
          position: [990, 220],
          parameters: {
            botToken: '{{ $env.VIDEO_AI_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '{{ $json.chatId || "1869249751" }}',
            message:
              '🍿 *VIDEO AI GIẢI TRÍ GOOGLE VEO 3*\n• Trạng thái: {{ $json.status }}\n• {{ $json.apiNote }}\n• Studio Pro: {{ $json.studioDirectUrl }}\n• Flow Studio: {{ $json.flowDirectUrl }}',
          },
        },
      ],
      connections: [
        { source: 've_1_cron', target: 've_2_agy' },
        { source: 've_2_agy', target: 've_3_veo' },
        { source: 've_3_veo', target: 've_4_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 3. Gửi Link YouTube -> Cắt Ngắn Video 9:16 Đăng TikTok Chạy Quảng Cáo
    {
      id: 'wf_vid_03_youtube_cut_tiktok_ads',
      name: '✂️ 3. Link YouTube → Cắt Ngắn Video 9:16 Đăng TikTok Chạy Ads',
      description:
        'Gửi bất kỳ link YouTube nào (kèm khung giờ VD: 0:15-0:45) vào Telegram -> Tự cắt đoạn highlight 9:16 -> AGY Agent viết caption chạy quảng cáo TikTok -> Đăng TikTok / Reels & gửi file về Telegram.',
      projectId: VIDEO_AI_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'ytc_1_trigger',
          name: 'Nhận Link YouTube Từ Telegram',
          type: 'trigger.manual',
          position: [80, 220],
          parameters: {
            note: 'Chỉ cần gửi link YouTube vào Telegram Bot rồi bấm nút "✂️ Cắt ngắn 9:16 đăng TikTok Ads".',
          },
        },
        {
          id: 'ytc_2_cut',
          name: 'YouTube Cutter: Cắt Highlight 9:16 (TikTok Ads)',
          type: 'vince.videoEditor',
          position: [370, 220],
          parameters: {
            mode: 'cut_vertical_tiktok',
            youtubeUrl: '{{ $json.videoUrl || $json.url || $json.text }}',
            startTime: '00:00:05',
            endTime: '00:00:35',
          },
        },
        {
          id: 'ytc_3_agy',
          name: 'AGY Agent: Viết Caption Chạy Ads & Hashtag TikTok',
          type: 'vince.modelRouter',
          position: [680, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            baseUrl: 'https://api.orcarouter.ai/v1',
            prompt:
              'Viết caption chạy quảng cáo TikTok ngắn gọn (3 dòng), Hook cực mạnh + 5 hashtag viral cho video cắt từ YouTube: "{{ $json.title }}" ({{ $json.startTime }} - {{ $json.endTime }}).',
          },
        },
        {
          id: 'ytc_4_tiktok',
          name: 'TikTok: Xuất Bản Clip Quảng Cáo 9:16',
          type: 'piece.tiktok.publish_video',
          position: [990, 140],
          parameters: {
            videoUrl: '{{ $json.mediaApiPath || $json.youtubeUrl }}',
            caption: '{{ $json.aiResponse || $json.title }} #tiktokads #viral',
          },
        },
        {
          id: 'ytc_5_tg',
          name: 'Telegram: Gửi Kết Quả Cắt Video & Caption Ads',
          type: 'vince.telegram',
          position: [990, 310],
          parameters: {
            botToken: '{{ $env.VIDEO_AI_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '{{ $json.chatId || "1869249751" }}',
            message:
              '✂️ *ĐÃ XỬ LÝ CẮT VIDEO YOUTUBE → TIKTOK ADS*\n• Video: {{ $json.title }}\n• Đoạn cắt: {{ $json.startTime }} → {{ $json.endTime }} ({{ $json.aspectRatio }})\n• File: {{ $json.mediaApiPath || "Lệnh sẵn sàng: " + $json.recommendedCommand }}\n\n📝 *Caption Ads:*\n{{ $json.aiResponse }}',
          },
        },
      ],
      connections: [
        { source: 'ytc_1_trigger', target: 'ytc_2_cut' },
        { source: 'ytc_2_cut', target: 'ytc_3_agy' },
        { source: 'ytc_3_agy', target: 'ytc_4_tiktok' },
        { source: 'ytc_3_agy', target: 'ytc_5_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 4. Gửi Link YouTube -> Tách Âm Thanh MP3 (Nhạc Nền / Voiceover Ads)
    {
      id: 'wf_vid_04_youtube_extract_audio',
      name: '🎵 4. Link YouTube → Tách Âm Thanh / Nhạc Nền MP3 (TikTok Ads)',
      description:
        'Gửi link YouTube vào Telegram rồi bấm nút "🎵 Tách âm thanh MP3" -> Tự tách âm thanh đoạn chọn -> Lưu Google Drive / Kho Media -> Gửi kết quả về Telegram để ghép nhạc nền video quảng cáo.',
      projectId: VIDEO_AI_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'yta_1_trigger',
          name: 'Nhận Link YouTube Tách Âm Thanh',
          type: 'trigger.manual',
          position: [80, 220],
          parameters: {
            note: 'Gửi link YouTube vào Telegram Bot rồi bấm nút "🎵 Tách âm thanh MP3".',
          },
        },
        {
          id: 'yta_2_extract',
          name: 'YouTube Audio Extractor (MP3)',
          type: 'vince.videoEditor',
          position: [380, 220],
          parameters: {
            mode: 'extract_audio',
            youtubeUrl: '{{ $json.videoUrl || $json.url || $json.text }}',
            startTime: '00:00:00',
            endTime: '00:00:45',
          },
        },
        {
          id: 'yta_3_drive',
          name: 'Google Drive: Lưu File Âm Thanh MP3',
          type: 'piece.googleWorkspace.drive_upload_file',
          position: [690, 220],
          parameters: {
            folderId: 'root',
            fileName: '{{ $json.outputFileName || "youtube_audio_" + Date.now() + ".mp3" }}',
            fileContent: '{{ $json.mediaApiPath || $json.recommendedCommand }}',
          },
        },
        {
          id: 'yta_4_tg',
          name: 'Telegram: Gửi Link Âm Thanh MP3',
          type: 'vince.telegram',
          position: [1000, 220],
          parameters: {
            botToken: '{{ $env.VIDEO_AI_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '{{ $json.chatId || "1869249751" }}',
            message:
              '🎵 *ĐÃ TÁCH ÂM THANH YOUTUBE MP3*\n• Nguồn: {{ $json.title }}\n• Đoạn âm thanh: {{ $json.startTime }} → {{ $json.endTime }}\n• Tải file / Lệnh: {{ $json.mediaApiPath || $json.recommendedCommand }}',
          },
        },
      ],
      connections: [
        { source: 'yta_1_trigger', target: 'yta_2_extract' },
        { source: 'yta_2_extract', target: 'yta_3_drive' },
        { source: 'yta_3_drive', target: 'yta_4_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}
