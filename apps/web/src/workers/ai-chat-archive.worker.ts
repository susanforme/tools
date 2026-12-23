import { readChatArchive } from '../lib/ai-chat-archive';

self.onmessage = async (event: MessageEvent<File[]>): Promise<void> => {
  try {
    self.postMessage({ result: await readChatArchive(event.data) });
  } catch (cause) {
    self.postMessage({ error: (cause as Error).message });
  }
};
