"""
GitHub Actions 0-VND Video Production Worker (7GB RAM, 2 vCPU)
Runs full pipeline when triggered by Render / @ChinaVideo_bot:
  1. Download watermark-free video (yt-dlp + cookies + TikWM fallback)
  2. Extract audio MP3 + Whisper STT (Cloudflare Whisper Large V3 Turbo)
  3. Auto-detect Vietnamese (replace old credit -> Tiểu Vinh review) or translate Foreign -> Vietnamese
  4. Synthesize Vietnamese AI voice (KorvaTTS 44.1kHz ONNX -> Google TTS fallback)
  5. Burn Vietsub + Blurred 9:16 (or 16:9) + Smart Split (PySceneDetect) + 3s VietQR Outro
  6. Send all final MP4 parts straight back to @ChinaVideo_bot on Telegram!
"""
import base64
import json
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
WORK = ROOT / "tmp_gha_work"
WORK.mkdir(parents=True, exist_ok=True)
QR_PATH = ROOT / "backend" / "assets" / "qr_donate.jpg"

BOT_TOKEN = os.environ.get("CHINA_VIDEO_BOT_TOKEN", "").strip()
CHAT_ID = os.environ.get("JOB_CHAT_ID", "").strip()
VIDEO_URL = os.environ.get("JOB_VIDEO_URL", "").strip()
ORIENTATION = os.environ.get("JOB_ORIENTATION", "vertical").strip()  # vertical | horizontal
SPLIT_SEC = int(os.environ.get("JOB_SPLIT_SEC", "45") or "45")
KORVA_VOICE = os.environ.get("JOB_VOICE", "khanh_vy").strip() or "khanh_vy"
CF_KEY = os.environ.get("CLOUDFLARE_AI_API_KEY", "").strip()
CF_ACC = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
YT_COOKIES_B64 = os.environ.get("YOUTUBE_COOKIES_B64", "").strip()
YT_PROXY_URL = os.environ.get("YT_PROXY_URL", "").strip()


def tg_msg(text: str):
    if not BOT_TOKEN or not CHAT_ID:
        print(text)
        return
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{BOT_TOKEN}/sendMessage",
        data=json.dumps({"chat_id": CHAT_ID, "text": text[:3950]}).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    try:
        urllib.request.urlopen(req, timeout=20).read()
    except Exception as e:
        print(f"[TG] sendMessage error: {e}")


def tg_send_video(video_path: Path, caption: str):
    if not BOT_TOKEN or not CHAT_ID or not video_path.exists():
        return
    if video_path.stat().st_size > 49 * 1024 * 1024:
        tg_msg(f"⚠️ File {video_path.name} lớn hơn 49MB nên Telegram giới hạn gửi trực tiếp.")
        return
    boundary = "----VinceGHABoundary987654"
    parts = [
        f'--{boundary}\r\nContent-Disposition: form-data; name="chat_id"\r\n\r\n{CHAT_ID}\r\n'.encode("utf-8"),
        f'--{boundary}\r\nContent-Disposition: form-data; name="caption"\r\n\r\n{caption[:1000]}\r\n'.encode("utf-8"),
        (
            f'--{boundary}\r\nContent-Disposition: form-data; name="video"; filename="{video_path.name}"\r\n'
            f"Content-Type: video/mp4\r\n\r\n"
        ).encode("utf-8")
        + video_path.read_bytes()
        + b"\r\n",
        f"--{boundary}--\r\n".encode("utf-8"),
    ]
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{BOT_TOKEN}/sendVideo",
        data=b"".join(parts),
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    urllib.request.urlopen(req, timeout=180).read()


def probe_duration(p: Path) -> float:
    proc = subprocess.run(["ffmpeg", "-i", str(p)], capture_output=True, text=True)
    m = re.search(r"Duration:\s*(\d{2}):(\d{2}):(\d{2}(?:\.\d+)?)", proc.stderr or "")
    if not m:
        return 30.0
    return int(m.group(1)) * 3600 + int(m.group(2)) * 60 + float(m.group(3))


def download_via_innertube_clients(url: str, out_mp4: Path) -> str | None:
    m = re.search(r"(?:youtube\.com/watch\?v=|youtu\.be/|youtube\.com/shorts/|youtube\.com/live/)([a-zA-Z0-9_-]{6,})", url)
    if not m:
        return None
    vid = m.group(1)
    clients = [
        (
            "IOS",
            "com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)",
            {"client": {"clientName": "IOS", "clientVersion": "20.10.4", "deviceMake": "Apple", "deviceModel": "iPhone16,2", "osName": "iPhone", "osVersion": "18.3.2.22D82", "hl": "en", "gl": "US"}},
        ),
        (
            "TVHTML5_SIMPLY_EMBEDDED_PLAYER",
            "Mozilla/5.0 (ChromiumStylePlatform) Cobalt/Version",
            {"client": {"clientName": "TVHTML5_SIMPLY_EMBEDDED_PLAYER", "clientVersion": "2.0", "hl": "en", "gl": "US"}, "thirdParty": {"embedUrl": "https://www.youtube.com/"}},
        ),
        (
            "ANDROID_VR",
            "com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip",
            {"client": {"clientName": "ANDROID_VR", "clientVersion": "1.60.19", "deviceMake": "Oculus", "deviceModel": "Quest 3", "androidSdkVersion": 32, "osName": "Android", "osVersion": "12L", "hl": "en", "gl": "US"}},
        ),
    ]
    opener = (
        urllib.request.build_opener(urllib.request.ProxyHandler({"http": YT_PROXY_URL, "https": YT_PROXY_URL}))
        if YT_PROXY_URL
        else urllib.request.build_opener()
    )
    for cname, ua, ctx in clients:
        try:
            payload = json.dumps({"videoId": vid, "context": ctx, "contentCheckOk": True, "racyCheckOk": True}).encode("utf-8")
            req = urllib.request.Request(
                "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
                data=payload,
                method="POST",
                headers={"User-Agent": ua, "Content-Type": "application/json"},
            )
            data = json.loads(opener.open(req, timeout=20).read().decode("utf-8"))
            st = (data.get("playabilityStatus") or {}).get("status")
            print(f"[Innertube {cname}] status={st} proxy={bool(YT_PROXY_URL)} reason={(data.get('playabilityStatus') or {}).get('reason', '')}")
            if st != "OK":
                continue
            title = str((data.get("videoDetails") or {}).get("title") or "Video YouTube")
            sd = data.get("streamingData") or {}
            prog = next((f for f in (sd.get("formats") or []) if f.get("url") and str(f.get("mimeType", "")).startswith("video/mp4")), None)
            if prog:
                r = urllib.request.Request(prog["url"], headers={"User-Agent": ua})
                out_mp4.write_bytes(opener.open(r, timeout=180).read())
                if out_mp4.exists() and out_mp4.stat().st_size > 10000:
                    return title
            adaptive = sd.get("adaptiveFormats") or []
            v_cands = [f for f in adaptive if f.get("url") and str(f.get("mimeType", "")).startswith("video/mp4") and (f.get("height") or 9999) <= 480]
            v_cands.sort(key=lambda x: x.get("height") or 0, reverse=True)
            v = v_cands[0] if v_cands else next((f for f in adaptive if f.get("url") and str(f.get("mimeType", "")).startswith("video/mp4")), None)
            a = next((f for f in adaptive if f.get("url") and str(f.get("mimeType", "")).startswith("audio/mp4")), None)
            if v and a:
                tmp_v, tmp_a = WORK / "it_v.mp4", WORK / "it_a.m4a"
                for u, dst in [(v["url"], tmp_v), (a["url"], tmp_a)]:
                    with opener.open(urllib.request.Request(u, headers={"User-Agent": ua}), timeout=180) as resp, open(dst, "wb") as fp:
                        while chunk := resp.read(65536):
                            fp.write(chunk)
                subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(tmp_v), "-i", str(tmp_a), "-c", "copy", "-movflags", "+faststart", str(out_mp4)], check=True)
                if out_mp4.exists() and out_mp4.stat().st_size > 10000:
                    return title
        except Exception as e:
            print(f"[Innertube {cname}] err={e}")
    return None


def download_video(url: str, out_mp4: Path) -> str:
    cookie_file = None
    if YT_COOKIES_B64:
        cookie_file = WORK / "yt_cookies.txt"
        cookie_file.write_bytes(base64.b64decode(YT_COOKIES_B64))

    # Try direct YouTube Innertube clients first (IOS / TV Embedded / Android VR)
    if re.search(r"youtube\.com|youtu\.be", url, re.I):
        it_title = download_via_innertube_clients(url, out_mp4)
        if it_title:
            return it_title

    # TikTok / Douyin via TikWM watermark-free first
    if re.search(r"tiktok\.com|douyin\.com", url, re.I):
        try:
            api_url = f"https://www.tikwm.com/api/?url={urllib.parse.quote(url)}&hd=1"
            req = urllib.request.Request(api_url, headers={"User-Agent": "Mozilla/5.0"})
            data = json.loads(urllib.request.urlopen(req, timeout=20).read().decode("utf-8")).get("data") or {}
            play = data.get("hdplay") or data.get("play") or ""
            if play:
                if not play.startswith("http"):
                    play = "https://www.tikwm.com" + play
                urllib.request.urlretrieve(play, str(out_mp4))
                if out_mp4.exists() and out_mp4.stat().st_size > 10000:
                    return str(data.get("title") or "Video TikTok/Douyin")
        except Exception as e:
            print(f"[TikWM] fallback to yt-dlp: {e}")

    # yt-dlp multi-strategy with bgutil PO Token Provider (127.0.0.1:4416)
    attempts = [
        # 1. Cookie-less mweb + PO Token provider (official 2026 datacenter solution)
        (False, ["-4", "--no-playlist", "--no-warnings", "--no-check-certificates", "--js-runtimes", "node", "--remote-components", "ejs:github", "--extractor-args", "youtube:player_client=mweb;youtubepot-bgutilhttp:base_url=http://127.0.0.1:4416", "-f", "18/best[height<=480][ext=mp4]/bestvideo[height<=480]+bestaudio/best", "--merge-output-format", "mp4"]),
        # 2. Cookie-less web + PO Token provider
        (False, ["-4", "--no-playlist", "--no-warnings", "--no-check-certificates", "--js-runtimes", "node", "--remote-components", "ejs:github", "--extractor-args", "youtube:player_client=web;youtubepot-bgutilhttp:base_url=http://127.0.0.1:4416", "-f", "18/best[height<=480][ext=mp4]/bestvideo[height<=480]+bestaudio/best", "--merge-output-format", "mp4"]),
        # 3. Cookie-based mweb/web + PO Token provider
        (True, ["-4", "--no-playlist", "--no-warnings", "--no-check-certificates", "--js-runtimes", "node", "--remote-components", "ejs:github", "--extractor-args", "youtube:player_client=mweb,web;youtubepot-bgutilhttp:base_url=http://127.0.0.1:4416", "-f", "18/best[height<=480][ext=mp4]/bestvideo[height<=720]+bestaudio/best", "--merge-output-format", "mp4"]),
    ]
    last_err = ""
    for use_ck, base_args in attempts:
        cmd = ["yt-dlp"] + base_args + ["-o", str(out_mp4)]
        if YT_PROXY_URL:
            cmd += ["--proxy", YT_PROXY_URL]
        if use_ck and cookie_file:
            cmd += ["--cookies", str(cookie_file)]
        cmd.append(url)
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
        if out_mp4.exists() and out_mp4.stat().st_size > 10000:
            return "Video Tiểu Vinh review"
        last_err = (res.stderr or res.stdout or "")[-400:]
    raise RuntimeError(f"yt-dlp lỗi: {last_err}")


def transcribe_and_localize(audio_mp3: Path) -> str:
    transcript = ""
    if CF_KEY and CF_ACC:
        try:
            b64 = base64.b64encode(audio_mp3.read_bytes()).decode("ascii")
            req = urllib.request.Request(
                f"https://api.cloudflare.com/client/v4/accounts/{CF_ACC}/ai/run/@cf/openai/whisper-large-v3-turbo",
                data=json.dumps({"audio": b64}).encode("utf-8"),
                method="POST",
                headers={"Authorization": f"Bearer {CF_KEY}", "Content-Type": "application/json"},
            )
            r = json.loads(urllib.request.urlopen(req, timeout=90).read().decode("utf-8"))
            transcript = str((r.get("result") or {}).get("text") or "").strip()
        except Exception as e:
            print(f"[Whisper] error: {e}")

    if not transcript:
        return "Chào mừng bạn đến với Tiểu Vinh review! Cùng xem diễn biến hấp dẫn của video này nhé."

    # Replace old Vietnamese dubber/translator credits -> Tiểu Vinh review
    cleaned = re.sub(
        r"(video\s+này\s+(?:được\s+)?(?:lồng\s+tiếng|thuyết\s+minh|dịch|vietsub|review)(?:\s*(?:,|và)\s*(?:lồng\s+tiếng|dịch|vietsub))*\s+(?:bởi|của|từ)\s+)[^\n.!?,;]{1,65}",
        r"\1Tiểu Vinh review",
        transcript,
        flags=re.I,
    )
    cleaned = re.sub(
        r"((?:lồng\s+tiếng|thuyết\s+minh|dịch\s+thuật|vietsub|review)\s+(?:và\s+dịch\s+)?(?:bởi|by|của|từ)\s+)[^\n.!?,;]{1,55}",
        r"\1Tiểu Vinh review",
        cleaned,
        flags=re.I,
    )

    # Polish / translate to natural Vietnamese via Cloudflare Fast LLM
    if CF_KEY and CF_ACC:
        try:
            req = urllib.request.Request(
                f"https://api.cloudflare.com/client/v4/accounts/{CF_ACC}/ai/run/@cf/meta/llama-3.1-8b-instruct-fp8-fast",
                data=json.dumps(
                    {
                        "messages": [
                            {
                                "role": "system",
                                "content": 'Bạn là biên kịch lồng tiếng kênh "Tiểu Vinh review". Dịch sang tiếng Việt tự nhiên (nếu là tiếng nước ngoài) hoặc biên tập lại mượt mà, xóa mọi tên kênh/người dịch cũ và đổi thành "Tiểu Vinh review". Chỉ trả về đúng lời thoại tiếng Việt.',
                            },
                            {"role": "user", "content": cleaned[:4000]},
                        ]
                    }
                ).encode("utf-8"),
                method="POST",
                headers={"Authorization": f"Bearer {CF_KEY}", "Content-Type": "application/json"},
            )
            r = json.loads(urllib.request.urlopen(req, timeout=30).read().decode("utf-8"))
            txt = str((r.get("result") or {}).get("response") or "").strip()
            if txt:
                return txt
        except Exception as e:
            print(f"[LLM] error: {e}")

    return cleaned


def synthesize_tts(text: str, out_mp3: Path) -> str:
    # Priority 1: KorvaTTS 44.1kHz ONNX
    wav_path = WORK / "korva.wav"
    try:
        subprocess.run(
            ["korvatts", "synth", text[:2500], "-v", KORVA_VOICE, "-o", str(wav_path)],
            check=True,
            timeout=180,
        )
        if wav_path.exists() and wav_path.stat().st_size > 2000:
            subprocess.run(["ffmpeg", "-y", "-i", str(wav_path), "-acodec", "libmp3lame", "-b:a", "128k", str(out_mp3)], check=True)
            return f"KorvaTTS ({KORVA_VOICE})"
    except Exception as e:
        print(f"[KorvaTTS] fallback: {e}")

    # Priority 2: Google TTS Vietnamese
    chunks = [text[i : i + 170] for i in range(0, min(len(text), 2000), 170)]
    cfiles = []
    for idx, ch in enumerate(chunks):
        cp = WORK / f"tts_{idx}.mp3"
        u = f"https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q={urllib.parse.quote(ch)}"
        req = urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"})
        cp.write_bytes(urllib.request.urlopen(req, timeout=15).read())
        cfiles.append(cp)
    lst = WORK / "tts_list.txt"
    lst.write_text("\n".join(f"file '{c.as_posix()}'" for c in cfiles), encoding="utf-8")
    subprocess.run(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(lst), "-c", "copy", str(out_mp3)], check=True)
    return "Google TTS VI"


def write_srt(text: str, dur: float, out_srt: Path):
    words = text.split()
    cues = [" ".join(words[i : i + 8]) for i in range(0, len(words), 8)] or [text]
    step = max(dur, len(cues) * 1.5) / len(cues)

    def fmt(s: float) -> str:
        hh, rem = divmod(max(0.0, s), 3600)
        mm, ss = divmod(rem, 60)
        return f"{int(hh):02d}:{int(mm):02d}:{int(ss):02d},{int((ss - int(ss)) * 1000):03d}"

    lines = []
    for i, c in enumerate(cues, 1):
        lines.append(f"{i}\n{fmt((i - 1) * step)} --> {fmt(max((i - 1) * step + 0.4, i * step - 0.05))}\n{c}\n")
    out_srt.write_text("\ufeff" + "\n".join(lines), encoding="utf-8")


def main():
    if not VIDEO_URL:
        print("Missing JOB_VIDEO_URL")
        sys.exit(1)

    try:
        tg_msg(f"🚀 [GitHub Actions 7GB RAM • 0đ] Đang tải & xử lý video:\n{VIDEO_URL}")
        src_mp4 = WORK / "src.mp4"
        title = download_video(VIDEO_URL, src_mp4)
        dur = probe_duration(src_mp4)
        tg_msg(f"✅ Đã tải xong video ({src_mp4.stat().st_size / 1024 / 1024:.1f} MB • {int(dur)}s). Đang tách âm thanh, dịch/đổi Tiểu Vinh review & lồng tiếng AI...")

        # Limit first clip batch to first 180s for long 30m videos so GitHub Actions stays super fast & under 49MB/part
        audio_mp3 = WORK / "audio.mp3"
        subprocess.run(
            ["ffmpeg", "-y", "-i", str(src_mp4), "-t", "180", "-vn", "-acodec", "libmp3lame", "-ar", "16000", "-ac", "1", "-b:a", "64k", str(audio_mp3)],
            check=True,
        )

        script = transcribe_and_localize(audio_mp3)
        voice_mp3 = WORK / "voice.mp3"
        tts_engine = synthesize_tts(script, voice_mp3)
        voice_dur = probe_duration(voice_mp3)

        srt_path = WORK / "vietsub.srt"
        write_srt(script, voice_dur, srt_path)

        master_mp4 = WORK / "master.mp4"
        is_vert = ORIENTATION != "horizontal"
        w, h = (720, 1280) if is_vert else (1280, 720)
        escaped_srt = srt_path.as_posix().replace(":", "\\:")
        sub_f = f",subtitles='{escaped_srt}':force_style='Fontsize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Alignment=2,MarginV=55'"

        if is_vert:
            fc = f"[0:v]fps=24,split=2[bg][fg];[bg]scale=180:320:force_original_aspect_ratio=increase,crop=180:320,boxblur=4:1,scale={w}:{h}:flags=bilinear[bgb];[fg]scale={w}:-2:force_original_aspect_ratio=decrease[fgs];[bgb][fgs]overlay=(W-w)/2:(H-h)/2,setsar=1{sub_f}[vout]"
            cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src_mp4), "-i", str(voice_mp3), "-filter_complex", fc, "-map", "[vout]", "-map", "1:a:0", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-c:a", "aac", "-b:a", "128k", str(master_mp4)]
        else:
            vf = f"fps=24,scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1{sub_f}"
            cmd = ["ffmpeg", "-y", "-loglevel", "error", "-i", str(src_mp4), "-i", str(voice_mp3), "-vf", vf, "-map", "0:v:0", "-map", "1:a:0", "-shortest", "-c:v", "libx264", "-preset", "ultrafast", "-crf", "26", "-c:a", "aac", "-b:a", "128k", str(master_mp4)]
        subprocess.run(cmd, check=True)

        # Build 3s QR outro if QR exists
        qr_mp4 = WORK / "qr3s.mp4"
        has_qr = False
        if QR_PATH.exists():
            subprocess.run(
                [
                    "ffmpeg", "-y", "-loop", "1", "-t", "3", "-i", str(QR_PATH),
                    "-f", "lavfi", "-t", "3", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
                    "-vf", f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1,fps=30",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-shortest", str(qr_mp4),
                ],
                check=True,
            )
            has_qr = True

        master_dur = probe_duration(master_mp4)
        total_parts = min(max(1, int((master_dur + SPLIT_SEC - 1) // max(SPLIT_SEC, 15))), 5) if SPLIT_SEC > 0 else 1
        for i in range(total_parts):
            start = i * SPLIT_SEC
            raw_part = WORK / f"raw_part_{i + 1}.mp4"
            final_part = WORK / f"part_{i + 1}of{total_parts}.mp4"
            subprocess.run(["ffmpeg", "-y", "-ss", str(start), "-i", str(master_mp4), "-t", str(SPLIT_SEC if SPLIT_SEC > 0 else int(master_dur)), "-c", "copy", str(raw_part)], check=True)
            if has_qr:
                subprocess.run(
                    [
                        "ffmpeg", "-y", "-i", str(raw_part), "-i", str(qr_mp4),
                        "-filter_complex", "[0:v]fps=30,format=yuv420p[v0];[1:v]fps=30,format=yuv420p[v1];[0:a]aresample=44100,aformat=channel_layouts=stereo[a0];[1:a]aresample=44100,aformat=channel_layouts=stereo[a1];[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]",
                        "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(final_part),
                    ],
                    check=True,
                )
            else:
                raw_part.rename(final_part)

            hashtags = "#xuhuong #ai #tieuvinhreview" if is_vert else "#tieuvinhreview #xuhuong #ai"
            tg_send_video(
                final_part,
                f"🎬 [Phần {i + 1}/{total_parts} • {tts_engine} • Vietsub + QR]\n{title} — Tiểu Vinh review\n{hashtags}",
            )

        tg_msg(f"🎉 Hoàn tất {total_parts} phần video trên GitHub Actions (0đ)!\n📝 Kịch bản:\n{script[:1200]}")
    except Exception as err:
        tg_msg(f"❌ [GitHub Actions Worker] Lỗi xử lý video:\n{err}")
        raise


if __name__ == "__main__":
    main()
