import { fetchFromPage, saveURL } from './browser-download.js';

let creatingOffscreen;

async function hasOffscreen() {
  const documentUrl = chrome.runtime.getURL('offscreen.html');
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [documentUrl] });
  return Boolean(contexts.length);
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  creatingOffscreen ??= chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: ['BLOBS'],
    justification: '在关闭弹窗后继续转换表情，并为图片下载提供 Blob URL。'
  }).finally(() => { creatingOffscreen = null; });
  await creatingOffscreen;
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target !== 'background' || sender.id !== chrome.runtime.id) return;
  const fromPopup = sender.url === chrome.runtime.getURL('popup.html');
  const fromOffscreen = sender.url === chrome.runtime.getURL('offscreen.html');

  if (fromPopup && ['start', 'status'].includes(message.action)) {
    const ready = message.action === 'start' ? ensureOffscreen().then(() => true) : hasOffscreen();
    ready.then(exists => exists ? chrome.runtime.sendMessage({ ...message, target: 'offscreen' }) : { job: null })
      .then(respond, error => respond({ error: error.message }));
    return true;
  }

  if (fromOffscreen && message.action === 'fetch') {
    fetchFromPage(message.tabId, message.url).then(respond);
    return true;
  }

  if (fromOffscreen && message.action === 'save' &&
      message.url?.startsWith(`blob:${chrome.runtime.getURL('')}`) &&
      /^(抖音收藏表情|抖音GIF表情|抖音框选图片)(\.zip|\/表情-\d+\.(gif|png))$/.test(message.filename)) {
    saveURL(message.url, message.filename).then(() => respond({ ok: true }), error => respond({ error: error.message }));
    return true;
  }
});
