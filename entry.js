import { request } from './transport.js';

const status = document.getElementById('entry-status');
const shell = document.querySelector('main');
const link = new URLSearchParams(location.hash.slice(1));

async function open() {
  const username = link.get('user');
  const invite = link.get('key');
  if (!username || !invite) return;
  status.textContent = '正在验证私密链接…';
  try {
    await request('entry', { data: { username, invite }, retry: false });
    const page = await request('page', { retry: false });
    const content = new DOMParser().parseFromString(page.html, 'text/html');
    content.querySelector('[name="username"]').value = page.username;
    document.body.replaceChildren(...content.body.children);
    document.title = '两人之间';
    await import('./chat.js');
    history.replaceState(null, '', location.pathname + location.search);
  } catch (error) {
    if (!status.isConnected) {
      document.body.replaceChildren(shell);
      document.title = '私密入口';
    }
    status.textContent = error.status === 404
      ? '私密链接无效，请确认打开了完整链接。'
      : '暂时无法打开聊天室，请重新打开私密链接。';
  }
}

open();

window.addEventListener('hashchange', () => {
  const next = new URLSearchParams(location.hash.slice(1));
  if (next.has('user') && next.has('key')) location.reload();
});
