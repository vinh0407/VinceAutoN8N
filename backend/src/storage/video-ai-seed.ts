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
      active: true,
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
      active: true,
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
      active: true,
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
      active: true,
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

    // 5. Fanpage "Loài mèo gắn link" — Video Mèo Viral + Tự Gắn Link Shopee Affiliate
    {
      id: 'wf_vid_05_page_meo_cat_videos',
      name: '🐱 5. Page "Loài mèo gắn link" — Video Mèo Viral + Tự Gắn Link Shopee',
      description:
        'Chuyên cho Fanpage Loài mèo gắn link (ID: 1282948524895927): Tạo/tổng hợp video con mèo dễ thương & hài hước (Google Veo 3 hoặc link mèo gửi qua Telegram) -> AGY Agent viết caption siêu cuốn -> Tự gắn Link Shopee Affiliate đồ thú cưng (sub_id=page_meo) vào bài đăng + bình luận đầu tiên!',
      projectId: VIDEO_AI_PROJECT_ID,
      active: true,
      nodes: [
        {
          id: 'cat_1_cron',
          name: 'Lịch Đăng Video Mèo (11:30 & 19:30 Hàng Ngày)',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '30 11,19 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 'cat_2_aff',
          name: 'Tự Tạo Link Shopee Affiliate Đồ Mèo (sub_id=page_meo)',
          type: 'automation.code',
          position: [360, 220],
          parameters: {
            code: `const rawLink = $json.rawUrl || 'https://shopee.vn/search?keyword=do+choi+cho+meo+hat+meo';
const subId = 'page_meo_' + new Date().toISOString().slice(0, 10).replace(/-/g, '');
const affiliateUrl = 'https://s.shopee.vn/an_redir?origin_link=' + encodeURIComponent(rawLink) + '&affiliate_id=vinceauto_aff&sub_id=' + subId;
return {
  ...$json,
  pageId: '1282948524895927',
  pageName: 'Loài mèo gắn link',
  subId,
  affiliateUrl,
  topic: $json.instruction || 'Chú mèo mướp béo ú biểu cảm hài hước đòi ăn pate và chơi cần câu mèo siêu dễ thương',
};`,
          },
        },
        {
          id: 'cat_3_agy',
          name: 'AGY Agent: Viết Caption Mèo Viral & Prompt Veo 3',
          type: 'vince.modelRouter',
          position: [650, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            baseUrl: 'https://api.orcarouter.ai/v1',
            prompt:
              'Viết 1 caption ngắn gọn hài hước cho Fanpage "Loài mèo gắn link" về video con mèo: "{{ $json.topic }}". Kêu gọi người xem bấm vào link dưới bình luận để sắm đồ/pate/cát mèo giá hời trên Shopee + kèm 4 hashtag #loaimeo #meocute #bossmeo #shopee.',
          },
        },
        {
          id: 'cat_4_veo',
          name: 'Google Veo 3: Tạo Video Con Mèo 9:16',
          type: 'vince.googleVeo',
          position: [940, 220],
          parameters: {
            mode: 'entertainment_video',
            model: 'veo-3.0-generate-preview',
            aspectRatio: '9:16',
            durationSeconds: 8,
            prompt: 'Cute chubby funny tabby cat acting dramatic wanting treats, Pixar cinematic 4K, 9:16 vertical, viral TikTok/Reels style. {{ $json.topic }}',
          },
        },
        {
          id: 'cat_5_fb',
          name: 'Facebook Page "Loài mèo gắn link": Đăng Bài + Tự Gắn Link Shopee',
          type: 'piece.facebook.publish_page_post',
          position: [1230, 220],
          parameters: {
            pageId: '1282948524895927',
            linkUrl: '{{ $json.videoUrl || $json.url || "" }}',
            message: '{{ $json.aiResponse || $json.topic }}\n\n🎬 Xem video: {{ $json.videoUrl || $json.url || "" }}\n🐱 Đồ cho boss mèo đang sale mạnh tại đây: {{ $json.affiliateUrl }}',
            autoCommentLink: '👇 Link Shopee đồ chơi / pate / cát mèo chính hãng đang giảm giá: {{ $json.affiliateUrl }}',
          },
        },
        {
          id: 'cat_6_tg',
          name: 'Telegram: Báo Đã Đăng Video Mèo Kèm Link Affiliate',
          type: 'vince.telegram',
          position: [1520, 220],
          parameters: {
            botToken: '{{ $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.VIDEO_AI_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '1869249751',
            message:
              '✅ XÁC NHẬN ĐÃ ĐĂNG LÊN FANPAGE *Loài mèo gắn link*!\n\n📌 Post ID: {{ $json.id }}\n🔗 Xem bài đăng: https://www.facebook.com/{{ $json.id }}\n🎬 Video nguồn: {{ $json.videoUrl || $json.url }}\n🛒 Comment gắn Link Shopee Affiliate: {{ $json.affiliateUrl }}\n💬 Trạng thái Auto-Comment: {{ $json.autoComment?.id ? "Đã bình luận (" + $json.autoComment.id + ")" : "Đã đính kèm trong bài" }}',
          },
        },
      ],
      connections: [
        { source: 'cat_1_cron', target: 'cat_2_aff' },
        { source: 'cat_2_aff', target: 'cat_3_agy' },
        { source: 'cat_3_agy', target: 'cat_4_veo' },
        { source: 'cat_4_veo', target: 'cat_5_fb' },
        { source: 'cat_5_fb', target: 'cat_6_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 6. Fanpage "Tiểu Vinh review" — Video AI / Dịch Video Trung Quốc / Review Phim + Tự Gắn Link Affiliate
    {
      id: 'wf_vid_06_page_tieu_vinh_review',
      name: '🎬 6. Page "Tiểu Vinh review" — Video AI / Dịch Trung Quốc / Review Phim + Gắn Link',
      description:
        'Chuyên cho Fanpage Tiểu Vinh review (ID: 1357489464122442): Cắt ghép video Trung Quốc (Douyin/YouTube) hoặc tạo Video AI Veo 3 -> AGY Agent tự dịch thuật tiếng Trung sang tiếng Việt giọng review phim cuốn hút -> Tự gắn Link Shopee Affiliate (sub_id=page_tieuvinh) vào bài đăng & bình luận đầu tiên!',
      projectId: VIDEO_AI_PROJECT_ID,
      active: true,
      nodes: [
        {
          id: 'tv_1_cron',
          name: 'Lịch Đăng Review / Video AI (12:00 & 20:30 Hàng Ngày)',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '0 12,20 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 'tv_2_aff',
          name: 'Tự Tạo Link Shopee Affiliate (sub_id=page_tieuvinh)',
          type: 'automation.code',
          position: [360, 220],
          parameters: {
            code: `const rawLink = $json.rawUrl || 'https://shopee.vn/search?keyword=may+chieu+mini+tai+nghe+bluetooth';
const subId = 'page_tieuvinh_' + new Date().toISOString().slice(0, 10).replace(/-/g, '');
const affiliateUrl = 'https://s.shopee.vn/an_redir?origin_link=' + encodeURIComponent(rawLink) + '&affiliate_id=vinceauto_aff&sub_id=' + subId;
return {
  ...$json,
  pageId: '1357489464122442',
  pageName: 'Tiểu Vinh review',
  subId,
  affiliateUrl,
  sourceContent: $json.instruction || 'Review phim hành động viễn tưởng / dịch video công nghệ Trung Quốc cực cuốn',
};`,
          },
        },
        {
          id: 'tv_3_cut',
          name: 'Cắt Ghép Video 9:16 (Nếu Có Link YouTube/Video)',
          type: 'vince.videoEditor',
          position: [650, 220],
          parameters: {
            mode: 'cut_vertical_tiktok',
            youtubeUrl: '{{ $json.videoUrl || $json.url || "" }}',
            startTime: '00:00:05',
            endTime: '00:00:45',
          },
        },
        {
          id: 'tv_4_agy',
          name: 'AGY Agent: Dịch Trung-Việt / Viết Kịch Bản Review Phim & Caption',
          type: 'vince.modelRouter',
          position: [940, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            baseUrl: 'https://api.orcarouter.ai/v1',
            prompt:
              'Bạn là biên tập viên của Fanpage "Tiểu Vinh review". Hãy dịch/viết lại nội dung sau theo phong cách review phim & video Trung Quốc cực cuốn, tạo tò mò 3 giây đầu (Hook), kết bài tự nhiên dẫn người xem bấm link đồ công nghệ/phụ kiện xem phim ở bình luận ghim: "{{ $json.sourceContent }}". Thêm hashtag #tieuvinhreview #reviewphim #videoai #shopee.',
          },
        },
        {
          id: 'tv_5_fb',
          name: 'Facebook Page "Tiểu Vinh review": Đăng Bài + Tự Gắn Link Shopee',
          type: 'piece.facebook.publish_page_post',
          position: [1240, 220],
          parameters: {
            pageId: '1357489464122442',
            message: '{{ $json.aiResponse || $json.sourceContent }}\n\n🎬 Món đồ hot xuất hiện trong video (đang sale Shopee): {{ $json.affiliateUrl }}',
            autoCommentLink: '👇 Link mua đồ công nghệ / máy chiếu mini / tai nghe chính hãng trên Shopee: {{ $json.affiliateUrl }}',
          },
        },
        {
          id: 'tv_6_tg',
          name: 'Telegram: Báo Đã Đăng Page Tiểu Vinh Review',
          type: 'vince.telegram',
          position: [1530, 220],
          parameters: {
            botToken: '{{ $env.VIDEO_AI_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '1869249751',
            message:
              '🎬 Đã đăng bài lên Fanpage *Tiểu Vinh review* + tự bình luận gắn Link Shopee Affiliate!\n🔗 {{ $json.affiliateUrl }}',
          },
        },
      ],
      connections: [
        { source: 'tv_1_cron', target: 'tv_2_aff' },
        { source: 'tv_2_aff', target: 'tv_3_cut' },
        { source: 'tv_3_cut', target: 'tv_4_agy' },
        { source: 'tv_4_agy', target: 'tv_5_fb' },
        { source: 'tv_5_fb', target: 'tv_6_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}
