import { describe, expect, it } from 'vitest';
import {
  collectTracks,
  nextIndex,
  recentPlan,
  HISTORY_LIMIT,
  type Song,
} from './mp3-player';

function song(id: string, mib = 1): Song {
  return {
    id,
    name: id + '.mp3',
    path: id + '.mp3',
    size: mib * 1024 ** 2,
    lastModified: 123,
  };
}

describe('本地播放列表', () => {
  it('按相对路径去重，跳过空文件和非音频，保留不同目录的同名文件', () => {
    const file = new File(['audio'], 'SONG.MP3');
    const a = { file, path: 'a/SONG.MP3' };
    const b = { file, path: 'b/SONG.MP3' };
    const tracks = collectTracks(
      [
        b,
        a,
        a,
        { file: new File(['text'], 'a.txt'), path: 'a.txt' },
        { file: new File([], 'empty.mp3'), path: 'empty.mp3' },
      ],
      [],
    );
    expect(tracks.map((item) => item.path)).toEqual([a.path, b.path]);
    expect(collectTracks([a, b], tracks)).toEqual([]);
  });
  it('文件夹按曲号排序，手动添加保留选择顺序', () => {
    const files = ['10.mp3', '2.mp3'].map((name) => ({
      file: new File(['audio'], name),
      path: name,
    }));
    expect(collectTracks(files, []).map(({ name }) => name)).toEqual([
      '10.mp3',
      '2.mp3',
    ]);
    const folder = files.map(({ file, path }) => ({
      file,
      path: 'album/' + path,
    }));
    expect(collectTracks(folder, []).map(({ name }) => name)).toEqual([
      '2.mp3',
      '10.mp3',
    ]);
  });
  it('播放结束遵守播放模式，手动切歌可跳出单曲循环', () => {
    expect(nextIndex(0, 0, 'order', 'next')).toBeNull();
    expect(nextIndex(0, 2, 'order', 'ended')).toBe(1);
    expect(nextIndex(1, 2, 'order', 'ended')).toBeNull();
    expect(nextIndex(1, 2, 'loop', 'ended')).toBe(0);
    expect(nextIndex(1, 2, 'one', 'ended')).toBe(1);
    expect(nextIndex(1, 2, 'one', 'next')).toBe(0);
    expect(nextIndex(0, 2, 'order', 'prev')).toBe(1);
    expect(nextIndex(0, 2, 'shuffle', 'ended')).toBe(1);
    expect(nextIndex(0, 1, 'shuffle', 'ended')).toBe(0);
  });
});

describe('最近播放', () => {
  it('重播置顶，限制条数，超出总容量后仅保留文件信息', () => {
    const previous = Array.from({ length: HISTORY_LIMIT }, (_, i) => ({
      ...song(String(i), 5),
      cached: true,
      playedAt: 100 - i,
    }));
    const replay = recentPlan(previous, song('10', 5), 101);
    expect(replay[0]?.id).toBe('10');
    expect(replay.filter(({ id }) => id === '10')).toHaveLength(1);
    const next = recentPlan(replay, song('new', 95), 102);
    expect(next).toHaveLength(HISTORY_LIMIT);
    expect(next.filter(({ cached }) => cached).map(({ id }) => id)).toEqual([
      'new',
      '10',
    ]);
    expect(next.at(-1)?.id).toBe('18');
    const large = recentPlan(next, song('large', 101), 103);
    expect(large[0]?.cached).toBe(false);
    expect(large[1]?.cached).toBe(true);
    expect(recentPlan(next, song('no-space'), 104, false)[0]?.cached).toBe(
      false,
    );
  });
});
