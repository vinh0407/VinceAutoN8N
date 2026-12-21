import axios from 'axios';

export interface IRemoteJobItem {
  source: 'Remotive' | 'RemoteOK';
  title: string;
  company: string;
  location: string;
  salary?: string;
  url: string;
  postedAt: string;
  tags: string[];
}

export type RemoteJobCategory = 'all' | 'ai' | 'video' | 'marketing';

const CATEGORY_KEYWORDS: Record<RemoteJobCategory, string[]> = {
  all: [],
  ai: ['ai', 'automation', 'n8n', 'llm', 'machine learning', 'agent', 'python', 'prompt', 'data'],
  video: ['video', 'editor', 'design', 'ui', 'ux', 'graphic', 'motion', 'creative', 'figma', 'media'],
  marketing: ['marketing', 'content', 'social', 'seo', 'growth', 'copywriter', 'affiliate', 'community'],
};

function matchesCategory(job: IRemoteJobItem, category: RemoteJobCategory, customKeyword?: string): boolean {
  const hay = `${job.title} ${job.company} ${job.tags.join(' ')}`.toLowerCase();
  if (customKeyword && customKeyword.trim()) {
    return hay.includes(customKeyword.trim().toLowerCase());
  }
  const kws = CATEGORY_KEYWORDS[category] || [];
  if (kws.length === 0) return true;
  return kws.some((kw) => hay.includes(kw));
}

export async function fetchTodayRemoteJobs(opts?: {
  category?: RemoteJobCategory;
  keyword?: string;
  limit?: number;
}): Promise<IRemoteJobItem[]> {
  const category = opts?.category || 'all';
  const keyword = opts?.keyword || '';
  const limit = Math.max(3, Math.min(15, opts?.limit || 8));

  const results: IRemoteJobItem[] = [];

  // 1. Remotive Public API (free, no key — featured in awesome-remote-job)
  const remotiveTask = axios
    .get('https://remotive.com/api/remote-jobs?limit=40', {
      timeout: 12000,
      headers: { 'User-Agent': 'VinceAutoJobRadar/1.0' },
    })
    .then((res) => {
      const jobs: any[] = Array.isArray(res.data?.jobs) ? res.data.jobs : [];
      for (const j of jobs) {
        if (!j?.title || !j?.url) continue;
        results.push({
          source: 'Remotive',
          title: String(j.title).trim(),
          company: String(j.company_name || 'Company').trim(),
          location: String(j.candidate_required_location || 'Worldwide').trim(),
          salary: j.salary ? String(j.salary).trim() : undefined,
          url: String(j.url).trim(),
          postedAt: String(j.publication_date || new Date().toISOString()),
          tags: Array.isArray(j.tags) ? j.tags.slice(0, 5).map(String) : [],
        });
      }
    })
    .catch(() => undefined);

  // 2. RemoteOK Public API (free, no key — featured in awesome-remote-job)
  const remoteOkTask = axios
    .get('https://remoteok.com/api', {
      timeout: 12000,
      headers: { 'User-Agent': 'VinceAutoJobRadar/1.0' },
    })
    .then((res) => {
      const arr: any[] = Array.isArray(res.data) ? res.data : [];
      for (const j of arr.slice(1, 50)) {
        if (!j?.position || !j?.url) continue;
        const salMin = j.salary_min ? Number(j.salary_min) : 0;
        const salMax = j.salary_max ? Number(j.salary_max) : 0;
        const salary =
          salMin > 0 && salMax > 0
            ? `$${Math.round(salMin / 1000)}k–$${Math.round(salMax / 1000)}k/năm`
            : undefined;
        results.push({
          source: 'RemoteOK',
          title: String(j.position).trim(),
          company: String(j.company || 'Company').trim(),
          location: String(j.location || 'Worldwide').trim() || 'Worldwide',
          salary,
          url: String(j.url).trim(),
          postedAt: String(j.date || new Date().toISOString()),
          tags: Array.isArray(j.tags) ? j.tags.slice(0, 5).map(String) : [],
        });
      }
    })
    .catch(() => undefined);

  await Promise.all([remotiveTask, remoteOkTask]);

  // Deduplicate by URL & sort newest first
  const seen = new Set<string>();
  const filtered = results
    .filter((j) => {
      const key = j.url.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return matchesCategory(j, category, keyword);
    })
    .sort((a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime());

  return filtered.slice(0, limit);
}

export function formatRemoteJobsMessage(
  jobs: IRemoteJobItem[],
  label: string
): string {
  if (jobs.length === 0) {
    return `💼 Hiện chưa tìm thấy job remote mới cho mục **${label}** — thử chọn **"Tất cả mới nhất"** nhé!`;
  }
  const lines = jobs.map((j, i) => {
    const d = new Date(j.postedAt);
    const dateStr = Number.isNaN(d.getTime()) ? '' : `${d.getDate()}/${d.getMonth() + 1}`;
    const salStr = j.salary ? ` • 💰 ${j.salary}` : '';
    return (
      `${i + 1}. **${j.title}**\n` +
      `   🏢 ${j.company} • 🌍 ${j.location}${salStr}\n` +
      `   📌 ${j.source}${dateStr ? ` (${dateStr})` : ''} • 🔗 ${j.url}`
    );
  });
  return (
    `💼 **TOP ${jobs.length} JOB REMOTE MỚI NHẤT HÔM NAY (${label})**\n` +
    `*(Nguồn: Remotive & RemoteOK — từ danh mục awesome-remote-job)*\n\n` +
    lines.join('\n\n')
  );
}
