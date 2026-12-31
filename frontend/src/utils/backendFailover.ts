import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

const RENDER_BACKEND_URL = 'https://vinceauto-backend.onrender.com';

function normalizeUrl(url: string | undefined): string {
  return (url || '').trim().replace(/\/+$/, '');
}

export function getBackendCandidates(): string[] {
  const envPrimary = normalizeUrl((import.meta as any).env?.VITE_API_BASE_URL);
  const envFallback = normalizeUrl((import.meta as any).env?.VITE_FALLBACK_API_BASE_URL);
  const isLocalHost =
    typeof window !== 'undefined' &&
    /^(localhost|127\.0\.0\.1)$/i.test(window.location.hostname);

  if (isLocalHost) {
    // On local dev server, always prefer Vite proxy to localhost:5678
    return [''];
  }

  const raw = [envPrimary, RENDER_BACKEND_URL, envFallback].filter(Boolean);
  return Array.from(new Set(raw));
}

let activeBackendUrl = '';

export function getActiveBackendUrl(): string {
  return activeBackendUrl || axios.defaults.baseURL || '';
}

export function getActiveBackendLabel(): string {
  const url = getActiveBackendUrl();
  if (!url) return 'Local (127.0.0.1:5678)';
  if (url.includes('onrender.com')) return 'Render Cloud';
  if (url.includes('trycloudflare.com')) return 'Cloudflare Tunnel (PC)';
  if (url.includes('hf.space')) return 'HuggingFace Space';
  if (url.includes('railway.app')) return 'Railway Cloud';
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function isFailoverableError(err: any): boolean {
  const status = err?.response?.status as number | undefined;
  if (!err?.response) return true;
  return status === 502 || status === 503 || status === 504;
}

export async function pickHealthyBackend(timeoutMs = 3500): Promise<string> {
  const candidates = getBackendCandidates();
  if (candidates.length <= 1) {
    activeBackendUrl = candidates[0] ?? '';
    axios.defaults.baseURL = activeBackendUrl || undefined;
    return activeBackendUrl;
  }

  for (const base of candidates) {
    try {
      const res = await fetch(`${base}/health`, {
        method: 'GET',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        activeBackendUrl = base;
        axios.defaults.baseURL = base;
        return base;
      }
    } catch {
      // Try next backend candidate
    }
  }

  // None responded healthy — default to first candidate so error banner surfaces real status
  activeBackendUrl = candidates[0];
  axios.defaults.baseURL = candidates[0];
  return candidates[0];
}

let interceptorInstalled = false;

export function setupBackendFailover(): void {
  const candidates = getBackendCandidates();
  activeBackendUrl = candidates[0] ?? '';
  if (activeBackendUrl) {
    axios.defaults.baseURL = activeBackendUrl;
  }

  if (interceptorInstalled || candidates.length <= 1) return;
  interceptorInstalled = true;

  axios.interceptors.response.use(
    (response) => response,
    async (error: AxiosError) => {
      const config = error.config as (InternalAxiosRequestConfig & { _triedBases?: string[] }) | undefined;
      if (!config || !isFailoverableError(error)) {
        return Promise.reject(error);
      }
      // Never probe/failover health checks recursively
      if (config.url && config.url.includes('/health')) {
        return Promise.reject(error);
      }

      const currentBase = normalizeUrl(config.baseURL || axios.defaults.baseURL);
      const tried = new Set(config._triedBases || []);
      if (currentBase) tried.add(currentBase);

      const nextBase = candidates.find((c) => !tried.has(c));
      if (!nextBase) {
        return Promise.reject(error);
      }

      tried.add(nextBase);
      activeBackendUrl = nextBase;
      axios.defaults.baseURL = nextBase;
      config.baseURL = nextBase;
      config._triedBases = Array.from(tried);
      return axios.request(config);
    }
  );
}
