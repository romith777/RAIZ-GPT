const CUSTOM_API_STORAGE_KEY = 'raiz_api_url';
const CUSTOM_API_ENV_SNAPSHOT_KEY = 'raiz_api_env_snapshot';

export function normalizeApiUrl(rawUrl) {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : (trimmed.startsWith('localhost') || trimmed.startsWith('127.0.0.1')
      ? `http://${trimmed}`
      : `https://${trimmed}`);
  return withScheme.replace(/\/+$/, '');
}

export function getDefaultApiUrl() {
  return normalizeApiUrl(import.meta.env.VITE_API_URL) || 'http://localhost:7860';
}

export function getApiUrl() {
  const defaultUrl = getDefaultApiUrl();
  if (typeof window === 'undefined') return defaultUrl;

  try {
    const customUrl = normalizeApiUrl(localStorage.getItem(CUSTOM_API_STORAGE_KEY));
    const envSnapshot = localStorage.getItem(CUSTOM_API_ENV_SNAPSHOT_KEY);

    // If the build-time VITE_API_URL changed on redeploy, prefer the new build URL automatically
    if (customUrl && envSnapshot !== null && envSnapshot !== defaultUrl) {
      localStorage.removeItem(CUSTOM_API_STORAGE_KEY);
      localStorage.removeItem(CUSTOM_API_ENV_SNAPSHOT_KEY);
      return defaultUrl;
    }

    return customUrl || defaultUrl;
  } catch {
    return defaultUrl;
  }
}

export function hasCustomApiUrl() {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(normalizeApiUrl(localStorage.getItem(CUSTOM_API_STORAGE_KEY)));
  } catch {
    return false;
  }
}

export function setCustomApiUrl(rawUrl) {
  const normalized = normalizeApiUrl(rawUrl);
  if (!normalized) {
    clearCustomApiUrl();
    return getDefaultApiUrl();
  }
  localStorage.setItem(CUSTOM_API_STORAGE_KEY, normalized);
  localStorage.setItem(CUSTOM_API_ENV_SNAPSHOT_KEY, getDefaultApiUrl());
  return normalized;
}

export function clearCustomApiUrl() {
  localStorage.removeItem(CUSTOM_API_STORAGE_KEY);
  localStorage.removeItem(CUSTOM_API_ENV_SNAPSHOT_KEY);
  return getDefaultApiUrl();
}

export function getApiHeaders(extra = {}) {
  return {
    'ngrok-skip-browser-warning': '69420',
    ...extra
  };
}

export function describeConnectionError(err, apiUrl = getApiUrl()) {
  const serverMsg = err?.response?.data?.error;
  if (serverMsg) return serverMsg;

  const isLocalApi = apiUrl.startsWith('http://localhost') || apiUrl.startsWith('http://127.0.0.1');
  const isRemoteHost = typeof window !== 'undefined' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';

  if (isRemoteHost && isLocalApi) {
    return 'No public backend URL is configured (currently using http://localhost:7860). Set your Colab ngrok URL in Server URL below or in Vercel VITE_API_URL.';
  }

  if (err?.response?.status) {
    return `Server at ${apiUrl} returned HTTP ${err.response.status}. Make sure app.py is running in Colab and the ngrok URL is active.`;
  }

  return `Could not reach ${apiUrl}. Make sure app.py is running (Colab or local port 7860) and the URL is current.`;
}
