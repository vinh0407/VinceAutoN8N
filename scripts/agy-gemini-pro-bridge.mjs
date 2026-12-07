#!/usr/bin/env node
/**
 * =========================================================================
 * VINCEAUTO — AGY / GOOGLE GEMINI PRO CÁ NHÂN BRIDGE (KHÔNG CẦN API KEY!)
 * =========================================================================
 * Chạy cầu nối OpenAI-compatible tại: http://127.0.0.1:8787/v1
 * Sử dụng trực tiếp tài khoản Google Gemini Pro cá nhân thông qua
 * official `@google/gemini-cli` (đăng nhập bằng tài khoản Google 1 lần).
 *
 * Cách dùng:
 *   1. Lần đầu (nếu chưa đăng nhập): chạy `gemini` -> chọn "Login with Google"
 *   2. Chạy cầu nối: `pnpm bridge:gemini-pro`
 *   3. VinceAuto tự động gọi qua AGY_BASE_URL=http://127.0.0.1:8787/v1
 * =========================================================================
 */

import http from 'http';
import { spawn } from 'child_process';

const PORT = Number(process.env.AGY_BRIDGE_PORT || 8787);
const GEMINI_BIN = process.platform === 'win32' ? 'gemini.cmd' : 'gemini';

function runGeminiCli(prompt, model) {
  return new Promise((resolve, reject) => {
    const args = ['-p', prompt];
    if (model && model.startsWith('gemini-')) {
      args.unshift('-m', model);
    }

    const child = spawn(GEMINI_BIN, args, {
      shell: process.platform === 'win32',
      env: { ...process.env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Gemini CLI timeout sau 90 giây.'));
    }, 90000);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      const cleaned = stdout
        .replace(/^Loaded cached credentials\.?\s*/gim, '')
        .trim();
      if (code === 0 && cleaned) {
        resolve(cleaned);
      } else {
        reject(new Error(stderr.trim() || cleaned || `Gemini CLI exited with code ${code}`));
      }
    });
  });
}

function formatMessagesToPrompt(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return 'Xin chào!';
  return messages
    .map((m) => {
      const role = m.role === 'system' ? '[HƯỚNG DẪN HỆ THỐNG]' : m.role === 'assistant' ? '[TRỢ LÝ]' : '[NGƯỜI DÙNG]';
      return `${role}\n${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`;
    })
    .join('\n\n');
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.url === '/health' || req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        ok: true,
        service: 'VinceAuto AGY — Gemini Pro Personal Bridge (No API Key)',
        endpoint: `http://127.0.0.1:${PORT}/v1`,
      })
    );
    return;
  }

  if (req.url === '/v1/models') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(
      JSON.stringify({
        object: 'list',
        data: [
          { id: 'agy-gemini-pro-personal', object: 'model', owned_by: 'google-personal-oauth' },
          { id: 'gemini-2.5-pro', object: 'model', owned_by: 'google-personal-oauth' },
          { id: 'gemini-2.5-flash', object: 'model', owned_by: 'google-personal-oauth' },
        ],
      })
    );
    return;
  }

  if (req.method === 'POST' && (req.url === '/v1/chat/completions' || req.url === '/chat/completions')) {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf8');
    });
    req.on('end', async () => {
      try {
        const body = JSON.parse(raw || '{}');
        const prompt = formatMessagesToPrompt(body.messages);
        const requestedModel = typeof body.model === 'string' ? body.model : '';
        const text = await runGeminiCli(prompt, requestedModel);

        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            id: `chatcmpl-agy-${Date.now()}`,
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: requestedModel || 'agy-gemini-pro-personal',
            choices: [
              {
                index: 0,
                message: { role: 'assistant', content: text },
                finish_reason: 'stop',
              },
            ],
          })
        );
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(
          JSON.stringify({
            error: {
              message: `Gemini Pro CLI Bridge lỗi: ${err.message}. Hãy chạy lệnh "gemini" 1 lần để đăng nhập tài khoản Google Gemini Pro cá nhân.`,
              type: 'gemini_cli_error',
            },
          })
        );
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'Not found' }));
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`
======================================================================
  ⚡ VINCEAUTO — AGY / GOOGLE GEMINI PRO CÁ NHÂN BRIDGE (0 API KEY) ⚡
======================================================================
  🌐 Local OpenAI Endpoint:  http://127.0.0.1:${PORT}/v1
  🤖 Engine:                 Official Google Gemini CLI (Personal OAuth)
  📌 Cách gắn vào VinceAuto:
     • Local:  Thêm AGY_BASE_URL=http://127.0.0.1:${PORT}/v1 vào backend/.env
     • Cloud:  Chạy thêm "npx cloudflared tunnel --url http://127.0.0.1:${PORT}"
               rồi dán URL tunnel + "/v1" vào AGY_BASE_URL trên Render!
======================================================================
  `);
});
