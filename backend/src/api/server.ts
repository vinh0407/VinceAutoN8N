import express from 'express';
import cors from 'cors';
import axios from 'axios';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import { globalNodeRegistry } from '../nodes/registry.js';
import { globalWorkflowStore } from '../storage/store.js';
import { globalAccountsStore } from '../storage/accounts-store.js';
import { SHOPEE_MMO_SHEET_SCHEMA } from '../storage/mmo-seed.js';
import { globalMMOVault, GOOGLE_APPS_SCRIPT_CODE } from '../storage/mmo-vault.js';
import { WorkflowRunner } from '../engine/runner.js';
import { AIWorkflowBuilder } from '../ai/workflow-builder.js';
import { SelfHealingEngine } from '../ai/self-healing.js';
import { globalAIRouter } from '../ai/router.js';
import { globalCronScheduler } from '../scheduler/cron-manager.js';
import { globalTelegramPoller } from '../scheduler/telegram-poller.js';
import { globalAntigravityBot } from '../scheduler/antigravity-bot.js';
import { globalCloudBackup } from '../storage/cloud-backup.js';
import {
  getAuthStatus,
  isAuthConfigured,
  loginSingleAccount,
  setupSingleAccount,
  verifySessionToken,
} from '../auth/private-auth.js';
import { mountOmniChatApiRoutes, mountOmniChatPublicRoutes } from '../omnichat/routes.js';

export function createServer() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server });

  app.use(cors());
  app.use(
    express.json({
      limit: '20mb',
      verify: (req: any, _res, buf) => {
        if (buf?.length) req.rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: true }));

  // Root & Health check endpoints (for HuggingFace Spaces port 7860, Render, Railway, UptimeRobot)
  app.get('/', (req, res) => {
    res.status(200).send(
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>ChinaVideo Studio</title></head>' +
        '<body style="font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#e2e8f0;margin:0;padding:48px 24px;">' +
        '<main style="max-width:720px;margin:0 auto;">' +
        '<h1 style="margin:0 0 12px;">ChinaVideo Studio</h1>' +
        '<p style="color:#cbd5e1;line-height:1.6;">Personal video management tool to upload, process, and schedule videos to authorized social media accounts (TikTok, YouTube, and Facebook).</p>' +
        '<p style="margin-top:20px;">Status: <b style="color:#4ade80;">Online</b> | <a href="/health" style="color:#38bdf8;">Health Check</a></p>' +
        '<footer style="margin-top:40px;padding-top:20px;border-top:1px solid #334155;font-size:15px;">' +
        '<a href="/privacy" style="color:#38bdf8;margin-right:24px;text-decoration:underline;">Privacy Policy</a>' +
        '<a href="/terms" style="color:#38bdf8;text-decoration:underline;">Terms of Service</a>' +
        '</footer>' +
        '</main></body></html>'
    );
  });

  app.get('/health', (req, res) => {
    res.status(200).json({
      status: 'ok',
      service: 'vinceauto-backend',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      version: '1.0.0',
    });
  });

  app.get('/ping', (req, res) => {
    res.status(200).send('pong');
  });

  // Read-only status of scheduled social posts (no secrets/tokens exposed)
  app.get('/api/debug/scheduled-posts', async (req, res) => {
    const { globalSocialPublisher } = await import('../scheduler/social-publisher.js');
    const posts = globalSocialPublisher.readAll().slice(-30).map((p) => ({
      id: p.id,
      platform: p.platform,
      partIndex: p.partIndex,
      title: p.title,
      status: p.status,
      scheduledAt: p.scheduledAt,
      fileExists: Boolean(p.videoPath && fs.existsSync(p.videoPath)),
      hasSourceUrl: Boolean(p.sourceUrl),
      postUrl: p.postUrl || null,
      error: p.error || null,
    }));
    res.json({ count: posts.length, serverTime: new Date().toISOString(), posts });
  });

  app.post('/api/debug/run-tick', async (req, res) => {
    const { globalSocialPublisher } = await import('../scheduler/social-publisher.js');
    void globalSocialPublisher.tick();
    res.json({ ok: true, triggeredAt: new Date().toISOString() });
  });

  app.post('/api/debug/queue/repack', async (req, res) => {
    const { globalSocialPublisher } = await import('../scheduler/social-publisher.js');
    const result = globalSocialPublisher.repackQueueNow(Number(req.body?.intervalHours) || 1);
    res.json({ ok: true, ...result });
  });

  // TikTok for Developers domain verification + required legal pages
  app.get('/tiktokDUxKFObFTw2pKF4gxE1cFiXGZepeYP7X.txt', (req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.status(200).send('tiktok-developers-site-verification=DUxKFObFTw2pKF4gxE1cFiXGZepeYP7X');
  });

  app.get('/privacy', (req, res) => {
    res.status(200).send(
      '<!doctype html><html><head><meta charset="utf-8"><title>Privacy Policy — ChinaVideo Studio</title></head>' +
        '<body style="font-family:sans-serif;max-width:720px;margin:40px auto;line-height:1.6;padding:0 16px;">' +
        '<h1>Privacy Policy</h1>' +
        '<p>ChinaVideo Studio is a personal content management tool used by its owner to upload and schedule videos to authorized social media accounts (TikTok, YouTube, Facebook).</p>' +
        '<p>OAuth tokens are stored solely to perform user-initiated video uploads and are never shared with third parties.</p>' +
        '<p>Users may revoke access at any time from their TikTok, Google, or Meta account security settings.</p>' +
        '</body></html>'
    );
  });

  app.get('/terms', (req, res) => {
    res.status(200).send(
      '<!doctype html><html><head><meta charset="utf-8"><title>Terms of Service — ChinaVideo Studio</title></head>' +
        '<body style="font-family:sans-serif;max-width:720px;margin:40px auto;line-height:1.6;padding:0 16px;">' +
        '<h1>Terms of Service</h1>' +
        '<p>By using ChinaVideo Studio, you agree to upload only content that you own or have permission to publish and to comply with TikTok, YouTube, and Facebook platform policies.</p>' +
        '<p>This service is provided for personal automation and workflow management.</p>' +
        '</body></html>'
    );
  });

  // 1-Click OAuth2 Connect for YouTube Data API v3 (No Playwright!)
  const getPublicBaseUrl = (req: express.Request) => {
    const envUrl = String(process.env.RENDER_EXTERNAL_URL || '').trim().replace(/\/$/, '');
    if (envUrl) return envUrl;
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    return `${proto}://${req.get('host')}`;
  };

  app.get('/auth/youtube', (req, res) => {
    const creds = globalWorkflowStore.getCredentials() || {};
    const clientId = String(creds.YOUTUBE_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID || '').trim();
    if (!clientId) {
      res.status(400).send('Chưa có YOUTUBE_CLIENT_ID. Hãy mở @chinavietsub_bot → Cài API YouTube / TikTok và dán CLIENT_ID | CLIENT_SECRET trước.');
      return;
    }
    const redirectUri = `${getPublicBaseUrl(req)}/auth/youtube/callback`;
    const authUrl =
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl',
        access_type: 'offline',
        prompt: 'consent',
      }).toString();
    res.redirect(authUrl);
  });

  app.get('/auth/youtube/callback', async (req, res) => {
    const code = String(req.query.code || '').trim();
    if (!code) {
      res.status(400).send(`❌ Google OAuth lỗi: ${String(req.query.error || 'Thiếu authorization code')}`);
      return;
    }
    const creds = globalWorkflowStore.getCredentials() || {};
    const clientId = String(creds.YOUTUBE_CLIENT_ID || process.env.YOUTUBE_CLIENT_ID || '').trim();
    const clientSecret = String(creds.YOUTUBE_CLIENT_SECRET || process.env.YOUTUBE_CLIENT_SECRET || '').trim();
    const redirectUri = `${getPublicBaseUrl(req)}/auth/youtube/callback`;
    try {
      const tokRes = await axios.post(
        'https://oauth2.googleapis.com/token',
        new URLSearchParams({
          code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 }
      );
      const refreshToken = String(tokRes.data?.refresh_token || '').trim();
      if (!refreshToken) {
        res.status(400).send('⚠️ Google không trả về refresh_token. Hãy thử vào lại /auth/youtube và bấm Cho phép (Allow).');
        return;
      }
      globalWorkflowStore.setCredentials({ YOUTUBE_REFRESH_TOKEN: refreshToken });
      process.env.YOUTUBE_REFRESH_TOKEN = refreshToken;
      await globalCloudBackup.push();
      res.status(200).send(
        '<!doctype html><html><head><meta charset="utf-8"><title>YouTube API Connected</title></head>' +
          '<body style="font-family:sans-serif;background:#0f172a;color:#e2e8f0;padding:32px;text-align:center;">' +
          '<h2>✅ ĐÃ KẾT NỐI YOUTUBE DATA API v3 THÀNH CÔNG!</h2>' +
          '<p>Refresh Token đã được tự động lưu lên Cloud Backup 24/7. Bạn có thể đóng trang này và quay lại <b>@chinavietsub_bot</b> để bấm <b>🚀 ĐĂNG NGAY</b> lên YouTube!</p>' +
          '</body></html>'
      );
    } catch (err: any) {
      res.status(500).send(`❌ Lỗi đổi YouTube token: ${err?.response?.data?.error_description || err?.message}`);
    }
  });

  // 1-Click OAuth2 Connect for TikTok Content Posting API v2 (No Playwright!)
  app.get('/auth/tiktok', (req, res) => {
    const creds = globalWorkflowStore.getCredentials() || {};
    const clientKey = String(creds.TIKTOK_CLIENT_KEY || process.env.TIKTOK_CLIENT_KEY || '').trim();
    if (!clientKey) {
      res.status(400).send('Chưa có TIKTOK_CLIENT_KEY. Hãy mở @chinavietsub_bot → Cài API YouTube / TikTok và dán CLIENT_KEY | CLIENT_SECRET trước.');
      return;
    }
    const botTag = String(req.query.bot || '').toLowerCase() === 'catnai' ? 'catnai' : 'tieuvinh';
    const redirectUri = `${getPublicBaseUrl(req)}/auth/tiktok/callback`;
    const authUrl =
      'https://www.tiktok.com/v2/auth/authorize/?' +
      new URLSearchParams({
        client_key: clientKey,
        scope: 'user.info.basic,video.upload,video.publish',
        response_type: 'code',
        redirect_uri: redirectUri,
        state: `vinceauto_tt_${botTag}`,
      }).toString();
    res.redirect(authUrl);
  });

  app.get('/auth/tiktok/callback', async (req, res) => {
    const code = String(req.query.code || '').trim();
    const isCatnAi = String(req.query.state || '').includes('catnai');
    if (!code) {
      res.status(400).send(`❌ TikTok OAuth lỗi: ${String(req.query.error_description || req.query.error || 'Thiếu code')}`);
      return;
    }
    const creds = globalWorkflowStore.getCredentials() || {};
    const clientKey = String(creds.TIKTOK_CLIENT_KEY || process.env.TIKTOK_CLIENT_KEY || '').trim();
    const clientSecret = String(creds.TIKTOK_CLIENT_SECRET || process.env.TIKTOK_CLIENT_SECRET || '').trim();
    const redirectUri = `${getPublicBaseUrl(req)}/auth/tiktok/callback`;
    try {
      const tokRes = await axios.post(
        'https://open.tiktokapis.com/v2/oauth/token/',
        new URLSearchParams({
          client_key: clientKey,
          client_secret: clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: redirectUri,
        }).toString(),
        { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, timeout: 15000 }
      );
      const accessToken = String(tokRes.data?.access_token || '').trim();
      const refreshToken = String(tokRes.data?.refresh_token || '').trim();
      if (!accessToken) {
        res.status(400).send(`⚠️ TikTok không trả về access_token: ${JSON.stringify(tokRes.data || {})}`);
        return;
      }
      if (isCatnAi) {
        globalWorkflowStore.setCredentials({
          TIKTOK_CATNAI_ACCESS_TOKEN: accessToken,
          ...(refreshToken ? { TIKTOK_CATNAI_REFRESH_TOKEN: refreshToken } : {}),
        });
        process.env.TIKTOK_CATNAI_ACCESS_TOKEN = accessToken;
        if (refreshToken) process.env.TIKTOK_CATNAI_REFRESH_TOKEN = refreshToken;
      } else {
        globalWorkflowStore.setCredentials({
          TIKTOK_ACCESS_TOKEN: accessToken,
          ...(refreshToken ? { TIKTOK_REFRESH_TOKEN: refreshToken } : {}),
        });
        process.env.TIKTOK_ACCESS_TOKEN = accessToken;
        if (refreshToken) process.env.TIKTOK_REFRESH_TOKEN = refreshToken;
      }
      await globalCloudBackup.push();
      const label = isCatnAi ? '@CatnAI_bot (Loài mèo gắn link)' : '@chinavietsub_bot (Tiểu Vinh review)';
      res.status(200).send(
        '<!doctype html><html><head><meta charset="utf-8"><title>TikTok API Connected</title></head>' +
          '<body style="font-family:sans-serif;background:#0f172a;color:#e2e8f0;padding:32px;text-align:center;">' +
          `<h2>✅ ĐÃ KẾT NỐI TIKTOK CHO ${label} THÀNH CÔNG!</h2>` +
          '<p>Access Token & Refresh Token đã được tự động lưu riêng biệt lên Cloud Backup 24/7 (tự gia hạn tự động).</p>' +
          '</body></html>'
      );
    } catch (err: any) {
      res.status(500).send(`❌ Lỗi đổi TikTok token: ${err?.response?.data?.error_description || err?.message}`);
    }
  });

  // 1-Click Facebook Permanent Page Token Setup (exchanges short User Token -> 60-day -> Permanent Page Token)
  app.get('/fb-setup', (req, res) => {
    const appId = (process.env.FACEBOOK_APP_ID || '').trim();
    const tieuVinhPageId = (process.env.FACEBOOK_TIEU_VINH_PAGE_ID || '1357489464122442').trim();
    const hasSecret = Boolean((process.env.FACEBOOK_APP_SECRET || '').trim());
    res.status(200).send(`<!doctype html>
<html lang="vi">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Cập nhật Facebook Page Token — VinceAuto</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #0d1117; color: #e6edf3; margin: 0; padding: 32px 16px; }
  .card { max-width: 640px; margin: 0 auto; background: #161b22; border: 1px solid #30363d; border-radius: 14px; padding: 24px; }
  h1 { font-size: 20px; margin: 0 0 8px; }
  p, li { color: #9da7b3; font-size: 14px; line-height: 1.55; }
  textarea { width: 100%; box-sizing: border-box; min-height: 92px; padding: 12px; border-radius: 10px; border: 1px solid #30363d; background: #0d1117; color: #e6edf3; font-family: monospace; font-size: 12.5px; margin-top: 8px; }
  button { margin-top: 14px; width: 100%; padding: 12px 16px; border-radius: 10px; border: none; background: #238636; color: #fff; font-weight: 700; font-size: 14px; cursor: pointer; }
  button:disabled { opacity: 0.6; cursor: wait; }
  .ok { color: #3fb950; } .err { color: #f85149; }
  pre { background: #0d1117; border: 1px solid #30363d; border-radius: 10px; padding: 12px; white-space: pre-wrap; font-size: 12.5px; display: none; margin-top: 14px; }
  a { color: #58a6ff; }
</style>
</head>
<body>
<div class="card">
  <h1>🔑 Tự động đổi Facebook Page Token vĩnh viễn</h1>
  <p>App ID: <b>${appId || '(chưa có)'}</b> • App Secret: <b>${hasSecret ? 'Đã cấu hình ✓' : 'Chưa có ✗'}</b> • Page Tiểu Vinh: <b>${tieuVinhPageId}</b></p>
  <ol>
    <li>Mở <a href="https://developers.facebook.com/tools/explorer/" target="_blank">Graph API Explorer</a> (đúng App <b>${appId}</b>).</li>
    <li>Thêm quyền: <code>pages_show_list</code>, <code>pages_read_engagement</code>, <code>pages_manage_posts</code>, <code>pages_manage_engagement</code>.</li>
    <li>Bấm <b>Generate Access Token</b> → Copy token (bắt đầu bằng <code>EAA...</code>) dán vào ô dưới rồi bấm nút — hệ thống sẽ tự đổi sang <b>Page Token vĩnh viễn</b>, lưu vào VinceAuto + GitHub Gist và kích hoạt lại hàng đợi 49 video.</li>
  </ol>
  <label style="font-size:13px;font-weight:600;">User Access Token ngắn hạn (EAA...):</label>
  <textarea id="tok" placeholder="Dán token EAA... từ Graph API Explorer (chỉ lưu local/cloud backup, không qua chat)"></textarea>
  <button id="btn" onclick="submitToken()">⚡ Tự động đổi sang Token Vĩnh Viễn &amp; Lưu</button>
  <pre id="out"></pre>
</div>
<script>
async function submitToken() {
  const btn = document.getElementById('btn');
  const out = document.getElementById('out');
  const token = document.getElementById('tok').value.trim();
  out.style.display = 'block';
  if (!token.startsWith('EAA')) {
    out.className = 'err';
    out.textContent = 'Token phải bắt đầu bằng EAA...';
    return;
  }
  btn.disabled = true;
  out.className = '';
  out.textContent = 'Đang đổi sang Long-Lived Token và lấy Page Token vĩnh viễn...';
  try {
    const r = await fetch('/api/facebook/exchange-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userToken: token, triggerTick: true })
    });
    const d = await r.json();
    out.className = d.success ? 'ok' : 'err';
    out.textContent = d.success
      ? '✅ THÀNH CÔNG!\\n' + (d.summary || '') + '\\n' + (d.pages || []).map(p => '• ' + p.name + ' (' + p.id + ') — ' + (p.savedAs || 'không đổi')).join('\\n')
      : '❌ Lỗi: ' + (d.error || 'Không rõ');
    if (d.success) document.getElementById('tok').value = '';
  } catch (e) {
    out.className = 'err';
    out.textContent = '❌ Lỗi kết nối: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}
</script>
</body>
</html>`);
  });

  app.post('/api/facebook/exchange-token', async (req, res) => {
    const rawUserToken = String(req.body?.userToken || '').trim();
    const triggerTick = Boolean(req.body?.triggerTick);
    if (!rawUserToken.startsWith('EAA')) {
      return res.status(400).json({ success: false, error: 'Token không hợp lệ (cần bắt đầu bằng EAA...).' });
    }
    const appId = (process.env.FACEBOOK_APP_ID || '').trim();
    const appSecret = (process.env.FACEBOOK_APP_SECRET || '').trim();
    const tieuVinhPageId = (process.env.FACEBOOK_TIEU_VINH_PAGE_ID || '1357489464122442').trim();
    const catnAiPageId = (process.env.FACEBOOK_CATNAI_PAGE_ID || '1282948524895927').trim();

    try {
      // Step 1: Exchange short-lived user token -> 60-day long-lived user token (if App ID + Secret configured)
      let workingToken = rawUserToken;
      let exchanged = false;
      if (appId && appSecret) {
        const exRes = await axios.get('https://graph.facebook.com/v21.0/oauth/access_token', {
          params: {
            grant_type: 'fb_exchange_token',
            client_id: appId,
            client_secret: appSecret,
            fb_exchange_token: rawUserToken,
          },
          timeout: 15000,
        });
        if (exRes.data?.access_token) {
          workingToken = String(exRes.data.access_token).trim();
          exchanged = true;
        }
      }

      // Step 2: Fetch permanent Page Access Tokens from /me/accounts
      const pagesRes = await axios.get('https://graph.facebook.com/v21.0/me/accounts', {
        params: { fields: 'id,name,access_token', access_token: workingToken },
        timeout: 15000,
      });
      const rawPages: Array<{ id: string; name: string; access_token?: string }> = pagesRes.data?.data || [];
      const savedPages: Array<{ id: string; name: string; savedAs: string }> = [];
      const credUpdates: Record<string, string> = {};
      const envUpdates: Record<string, string> = {};

      for (const p of rawPages) {
        const pageTok = String(p.access_token || '').trim();
        if (!pageTok) continue;
        let savedAs = '';
        if (p.id === tieuVinhPageId || /tiểu vinh/i.test(p.name || '')) {
          credUpdates.FACEBOOK_TIEU_VINH_TOKEN = pageTok;
          credUpdates.FACEBOOK_TIEU_VINH_PAGE_ID = p.id;
          credUpdates.FACEBOOK_ACCESS_TOKEN = pageTok;
          envUpdates.FACEBOOK_TIEU_VINH_TOKEN = pageTok;
          envUpdates.FACEBOOK_ACCESS_TOKEN = pageTok;
          process.env.FACEBOOK_TIEU_VINH_TOKEN = pageTok;
          process.env.FACEBOOK_ACCESS_TOKEN = pageTok;
          savedAs = 'FACEBOOK_TIEU_VINH_TOKEN (Page Token vĩnh viễn)';
        } else if (p.id === catnAiPageId || /loài mèo|catnai/i.test(p.name || '')) {
          credUpdates.FACEBOOK_CATNAI_TOKEN = pageTok;
          envUpdates.FACEBOOK_CATNAI_TOKEN = pageTok;
          process.env.FACEBOOK_CATNAI_TOKEN = pageTok;
          savedAs = 'FACEBOOK_CATNAI_TOKEN (Page Token vĩnh viễn)';
        }
        savedPages.push({ id: p.id, name: p.name, savedAs: savedAs || 'đã phát hiện' });
      }

      // If caller pasted a Page Token directly (/me/accounts empty), verify via /me
      if (rawPages.length === 0) {
        const meRes = await axios.get('https://graph.facebook.com/v21.0/me', {
          params: { fields: 'id,name', access_token: workingToken },
          timeout: 10000,
        });
        const meId = String(meRes.data?.id || '');
        const meName = String(meRes.data?.name || '');
        if (meId === tieuVinhPageId || /tiểu vinh/i.test(meName)) {
          credUpdates.FACEBOOK_TIEU_VINH_TOKEN = workingToken;
          credUpdates.FACEBOOK_ACCESS_TOKEN = workingToken;
          envUpdates.FACEBOOK_TIEU_VINH_TOKEN = workingToken;
          envUpdates.FACEBOOK_ACCESS_TOKEN = workingToken;
          process.env.FACEBOOK_TIEU_VINH_TOKEN = workingToken;
          process.env.FACEBOOK_ACCESS_TOKEN = workingToken;
          savedPages.push({ id: meId, name: meName, savedAs: 'FACEBOOK_TIEU_VINH_TOKEN' });
        } else if (meId === catnAiPageId || /loài mèo|catnai/i.test(meName)) {
          credUpdates.FACEBOOK_CATNAI_TOKEN = workingToken;
          envUpdates.FACEBOOK_CATNAI_TOKEN = workingToken;
          process.env.FACEBOOK_CATNAI_TOKEN = workingToken;
          savedPages.push({ id: meId, name: meName, savedAs: 'FACEBOOK_CATNAI_TOKEN' });
        }
      }

      if (Object.keys(credUpdates).length === 0) {
        return res.status(400).json({
          success: false,
          error: 'Không tìm thấy Page Tiểu Vinh review (1357489464122442) trong token này. Hãy kiểm tra quyền pages_show_list & pages_manage_posts.',
          pages: savedPages,
        });
      }

      // Save to credentials.json + push encrypted GitHub Gist backup
      globalWorkflowStore.setCredentials(credUpdates);

      // Persist to local backend/.env if present
      const envFile = path.resolve(process.cwd(), '.env');
      if (fs.existsSync(envFile)) {
        const lines = fs.readFileSync(envFile, 'utf-8').split(/\r?\n/);
        for (const [k, v] of Object.entries(envUpdates)) {
          const idx = lines.findIndex((l) => l.startsWith(`${k}=`));
          if (idx >= 0) lines[idx] = `${k}=${v}`;
          else lines.push(`${k}=${v}`);
        }
        fs.writeFileSync(envFile, lines.join('\n').replace(/\n+$/, '\n'), 'utf-8');
      }

      // Also refresh matching entries in accounts.json if present
      for (const acc of globalAccountsStore.listPublic('facebook')) {
        const isCatnai = /catnai|loài mèo/i.test(acc.label || '') || acc.identifier === '1282948524895927';
        if (envUpdates.FACEBOOK_TIEU_VINH_TOKEN && (!isCatnai || acc.identifier === tieuVinhPageId)) {
          globalAccountsStore.upsert({
            id: acc.id,
            platform: acc.platform,
            label: acc.label,
            identifier: acc.identifier,
            token: envUpdates.FACEBOOK_TIEU_VINH_TOKEN,
            resources: acc.resources,
            isDefault: acc.isDefault,
          });
        } else if (envUpdates.FACEBOOK_CATNAI_TOKEN && isCatnai) {
          globalAccountsStore.upsert({
            id: acc.id,
            platform: acc.platform,
            label: acc.label,
            identifier: acc.identifier,
            token: envUpdates.FACEBOOK_CATNAI_TOKEN,
            resources: acc.resources,
            isDefault: acc.isDefault,
          });
        }
      }

      await globalCloudBackup.push();

      if (triggerTick) {
        const { globalSocialPublisher } = await import('../scheduler/social-publisher.js');
        void globalSocialPublisher.tick();
      }

      res.json({
        success: true,
        exchangedLongLived: exchanged,
        summary: `Đã lưu ${Object.keys(envUpdates).join(', ')} và đồng bộ GitHub Gist${triggerTick ? ' + kích hoạt lại hàng đợi đăng tự động' : ''}.`,
        pages: savedPages,
      });
    } catch (err: any) {
      const fbMsg = err?.response?.data?.error?.message || err?.message || 'Lỗi đổi Facebook token';
      res.status(400).json({ success: false, error: fbMsg });
    }
  });

  // Read-only YouTube Cloud extraction probe (verifies Innertube IOS from Render IP without secrets)
  app.get('/api/debug/yt-probe', async (req, res) => {
    const vid = String(req.query.v || 'LwYMP8zhzeU').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 20);
    const ua = 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)';
    try {
      const r = await axios.post(
        'https://www.youtube.com/youtubei/v1/player?prettyPrint=false',
        {
          videoId: vid,
          context: {
            client: {
              clientName: 'IOS',
              clientVersion: '20.10.4',
              deviceMake: 'Apple',
              deviceModel: 'iPhone16,2',
              osName: 'iPhone',
              osVersion: '18.3.2.22D82',
              hl: 'en',
              gl: 'US',
            },
          },
          contentCheckOk: true,
          racyCheckOk: true,
        },
        { headers: { 'User-Agent': ua, 'Content-Type': 'application/json' }, timeout: 12000 }
      );
      const adaptive: any[] = r.data?.streamingData?.adaptiveFormats || [];
      const formats: any[] = r.data?.streamingData?.formats || [];
      res.json({
        videoId: vid,
        playability: r.data?.playabilityStatus?.status,
        reason: r.data?.playabilityStatus?.reason || '',
        title: r.data?.videoDetails?.title || '',
        formatsCount: formats.length,
        adaptiveCount: adaptive.length,
        hasDirectVideo: adaptive.some((f) => f.url && String(f.mimeType || '').startsWith('video/mp4')),
        hasDirectAudio: adaptive.some((f) => f.url && String(f.mimeType || '').startsWith('audio/mp4')),
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'probe failed' });
    }
  });

  // Google Gemini Pro / Google Flow Local Playwright Bridge endpoints (key-authenticated)
  const verifyStudioBridgeKey = (req: express.Request): boolean => {
    const provided = String(req.headers['x-bridge-key'] || req.query.key || '').trim();
    if (!provided) return false;
    const creds = globalWorkflowStore.getCredentials() || {};
    const explicitSecret = String(process.env.STUDIO_BRIDGE_SECRET || creds.STUDIO_BRIDGE_SECRET || '').trim();
    const botToken = String(process.env.ANTIGRAVITY_BOT_TOKEN || creds.ANTIGRAVITY_BOT_TOKEN || '').trim();
    const derivedKey = botToken ? botToken.slice(-16) : '';
    return Boolean((explicitSecret && provided === explicitSecret) || (derivedKey && provided === derivedKey));
  };

  app.get('/api/studio/status', (req, res) => {
    if (!verifyStudioBridgeKey(req)) return res.status(401).json({ success: false, error: 'Unauthorized bridge key' });
    res.json({ success: true, ...globalAntigravityBot.getStudioBridgeStatus() });
  });

  app.post('/api/studio/jobs/claim', (req, res) => {
    if (!verifyStudioBridgeKey(req)) return res.status(401).json({ success: false, error: 'Unauthorized bridge key' });
    const email = typeof req.body?.email === 'string' ? req.body.email : undefined;
    const result = globalAntigravityBot.heartbeatAndClaimStudioJob(email);
    res.json({ success: true, ...result });
  });

  app.post('/api/studio/jobs/:id/complete', (req, res) => {
    if (!verifyStudioBridgeKey(req)) return res.status(401).json({ success: false, error: 'Unauthorized bridge key' });
    const ok = Boolean(req.body?.ok);
    const error = typeof req.body?.error === 'string' ? req.body.error : undefined;
    const job = globalAntigravityBot.completeStudioJob(req.params.id, ok, error);
    res.json({ success: Boolean(job), job });
  });

  // Private Single-Account Auth endpoints
  mountOmniChatPublicRoutes(app);
  app.get('/api/auth/status', (req, res) => {
    const authHeader = String(req.headers.authorization || '');
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const check = token ? verifySessionToken(token) : { valid: false };
    res.json({
      success: true,
      ...getAuthStatus(),
      authenticated: check.valid,
      username: check.valid ? check.username : undefined,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const { username, password } = req.body || {};
    const result = setupSingleAccount(String(username || ''), String(password || ''));
    if (!result.ok) {
      return res.status(403).json({ success: false, error: result.error });
    }
    void globalCloudBackup.push();
    res.json({ success: true, token: result.token, username: result.username });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body || {};
    const result = loginSingleAccount(String(username || ''), String(password || ''));
    if (!result.ok) {
      return res.status(401).json({ success: false, error: result.error });
    }
    res.json({ success: true, token: result.token, username: result.username });
  });

  // Auth middleware removed
  

  // OmniChat Hub API (cloned from revidapi-kenh-chat v1.5.8, auth-protected)
  mountOmniChatApiRoutes(app);

  // Broadcast WebSocket event
  const broadcast = (data: any) => {
    const msg = JSON.stringify(data);
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    });
  };

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'connected', message: 'VinceAuto WebSocket connected' }));
  });

  // 1. Available Nodes
  app.get('/api/nodes', (req, res) => {
    res.json({
      success: true,
      nodes: globalNodeRegistry.getAllDescriptions(),
    });
  });

  // 1.5 Projects CRUD (Dự án & Bản vẽ)
  app.get('/api/projects', (req, res) => {
    const projects = globalWorkflowStore.getProjects();
    const allWorkflows = globalWorkflowStore.getWorkflows();
    const enriched = projects.map((p) => {
      const wfs = allWorkflows.filter((w) => w.projectId === p.id);
      return {
        ...p,
        workflowsCount: wfs.length,
        workflows: wfs,
      };
    });
    res.json({
      success: true,
      projects: enriched,
    });
  });

  app.post('/api/projects', (req, res) => {
    const project = req.body;
    if (!project.name) {
      return res.status(400).json({ success: false, error: 'Project name is required' });
    }
    const saved = globalWorkflowStore.saveProject(project);
    void globalCloudBackup.push();
    res.json({ success: true, project: saved });
  });

  app.post('/api/projects/delete-samples', (req, res) => {
    const result = globalWorkflowStore.deleteSampleProjects();
    void globalCloudBackup.push();
    res.json({ success: true, ...result });
  });

  app.delete('/api/projects/:id', (req, res) => {
    const ok = globalWorkflowStore.deleteProject(req.params.id);
    if (ok) void globalCloudBackup.push();
    res.json({ success: ok });
  });

  // 2. Workflows CRUD
  app.get('/api/workflows', (req, res) => {
    res.json({
      success: true,
      workflows: globalWorkflowStore.getWorkflows(),
    });
  });

  app.get('/api/workflows/:id', (req, res) => {
    const wf = globalWorkflowStore.getWorkflow(req.params.id);
    if (!wf) return res.status(404).json({ success: false, error: 'Workflow not found' });
    res.json({ success: true, workflow: wf });
  });

  app.post('/api/workflows', (req, res) => {
    const workflow = req.body;
    if (!workflow.name) return res.status(400).json({ success: false, error: 'Workflow name is required' });
    const saved = globalWorkflowStore.saveWorkflow(workflow);
    globalCronScheduler.refresh();
    globalTelegramPoller.refresh();
    void globalCloudBackup.push();
    res.json({ success: true, workflow: saved });
  });

  app.delete('/api/workflows/:id', (req, res) => {
    const ok = globalWorkflowStore.deleteWorkflow(req.params.id);
    if (ok) {
      globalCronScheduler.refresh();
      globalTelegramPoller.refresh();
      void globalCloudBackup.push();
    }
    res.json({ success: ok });
  });

  // Publish / Unpublish (persisted, keeps running after restarts)
  app.post('/api/workflows/:id/active', (req, res) => {
    const wf = globalWorkflowStore.getWorkflow(req.params.id);
    if (!wf) return res.status(404).json({ success: false, error: 'Workflow not found' });
    const saved = globalWorkflowStore.saveWorkflow({ ...wf, active: Boolean(req.body?.active) });
    globalCronScheduler.refresh();
    globalTelegramPoller.refresh();
    void globalCloudBackup.push();
    res.json({ success: true, workflow: saved, listeners: globalTelegramPoller.getStatus() });
  });

  app.get('/api/telegram/status', (req, res) => {
    const publicUrl = (process.env.RENDER_EXTERNAL_URL || process.env.PUBLIC_URL || '').trim();
    res.json({
      success: true,
      mode: publicUrl.startsWith('https://') ? 'webhook_24_7' : 'long_polling',
      webhookUrl: publicUrl.startsWith('https://') ? `${publicUrl.replace(/\/+$/, '')}/webhook/telegram` : null,
      listeners: globalTelegramPoller.getStatus(),
    });
  });

  // Dedicated Telegram Webhook receiver (wakes Render Free 24/7 even when laptop is OFF!)
  app.post('/webhook/telegram/:botId', async (req, res) => {
    res.status(200).json({ ok: true });
    if (req.body && typeof req.body === 'object') {
      globalTelegramPoller.handleWebhookUpdate(req.body, req.params.botId).catch((err) => {
        console.error('[TelegramWebhook] dispatch error:', err.message);
      });
    }
  });

  app.post('/webhook/telegram', async (req, res) => {
    res.status(200).json({ ok: true });
    if (req.body && typeof req.body === 'object') {
      globalTelegramPoller.handleWebhookUpdate(req.body).catch((err) => {
        console.error('[TelegramWebhook] dispatch error:', err.message);
      });
    }
  });

  // Cloud / GitHub Backup endpoints (lets user link GitHub right in the UI)
  app.get('/api/backup/status', (req, res) => {
    res.json({ success: true, ...globalCloudBackup.status(), listeners: globalTelegramPoller.getStatus() });
  });

  app.post('/api/backup/github', async (req, res) => {
    const { token, gistId } = req.body || {};
    const result = await globalCloudBackup.configure(String(token || ''), gistId ? String(gistId) : undefined);
    if (!result.ok) {
      return res.status(400).json({ success: false, error: result.error });
    }
    globalCronScheduler.refresh();
    globalTelegramPoller.refresh();
    res.json({ success: true, ...result, listeners: globalTelegramPoller.getStatus() });
  });

  app.post('/api/backup/sync', async (req, res) => {
    await globalCloudBackup.push();
    res.json({ success: true, ...globalCloudBackup.status() });
  });

  // 3. Execution
  // Single Step Node Execution (Test Step inside NDV)
  app.post('/api/nodes/execute-step', async (req, res) => {
    const { node, inputData, workflow, credentials } = req.body;
    if (!node || !node.type) {
      return res.status(400).json({ success: false, error: 'Node and node.type are required' });
    }

    const nodeType = globalNodeRegistry.get(node.type);
    if (!nodeType) {
      return res.status(404).json({ success: false, error: `Node type "${node.type}" not found` });
    }

    const startTime = Date.now();
    const effectiveWorkflow = workflow || {
      id: 'test_step_wf',
      name: 'Single Step Test',
      nodes: [node],
      connections: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const context: any = {
      workflow: effectiveWorkflow,
      runId: `test_step_${Date.now()}`,
      executionMode: 'manual',
      nodeOutputs: new Map(),
      variables: {},
      credentials: { ...globalWorkflowStore.getCredentials(), ...(credentials || {}) },
      log: (message: string) => console.log(`[TestStep:${node.name}] ${message}`),
    };

    try {
      const items = Array.isArray(inputData) && inputData.length > 0 ? inputData : [{ json: {} }];
      const outputData = await nodeType.execute(context, items, node);
      const durationMs = Date.now() - startTime;

      res.json({
        success: true,
        data: outputData,
        durationMs,
      });
    } catch (err: any) {
      const durationMs = Date.now() - startTime;
      let selfHealing: any = undefined;

      try {
        selfHealing = await SelfHealingEngine.diagnoseAndFix(node, err.message, inputData || []);
      } catch {
        // ignore
      }

      res.status(500).json({
        success: false,
        error: err.message,
        durationMs,
        selfHealing,
      });
    }
  });

  app.post('/api/workflows/:id/execute', async (req, res) => {
    const wf = globalWorkflowStore.getWorkflow(req.params.id);
    if (!wf) return res.status(404).json({ success: false, error: 'Workflow not found' });

    try {
      const summary = await WorkflowRunner.execute(wf, {
        executionMode: 'manual',
        credentials: globalWorkflowStore.getCredentials(),
        onProgress: (event: any) => broadcast(event),
      });

      globalWorkflowStore.addExecution(summary);
      res.json({ success: true, summary });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Execute directly from current Canvas draft
  app.post('/api/workflows/execute-adhoc', async (req, res) => {
    const workflow = req.body;
    if (!workflow || !Array.isArray(workflow.nodes)) {
      return res.status(400).json({ success: false, error: 'Invalid workflow payload' });
    }

    try {
      const summary = await WorkflowRunner.execute(workflow, {
        executionMode: 'manual',
        credentials: globalWorkflowStore.getCredentials(),
        onProgress: (event: any) => broadcast(event),
      });

      globalWorkflowStore.addExecution(summary);
      res.json({ success: true, summary });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 3.8. Retry execution from a specific failed node (Partial Execution)
  app.post('/api/workflows/:id/retry', async (req, res) => {
    const { fromNodeId, previousOutputs } = req.body;
    const wf = globalWorkflowStore.getWorkflow(req.params.id);
    if (!wf) return res.status(404).json({ success: false, error: 'Workflow not found' });

    try {
      const summary = await WorkflowRunner.execute(wf, {
        executionMode: 'manual',
        startNodeId: fromNodeId,
        previousOutputs,
        credentials: globalWorkflowStore.getCredentials(),
        onProgress: (event: any) => broadcast(event),
      } as any);

      globalWorkflowStore.addExecution(summary);
      res.json({ success: true, summary });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 3.9. Workflow Version History & Rollback
  app.get('/api/workflows/:id/versions', (req, res) => {
    const versions = globalWorkflowStore.getWorkflowVersions(req.params.id);
    res.json({ success: true, versions });
  });

  app.post('/api/workflows/:id/versions', (req, res) => {
    const wf = globalWorkflowStore.getWorkflow(req.params.id);
    if (!wf) return res.status(404).json({ success: false, error: 'Workflow not found' });
    const { changeSummary } = req.body;
    const ver = globalWorkflowStore.createWorkflowVersion(wf, changeSummary || 'Lưu snapshot thủ công');
    res.json({ success: true, version: ver });
  });

  app.post('/api/workflows/:id/versions/:verId/restore', (req, res) => {
    const restored = globalWorkflowStore.rollbackWorkflowVersion(req.params.id, req.params.verId);
    if (!restored) return res.status(404).json({ success: false, error: 'Version not found' });
    globalCronScheduler.refresh();
    res.json({ success: true, workflow: restored });
  });

  // 3.10. Task Scheduler & Recurring Daily Tasks
  app.get('/api/tasks', (req, res) => {
    const tasks = globalWorkflowStore.getTasks();
    res.json({ success: true, tasks });
  });

  app.post('/api/tasks', (req, res) => {
    const taskData = req.body;
    if (!taskData.title) {
      return res.status(400).json({ success: false, error: 'Title is required' });
    }
    const saved = globalWorkflowStore.saveTask(taskData);
    globalCronScheduler.refresh();
    res.json({ success: true, task: saved });
  });

  app.delete('/api/tasks/:id', (req, res) => {
    const ok = globalWorkflowStore.deleteTask(req.params.id);
    if (ok) globalCronScheduler.refresh();
    res.json({ success: ok });
  });

  app.post('/api/tasks/:id/toggle', (req, res) => {
    const task = globalWorkflowStore.getTask(req.params.id);
    if (!task) return res.status(404).json({ success: false, error: 'Task not found' });
    task.enabled = !task.enabled;
    const saved = globalWorkflowStore.saveTask(task);
    globalCronScheduler.refresh();
    res.json({ success: true, task: saved });
  });

  app.post('/api/tasks/:id/run', async (req, res) => {
    try {
      const outcome = await globalCronScheduler.runTaskNow(req.params.id);
      res.json(outcome);
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 3.11. Built-in Data Tables (Mini-database / Tables)
  app.get('/api/tables', (req, res) => {
    res.json({ success: true, tables: globalWorkflowStore.getTables() });
  });

  app.post('/api/tables', (req, res) => {
    const tableData = req.body;
    if (!tableData.name) {
      return res.status(400).json({ success: false, error: 'Table name is required' });
    }
    const saved = globalWorkflowStore.saveTable(tableData);
    res.json({ success: true, table: saved });
  });

  app.get('/api/tables/:id', (req, res) => {
    const tbl = globalWorkflowStore.getTable(req.params.id);
    if (!tbl) return res.status(404).json({ success: false, error: 'Table not found' });
    res.json({ success: true, table: tbl });
  });

  app.delete('/api/tables/:id', (req, res) => {
    const ok = globalWorkflowStore.deleteTable(req.params.id);
    res.json({ success: ok });
  });

  app.post('/api/tables/:id/rows', (req, res) => {
    const row = globalWorkflowStore.insertTableRow(req.params.id, req.body);
    if (!row) return res.status(404).json({ success: false, error: 'Table not found' });
    res.json({ success: true, row });
  });

  app.delete('/api/tables/:id/rows/:rowId', (req, res) => {
    const ok = globalWorkflowStore.deleteTableRow(req.params.id, req.params.rowId);
    res.json({ success: ok });
  });

  // 4. Execution History
  app.get('/api/executions', (req, res) => {
    res.json({
      success: true,
      history: globalWorkflowStore.getHistory(),
    });
  });

  // 5. AI Workflow Builder
  app.post('/api/ai/build', async (req, res) => {
    const { prompt, existingWorkflow, provider, baseUrl, model, apiKey } = req.body;
    if (!prompt) return res.status(400).json({ success: false, error: 'Prompt is required' });

    try {
      const plan = await AIWorkflowBuilder.buildFromPrompt(prompt, existingWorkflow, provider, {
        baseUrl,
        model,
        apiKey,
      });
      res.json({ success: true, plan });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 5b. AI Google Sheet Columns Optimizer
  app.post('/api/ai/sheet-columns', async (req, res) => {
    const { workflowName = '', prompt = '', currentRange = '' } = req.body || {};
    const creds = globalWorkflowStore.getCredentials();
    const geminiKey = (creds?.GEMINI_API_KEY || process.env.GEMINI_API_KEY || '').trim();

    const buildFallback = () => {
      const ctx = `${workflowName} ${prompt}`.toLowerCase();
      if (ctx.includes('video') || ctx.includes('facebook') || ctx.includes('tiktok') || ctx.includes('youtube')) {
        return {
          sheetName: 'VideoLinks',
          range: 'VideoLinks!A:G',
          columns: [
            { key: 'platform', label: 'Nền tảng nguồn (FB/TikTok/YT/IG)', example: 'TikTok' },
            { key: 'videoUrl', label: 'Link Video / Bài viết nguồn', example: 'https://www.tiktok.com/@user/video/123' },
            { key: 'targetPageId', label: 'ID Trang Facebook đích', example: '123456789012345' },
            { key: 'scheduleTime', label: 'Giờ hẹn đăng (YYYY-MM-DD HH:mm)', example: '2026-11-20 20:00' },
            { key: 'caption', label: 'Caption AI tạo (tự điền)', example: 'Video xu hướng...' },
            { key: 'driveUrl', label: 'Link lưu Google Drive (tự điền)', example: 'https://drive.google.com/...' },
            { key: 'status', label: 'Trạng thái (PENDING / PUBLISHED)', example: 'PENDING' },
          ],
        };
      }
      if (ctx.includes('đơn') || ctx.includes('shopee') || ctx.includes('order')) {
        return {
          sheetName: 'Orders',
          range: 'Orders!A:G',
          columns: [
            { key: 'orderId', label: 'Mã đơn hàng', example: 'ORD-20261119' },
            { key: 'platform', label: 'Sàn (Shopee/TikTok/Lazada)', example: 'Shopee' },
            { key: 'customerName', label: 'Tên khách hàng', example: 'Nguyễn Văn A' },
            { key: 'phone', label: 'Số điện thoại', example: '0901234567' },
            { key: 'totalAmount', label: 'Tổng tiền (VND)', example: '450000' },
            { key: 'aiNote', label: 'Phân loại AI', example: 'Khách VIP' },
            { key: 'status', label: 'Trạng thái', example: 'CONFIRMED' },
          ],
        };
      }
      if (ctx.includes('thanh toán') || ctx.includes('vietqr') || ctx.includes('momo') || ctx.includes('payment')) {
        return {
          sheetName: 'Payments',
          range: 'Payments!A:F',
          columns: [
            { key: 'transactionId', label: 'Mã giao dịch', example: 'TXN-998877' },
            { key: 'gateway', label: 'Cổng (VietQR/MoMo/VNPAY)', example: 'VietQR' },
            { key: 'amount', label: 'Số tiền (VND)', example: '500000' },
            { key: 'orderCode', label: 'Mã đơn đối soát', example: 'DH1024' },
            { key: 'paidAt', label: 'Thời gian thanh toán', example: '2026-11-19 12:00' },
            { key: 'status', label: 'Trạng thái', example: 'PAID' },
          ],
        };
      }
      return {
        sheetName: 'Data',
        range: currentRange || 'Data!A:F',
        columns: [
          { key: 'id', label: 'Mã bản ghi', example: '1' },
          { key: 'sourceUrl', label: 'Link nguồn / Tham chiếu', example: 'https://example.com' },
          { key: 'title', label: 'Tiêu đề / Chủ đề', example: 'Nội dung mẫu' },
          { key: 'aiResult', label: 'Kết quả AI xử lý', example: 'Đã tóm tắt' },
          { key: 'status', label: 'Trạng thái', example: 'DONE' },
          { key: 'updatedAt', label: 'Thời gian cập nhật', example: new Date().toISOString() },
        ],
      };
    };

    if (!geminiKey) {
      return res.json({ success: true, source: 'smart_template', schema: buildFallback() });
    }

    try {
      const aiRes = await globalAIRouter.routeAndExecute(
        [
          {
            role: 'system',
            content:
              'Bạn là chuyên gia thiết kế cấu trúc bảng Google Sheets tối ưu cho tự động hóa VinceAuto. Chỉ trả về JSON hợp lệ dạng: {"sheetName":"...","range":"SheetName!A:G","columns":[{"key":"camelCase","label":"Mô tả tiếng Việt ngắn gọn","example":"Giá trị mẫu"}]}',
          },
          {
            role: 'user',
            content: `Hãy thiết kế các cột Google Sheet tối ưu cho dự án: "${workflowName}". Yêu cầu thêm: "${prompt || 'Tối ưu đầy đủ cho quy trình tự động hóa'}". Range hiện tại: "${currentRange}".`,
          },
        ],
        'auto',
        'gemini',
        {
          model: 'gemini-3.1-flash-lite-preview',
          baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          apiKey: geminiKey,
          temperature: 0.2,
        }
      );
      const raw = aiRes.text.trim();
      const first = raw.indexOf('{');
      const last = raw.lastIndexOf('}');
      if (first !== -1 && last > first) {
        const parsed = JSON.parse(raw.slice(first, last + 1));
        if (Array.isArray(parsed.columns) && parsed.columns.length > 0) {
          return res.json({ success: true, source: 'gemini', schema: parsed });
        }
      }
      return res.json({ success: true, source: 'smart_template', schema: buildFallback() });
    } catch {
      return res.json({ success: true, source: 'smart_template', schema: buildFallback() });
    }
  });

  // 5.1. Test AI Agent Connection (Node-specific API & Model testing)
  app.post('/api/ai/test-connection', async (req, res) => {
    const { provider, baseUrl, apiKey, model } = req.body;
    try {
      const response = await globalAIRouter.routeAndExecute(
        [{ role: 'user', content: 'Trả lời đúng 1 từ "OK" để xác nhận kết nối API hoạt động tốt.' }],
        'auto',
        provider,
        {
          baseUrl,
          apiKey,
          model,
          temperature: 0.1,
        }
      );
      res.json({
        success: true,
        message: 'Kết nối AI Agent thành công!',
        reply: response.text,
        model: response.model,
        provider: response.provider,
        durationMs: response.durationMs,
      });
    } catch (err: any) {
      res.status(500).json({
        success: false,
        error: err.response?.data?.error?.message || err.message || 'Lỗi kết nối API AI',
      });
    }
  });

  // 5.2. Test Telegram Bot API Token
  app.post('/api/telegram/test-bot', async (req, res) => {
    const { botToken } = req.body;
    if (!botToken || typeof botToken !== 'string' || !botToken.trim()) {
      return res.status(400).json({ success: false, error: 'Vui lòng nhập Bot Token từ @BotFather' });
    }
    try {
      const response = await axios.get(`https://api.telegram.org/bot${botToken.trim()}/getMe`);
      if (response.data?.ok) {
        const bot = response.data.result;
        res.json({
          success: true,
          message: `Kết nối thành công tới Bot @${bot.username} (${bot.first_name})`,
          bot: {
            id: bot.id,
            username: bot.username,
            firstName: bot.first_name,
            canJoinGroups: bot.can_join_groups,
          },
        });
      } else {
        res.status(400).json({ success: false, error: 'Telegram từ chối token hoặc token không hợp lệ.' });
      }
    } catch (err: any) {
      const msg = err.response?.data?.description || err.message;
      res.status(500).json({ success: false, error: `Lỗi kết nối Telegram: ${msg}` });
    }
  });

  // 6. AI Self-Healing Diagnose
  app.post('/api/ai/self-healing', async (req, res) => {
    const { node, errorMessage, inputData, provider } = req.body;
    if (!node || !errorMessage) {
      return res.status(400).json({ success: false, error: 'Node and errorMessage are required' });
    }

    try {
      const suggestion = await SelfHealingEngine.diagnoseAndFix(
        node,
        errorMessage,
        inputData || [],
        provider
      );
      res.json({ success: true, suggestion });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // 6b. Multi-Account Hub Routes (Google / Meta / Facebook / Instagram / Threads / TikTok / YouTube / Telegram / Gemini)
  app.get('/api/accounts', (req, res) => {
    const platform = typeof req.query.platform === 'string' ? req.query.platform : undefined;
    res.json({ success: true, accounts: globalAccountsStore.listPublic(platform) });
  });

  app.post('/api/accounts', async (req, res) => {
    const { id, platform, label, identifier, token, resources, isDefault } = req.body || {};
    if (!platform || !label) {
      return res.status(400).json({ success: false, error: 'Thiếu nền tảng (platform) hoặc tên gợi nhớ (label).' });
    }
    let discoveredResources = Array.isArray(resources) ? resources : [];

    // Auto-discover Google Sheets when a Google OAuth token (ya29...) is provided
    if (platform === 'google' && typeof token === 'string' && token.trim().startsWith('ya29.')) {
      try {
        const driveRes = await axios.get('https://www.googleapis.com/drive/v3/files', {
          headers: { Authorization: `Bearer ${token.trim()}` },
          params: {
            q: "mimeType='application/vnd.google-apps.spreadsheet' and trashed=false",
            fields: 'files(id,name)',
            pageSize: 30,
          },
          timeout: 10000,
        });
        if (Array.isArray(driveRes.data?.files)) {
          discoveredResources = driveRes.data.files.map((f: any) => ({
            id: String(f.id),
            name: String(f.name),
            extra: 'Google Sheet',
          }));
        }
      } catch {
        // Keep manual resources if token doesn't have Drive scope
      }
    }

    // Auto-discover Facebook Pages when a Meta User Access Token (EAA...) is provided
    if (platform === 'facebook' && typeof token === 'string' && token.trim().startsWith('EAA')) {
      try {
        const fbRes = await axios.get('https://graph.facebook.com/v20.0/me/accounts', {
          params: { access_token: token.trim(), fields: 'id,name' },
          timeout: 10000,
        });
        if (Array.isArray(fbRes.data?.data)) {
          discoveredResources = fbRes.data.data.map((p: any) => ({
            id: String(p.id),
            name: String(p.name),
            extra: 'Facebook Page',
          }));
        }
      } catch {
        // Keep manual resources if token is already a Page token
      }
    }

    const saved = globalAccountsStore.upsert({
      id,
      platform,
      label,
      identifier,
      token,
      resources: discoveredResources,
      isDefault,
    });
    void globalCloudBackup.push();
    res.json({ success: true, account: { ...saved, token: saved.token ? '••••••' : '' }, discoveredCount: discoveredResources.length });
  });

  app.post('/api/accounts/:id/resources', (req, res) => {
    const { id: resId, name, extra } = req.body || {};
    if (!resId) return res.status(400).json({ success: false, error: 'Thiếu ID dự án / Sheet / Page.' });
    const matchSheet = String(resId).match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
    const matchFolder = String(resId).match(/\/folders\/([a-zA-Z0-9-_]+)/);
    const cleanId = matchSheet ? matchSheet[1] : matchFolder ? matchFolder[1] : String(resId).trim();
    const updated = globalAccountsStore.addResource(req.params.id, { id: cleanId, name: name || cleanId, extra });
    if (!updated) return res.status(404).json({ success: false, error: 'Không tìm thấy tài khoản.' });
    void globalCloudBackup.push();
    res.json({ success: true, account: { ...updated, token: updated.token ? '••••••' : '' } });
  });

  app.delete('/api/accounts/:id', (req, res) => {
    const ok = globalAccountsStore.remove(req.params.id);
    if (ok) void globalCloudBackup.push();
    res.json({ success: ok });
  });

  // 6c. Shopee Affiliate & Multi-Stream MMO Project Seed + Google Sheets Auto-Create (API v4 + Apps Script)
  app.get('/api/google-sheets/mmo-schema', (_req, res) => {
    res.json({ success: true, schema: SHOPEE_MMO_SHEET_SCHEMA });
  });

  app.get('/api/google-sheets/apps-script', (_req, res) => {
    res.json({
      success: true,
      ownerEmail: globalMMOVault.read().ownerEmail,
      script: GOOGLE_APPS_SCRIPT_CODE,
    });
  });

  app.get('/api/mmo-vault', (_req, res) => {
    res.json({
      success: true,
      vault: globalMMOVault.read(),
      summary: globalMMOVault.getRevenueSummary(),
    });
  });

  app.post('/api/mmo-vault/config', (req, res) => {
    const { ownerEmail, folderUrl, appsScriptWebhookUrl, affiliateId, sheets } = req.body || {};
    const updated = globalMMOVault.updateConfig({
      ownerEmail,
      folderUrl,
      appsScriptWebhookUrl,
      affiliateId,
      sheets,
    });
    void globalCloudBackup.push();
    res.json({ success: true, vault: updated });
  });

  app.post('/api/mmo-vault/revenue', async (req, res) => {
    const { amount, source, note, date } = req.body || {};
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      return res.status(400).json({ success: false, error: 'Số tiền không hợp lệ.' });
    }
    const item = await globalMMOVault.addRevenue({
      amount: num,
      source: String(source || 'Shopee Affiliate'),
      note: String(note || ''),
      date: date ? String(date) : undefined,
    });
    void globalCloudBackup.push();
    res.json({ success: true, item, summary: globalMMOVault.getRevenueSummary() });
  });

  app.post('/api/mmo-vault/link', async (req, res) => {
    const { url, note } = req.body || {};
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl.startsWith('http')) {
      return res.status(400).json({ success: false, error: 'URL không hợp lệ.' });
    }
    const lower = cleanUrl.toLowerCase();
    const platform =
      lower.includes('shopee.vn') || lower.includes('shope.ee')
        ? 'shopee'
        : lower.includes('tiktok.com')
          ? 'tiktok'
          : lower.includes('youtube.com') || lower.includes('youtu.be')
            ? 'youtube'
            : lower.includes('facebook.com') || lower.includes('fb.watch')
              ? 'facebook'
              : lower.includes('instagram.com')
                ? 'instagram'
                : lower.includes('docs.google.com/spreadsheets')
                  ? 'sheet'
                  : 'other';
    const item = await globalMMOVault.addLink({ platform, originalUrl: cleanUrl, note: String(note || '') });
    void globalCloudBackup.push();
    res.json({ success: true, item, summary: globalMMOVault.getRevenueSummary() });
  });

  // Serve locally cut YouTube clips / extracted MP3 audio
  app.get('/api/media/:filename', (req, res) => {
    const safeName = path.basename(req.params.filename);
    const fullPath = path.join(globalWorkflowStore.getDataDir(), 'media', safeName);
    if (!fs.existsSync(fullPath)) {
      return res.status(404).json({ success: false, error: 'Media file not found' });
    }
    return res.sendFile(fullPath);
  });

  app.post('/api/projects/seed-shopee-mmo', (req, res) => {
    const { spreadsheetId, botToken } = req.body || {};
    const result = globalWorkflowStore.ensureShopeeMMOProject(spreadsheetId, botToken);
    if (botToken) globalTelegramPoller.refresh();
    void globalCloudBackup.push();
    res.json({
      success: true,
      project: result.project,
      workflowCount: result.workflows.length,
      workflows: result.workflows,
    });
  });

  app.post('/api/google-sheets/auto-setup', async (req, res) => {
    try {
      const { accessToken, spreadsheetUrlOrId, botToken, title } = req.body || {};
      const storedGoogle = globalAccountsStore.getDefaultByPlatform('google');
      const rawToken = String(accessToken || storedGoogle?.token || '').trim();
      const sheetTitle = String(title || SHOPEE_MMO_SHEET_SCHEMA.title).trim();

      let finalSpreadsheetId = '';
      let finalSpreadsheetUrl = '';
      let mode: 'created_via_google_api' | 'bound_existing_sheet' | 'ready_for_oauth' = 'ready_for_oauth';

      // Case 1: User provided an existing Sheet URL or ID -> extract & bind directly
      if (spreadsheetUrlOrId && String(spreadsheetUrlOrId).trim()) {
        const raw = String(spreadsheetUrlOrId).trim();
        const m = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
        finalSpreadsheetId = m ? m[1] : raw;
        finalSpreadsheetUrl = `https://docs.google.com/spreadsheets/d/${finalSpreadsheetId}/edit`;
        mode = 'bound_existing_sheet';
      }

      // Case 2: Valid Google OAuth token (ya29...) -> create REAL Google Sheet with all 7 MMO tabs via Sheets API v4
      if (rawToken.startsWith('ya29.')) {
        if (!finalSpreadsheetId) {
          const createRes = await axios.post(
            'https://sheets.googleapis.com/v4/spreadsheets',
            {
              properties: { title: sheetTitle },
              sheets: SHOPEE_MMO_SHEET_SCHEMA.tabs.map((tab, idx) => ({
                properties: {
                  sheetId: idx + 1,
                  title: tab.name,
                  gridProperties: { frozenRowCount: 1 },
                },
              })),
            },
            {
              headers: { Authorization: `Bearer ${rawToken}` },
              timeout: 15000,
            }
          );
          finalSpreadsheetId = String(createRes.data.spreadsheetId || '');
          finalSpreadsheetUrl = String(
            createRes.data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${finalSpreadsheetId}/edit`
          );
          mode = 'created_via_google_api';
        }

        // Batch-write all header rows + sample rows into the created/bound Sheet
        if (finalSpreadsheetId) {
          await axios.post(
            `https://sheets.googleapis.com/v4/spreadsheets/${finalSpreadsheetId}/values:batchUpdate`,
            {
              valueInputOption: 'USER_ENTERED',
              data: SHOPEE_MMO_SHEET_SCHEMA.tabs.map((tab) => ({
                range: `${tab.name}!A1`,
                values: [tab.headers, tab.sampleRow],
              })),
            },
            {
              headers: { Authorization: `Bearer ${rawToken}` },
              timeout: 15000,
            }
          );
        }
      }

      // Save to AccountsHub + Bind into all 10 Shopee MMO workflows
      if (finalSpreadsheetId && storedGoogle) {
        globalAccountsStore.addResource(storedGoogle.id, {
          id: finalSpreadsheetId,
          name: sheetTitle,
          extra: 'Shopee MMO Master Sheet',
        });
      }

      const cleanBotToken = typeof botToken === 'string' && botToken.trim() ? botToken.trim() : undefined;
      if (cleanBotToken) {
        globalWorkflowStore.setCredentials({ SHOPEE_TELEGRAM_BOT_TOKEN: cleanBotToken });
        globalAccountsStore.upsert({
          platform: 'telegram',
          label: 'Bot Telegram Shopee Affiliate MMO',
          identifier: 'Shopee Affiliate Bot',
          token: cleanBotToken,
        });
      }

      const seeded = globalWorkflowStore.ensureShopeeMMOProject(finalSpreadsheetId || undefined, cleanBotToken);
      const updatedWorkflows = globalWorkflowStore.bindShopeeMMOConfig(finalSpreadsheetId || undefined, cleanBotToken);
      if (cleanBotToken) {
        globalTelegramPoller.refresh();
      }
      void globalCloudBackup.push();

      return res.json({
        success: true,
        mode,
        spreadsheetId: finalSpreadsheetId,
        spreadsheetUrl: finalSpreadsheetUrl,
        updatedWorkflows,
        project: seeded.project,
        tabsCount: SHOPEE_MMO_SHEET_SCHEMA.tabs.length,
        message:
          mode === 'created_via_google_api'
            ? `Đã tự tạo Google Sheet "${sheetTitle}" với ${SHOPEE_MMO_SHEET_SCHEMA.tabs.length} tab & gắn tự động vào ${updatedWorkflows} workflow!`
            : mode === 'bound_existing_sheet'
              ? `Đã gắn Google Sheet ID (${finalSpreadsheetId}) vào ${updatedWorkflows} workflow Shopee MMO!`
              : 'Chưa có Google OAuth Token (ya29...) trong Kho Tài Khoản. Hãy kết nối Google hoặc dán link Sheet để gắn tự động.',
      });
    } catch (err: any) {
      const apiMsg = err?.response?.data?.error?.message || err?.message || 'Lỗi tạo Google Sheet';
      return res.status(500).json({ success: false, error: apiMsg });
    }
  });

  // 7. Credentials Management
  app.get('/api/credentials', (req, res) => {
    const creds = globalWorkflowStore.getCredentials();
    const masked: Record<string, string> = {};
    for (const [k, v] of Object.entries(creds)) {
      if (typeof v === 'string') {
        const isSecret = /(_KEY|_TOKEN|_SECRET|_PASSWORD)/i.test(k);
        if (isSecret) {
          masked[k] = v.length > 8 ? v.slice(0, 4) + '••••••••' + v.slice(-4) : '••••••••';
        } else {
          // URLs, Models, Provider Names, Status are unmasked for UI selection
          masked[k] = v;
        }
      }
    }
    res.json({ success: true, credentials: masked, rawKeys: Object.keys(creds) });
  });

  app.post('/api/credentials', (req, res) => {
    const newCreds = req.body;
    globalWorkflowStore.setCredentials(newCreds);

    // Also update current process env
    for (const [k, v] of Object.entries(newCreds)) {
      if (typeof v === 'string' && v) {
        process.env[k] = v;
      }
    }

    globalTelegramPoller.refresh();
    res.json({ success: true, message: 'Cập nhật API Key thành công' });
  });

  // 8. Universal Webhook Handler
  app.all('/webhook/:path', async (req, res) => {
    // Meta / Facebook / Messenger Webhook Verification Challenge
    if (req.method === 'GET' && req.query['hub.challenge']) {
      return res.status(200).send(req.query['hub.challenge']);
    }

    const webhookPath = req.params.path;
    const workflows = globalWorkflowStore.getWorkflows();

    const matchingWorkflows = workflows.filter((w) =>
      w.active &&
      w.nodes.some(
        (n) =>
          (n.type.startsWith('trigger.') || n.type === 'trigger.webhook') &&
          (n.parameters?.path === webhookPath || n.parameters?.path === `/${webhookPath}` || !n.parameters?.path) &&
          (!n.parameters?.httpMethod || n.parameters?.httpMethod === req.method)
      )
    );

    if (matchingWorkflows.length === 0) {
      return res.status(404).json({
        success: false,
        error: `Không có workflow nào đang kích hoạt lắng nghe webhook: /webhook/${webhookPath} [${req.method}]`,
      });
    }

    const telegramMessage = req.body?.message || req.body?.edited_message || req.body;
    const extractedChatId = telegramMessage?.chat?.id || telegramMessage?.from?.id || req.body?.chat_id || req.body?.chatId;
    const extractedText = telegramMessage?.text || telegramMessage?.caption || (typeof req.body === 'string' ? req.body : req.body?.text) || '';
    const extractedSender = telegramMessage?.from?.first_name || telegramMessage?.from?.username || 'Khách hàng';
    const extractedUsername = telegramMessage?.from?.username || 'user';
    const extractedMessageId = telegramMessage?.message_id;

    const payload = {
      ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
      headers: req.headers,
      query: req.query,
      body: req.body,
      chatId: extractedChatId,
      text: extractedText,
      userQuery: extractedText,
      sender: extractedSender,
      username: extractedUsername,
      messageId: extractedMessageId,
      message: telegramMessage,
    };

    const runPromises = matchingWorkflows.map((wf) => {
      const webhookNode = wf.nodes.find(
        (n) => n.type === 'trigger.webhook' && n.parameters?.path === webhookPath
      );
      return WorkflowRunner.execute(wf, {
        executionMode: 'trigger',
        startNodeId: webhookNode?.id,
        initialData: [{ json: payload }],
        credentials: globalWorkflowStore.getCredentials(),
        onProgress: (event: any) => broadcast(event),
      });
    });

    const summaries = await Promise.all(runPromises);
    for (const s of summaries) globalWorkflowStore.addExecution(s);

    res.json({
      success: true,
      message: `Đã kích hoạt ${matchingWorkflows.length} workflow thành công qua webhook`,
      executions: summaries.map((s) => ({ id: s.id, workflowName: s.workflowName, status: s.status })),
    });
  });

  // 9. API Overview
  app.get(['/api', '/api/'], (req, res) => {
    res.json({
      status: 'online',
      service: 'vinceauto-backend-api',
      system: 'VinceAuto Automation Engine',
      version: '1.0.0',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      endpoints: [
        '/',
        '/health',
        '/ping',
        '/api/nodes',
        '/api/projects',
        '/api/workflows',
        '/api/credentials',
        '/api/tasks',
        '/api/tables',
        '/api/ai/build',
        '/webhook/:path',
      ],
    });
  });

  // 10. Static Frontend Serving or Dedicated API Status Dashboard
  const candidateDirs = [
    path.resolve(process.cwd(), 'frontend/dist'),
    path.resolve(process.cwd(), '../frontend/dist'),
    path.resolve(process.cwd(), '../../frontend/dist'),
  ];
  const frontendDist = candidateDirs.find((d) => fs.existsSync(d) && fs.existsSync(path.join(d, 'index.html')));

  if (frontendDist) {
    app.use(express.static(frontendDist));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/webhook') || req.path === '/health' || req.path === '/ping') {
        return next();
      }
      res.sendFile(path.join(frontendDist, 'index.html'));
    });
  } else {
    // When frontend is not built or backend runs standalone (e.g. Render backend only)
    app.get('/', (req, res) => {
      if (req.headers.accept?.includes('application/json')) {
        return res.json({
          status: 'online',
          name: 'VinceAuto Automation & AI Agent API',
          system: 'VinceAuto Automation Engine',
          version: '1.0.0',
          uptime: process.uptime(),
          health: '/health',
          ping: '/ping',
          api: '/api',
        });
      }

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.send(`<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>VinceAuto Backend API - Online</title>
  <style>
    body {
      background-color: #121214;
      color: #e6e8ec;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
      margin: 0;
      padding: 40px 20px;
      display: flex;
      justify-content: center;
      align-items: center;
      min-height: 100vh;
      box-sizing: border-box;
    }
    .card {
      background-color: #1a1a1e;
      border: 1px solid #2d2d34;
      border-radius: 16px;
      max-width: 640px;
      width: 100%;
      padding: 32px;
      box-shadow: 0 20px 40px rgba(0,0,0,0.5);
    }
    .badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 5px 14px;
      border-radius: 9999px;
      background: rgba(16, 185, 129, 0.15);
      border: 1px solid rgba(16, 185, 129, 0.3);
      color: #34d399;
      font-size: 12px;
      font-weight: 600;
    }
    .pulse {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: #34d399;
      box-shadow: 0 0 10px #34d399;
    }
    h1 { font-size: 22px; margin: 18px 0 8px; font-weight: 700; color: #fff; }
    p { font-size: 13px; color: #9ca3af; line-height: 1.6; margin: 0 0 20px; }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 16px; }
    .btn {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 14px;
      border-radius: 10px;
      background: #232328;
      border: 1px solid #32323a;
      color: #e6e8ec;
      text-decoration: none;
      font-size: 12px;
      font-family: monospace;
      transition: all 0.2s;
    }
    .btn:hover { background: #2b2b32; border-color: #454550; color: #fff; transform: translateY(-1px); }
    .tag { font-size: 10px; color: #60a5fa; font-family: sans-serif; }
    .footer { margin-top: 24px; padding-top: 16px; border-top: 1px solid #282830; font-size: 11px; color: #71717a; text-align: center; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge"><div class="pulse"></div> Backend API Đang Hoạt Động</div>
    <h1>VinceAuto API Service ⚡</h1>
    <p>Máy chủ tự động hóa quy trình & điều phối AI Agent đang trực tuyến và sẵn sàng xử lý yêu cầu.</p>
    <div class="grid">
      <a href="/health" class="btn"><span>/health</span> <span class="tag">Trạng thái</span></a>
      <a href="/ping" class="btn"><span>/ping</span> <span class="tag">Keep-Alive</span></a>
      <a href="/api/nodes" class="btn"><span>/api/nodes</span> <span class="tag">400+ Nodes</span></a>
      <a href="/api/workflows" class="btn"><span>/api/workflows</span> <span class="tag">Quy trình</span></a>
      <a href="/api/projects" class="btn"><span>/api/projects</span> <span class="tag">Dự án</span></a>
      <a href="/api/credentials" class="btn"><span>/api/credentials</span> <span class="tag">API Keys</span></a>
    </div>
    <div class="footer">VinceAuto Platform v1.0.0 • Hệ thống tự động hóa & AI Agent</div>
  </div>
</body>
</html>`);
    });
  }

  // 11. Catch-all 404 Handler (prevents raw "Cannot GET ...")
  app.use((req, res) => {
    if (req.headers.accept?.includes('text/html')) {
      res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8').send(`
<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8">
  <title>404 - VinceAuto</title>
  <style>body{background:#121214;color:#e6e8ec;font-family:sans-serif;padding:60px 20px;text-align:center;}a{color:#60a5fa;text-decoration:none;}a:hover{text-decoration:underline;}code{background:#222;padding:2px 6px;border-radius:4px;color:#f87171;}</style>
</head>
<body>
  <h2>404 — Tuyến đường không tồn tại</h2>
  <p>Đường dẫn <code>${req.method} ${req.originalUrl}</code> không có trên hệ thống.</p>
  <p><a href="/">Quay về Trang chủ Backend</a> • <a href="/health">Kiểm tra /health</a> • <a href="/api">Danh sách /api</a></p>
</body>
</html>`);
    } else {
      res.status(404).json({
        success: false,
        error: `Cannot ${req.method} ${req.originalUrl}`,
        message: 'Tuyến đường không tồn tại trên VinceAuto Backend API',
        availableEndpoints: ['/', '/health', '/ping', '/api', '/api/nodes', '/api/workflows', '/api/projects', '/webhook/:path'],
      });
    }
  });

  return { app, server, broadcast };
}
