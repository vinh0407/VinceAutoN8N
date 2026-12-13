@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo   CHINAVIDEO BOT - CHE DO CHAY TREN MAY TINH (IP NHA VN)
echo   Ho tro: yt-dlp + KorvaTTS + PySceneDetect + FFmpeg + QR
echo   (Bot tro ly chinh @vince_mmo_admin_bot van chay 24/7 Render)
echo ============================================================
echo.
set LOCAL_ONLY_BOT_KEYS=CHINA_VIDEO_BOT_TOKEN
set PORT=5678
node backend\dist\index.js
pause
