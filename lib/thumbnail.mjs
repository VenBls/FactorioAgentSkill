import { decodeBlueprint, encodeBlueprint } from './blueprint.mjs';

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const maxImageBytes = 8 * 1024 * 1024;
const maxImageDimension = 16_384;
const maxImagePixels = 24 * 1024 * 1024;
const thumbnailDimension = 960;

export class ThumbnailRenderError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ThumbnailRenderError';
    this.code = code;
  }
}

function findPage(document) {
  if (document.blueprint) return { blueprint: document.blueprint };
  const book = document.blueprint_book;
  if (!book || !Array.isArray(book.blueprints)) return null;
  const active = book.blueprints.find(({ index }) => index === book.active_index);
  if (active) {
    const page = findPage(active);
    if (page) return page;
  }
  for (const item of book.blueprints) {
    if (item === active) continue;
    const page = findPage(item);
    if (page) return page;
  }
  return null;
}

function invalidImage() {
  return new ThumbnailRenderError('renderer_response', 'Thumbnail renderer returned an invalid PNG');
}

export function inspectThumbnail(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 45 || bytes.length > maxImageBytes
      || !bytes.subarray(0, signature.length).equals(signature)
      || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw invalidImage();
  }

  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (!width || !height || width > maxImageDimension || height > maxImageDimension
      || width * height > maxImagePixels) throw invalidImage();

  let hasData = false;
  for (let offset = 33; offset + 12 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset);
    const end = offset + size + 12;
    if (end > bytes.length) throw invalidImage();
    const kind = bytes.toString('ascii', offset + 4, offset + 8);
    if (kind === 'IDAT' && size > 0) hasData = true;
    if (kind === 'IEND' && size === 0 && hasData && end === bytes.length) {
      return { width, height, contentType: 'image/png' };
    }
    offset = end;
  }
  throw invalidImage();
}

async function readBoundedImage(response) {
  if (Number(response.headers.get('content-length')) > maxImageBytes || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw invalidImage();
  }
  const chunks = [];
  let size = 0;
  const reader = response.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > maxImageBytes) {
        await reader.cancel().catch(() => {});
        throw invalidImage();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export function createThumbnailRenderer({
  endpoint = process.env.FACTORIO_THUMBNAIL_URL,
  token = process.env.FACTORIO_THUMBNAIL_TOKEN,
  timeoutMs = 30_000,
  fetchImpl = fetch,
} = {}) {
  if (!endpoint) return null;
  const url = new URL(endpoint);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new TypeError('FACTORIO_THUMBNAIL_URL must be an HTTP(S) endpoint without credentials or a fragment');
  }

  return async (value) => {
    let blueprint;
    try {
      const page = findPage(decodeBlueprint(value));
      if (!page) throw new Error('missing page');
      blueprint = encodeBlueprint(page);
    } catch {
      throw new ThumbnailRenderError('renderer_input', 'A thumbnail needs a blueprint or a book containing a blueprint');
    }
    let bytes;
    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'image/png' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          blueprint,
          'return-single-image': true,
          'max-width': thumbnailDimension,
          'max-height': thumbnailDimension,
          'show-info-panels': false,
          max_width: thumbnailDimension,
          max_height: thumbnailDimension,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
      if (!response.ok || contentType !== 'image/png') {
        await response.body?.cancel().catch(() => {});
        throw new ThumbnailRenderError('renderer_response', `Thumbnail renderer did not return a PNG (HTTP ${response.status})`);
      }
      bytes = await readBoundedImage(response);
    } catch (error) {
      if (error instanceof ThumbnailRenderError) throw error;
      throw new ThumbnailRenderError('renderer_unavailable', 'Could not reach the thumbnail renderer or its request timed out');
    }
    const info = inspectThumbnail(bytes);
    if (info.width > thumbnailDimension || info.height > thumbnailDimension) {
      throw new ThumbnailRenderError('renderer_response',
        `Thumbnail renderer returned ${info.width}×${info.height}. Configure it to honor the ${thumbnailDimension} px edge limit`);
    }
    return { bytes, ...info };
  };
}
