@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================================
echo   VINCE GOOGLE STUDIO BRIDGE (Gemini Pro & Google Flow)
echo   Tai khoan chinh: thu.dvc75@gmail.com
echo ============================================================
echo.
if "%1"=="--login" (
  python scripts\google_studio_bridge.py --login
  pause
  exit /b
)
if not exist "data\chrome-google-pro-thu-dvc75" (
  echo [Lan dau] Mo trinh duyet de dang nhap tai khoan thu.dvc75@gmail.com...
  python scripts\google_studio_bridge.py --login
)
echo Dang khoi dong Bridge 24/7 ket noi tro ly Vince (@vince_mmo_admin_bot)...
python scripts\google_studio_bridge.py
pause
