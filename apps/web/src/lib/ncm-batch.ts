import type { NcmRequest, NcmResponse } from '../workers/ncm.worker';
import type { Track } from './ncm-zip';

export type PackNcm = (tracks: Track[]) => void;

export function ncmConcurrency(
  count: number,
  cores: number,
  memoryGB?: number,
): number {
  const memoryLimit =
    memoryGB === undefined ? 2 : Math.max(1, Math.floor(memoryGB / 2));
  return Math.min(count, 4, Math.max(1, Math.floor(cores / 2)), memoryLimit);
}

function outputBases(files: File[]): string[] {
  const used = new Set<string>();
  const nextSuffix = new Map<string, number>();
  return files.map((file) => {
    const base =
      file.name
        .replace(/\.ncm$/i, '')
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_') || 'audio';
    let name = base;
    const key = base.toLowerCase();
    let suffix = nextSuffix.get(key) ?? 2;
    while (used.has(name.toLowerCase())) name = base + ' (' + suffix++ + ')';
    nextSuffix.set(key, suffix);
    used.add(name.toLowerCase());
    return name;
  });
}

export async function runNcmBatch(
  files: File[],
  signal: AbortSignal,
  report: (message: NcmResponse) => void,
  ready: (pack: PackNcm) => void,
): Promise<void> {
  if (!navigator.storage?.getDirectory || !navigator.locks)
    throw new Error('unsupported');
  const root = await navigator.storage.getDirectory();
  const cache = await root.getDirectoryHandle('ncm-batches', { create: true });
  const id = 'ncm-' + crypto.randomUUID();
  await navigator.locks.request(id, { signal }, async () => {
    // 清理意外关闭的批次，其他标签页持有的锁会保留其下载文件。
    for await (const name of cache.keys()) {
      if (!name.startsWith('ncm-')) continue;
      await navigator.locks.request(
        name,
        { ifAvailable: true },
        async (lock) => {
          if (lock)
            await cache
              .removeEntry(name, { recursive: true })
              .catch(() => undefined);
        },
      );
    }
    signal.throwIfAborted();
    const directory = await cache.getDirectoryHandle(id, { create: true });
    const pool = new Set<Worker>();
    try {
      signal.throwIfAborted();
      const bases = outputBases(files);
      let next = 0;
      let finished = 0;
      await new Promise<void>((resolve) => {
        signal.addEventListener('abort', () => resolve(), { once: true });
        function dispatch(worker: Worker): void {
          if (next < files.length) {
            const index = next++;
            worker.postMessage({
              type: 'convert',
              directory,
              index,
              file: files[index],
              base: bases[index],
            } satisfies NcmRequest);
            report({ type: 'progress', index, percent: 0 });
          } else if (finished === files.length) {
            ready((tracks) =>
              worker.postMessage({
                type: 'zip',
                tracks,
              } satisfies NcmRequest),
            );
          } else {
            worker.terminate();
            pool.delete(worker);
          }
        }
        const memory = (navigator as Navigator & { deviceMemory?: number })
          .deviceMemory;
        const count = ncmConcurrency(
          files.length,
          navigator.hardwareConcurrency || 2,
          memory,
        );
        for (let i = 0; i < count; i++) {
          const worker = new Worker(
            new URL('../workers/ncm.worker.ts', import.meta.url),
            { type: 'module' },
          );
          pool.add(worker);
          worker.onerror = () => {
            for (const active of pool) active.terminate();
            pool.clear();
            report({ type: 'error', reason: 'workerFailed' });
          };
          worker.onmessage = ({ data }: MessageEvent<NcmResponse>) => {
            if (signal.aborted) return;
            report(data);
            if (data.type === 'zip') {
              worker.terminate();
              pool.delete(worker);
            }
            if (data.type === 'track' || data.type === 'failed') {
              finished++;
              dispatch(worker);
            }
          };
          dispatch(worker);
        }
      });
    } finally {
      for (const worker of pool) worker.terminate();
      await cache.removeEntry(id, { recursive: true });
    }
  });
}
