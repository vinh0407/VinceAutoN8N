#!/usr/bin/env node
/**
 * VinceAuto Automated Browser QA & Click-Path Audit (playwright-cli)
 * Usage: pnpm qa:e2e [url]
 */
import { execSync } from 'child_process';

const TARGET = process.argv[2] || 'http://localhost:5678';
const cli = (cmd) => execSync(`playwright-cli ${cmd}`, { encoding: 'utf8', stdio: 'pipe' });

console.log(`🧪 Starting VinceAuto Browser QA Audit on ${TARGET}...`);
try {
  cli(`open ${TARGET}`);
  const snap = cli('snapshot');
  if (snap.includes('Tạo Tài Khoản') || snap.includes('Đăng nhập')) {
    cli('fill "input[type=text]" "vinceadmin"');
    cli('fill "input[type=password]" "VinceAutoTest123"');
    cli('click "button[type=submit]"');
  }
  const errors = cli('console error');
  const reqs = cli('requests');
  const hasShopee = cli('find "Shopee"');
  const hasVideo = cli('find "Video AI"');
  const hasRevenueBtn = cli('find "Doanh thu"');
  cli('close');

  console.log('\n--- Console Errors ---\n' + errors.trim());
  console.log('\n--- Network Requests ---\n' + reqs.trim());
  console.log('\n✅ Checks:', {
    shopeeProjectVisible: !hasShopee.includes('No matches'),
    videoAIProjectVisible: !hasVideo.includes('No matches'),
    revenueDashboardVisible: !hasRevenueBtn.includes('No matches'),
  });
} catch (err) {
  try { cli('close'); } catch {}
  console.error('❌ QA Audit failed:', err.message);
  process.exit(1);
}
