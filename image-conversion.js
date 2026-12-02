import { GIFEncoder, quantize, applyPalette } from './vendor/gifenc.js';

const MAX_IMAGE_PIXELS = 16_000_000;
const MAX_ANIMATION_PIXELS = 180_000_000;
const MAX_ANIMATION_FRAMES = 1500;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function ascii(bytes, offset, length) {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function identify(bytes) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (/^GIF8[79]a$/.test(ascii(bytes, 0, 6))) return { type: 'image/gif' };
  if (PNG_SIGNATURE.every((value, index) => bytes[index] === value)) {
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const chunk = ascii(bytes, offset + 4, 4);
      if (chunk === 'acTL') return { type: 'image/png', animated: true };
      if (chunk === 'IDAT' || chunk === 'IEND') break;
      offset += 12 + data.getUint32(offset);
    }
    return { type: 'image/png' };
  }
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') {
    const animated = ascii(bytes, 12, 4) === 'VP8X' && Boolean(bytes[20] & 0x02);
    return { type: 'image/webp', animated };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return { type: 'image/jpeg' };
  if (ascii(bytes, 0, 2) === 'BM') return { type: 'image/bmp' };
  if (bytes.length >= 16 && ascii(bytes, 4, 4) === 'ftyp') {
    const brands = [ascii(bytes, 8, 4)];
    const end = Math.min(data.getUint32(0), bytes.length);
    for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(bytes, offset, 4));
    if (brands.includes('avif') || brands.includes('avis')) return { type: 'image/avif', animated: brands.includes('avis') };
  }
  throw new Error('图片格式暂不支持');
}

function checkedCanvas(width, height, frameCount = 1) {
  if (!width || !height || width * height > MAX_IMAGE_PIXELS ||
      frameCount > MAX_ANIMATION_FRAMES || width * height * frameCount > MAX_ANIMATION_PIXELS) {
    throw new Error('图片尺寸或动图帧数超出转换上限');
  }
  return new OffscreenCanvas(width, height);
}

async function pngFromBitmap(source) {
  const image = await createImageBitmap(source);
  try {
    const canvas = checkedCanvas(image.width, image.height);
    canvas.getContext('2d').drawImage(image, 0, 0);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally {
    image.close();
  }
}

async function gifFromAnimation(bytes, type) {
  if (typeof ImageDecoder === 'undefined' || !await ImageDecoder.isTypeSupported(type)) {
    throw new Error('此浏览器无法解码这种动图');
  }
  const decoder = new ImageDecoder({ type, data: bytes, preferAnimation: true });
  try {
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track?.frameCount) throw new Error('没有读到动图帧');

    const gif = GIFEncoder();
    const repeat = track.repetitionCount === Infinity ? 0 : Math.max(-1, Math.min(65535, track.repetitionCount || -1));
    let canvas;
    let context;
    for (let frameIndex = 0; frameIndex < track.frameCount; frameIndex += 1) {
      const { image } = await decoder.decode({ frameIndex });
      try {
        if (!canvas) {
          canvas = checkedCanvas(image.displayWidth, image.displayHeight, track.frameCount);
          context = canvas.getContext('2d', { willReadFrequently: true });
        }
        const { width, height } = canvas;
        context.clearRect(0, 0, width, height);
        context.drawImage(image, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);
        const palette = quantize(data, 255);
        const indexed = applyPalette(data, palette);
        for (let pixel = 0; pixel < indexed.length; pixel += 1) {
          indexed[pixel] = data[pixel * 4 + 3] < 128 ? 0 : indexed[pixel] + 1;
        }

        // GIF stores delays in 10 ms units and exposes a single transparent palette index per frame.
        const delay = Math.max(20, Math.min(655_350, Math.round((image.duration ?? 100_000) / 10_000) * 10));
        gif.writeFrame(indexed, width, height, {
          palette: [[0, 0, 0], ...palette], delay, repeat, transparent: true, transparentIndex: 0, dispose: 2
        });
      } finally {
        image.close();
      }
    }
    gif.finish();
    return new Blob([gif.bytesView()], { type: 'image/gif' });
  } finally {
    decoder.close();
  }
}

export async function convertImage(original) {
  const bytes = new Uint8Array(await original.arrayBuffer());
  const { type, animated } = identify(bytes);
  const typed = original.slice(0, original.size, type);
  if (type === 'image/gif') {
    const decoder = new ImageDecoder({ type, data: bytes });
    try {
      await decoder.tracks.ready;
      if (decoder.tracks.selectedTrack?.frameCount > 1) return { blob: typed, extension: 'gif' };
    } finally {
      decoder.close();
    }
  }
  if (animated) return { blob: await gifFromAnimation(bytes, type), extension: 'gif' };
  if (type === 'image/png') return { blob: typed, extension: 'png' };
  return { blob: await pngFromBitmap(typed), extension: 'png' };
}
