import { request } from './transport.js?v=3';

const status = document.getElementById('entry-status');
const shell = document.querySelector('main');

async function open() {
  const link = new URLSearchParams(location.hash.slice(1));
  const username = link.get('user');
  const key = link.get('key');
  if (!/^(kiki|lili)$/.test(username || '') || !/^[A-Za-z0-9_-]{43}$/.test(key || '')) {
    status.textContent = '请打开你自己的聊天链接。';
    return;
  }
  try {
    await request('enter', { data: { username, key }, retry: false });
    const page = await request('page', { retry: false });
    const content = new DOMParser().parseFromString(page.html, 'text/html');
    document.body.replaceChildren(...content.body.children);
    await import('./chat.js?v=3');
  } catch (error) {
    if (!status.isConnected) document.body.replaceChildren(shell);
    status.textContent = error.status === 401
      ? '此链接无效，请使用自己的专属链接。'
      : '暂时无法打开聊天室，请刷新页面重试。';
  }
}

window.addEventListener('hashchange', () => location.reload());
open();
