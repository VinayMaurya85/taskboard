const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export function getStoredToken() {
  return localStorage.getItem('syncboard_token');
}

export function setStoredToken(token) {
  if (token) {
    localStorage.setItem('syncboard_token', token);
  } else {
    localStorage.removeItem('syncboard_token');
  }
}

export function getWsUrl(token) {
  if (import.meta.env.VITE_WS_URL) {
    const base = import.meta.env.VITE_WS_URL.replace(/\/$/, '');
    return `${base}/ws?token=${encodeURIComponent(token)}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws?token=${encodeURIComponent(token)}`;
}

export class ApiError extends Error {
  constructor(status, message, code = 'API_ERROR', data = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function apiFetch(path, options = {}) {
  const token = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch (err) {
    throw new ApiError(0, 'Network connection failed. Please check your internet.', 'NETWORK_ERROR');
  }

  let data = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { error: text };
    }
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error || `Request failed (${response.status})`,
      data?.code || 'API_ERROR',
      data
    );
  }

  return data;
}
