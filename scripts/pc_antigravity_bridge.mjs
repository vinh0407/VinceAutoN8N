#!/usr/bin/env node
/**
 * VinceAuto — Windows PC Antigravity Bridge (@vince_mmo_admin_bot)
 *
 * Polls Render (/api/studio/jobs/claim) for remote PC commands:
 *   - pc_screenshot    : captures full primary screen PNG and sends to Telegram
 *   - agy_switch_model : switches active Antigravity model (flash_lite | flash | pro)
 *   - agy_prompt       : creates an Antigravity conversation via ConversationService
 *                        (if ANTIGRAVITY_LS_ADDRESS + ANTIGRAVITY_CSRF_TOKEN are set)
 *                        or pastes & submits directly into the Antigravity window + sends screenshot
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

const BACKEND_URL = (process.env.VINCEAUTO_BACKEND_URL || 'https://vinceauto-backend.onrender.com').replace(/\/+$/, '');
const POLL_INTERVAL_MS = 3000;
const BRIDGE_EMAIL = process.env.GOOGLE_PRIMARY_EMAIL || 'thu.dvc75@gmail.com';

function loadJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function resolveBotTokenAndBridgeKey() {
  const creds = loadJsonSafe(path.resolve('data/credentials.json')) || {};
  let botToken = String(process.env.ANTIGRAVITY_BOT_TOKEN || creds.ANTIGRAVITY_BOT_TOKEN || '').trim();
  if (!botToken) {
    const accRaw = loadJsonSafe(path.resolve('data/accounts.json'));
    const accList = Array.isArray(accRaw) ? accRaw : accRaw?.accounts || [];
    const found = accList.find((a) => String(a?.token || '').startsWith('9058410602:'));
    if (found?.token) botToken = String(found.token).trim();
  }
  const bridgeKey = String(
    process.env.STUDIO_BRIDGE_SECRET || creds.STUDIO_BRIDGE_SECRET || (botToken ? botToken.slice(-16) : '')
  ).trim();
  return { botToken, bridgeKey };
}

const { botToken: BOT_TOKEN, bridgeKey: BRIDGE_KEY } = resolveBotTokenAndBridgeKey();
if (!BOT_TOKEN || !BRIDGE_KEY) {
  console.error('❌ Thiếu ANTIGRAVITY_BOT_TOKEN hoặc STUDIO_BRIDGE_SECRET (kiểm tra data/accounts.json hoặc .env).');
  process.exit(1);
}

let currentModel = 'pro';

async function sendTelegramText(chatId, text) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chatId), text: String(text).slice(0, 4000) }),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Telegram sendMessage ${res.status}: ${body.slice(0, 200)}`);
  }
}

async function sendTelegramPhoto(chatId, filePath, caption = '') {
  const bytes = fs.readFileSync(filePath);
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', String(caption).slice(0, 1000));
  form.append('photo', new Blob([bytes], { type: 'image/png' }), path.basename(filePath));

  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendPhoto`, {
    method: 'POST',
    body: form,
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Telegram sendPhoto ${res.status}: ${body.slice(0, 200)}`);
  }
}

async function captureScreenPng(outPath) {
  const psScript = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$bmp.Save('${outPath.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
`;
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 20000 });
}

async function sendPromptToAntigravity(promptText, model) {
  const lsAddr = String(process.env.ANTIGRAVITY_LS_ADDRESS || '').trim();
  const csrf = String(process.env.ANTIGRAVITY_CSRF_TOKEN || '').trim();

  if (lsAddr && csrf) {
    const res = await fetch(`http://${lsAddr}/product.v1.ConversationService/CreateConversation`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify({
        model,
        tags: ['telegram'],
        prompt: [{ text: promptText }],
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(`ConversationService ${res.status}: ${errBody.slice(0, 200)}`);
    }
    const data = await res.json();
    const conv = data?.conversation || {};
    return {
      mode: 'ConversationService',
      id: conv.id || '',
      title: conv.annotations?.title || conv.state?.summary || 'Đã tạo phiên mới',
    };
  }

  // Fallback: paste prompt into active Antigravity window on Windows
  const b64 = Buffer.from(promptText, 'utf8').toString('base64');
  const psPaste = `
$txt = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
Set-Clipboard -Value $txt
$wshell = New-Object -ComObject WScript.Shell
$ok = $wshell.AppActivate('Antigravity')
if (-not $ok) { throw 'Không tìm thấy cửa sổ Antigravity đang mở trên PC.' }
Start-Sleep -Milliseconds 350
$wshell.SendKeys('^v')
Start-Sleep -Milliseconds 200
$wshell.SendKeys('{ENTER}')
`;
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psPaste], { timeout: 15000 });
  return { mode: 'UI Paste', id: '', title: 'Đã dán & gửi vào cửa sổ Antigravity' };
}

async function completeJob(jobId, ok, error) {
  await fetch(`${BACKEND_URL}/api/studio/jobs/${encodeURIComponent(jobId)}/complete`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-bridge-key': BRIDGE_KEY,
    },
    body: JSON.stringify({ ok, ...(error ? { error } : {}) }),
  }).catch(() => undefined);
}

async function switchTabOnPc(mode) {
  const sendKey = mode === 'alt_tab' ? '%{TAB}' : mode === 'ctrl_shift_tab' ? '^+{TAB}' : '^{TAB}';
  const psScript = `
$wshell = New-Object -ComObject WScript.Shell
$wshell.SendKeys('${sendKey}')
`;
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 10000 });
}

async function openAppOnPc(appRaw) {
  const trimmed = String(appRaw || '').trim();
  const key = trimmed.toLowerCase();
  let psScript = '';
  if (key === 'antigravity') {
    psScript = `
$wshell = New-Object -ComObject WScript.Shell
if (-not $wshell.AppActivate('Antigravity')) { Start-Process 'antigravity' }
`;
  } else if (key === 'chrome') {
    psScript = `Start-Process 'chrome'`;
  } else if (key === 'telegram') {
    psScript = `
$wshell = New-Object -ComObject WScript.Shell
if (-not $wshell.AppActivate('Telegram')) {
  $tg = Join-Path $env:APPDATA 'Telegram Desktop\\Telegram.exe'
  if (Test-Path $tg) { Start-Process $tg } else { Start-Process 'tg://' }
}
`;
  } else if (key === 'explorer') {
    psScript = `Start-Process 'explorer'`;
  } else {
    if (!/^[a-zA-Z0-9._\-\s:\\/]{1,80}$/.test(trimmed)) {
      throw new Error('Tên ứng dụng chứa ký tự không hợp lệ.');
    }
    const b64 = Buffer.from(trimmed, 'utf8').toString('base64');
    psScript = `
$app = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))
Start-Process -FilePath $app
`;
  }
  await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 15000 });
}

async function handleJob(job) {
  const { id, kind, chatId, prompt, model } = job;
  console.log(`[Bridge] Claimed job ${id} (${kind})`);
  try {
    if (kind === 'pc_screenshot') {
      const tmpPng = path.join(os.tmpdir(), `vince_pc_${Date.now()}.png`);
      try {
        await captureScreenPng(tmpPng);
        await sendTelegramPhoto(chatId, tmpPng, `📸 Ảnh màn hình PC (${new Date().toLocaleTimeString('vi-VN')})`);
      } finally {
        if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
      }
      await completeJob(id, true);
      return;
    }

    if (kind === 'agy_switch_model') {
      currentModel = model || prompt || 'pro';
      await sendTelegramText(chatId, `🧠 PC Bridge đã chuyển Model Antigravity đang hoạt động sang: ${currentModel}`);
      await completeJob(id, true);
      return;
    }

    if (kind === 'agy_prompt') {
      const activeModel = model || currentModel || 'pro';
      const result = await sendPromptToAntigravity(prompt, activeModel);
      if (result.mode === 'ConversationService') {
        await sendTelegramText(
          chatId,
          `✅ Antigravity đã nhận prompt (Model: ${activeModel})\n• ID phiên: ${result.id}\n• Tiêu đề: ${result.title}`
        );
      } else {
        await new Promise((r) => setTimeout(r, 2000));
        const tmpPng = path.join(os.tmpdir(), `vince_agy_${Date.now()}.png`);
        try {
          await captureScreenPng(tmpPng);
          await sendTelegramPhoto(
            chatId,
            tmpPng,
            `✅ Đã gửi prompt vào Antigravity (${activeModel}) — ảnh xác nhận`
          );
        } finally {
          if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
        }
      }
      await completeJob(id, true);
      return;
    }

    if (kind === 'pc_switch_tab') {
      const mode = String(prompt || 'ctrl_tab');
      await switchTabOnPc(mode);
      await new Promise((r) => setTimeout(r, 700));
      const tmpPng = path.join(os.tmpdir(), `vince_tab_${Date.now()}.png`);
      try {
        await captureScreenPng(tmpPng);
        await sendTelegramPhoto(chatId, tmpPng, `🔄 Đã chuyển tab/cửa sổ (${mode})`);
      } finally {
        if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
      }
      await completeJob(id, true);
      return;
    }

    if (kind === 'pc_open_app') {
      const appName = String(prompt || '').trim();
      await openAppOnPc(appName);
      await new Promise((r) => setTimeout(r, 1800));
      const tmpPng = path.join(os.tmpdir(), `vince_app_${Date.now()}.png`);
      try {
        await captureScreenPng(tmpPng);
        await sendTelegramPhoto(chatId, tmpPng, `🖥️ Đã mở ứng dụng: ${appName}`);
      } finally {
        if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng);
      }
      await completeJob(id, true);
      return;
    }

    await completeJob(id, false, `Unsupported bridge job kind: ${kind}`);
  } catch (err) {
    const msg = err?.message || String(err);
    console.error(`[Bridge] Job ${id} failed:`, msg);
    await sendTelegramText(chatId, `❌ Lỗi thực thi trên PC (${kind}): ${msg}`).catch(() => undefined);
    await completeJob(id, false, msg);
  }
}

async function pollLoop() {
  console.log(`🟢 VinceAuto PC Antigravity Bridge đang chạy!`);
  console.log(`   • Backend: ${BACKEND_URL}`);
  console.log(`   • Model mặc định: ${currentModel}`);
  while (true) {
    try {
      const res = await fetch(`${BACKEND_URL}/api/studio/jobs/claim`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-bridge-key': BRIDGE_KEY,
        },
        body: JSON.stringify({ email: BRIDGE_EMAIL }),
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.job) {
          await handleJob(data.job);
        }
      } else if (res.status === 401) {
        console.warn('⚠️ Bridge key bị từ chối (401) — kiểm tra STUDIO_BRIDGE_SECRET / ANTIGRAVITY_BOT_TOKEN trên Render!');
      }
    } catch (err) {
      console.warn('[Bridge] Poll error:', err?.message || err);
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
}

pollLoop();
