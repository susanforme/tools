export type HeicFormat = 'jpg' | 'png';

export type HeicRequest = {
  files: File[];
  format: HeicFormat;
  quality: number;
  keepDate: boolean;
};

export type HeicResult = {
  source: string;
  name: string;
} & (
  | { blob: Blob; width: number; height: number; captureDate: string | null }
  | { error: string }
);

export const HEIC_MAX_FILES = 30;
export const HEIC_MAX_BYTES = 100 * 1024 * 1024;

const JPEG_MIME = 'image/jpeg';
const EXIF_HEADER = new Uint8Array([69, 120, 105, 102, 0, 0]);
const DATE_FORMAT = /^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/;
const TIME_ZONE = /^[+-]\d{2}:\d{2}$/;
const FRACTION = /^\d{1,9}$/;

export type CaptureTimestamp = {
  date: string;
  offset: string | null;
  fraction: string | null;
};

function exifString(
  fields: Record<string, unknown>,
  key: string,
  pattern: RegExp,
): string | null {
  const value = fields[key];
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\0+$/, '').trim();
  return pattern.test(trimmed) ? trimmed : null;
}

export async function findCaptureTimestamp(
  data: Uint8Array,
): Promise<CaptureTimestamp | null> {
  try {
    const { parse } = await import('exifr');
    const fields: Record<string, unknown> | null =
      (await parse(data, {
        pick: [
          'DateTimeOriginal',
          'CreateDate',
          'OffsetTimeOriginal',
          'OffsetTimeDigitized',
          'SubSecTimeOriginal',
          'SubSecTimeDigitized',
        ],
        reviveValues: false,
        translateValues: false,
      })) ?? null;
    if (!fields) return null;
    const original = exifString(fields, 'DateTimeOriginal', DATE_FORMAT);
    const date = original ?? exifString(fields, 'CreateDate', DATE_FORMAT);
    if (!date) return null;
    return {
      date,
      offset: exifString(
        fields,
        original ? 'OffsetTimeOriginal' : 'OffsetTimeDigitized',
        TIME_ZONE,
      ),
      fraction: exifString(
        fields,
        original ? 'SubSecTimeOriginal' : 'SubSecTimeDigitized',
        FRACTION,
      ),
    };
  } catch {
    return null;
  }
}

function pngExifChunk(tiff: Uint8Array): Uint8Array<ArrayBuffer> {
  const chunk = new Uint8Array(12 + tiff.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, tiff.length);
  chunk.set([101, 88, 73, 102], 4); // eXIf
  chunk.set(tiff, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 8 + tiff.length)) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  view.setUint32(8 + tiff.length, (crc ^ 0xffffffff) >>> 0);
  return chunk;
}

function encodeCaptureExif(
  timestamp: CaptureTimestamp,
): Uint8Array<ArrayBuffer> {
  const tags: Array<[number, string]> = [[36867, timestamp.date]];
  if (timestamp.offset) tags.push([36881, timestamp.offset]);
  if (timestamp.fraction) tags.push([37521, timestamp.fraction]);

  const exifDirectory = 26;
  let stringOffset = exifDirectory + 2 + tags.length * 12 + 4;
  const data = new Uint8Array(
    stringOffset + tags.reduce((sum, [, value]) => sum + value.length + 1, 0),
  );
  const view = new DataView(data.buffer);
  data.set([73, 73, 42, 0]); // 小端 TIFF
  view.setUint32(4, 8, true);
  view.setUint16(8, 1, true);
  view.setUint16(10, 34665, true); // Exif IFD 指针
  view.setUint16(12, 4, true);
  view.setUint32(14, 1, true);
  view.setUint32(18, exifDirectory, true);
  view.setUint16(exifDirectory, tags.length, true);
  tags.forEach(([tag, value], index) => {
    const entry = exifDirectory + 2 + index * 12;
    const length = value.length + 1;
    view.setUint16(entry, tag, true);
    view.setUint16(entry + 2, 2, true); // ASCII
    view.setUint32(entry + 4, length, true);
    const bytes = new TextEncoder().encode(value);
    if (length <= 4) {
      data.set(bytes, entry + 8);
    } else {
      view.setUint32(entry + 8, stringOffset, true);
      data.set(bytes, stringOffset);
      stringOffset += length;
    }
  });
  return data;
}

export function addCaptureTimestamp(
  blob: Blob,
  timestamp: CaptureTimestamp,
): Blob {
  const tiff = encodeCaptureExif(timestamp);
  if (blob.type === JPEG_MIME) {
    const header = new Uint8Array(4);
    header.set([0xff, 0xe1]);
    new DataView(header.buffer).setUint16(
      2,
      2 + EXIF_HEADER.length + tiff.length,
    );
    return new Blob(
      [blob.slice(0, 2), header, EXIF_HEADER, tiff, blob.slice(2)],
      {
        type: blob.type,
      },
    );
  }
  // PNG 编码结果在 33 字节处结束 IHDR，eXIf 块写在首个 IDAT 前。
  return new Blob([blob.slice(0, 33), pngExifChunk(tiff), blob.slice(33)], {
    type: blob.type,
  });
}

export function heicOutputName(
  input: string,
  format: HeicFormat,
  used: Set<string>,
): string {
  const stem =
    input
      .replace(/\.[^.]+$/, '')
      .replace(/[^\p{L}\p{N} ._-]/gu, '_')
      .slice(0, 120)
      .trim() || 'photo';
  let name = `${stem}.${format}`;
  for (let suffix = 2; used.has(name.toLowerCase()); suffix++) {
    name = `${stem}-${suffix}.${format}`;
  }
  used.add(name.toLowerCase());
  return name;
}
