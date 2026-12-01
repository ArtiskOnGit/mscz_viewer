import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { bytesToBase64 } from '../util/base64';
import { detectFormat } from './formats';
import { fileNameOf, onOpenWith, onShareReceived, openWithReaders, ReadFailure, readReceived, sharedFileName, sharedFileUrl, sourceOf } from './openWith';

// The native plugin and the Capacitor APIs are mocked.
const mocks = vi.hoisted(() => ({
  platform: 'android',
  pluginAvailable: true,
  nativeRead: vi.fn(),
  readFile: vi.fn(),
  launchUrl: undefined as string | undefined,
  urlOpen: undefined as ((e: { url: string }) => void) | undefined,
  share: undefined as ((e: { files: { uri: string; name: string; mimeType: string }[] }) => void) | undefined,
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mocks.platform !== 'web',
    getPlatform: () => mocks.platform,
    isPluginAvailable: (name: string) => name === 'OpenedFile' && mocks.pluginAvailable,
    convertFileSrc: (url: string) => `https://localhost/_capacitor_content_/${url}`,
  },
  registerPlugin: () => ({ read: mocks.nativeRead }),
}));
vi.mock('@capacitor/app', () => ({
  App: {
    getLaunchUrl: async () => (mocks.launchUrl ? { url: mocks.launchUrl } : undefined),
    addListener: (_: string, cb: (e: { url: string }) => void) => {
      mocks.urlOpen = cb;
      return Promise.resolve({ remove: async () => undefined });
    },
  },
}));
vi.mock('@capacitor/filesystem', () => ({ Filesystem: { readFile: mocks.readFile, deleteFile: async () => undefined } }));
vi.mock('@capgo/capacitor-share-target', () => ({
  CapacitorShareTarget: {
    addListener: (_: string, cb: typeof mocks.share) => {
      mocks.share = cb;
      return Promise.resolve({ remove: async () => undefined });
    },
  },
}));

describe('fileNameOf', () => {
  it.each([
    ['content://com.android.providers.downloads.documents/document/Toccata%20v2.mscz', 'Toccata v2.mscz'],
    ['content://com.android.externalstorage.documents/document/primary%3ADownload%2Fmedley.mscz', 'medley.mscz'],
    ['file:///storage/emulated/0/Download/unity.mscz', 'unity.mscz'],
    ['content://media/external/file/1234', '1234'],
    ['content://media/external_primary/file/1000009384', '1000009384'],
  ])('%s → %s', (url, name) => expect(fileNameOf(url)).toBe(name));
});

describe('sourceOf', () => {
  it.each([
    ['content://media/external_primary/file/1000009384', 'media'],
    ['file:///storage/emulated/0/a.mscz', 'file'],
    ['weird', '?'],
  ])('%s → %s', (url, source) => expect(sourceOf(url)).toBe(source));
});

describe('shared files ("Share to")', () => {
  it('turns the cache path given by the plugin into a file:// URL', () => {
    expect(sharedFileUrl('/data/user/0/io.github.artiskongit.pupitre/cache/shared_files/share-123.tmp')).toBe(
      'file:///data/user/0/io.github.artiskongit.pupitre/cache/shared_files/share-123.tmp',
    );
    expect(sharedFileUrl('/cache/a b#.tmp')).toBe('file:///cache/a%20b%23.tmp');
    expect(sharedFileUrl('content://com.google.android.gm/x/1')).toBe('content://com.google.android.gm/x/1');
  });

  it('uses the display name given by the sending app, else the URL', () => {
    expect(sharedFileName({ name: 'Toccata v2.mscz', uri: '/cache/shared_files/share-1.tmp' })).toBe('Toccata v2.mscz');
    expect(sharedFileName({ name: 'unknown', uri: '/cache/shared_files/share-1.tmp' })).toBe('share-1.tmp');
  });
});

const MEDIA_URL = 'content://media/external/file/1000009384';
const MSCZ = zipSync({ 'score.mscx': strToU8('<museScore version="4.50"/>') });
const nativeError = (code: string) => Object.assign(new Error(code), { code });
const htmlPage = () => new Response('<!doctype html><html></html>', { headers: { 'content-type': 'text/html' } });
const native = (file: { name: string; mimeType?: string; bytes: Uint8Array }) => ({ ...file, size: file.bytes.length, data: bytesToBase64(file.bytes) });

describe('reading a file received from another app', () => {
  beforeEach(() => {
    mocks.platform = 'android';
    mocks.pluginAvailable = true;
    mocks.launchUrl = undefined;
    mocks.nativeRead.mockReset();
    mocks.readFile.mockReset().mockRejectedValue(new Error('File does not exist'));
    vi.stubGlobal('fetch', vi.fn(async () => htmlPage()));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('reads a MediaStore URI with the native plugin: real name and MIME type', async () => {
    mocks.nativeRead.mockResolvedValue(native({ name: 'Toccata v2.mscz', mimeType: 'application/octet-stream', bytes: MSCZ }));
    const input = await readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' });
    expect(mocks.nativeRead).toHaveBeenCalledWith({ url: MEDIA_URL });
    expect(input).toMatchObject({ name: 'Toccata v2.mscz', mimeType: 'application/octet-stream', bytes: MSCZ });
    expect(input.received).toEqual({ via: 'openWith', name: 'Toccata v2.mscz', mimeType: 'application/octet-stream', reader: 'native', source: 'media' });
  });

  it('keeps the MediaStore id as the name when the provider gives none: the content decides the format', async () => {
    mocks.nativeRead.mockResolvedValue(native({ name: '', bytes: MSCZ }));
    const input = await readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' });
    expect(input.name).toBe('1000009384');
    expect(detectFormat(input.name, input.bytes, input.mimeType)).toBe('mscz');
  });

  it('falls back to @capacitor/filesystem, then fetch, and never takes the app page for the file', async () => {
    mocks.nativeRead.mockRejectedValue(nativeError('PERMISSION_DENIED'));
    mocks.readFile.mockResolvedValue({ data: bytesToBase64(MSCZ) });
    expect((await readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' })).received?.reader).toBe('filesystem (native: PERMISSION_DENIED)');

    mocks.readFile.mockRejectedValue(new Error('File does not exist'));
    await expect(readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' })).rejects.toMatchObject({
      code: 'readFailed',
      received: { name: '1000009384', reader: 'native: PERMISSION_DENIED; filesystem: File does not exist; fetch: HTML page', source: 'media' },
    });

    vi.mocked(fetch).mockResolvedValue(new Response(MSCZ, { headers: { 'content-type': 'application/zip' } }));
    const input = await readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' });
    expect(input).toMatchObject({ name: '1000009384', mimeType: 'application/zip', bytes: MSCZ });
  });

  it('reports files too large for a score', async () => {
    mocks.nativeRead.mockRejectedValue(nativeError('FILE_TOO_LARGE'));
    const failure = await readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' }).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(ReadFailure);
    expect(failure).toMatchObject({ code: 'fileTooLarge' });
  });

  it('returns an empty file when the readers only get empty ones (then reported as "empty")', async () => {
    mocks.nativeRead.mockResolvedValue(native({ name: 'a.mscz', bytes: new Uint8Array() }));
    const input = await readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' });
    expect(input).toMatchObject({ name: 'a.mscz', bytes: new Uint8Array() });
  });

  it('does without the native plugin when it is missing (older build)', async () => {
    mocks.pluginAvailable = false;
    mocks.readFile.mockResolvedValue({ data: bytesToBase64(MSCZ) });
    await readReceived(MEDIA_URL, openWithReaders(), { via: 'openWith' });
    expect(mocks.nativeRead).not.toHaveBeenCalled();
  });

  it('handles the launch URL (cold start) and appUrlOpen (warm start), and reports unreadable files', async () => {
    mocks.launchUrl = MEDIA_URL;
    mocks.nativeRead.mockResolvedValue(native({ name: 'cold.mscz', bytes: MSCZ }));
    const handler = vi.fn();
    const onFailure = vi.fn();
    const off = onOpenWith(handler, onFailure);
    await vi.waitFor(() => expect(handler).toHaveBeenCalledWith(expect.objectContaining({ name: 'cold.mscz' })));

    mocks.nativeRead.mockRejectedValue(nativeError('NOT_FOUND'));
    mocks.urlOpen!({ url: 'content://com.sec.android.app.myfiles.FileProvider/x/42' });
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalled());
    expect(onFailure.mock.calls[0]![0]).toEqual({
      name: '42',
      code: 'readFailed',
      details: '“42” · no type · native: NOT_FOUND; filesystem: File does not exist; fetch: HTML page · com.sec.android.app.myfiles.FileProvider',
    });
    mocks.urlOpen!({ url: 'https://example.com/x.mscz' }); // not a file: ignored
    expect(handler).toHaveBeenCalledTimes(1);
    off();
  });

  it('reads shared files from the app cache with their name and MIME type ("Share to")', async () => {
    mocks.readFile.mockResolvedValue({ data: bytesToBase64(MSCZ) });
    const handler = vi.fn();
    const off = onShareReceived(handler);
    mocks.share!({ files: [{ uri: '/cache/shared_files/share-1.tmp', name: 'Toccata.mscz', mimeType: 'application/octet-stream' }] });
    await vi.waitFor(() => expect(handler).toHaveBeenCalled());
    expect(handler.mock.calls[0]![0]).toMatchObject([{ name: 'Toccata.mscz', mimeType: 'application/octet-stream', received: { via: 'share', reader: 'filesystem' } }]);
    expect(mocks.nativeRead).not.toHaveBeenCalled();
    off();
  });
});
