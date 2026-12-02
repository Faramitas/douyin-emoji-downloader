import { convertImage } from './image-conversion.js';
import { zipSync } from './vendor/fflate.js';

const MAX_BYTES = 30 * 1024 * 1024;
const MAX_ARCHIVE_BYTES = 250 * 1024 * 1024;
const downloadNames = { favorites: '抖音收藏表情', gif: '抖音GIF表情', selection: '抖音框选图片' };

async function fetchDirect(url) {
  const response = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`图片请求失败（${response.status}）`);
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('图片超过 30 MB');

  const reader = response.body.getReader();
  const chunks = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > MAX_BYTES) {
        await reader.cancel();
        throw new Error('图片超过 30 MB');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks);
}

async function fetchImage(source, tabId, fetchFromPage) {
  const url = new URL(source);
  if (url.protocol === 'data:') return await fetchDirect(url);
  if (!['https:', 'blob:'].includes(url.protocol)) throw new Error('图片地址不受支持');
  let directError;
  if (url.protocol === 'https:') {
    try {
      return await fetchDirect(url);
    } catch (error) {
      if (error.message === '图片超过 30 MB') throw error;
      directError = error;
    }
  }
  const result = await fetchFromPage(tabId, source);
  if (['Failed to fetch', 'NetworkError when attempting to fetch resource.'].includes(result?.error)) throw new Error(
    directError?.message.startsWith('图片请求失败') ? directError.message : '无法连接图片站点，请重新读取收藏后再试'
  );
  if (!result?.data) throw new Error(result?.error || '图片请求失败，请重新读取收藏后再试');
  return await (await fetch(result.data)).blob();
}

async function save(blob, filename, saveURL) {
  const url = URL.createObjectURL(blob);
  try {
    await saveURL(url, filename);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function download(job, entries, tabId, { fetchFromPage, saveURL }) {
  const files = job.bundle ? {} : null;
  const downloadName = job.downloadName;
  let archiveBytes = 0;
  const digits = Math.max(2, String(entries.length).length);
  for (const [index, entry] of entries.entries()) {
    const number = String(index + 1).padStart(digits, '0');
    try {
      const { blob, extension } = await convertImage(await fetchImage(entry.url, tabId, fetchFromPage));
      const filename = `表情-${number}.${extension}`;
      if (files) {
        if (archiveBytes + blob.size > MAX_ARCHIVE_BYTES) throw new Error('ZIP 已达到 250 MB，可以分批下载');
        files[filename] = new Uint8Array(await blob.arrayBuffer());
        archiveBytes += blob.size;
      } else {
        await save(blob, `${downloadName}/${filename}`, saveURL);
        job.saved += 1;
      }
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? '图片请求超时' : error.message;
      job.failures.push({ number, reason });
    }
    job.processed += 1;
  }

  if (files && job.processed > job.failures.length) {
    try {
      job.savingArchive = true;
      const archive = new Blob([zipSync(files, { level: 0 })], { type: 'application/zip' });
      await save(archive, `${downloadName}.zip`, saveURL);
      job.saved = job.processed - job.failures.length;
    } catch (error) {
      job.archiveError = error.message || '浏览器未能保存 ZIP';
    } finally {
      job.savingArchive = false;
    }
  }
}

export function createDownloadQueue(access) {
  let job = null;
  return {
    status: () => ({ job }),
    start(message) {
      if (job?.running) return { response: { error: '已有一批表情在下载。' } };
      if (!Array.isArray(message.entries) || !message.entries.length) {
        return { response: { error: '请先选中要下载的表情。' } };
      }
      const downloadName = Object.hasOwn(downloadNames, message.source) ? downloadNames[message.source] : downloadNames.favorites;
      const next = { running: true, bundle: message.bundle === true, downloadName, total: message.entries.length, processed: 0, saved: 0, failures: [] };
      job = next;
      const completion = download(next, message.entries, message.tabId, access).finally(() => { next.running = false; });
      return { response: { job }, completion };
    }
  };
}
