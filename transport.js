const endpoint = 'https://yhkbbnifhnkxfhuxwgiv.supabase.co/functions/v1/pages-chat-login';
const sessionKey = 'liang-ren-entry:session:v2';
let storedInBrowser = true;
let memory;
let refreshing;

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function decodeSession(value) {
  try {
    const result = JSON.parse(value);
    if (typeof result?.token === 'string' && typeof result.userId === 'string') return result;
  } catch {}
  return null;
}

function currentSession() {
  if (storedInBrowser) {
    try {
      return decodeSession(localStorage.getItem(sessionKey));
    } catch {
      storedInBrowser = false;
    }
  }
  return memory;
}

function saveSession(session) {
  memory = session;
  if (!storedInBrowser) return;
  try {
    if (session) localStorage.setItem(sessionKey, JSON.stringify(session));
    else localStorage.removeItem(sessionKey);
  } catch {
    storedInBrowser = false;
  }
}

export function hasSession() {
  return Boolean(currentSession());
}

async function send(action, { data, params = {}, signal, raw = false }, session) {
  const query = new URLSearchParams({ action, ...params });
  const timeout = AbortSignal.timeout(22000);
  const response = await fetch(endpoint + '?' + query, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      ...(data === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(session ? { 'X-Chat-Access': session.token } : {})
    },
    body: data === undefined ? undefined : JSON.stringify(data),
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer'
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    throw new RequestError(response.status, payload.error || '连接暂时失败，请重试。');
  }
  return raw ? response.arrayBuffer() : response.json();
}

function requireSameAccount(session, original) {
  if (session?.userId !== original.userId) throw new RequestError(401, '请重新登录。');
  return session;
}

function refreshSession(original) {
  if (refreshing) return refreshing;
  const refresh = async () => {
    const previous = requireSameAccount(currentSession(), original);
    if (previous.token !== original.token) return previous;
    try {
      const result = await send('refresh', { data: {} }, previous);
      const current = requireSameAccount(currentSession(), original);
      if (current.token !== previous.token) return current;
      const session = { token: result.token, userId: result.member.user_id };
      saveSession(session);
      return session;
    } catch (error) {
      if ([401, 403].includes(error.status) && currentSession()?.token === previous.token) {
        saveSession(null);
      }
      throw error;
    }
  };
  const operation = navigator.locks ? navigator.locks.request(sessionKey, refresh) : refresh();
  refreshing = operation.finally(() => { refreshing = undefined; });
  return refreshing;
}

export async function request(action, options = {}) {
  const session = currentSession();
  if (action === 'login') {
    const result = await send(action, options);
    saveSession({ token: result.token, userId: result.member.user_id });
    return result.member;
  }
  try {
    return await send(action, options, session);
  } catch (error) {
    if (error.status !== 401 || !session || options.retry === false) throw error;
    const next = requireSameAccount(await refreshSession(session), session);
    return send(action, options, next);
  }
}

export async function signOut() {
  const session = currentSession();
  saveSession(null);
  if (session) await send('logout', { data: {} }, session).catch(() => {});
}

window.addEventListener('storage', event => {
  if (event.key !== sessionKey && event.key !== null) return;
  if (decodeSession(event.oldValue)?.userId !== decodeSession(event.newValue)?.userId || event.key === null) {
    location.reload();
  }
});
