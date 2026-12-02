const extension = globalThis.browser ?? globalThis.chrome;
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const fixedHosts = extension.runtime.getManifest().host_permissions.map(pattern => pattern.slice('https://*.'.length, -2));
const sourceNames = { favorites: '爱心收藏', gif: 'GIF 标签页', selection: '框选图片' };
const checked = new Set();
let entries = [];
let source = '';
let tabId;
let reading = false;
let starting = false;
let running = false;
let pollTimer;

function notice(text, error = false) {
  ui.notice.textContent = text;
  ui.notice.hidden = !text;
  ui.notice.classList.toggle('error', error);
}

function refreshButtons() {
  const unavailable = tabId === undefined || reading;
  ui.read.disabled = unavailable || starting || running;
  ui['read-gif'].disabled = ui.read.disabled;
  ui.select.disabled = unavailable || starting || running;
  ui.clear.disabled = unavailable || starting || running;
  ui.download.disabled = unavailable || starting || running || !checked.size;
  ui['download-zip'].disabled = ui.download.disabled;
  ui['selection-count'].textContent = `已选 ${checked.size} / ${entries.length}`;
  ui['toggle-all'].checked = Boolean(entries.length && checked.size === entries.length);
  ui['toggle-all'].indeterminate = Boolean(checked.size && checked.size < entries.length);
}

function render(snapshot) {
  entries = snapshot.entries;
  source = snapshot.source;
  ui['source-name'].textContent = source ? `${sourceNames[source]} ·` : '';
  checked.clear();
  const tiles = document.createDocumentFragment();
  for (const [index, entry] of entries.entries()) {
    const name = entry.label || `表情 ${index + 1}`;
    const tile = document.createElement('label');
    tile.className = 'tile';
    tile.title = name;

    const image = document.createElement('img');
    image.alt = '';
    image.loading = 'lazy';
    image.referrerPolicy = 'no-referrer';
    image.addEventListener('error', () => {
      const placeholder = document.createElement('span');
      placeholder.className = 'preview-placeholder';
      placeholder.textContent = `表情 ${index + 1}`;
      image.replaceWith(placeholder);
    }, { once: true });
    image.src = entry.url;

    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    box.setAttribute('aria-label', name);
    box.addEventListener('change', () => {
      if (box.checked) checked.add(entry.url);
      else checked.delete(entry.url);
      refreshButtons();
    });

    checked.add(entry.url);
    tile.append(image, box);
    tiles.append(tile);
  }
  ui.grid.replaceChildren(tiles);
  ui.preview.hidden = entries.length === 0;
  notice(snapshot.note);
  refreshButtons();
}

async function scanner(action, fields = {}) {
  return await extension.tabs.sendMessage(tabId, { target: 'scanner', action, ...fields });
}

async function background(action, fields = {}) {
  const result = await extension.runtime.sendMessage({ target: 'background', action, ...fields });
  if (result?.error) throw new Error(result.error);
  return result;
}

function renderJob(job) {
  running = Boolean(job?.running);
  ui.job.hidden = !job;
  clearTimeout(pollTimer);
  if (job) {
    let status = `已保存 ${job.saved} / ${job.total} 张${job.failures.length ? ` · ${job.failures.length} 张失败` : ''}`;
    if (job.archiveError) status = `ZIP 保存失败 · ${job.archiveError}`;
    if (running) {
      if (job.savingArchive) status = '已生成 ZIP，等待浏览器保存。';
      else if (job.bundle) status = `正在处理 ${job.processed} / ${job.total} 张，准备打包 ZIP。`;
      else status = `正在处理 ${job.processed} / ${job.total} 张 · 已保存 ${job.saved} 张`;
    }
    ui['job-status'].textContent = status;
    ui.progress.hidden = !running;
    ui.progress.max = job.total;
    ui.progress.value = job.processed;
    ui.failures.hidden = !job.failures.length;
    ui['failure-list'].replaceChildren(...job.failures.map(({ number, reason }) => {
      const item = document.createElement('li');
      item.textContent = `表情 ${number} · ${reason}`;
      return item;
    }));
  }
  if (running) pollTimer = setTimeout(pollJob, 800);
  refreshButtons();
}

async function pollJob() {
  try {
    renderJob((await background('status')).job);
  } catch {
    if (running) pollTimer = setTimeout(pollJob, 1500);
  }
}

async function readSource(requestedSource) {
  reading = true;
  refreshButtons();
  notice(requestedSource === 'gif' ? '正在读取 GIF 标签页。' : '正在读取收藏表情。');
  try {
    render(await scanner('read', { source: requestedSource }));
  } catch {
    notice('读取失败。请保持对应表情标签页打开，再试一次。', true);
  } finally {
    reading = false;
    refreshButtons();
  }
}

ui.read.addEventListener('click', () => readSource('favorites'));
ui['read-gif'].addEventListener('click', () => readSource('gif'));

ui.select.addEventListener('click', async () => {
  try {
    const selection = await scanner('select');
    if (selection.started) window.close();
    else notice(selection.note, true);
  } catch {
    notice('无法开始框选。请刷新抖音页面后重试。', true);
  }
});

ui.clear.addEventListener('click', async () => {
  try {
    render(await scanner('clear'));
  } catch {
    notice('请重新打开扩展后清空。', true);
  }
});

ui['toggle-all'].addEventListener('change', event => {
  const selectAll = event.target.checked;
  checked.clear();
  if (selectAll) entries.forEach(entry => checked.add(entry.url));
  ui.grid.querySelectorAll('input').forEach(input => { input.checked = selectAll; });
  refreshButtons();
});

async function startDownload(bundle) {
  const selected = entries.filter(entry => checked.has(entry.url));
  if (!selected.length || starting || running) return;
  const origins = new Set();
  for (const entry of selected) {
    const url = new URL(entry.url);
    if (url.protocol === 'https:' && !fixedHosts.some(host => url.hostname === host || url.hostname.endsWith(`.${host}`))) {
      origins.add(`${url.protocol}//${url.hostname}/*`);
    }
  }

  starting = true;
  refreshButtons();
  try {
    if (origins.size && !await extension.permissions.request({ origins: [...origins] })) {
      notice('所选表情使用了其他图片站点。请允许浏览器提示的图片站点访问后再下载。', true);
      return;
    }
    notice('');
    renderJob((await background('start', { entries: selected, tabId, bundle, source })).job);
  } catch (error) {
    notice(error.message || '下载启动失败，请重试。', true);
  } finally {
    starting = false;
    refreshButtons();
  }
}

ui['download-zip'].addEventListener('click', () => startDownload(true));
ui.download.addEventListener('click', () => startDownload(false));

async function setup() {
  void pollJob();
  try {
    const [tab] = await extension.tabs.query({ active: true, currentWindow: true });
    const url = new URL(tab?.url || 'about:blank');
    if (url.protocol !== 'https:' || !(url.hostname === 'douyin.com' || url.hostname.endsWith('.douyin.com'))) {
      ui.instructions.textContent = '打开抖音网页版后，再点工具栏里的扩展图标。';
      return;
    }
    await extension.scripting.executeScript({ target: { tabId: tab.id }, files: ['scanner.js'] });
    tabId = tab.id;
    render(await scanner('snapshot'));
  } catch {
    tabId = undefined;
    notice('暂时无法读取当前页面。请刷新抖音网页版后重试。', true);
  } finally {
    refreshButtons();
  }
}

void setup();
