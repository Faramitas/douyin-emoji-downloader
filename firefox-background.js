import { fetchFromPage, saveURL } from './browser-download.js';
import { createDownloadQueue } from './download-queue.js';

const queue = createDownloadQueue({ fetchFromPage, saveURL });

browser.runtime.onMessage.addListener((message, sender) => {
  if (message.target !== 'background' || sender.id !== browser.runtime.id || sender.url !== browser.runtime.getURL('popup.html')) return;
  if (message.action === 'status') return Promise.resolve(queue.status());
  if (message.action !== 'start') return;

  const { response, completion } = queue.start(message);
  if (completion) {
    // Firefox can suspend an idle event page even while it is waiting for image fetches.
    const timer = setInterval(() => { void browser.tabs.get(message.tabId).catch(() => {}); }, 10_000);
    const stopChecking = () => clearInterval(timer);
    void completion.then(stopChecking, stopChecking);
  }
  return Promise.resolve(response);
});
