import { countTextTokens, type TokenCountRequest } from '../lib/token-counter';

self.onmessage = async ({
  data,
}: MessageEvent<TokenCountRequest>): Promise<void> => {
  try {
    self.postMessage({ result: await countTextTokens(data) });
  } catch (error) {
    self.postMessage({
      error: error instanceof Error ? error.message : 'WORKER_ERROR',
    });
  }
};
