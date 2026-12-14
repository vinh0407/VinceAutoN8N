"""
Playwright Persistent Browser Auto-Uploader for TikTok Studio (@ct.na.ma) & YouTube Studio (Thế Vinh)
Usage:
  Login once:   python scripts/social_browser_uploader.py --login
  Upload video: python scripts/social_browser_uploader.py --platform <tiktok|youtube_full|youtube_shorts> --video <path> --title <title> --caption <caption_file>
Prints JSON on stdout: {"ok": true, "postUrl": "..."} or {"ok": false, "error": "..."}
"""
import argparse
import json
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PROFILE_DIR = ROOT / "data" / "browser-profiles" / "social_uploader"
PROFILE_DIR.mkdir(parents=True, exist_ok=True)


def run_login():
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(PROFILE_DIR),
            headless=False,
            channel="chrome",
            args=["--disable-blink-features=AutomationControlled"],
        )
        p1 = ctx.pages[0] if ctx.pages else ctx.new_page()
        p1.goto("https://www.tiktok.com/tiktokstudio/upload", wait_until="domcontentloaded")
        p2 = ctx.new_page()
        p2.goto("https://studio.youtube.com", wait_until="domcontentloaded")
        print("LOGIN_BROWSER_OPEN: Dang nhap TikTok Studio va YouTube Studio roi dong trinh duyet!")
        try:
            while len(ctx.pages) > 0:
                time.sleep(1)
        except Exception:
            pass
        ctx.close()


def upload_youtube(video_path: Path, title: str, description: str, is_shorts: bool) -> dict:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(PROFILE_DIR),
            headless=False,
            channel="chrome",
            args=["--disable-blink-features=AutomationControlled"],
        )
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.goto("https://studio.youtube.com", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_timeout(4000)

            if "accounts.google.com" in page.url:
                return {"ok": False, "error": "Chưa đăng nhập YouTube Studio trong profile tự động — hãy nhấp đúp login-social-uploader.bat 1 lần!"}

            # Click Create -> Upload videos (or direct upload icon)
            for sel in ["#upload-icon", "ytcp-button#create-icon", 'button[aria-label*="Create"]', 'button[aria-label*="Tạo"]']:
                loc = page.locator(sel).first
                if loc.count() > 0:
                    loc.click()
                    page.wait_for_timeout(1200)
                    break

            for sel in ['tp-yt-paper-item#text-item-0', 'text="Upload videos"', 'text="Tải video lên"']:
                loc = page.locator(sel).first
                if loc.count() > 0:
                    loc.click()
                    page.wait_for_timeout(1200)
                    break

            file_input = page.locator('input[type="file"]').first
            file_input.set_input_files(str(video_path))
            page.wait_for_timeout(5000)

            # Fill Title & Description
            clean_title = (title + (" #Shorts" if is_shorts and "#shorts" not in title.lower() else ""))[:98]
            textboxes = page.locator('#textbox[contenteditable="true"]')
            if textboxes.count() >= 1:
                textboxes.nth(0).click()
                page.keyboard.press("Control+A")
                page.keyboard.type(clean_title, delay=10)
            if textboxes.count() >= 2:
                textboxes.nth(1).click()
                page.keyboard.press("Control+A")
                page.keyboard.type(description[:4500], delay=5)

            # Select "No, it's not made for kids"
            not_kids = page.locator('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]').first
            if not_kids.count() > 0:
                not_kids.click()
                page.wait_for_timeout(500)

            # Extract video URL shown in the upload dialog
            post_url = ""
            link_loc = page.locator('a.style-scope.ytcp-video-info[href*="youtu"]').first
            if link_loc.count() > 0:
                post_url = link_loc.get_attribute("href") or ""

            # Next -> Next -> Next
            for _ in range(3):
                nxt = page.locator("#next-button").first
                if nxt.count() > 0:
                    nxt.click()
                    page.wait_for_timeout(1200)

            # Select Public visibility
            pub_radio = page.locator('tp-yt-paper-radio-button[name="PUBLIC"]').first
            if pub_radio.count() > 0:
                pub_radio.click()
                page.wait_for_timeout(800)

            # Click Publish / Done
            done_btn = page.locator("#done-button").first
            if done_btn.count() > 0:
                done_btn.click()
                page.wait_for_timeout(8000)

            return {"ok": True, "postUrl": post_url or "https://studio.youtube.com"}
        except Exception as e:
            return {"ok": False, "error": f"YouTube Studio upload error: {e}"}
        finally:
            ctx.close()


def upload_tiktok(video_path: Path, caption: str) -> dict:
    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(
            str(PROFILE_DIR),
            headless=False,
            channel="chrome",
            args=["--disable-blink-features=AutomationControlled"],
        )
        try:
            page = ctx.pages[0] if ctx.pages else ctx.new_page()
            page.goto("https://www.tiktok.com/tiktokstudio/upload", wait_until="domcontentloaded", timeout=45000)
            page.wait_for_timeout(4000)

            if "login" in page.url.lower():
                return {"ok": False, "error": "Chưa đăng nhập TikTok Studio (@ct.na.ma) trong profile tự động — hãy nhấp đúp login-social-uploader.bat 1 lần!"}

            file_input = page.locator('input[type="file"]').first
            file_input.set_input_files(str(video_path))
            page.wait_for_timeout(8000)

            # Fill Caption editor
            cap_box = page.locator('div[contenteditable="true"]').first
            if cap_box.count() > 0:
                cap_box.click()
                page.keyboard.press("Control+A")
                page.keyboard.type(caption[:2000], delay=10)
                page.wait_for_timeout(1500)

            # Wait up to 90s for upload processing to finish, then click Post
            post_btn = page.locator('button:has-text("Post"), button:has-text("Đăng")').last
            for _ in range(30):
                if post_btn.count() > 0 and post_btn.is_enabled():
                    break
                page.wait_for_timeout(3000)

            if post_btn.count() > 0 and post_btn.is_enabled():
                post_btn.click()
                page.wait_for_timeout(8000)
                return {"ok": True, "postUrl": "https://www.tiktok.com/@ct.na.ma"}

            return {"ok": False, "error": "Không bấm được nút Đăng trên TikTok Studio (có thể đang kiểm tra bản quyền/upload quá chậm)"}
        except Exception as e:
            return {"ok": False, "error": f"TikTok Studio upload error: {e}"}
        finally:
            ctx.close()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--login", action="store_true")
    ap.add_argument("--platform", default="")
    ap.add_argument("--video", default="")
    ap.add_argument("--title", default="")
    ap.add_argument("--caption-file", default="")
    args = ap.parse_args()

    if args.login:
        run_login()
        return

    video_path = Path(args.video)
    if not video_path.exists():
        print(json.dumps({"ok": False, "error": f"Không tìm thấy file video: {video_path}"}))
        return

    caption = Path(args.caption_file).read_text(encoding="utf-8") if args.caption_file and Path(args.caption_file).exists() else args.title
    if args.platform == "tiktok":
        res = upload_tiktok(video_path, caption)
    elif args.platform in ("youtube", "youtube_full", "youtube_shorts"):
        res = upload_youtube(video_path, args.title or caption[:80], caption, is_shorts=(args.platform == "youtube_shorts"))
    else:
        res = {"ok": False, "error": f"Unsupported platform: {args.platform}"}
    print(json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
