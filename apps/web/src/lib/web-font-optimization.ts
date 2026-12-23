import { formatCodePoint } from './font-inspector';

export type WebFontRequest = {
  file: File;
  text: string;
  split: boolean;
};

export type WebFontAsset = {
  name: string;
  bytes: Uint8Array;
};

export type WebFontResult = {
  fonts: WebFontAsset[];
  missing: number[];
  originalSize: number;
  css: string;
  zip: Uint8Array;
};

export function collectFontCodePoints(text: string): number[] {
  const codePoints = new Set<number>();
  for (const character of text) {
    if (/[\p{Cc}\p{Cs}]/u.test(character)) continue;
    const point = character.codePointAt(0);
    if (point !== undefined) codePoints.add(point);
  }
  return [...codePoints].sort((first, second) => first - second);
}

export function cssUnicodeRanges(points: number[]): string {
  const ranges: string[] = [];
  let start = points[0];
  let end = start;
  for (const point of points.slice(1)) {
    if (point === end + 1) {
      end = point;
    } else {
      ranges.push(formatRange(start, end));
      start = end = point;
    }
  }
  if (points.length) ranges.push(formatRange(start, end));
  return ranges.join(', ');
}

function formatRange(start: number, end: number): string {
  return start === end
    ? formatCodePoint(start)
    : `${formatCodePoint(start)}-${end.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function cssFontFamily(value: string): string {
  return `"${value.replace(/["\\\x00-\x1f\x7f]/g, (character) => {
    return `\\${character.charCodeAt(0).toString(16)} `;
  })}"`;
}

export function partitionFontCodePoints(
  points: number[],
  split: boolean,
): number[][] {
  if (!split) return [points];
  const ascii = points.filter((point) => point < 0x80);
  const other = points.filter((point) => point >= 0x80);
  return [ascii, other].filter((group) => group.length);
}
