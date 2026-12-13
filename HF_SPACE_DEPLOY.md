# 🚀 Triển khai `@ChinaVideo_bot` miễn phí 0đ trên HuggingFace Spaces (16 GB RAM • 2 vCPU)

**Ưu điểm so với Render Free:**
- **16 GB RAM** (gấp 32 lần Render Free 512 MB) → xử lý mượt video 30–60 phút!
- Cài sẵn **Node 20 + Python 3 + FFmpeg + yt-dlp + KorvaTTS (44.1kHz) + PySceneDetect + MoviePy** trong [Dockerfile.hf](Dockerfile.hf).
- **0đ vĩnh viễn**, **không cần thẻ Visa/Mastercard**.

## Cách tạo Space trong 2 phút
1. Vào [huggingface.co/new-space](https://huggingface.co/new-space) (đăng nhập tài khoản HuggingFace miễn phí).
2. Điền:
   - **Space name:** `chinavideo-studio`
   - **SDK:** chọn **Docker** → **Blank**
   - **Hardware:** **CPU basic — 2 vCPU • 16 GB RAM (Free)**
   - **Visibility:** Public hoặc Private đều miễn phí!
3. Vào tab **Settings → Variables and secrets** của Space, thêm các Secrets (copy từ `backend/.env`):
   - `CHINA_VIDEO_BOT_TOKEN`
   - `LOCAL_ONLY_BOT_KEYS` = `CHINA_VIDEO_BOT_TOKEN` *(để Space chạy riêng `@ChinaVideo_bot`, không tranh với `@vince_mmo_admin_bot` trên Render)*
   - `CLOUDFLARE_AI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID`, `OPENROUTER_API_KEY`, `GITHUB_BACKUP_TOKEN`
   - `FACEBOOK_TIEU_VINH_PAGE_ID`, `FACEBOOK_TIEU_VINH_TOKEN`
   - `YOUTUBE_COOKIES_B64`
   - `PUBLIC_URL` = `https://<ten-user-hf>-chinavideo-studio.hf.space`
4. Push repo `vinh0407/VinceAutoN8N` lên Space (đổi tên `Dockerfile.hf` thành `Dockerfile` trong Space) → HuggingFace tự build và chạy **24/7 0đ**!
