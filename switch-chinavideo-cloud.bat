@echo off
chcp 65001 >nul
echo ============================================================
echo   CHUYEN @ChinaVideo_bot VE RENDER CLOUD 24/7 (TRUOC KHI TAT MAY)
echo   (Dung cho TikTok / Douyin / Facebook / phimai / gui file)
echo ============================================================
powershell -NoProfile -Command "$r = Invoke-RestMethod -Method Post -Uri 'https://api.telegram.org/bot9233303310:AAGOvLjylHkXZJYtZ78ZqEwk5YWtf06KmE0/setWebhook' -ContentType 'application/json' -Body '{\"url\":\"https://vinceauto-backend.onrender.com/webhook/telegram/9233303310\",\"allowed_updates\":[\"message\",\"edited_message\",\"channel_post\",\"callback_query\"]}'; Write-Host 'WEBHOOK_CLOUD_OK:' $r.ok $r.description"
echo.
echo Xong! Ban co the tat may tinh — @ChinaVideo_bot & @Aff_meo_bot van chay 24/7 tren Cloud!
pause
