"""
1-Click Automated Deployer for @ChinaVideo_bot to HuggingFace Spaces (16 GB RAM • 0 VND • 24/7)
Usage:
    python scripts/deploy_hf_space.py --token <HF_WRITE_TOKEN> [--space chinavideo-studio]
"""
import argparse
import base64
import os
import shutil
import tempfile
from pathlib import Path
from huggingface_hub import HfApi


ROOT = Path(__file__).resolve().parent.parent
BACKEND_ENV = ROOT / "backend" / ".env"
COOKIES_FILE = Path(r"C:\Users\ADMIN\Downloads\www.youtube.com_cookies.txt")

SECRET_KEYS = [
    "CHINA_VIDEO_BOT_TOKEN",
    "CLOUDFLARE_AI_API_KEY",
    "CLOUDFLARE_ACCOUNT_ID",
    "OPENROUTER_API_KEY",
    "OPENCODE2_API_KEY",
    "NVIDIA_NIM_API_KEY",
    "GITHUB_BACKUP_TOKEN",
    "GITHUB_TOKEN",
    "FACEBOOK_TIEU_VINH_PAGE_ID",
    "FACEBOOK_TIEU_VINH_TOKEN",
    "GOOGLE_APPS_SCRIPT_URL",
]


def load_env_file(path: Path) -> dict[str, str]:
    vals: dict[str, str] = {}
    if not path.exists():
        return vals
    for raw in path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        vals[k.strip()] = v.strip().strip('"').strip("'")
    return vals


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--token", default=os.environ.get("HF_TOKEN", ""), help="HuggingFace Write Token (hf_...)")
    parser.add_argument("--space", default="chinavideo-studio", help="Space name")
    parser.add_argument("--private", action="store_true", help="Create private Space (still free)")
    args = parser.parse_args()

    token = args.token.strip()
    if not token:
        raise SystemExit("ERROR: Missing --token hf_... (create a Write token at https://huggingface.co/settings/tokens)")

    api = HfApi(token=token)
    me = api.whoami()
    username = me["name"]
    repo_id = f"{username}/{args.space}"
    space_url = f"https://huggingface.co/spaces/{repo_id}"
    public_url = f"https://{username.lower()}-{args.space.lower()}.hf.space"

    print(f"[1/4] Creating/verifying Docker Space: {repo_id} (16 GB RAM Free)...")
    api.create_repo(
        repo_id=repo_id,
        repo_type="space",
        space_sdk="docker",
        private=args.private,
        exist_ok=True,
    )

    print("[2/4] Syncing secrets from backend/.env + YouTube cookies...")
    env_vals = load_env_file(BACKEND_ENV)
    synced = []
    for k in SECRET_KEYS:
        val = env_vals.get(k) or os.environ.get(k, "")
        if val:
            api.add_space_secret(repo_id=repo_id, key=k, value=val)
            synced.append(k)

    # Always pin Space exclusively to @ChinaVideo_bot & set PUBLIC_URL for 24/7 Telegram webhook + keep-alive
    api.add_space_variable(repo_id=repo_id, key="LOCAL_ONLY_BOT_KEYS", value="CHINA_VIDEO_BOT_TOKEN")
    api.add_space_variable(repo_id=repo_id, key="PUBLIC_URL", value=public_url)
    api.add_space_variable(repo_id=repo_id, key="KEEP_ALIVE_URL", value=public_url)

    if COOKIES_FILE.exists():
        b64 = base64.b64encode(COOKIES_FILE.read_bytes()).decode("ascii")
        api.add_space_secret(repo_id=repo_id, key="YOUTUBE_COOKIES_B64", value=b64)
        synced.append("YOUTUBE_COOKIES_B64")

    print(f"      Synced {len(synced)} secrets: {', '.join(synced)}")

    print("[3/4] Staging clean Docker build bundle (excluding node_modules / large local temp files)...")
    with tempfile.TemporaryDirectory(prefix="hf_chinavideo_") as tmp:
        stage = Path(tmp)
        # HF Space README.md YAML frontmatter
        (stage / "README.md").write_text(
            "---\n"
            "title: ChinaVideo Studio\n"
            "emoji: 🎬\n"
            "colorFrom: indigo\n"
            "colorTo: purple\n"
            "sdk: docker\n"
            "app_port: 7860\n"
            "pinned: false\n"
            "---\n\n"
            "# ChinaVideo Studio (`@ChinaVideo_bot`)\n"
            "24/7 Cloud Video Pipeline (FFmpeg + yt-dlp + KorvaTTS + Whisper + Facebook Auto-Publisher).\n",
            encoding="utf-8",
        )
        shutil.copy2(ROOT / "Dockerfile.hf", stage / "Dockerfile")
        for fname in ("package.json", "pnpm-lock.yaml", "pnpm-workspace.yaml"):
            shutil.copy2(ROOT / fname, stage / fname)
        (stage / "frontend").mkdir(parents=True, exist_ok=True)
        shutil.copy2(ROOT / "frontend" / "package.json", stage / "frontend" / "package.json")

        # Copy backend/ excluding node_modules, dist, .env
        shutil.copytree(
            ROOT / "backend",
            stage / "backend",
            ignore=shutil.ignore_patterns("node_modules", "dist", ".env", ".env.*", "*.log"),
        )
        # Copy scripts/ excluding __pycache__
        if (ROOT / "scripts").exists():
            shutil.copytree(
                ROOT / "scripts",
                stage / "scripts",
                ignore=shutil.ignore_patterns("__pycache__", "*.pyc"),
            )

        print(f"[4/4] Uploading bundle to {space_url} ...")
        api.upload_folder(
            folder_path=str(stage),
            repo_id=repo_id,
            repo_type="space",
            commit_message="Deploy @ChinaVideo_bot (24/7 16GB RAM Docker Space)",
        )

    print("\nDEPLOY_SUCCESS!")
    print(f"SPACE_URL={space_url}")
    print(f"PUBLIC_URL={public_url}")


if __name__ == "__main__":
    main()
