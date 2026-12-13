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

export function getApiUrl() {
  return normalizeApiUrl(import.meta.env.VITE_API_URL) || 'http://localhost:7860';
}

export function getApiHeaders(extra = {}) {
  return {
    'ngrok-skip-browser-warning': '69420',
    ...extra
  };
}

export function describeConnectionError(err) {
  const status = err?.response?.status;
  const serverMsg = err?.response?.data?.error;
  if (serverMsg && (!status || status < 500)) {
    return serverMsg;
  }
  return 'Server error. Unable to process your request right now. Please try again later.';
}
