export type HarCompareEntry = {
  method: string;
  route: string;
  exactKey: string;
  startedAt: number | null;
  status: number;
  duration: number | null;
  bytes: number | null;
};

export type HarCompareRow = {
  before: HarCompareEntry | null;
  after: HarCompareEntry | null;
  kind: 'added' | 'removed' | 'changed' | 'unchanged';
};

type JsonObject = Record<string, unknown>;

function object(value: unknown): JsonObject | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as JsonObject;
}

function measure(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function address(value: unknown): { route: string; exactKey: string } {
  if (typeof value !== 'string') throw Error('invalid');
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    // 非 HTTP(S) URL 可能直接包含文件内容或本地路径。
    return { route: url.protocol, exactKey: url.protocol };
  }
  url.searchParams.sort();
  const route = url.origin + url.pathname;
  return { route, exactKey: route + url.search };
}

export function readHarCompareCapture(source: string): HarCompareEntry[] {
  const parsed: unknown = JSON.parse(source);
  const log = object(object(parsed)?.log);
  if (!Array.isArray(log?.entries)) throw Error('invalid');

  return (log.entries as unknown[]).map((value) => {
    const entry = object(value);
    const request = object(entry?.request);
    const response = object(entry?.response);
    const method = request?.method;
    const status = response?.status;
    if (
      typeof method !== 'string' ||
      !/^[a-z]+$/i.test(method) ||
      typeof status !== 'number' ||
      !Number.isInteger(status) ||
      status < 0
    ) {
      throw Error('invalid');
    }
    const startedAt =
      typeof entry?.startedDateTime === 'string'
        ? Date.parse(entry.startedDateTime)
        : NaN;
    return {
      method: method.toUpperCase(),
      ...address(request?.url),
      startedAt: Number.isFinite(startedAt) ? startedAt : null,
      duration: measure(entry?.time),
      status,
      // 缓存命中的 0 字节是有效值。HAR 的 -1 表示未知。
      bytes:
        measure(response?._transferSize) ??
        measure(response?.bodySize) ??
        measure(object(response?.content)?.size),
    };
  });
}

export function compareHarCaptures(
  before: HarCompareEntry[],
  after: HarCompareEntry[],
  ignoreQuery: boolean,
): HarCompareRow[] {
  function group(entries: HarCompareEntry[]) {
    const groups = new Map<string, HarCompareEntry[]>();
    for (const entry of entries) {
      const key = `${entry.method} ${ignoreQuery ? entry.route : entry.exactKey}`;
      const groupEntries = groups.get(key);
      if (groupEntries) groupEntries.push(entry);
      else groups.set(key, [entry]);
    }
    // 同一请求出现多次时按开始时间配对。时间缺失时按文件中的顺序处理。
    for (const groupEntries of groups.values()) {
      if (groupEntries.every((entry) => entry.startedAt !== null)) {
        groupEntries.sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
      }
    }
    return groups;
  }

  const baseline = group(before);
  const current = group(after);
  const keys = new Set([...baseline.keys(), ...current.keys()]);
  const rows: HarCompareRow[] = [];
  for (const key of keys) {
    const previous = baseline.get(key) ?? [];
    const next = current.get(key) ?? [];
    const count = Math.max(previous.length, next.length);
    for (let index = 0; index < count; index++) {
      const before = previous[index] ?? null;
      const after = next[index] ?? null;
      const kind = !before
        ? 'added'
        : !after
          ? 'removed'
          : before.status !== after.status ||
              before.duration !== after.duration ||
              before.bytes !== after.bytes
            ? 'changed'
            : 'unchanged';

      rows.push({ before, after, kind });
    }
  }
  return rows;
}

export function summarizeHarCapture(entries: HarCompareEntry[]) {
  let failureCount = 0;
  let bytes = 0;
  let unknownBytes = 0;
  for (const entry of entries) {
    if (entry.status === 0 || entry.status >= 400) failureCount++;
    if (entry.bytes === null) unknownBytes++;
    else bytes += entry.bytes;
  }
  return { requests: entries.length, failureCount, bytes, unknownBytes };
}
