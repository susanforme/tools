const CHUNK_SIZE = 1024 * 1024;
const decoder = new TextDecoder();

async function read(
  file: Blob,
  start: number,
  size: number,
): Promise<Uint8Array<ArrayBuffer>> {
  if (start + size > file.size) throw new Error('invalid');
  return new Uint8Array(await file.slice(start, start + size).arrayBuffer());
}

function uint32(bytes: Uint8Array, start: number): number {
  return new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  ).getUint32(start, true);
}

async function makeMask(
  encrypted: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
  const { default: aes } = await import('crypto-js');
  for (let i = 0; i < encrypted.length; i++) encrypted[i] ^= 0x64;
  const plain = aes.AES.decrypt(
    aes.lib.CipherParams.create({
      ciphertext: aes.lib.WordArray.create(encrypted),
    }),
    aes.enc.Latin1.parse('hzHRAmso5kInbaxW'),
    { mode: aes.mode.ECB, padding: aes.pad.NoPadding },
  ).toString(aes.enc.Latin1);
  const padding = plain.charCodeAt(plain.length - 1);
  if (
    padding < 1 ||
    padding > 16 ||
    !plain.endsWith(String.fromCharCode(padding).repeat(padding)) ||
    !plain.startsWith('neteasecloudmusic')
  )
    throw new Error('invalid');
  const key = plain.slice(17, -padding);
  if (!key.length) throw new Error('invalid');
  const box = Uint8Array.from({ length: 256 }, (_, i) => i);
  let j = 0;
  for (let i = 0; i < box.length; i++) {
    j = (j + box[i] + key.charCodeAt(i % key.length)) & 255;
    [box[i], box[j]] = [box[j], box[i]];
  }
  return box.map((_, i) => {
    const n = (i + 1) & 255;
    return box[(box[n] + box[(box[n] + n) & 255]) & 255];
  });
}

function format(bytes: Uint8Array): string {
  const header = decoder.decode(bytes.subarray(0, 12));
  if (header.startsWith('fLaC')) return 'flac';
  if (header.startsWith('OggS')) return 'ogg';
  if (header.startsWith('RIFF') && header.endsWith('WAVE')) return 'wav';
  if (header.slice(4, 8) === 'ftyp') return 'm4a';
  if (bytes[0] === 255 && (bytes[1] & 0xf6) === 0xf0) return 'aac';
  if (
    header.startsWith('ID3') ||
    (bytes[0] === 255 && (bytes[1] & 0xe0) === 0xe0 && (bytes[1] & 6) !== 0)
  )
    return 'mp3';
  throw new Error('unknownFormat');
}

export async function convertNcm(
  file: Blob,
  write: (bytes: Uint8Array<ArrayBuffer>) => void,
  progress: (percent: number) => void,
): Promise<string> {
  const header = await read(file, 0, 14);
  if (decoder.decode(header.subarray(0, 8)) !== 'CTENFDAM')
    throw new Error('invalid');
  const keySize = uint32(header, 10);
  if (!keySize || keySize % 16 || keySize > 64 * 1024)
    throw new Error('invalid');
  const mask = await makeMask(await read(file, 14, keySize));
  const metaOffset = 14 + keySize;
  const metaSize = uint32(await read(file, metaOffset, 4), 0);
  // 直接定位音频，跳过标签、封面及其预留空间。
  const coverOffset = metaOffset + 4 + metaSize + 5;
  const cover = await read(file, coverOffset, 8);
  const start = coverOffset + 8 + Math.max(uint32(cover, 0), uint32(cover, 4));
  const size = file.size - start;
  if (size < 2) throw new Error('invalid');
  let extension = '';
  let lastPercent = -1;
  for (let offset = 0; offset < size; offset += CHUNK_SIZE) {
    const chunk = await read(
      file,
      start + offset,
      Math.min(CHUNK_SIZE, size - offset),
    );
    for (let i = 0; i < chunk.length; i++) chunk[i] ^= mask[(offset + i) & 255];
    if (offset === 0) extension = format(chunk);
    write(chunk);
    const percent = Math.floor(((offset + chunk.length) * 100) / size);
    if (percent !== lastPercent) progress(percent);
    lastPercent = percent;
  }
  return extension;
}
