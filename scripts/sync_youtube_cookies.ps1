param([string]$CookieFile = "")

$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

if (-not $CookieFile) {
  $downloads = Join-Path $env:USERPROFILE "Downloads"
  $found = Get-ChildItem -Path $downloads -Filter "*cookie*.txt" -ErrorAction SilentlyContinue |
    Sort-Object LastWriteTime -Descending |
    Select-Object -First 1
  if ($found) { $CookieFile = $found.FullName }
}

if (-not $CookieFile -or -not (Test-Path $CookieFile)) {
  Write-Host "Khong tim thay file cookies.txt trong thu muc Downloads!" -ForegroundColor Yellow
  Write-Host "Hay xuat file cookies.txt tu youtube.com bang extension 'Get cookies.txt LOCALLY', roi chay lai file nay (hoac gui thang file .txt vao @ChinaVideo_bot)."
  exit 1
}

$raw = Get-Content $CookieFile -Raw -Encoding UTF8
if ($raw -notmatch "youtube\.com") {
  Write-Host "Canh bao: File $CookieFile khong chua cookie youtube.com!" -ForegroundColor Red
  exit 1
}

$b64 = [Convert]::ToBase64String([System.IO.File]::ReadAllBytes($CookieFile))
New-Item -ItemType Directory -Force -Path "data\bin" | Out-Null
Copy-Item -Path $CookieFile -Destination "data\bin\yt_cookies.txt" -Force

$rLine = Get-Content "backend\.env" | Where-Object { $_ -match '^RENDER_API_KEY=' } | Select-Object -First 1
$rKey = ($rLine -replace '^RENDER_API_KEY=','').Trim().Trim('"').Trim("'")

$envRes = Invoke-RestMethod -Method Put `
  -Uri "https://api.render.com/v1/services/srv-dbor0puc6qcc738g3u90/env-vars/YOUTUBE_COOKIES_B64" `
  -Headers @{ Authorization = "Bearer $rKey"; "Content-Type" = "application/json" } `
  -Body (@{ value = $b64 } | ConvertTo-Json)

$depRes = Invoke-RestMethod -Method Post `
  -Uri "https://api.render.com/v1/services/srv-dbor0puc6qcc738g3u90/deploys" `
  -Headers @{ Authorization = "Bearer $rKey"; "Content-Type" = "application/json" } `
  -Body '{"clearCache":"do_not_clear"}'

Write-Host "✅ Da dong bo $($envRes.key) len Render tu file: $CookieFile" -ForegroundColor Green
Write-Host "🚀 Da kich hoat Render deploy: $($depRes.id) ($($depRes.status))" -ForegroundColor Cyan
