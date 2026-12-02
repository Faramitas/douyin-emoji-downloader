import { createDownloadQueue } from './download-queue.js';

const queue = createDownloadQueue({
  fetchFromPage: (tabId, url) => chrome.runtime.sendMessage({ target: 'background', action: 'fetch', tabId, url }),
  async saveURL(url, filename) {
    const result = await chrome.runtime.sendMessage({ target: 'background', action: 'save', url, filename });
    if (!result?.ok) throw new Error(result?.error || '浏览器未能保存文件');
  }
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message.target !== 'offscreen' || sender.id !== chrome.runtime.id) return;
  if (message.action === 'status') respond(queue.status());
  if (message.action === 'start') respond(queue.start(message).response);
});
