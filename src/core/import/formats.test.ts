import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { detectFormat, sniffFormat, withFormatExtension } from './formats';

// Tests run in Node; the app's tsconfig has no Node types.
const nodeFs = 'node:fs';
const { existsSync, readFileSync } = (await import(/* @vite-ignore */ nodeFs)) as { existsSync(path: URL): boolean; readFileSync(path: URL): Uint8Array };

const MSCX = '<?xml version="1.0" encoding="UTF-8"?>\n<museScore version="4.50"><Score/></museScore>';
const MUSICXML = '<?xml version="1.0"?>\n<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "x">\n<score-partwise version="4.0"/>';
const mscz = () => zipSync({ 'META-INF/container.xml': strToU8('<container/>'), 'score.mscx': strToU8(MSCX), 'Excerpts/Tuba/Tuba.mscx': strToU8(MSCX) });
const mxl = () => zipSync({ 'META-INF/container.xml': strToU8('<container/>'), 'score.musicxml': strToU8(MUSICXML) });
const utf16le = (text: string) => new Uint8Array([0xff, 0xfe, ...Array.from(text).flatMap((c) => [c.charCodeAt(0), 0])]);

describe('detectFormat', () => {
  it.each([
    ['1000009384', mscz(), 'mscz'],
    ['msf:1234', mscz(), 'mscz'],
    ['share-1.tmp', mscz(), 'mscz'],
    ['1234', mxl(), 'mxl'],
    ['1234', strToU8(MSCX), 'mscx'],
    ['1234', strToU8(MUSICXML), 'musicxml'],
    ['1234', strToU8('<score-timewise/>'), 'musicxml'],
    ['1234', utf16le(MUSICXML), 'musicxml'],
    // The content wins over a wrong extension given by the other app.
    ['score.xml', mscz(), 'mscz'],
  ] as const)('%s (content) → %s', (name, bytes, format) => expect(detectFormat(name, bytes)).toBe(format));

  it('falls back to the extension when the content is not recognised', () => {
    expect(detectFormat('a.mscz', new Uint8Array([1, 2, 3]))).toBe('mscz');
    expect(detectFormat('1234', new Uint8Array([1, 2, 3]))).toBeUndefined();
    expect(detectFormat('index', strToU8('<!doctype html><html><body>Pupitre</body></html>'))).toBeUndefined();
    expect(detectFormat('1234', zipSync({ 'readme.txt': strToU8('hi') }))).toBeUndefined();
  });

  it('uses the MIME type only when the container agrees', () => {
    const zip = zipSync({ 'other.xml': strToU8('<x/>') });
    expect(detectFormat('1234', zip, 'application/x-musescore')).toBe('mscz');
    expect(detectFormat('1234', zip, 'application/vnd.recordare.musicxml; charset=binary')).toBe('mxl');
    expect(detectFormat('1234', strToU8('<x/>'), 'application/vnd.recordare.musicxml+xml')).toBe('musicxml');
    expect(detectFormat('1234', strToU8('<x/>'), 'application/x-musescore')).toBeUndefined();
    expect(detectFormat('1234', new Uint8Array([1, 2, 3]), 'application/vnd.recordare.musicxml+xml')).toBeUndefined();
    expect(detectFormat('1234', zip, 'application/octet-stream')).toBeUndefined();
  });

  it('does not take a truncated or corrupt ZIP for a score', () => {
    expect(sniffFormat(mscz().subarray(0, 40))).toBeUndefined();
  });
});

describe('withFormatExtension', () => {
  it.each([
    ['1000009384', 'mscz', '1000009384.mscz'],
    ['Toccata.mscz', 'mscz', 'Toccata.mscz'],
    ['Toccata.MSCZ', 'mscz', 'Toccata.MSCZ'],
    ['song.xml', 'musicxml', 'song.xml'],
    ['share-1.tmp', 'mxl', 'share-1.tmp.mxl'],
  ] as const)('%s (%s) → %s', (name, format, expected) => expect(withFormatExtension(name, format)).toBe(expected));
});

// Real MuseScore files (local only: test-scores/ is not in the repository), named like a MediaStore id.
const SCORES = { 'MuseScore 3.6': 'Toccata_v2.mscz', 'MuseScore 4.5': 'onlyfuhnbrass_-_medley_Russ.mscz', 'MuseScore 4.7': 'Motorcrypt.mscz' };
const path = (file: string) => new URL(`../../../test-scores/${file}`, import.meta.url);
describe.skipIf(!existsSync(path(SCORES['MuseScore 3.6'])))('real scores without a file name', () => {
  it.each(Object.entries(SCORES))('%s file named "1000009384" → mscz', (_, file) => {
    const bytes = new Uint8Array(readFileSync(path(file)));
    expect(detectFormat('1000009384', bytes)).toBe('mscz');
    expect(detectFormat('1234', bytes, 'application/octet-stream')).toBe('mscz');
  });
});
