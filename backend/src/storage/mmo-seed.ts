import { IProject, IWorkflow } from '../engine/types.js';

export const SHOPEE_MMO_PROJECT_ID = 'proj_shopee_mmo';

export const SHOPEE_MMO_SHEET_SCHEMA = {
  title: 'VinceAuto — Shopee Affiliate & MMO Master Hub',
  tabs: [
    {
      name: 'ShopeeAffiliateHub',
      headers: [
        'STT',
        'Tên Sản Phẩm',
        'Link Gốc Shopee',
        'Link Affiliate',
        'Giá Bán (VND)',
        'Hoa Hồng (%)',
        'Sub ID',
        'Trạng Thái',
        'Ngày Tạo',
      ],
      sampleRow: [
        '1',
        'Tai nghe Bluetooth chống ồn ANC Pro',
        'https://shopee.vn/product/123456/987654321',
        'https://shope.ee/vinceauto-demo-1',
        '299000',
        '12%',
        'tele_bot_shopee',
        'Sẵn sàng đăng',
        new Date().toISOString().slice(0, 10),
      ],
    },
    {
      name: 'FlashSaleDeals',
      headers: [
        'Khung Giờ',
        'Tên Deal Hot',
        'Giá Gốc',
        'Giá Flash Sale',
        'Giảm (%)',
        'Link Affiliate',
        'Kênh Đã Đăng',
        'Trạng Thái',
      ],
      sampleRow: [
        '12:00',
        'Sạc dự phòng 20000mAh sạc nhanh 65W',
        '650000',
        '289000',
        '55%',
        'https://shope.ee/vinceauto-flash-1',
        'Telegram + Facebook',
        'Đã đăng',
      ],
    },
    {
      name: 'VideoAffiliateQueue',
      headers: [
        'STT',
        'Link Video Nguồn',
        'Link Shopee Affiliate',
        'Hook 3 Giây Đầu',
        'Caption Viral',
        'Hashtags',
        'Nền Tảng',
        'Trạng Thái',
      ],
      sampleRow: [
        '1',
        'https://www.tiktok.com/@demo/video/7300000000000000001',
        'https://shope.ee/vinceauto-video-1',
        'Đừng mua nếu chưa xem món này giảm 50%!',
        'Review thực tế món đồ gia dụng siêu tiện lợi trên Shopee, link ở bình luận ghim nhé!',
        '#shopeehaul #reviewshopee #sansale #affiliate',
        'TikTok + Reels + Shorts',
        'Chờ đăng',
      ],
    },
    {
      name: 'TikTokKOCScripts',
      headers: [
        'Sản Phẩm',
        'Hoa Hồng (%)',
        'Hook Mở Đầu',
        'Kịch Bản 30s',
        'CTA Chốt Đơn',
        'Link Giỏ Hàng',
        'Trạng Thái',
      ],
      sampleRow: [
        'Máy ép chậm mini gia đình',
        '18%',
        'Chỉ tốn 2 phút mỗi sáng có ngay ly nước ép nguyên chất!',
        'Nỗi đau: Máy cũ khó rửa -> Giải pháp: Máy ép mini tháo lắp 3 giây -> Demo thực tế -> Báo giá ưu đãi hôm nay.',
        'Bấm ngay giỏ hàng góc trái trước khi hết mã giảm 50K!',
        'https://shope.ee/vinceauto-koc-1',
        'Đã sinh kịch bản',
      ],
    },
    {
      name: 'SEOReviewKeywords',
      headers: [
        'Từ Khóa SEO',
        'Tiêu Đề Bài Viết',
        'Link Affiliate Chính',
        'Link So Sánh Phụ',
        'URL Bài Đăng',
        'Trạng Thái',
      ],
      sampleRow: [
        'top 5 quạt tích điện mini tốt nhất',
        'Top 5 Quạt Tích Điện Mini Pin Trâu Đáng Mua Nhất 2026 (Kèm Mã Giảm Shopee)',
        'https://shope.ee/vinceauto-seo-1',
        'https://shope.ee/vinceauto-seo-2',
        '',
        'Chờ viết bài',
      ],
    },
    {
      name: 'DigitalLeads',
      headers: [
        'Họ Tên',
        'Email / Telegram',
        'Quà Tặng (Lead Magnet)',
        'Sản Phẩm Upsell',
        'Giá Bán (VND)',
        'Trạng Thái',
      ],
      sampleRow: [
        'Khách Hàng Mẫu',
        'demo@example.com',
        'Bộ 50 Prompt AI Kiếm Tiền',
        'Khóa học Tự Động Hóa MMO + Template',
        '499000',
        'Đã gửi quà',
      ],
    },
    {
      name: 'FreelanceLeads',
      headers: [
        'Nguồn Job',
        'Tiêu Đề Yêu Cầu',
        'Ngân Sách Dự Kiến',
        'Điểm Phù Hợp AI',
        'Thư Chào Giá',
        'Trạng Thái',
      ],
      sampleRow: [
        'Facebook Group / Upwork',
        'Cần build hệ thống Chatbot Telegram + Google Sheets tự động',
        '5,000,000 VND',
        '9.5/10',
        'Chào anh/chị, mình chuyên triển khai hệ thống tự động hóa Telegram + Sheets...',
        'Mới phát hiện',
      ],
    },
  ],
};

export function createShopeeMMOProject(): IProject {
  const now = new Date().toISOString();
  return {
    id: SHOPEE_MMO_PROJECT_ID,
    name: '💰 Dự án Kiếm Tiền Shopee Affiliate & Đa Kênh MMO',
    description:
      'Hệ sinh thái 10 workflow kiếm tiền tự động: Chatbot Telegram Shopee Affiliate mới, Săn Flash Sale, Reup Video gắn link, Auto Comment Facebook, TikTok KOC, SEO Review, Cashback, Digital Product, Freelance Lead & Báo cáo Doanh thu.',
    color: '#f97316',
    createdAt: now,
    updatedAt: now,
  };
}

export function createShopeeMMOWorkflows(spreadsheetId = '{{ $env.SHOPEE_SHEET_ID || "CHUA_GAN_SHEET_ID" }}'): IWorkflow[] {
  const now = new Date().toISOString();

  return [
    // 1. Chatbot Telegram Shopee Affiliate Mới (Dành riêng cho Dự án Shopee MMO)
    {
      id: 'wf_mmo_01_telegram_shopee_bot',
      name: '🤖 1. Chatbot Telegram Shopee Affiliate (Đổi Link + Săn Deal 24/7)',
      description:
        'Bot Telegram riêng cho dự án Shopee MMO: Khách/Chủ gửi link Shopee -> Tự đổi sang Link Affiliate gắn Sub ID -> AI viết review + gợi ý mã giảm giá -> Lưu Google Sheet -> Trả link kiếm hoa hồng ngay.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'n1_tg_trigger',
          name: 'Telegram Bot Shopee Trigger',
          type: 'trigger.appEvent',
          position: [80, 220],
          parameters: {
            app: 'telegram',
            event: 'message',
            botToken: '{{ $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            note: 'Nhập Bot Token riêng từ @BotFather cho dự án Shopee Affiliate hoặc dùng chung Bot chính.',
          },
        },
        {
          id: 'n2_parse_shopee',
          name: 'Tách Link Shopee & Tạo Link Affiliate',
          type: 'automation.code',
          position: [360, 220],
          parameters: {
            code: `const text = String($json.text || $json.message || '').trim();
const match = text.match(/https?:\\/\\/(?:vn\\.)?(?:shopee\\.vn|shope\\.ee|s\\.shopee\\.vn)\\/[^\\s]+/i);
const rawUrl = match ? match[0] : '';
const affiliateId = $json.affiliateId || 'vinceauto_aff';
const subId = 'tele_shopee_' + new Date().toISOString().slice(0, 10).replace(/-/g, '');
const encoded = encodeURIComponent(rawUrl || 'https://shopee.vn');
// Universal Shopee Affiliate DeepLink (thay bằng API Shopee Open / AccessTrade khi có key)
const affiliateUrl = rawUrl
  ? \`https://s.shopee.vn/an_redir?origin_link=\${encoded}&affiliate_id=\${affiliateId}&sub_id=\${subId}\`
  : '';
return {
  ...$json,
  hasShopeeLink: Boolean(rawUrl),
  rawUrl,
  affiliateUrl,
  subId,
  userPrompt: text,
};`,
          },
        },
        {
          id: 'n3_ai_copy',
          name: 'AI Viết Bài Săn Sale & Voucher',
          type: 'vince.modelRouter',
          position: [650, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Bạn là trợ lý săn deal Shopee Affiliate. Hãy viết 1 bài giới thiệu cực ngắn gọn (3-5 dòng), hấp dẫn, có emoji, nhấn mạnh lợi ích + kêu gọi bấm link mua ngay để nhận voucher. Thông tin: {{ $json.userPrompt }}. Link Affiliate: {{ $json.affiliateUrl }}',
          },
        },
        {
          id: 'n4_sheet_log',
          name: 'Google Sheets: Lưu Link Shopee Affiliate',
          type: 'piece.googleSheets.append_row',
          position: [940, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'ShopeeAffiliateHub',
            rowData:
              '["{{ Date.now() }}", "{{ $json.userPrompt }}", "{{ $json.rawUrl }}", "{{ $json.affiliateUrl }}", "Tự cập nhật", "8-15%", "{{ $json.subId }}", "Đã tạo link", "{{ new Date().toISOString().slice(0,10) }}"]',
          },
        },
        {
          id: 'n5_tg_reply',
          name: 'Telegram: Trả Link Affiliate & Nút Mua Ngay',
          type: 'vince.telegram',
          position: [1230, 220],
          parameters: {
            botToken: '{{ $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '{{ $json.chatId || "1869249751" }}',
            message:
              '🔥 *LINK SHOPEE AFFILIATE SẴN SÀNG!*\n\n{{ $json.response || $json.output }}\n\n🛒 *Link kiếm hoa hồng:* {{ $json.affiliateUrl }}\n📊 Đã tự động lưu vào Google Sheet `ShopeeAffiliateHub`!',
          },
        },
      ],
      connections: [
        { source: 'n1_tg_trigger', target: 'n2_parse_shopee' },
        { source: 'n2_parse_shopee', target: 'n3_ai_copy' },
        { source: 'n3_ai_copy', target: 'n4_sheet_log' },
        { source: 'n4_sheet_log', target: 'n5_tg_reply' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 2. Tự động Săn Flash Sale Shopee -> Đăng Kênh Telegram & Fanpage Facebook
    {
      id: 'wf_mmo_02_flash_sale_autopost',
      name: '🔥 2. Săn Flash Sale Shopee Tự Động → Đăng Telegram & Fanpage',
      description:
        'Chạy tự động vào các khung giờ Flash Sale (0h, 9h, 12h, 15h, 18h, 21h): Lọc deal giảm >40% + hoa hồng cao -> Gắn Link Affiliate -> AI viết caption -> Đăng đồng loạt Telegram Channel & Facebook Page.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'fs_1_cron',
          name: 'Lịch Khung Giờ Flash Sale',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '0 9,12,15,18,21 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 'fs_2_fetch',
          name: 'Lấy Deal Hot Giảm >40%',
          type: 'automation.code',
          position: [360, 220],
          parameters: {
            code: `// Kết nối Shopee Affiliate GraphQL API hoặc AccessTrade Deal API tại đây
const deals = [
  {
    name: 'Tai nghe Bluetooth ANC Pin 40h',
    originalPrice: 590000,
    salePrice: 249000,
    discount: '58%',
    commission: '14%',
    affiliateUrl: 'https://shope.ee/vinceauto-deal-' + Date.now().toString().slice(-4),
  },
];
return { ...deals[0], slot: new Date().getHours() + ':00' };`,
          },
        },
        {
          id: 'fs_3_ai',
          name: 'AI Viết Caption Săn Deal Chốt Đơn',
          type: 'vince.modelRouter',
          position: [650, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Viết bài đăng Facebook/Telegram săn Flash Sale Shopee cực gấp (tạo cảm giác FOMO, rõ giá gốc {{ $json.originalPrice }}đ -> chỉ còn {{ $json.salePrice }}đ, giảm {{ $json.discount }}): {{ $json.name }}. Link mua: {{ $json.affiliateUrl }}',
          },
        },
        {
          id: 'fs_4_fb',
          name: 'Facebook: Đăng Deal Lên Fanpage',
          type: 'piece.facebook.post_page',
          position: [950, 130],
          parameters: {
            message: '{{ $json.response || $json.output }}\n\n👉 Chốt đơn ngay: {{ $json.affiliateUrl }}',
          },
        },
        {
          id: 'fs_5_tg',
          name: 'Telegram: Bắn Deal Vào Kênh Săn Sale',
          type: 'vince.telegram',
          position: [950, 310],
          parameters: {
            botToken: '{{ $env.FLASH_SALE_TELEGRAM_BOT_TOKEN || $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '{{ $env.SHOPEE_CHANNEL_ID || "1869249751" }}',
            message: '⚡ *FLASH SALE {{ $json.slot }}*\n\n{{ $json.response || $json.output }}\n\n🛒 {{ $json.affiliateUrl }}',
          },
        },
        {
          id: 'fs_6_sheet',
          name: 'Google Sheets: Lưu Log FlashSaleDeals',
          type: 'piece.googleSheets.append_row',
          position: [1250, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'FlashSaleDeals',
            rowData:
              '["{{ $json.slot }}", "{{ $json.name }}", "{{ $json.originalPrice }}", "{{ $json.salePrice }}", "{{ $json.discount }}", "{{ $json.affiliateUrl }}", "Telegram + Facebook", "Đã đăng"]',
          },
        },
      ],
      connections: [
        { source: 'fs_1_cron', target: 'fs_2_fetch' },
        { source: 'fs_2_fetch', target: 'fs_3_ai' },
        { source: 'fs_3_ai', target: 'fs_4_fb' },
        { source: 'fs_3_ai', target: 'fs_5_tg' },
        { source: 'fs_4_fb', target: 'fs_6_sheet' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 3. Reup Video Review TikTok/Shopee -> Gắn Link Affiliate & Đăng Đa Kênh
    {
      id: 'wf_mmo_03_video_reup_affiliate',
      name: '🎬 3. Video Review TikTok/Reels → Tự Gắn Link Shopee Affiliate',
      description:
        'Đọc hàng đợi video review từ Google Sheet VideoAffiliateQueue -> AI tạo Hook 3 giây đầu + Caption viral + Bình luận ghim Link Shopee Affiliate -> Đăng TikTok/Facebook Reels -> Cập nhật Sheet.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'vid_1_trigger',
          name: 'Google Sheets Trigger: VideoAffiliateQueue',
          type: 'trigger.appEvent',
          position: [80, 220],
          parameters: {
            app: 'googleSheets',
            event: 'rowAdded',
            spreadsheetId,
            range: 'VideoAffiliateQueue!A:H',
          },
        },
        {
          id: 'vid_2_ai',
          name: 'AI Viết Hook 3s + Caption + Comment Ghim',
          type: 'vince.modelRouter',
          position: [380, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Tạo 1 Hook 3 giây đầu gây tò mò + Caption ngắn cho TikTok/Reels + 1 câu bình luận ghim khéo léo dẫn khách bấm Link Shopee Affiliate: {{ $json.affiliateUrl || $json.text }}',
          },
        },
        {
          id: 'vid_3_tiktok',
          name: 'TikTok: Đăng Video Kèm Giỏ Hàng / Link Bio',
          type: 'piece.tiktok.publish_video',
          position: [690, 140],
          parameters: {
            caption: '{{ $json.response || $json.output }} #shopeehaul #reviewshopee',
            videoUrl: '{{ $json.videoUrl || "" }}',
          },
        },
        {
          id: 'vid_4_fb',
          name: 'Facebook Reels: Đăng Video + Ghim Link Shopee',
          type: 'piece.facebook.post_page',
          position: [690, 310],
          parameters: {
            message: '{{ $json.response || $json.output }}\n👇 Link mua chính hãng: {{ $json.affiliateUrl }}',
          },
        },
        {
          id: 'vid_5_notify',
          name: 'Telegram: Báo Đã Đăng Video Affiliate',
          type: 'vince.telegram',
          position: [1000, 220],
          parameters: {
            botToken: '{{ $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '1869249751',
            message: '🎬 Đã xuất bản Video Review gắn Link Shopee Affiliate thành công!\n🔗 {{ $json.affiliateUrl }}',
          },
        },
      ],
      connections: [
        { source: 'vid_1_trigger', target: 'vid_2_ai' },
        { source: 'vid_2_ai', target: 'vid_3_tiktok' },
        { source: 'vid_2_ai', target: 'vid_4_fb' },
        { source: 'vid_3_tiktok', target: 'vid_5_notify' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 4. Auto Comment & Inbox Link Shopee Affiliate Facebook
    {
      id: 'wf_mmo_04_fb_auto_comment_link',
      name: '💬 4. Auto Trả Lời Bình Luận & Gửi Link Shopee Khi Khách Hỏi Giá',
      description:
        'Bắt sự kiện khách comment "xin link / giá / mua" trên Facebook -> Tìm đúng sản phẩm trong Google Sheet -> AI trả lời tự nhiên + gửi thẳng Link Shopee Affiliate vào bình luận & inbox.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'fb_1_trigger',
          name: 'Facebook Trigger: Bình Luận Mới',
          type: 'trigger.socialMedia',
          position: [80, 220],
          parameters: {
            platform: 'facebook',
            event: 'new_comment',
          },
        },
        {
          id: 'fb_2_filter',
          name: 'Lọc Comment Có Ý Định Mua',
          type: 'automation.filter',
          position: [360, 220],
          parameters: {
            field: 'comment',
            operator: 'contains',
            value: 'link',
          },
        },
        {
          id: 'fb_3_sheet',
          name: 'Tra Cứu Link Affiliate Trong Google Sheet',
          type: 'piece.googleSheets.search_row',
          position: [640, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'ShopeeAffiliateHub',
            query: '{{ $json.keyword || $json.comment }}',
          },
        },
        {
          id: 'fb_4_reply',
          name: 'Facebook: Tự Động Gửi Link Shopee + Mã Giảm',
          type: 'piece.facebook.reply_comment',
          position: [930, 220],
          parameters: {
            message:
              'Dạ link sản phẩm chính hãng đang giảm giá sâu ở đây ạ 👉 {{ $json.affiliateUrl || "https://shopee.vn" }} (Bấm vào để nhận thêm voucher Freeship Extra nhé!)',
          },
        },
      ],
      connections: [
        { source: 'fb_1_trigger', target: 'fb_2_filter' },
        { source: 'fb_2_filter', target: 'fb_3_sheet' },
        { source: 'fb_3_sheet', target: 'fb_4_reply' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 5. TikTok Shop Affiliate & KOC Kịch Bản Viral Tự Động
    {
      id: 'wf_mmo_05_tiktok_koc_scripts',
      name: '📱 5. TikTok Shop Affiliate — AI Sinh Kịch Bản KOC Hoa Hồng 15-30%',
      description:
        'Mỗi sáng 08:00: Quét top sản phẩm hoa hồng cao -> AI viết 3 kịch bản video ngắn 30s (Hook - Nỗi đau - Giải pháp - CTA giỏ hàng vàng) -> Lưu Google Sheet TikTokKOCScripts & gửi Telegram.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'koc_1_cron',
          name: 'Lịch 08:00 Sáng Hàng Ngày',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '0 8 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 'koc_2_ai',
          name: 'AI Sinh 3 Kịch Bản Video KOC 30 Giây',
          type: 'vince.modelRouter',
          position: [380, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Đề xuất 3 sản phẩm ngách gia dụng/công nghệ đang trend có hoa hồng Affiliate 15-30% trên TikTok Shop & Shopee. Với mỗi sản phẩm, viết kịch bản video 30 giây gồm: [Hook 3s], [Nội dung chính], [CTA bấm giỏ hàng vàng].',
          },
        },
        {
          id: 'koc_3_sheet',
          name: 'Google Sheets: Lưu TikTokKOCScripts',
          type: 'piece.googleSheets.append_row',
          position: [690, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'TikTokKOCScripts',
            rowData:
              '["Kịch bản KOC {{ new Date().toISOString().slice(0,10) }}", "15-30%", "Hook AI", "{{ $json.response || $json.output }}", "Bấm giỏ hàng góc trái", "", "Sẵn sàng quay"]',
          },
        },
        {
          id: 'koc_4_tg',
          name: 'Telegram: Gửi Kịch Bản Quay Video Sáng Nay',
          type: 'vince.telegram',
          position: [990, 220],
          parameters: {
            botToken: '{{ $env.VIDEO_AI_TELEGRAM_BOT_TOKEN || $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '1869249751',
            message: '📱 *KỊCH BẢN TIKTOK KOC HÔM NAY:*\n\n{{ $json.response || $json.output }}',
          },
        },
      ],
      connections: [
        { source: 'koc_1_cron', target: 'koc_2_ai' },
        { source: 'koc_2_ai', target: 'koc_3_sheet' },
        { source: 'koc_3_sheet', target: 'koc_4_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 6. Blog / Website Review So Sánh Giá SEO (Thu nhập kép Affiliate + AdSense)
    {
      id: 'wf_mmo_06_seo_review_blog',
      name: '📰 6. Tự Động Viết Bài Review SEO So Sánh Giá (Affiliate + AdSense)',
      description:
        'Lấy từ khóa từ Google Sheet SEOReviewKeywords -> AI viết bài Review Top 5 chuẩn SEO 1.500 từ có bảng so sánh + nút Mua Shopee/Lazada -> Đẩy qua Webhook đăng WordPress/Blog kiếm tiền thụ động 24/7.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'seo_1_cron',
          name: 'Lịch Viết Bài SEO (10:00 Hàng Ngày)',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '0 10 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 'seo_2_ai',
          name: 'AI Viết Bài Review Top 5 Chuẩn SEO',
          type: 'vince.modelRouter',
          position: [380, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Viết bài blog chuẩn SEO (HTML/Markdown) tiêu đề "Top 5 sản phẩm công nghệ/gia dụng đáng mua dưới 500K", gồm bảng so sánh thông số, ưu nhược điểm, FAQ và chèn nút CTA [Xem Giá Ưu Đãi Trên Shopee].',
          },
        },
        {
          id: 'seo_3_http',
          name: 'Đăng Bài Lên Blog / WordPress (Webhook)',
          type: 'automation.http',
          position: [690, 220],
          parameters: {
            method: 'POST',
            url: '{{ $env.WP_WEBHOOK_URL || "https://httpbin.org/post" }}',
            body: '{"title":"Review Top 5 Sản Phẩm Hot","content":"{{ $json.response || $json.output }}"}',
          },
        },
        {
          id: 'seo_4_sheet',
          name: 'Google Sheets: Cập Nhật SEOReviewKeywords',
          type: 'piece.googleSheets.append_row',
          position: [990, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'SEOReviewKeywords',
            rowData:
              '["top sản phẩm dưới 500k", "Review Top 5 Chuẩn SEO", "https://shopee.vn", "", "Đã xuất bản", "Hoàn thành"]',
          },
        },
      ],
      connections: [
        { source: 'seo_1_cron', target: 'seo_2_ai' },
        { source: 'seo_2_ai', target: 'seo_3_http' },
        { source: 'seo_3_http', target: 'seo_4_sheet' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 7. Bot So Sánh Giá & Cashback Đa Sàn (Shopee - Lazada - Tiki)
    {
      id: 'wf_mmo_07_cashback_multisite',
      name: '📊 7. So Sánh Giá & Cashback Đa Sàn (Shopee / Lazada / Tiki)',
      description:
        'Webhook nhận tên sản phẩm khách cần mua -> Tự tạo link so sánh Shopee, Lazada, Tiki qua mạng lưới AccessTrade/Ecomobi -> Chọn link hoa hồng cao nhất & chia hoàn tiền giữ chân khách hàng quay lại.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'cb_1_webhook',
          name: 'Webhook Nhận Yêu Cầu So Sánh Giá',
          type: 'trigger.webhook',
          position: [80, 220],
          parameters: {
            path: 'cashback-compare',
            method: 'POST',
          },
        },
        {
          id: 'cb_2_code',
          name: 'Tạo Link Affiliate Đa Sàn (Shopee/Lazada/Tiki)',
          type: 'automation.code',
          position: [380, 220],
          parameters: {
            code: `const q = encodeURIComponent($json.query || $json.product || 'tai nghe bluetooth');
return {
  product: $json.query || 'Sản phẩm',
  shopeeLink: 'https://shopee.vn/search?keyword=' + q,
  lazadaLink: 'https://www.lazada.vn/catalog/?q=' + q,
  tikiLink: 'https://tiki.vn/search?q=' + q,
  estimatedCashback: '3% - 8%',
};`,
          },
        },
        {
          id: 'cb_3_sheet',
          name: 'Google Sheets: Lưu Yêu Cầu Cashback',
          type: 'piece.googleSheets.append_row',
          position: [690, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'ShopeeAffiliateHub',
            rowData:
              '["CB_{{ Date.now() }}", "{{ $json.product }}", "{{ $json.shopeeLink }}", "{{ $json.shopeeLink }}", "So sánh đa sàn", "{{ $json.estimatedCashback }}", "cashback_bot", "Đã trả kết quả", "{{ new Date().toISOString().slice(0,10) }}"]',
          },
        },
      ],
      connections: [
        { source: 'cb_1_webhook', target: 'cb_2_code' },
        { source: 'cb_2_code', target: 'cb_3_sheet' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 8. Phễu Bán Sản Phẩm Số (Ebook, Template, Khóa Học) — Lợi nhuận ~95%
    {
      id: 'wf_mmo_08_digital_product_funnel',
      name: '📧 8. Phễu Bán Sản Phẩm Số Tự Động (Ebook / Template / Prompt Pack)',
      description:
        'Khách đăng ký nhận quà miễn phí -> Lưu Google Sheet DigitalLeads -> Gửi quà qua Gmail -> Chờ 24h (Flow Wait) -> AI gửi chuỗi email bán Ebook/Template + thanh toán tự động VietQR/MoMo.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'dp_1_form',
          name: 'Form Đăng Ký Nhận Quà Miễn Phí',
          type: 'trigger.form',
          position: [80, 220],
          parameters: {
            formTitle: 'Nhận Bộ Template & Prompt Kiếm Tiền Miễn Phí',
          },
        },
        {
          id: 'dp_2_sheet',
          name: 'Google Sheets: Lưu Khách DigitalLeads',
          type: 'piece.googleSheets.append_row',
          position: [360, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'DigitalLeads',
            rowData:
              '["{{ $json.name || \'Khách mới\' }}", "{{ $json.email || \'lead@example.com\' }}", "Bộ 50 Prompt AI", "Gói Template Pro 499K", "499000", "Mới đăng ký"]',
          },
        },
        {
          id: 'dp_3_gmail',
          name: 'Gmail: Gửi Quà Tặng Ngay Lập Tức',
          type: 'piece.gmail.send_email',
          position: [640, 220],
          parameters: {
            to: '{{ $json.email || "lead@example.com" }}',
            subject: '🎁 Quà tặng Bộ 50 Prompt AI & Quy trình Tự Động Hóa của bạn',
            body: 'Chào {{ $json.name || "bạn" }}, cảm ơn bạn đã đăng ký! Đây là link tải tài liệu miễn phí của bạn.',
          },
        },
        {
          id: 'dp_4_wait',
          name: 'Đợi 24 Giờ Trước Khi Upsell',
          type: 'flow.wait',
          position: [910, 220],
          parameters: {
            amount: 5,
            unit: 'seconds',
            note: 'Chỉnh thành 24 hours khi chạy thật.',
          },
        },
        {
          id: 'dp_5_upsell',
          name: 'AI Viết Email Upsell Sản Phẩm Số',
          type: 'vince.modelRouter',
          position: [1180, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Viết 1 email ngắn chân thành giới thiệu Gói Template Tự Động Hóa Pro (499K, ưu đãi giảm 40% trong 24h) cho khách hàng {{ $json.name || "bạn" }} đã nhận quà miễn phí hôm qua.',
          },
        },
      ],
      connections: [
        { source: 'dp_1_form', target: 'dp_2_sheet' },
        { source: 'dp_2_sheet', target: 'dp_3_gmail' },
        { source: 'dp_3_gmail', target: 'dp_4_wait' },
        { source: 'dp_4_wait', target: 'dp_5_upsell' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 9. Săn Job Freelance & Khách Hàng Doanh Nghiệp Tự Động
    {
      id: 'wf_mmo_09_freelance_lead_hunter',
      name: '🎯 9. Săn Job Freelance & Khách Doanh Nghiệp Tự Động (Bán Dịch Vụ AI)',
      description:
        'Mỗi 4 giờ quét nguồn tuyển dụng / dự án tự động hóa & thiết kế web -> AI chấm điểm độ phù hợp + soạn sẵn thư chào giá -> Lưu Google Sheet FreelanceLeads & báo Telegram chốt đơn ngay.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'fl_1_cron',
          name: 'Quét Job Mới Mỗi 4 Giờ',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '0 */4 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 'fl_2_scraper',
          name: 'Quét Danh Sách Dự Án Freelance',
          type: 'vince.scraper',
          position: [360, 220],
          parameters: {
            url: 'https://remoteok.com/api',
            selector: 'body',
          },
        },
        {
          id: 'fl_3_ai',
          name: 'AI Lọc Job Ngân Sách Cao & Viết Proposal',
          type: 'vince.modelRouter',
          position: [650, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Từ danh sách job mới, hãy lọc ra 3 job phù hợp nhất với dịch vụ Automation / Chatbot / Web / AI, chấm điểm 1-10 và viết sẵn 1 đoạn chào giá ngắn gọn, thuyết phục bằng tiếng Việt/Anh.',
          },
        },
        {
          id: 'fl_4_sheet',
          name: 'Google Sheets: Lưu FreelanceLeads',
          type: 'piece.googleSheets.append_row',
          position: [940, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'FreelanceLeads',
            rowData:
              '["Remote/Group", "Job AI Automation mới", "3-15 triệu", "9/10", "{{ $json.response || $json.output }}", "Cần gửi chào giá"]',
          },
        },
        {
          id: 'fl_5_tg',
          name: 'Telegram: Bắn Job Ngon Kèm Mẫu Chào Giá',
          type: 'vince.telegram',
          position: [1220, 220],
          parameters: {
            botToken: '{{ $env.MMO_ADMIN_TELEGRAM_BOT_TOKEN || $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '1869249751',
            message: '🎯 *PHÁT HIỆN JOB FREELANCE MỚI:*\n\n{{ $json.response || $json.output }}',
          },
        },
      ],
      connections: [
        { source: 'fl_1_cron', target: 'fl_2_scraper' },
        { source: 'fl_2_scraper', target: 'fl_3_ai' },
        { source: 'fl_3_ai', target: 'fl_4_sheet' },
        { source: 'fl_4_sheet', target: 'fl_5_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },

    // 10. Báo Cáo Doanh Thu & Hoa Hồng Đa Kênh Hàng Ngày Về Telegram
    {
      id: 'wf_mmo_10_daily_revenue_report',
      name: '📈 10. Báo Cáo Hoa Hồng & Doanh Thu Đa Kênh Mỗi Tối (21:00)',
      description:
        'Chạy tự động lúc 21:00 mỗi tối: Tổng hợp dữ liệu từ Google Sheet Shopee Affiliate, Flash Sale, Digital Leads, Freelance -> AI phân tích kênh nào ra tiền nhiều nhất & gợi ý tối ưu ngày mai -> Gửi Telegram.',
      projectId: SHOPEE_MMO_PROJECT_ID,
      active: false,
      nodes: [
        {
          id: 'rp_1_cron',
          name: 'Lịch 21:00 Mỗi Tối',
          type: 'trigger.cron',
          position: [80, 220],
          parameters: {
            cronExpression: '0 21 * * *',
            timezone: 'Asia/Ho_Chi_Minh',
          },
        },
        {
          id: 'rp_2_sheet',
          name: 'Đọc Dữ Liệu Google Sheet ShopeeAffiliateHub',
          type: 'piece.googleSheets.search_row',
          position: [380, 220],
          parameters: {
            spreadsheetId,
            sheetName: 'ShopeeAffiliateHub',
            query: '',
          },
        },
        {
          id: 'rp_3_ai',
          name: 'AI Phân Tích ROI & Đề Xuất Ngày Mai',
          type: 'vince.modelRouter',
          position: [690, 220],
          parameters: {
            provider: 'agy',
            model: 'orcarouter/free',
            prompt:
              'Đóng vai Giám đốc Tăng trưởng MMO. Dựa trên dữ liệu hoạt động hôm nay ({{ JSON.stringify($json) }}), hãy tóm tắt báo cáo doanh thu/số link đã chạy và đề xuất 3 hành động cụ thể cho ngày mai để tăng đơn Shopee Affiliate & bán sản phẩm số.',
          },
        },
        {
          id: 'rp_4_tg',
          name: 'Telegram: Gửi Báo Cáo Doanh Thu Cuối Ngày',
          type: 'vince.telegram',
          position: [1000, 220],
          parameters: {
            botToken: '{{ $env.MMO_ADMIN_TELEGRAM_BOT_TOKEN || $env.SHOPEE_TELEGRAM_BOT_TOKEN || $env.TELEGRAM_BOT_TOKEN }}',
            chatId: '1869249751',
            message: '📈 *BÁO CÁO MMO CUỐI NGÀY ({{ new Date().toISOString().slice(0,10) }}):*\n\n{{ $json.response || $json.output }}',
          },
        },
      ],
      connections: [
        { source: 'rp_1_cron', target: 'rp_2_sheet' },
        { source: 'rp_2_sheet', target: 'rp_3_ai' },
        { source: 'rp_3_ai', target: 'rp_4_tg' },
      ],
      createdAt: now,
      updatedAt: now,
    },
  ];
}
