import { unzipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { createNcmZip } from './ncm-zip';

it('preserves names, payloads and CRC across stream chunks and empty entries', async () => {
  const bytes = new TextEncoder().encode('123456789');
  const file = new File([bytes], '0');
  const readAll = vi.spyOn(file, 'arrayBuffer');
  vi.spyOn(file, 'stream').mockImplementation(
    () =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 3));
          controller.enqueue(bytes.subarray(3));
          controller.close();
        },
      }),
  );
  const archive = await createNcmZip([
    { name: '测试.mp3', file },
    { name: 'empty.flac', file: new File([], '1') },
    { name: '测试 (2).mp3', file: new File(['end'], '2') },
  ]);
  expect(readAll).not.toHaveBeenCalled();
  expect(archive.type).toBe('application/zip');
  const encoded = new Uint8Array(await archive.arrayBuffer());
  const files = unzipSync(encoded);
  expect(Object.keys(files)).toEqual([
    '测试.mp3',
    'empty.flac',
    '测试 (2).mp3',
  ]);
  expect(files['测试.mp3']).toEqual(bytes);
  expect(files['empty.flac']).toHaveLength(0);
  expect(new TextDecoder().decode(files['测试 (2).mp3'])).toBe('end');
  const view = new DataView(encoded.buffer);
  const central = view.getUint32(encoded.length - 6, true);
  expect(view.getUint32(central + 16, true)).toBe(0xcbf43926);
});

it('rejects ZIP32 overflows before reading any payload', async () => {
  const file = new File([], '0');
  const stream = vi.spyOn(file, 'stream');
  const track = { name: '曲', file };
  await expect(createNcmZip(Array(65535).fill(track))).rejects.toThrow(
    'zipLimit',
  );
  await expect(
    createNcmZip([{ name: '曲'.repeat(22000), file }]),
  ).rejects.toThrow('zipLimit');
  Object.defineProperty(file, 'size', { value: 0xffffffff - 22 - 92 - 6 });
  await expect(createNcmZip([track])).rejects.toThrow('zipLimit');
  expect(stream).not.toHaveBeenCalled();
});

it('rejects truncated reads instead of returning a corrupt archive', async () => {
  const file = new File(['abc'], '0');
  vi.spyOn(file, 'stream').mockReturnValue(new Blob(['a']).stream());
  await expect(createNcmZip([{ name: 'audio.mp3', file }])).rejects.toThrow(
    'ioError',
  );
});
