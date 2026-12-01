import { request } from './transport.js';

const el = id => document.getElementById(id);
const chunkSize = 2 * 1024 * 1024;
const supported = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4',
  mov: 'video/quicktime', webm: 'video/webm',
  m4a: 'audio/mp4', ogg: 'audio/ogg', mp3: 'audio/mpeg'
};
const mediaTypes = new Set([...Object.values(supported), 'audio/webm']);
const clock = new Intl.DateTimeFormat('zh-CN', {
  month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit'
});

const messages = new Map();
let member;
let syncTimer;
let syncInFlight;
let attachment;
let pendingText;
let objectUrl;
let mediaRequest;
let recording;
let recordingUrl;
let roomVersion = 0;

function showLogin(message = '') {
  roomVersion++;
  clearTimeout(syncTimer);
  member = undefined;
  messages.clear();
  el('messages').replaceChildren();
  el('older').hidden = true;
  el('empty').hidden = true;
  el('draft').value = '';
  el('file').value = '';
  pendingText = undefined;
  stopRecording(true);
  setAttachment(undefined);
  el('send-error').textContent = '';
  if (el('media').open) el('media').close();
  el('login-error').textContent = message;
  el('room').hidden = true;
  el('login').hidden = false;
  el('connection').textContent = '正在同步';
}

function showRoom(newMember) {
  member = newMember;
  el('login').hidden = true;
  el('room').hidden = false;
}

function buildMessage(message) {
  const article = document.createElement('article');
  const mine = message.sender === member.user_id;
  article.className = mine ? 'message mine' : 'message';
  const label = document.createElement('p');
  label.className = 'meta';
  label.textContent = (mine ? '我' : '对方') + ' · ' + clock.format(new Date(message.created_at));
  article.append(label);
  if (message.body !== null) {
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    bubble.textContent = message.body;
    article.append(bubble);
  } else {
    const button = document.createElement('button');
    const filename = document.createElement('small');
    button.type = 'button';
    button.className = 'bubble media-button';
    const kind = message.media_type.split('/')[0];
    button.textContent = { image: '查看照片', video: '播放视频', audio: '播放语音' }[kind];
    filename.textContent = message.media_name;
    button.append(filename);
    button.addEventListener('click', () => openMedia(message));
    article.append(button);
  }
  return article;
}

function addMessages(incoming, scrollToEnd = false) {
  const timeline = el('timeline');
  const container = el('messages');
  const atBottom = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 75;
  let changed = false;
  for (const message of incoming) {
    if (messages.has(message.seq)) continue;
    const element = buildMessage(message);
    const next = [...messages.keys()].filter(seq => seq > message.seq).sort((a, b) => a - b)[0];
    container.insertBefore(element, messages.get(next) || null);
    messages.set(message.seq, element);
    changed = true;
  }
  el('empty').hidden = messages.size > 0;
  if (scrollToEnd || (changed && atBottom)) timeline.scrollTop = timeline.scrollHeight;
}

function acceptLatest(data) {
  const firstLoad = messages.size === 0;
  if (!member) showRoom(data.member);
  if (firstLoad) el('older').hidden = !data.more;
  addMessages(data.messages, firstLoad);
  el('connection').textContent = '消息已同步';
}

function scheduleSync() {
  clearTimeout(syncTimer);
  if (member && !document.hidden) syncTimer = setTimeout(sync, 12000);
}

async function sync() {
  if (syncInFlight) return syncInFlight;
  const current = roomVersion;
  syncInFlight = (async () => {
    try {
      const data = await request('list');
      if (current === roomVersion) acceptLatest(data);
    } catch (error) {
      if (current !== roomVersion) return;
      if ([401, 403].includes(error.status)) showLogin(member ? error.message : '');
      else if (error.status === 404) showLogin('私密入口已过期，请重新打开分享链接。');
      else if (member) el('connection').textContent = '连接中断，正在重试';
      else el('login-error').textContent = '暂时无法连接，请重试登录。';
    } finally {
      scheduleSync();
    }
  })().finally(() => { syncInFlight = undefined; });
  return syncInFlight;
}

el('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button');
  const form = event.currentTarget;
  button.disabled = true;
  el('login-error').textContent = '';
  try {
    await syncInFlight;
    const data = Object.fromEntries(new FormData(form));
    const profile = await request('login', { data, retry: false });
    form.elements.password.value = '';
    roomVersion++;
    showRoom(profile);
    await sync();
  } catch (error) {
    el('login-error').textContent = error.message || '无法登录，请重试。';
  } finally {
    button.disabled = false;
  }
});

el('logout').addEventListener('click', async () => {
  const button = el('logout');
  button.disabled = true;
  try {
    clearTimeout(syncTimer);
    stopRecording(true);
    await syncInFlight;
    await request('logout', { data: {}, retry: false });
    showLogin();
  } catch {
    el('send-error').textContent = '退出失败，请重试。';
  } finally {
    button.disabled = false;
    scheduleSync();
  }
});

el('older').addEventListener('click', async () => {
  const button = el('older');
  const timeline = el('timeline');
  const current = roomVersion;
  button.disabled = true;
  try {
    const data = await request('list', { params: { before: Math.min(...messages.keys()) } });
    if (current !== roomVersion) return;
    const height = timeline.scrollHeight;
    const top = timeline.scrollTop;
    button.hidden = !data.more;
    addMessages(data.messages);
    timeline.scrollTop = top + timeline.scrollHeight - height;
  } catch {
    if (current === roomVersion) el('send-error').textContent = '历史消息加载失败，请重试。';
  } finally {
    button.disabled = false;
  }
});

const originalPhoto = document.createElement('button');
originalPhoto.type = 'button';
originalPhoto.className = 'quiet';
originalPhoto.hidden = true;
originalPhoto.textContent = '原图';
originalPhoto.setAttribute('aria-pressed', 'false');
el('remove-file').before(originalPhoto);

const compactPhotoTypes = new Set(['image/jpeg', 'image/png']);
const compactPhotoThreshold = 384 * 1024;
const photoLongEdge = 1920;

function canOptimizePhoto(item) {
  return item && compactPhotoTypes.has(item.type) && item.file.size > compactPhotoThreshold;
}

function updatePhotoMode() {
  originalPhoto.hidden = !canOptimizePhoto(attachment);
  originalPhoto.disabled = Boolean(attachment?.upload);
  const enabled = Boolean(attachment?.original);
  originalPhoto.setAttribute('aria-pressed', String(enabled));
  originalPhoto.textContent = enabled ? '已选原图' : '原图';
}

originalPhoto.addEventListener('click', () => {
  if (!canOptimizePhoto(attachment) || attachment.upload) return;
  attachment.original = !attachment.original;
  updatePhotoMode();
});

function setAttachment(value) {
  attachment = value;
  el('attachment').hidden = !value;
  updatePhotoMode();
  el('filename').textContent = value ? value.file.name + ' · ' + formatSize(value.file.size) : '';
  const preview = el('recording-preview');
  preview.pause();
  preview.removeAttribute('src');
  if (recordingUrl) URL.revokeObjectURL(recordingUrl);
  recordingUrl = value?.recorded ? URL.createObjectURL(value.file) : '';
  if (recordingUrl) preview.src = recordingUrl;
  preview.hidden = !recordingUrl;
}

function formatSize(bytes) {
  return bytes < 1024 * 1024 ? Math.ceil(bytes / 1024) + ' KB' : (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

el('file').addEventListener('change', event => {
  const [file] = event.currentTarget.files;
  event.currentTarget.value = '';
  if (!file) return;
  const type = mediaTypes.has(file.type)
    ? file.type : supported[file.name.split('.').pop().toLowerCase()];
  if (!type || !file.size || file.size > 20 * chunkSize) {
    el('send-error').textContent = '请选择支持的照片、视频或音频格式，单个文件最多 40 MB。';
    return;
  }
  el('send-error').textContent = '';
  setAttachment({ file, type, id: crypto.randomUUID(), uploaded: 0 });
});
el('remove-file').addEventListener('click', () => setAttachment(undefined));

function microphoneState(active) {
  const voice = el('voice');
  voice.textContent = active ? '停止' : '语音';
  voice.setAttribute('aria-label', active ? '停止录音' : '录制语音');
  voice.setAttribute('aria-pressed', String(active));
}

function stopRecording(discard = false) {
  if (!recording) return;
  recording.discard ||= discard;
  if (recording.recorder.state !== 'inactive') recording.recorder.stop();
}

el('voice').addEventListener('click', async () => {
  if (recording) {
    stopRecording();
    return;
  }
  const voice = el('voice');
  const status = el('send-error');
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
    status.textContent = '此浏览器无法录音。可以用「+」发送已有音频。';
    return;
  }
  const version = roomVersion;
  voice.disabled = true;
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (version !== roomVersion || !member) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    const type = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/ogg;codecs=opus']
      .find(candidate => MediaRecorder.isTypeSupported(candidate));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : {});
    const parts = [];
    const current = { recorder, discard: false };
    recorder.addEventListener('dataavailable', event => {
      if (event.data.size) parts.push(event.data);
    });
    recorder.addEventListener('error', () => {
      current.discard = true;
      if (version === roomVersion) status.textContent = '录音中断，请重试。';
      stopRecording(true);
    });
    recorder.addEventListener('stop', () => {
      clearTimeout(current.limit);
      stream.getTracks().forEach(track => track.stop());
      if (recording === current) recording = undefined;
      microphoneState(false);
      el('send').disabled = false;
      el('file').disabled = false;
      if (version !== roomVersion) return;
      if (current.discard) {
        if (status.textContent === '正在录音，最多 2 分钟。') status.textContent = '';
        return;
      }
      const mime = (recorder.mimeType || parts[0]?.type || '').split(';')[0];
      const extension = { 'audio/mp4': 'm4a', 'audio/webm': 'webm', 'audio/ogg': 'ogg' }[mime];
      const file = new File(parts, '语音.' + (extension || 'm4a'), { type: mime });
      if (!extension || !file.size || file.size > 20 * chunkSize) {
        status.textContent = '录音未能保存，请再试一次。';
        return;
      }
      status.textContent = '';
      setAttachment({ file, type: mime, id: crypto.randomUUID(), uploaded: 0, recorded: true });
    }, { once: true });
    recorder.start();
    recording = current;
    current.limit = setTimeout(stopRecording, 120000);
    microphoneState(true);
    el('send').disabled = true;
    el('file').disabled = true;
    status.textContent = '正在录音，最多 2 分钟。';
  } catch {
    stream?.getTracks().forEach(track => track.stop());
    if (version === roomVersion) status.textContent = '无法录音，请检查麦克风权限后重试。';
  } finally {
    voice.disabled = false;
  }
});

function toBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(reader.result.split(',', 2)[1]));
    reader.addEventListener('error', () => reject(new Error('无法读取这个文件。')));
    reader.readAsDataURL(blob);
  });
}

async function isStillPng(file) {
  const header = new DataView(await file.slice(0, 128 * 1024).arrayBuffer());
  if (header.byteLength < 8 || header.getUint32(0) !== 0x89504e47 ||
      header.getUint32(4) !== 0x0d0a1a0a) return false;
  for (let offset = 8; offset + 12 <= header.byteLength;) {
    const type = header.getUint32(offset + 4);
    if (type === 0x6163544c) return false; // acTL marks an animated PNG.
    if (type === 0x49444154) return true;  // acTL must precede the first IDAT chunk.
    offset += 12 + header.getUint32(offset);
  }
  return false;
}

async function optimizePhoto(item) {
  const { file, type } = item;
  if (!canOptimizePhoto(item) || item.original) return { file, type };
  let url;
  let canvas;
  try {
    if (type === 'image/png' && !await isStillPng(file)) return { file, type };
    // Some file pickers supply an empty MIME type even when the extension is known.
    url = URL.createObjectURL(file.type === type ? file : file.slice(0, file.size, type));
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) return { file, type };
    const scale = Math.min(1, photoLongEdge / Math.max(image.naturalWidth, image.naturalHeight));
    canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    if (!context) return { file, type };
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const format = type === 'image/png' ? 'image/webp' : 'image/jpeg';
    const compressed = await new Promise(resolve => canvas.toBlob(resolve, format, 0.82));
    const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
    if (!compressed?.size || compressed.size >= file.size || !extensions[compressed.type]) {
      return { file, type };
    }
    const stem = file.name.replace(/\.[^.]+$/, '');
    const name = compressed.type === type ? file.name : stem + '.' + extensions[compressed.type];
    return { file: new File([compressed], name, { type: compressed.type }), type: compressed.type };
  } catch {
    return { file, type };
  } finally {
    if (url) URL.revokeObjectURL(url);
    if (canvas) canvas.width = canvas.height = 0;
  }
}

async function sendAttachment(item) {
  if (!item.upload) {
    if (canOptimizePhoto(item) && !item.original) el('send').textContent = '压缩中';
    item.upload = await optimizePhoto(item);
  }
  const { file, type } = item.upload;
  if (file !== item.file) {
    el('filename').textContent = file.name + ' · ' + formatSize(file.size);
  }
  const total = Math.ceil(file.size / chunkSize);
  while (item.uploaded < total) {
    const part = item.uploaded;
    el('send').textContent = total === 1 ? '上传中' : Math.floor(100 * part / total) + '%';
    const data = await toBase64(file.slice(part * chunkSize, (part + 1) * chunkSize));
    await request('upload', { data: { id: item.id, part, data } });
    item.uploaded++;
  }
  el('send').textContent = '发送中';
  return request('send', { data: {
    id: item.id, media_type: type, media_size: file.size, media_name: file.name
  } });
}

el('message-form').addEventListener('submit', async event => {
  event.preventDefault();
  const draft = el('draft');
  const body = draft.value.trim();
  const send = el('send');
  if (send.disabled || el('voice').disabled || !member || (!body && !attachment)) return;
  if (!attachment && [...body].length > 2000) {
    el('send-error').textContent = '消息最多 2000 字。';
    return;
  }
  const version = roomVersion;
  const item = attachment;
  for (const id of ['send', 'file', 'remove-file', 'logout', 'voice']) el(id).disabled = true;
  el('send-error').textContent = '';
  originalPhoto.disabled = true;
  try {
    let saved;
    if (item) {
      saved = await sendAttachment(item);
      if (version === roomVersion) setAttachment(undefined);
    } else {
      if (pendingText?.body !== body) pendingText = { id: crypto.randomUUID(), body };
      saved = await request('send', { data: pendingText });
      if (version === roomVersion && draft.value.trim() === body) draft.value = '';
      pendingText = undefined;
    }
    if (version === roomVersion && member) addMessages([saved], true);
  } catch (error) {
    if (version !== roomVersion) return;
    if ([401, 403].includes(error.status)) showLogin(error.message);
    else el('send-error').textContent = error.message || '发送失败。再点一次发送即可重试。';
  } finally {
    for (const id of ['send', 'file', 'remove-file', 'logout', 'voice']) el(id).disabled = false;
    send.textContent = '发送';
    updatePhotoMode();
  }
});

async function openMedia(message) {
  const dialog = el('media');
  const body = el('media-body');
  const link = el('download');
  const controller = new AbortController();
  mediaRequest = controller;
  el('media-title').textContent = message.media_name;
  body.textContent = '正在加载…';
  link.hidden = true;
  dialog.showModal();
  const total = Math.ceil(message.media_size / chunkSize);
  try {
    const parts = [];
    for (let part = 0; part < total; part++) {
      parts.push(await request('part', {
        params: { id: message.id, part }, signal: controller.signal, raw: true
      }));
      if (mediaRequest === controller) body.textContent = '正在加载 ' + Math.round(100 * (part + 1) / total) + '%';
    }
    if (mediaRequest !== controller || !dialog.open) return;
    const kind = message.media_type.split('/')[0];
    const image = kind === 'image';
    objectUrl = URL.createObjectURL(new Blob(parts, { type: message.media_type }));
    const preview = document.createElement({ image: 'img', video: 'video', audio: 'audio' }[kind]);
    if (image) preview.alt = message.media_name;
    else {
      preview.controls = true;
      preview.playsInline = true;
    }
    preview.addEventListener('error', () => {
      if (mediaRequest === controller) body.textContent = '此浏览器无法预览该文件，可保存后查看。';
    });
    preview.src = objectUrl;
    body.replaceChildren(preview);
    link.href = objectUrl;
    link.download = message.media_name;
    link.hidden = false;
  } catch {
    if (mediaRequest === controller && dialog.open) body.textContent = '加载失败，请关闭后重试。';
  }
}

el('close-media').addEventListener('click', () => el('media').close());
el('media').addEventListener('close', () => {
  mediaRequest?.abort();
  mediaRequest = undefined;
  el('media-body').replaceChildren();
  el('download').removeAttribute('href');
  if (objectUrl) URL.revokeObjectURL(objectUrl);
  objectUrl = undefined;
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && member) sync();
  else clearTimeout(syncTimer);
});
window.addEventListener('online', () => { if (member) sync(); });
sync();
