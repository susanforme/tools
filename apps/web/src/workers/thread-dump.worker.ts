import { parseThreadDump, THREAD_DUMP_MAX_BYTES } from '../lib/thread-dump';

self.onmessage = async (event: MessageEvent<File | string>): Promise<void> => {
  try {
    const input = event.data;
    if (typeof input !== 'string' && input.size > THREAD_DUMP_MAX_BYTES)
      throw new Error('sizeLimit');
    const source = typeof input === 'string' ? input : await input.text();
    self.postMessage({ result: parseThreadDump(source) });
  } catch (cause) {
    self.postMessage({ error: (cause as Error).message });
  }
};
