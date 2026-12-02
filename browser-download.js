const extension = globalThis.browser ?? globalThis.chrome;

export async function fetchFromPage(tabId, url) {
  return await extension.tabs.sendMessage(tabId, { target: 'scanner', action: 'fetch', url }).catch(() => (
    { error: '请保持抖音页面打开，重新读取后再试' }
  ));
}

export async function saveURL(url, filename) {
  const id = await extension.downloads.download({ url, filename, conflictAction: 'uniquify', saveAs: false });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const [download] = await extension.downloads.search({ id });
    if (!download || download.state === 'interrupted') throw new Error('浏览器中断了下载');
    if (download.state === 'complete') return;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  await extension.downloads.cancel(id).catch(() => {});
  throw new Error('浏览器保存超时');
}
