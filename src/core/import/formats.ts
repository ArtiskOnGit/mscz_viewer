import { unzipSync } from 'fflate';

export type ImportFormat = 'mscz' | 'mscx' | 'mxl' | 'musicxml';

const BY_EXTENSION: Record<string, ImportFormat> = {
  mscz: 'mscz',
  mscx: 'mscx',
  mxl: 'mxl',
  musicxml: 'musicxml',
  xml: 'musicxml',
};

export const ACCEPTED_EXTENSIONS = Object.keys(BY_EXTENSION).map((e) => `.${e}`);

export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/** MIME types that hint at a format, used only when the content's container (ZIP or XML) agrees. */
const BY_MIME_TYPE: Record<string, ImportFormat> = {
  'application/x-musescore': 'mscz',
  'application/x-musescore+xml': 'mscx',
  'application/vnd.recordare.musicxml': 'mxl',
  'application/vnd.recordare.musicxml+xml': 'musicxml',
};

const isZip = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/** Start of the content as text (UTF-8, or UTF-16 with a byte order mark). */
function textHead(bytes: Uint8Array): string {
  const head = bytes.subarray(0, 4096);
  if (head[0] === 0xff && head[1] === 0xfe) return new TextDecoder('utf-16le').decode(head);
  if (head[0] === 0xfe && head[1] === 0xff) return new TextDecoder('utf-16be').decode(head);
  return new TextDecoder().decode(head);
}

/**
 * Format of a file from its content alone: ZIP with a .mscx → mscz (MuseScore archives may also hold a
 * META-INF/container.xml), ZIP with META-INF/container.xml → mxl, XML with <museScore> → mscx, XML with
 * <score-partwise>/<score-timewise> → musicxml. Only the ZIP directory is read: nothing is decompressed.
 */
export function sniffFormat(bytes: Uint8Array): ImportFormat | undefined {
  if (isZip(bytes)) {
    const names: string[] = [];
    try {
      unzipSync(bytes, { filter: (f) => (names.push(f.name), false) });
    } catch {
      return undefined;
    }
    if (names.some((n) => n.toLowerCase().endsWith('.mscx'))) return 'mscz';
    if (names.includes('META-INF/container.xml')) return 'mxl';
    return undefined;
  }
  const head = textHead(bytes);
  if (head.includes('<museScore')) return 'mscx';
  if (head.includes('<score-partwise') || head.includes('<score-timewise')) return 'musicxml';
  return undefined;
}

/**
 * Detect the format: from the content first (names given by other apps may be opaque ids like "1000009384", or carry
 * a wrong extension), else from the extension, else from the MIME type when the content's container agrees.
 */
export function detectFormat(fileName: string, bytes: Uint8Array, mimeType?: string): ImportFormat | undefined {
  const sniffed = sniffFormat(bytes);
  if (sniffed) return sniffed;
  const byExt = BY_EXTENSION[extensionOf(fileName)];
  if (byExt) return byExt;
  const byMime = mimeType ? BY_MIME_TYPE[mimeType.toLowerCase().split(';')[0]!.trim()] : undefined;
  if (!byMime) return undefined;
  const zipped = byMime === 'mscz' || byMime === 'mxl';
  return zipped === isZip(bytes) && (zipped || textHead(bytes).trimStart().startsWith('<')) ? byMime : undefined;
}

/** "1000009384" → "1000009384.mscz". A name whose extension already gives the format is kept. */
export function withFormatExtension(fileName: string, format: ImportFormat): string {
  return BY_EXTENSION[extensionOf(fileName)] === format ? fileName : `${fileName}.${format}`;
}

/** MuseScore stores a PNG preview of page 1 in the .mscz archive. */
export function extractMsczThumbnail(bytes: Uint8Array): Uint8Array | undefined {
  try {
    return unzipSync(bytes, { filter: (f) => f.name === 'Thumbnails/thumbnail.png' })['Thumbnails/thumbnail.png'];
  } catch {
    return undefined;
  }
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
