"""
Vince Google Studio Bridge — Links Telegram Assistant Vince (@vince_mmo_admin_bot)
to personal Google Gemini Pro (Imagen 4) & Google Flow (Veo 3) via thu.dvc75@gmail.com.

Usage:
  python scripts/google_studio_bridge.py --login   # One-time login for thu.dvc75@gmail.com
  python scripts/google_studio_bridge.py           # Run 24/7 bridge worker
"""
import argparse
import base64
import json
import os
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT_DIR = Path(__file__).resolve().parent.parent
ENV_PATH = ROOT_DIR / "backend" / ".env"
PROFILE_DIR = ROOT_DIR / "data" / "chrome-google-pro-thu-dvc75"


def load_env(path: Path) -> dict:
    env = {}
    if not path.exists():
        return env
    for raw_line in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        env[k.strip()] = v.strip().strip('"').strip("'")
    return env


ENV = load_env(ENV_PATH)
BACKEND_URL = (
    os.environ.get("VINCE_BACKEND_URL")
    or ENV.get("VINCE_BACKEND_URL")
    or "https://vinceauto-backend.onrender.com"
).rstrip("/")
BOT_TOKEN = os.environ.get("ANTIGRAVITY_BOT_TOKEN") or ENV.get("ANTIGRAVITY_BOT_TOKEN") or ""
BRIDGE_KEY = (
    os.environ.get("STUDIO_BRIDGE_SECRET")
    or ENV.get("STUDIO_BRIDGE_SECRET")
    or (BOT_TOKEN[-16:] if BOT_TOKEN else "")
)
PRIMARY_EMAIL = (
    os.environ.get("GOOGLE_PRIMARY_EMAIL")
    or ENV.get("GOOGLE_PRIMARY_EMAIL")
    or "thu.dvc75@gmail.com"
)


def api_post(path: str, payload: dict) -> dict:
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{BACKEND_URL}{path}",
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "x-bridge-key": BRIDGE_KEY,
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def tg_send_message(chat_id: str, text: str):
    if not BOT_TOKEN:
        return
    data = json.dumps({"chat_id": chat_id, "text": text[:3950]}).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
        data=data,
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    try:
        urllib.request.urlopen(req, timeout=20).read()
    except Exception as e:
        print(f"[Telegram] sendMessage error: {e}")


def tg_send_media(chat_id: str, method: str, field_name: str, filename: str, mime: str, content: bytes, caption: str):
    if not BOT_TOKEN:
        return
    boundary = "----VinceBridgeBoundary7MA4YWxkTrZu0gW"
    parts = []
    for k, v in [("chat_id", str(chat_id)), ("caption", caption[:1000])]:
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
        )
    parts.append(
        (
            f"--{boundary}\r\n"
            f"Content-Disposition: form-data; name=\"{field_name}\"; filename=\"{filename}\"\r\n"
            f"Content-Type: {mime}\r\n\r\n"
        ).encode("utf-8")
        + content
        + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(parts)
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{BOT_TOKEN}/{method}",
        data=body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        resp.read()


def launch_context(p, headless: bool = False):
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    kwargs = dict(
        user_data_dir=str(PROFILE_DIR),
        headless=headless,
        viewport={"width": 1366, "height": 900},
        args=["--disable-blink-features=AutomationControlled"],
    )
    try:
        return p.chromium.launch_persistent_context(channel="chrome", **kwargs)
    except Exception:
        return p.chromium.launch_persistent_context(**kwargs)


def run_gemini_image_job(context, job: dict):
    page = context.new_page()
    try:
        page.goto("https://gemini.google.com/app", wait_until="domcontentloaded", timeout=45000)
        page.wait_for_timeout(3500)

        if "accounts.google.com" in page.url:
            raise RuntimeError(
                f"Phiên đăng nhập {PRIMARY_EMAIL} đã hết hạn. Vui lòng chạy start-google-studio-bridge.bat --login để đăng nhập lại."
            )

        # Snapshot existing large images so we only grab the newly generated one
        existing_srcs = set(
            page.evaluate(
                """() => Array.from(document.querySelectorAll('img'))
                  .filter(i => i.naturalWidth >= 256)
                  .map(i => i.src)"""
            )
        )

        prompt_box = page.locator(
            'div[contenteditable="true"][role="textbox"], rich-textarea div[contenteditable="true"], textarea'
        ).first
        prompt_box.wait_for(state="visible", timeout=20000)
        prompt_box.click()
        prompt_box.fill(f"Generate a high-resolution image: {job['prompt']}")
        page.wait_for_timeout(400)
        page.keyboard.press("Enter")

        # Wait up to 90s for a new generated image (>= 256px)
        new_src = None
        deadline = time.time() + 90
        while time.time() < deadline:
            page.wait_for_timeout(2500)
            imgs = page.evaluate(
                """() => Array.from(document.querySelectorAll('img'))
                  .filter(i => i.complete && i.naturalWidth >= 256 && i.src)
                  .map(i => ({ src: i.src, w: i.naturalWidth, h: i.naturalHeight }))"""
            )
            for item in reversed(imgs):
                src = item["src"]
                if src not in existing_srcs and ("googleusercontent" in src or src.startswith("blob:") or src.startswith("data:image")):
                    new_src = src
                    break
            if new_src:
                break

        if not new_src:
            raise RuntimeError("Gemini Pro chưa trả về ảnh trong 90 giây (có thể cần kiểm tra lại tab Gemini).")

        # Download bytes inside authenticated browser context
        b64_img = page.evaluate(
            """async (url) => {
              const res = await fetch(url);
              const blob = await res.blob();
              return await new Promise((resolve, reject) => {
                const r = new FileReader();
                r.onloadend = () => resolve(String(r.result || '').split(',')[1] || '');
                r.onerror = reject;
                r.readAsDataURL(blob);
              });
            }""",
            new_src,
        )
        img_bytes = base64.b64decode(b64_img)
        tg_send_media(
            job["chatId"],
            "sendPhoto",
            "photo",
            f"gemini_pro_{job['id']}.png",
            "image/png",
            img_bytes,
            f"✨ Ảnh gốc render từ Google Gemini Pro ({PRIMARY_EMAIL}):\n{job['rawIdea']}",
        )
    finally:
        page.close()


def run_flow_video_job(context, job: dict):
    page = context.new_page()
    try:
        page.goto("https://labs.google/fx/tools/flow", wait_until="domcontentloaded", timeout=45000)
        page.wait_for_timeout(4500)

        if "accounts.google.com" in page.url:
            raise RuntimeError(
                f"Phiên đăng nhập {PRIMARY_EMAIL} đã hết hạn. Vui lòng chạy start-google-studio-bridge.bat --login để đăng nhập lại."
            )

        # Click "New project" if present on Flow home
        new_proj = page.locator('button:has-text("New project"), a:has-text("New project"), button:has-text("Create with Flow")').first
        try:
            if new_proj.is_visible(timeout=4000):
                new_proj.click()
                page.wait_for_timeout(3000)
        except Exception:
            pass

        existing_videos = set(
            page.evaluate(
                """() => Array.from(document.querySelectorAll('video, video source'))
                  .map(v => v.src || v.currentSrc)
                  .filter(Boolean)"""
            )
        )

        prompt_box = page.locator('textarea, div[contenteditable="true"][role="textbox"]').first
        prompt_box.wait_for(state="visible", timeout=25000)
        prompt_box.click()
        prompt_box.fill(job["prompt"])
        page.wait_for_timeout(500)

        # Submit via Generate button or Enter
        gen_btn = page.locator('button[aria-label*="Generate"], button:has-text("Generate"), button[type="submit"]').first
        try:
            if gen_btn.is_visible(timeout=2500):
                gen_btn.click()
            else:
                page.keyboard.press("Enter")
        except Exception:
            page.keyboard.press("Enter")

        # Wait up to 210s for Veo 3 video to finish rendering
        new_video_src = None
        deadline = time.time() + 210
        while time.time() < deadline:
            page.wait_for_timeout(4000)
            vids = page.evaluate(
                """() => Array.from(document.querySelectorAll('video, video source'))
                  .map(v => v.src || v.currentSrc)
                  .filter(Boolean)"""
            )
            for src in reversed(vids):
                if src not in existing_videos:
                    new_video_src = src
                    break
            if new_video_src:
                break

        if not new_video_src:
            raise RuntimeError("Google Flow (Veo 3) chưa xuất video trong 3.5 phút. Vui lòng kiểm tra trực tiếp trên Flow.")

        b64_vid = page.evaluate(
            """async (url) => {
              const res = await fetch(url);
              const blob = await res.blob();
              return await new Promise((resolve, reject) => {
                const r = new FileReader();
                r.onloadend = () => resolve(String(r.result || '').split(',')[1] || '');
                r.onerror = reject;
                r.readAsDataURL(blob);
              });
            }""",
            new_video_src,
        )
        vid_bytes = base64.b64decode(b64_vid)
        tg_send_media(
            job["chatId"],
            "sendVideo",
            "video",
            f"google_flow_veo3_{job['id']}.mp4",
            "video/mp4",
            vid_bytes,
            f"🎬 Video gốc render từ Google Flow — Veo 3 ({PRIMARY_EMAIL}):\n{job['rawIdea']}",
        )
    finally:
        page.close()


def main():
    parser = argparse.ArgumentParser(description="Vince Google Gemini Pro & Flow Bridge")
    parser.add_argument("--login", action="store_true", help="Open browser to sign into thu.dvc75@gmail.com once")
    parser.add_argument("--headless", action="store_true", help="Run browser headless after login")
    args = parser.parse_args()

    if not BRIDGE_KEY or not BOT_TOKEN:
        print("[ERROR] Thiếu ANTIGRAVITY_BOT_TOKEN trong backend/.env!")
        sys.exit(1)

    with sync_playwright() as p:
        context = launch_context(p, headless=args.headless and not args.login)
        if args.login:
            gemini_login = (
                f"https://accounts.google.com/AccountChooser?Email={urllib.parse.quote(PRIMARY_EMAIL)}"
                f"&continue={urllib.parse.quote('https://gemini.google.com/app')}"
            )
            p1 = context.pages[0] if context.pages else context.new_page()
            p1.goto(gemini_login, wait_until="domcontentloaded")
            p2 = context.new_page()
            p2.goto("https://labs.google/fx/tools/flow", wait_until="domcontentloaded")
            print(f"\n✅ Đã mở Chrome cho tài khoản {PRIMARY_EMAIL}.")
            print("👉 Đăng nhập Gemini Pro & Google Flow xong, bấm ENTER ở cửa sổ này để lưu phiên & chạy Bridge...")
            try:
                input()
            except EOFError:
                pass
            context.close()
            print("✅ Đã lưu phiên đăng nhập! Chạy lại không cần --login để bắt đầu nhận lệnh từ Telegram.")
            return

        print(f"🚀 Vince Google Studio Bridge ONLINE!")
        print(f"   • Account : {PRIMARY_EMAIL}")
        print(f"   • Backend : {BACKEND_URL}")
        print(f"   • Profile : {PROFILE_DIR}\n")

        while True:
            try:
                res = api_post("/api/studio/jobs/claim", {"email": PRIMARY_EMAIL})
                job = res.get("job")
                if job:
                    print(f"⚡ Nhận lệnh [{job['id']}] ({job['kind']}): {job['rawIdea']}")
                    try:
                        if job["kind"] == "gemini_image":
                            run_gemini_image_job(context, job)
                        elif job["kind"] == "flow_video":
                            run_flow_video_job(context, job)
                        api_post(f"/api/studio/jobs/{job['id']}/complete", {"ok": True})
                        print(f"✅ Hoàn tất [{job['id']}] và đã gửi lên Telegram!")
                    except Exception as job_err:
                        err_msg = str(job_err)
                        print(f"❌ Lỗi [{job['id']}]: {err_msg}")
                        api_post(f"/api/studio/jobs/{job['id']}/complete", {"ok": False, "error": err_msg})
                        tg_send_message(
                            job["chatId"],
                            f"⚠️ Cầu nối Google Studio ({PRIMARY_EMAIL}) gặp sự cố khi render mã `{job['id']}`:\n{err_msg}",
                        )
            except Exception as loop_err:
                print(f"[Bridge] Poll error: {loop_err}")
            time.sleep(5)


if __name__ == "__main__":
    main()
