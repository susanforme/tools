import { describe, expect, it, vi } from 'vitest';
import { ncmConcurrency } from './ncm-batch';
import { convertNcm } from './ncm';

// 独立生成的 AES-ECB 密钥块与单字节密钥 0x07 对应的 256 字节流。
const KEY = Buffer.from(
  'LM7V62nq+xRVDUW/Yd0XHewZIJbWY+DU0in+KpXAw/s=',
  'base64',
);
const MASK = Buffer.from(
  'F76jZfM++Qdo/trunnvjXM7Uu6r/wnJWyi38Mv5nr8z6gNzzNaZWZR/XoAv9BijrM90ZPZKW1mcFo6EafayR3gXXDf7iHO7dW06IDI4p9oqvuuHE7vWYZhnYmwuGuCJkIih1bUCAs1WzesmpYpbO5q22erAgxXexD1bmdjpAzaeeGLoG7Hdx2bz5/RYlWcSSXtTuCAqjOyvNq2qLVZqUBYoNZQhjK9KJHVW+YUKNswyyVrApnKm7Q13sP3gq4GpcwTZeOOLNw7twIJJCemOS4pDtGnxW0qQLhtANjU7EQRsapcvgbg5tpTLMLVs9PnfEb2QoQp9nd3ggzutXHhk7aQ==',
  'base64',
);

function fixture(audio: Uint8Array): Blob {
  const metadata = new Uint8Array(13);
  const cover = new Uint8Array(37);
  const header = Buffer.alloc(14);
  header.write('CTENFDAM');
  header.writeUInt32LE(KEY.length, 10);
  const metaSize = Buffer.alloc(4);
  metaSize.writeUInt32LE(metadata.length);
  const frame = Buffer.alloc(13);
  frame.writeUInt32LE(cover.length, 5);
  frame.writeUInt32LE(7, 9);
  return new Blob([
    header,
    KEY,
    metaSize,
    metadata,
    frame,
    cover,
    Uint8Array.from(audio, (v, i) => v ^ MASK[i % 256]),
  ]);
}

describe('NCM', () => {
  it('restores audio across chunk boundaries without reading the entire file or cover', async () => {
    const block = 1024 * 1024;
    const audio = Buffer.alloc(block * 2 + 7, 0x75);
    audio.write('fLaC');
    const file = fixture(audio);
    const slices = vi.spyOn(file, 'slice');
    const writes: number[] = [];
    let offset = 0;
    const progress = vi.fn();
    expect(
      await convertNcm(
        file,
        (bytes) => {
          expect(
            Buffer.compare(
              bytes,
              audio.subarray(offset, offset + bytes.length),
            ),
          ).toBe(0);
          offset += bytes.length;
          writes.push(bytes.length);
        },
        progress,
      ),
    ).toBe('flac');
    expect(writes).toEqual([block, block, 7]);
    expect(
      slices.mock.calls.every(([start, end]) => end! - start! <= block),
    ).toBe(true);
    expect(progress).toHaveBeenLastCalledWith(100);
  });

  it('detects MP3 and rejects a truncated header or unrecognized audio before writing', async () => {
    expect(
      await convertNcm(fixture(Buffer.from('ID3abc')), vi.fn(), vi.fn()),
    ).toBe('mp3');
    const write = vi.fn();
    await expect(
      convertNcm(new Blob(['CTENFDAM']), write, vi.fn()),
    ).rejects.toThrow('invalid');
    await expect(
      convertNcm(fixture(new Uint8Array(16)), write, vi.fn()),
    ).rejects.toThrow('unknownFormat');
    const header = Buffer.alloc(14);
    header.write('CTENFDAM');
    header.writeUInt32LE(0xfffffff0, 10);
    await expect(
      convertNcm(new Blob([header]), write, vi.fn()),
    ).rejects.toThrow('invalid');
    expect(write).not.toHaveBeenCalled();
  });

  it('bounds worker count by files, memory and CPU, including absent memory hints', () => {
    expect(ncmConcurrency(800, 16, 8)).toBe(4);
    expect(ncmConcurrency(800, 2, 8)).toBe(1);
    expect(ncmConcurrency(800, 16, 1)).toBe(1);
    expect(ncmConcurrency(800, 16)).toBe(2);
    expect(ncmConcurrency(1, 16, 8)).toBe(1);
  });
});
