import { execFile } from 'child_process';
import { promisify } from 'util';
import axios from 'axios';
import { INodeType, IExecutionContext, INodeExecutionData, INode } from '../engine/types.js';
import { ExpressionEvaluator } from '../engine/expression.js';
import { globalAIRouter } from '../ai/router.js';

const execFileAsync = promisify(execFile);

export class VinceBrowserAgentNode implements INodeType {
  description = {
    name: 'vince.browserAgent',
    displayName: 'AI Web Browser & Data Scraper (Playwright)',
    icon: 'Globe',
    category: 'ai' as const,
    description:
      'Tự động mở trang web bằng trình duyệt Playwright, chụp ảnh màn hình, trích xuất dữ liệu có cấu trúc (giá sản phẩm, deal, bài viết) bằng AGY Agent',
    version: 1,
    properties: [
      {
        name: 'action',
        displayName: 'Hành Động Trình Duyệt',
        type: 'options' as const,
        default: 'extract_structured',
        options: [
          { name: '🔍 Trích xuất dữ liệu có cấu trúc bằng AGY Agent', value: 'extract_structured' },
          { name: '🔗 Quét toàn bộ link sản phẩm / bài viết trên trang', value: 'extract_links' },
          { name: '📸 Chụp ảnh kiểm thử giao diện (QA Snapshot)', value: 'qa_snapshot' },
        ],
        required: true,
      },
      {
        name: 'url',
        displayName: 'Đường dẫn Website (URL)',
        type: 'string' as const,
        default: '{{ $json.url || "https://example.com" }}',
        placeholder: 'https://...',
        required: true,
      },
      {
        name: 'extractPrompt',
        displayName: 'Yêu Cầu Trích Xuất (AI Instruction)',
        type: 'string' as const,
        default: 'Trích xuất tiêu đề chính, giá bán, khuyến mãi và tóm tắt nội dung quan trọng nhất dạng JSON ngắn gọn.',
      },
    ],
    inputs: ['main'],
    outputs: ['main'],
  };

  async execute(
    context: IExecutionContext,
    inputData: INodeExecutionData[],
    node: INode
  ): Promise<INodeExecutionData[]> {
    const items = inputData.length > 0 ? inputData : [{ json: {} }];
    const results: INodeExecutionData[] = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const action = String(node.parameters.action || 'extract_structured');
      const targetUrl = String(
        ExpressionEvaluator.evaluate(node.parameters.url, item, context, i) || item.json.url || ''
      ).trim();
      const extractPrompt = String(
        ExpressionEvaluator.evaluate(node.parameters.extractPrompt, item, context, i) ||
          'Tóm tắt nội dung chính của trang web.'
      ).trim();

      if (!targetUrl.startsWith('http')) {
        results.push({ json: { ...item.json, error: 'URL không hợp lệ (cần bắt đầu bằng http/https).' } });
        continue;
      }

      let rawText = '';
      let links: string[] = [];
      let engineUsed = 'http_fetch';

      // Attempt Playwright CLI snapshot first when running on a host with playwright-cli
      try {
        const cliBin = process.platform === 'win32' ? 'playwright-cli.cmd' : 'playwright-cli';
        const { stdout } = await execFileAsync(cliBin, ['open', targetUrl], { timeout: 20000 });
        if (stdout && stdout.length > 40) {
          rawText = stdout.slice(0, 8000);
          engineUsed = 'playwright-cli';
        }
        await execFileAsync(cliBin, ['close'], { timeout: 8000 }).catch(() => undefined);
      } catch {
        // Fallback cleanly to fast HTTP HTML fetch + text/link extraction
        try {
          const resp = await axios.get(targetUrl, {
            timeout: 15000,
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; VinceAutoBot/1.0)' },
          });
          const html = typeof resp.data === 'string' ? resp.data : JSON.stringify(resp.data);
          const hrefMatches = html.match(/https?:\/\/[^\s"'<>]+/g) || [];
          links = Array.from(new Set(hrefMatches)).slice(0, 40);
          rawText = html
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<[^>]+>/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 6000);
        } catch (fetchErr: any) {
          rawText = `Không thể tải trang trực tiếp: ${fetchErr.message}`;
        }
      }

      let aiExtracted = '';
      if (action === 'extract_structured' && rawText) {
        try {
          const aiRes = await globalAIRouter.routeAndExecute(
            [
              {
                role: 'system',
                content:
                  'Bạn là AGY Data Scraper Agent. Hãy đọc nội dung trang web và trích xuất dữ liệu ngắn gọn, chính xác theo yêu cầu của người dùng bằng tiếng Việt.',
              },
              {
                role: 'user',
                content: `URL: ${targetUrl}\nYêu cầu: ${extractPrompt}\n\nNội dung trang:\n${rawText.slice(0, 4500)}`,
              },
            ],
            'auto',
            'agy',
            { temperature: 0.2 }
          );
          aiExtracted = aiRes.text;
        } catch (err: any) {
          aiExtracted = `AGY extraction fallback: ${err.message}`;
        }
      }

      results.push({
        json: {
          ...item.json,
          url: targetUrl,
          action,
          engineUsed,
          linksFound: links.length,
          links: links.slice(0, 20),
          extractedData: aiExtracted || rawText.slice(0, 1200),
          scrapedAt: new Date().toISOString(),
        },
      });
    }

    return results;
  }
}
