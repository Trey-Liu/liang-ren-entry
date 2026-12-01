import { request } from './transport.js?v=2';

const status = document.getElementById('entry-status');
const shell = document.querySelector('main');
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

async function open() {
  try {
    const page = await request('page', { retry: false });
    const content = new DOMParser().parseFromString(page.html, 'text/html');
    document.body.replaceChildren(...content.body.children);
    await import('./chat.js?v=2');
  } catch {
    if (!status.isConnected) document.body.replaceChildren(shell);
    status.textContent = '暂时无法打开聊天室，请刷新页面重试。';
  }
}

open();
