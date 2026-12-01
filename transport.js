const endpoint = 'https://yhkbbnifhnkxfhuxwgiv.supabase.co/functions/v1/pages-chat';
let access;
let refreshing;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function request(action, { data, params = {}, signal, raw = false, retry = true } = {}) {
  const query = new URLSearchParams({ action, ...params });
  const timeout = AbortSignal.timeout(22000);
  const response = await fetch(endpoint + '?' + query, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(access ? { 'X-Chat-Access': access } : {})
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer'
  });
  if (response.status === 401 && retry) {
    refreshing ||= request('refresh', { data: {}, retry: false })
      .finally(() => { refreshing = undefined; });
    await refreshing;
    return request(action, { data, params, signal, raw, retry: false });
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new RequestError(response.status, payload.error || '连接暂时失败，请重试。');
  }
  if (raw) return response.arrayBuffer();
  const result = await response.json();
  if (result.token) access = result.token;
  return result;
}
