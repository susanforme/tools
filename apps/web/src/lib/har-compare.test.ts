import { describe, expect, it } from 'vitest';
import {
  compareHarCaptures,
  readHarCompareCapture,
  summarizeHarCapture,
} from './har-compare';

function capture(
  entries: {
    url: string;
    second?: number;
    status?: number;
    time?: number;
    bytes?: number;
  }[],
) {
  return readHarCompareCapture(
    JSON.stringify({
      log: {
        entries: entries.map(
          ({ url, second = 0, status = 200, time = 25, bytes }) => ({
            startedDateTime: new Date(
              Date.UTC(2026, 0, 1, 0, 0, second),
            ).toISOString(),
            time,
            request: {
              method: 'GET',
              url,
              headers: [{ name: 'Authorization', value: 'EXAMPLE' }],
            },
            response: { status, _transferSize: bytes, content: {} },
          }),
        ),
      },
    }),
  );
}

describe('HAR comparison', () => {
  it('pairs repeated requests chronologically, preserves cached zero bytes, and tracks additions and removals', () => {
    const before = capture([
      { url: 'https://example.com/a', second: 20, status: 404 },
      { url: 'https://example.com/a', second: 10, bytes: 0 },
      { url: 'https://example.com/removed', bytes: 12 },
    ]);
    const after = capture([
      { url: 'https://example.com/a', second: 10, bytes: 0 },
      { url: 'https://example.com/a', second: 25, status: 200, time: 50 },
      { url: 'https://example.com/added', bytes: 4 },
    ]);
    const rows = compareHarCaptures(before, after, false);
    expect(rows.map(({ kind }) => kind)).toEqual([
      'unchanged',
      'changed',
      'removed',
      'added',
    ]);
    expect(rows[1]).toMatchObject({
      before: { status: 404, duration: 25 },
      after: { status: 200, duration: 50 },
    });
    expect(summarizeHarCapture(before)).toEqual({
      requests: 3,
      failureCount: 1,
      bytes: 12,
      unknownBytes: 1,
    });
  });

  it('normalizes query ordering and can compare the same path with different query values', () => {
    const [first, second, third] = [
      capture([{ url: 'https://user:password@example.com/a?a=1&b=2#private' }]),
      capture([{ url: 'https://example.com/a?b=2&a=1' }]),
      capture([{ url: 'https://example.com/a?b=3&a=1' }]),
    ];
    expect(first[0]?.route).toBe('https://example.com/a');
    expect(JSON.stringify(first)).not.toMatch(/password|private|EXAMPLE/);
    expect(compareHarCaptures(first, second, false)[0]?.kind).toBe('unchanged');
    expect(
      compareHarCaptures(first, third, false).map(({ kind }) => kind),
    ).toEqual(['removed', 'added']);
    expect(compareHarCaptures(first, third, true)[0]?.kind).toBe('unchanged');
  });
});
