/// <reference lib="webworker" />
import { convertNcm } from '../lib/ncm';
import { createNcmZip, type Track } from '../lib/ncm-zip';

export type NcmRequest =
  | {
      type: 'convert';
      index: number;
      file: File;
      base: string;
      directory: FileSystemDirectoryHandle;
    }
  | { type: 'zip'; tracks: Track[] };
export type NcmResponse =
  | { type: 'progress'; index: number; percent: number }
  | ({ type: 'track'; index: number } & Track)
  | { type: 'failed'; index: number; reason: string }
  | { type: 'zip'; file: File }
  | { type: 'error'; reason: string };

const send = (message: NcmResponse) => self.postMessage(message);

async function store(
  directory: FileSystemDirectoryHandle,
  name: string,
  produce: (
    write: (chunk: Uint8Array<ArrayBufferLike>) => void,
  ) => Promise<void>,
): Promise<File> {
  const handle = await directory.getFileHandle(name, { create: true });
  try {
    const access = await handle.createSyncAccessHandle();
    try {
      access.truncate(0);
      await produce((chunk) => {
        if (access.write(chunk) !== chunk.length)
          throw new Error('storageFull');
      });
      access.flush();
    } finally {
      access.close();
    }
    return await handle.getFile();
  } catch (error) {
    await directory.removeEntry(name);
    throw error;
  }
}

function reason(error: unknown): string {
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return 'storageFull';
  const message = (error as Error).message;
  return [
    'storageFull',
    'invalid',
    'unknownFormat',
    'zipLimit',
    'unsupported',
  ].includes(message)
    ? message
    : 'ioError';
}

async function run(request: NcmRequest): Promise<void> {
  if (request.type === 'zip') {
    send({ type: 'zip', file: await createNcmZip(request.tracks) });
    return;
  }
  const { directory } = request;
  if (
    typeof FileSystemFileHandle === 'undefined' ||
    !('createSyncAccessHandle' in FileSystemFileHandle.prototype)
  )
    throw new Error('unsupported');
  const { index, base, file: input } = request;
  let extension = '';
  const file = await store(directory, String(index), async (write) => {
    extension = await convertNcm(input, write, (percent) =>
      send({ type: 'progress', index, percent }),
    );
  });
  send({ type: 'track', index, name: base + '.' + extension, file });
}

self.onmessage = ({ data }: MessageEvent<NcmRequest>) => {
  void run(data).catch((error: unknown) => {
    const message = reason(error);
    if (data.type === 'convert')
      send({ type: 'failed', index: data.index, reason: message });
    else send({ type: 'error', reason: message });
  });
};
