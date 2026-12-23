// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatMediaBytes } from '../lib/media-tools';
import { runNcmBatch } from '../lib/ncm-batch';
import { Route } from '../routes/ncm';

vi.mock('../lib/ncm-batch', () => ({ runNcmBatch: vi.fn(async () => {}) }));
vi.mock('../lib/media-tools', () => ({ formatMediaBytes: vi.fn(String) }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, counts: { success: number; failed: number }) =>
      key === 'ncm.summary'
        ? `ok ${counts.success} failed ${counts.failed}`
        : key,
  }),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function selectBatch() {
  const frames = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (frame: number) =>
    frames.delete(frame),
  );
  const createObjectURL = vi.fn((file: File) => 'blob:' + file.name);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }),
  );
  const Page = Route.options.component as ComponentType;
  const { container } = render(<Page />);
  const files = Array.from({ length: 41 }, (_, i) => new File([], i + '.ncm'));
  fireEvent.change(container.querySelector('input')!, { target: { files } });
  const [, signal, report, ready] = vi.mocked(runNcmBatch).mock.calls[0];
  function draw() {
    const callbacks = [...frames.values()];
    frames.clear();
    act(() => callbacks.forEach((callback) => callback(0)));
  }
  return {
    signal,
    report,
    ready,
    frames,
    draw,
    createObjectURL,
    revokeObjectURL,
  };
}

it('coalesces progress and only redraws changed visible rows', () => {
  const { report, frames, draw, signal } = selectBatch();
  vi.mocked(formatMediaBytes).mockClear();
  for (let percent = 1; percent <= 100; percent++) {
    act(() => report({ type: 'progress', index: 0, percent }));
  }
  draw();
  expect(screen.getByText('100%')).toBeTruthy();
  expect(formatMediaBytes).toHaveBeenCalledTimes(1);
  act(() => report({ type: 'progress', index: 40, percent: 65 }));
  expect(frames.size).toBe(0);
  fireEvent.click(screen.getByText('ncm.next'));
  expect(screen.getByText('65%')).toBeTruthy();
  act(() => report({ type: 'progress', index: 40, percent: 90 }));
  fireEvent.click(screen.getByText('ncm.cancel'));
  expect(signal.aborted).toBe(true);
  expect(frames.size).toBe(0);
});

it('flushes results on completion and limits download URLs to the current page and ZIP', () => {
  const { report, ready, createObjectURL, revokeObjectURL } = selectBatch();
  const pack = vi.fn();
  act(() => {
    for (const index of [40, 0]) {
      const name = index + '.mp3';
      report({ type: 'track', index, name, file: new File([], name) });
    }
    for (let index = 1; index < 40; index++) {
      report({ type: 'failed', index, reason: 'invalid' });
    }
    ready(pack);
  });
  expect(screen.getByText('ok 2 failed 39')).toBeTruthy();
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByText('ncm.next'));
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:0.mp3');
  expect(screen.getByRole('link').getAttribute('download')).toBe('40.mp3');
  fireEvent.click(screen.getByText('ncm.pack'));
  expect(pack).toHaveBeenCalledOnce();
  expect(pack).toHaveBeenCalledWith([
    expect.objectContaining({ name: '0.mp3' }),
    expect.objectContaining({ name: '40.mp3' }),
  ]);
  act(() => report({ type: 'zip', file: new File([], 'batch.zip') }));
  expect(screen.getByText('ncm.downloadZip').getAttribute('href')).toBe(
    'blob:batch.zip',
  );
  fireEvent.click(screen.getByText('ncm.clear'));
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:40.mp3');
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:batch.zip');
});

it('keeps completed downloads and stops pending rows if the worker fails before the next frame', () => {
  const { report, frames } = selectBatch();
  act(() => {
    report({
      type: 'track',
      index: 0,
      name: 'first.mp3',
      file: new File([], 'first.mp3'),
    });
    report({ type: 'progress', index: 1, percent: 25 });
    report({ type: 'error', reason: 'workerFailed' });
  });
  expect(frames.size).toBe(0);
  expect(screen.getByText('ok 1 failed 0')).toBeTruthy();
  expect(screen.getByRole('link').getAttribute('href')).toBe('blob:first.mp3');
  expect(screen.getAllByText('ncm.stopped')).toHaveLength(39);
  expect(screen.getByRole('alert').textContent).toBe('ncm.workerFailed');
});
