<#
.SYNOPSIS
  1-Click Windows VPS Installer for VinceAuto:
  - CapCut Desktop (ByteDance.CapCut)
  - capcut-cli (https://github.com/renezander030/capcut-cli)
  - FFmpeg, yt-dlp, Node.js 20, pnpm, Python 3.12, KorvaTTS, PySceneDetect, MoviePy
  - VinceAutoN8N (@ChinaVideo_bot 24/7 Startup Task)
  - Antigravity Desktop launcher (for 24/7 Remote Conversation from phone)

.USAGE (Run directly ON THE WINDOWS VPS in Administrator PowerShell — NOT on your laptop):
  irm https://raw.githubusercontent.com/vinh0407/VinceAutoN8N/main/scripts/setup-vps-capcut-antigravity.ps1 | iex
#>

$ErrorActionPreference = 'Continue'
Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host "  VINCEAUTO VPS INSTALLER: CAPCUT + CAPCUT-CLI + ANTIGRAVITY 24/7" -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan

# 1. Install Core Runtimes & CapCut Desktop via winget
Write-Host "`n[1/5] Installing Git, Node.js 20, Python 3.12, FFmpeg & CapCut Desktop on VPS..." -ForegroundColor Yellow
$packages = @(
    'Git.Git',
    'OpenJS.NodeJS.LTS',
    'Python.Python.3.12',
    'Gyan.FFmpeg',
    'ByteDance.CapCut'
)
foreach ($pkg in $packages) {
    Write-Host "  -> winget install $pkg"
    winget install --id $pkg -e --silent --accept-source-agreements --accept-package-agreements
}

# Refresh PATH in current PowerShell session
$env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")

# 2. Install pnpm & capcut-cli (https://github.com/renezander030/capcut-cli)
Write-Host "`n[2/5] Installing pnpm & capcut-cli (renezander030/capcut-cli)..." -ForegroundColor Yellow
npm install -g pnpm@10.28.2 capcut-cli
if (-not (Test-Path 'C:\Tools')) { New-Item -ItemType Directory -Path 'C:\Tools' | Out-Null }
if (-not (Test-Path 'C:\Tools\capcut-cli')) {
    git clone https://github.com/renezander030/capcut-cli.git C:\Tools\capcut-cli
}
Write-Host "  -> Verifying capcut-cli:" -ForegroundColor Green
capcut --version

# 3. Install Python video/TTS tools (yt-dlp, KorvaTTS, PySceneDetect, MoviePy)
Write-Host "`n[3/5] Installing yt-dlp, KorvaTTS, PySceneDetect, MoviePy..." -ForegroundColor Yellow
python -m pip install --upgrade pip
python -m pip install -U yt-dlp korvatts scenedetect moviepy

# 4. Clone & build VinceAutoN8N on VPS
Write-Host "`n[4/5] Cloning & building VinceAutoN8N in C:\VisualStudio\VinceAuto..." -ForegroundColor Yellow
if (-not (Test-Path 'C:\VisualStudio')) { New-Item -ItemType Directory -Path 'C:\VisualStudio' | Out-Null }
if (-not (Test-Path 'C:\VisualStudio\VinceAuto')) {
    git clone https://github.com/vinh0407/VinceAutoN8N.git C:\VisualStudio\VinceAuto
} else {
    Set-Location C:\VisualStudio\VinceAuto
    git pull origin main
}
Set-Location C:\VisualStudio\VinceAuto
pnpm install
pnpm --filter vinceauto-backend build

# 5. Register 24/7 Startup Task for @ChinaVideo_bot on VPS
Write-Host "`n[5/5] Creating 24/7 Windows Scheduled Task for @ChinaVideo_bot..." -ForegroundColor Yellow
$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument '/c "C:\VisualStudio\VinceAuto\start-chinavideo-local.bat"'
$trigger = New-ScheduledTaskTrigger -AtStartup
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
Register-ScheduledTask -TaskName "VinceAuto_ChinaVideo_24_7" -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null

Write-Host "`n=================================================================" -ForegroundColor Green
Write-Host "  HOAN TAT CAI DAT TREN VPS!" -ForegroundColor Green
Write-Host "  - CapCut Desktop: Da cai (mo de khoi tao thu muc Drafts)" -ForegroundColor White
Write-Host "  - capcut-cli:     Da cai (dung lenh 'capcut' trong terminal)" -ForegroundColor White
Write-Host "  - VinceAuto:      C:\VisualStudio\VinceAuto (Auto-start 24/7)" -ForegroundColor White
Write-Host "  - Buoc cuoi:      Copy file backend\.env vao VPS & dang nhap Antigravity Desktop!" -ForegroundColor Yellow
Write-Host "=================================================================" -ForegroundColor Green
