// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { rememberTrack } from '../lib/mp3-player';
import { Route } from '../routes/mp3';

vi.mock('@/hooks/useQueryParams', () => ({
  StringParam: {},
  useQueryParams: () => [{}, vi.fn()],
}));
vi.mock('dexie-react-hooks', () => ({ useLiveQuery: () => [] }));
vi.mock('../lib/mp3-player', async (original) => ({
  ...(await original<typeof import('../lib/mp3-player')>()),
  rememberTrack: vi.fn(async () => {}),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: { name?: string }) =>
      [key, params?.name].filter(Boolean).join(' '),
  }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function setup(count: number) {
  const createObjectURL = vi.fn((file: File) => 'blob:' + file.name);
  const revokeObjectURL = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, { createObjectURL, revokeObjectURL }),
  );
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  const Page = Route.options.component as ComponentType;
  const { container, unmount } = render(<Page />);
  const files = Array.from(
    { length: count },
    (_, i) => new File(['audio'], i + '.mp3'),
  );
  fireEvent.change(container.querySelector('input[accept]')!, {
    target: { files },
  });
  return {
    audio: container.querySelector('audio')!,
    createObjectURL,
    revokeObjectURL,
    play,
    unmount,
  };
}

it('千首文件只装载当前音源并分页；搜索后选曲、切歌和卸载释放旧地址', () => {
  const { audio, createObjectURL, revokeObjectURL, unmount } = setup(1000);
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  expect(screen.getAllByRole('listitem')).toHaveLength(40);
  expect(rememberTrack).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: '998.mp3' },
  });
  fireEvent.click(screen.getByLabelText('mp3.play 998.mp3'));
  expect(audio.src).toBe('blob:998.mp3');
  expect(revokeObjectURL).toHaveBeenCalledWith('blob:0.mp3');
  fireEvent.playing(audio);
  fireEvent.playing(audio);
  expect(rememberTrack).toHaveBeenCalledTimes(1);
  fireEvent.ended(audio);
  expect(audio.src).toBe('blob:999.mp3');
  fireEvent.ended(audio);
  expect(createObjectURL).toHaveBeenCalledTimes(3);
  unmount();
  expect(revokeObjectURL.mock.calls.flat()).toEqual([
    'blob:0.mp3',
    'blob:998.mp3',
    'blob:999.mp3',
  ]);
});

it('移动曲目保留当前音源，移除播放中的曲目后接续播放，清空列表停止播放', () => {
  const { audio, createObjectURL, revokeObjectURL, play } = setup(3);
  fireEvent.playing(audio);
  fireEvent.click(screen.getByLabelText('mp3.down 0.mp3'));
  expect(createObjectURL).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByLabelText('mp3.remove 0.mp3'));
  expect(audio.src).toBe('blob:2.mp3');
  expect(play).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByText('mp3.clear'));
  expect(audio.hasAttribute('src')).toBe(false);
  expect(revokeObjectURL).toHaveBeenCalledTimes(2);
});
