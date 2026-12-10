import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export interface IExtractedDocResult {
  text: string;
  engine: 'markitdown' | 'paddleocr' | 'builtin_parser';
}

/**
 * Universal Document & Image OCR Parser:
 * 1. Tries Microsoft `markitdown` CLI / Python module (DOCX, XLSX, PPTX, PDF, HTML, Audio -> Markdown).
 * 2. For images (or scanned PDFs), tries `PaddleOCR` Python library if available on host.
 * 3. Always falls back cleanly to pure-JS extraction (UTF-8 / PDF text stream / Office XML) so Render Cloud never crashes.
 */
export async function extractDocumentOrOCR(buffer: Buffer, fileName: string): Promise<IExtractedDocResult> {
  const safeExt = path.extname(fileName || '.txt').toLowerCase() || '.bin';
  const tmpFile = path.join(os.tmpdir(), `vinceauto_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${safeExt}`);
  const isImage = ['.png', '.jpg', '.jpeg', '.webp', '.bmp'].includes(safeExt);

  try {
    fs.writeFileSync(tmpFile, buffer);

    // 1. Image OCR via PaddleOCR (if installed on host)
    if (isImage) {
      try {
        const pyCode = [
          'import sys',
          'from paddleocr import PaddleOCR',
          'ocr = PaddleOCR(use_angle_cls=True, lang="vi", show_log=False)',
          'res = ocr.ocr(sys.argv[1], cls=True)',
          'lines = []',
          'for page in (res or []):',
          '    for item in (page or []):',
          '        if item and len(item) > 1 and item[1]: lines.append(str(item[1][0]))',
          'print("\\n".join(lines))',
        ].join('\n');
        const { stdout } = await execFileAsync('python', ['-c', pyCode, tmpFile], { timeout: 30000 });
        const ocrText = String(stdout || '').trim();
        if (ocrText.length > 2) {
          return { text: ocrText.slice(0, 12000), engine: 'paddleocr' };
        }
      } catch {
        // PaddleOCR not installed on cloud container -> caller will use Vision LLM OCR
      }
    }

    // 2. Document-to-Markdown via Microsoft MarkItDown (PDF, DOCX, XLSX, PPTX, HTML, etc.)
    if (!isImage) {
      for (const [cmd, args] of [
        ['markitdown', [tmpFile]],
        ['python', ['-m', 'markitdown', tmpFile]],
      ] as Array<[string, string[]]>) {
        try {
          const { stdout } = await execFileAsync(cmd, args, { timeout: 25000, maxBuffer: 5 * 1024 * 1024 });
          const md = String(stdout || '').trim();
          if (md.length > 5) {
            return { text: md.slice(0, 14000), engine: 'markitdown' };
          }
        } catch {
          // try next
        }
      }
    }

    // 3. Built-in pure-JS fallback (works 100% on Render Free without Python binaries)
    if (safeExt === '.pdf') {
      const latin = buffer.toString('latin1');
      const chunks = latin.match(/\(([^()\\]{3,240})\)/g) || [];
      const extracted = chunks
        .map((c) => c.slice(1, -1).replace(/[^\x20-\x7E\u00C0-\u024F\u1E00-\u1EFF]/g, ' '))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        text:
          extracted.slice(0, 10000) ||
          '(PDF dạng ảnh scan — hãy gửi ảnh chụp trang PDF hoặc cài MarkItDown/PaddleOCR để đọc chữ chính xác 100%.)',
        engine: 'builtin_parser',
      };
    }

    if (['.txt', '.md', '.json', '.csv', '.ts', '.tsx', '.js', '.jsx', '.py', '.html', '.xml', '.yml', '.yaml', '.env', '.sql', '.css'].includes(safeExt)) {
      return { text: buffer.toString('utf8').slice(0, 14000), engine: 'builtin_parser' };
    }

    // Generic printable text sweep for binary/office files when markitdown is unavailable
    const printable = buffer
      .toString('utf8')
      .replace(/[^\x20-\x7E\n\r\t\u00C0-\u024F\u1E00-\u1EFF]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    return { text: printable.slice(0, 8000), engine: 'builtin_parser' };
  } finally {
    try {
      if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
    } catch {
      // ignore cleanup error
    }
  }
}
