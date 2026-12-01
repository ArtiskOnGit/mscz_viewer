// Files opened with the app from another app: "Open with…" (Android VIEW intents, content:// or file:// URLs) and
// "Share to" (SEND / SEND_MULTIPLE intents, files copied to the app cache by @capgo/capacitor-share-target, ADR-024).
//
// "Open with" reads the file with the local native plugin OpenedFile first (ContentResolver: real display name, MIME
// type, bytes), then with @capacitor/filesystem, then through the WebView's local server (fetch). The read permission
// granted with the VIEW intent (FLAG_GRANT_READ_URI_PERMISSION) lasts as long as the activity: the URL may be read
// when the web app asks for it (App.getLaunchUrl at cold start, appUrlOpen at warm start).
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Filesystem } from '@capacitor/filesystem';
import { CapacitorShareTarget, type SharedFile } from '@capgo/capacitor-share-target';
import { base64ToBytes } from '../util/base64';
import { receivedDetails, type ImportInput, type ReceivedFile } from './importScore';
import { OpenedFile, openedFileAvailable } from './openedFile';

export type ReadFailureCode = 'readFailed' | 'fileTooLarge';

/** No reader could get the bytes of a received file. */
export class ReadFailure extends Error {
  constructor(
    readonly code: ReadFailureCode,
    readonly received: ReceivedFile,
  ) {
    super(`${received.name}: could not read the file (${received.reader ?? 'no reader'})`);
    this.name = 'ReadFailure';
  }
}

interface ReadResult {
  bytes: Uint8Array;
  name?: string;
  mimeType?: string;
}

interface Reader {
  label: string;
  read(url: string): Promise<ReadResult>;
}

const nativeReader: Reader = {
  label: 'native',
  async read(url) {
    const file = await OpenedFile.read({ url });
    return { bytes: base64ToBytes(file.data), name: file.name, mimeType: file.mimeType };
  },
};

const filesystemReader: Reader = {
  label: 'filesystem',
  async read(url) {
    const { data } = await Filesystem.readFile({ path: url });
    return { bytes: typeof data === 'string' ? base64ToBytes(data) : new Uint8Array(await data.arrayBuffer()) };
  },
};

const fetchReader: Reader = {
  label: 'fetch',
  async read(url) {
    const res = await fetch(Capacitor.convertFileSrc(url));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // The local server answers unknown paths with the app's index.html: that is not the file.
    const type = res.headers.get('content-type') ?? undefined;
    if (type?.startsWith('text/html')) throw new Error('HTML page');
    return { bytes: new Uint8Array(await res.arrayBuffer()), mimeType: type };
  },
};

/** Readers for "Open with", in order. */
export function openWithReaders(): Reader[] {
  return openedFileAvailable() ? [nativeReader, filesystemReader, fetchReader] : [filesystemReader, fetchReader];
}

const errorCode = (e: unknown) => (e && typeof e === 'object' && 'code' in e ? String((e as { code: unknown }).code) : undefined);
const errorText = (e: unknown) => (errorCode(e) ?? (e instanceof Error ? e.message : String(e))).slice(0, 60);

/** "content://media/external/file/1" → "media"; "file:///x" → "file". */
export function sourceOf(url: string): string {
  const m = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)/i.exec(url);
  return m ? (m[1]!.toLowerCase() === 'content' ? m[2]! : m[1]!.toLowerCase()) : '?';
}

/**
 * Reads a received file with the first reader that gets non-empty bytes. Returns an empty file when the readers
 * only got empty ones (importScore then says "empty"), throws a ReadFailure when none could read it.
 */
export async function readReceived(
  url: string,
  readers: Reader[],
  hint: { via: ReceivedFile['via']; name?: string; mimeType?: string },
): Promise<ImportInput> {
  const failures: string[] = [];
  let tooLarge = false;
  let empty: { result: ReadResult; label: string } | undefined;
  const input = (result: ReadResult, label: string): ImportInput => {
    const name = (result.name?.trim() || hint.name || fileNameOf(url)).replace(/[/\\]/g, '_');
    const mimeType = result.mimeType || hint.mimeType || undefined;
    const reader = failures.length ? `${label} (${failures.join('; ')})` : label;
    const received: ReceivedFile = { via: hint.via, name, mimeType, reader, source: sourceOf(url) };
    return { name, bytes: result.bytes, ...(mimeType ? { mimeType } : {}), received };
  };
  for (const reader of readers) {
    try {
      const result = await reader.read(url);
      if (result.bytes.length) return input(result, reader.label);
      empty ??= { result, label: reader.label };
      failures.push(`${reader.label}: empty`);
    } catch (e) {
      if (errorCode(e) === 'FILE_TOO_LARGE') tooLarge = true;
      failures.push(`${reader.label}: ${errorText(e)}`);
    }
  }
  if (empty) return input(empty.result, empty.label);
  const name = hint.name || fileNameOf(url);
  throw new ReadFailure(tooLarge ? 'fileTooLarge' : 'readFailed', {
    via: hint.via,
    name,
    mimeType: hint.mimeType,
    reader: failures.join('; ') || 'no reader',
    source: sourceOf(url),
  });
}

/** Last path segment, decoded ("…/Download/Toccata%20v2.mscz" → "Toccata v2.mscz"). Content URIs may carry no name. */
export function fileNameOf(url: string): string {
  const last = decodeURIComponent(url.split(/[?#]/)[0]!.split('/').pop() ?? '');
  const name = last.includes(':') ? last.split(':').pop()! : last; // "primary:Download/x.mscz" style ids
  return name.split('/').pop() || 'score';
}

/** A received file that could not be read, as an entry of the import report. */
export interface ReceivedFailure {
  name: string;
  code: ReadFailureCode | 'unknown';
  details: string;
}

function failureOf(url: string, e: unknown): ReceivedFailure {
  if (e instanceof ReadFailure) return { name: e.received.name, code: e.code, details: receivedDetails(e.received) };
  return { name: fileNameOf(url), code: 'unknown', details: `${errorText(e)} · ${sourceOf(url)}` };
}

/**
 * Calls `handler` for files opened with the app, at launch and while it runs, and `onFailure` when one cannot be
 * read. Returns an unsubscribe function.
 */
export function onOpenWith(handler: (input: ImportInput) => void, onFailure?: (failure: ReceivedFailure) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => undefined;
  const handle = (url?: string) => {
    if (!url || !/^(content|file):/i.test(url)) return;
    void readReceived(url, openWithReaders(), { via: 'openWith' })
      .then(handler)
      .catch((e) => {
        console.error('open with failed', url, e);
        onFailure?.(failureOf(url, e));
      });
  };
  void App.getLaunchUrl().then((r) => handle(r?.url));
  const sub = App.addListener('appUrlOpen', (e) => handle(e.url));
  return () => void sub.then((s) => s.remove());
}

/**
 * Readable URL of a shared file: the plugin copies each shared file into the app cache and gives its absolute path
 * (or the original content:// URI when the copy failed).
 */
export function sharedFileUrl(uri: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(uri)) return uri;
  return `file://${uri.split('/').map(encodeURIComponent).join('/')}`;
}

/** Name to import a shared file under ("unknown" when the sending app gave none: the content decides then). */
export function sharedFileName(file: Pick<SharedFile, 'name' | 'uri'>): string {
  return file.name && file.name !== 'unknown' ? file.name : fileNameOf(sharedFileUrl(file.uri));
}

/**
 * Calls `handler` with the files shared to the app ("Share to"), at launch (cold start: the event is kept by the
 * plugin until this listener is registered) and while it runs. Returns an unsubscribe function.
 */
export function onShareReceived(handler: (inputs: ImportInput[]) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => undefined;
  const sub = CapacitorShareTarget.addListener('shareReceived', (event) => {
    void (async () => {
      const inputs: ImportInput[] = [];
      for (const file of event.files ?? []) {
        const url = sharedFileUrl(file.uri);
        try {
          // The plugin already copied the file into the app cache under a file:// path: no native read needed.
          inputs.push(await readReceived(url, [filesystemReader, fetchReader], { via: 'share', name: sharedFileName(file), mimeType: file.mimeType }));
        } catch (e) {
          console.error('share failed', file.name, e);
        }
        // The cached copy is not needed any more (the plugin also evicts copies older than a day).
        if (url.startsWith('file:')) void Filesystem.deleteFile({ path: url }).catch(() => undefined);
      }
      if (inputs.length) handler(inputs);
    })();
  });
  return () => void sub.then((s) => s.remove());
}
