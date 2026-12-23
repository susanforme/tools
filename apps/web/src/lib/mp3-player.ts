import type { DroppedFile } from '../components/file-dropzone';
import { db, type RecentSong } from './db';

export const MODES = ['order', 'loop', 'one', 'shuffle'] as const;
export type Mode = (typeof MODES)[number];
export type Song = Omit<RecentSong, 'playedAt' | 'cached'>;
export type Track = Song & { file: File };
export const AUDIO_ACCEPT =
  'audio/*,.mp3,.wav,.flac,.ogg,.oga,.opus,.aac,.m4a,.m4b,.weba';
export const HISTORY_LIMIT = 20;
export const CACHE_MIB = 100;
const CACHE_BYTES = CACHE_MIB * 1024 ** 2;
const EXTENSIONS = new Set(AUDIO_ACCEPT.split(',').slice(1));

export function collectTracks(files: DroppedFile[], queue: Track[]): Track[] {
  const ids = new Set(queue.map((track) => track.id));
  const tracks: Track[] = [];
  for (const { file, path } of files) {
    const { name } = file;
    const extension = name.slice(name.lastIndexOf('.')).toLowerCase();
    if (!EXTENSIONS.has(extension) && !file.type.startsWith('audio/')) continue;
    const { size, lastModified } = file;
    if (!size) continue;
    const id = JSON.stringify([path, size, lastModified]);
    if (ids.has(id)) continue;
    ids.add(id);
    tracks.push({ id, name, size, lastModified, path, file });
  }
  // 文件夹枚举顺序因系统而异，按曲号自然排序，单独选曲保留选择顺序。
  if (tracks.some(({ path, name }) => path !== name)) {
    const collator = new Intl.Collator(undefined, { numeric: true });
    tracks.sort((a, b) => collator.compare(a.path, b.path));
  }
  return tracks;
}

export function nextIndex(
  index: number,
  length: number,
  mode: Mode,
  action: 'prev' | 'next' | 'ended',
): number | null {
  if (length === 0) return null;
  if (action === 'prev') return (index + length - 1) % length;
  if (action === 'ended') {
    if (mode === 'order' && index === length - 1) return null;
    if (mode === 'one') return index;
  }
  if (mode === 'shuffle' && length > 1) {
    return (index + 1 + Math.floor(Math.random() * (length - 1))) % length;
  }
  return (index + 1) % length;
}

export function recentPlan(
  previous: RecentSong[],
  song: Song,
  playedAt: number,
  cacheAudio = true,
): RecentSong[] {
  const latest = {
    ...song,
    playedAt,
    cached: cacheAudio && song.size <= CACHE_BYTES,
  };
  let remaining = CACHE_BYTES;
  return [latest, ...previous.filter(({ id }) => id !== song.id)]
    .slice(0, HISTORY_LIMIT)
    .map((row) => {
      if (!row.cached) return row;
      if (row.size > remaining) return { ...row, cached: false };
      remaining -= row.size;
      return row;
    });
}

export function readRecent(): Promise<RecentSong[]> {
  return db.mp3Recent.orderBy('playedAt').reverse().toArray();
}

async function saveRecent(
  { file, ...song }: Track,
  cacheAudio: boolean,
): Promise<void> {
  await db.transaction('rw', db.mp3Recent, db.mp3Files, async () => {
    const previous = await readRecent();
    const rows = recentPlan(previous, song, Date.now(), cacheAudio);
    const kept = new Map(rows.map((row) => [row.id, row]));
    const expired = previous.filter(
      (row) => row.cached && !kept.get(row.id)?.cached,
    );
    if (expired.length)
      await db.mp3Files.bulkDelete(expired.map((row) => row.id));
    if (
      rows[0].cached &&
      !previous.some((row) => row.id === song.id && row.cached)
    ) {
      await db.mp3Files.put({ id: song.id, file });
    }
    for (const row of previous) {
      if (!kept.has(row.id)) await db.mp3Recent.delete(row.id);
    }
    // 只写入新记录和缓存状态发生变化的记录。
    const changed = rows
      .slice(1)
      .filter((row) => expired.some(({ id }) => id === row.id));
    await db.mp3Recent.bulkPut([rows[0], ...changed]);
  });
}

export async function rememberTrack(track: Track): Promise<void> {
  try {
    await saveRecent(track, true);
  } catch (error) {
    // 音频缓存写入超额时，回退为可重新关联原文件的播放记录。
    if ((error as Error).name !== 'QuotaExceededError') throw error;
    await saveRecent(track, false);
  }
}

export async function removeRecent(id?: string): Promise<void> {
  await db.transaction('rw', db.mp3Recent, db.mp3Files, async () => {
    if (id) {
      await db.mp3Recent.delete(id);
      await db.mp3Files.delete(id);
    } else {
      await db.mp3Recent.clear();
      await db.mp3Files.clear();
    }
  });
}
