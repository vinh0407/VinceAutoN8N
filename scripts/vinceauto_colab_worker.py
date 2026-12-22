"""
VinceAuto — Google Colab Video Worker (0đ • 12GB RAM • Băng thông Google)
=========================================================================
Dán toàn bộ file này vào 1 cell trên https://colab.research.google.com và bấm Run.
Chức năng:
1. Đọc 2 bảng hàng chờ từ Google Sheet qua Apps Script Webhook:
   - HangCho_ChineseVideo (category: "queueChinaVideo")
   - HangCho_ConMeo       (category: "queueCatnAi")
2. Tải video bằng yt-dlp trực tiếp trên băng thông Google (không tốn băng thông Render/PC).
3. Chỉnh sửa video bằng FFmpeg (scale/crop 9:16 dọc 720x1280, tối ưu dung lượng faststart).
4. Lưu file thành phẩm lên Google Drive (nếu bạn mount Drive) hoặc cập nhật lại cột
   "Link Ảnh/Drive" & "Trạng Thái" trong Google Sheet, sau đó xóa ngay file tạm trên Colab!
"""

import json
import os
import subprocess
import tempfile
import urllib.request
from pathlib import Path

# === CẤU HÌNH ===
APPS_SCRIPT_WEBHOOK_URL = os.environ.get("APPS_SCRIPT_WEBHOOK_URL", "").strip()
CATEGORIES = ["queueChinaVideo", "queueCatnAi"]
DRIVE_OUTPUT_DIR = Path("/content/drive/MyDrive/ChinaVideo/Video_Da_Chinh_Sua")
MAX_ITEMS_PER_RUN = 5


def post_webhook(payload: dict) -> dict:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        APPS_SCRIPT_WEBHOOK_URL,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def ensure_tools():
    subprocess.run(["pip", "install", "-q", "-U", "yt-dlp"], check=False)


def process_one(category: str, row: dict):
    row_id = row.get("id", "")
    url = row.get("sourceUrl", "").strip()
    if not row_id or not url:
        return
    print(f"[{category}] Đang xử lý: {row_id} -> {url}")
    post_webhook({"action": "updateStatus", "category": category, "id": row_id, "status": "🔄 Colab đang tải & chỉnh"})

    with tempfile.TemporaryDirectory() as tmp:
        raw_path = Path(tmp) / f"{row_id}_raw.mp4"
        out_path = Path(tmp) / f"{row_id}_edited.mp4"

        dl = subprocess.run(
            ["yt-dlp", "--no-playlist", "-f", "best[height<=720][ext=mp4]/best", "-o", str(raw_path), url],
            capture_output=True,
            text=True,
        )
        if dl.returncode != 0 or not raw_path.exists():
            post_webhook(
                {
                    "action": "updateStatus",
                    "category": category,
                    "id": row_id,
                    "status": f"❌ Lỗi tải Colab: {dl.stderr[-120:].strip()}",
                }
            )
            return

        # Chỉnh video dọc 9:16 nhẹ băng thông + faststart
        ff = subprocess.run(
            [
                "ffmpeg", "-y", "-i", str(raw_path),
                "-vf", "scale=720:1280:force_original_aspect_ratio=decrease,pad=720:1280:(ow-iw)/2:(oh-ih)/2",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "26",
                "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart",
                str(out_path),
            ],
            capture_output=True,
            text=True,
        )
        if ff.returncode != 0 or not out_path.exists():
            post_webhook(
                {"action": "updateStatus", "category": category, "id": row_id, "status": "❌ Lỗi FFmpeg Colab"}
            )
            return

        # Nếu đã mount Google Drive thì lưu vào Drive & ghi link lại vào Sheet
        drive_note = ""
        if DRIVE_OUTPUT_DIR.parent.exists():
            DRIVE_OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
            final_file = DRIVE_OUTPUT_DIR / f"{row_id}.mp4"
            final_file.write_bytes(out_path.read_bytes())
            drive_note = str(final_file)

        post_webhook(
            {
                "action": "updateStatus",
                "category": category,
                "id": row_id,
                "status": "✅ Colab đã chỉnh xong (chờ đăng)",
                "driveOrAssetUrl": drive_note,
            }
        )
        print(f"[{category}] Xong {row_id} (đã xóa file tạm cục bộ).")


def main():
    if not APPS_SCRIPT_WEBHOOK_URL.startswith("http"):
        raise SystemExit("Hãy đặt APPS_SCRIPT_WEBHOOK_URL trước khi chạy!")
    ensure_tools()
    for cat in CATEGORIES:
        res = post_webhook({"action": "listQueue", "category": cat})
        rows = res.get("rows", []) if res.get("ok") else []
        pending = [r for r in rows if "đã chỉnh xong" not in r.get("status", "").lower()]
        print(f"=== {cat}: {len(pending)} video chờ ===")
        for item in pending[:MAX_ITEMS_PER_RUN]:
            process_one(cat, item)
    # Tối ưu lại không gian bảng hàng chờ (xóa dòng trống / dòng đã đăng)
    print("Compact:", post_webhook({"action": "compact", "category": "all"}))


if __name__ == "__main__":
    main()
