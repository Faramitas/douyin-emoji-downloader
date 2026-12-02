(() => {
  if (globalThis.douyinStickerScannerLoaded) return;
  globalThis.douyinStickerScannerLoaded = true;
  const extension = globalThis.browser ?? globalThis.chrome;

  const favoriteLabels = /^(收藏表情|收藏的表情|我的收藏表情|我收藏的表情|表情收藏|已收藏表情|自定义表情)(?:[（(]\d+[)）])?$/;
  const genericLabels = /^(收藏|我的收藏|已收藏)(?:[（(]\d+[)）])?$/;
  const builtInLabels = /^(抖音表情|默认表情|系统表情|普通表情|预设表情|emoji)$/i;
  const panelSelector = '[role="tabpanel"], [role="dialog"], [role="region"]';
  const favoritesMarker = '[data-sticker-panel="favorites"], [data-emoji-panel="favorites"]';
  const controlsSelector = '[role="tab"], [aria-controls], button, [aria-label], [title]';
  const activeSelector = '[aria-selected="true"], [aria-pressed="true"], [data-state="active"], [data-selected="true"]';
  const inactiveSelector = '[aria-selected="false"], [aria-pressed="false"], [data-state="inactive"]';
  const douyinPickerSelector = '.componentsemojiemojiPanel';
  const douyinSelectedTab = '.emojiEmojisModalTabactive, .emojiEmojisModalTabactiveDark, .emojiEmojisModalTabactiveLight';
  const favoriteTabIndex = 2;
  const gifTabIndex = 3;
  const imageSelector = 'img, [style*="background"], [role="img"]';
  const MAX_SCROLL_STEPS = 60;
  const MAX_BYTES = 30 * 1024 * 1024;
  let entries = new Map();
  let source = '';
  let scanNote = '';
  let scanPromise;
  let closeSelection;

  function labels(element) {
    return ['aria-label', 'title'].map(name => element.getAttribute(name)?.trim() || '');
  }

  function visible(element) {
    return Boolean(element?.getBoundingClientRect().width && element.getBoundingClientRect().height &&
      element.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true }) &&
      !element.closest('[aria-hidden="true"]'));
  }

  function isStickerTabGroup(group) {
    if (!group) return false;
    const container = group.closest('[aria-label], [title], [data-sticker-picker], [data-emoji-picker]');
    if (container?.matches('[data-sticker-picker], [data-emoji-picker]') ||
        (container && labels(container).some(label => /表情|emoji|sticker/i.test(label)))) return true;
    return [...group.querySelectorAll(controlsSelector)].some(control =>
      [...labels(control), control.textContent.trim()].some(label => builtInLabels.test(label)));
  }

  function findFavoritesPanel() {
    const panels = new Set([...document.querySelectorAll(`${favoritesMarker}, ${panelSelector}`)]
      .filter(panel => visible(panel) && (panel.matches(favoritesMarker) || labels(panel).some(label => favoriteLabels.test(label)))));

    for (const control of document.querySelectorAll(controlsSelector)) {
      const group = control.closest('[role="tablist"]');
      const names = [...labels(control), control.textContent.trim()];
      const hasFavoriteLabel = names.some(label => favoriteLabels.test(label));
      const hasGenericLabel = names.some(label => genericLabels.test(label));
      if ((!hasFavoriteLabel && !(hasGenericLabel && isStickerTabGroup(group))) || !visible(control)) continue;

      const selected = control.matches(activeSelector);
      if (control.matches(inactiveSelector)) continue;

      const linked = document.getElementById(control.getAttribute('aria-controls') || '');
      if (linked && !linked.contains(control) && visible(linked) &&
          (selected || (linked.matches('[role="tabpanel"]') && linked.getAttribute('aria-labelledby') === control.id && control.id))) {
        panels.add(linked);
        continue;
      }
      if (!selected || !control.id || !group?.parentElement) continue;
      for (const panel of group.parentElement.querySelectorAll('[role="tabpanel"][aria-labelledby]')) {
        if (panel.getAttribute('aria-labelledby').split(/\s+/).includes(control.id) && visible(panel)) panels.add(panel);
      }
    }

    return [...panels].find(panel => [...panels].every(other => other.contains(panel))) || null;
  }

  function imageURL(element, manual = false) {
    const background = element instanceof HTMLImageElement ? '' : getComputedStyle(element).backgroundImage;
    const imageLayer = manual ? /url\(\s*(?:"([^"]+)"|'([^']+)'|([^\s)]+))\s*\)/i.exec(background) : null;
    const cssURL = manual ? imageLayer?.slice(1).find(Boolean) : /^url\(["']?(.*?)["']?\)$/.exec(background)?.[1];
    const source = element instanceof HTMLImageElement
      ? (element.naturalWidth <= 1 && (element.dataset.src || element.dataset.original)) || element.currentSrc || element.getAttribute('src')
      : (manual && element instanceof HTMLVideoElement && element.getAttribute('poster')) || cssURL;
    if (!source) return '';
    if (/^data:image\/(?:gif|png|webp|jpeg|avif|bmp)[;,]/i.test(source)) {
      if ((element instanceof HTMLImageElement && element.complete && element.naturalWidth <= 1) || source.length > 512_000) return '';
      return source;
    }
    try {
      const url = new URL(source, location.href);
      if (url.protocol === 'blob:' && url.origin === location.origin) return url.href;
      if (url.protocol !== 'https:' || url.username || url.password) return '';
      if (!manual && /(?:^|[./_-])(?:twemoji|emoji-sprite|unicode-emoji|avatar)(?:[./_-]|$)|\/emoji\//i.test(url.hostname + url.pathname)) return '';
      url.hash = '';
      return url.href;
    } catch {
      return '';
    }
  }

  function isDouyinStickerURL(source) {
    if (!source.startsWith('https://')) return false;
    const { hostname } = new URL(source);
    return hostname.endsWith('.byteimg.com') && /(?:^|[.-])im[-_]emoticon(?:[.-]|$)/i.test(hostname);
  }

  function activeIconIndex(tabs) {
    const marked = tabs.filter(tab => tab.matches(activeSelector) ||
      [...tab.classList].some(name => /(?:^|[-_])(?:selected|active|current)(?:$|[-_])/i.test(name)));
    if (marked.length) return marked.length === 1 ? tabs.indexOf(marked[0]) : -1;

    const backgrounds = tabs.map(tab => getComputedStyle(tab).backgroundColor);
    return backgrounds.findIndex((color, index) => color !== 'rgba(0, 0, 0, 0)' &&
      backgrounds.filter((_, other) => other !== index).every(other => other !== color) &&
      new Set(backgrounds.filter((_, other) => other !== index)).size === 1);
  }

  function findPickerTabs(toolbar, grid) {
    const bounds = grid.getBoundingClientRect();
    const containers = [toolbar, ...toolbar.children, ...[...toolbar.children].flatMap(child => [...child.children])];
    for (const container of containers) {
      const tabs = [...container.children].filter(visible);
      if (tabs.length !== 4 || !tabs.every(tab => tab.matches('svg') || tab.querySelector('svg, img, [data-icon]'))) continue;

      const boxes = tabs.map(tab => tab.getBoundingClientRect());
      const first = boxes[0];
      if (Math.abs(first.top - bounds.bottom) > 16 ||
          first.left < bounds.left - 18 || first.left > bounds.left + 40 || boxes.at(-1).right > bounds.right + 18) continue;
      if (boxes.every((box, index) => box.width >= 22 && box.width <= 72 && box.height >= 22 && box.height <= 72 &&
          Math.abs(box.top - first.top) <= 5 && (index === 0 ||
            (box.left >= boxes[index - 1].right - 2 && box.left - boxes[index - 1].right <= 18)))) return tabs;
    }
    return null;
  }

  function findDouyinPanel(tabIndex) {
    const pickers = [...document.querySelectorAll(douyinPickerSelector)].filter(visible);
    if (!pickers.length) return undefined;
    if (pickers.length !== 1) return null;
    const [picker] = pickers;
    const grid = picker.querySelector(':scope > .componentsemojitabPanel');
    const isSelected = () => {
      const tabs = [...picker.querySelectorAll('.emojiEmojisModalTabtabList > .emojiEmojisModalTabsubTab:not(.emojiEmojisModalTabdisabled)')];
      const selected = tabs.filter(tab => tab.matches(douyinSelectedTab));
      return selected.length === 1 && selected[0] === tabs[tabIndex] && visible(selected[0]);
    };
    return visible(grid) && isSelected() ? { grid, isSelected } : null;
  }

  function findIconFavoritesPanel() {
    const douyinPanel = findDouyinPanel(favoriteTabIndex);
    if (douyinPanel !== undefined) return douyinPanel;

    const inspected = new Set();
    const panels = new Map();
    for (const image of document.querySelectorAll(imageSelector)) {
      if (!isDouyinStickerURL(imageURL(image)) || !visible(image)) continue;
      for (let grid = image.parentElement; grid && grid !== document.body; grid = grid.parentElement) {
        if (inspected.has(grid)) break;
        inspected.add(grid);
        const { width, height } = grid.getBoundingClientRect();
        if (width > 640) break;
        if (width < 155 || height < 40 || height > 580 || !grid.nextElementSibling) continue;
        const tabs = findPickerTabs(grid.nextElementSibling, grid);
        // Douyin's compact DM picker orders its tabs as emoji, emoji, favorites, then GIF.
        if (tabs && activeIconIndex(tabs) === favoriteTabIndex && !tabs[favoriteTabIndex].matches(inactiveSelector)) {
          panels.set(grid, tabs);
          break;
        }
      }
    }
    if (panels.size !== 1) return null;
    const [[grid, tabs]] = panels;
    const isSelected = () => tabs.every(tab => tab.isConnected && visible(tab)) &&
      activeIconIndex(tabs) === favoriteTabIndex && !tabs[favoriteTabIndex].matches(inactiveSelector);
    return { grid, isSelected };
  }

  function imageCenter(element, area, panel, minimumSize) {
    const rect = element.getBoundingClientRect();
    if (rect.width < minimumSize || rect.height < minimumSize) return null;
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (x < 0 || x >= innerWidth || y < 0 || y >= innerHeight ||
        x < area.left || x > area.right || y < area.top || y > area.bottom) return null;
    if (!visible(element)) return null;

    for (let parent = element.parentElement; parent && parent !== panel; parent = parent.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(parent);
      const bounds = parent.getBoundingClientRect();
      if ((overflowX !== 'visible' && (x < bounds.left || x >= bounds.right)) ||
          (overflowY !== 'visible' && (y < bounds.top || y >= bounds.bottom))) return null;
    }
    return { x, y };
  }

  function addEntry(element, url) {
    const label = element.getAttribute('alt') || element.getAttribute('aria-label') || '';
    entries.set(url, { url, label: label.trim().slice(0, 60) });
  }

  function collect(root, area, onlyDouyinStickers) {
    const builtInPanels = [...document.querySelectorAll('[role="tab"], [aria-controls]')]
      .filter(control => !control.matches(inactiveSelector) &&
        [...labels(control), control.textContent.trim()].some(label => builtInLabels.test(label)))
      .map(control => document.getElementById(control.getAttribute('aria-controls') || ''))
      .filter(Boolean);
    for (const element of root.querySelectorAll(imageSelector)) {
      const center = imageCenter(element, area, root, onlyDouyinStickers ? 6 : 20);
      if (!center || builtInPanels.some(panel => panel.contains(element))) continue;
      const url = imageURL(element);
      if (!url || entries.has(url) || (onlyDouyinStickers && !isDouyinStickerURL(url))) continue;
      addEntry(element, url);
    }
  }

  function clipToSelection(element, area) {
    const bounds = element.getBoundingClientRect();
    let left = Math.max(0, area.left, bounds.left);
    let top = Math.max(0, area.top, bounds.top);
    let right = Math.min(innerWidth, area.right, bounds.right);
    let bottom = Math.min(innerHeight, area.bottom, bounds.bottom);
    if (right - left < 6 || bottom - top < 6 || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;

    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const { overflowX, overflowY } = getComputedStyle(parent);
      if (overflowX === 'visible' && overflowY === 'visible') continue;
      const clip = parent.getBoundingClientRect();
      if (overflowX !== 'visible') {
        left = Math.max(left, clip.left);
        right = Math.min(right, clip.right);
      }
      if (overflowY !== 'visible') {
        top = Math.max(top, clip.top);
        bottom = Math.min(bottom, clip.bottom);
      }
      if (right - left < 6 || bottom - top < 6) return null;
    }
    return { left, top, width: right - left, height: bottom - top };
  }

  function exposedInSelection(element, overlap) {
    const samplePoints = [[.5, .5], [.2, .2], [.8, .2], [.2, .8], [.8, .8]];
    return samplePoints.some(([x, y]) => {
      for (const layer of document.elementsFromPoint(overlap.left + x * overlap.width, overlap.top + y * overlap.height)) {
        if (layer.contains(element)) return true;
        const { opacity, backgroundColor } = getComputedStyle(layer);
        if (opacity === '1' && (layer.matches('img, video, canvas, iframe') ||
            /^rgb\(/.test(backgroundColor) || /,\s*1\)$/.test(backgroundColor))) return false;
      }
      return false;
    });
  }

  function collectSelection(area) {
    for (const element of document.body.querySelectorAll('*')) {
      const overlap = clipToSelection(element, area);
      if (!overlap) continue;
      const url = imageURL(element, true);
      if (url && !entries.has(url) && exposedInSelection(element, overlap)) addEntry(element, url);
    }
  }

  function snapshot(note = scanNote) {
    return { entries: [...entries.values()], source, note };
  }

  async function readStickers(requestedSource) {
    closeSelection?.();
    const readGif = requestedSource === 'gif';
    source = readGif ? 'gif' : 'favorites';
    entries = new Map();
    const labeledPanel = readGif ? null : findFavoritesPanel();
    const picker = readGif ? findDouyinPanel(gifTabIndex) : labeledPanel ? null : findIconFavoritesPanel();
    const panel = labeledPanel || picker?.grid;
    if (!panel) {
      scanNote = readGif
        ? '没有识别到 GIF 标签页。请点爱心右边的 GIF 图标后重试。'
        : '没有识别到已打开的收藏表情区。请切到收藏表情后重试，或使用框选。';
      return snapshot();
    }

    const stillOpen = () => picker
      ? panel.isConnected && visible(panel) && picker.isSelected()
      : findFavoritesPanel() === panel;
    const collectPanel = () => collect(panel, panel.getBoundingClientRect(), Boolean(picker));
    const scrollables = [panel, ...panel.querySelectorAll('*')].filter(element =>
      element.clientHeight > 40 && element.scrollHeight > element.clientHeight + 2 &&
      /^(auto|scroll|overlay)$/.test(getComputedStyle(element).overflowY) && visible(element));
    const scroller = scrollables.sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)[0];
    const originalScroll = scroller?.scrollTop;
    scanNote = '';
    try {
      scroller?.scrollTo({ top: 0, behavior: 'instant' });
      for (let step = 0; step < MAX_SCROLL_STEPS; step += 1) {
        await new Promise(resolve => setTimeout(resolve, step === 0 ? 150 : 180));
        if (!stillOpen()) {
          scanNote = '表情面板已关闭或切换。请重新打开对应标签页后读取。';
          break;
        }
        collectPanel();
        if (!scroller) break;
        const bottom = scroller.scrollHeight - scroller.clientHeight;
        if (scroller.scrollTop >= bottom - 2) {
          await new Promise(resolve => setTimeout(resolve, 350));
          if (!stillOpen()) break;
          collectPanel();
          if (scroller.scrollTop >= scroller.scrollHeight - scroller.clientHeight - 2) break;
        }
        if (step === MAX_SCROLL_STEPS - 1) {
          scanNote = readGif ? '已读取当前批次的 GIF 标签页内容。' : '收藏区内容较多。需要补充时，可以滚动页面后框选。';
          break;
        }
        scroller.scrollTo({ top: scroller.scrollTop + Math.max(30, scroller.clientHeight * 0.7), behavior: 'instant' });
      }
    } finally {
      scroller?.scrollTo({ top: originalScroll, behavior: 'instant' });
    }
    if (!entries.size && !scanNote) scanNote = readGif ? 'GIF 标签页里没有读到图片。' : '收藏区里没有读到图片。可以试试框选。';
    return snapshot();
  }

  function overlayLabel(text) {
    const label = document.createElement('div');
    label.textContent = text;
    label.style.cssText = 'all: initial; position: fixed; top: 16px; left: 50%; transform: translateX(-50%); display: block; background: #17243a; color: #fff; padding: 10px 15px; border-radius: 8px; box-shadow: 0 3px 12px #0004; font: 14px/1.5 system-ui, sans-serif; white-space: nowrap; pointer-events: none;';
    return label;
  }

  function startSelection() {
    if (scanPromise) return { started: false, note: '正在读取表情，请稍后再框选。' };
    closeSelection?.();
    const host = document.createElement('div');
    host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; cursor: crosshair; touch-action: none;';
    const layer = host.attachShadow({ mode: 'closed' });
    const box = document.createElement('div');
    box.style.cssText = 'display: none; position: fixed; box-sizing: border-box; background: #3575ef22; border: 2px solid #3575ef; border-radius: 4px; pointer-events: none;';
    layer.append(overlayLabel('拖动鼠标框住要获取的图片，按 Esc 退出'), box);
    document.documentElement.append(host);
    let start;
    const escape = event => {
      if (event.key !== 'Escape') return;
      event.stopImmediatePropagation();
      closeSelection();
    };
    const cleanup = () => {
      host.remove();
      window.removeEventListener('keydown', escape, true);
      closeSelection = null;
    };
    closeSelection = cleanup;
    window.addEventListener('keydown', escape, true);

    function rectangle(event) {
      return {
        left: Math.min(start.x, event.clientX), top: Math.min(start.y, event.clientY),
        right: Math.max(start.x, event.clientX), bottom: Math.max(start.y, event.clientY)
      };
    }
    host.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      start = { x: event.clientX, y: event.clientY };
      host.setPointerCapture(event.pointerId);
    });
    host.addEventListener('pointermove', event => {
      if (!start) return;
      const { left, top, right, bottom } = rectangle(event);
      Object.assign(box.style, { display: 'block', left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    });
    host.addEventListener('pointercancel', cleanup);
    host.addEventListener('pointerup', event => {
      if (!start) return;
      event.stopPropagation();
      const area = rectangle(event);
      cleanup();
      const blockClick = click => {
        click.preventDefault();
        click.stopImmediatePropagation();
      };
      window.addEventListener('click', blockClick, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', blockClick, true), 150);
      if (area.right - area.left < 12 || area.bottom - area.top < 12) return;
      if (source !== 'selection') entries.clear();
      source = 'selection';
      const before = entries.size;
      collectSelection(area);
      const added = entries.size - before;
      scanNote = added ? `本次框选新增 ${added} 张。` : entries.size ? '框内没有新增图片。' : '框内没有找到可下载的图片。';

      const confirmation = overlayLabel(`${scanNote} 点击右上角扩展查看。`);
      confirmation.style.zIndex = '2147483647';
      document.documentElement.append(confirmation);
      setTimeout(() => confirmation.remove(), 2800);
    });
    return { started: true };
  }

  async function readPageImage(url) {
    if (!entries.has(url)) throw new Error('图片已从预览清除');
    const response = await fetch(url, { credentials: 'include', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`图片请求失败（${response.status}）`);
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('图片超过 30 MB');
    const chunks = [];
    let size = 0;
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > MAX_BYTES) {
          await reader.cancel();
          throw new Error('图片超过 30 MB');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return await new Promise((resolve, reject) => {
      const file = new FileReader();
      file.onload = () => resolve(file.result);
      file.onerror = () => reject(new Error('无法读取图片内容'));
      file.readAsDataURL(new Blob(chunks));
    });
  }

  extension.runtime.onMessage.addListener((message, sender, respond) => {
    if (sender.id !== extension.runtime.id || message.target !== 'scanner') return;
    if (message.action === 'snapshot') respond(snapshot());
    if (message.action === 'select') respond(startSelection());
    if (message.action === 'clear' && !scanPromise) {
      entries.clear();
      source = '';
      scanNote = '';
      respond(snapshot());
    }
    if (message.action === 'fetch') {
      readPageImage(message.url).then(data => respond({ data }), error => respond({ error: error.message }));
      return true;
    }
    if (message.action !== 'read') return;
    if (!scanPromise) scanPromise = readStickers(message.source).finally(() => { scanPromise = null; });
    scanPromise.then(respond, () => respond(snapshot('读取失败。请重新打开对应表情标签页后重试。')));
    return true;
  });
})();
