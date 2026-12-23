import { StringParam, useQueryParams } from '@/hooks/useQueryParams';
import { createFileRoute } from '@tanstack/react-router';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  FileMusic,
  FolderOpen,
  Headphones,
  History,
  ListMusic,
  LoaderCircle,
  Music2,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDropzone, type DroppedFile } from '../components/file-dropzone';
import { NowPlaying, RecordArt } from '../components/mp3-now-playing';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Input } from '../components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Tabs, TabsList, TabsTrigger } from '../components/ui/tabs';
import { db, type RecentSong } from '../lib/db';
import { formatMediaBytes } from '../lib/media-tools';
import {
  AUDIO_ACCEPT,
  CACHE_MIB,
  collectTracks,
  HISTORY_LIMIT,
  MODES,
  nextIndex,
  readRecent,
  rememberTrack,
  removeRecent,
  type Mode,
  type Track,
} from '../lib/mp3-player';

export const Route = createFileRoute('/mp3')({ component: Mp3Page });

type Tab = 'queue' | 'recent';
const PARAMS = { tab: StringParam, mode: StringParam };
const MODE_ICONS = {
  order: ListMusic,
  loop: Repeat,
  one: Repeat1,
  shuffle: Shuffle,
};
const PAGE_SIZE = 40;

function Mp3Page() {
  const { t } = useTranslation();
  const [query, setQuery] = useQueryParams<{ tab: Tab; mode: Mode }>(PARAMS);
  const tab = query.tab === 'recent' ? 'recent' : 'queue';
  const mode = MODES.find((value) => value === query.mode) ?? 'order';
  const [queue, setQueue] = useState<Track[]>([]);
  const [current, setCurrent] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const audio = useRef<HTMLAudioElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const source = useRef<string | null>(null);
  const recorded = useRef(false);
  const request = useRef(0);
  const recent = useLiveQuery(() => readRecent().catch(() => null), []);
  const indexes = useMemo(
    () => new Map(queue.map(({ id }, i) => [id, i])),
    [queue],
  );
  const index = current ? (indexes.get(current.id) ?? -1) : -1;
  const rows = tab === 'queue' ? queue : recent;
  const keyword = search.trim().toLowerCase();
  const matches = useMemo(
    () =>
      keyword
        ? rows?.filter((row) => row.path.toLowerCase().includes(keyword))
        : rows,
    [rows, keyword],
  );
  const pages = Math.ceil((matches?.length ?? 0) / PAGE_SIZE);
  const offset = Math.max(0, Math.min(page, pages - 1)) * PAGE_SIZE;

  useEffect(() => {
    const player = audio.current!;
    return () => {
      request.current++;
      player.pause();
      player.removeAttribute('src');
      player.load();
      if (source.current) URL.revokeObjectURL(source.current);
    };
  }, []);

  function cancelPending() {
    request.current++;
    setPending(null);
  }

  function play() {
    const url = source.current;
    setError(null);
    void audio.current!.play().catch((cause: unknown) => {
      if (url !== source.current || (cause as Error).name === 'AbortError')
        return;
      setError(
        t(
          (cause as Error).name === 'NotAllowedError'
            ? 'mp3.manual'
            : 'mp3.failed',
        ),
      );
    });
  }

  function select(track: Track | null, autoplay: boolean) {
    cancelPending();
    setError(null);
    const player = audio.current!;
    if (track !== current) {
      player.pause();
      setPlaying(false);
      recorded.current = false;
      const previous = source.current;
      source.current = track ? URL.createObjectURL(track.file) : null;
      if (source.current) player.src = source.current;
      else {
        player.removeAttribute('src');
        player.load();
      }
      if (previous) URL.revokeObjectURL(previous);
      setCurrent(track);
    } else if (track) {
      player.currentTime = 0;
    }
    if (track && autoplay) play();
  }

  function step(action: 'prev' | 'next' | 'ended') {
    const next = nextIndex(index, queue.length, mode, action);
    if (next === null) return;
    select(queue[next], true);
    if (tab === 'queue' && !keyword) setPage(Math.floor(next / PAGE_SIZE));
  }

  function changeTab(value: Tab) {
    setSearch('');
    setPage(0);
    if (tab !== value) setQuery({ tab: value });
  }

  function add(files: DroppedFile[]) {
    cancelPending();
    const tracks = collectTracks(files, queue);
    if (!tracks.length) {
      setError(t('mp3.noNew'));
      return;
    }
    setError(null);
    if (!current) select(tracks[0], false);
    setQueue([...queue, ...tracks]);
    changeTab('queue');
    setPage(Math.floor(queue.length / PAGE_SIZE));
  }

  function remove(track: Track) {
    const next = queue.filter((item) => item !== track);
    if (track === current) select(next[index] ?? next.at(-1) ?? null, playing);
    setQueue(next);
  }

  function move(i: number, delta: number) {
    const next = queue.slice();
    [next[i], next[i + delta]] = [next[i + delta], next[i]];
    setQueue(next);
    setPage(Math.floor((i + delta) / PAGE_SIZE));
  }

  function onPlaying() {
    if (!current) return;
    setPlaying(true);
    setError(null);
    // 拖动进度、暂停后恢复均会再触发 playing。
    if (recorded.current) return;
    recorded.current = true;
    void rememberTrack(current).catch(() => setError(t('mp3.storageError')));
  }

  function choose(track: Track) {
    cancelPending();
    if (track !== current) select(track, true);
    else if (playing) audio.current!.pause();
    else play();
  }

  function enqueue(row: RecentSong, file: File) {
    const { id, name, path, size, lastModified } = row;
    if (
      file.name !== name ||
      file.size !== size ||
      file.lastModified !== lastModified
    ) {
      setError(t('mp3.mismatch'));
      return;
    }
    const track = { id, name, path, size, lastModified, file };
    setQueue((prev) => [...prev, track]);
    select(track, true);
  }

  async function replay(row: RecentSong) {
    const token = ++request.current;
    setPending(row.id);
    setError(null);
    try {
      const entry = await db.mp3Files.get(row.id);
      if (token !== request.current) return;
      if (entry) enqueue(row, entry.file);
      else setError(t('mp3.missing'));
    } catch {
      if (token === request.current) setError(t('mp3.missing'));
    } finally {
      if (token === request.current) setPending(null);
    }
  }

  function forget(id?: string) {
    cancelPending();
    setError(null);
    void removeRecent(id).catch(() => setError(t('mp3.storageError')));
  }

  return (
    <div className="mx-auto max-w-4xl space-y-5 px-4 py-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <Headphones className="h-5 w-5 text-chart-2" />
          {t('mp3.title')}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => folder.current?.click()}
          >
            <FolderOpen />
            {t('mp3.folder')}
          </Button>
          <Input
            hidden
            type="file"
            multiple
            ref={(node) => {
              folder.current = node;
              if (node) node.webkitdirectory = true;
            }}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? [], (file) => ({
                file,
                path: file.webkitRelativePath || file.name,
              }));
              if (files.length) add(files);
              e.target.value = '';
            }}
          />
          {current && (
            <FileDropzone
              accept={AUDIO_ACCEPT}
              multiple
              onFiles={add}
              className="flex h-8 items-center gap-2 rounded-md border px-3 text-sm font-medium focus-within:ring-2 focus-within:ring-ring"
            >
              <FileMusic className="h-4 w-4" />
              {t('mp3.add')}
            </FileDropzone>
          )}
        </div>
      </div>
      {!current && (
        <FileDropzone
          accept={AUDIO_ACCEPT}
          multiple
          onFiles={add}
          className="flex min-h-60 flex-col items-center justify-center gap-3 rounded-xl bg-muted/25 p-6 text-center focus-within:ring-2 focus-within:ring-ring"
        >
          <RecordArt />
          <span className="font-medium">{t('mp3.drop')}</span>
          <span className="text-sm text-muted-foreground">
            MP3 · M4A · FLAC · WAV · OGG · AAC
          </span>
        </FileDropzone>
      )}
      <Card className={current ? 'gap-4 p-4 md:p-5' : 'hidden'}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          {current && <NowPlaying key={current.id} track={current} />}
          <div className="flex w-full items-center justify-between gap-2 md:w-auto">
            <Select
              value={mode}
              onValueChange={(value) => setQuery({ mode: value as Mode })}
            >
              <SelectTrigger size="sm" aria-label={t('mp3.mode')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODES.map((value) => {
                  const Icon = MODE_ICONS[value];
                  return (
                    <SelectItem key={value} value={value}>
                      <Icon />
                      {t('mp3.' + value)}
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('mp3.prev')}
                title={t('mp3.prev')}
                onClick={() => step('prev')}
              >
                <SkipBack />
              </Button>
              <span className="text-xs tabular-nums text-muted-foreground">
                {index + 1} / {queue.length}
              </span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={t('mp3.next')}
                title={t('mp3.next')}
                onClick={() => step('next')}
              >
                <SkipForward />
              </Button>
            </div>
          </div>
        </div>
        <audio
          ref={audio}
          controls
          preload="metadata"
          className="w-full dark:scheme-dark"
          onPlaying={onPlaying}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            step('ended');
          }}
          onError={() => {
            if (source.current && audio.current?.error) {
              setPlaying(false);
              setError(t('mp3.failed'));
            }
          }}
        />
      </Card>
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={tab} onValueChange={(value) => changeTab(value as Tab)}>
          <TabsList>
            <TabsTrigger value="queue">
              <ListMusic />
              {t('mp3.queue')} {queue.length}
            </TabsTrigger>
            <TabsTrigger value="recent">
              <History />
              {t('mp3.recent')} {recent?.length}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {!!rows?.length && (
          <div className="flex w-full items-center justify-end gap-2 md:w-auto md:flex-1">
            <Input
              type="search"
              value={search}
              aria-label={t('mp3.search')}
              placeholder={t('mp3.search')}
              className="h-8 min-w-32 md:max-w-56"
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (tab === 'recent') forget();
                else {
                  select(null, false);
                  setQueue([]);
                }
                setSearch('');
                setPage(0);
              }}
            >
              <Trash2 />
              {t(tab === 'queue' ? 'mp3.clear' : 'mp3.forget')}
            </Button>
          </div>
        )}
      </div>
      {tab === 'recent' && (
        <p className="text-xs text-muted-foreground">
          {t('mp3.limit', { count: HISTORY_LIMIT, size: CACHE_MIB })}
        </p>
      )}
      {!!matches?.length ? (
        <ul className="divide-y overflow-hidden rounded-xl border">
          {matches.slice(offset, offset + PAGE_SIZE).map((row) => {
            const i = indexes.get(row.id);
            const track = i === undefined ? null : queue[i];
            const active = current?.id === row.id;
            const needsFile = 'cached' in row && !row.cached && !track;
            const label = t(active && playing ? 'mp3.pause' : 'mp3.play', {
              name: row.name,
            });
            return (
              <li
                key={row.id}
                className={`flex items-center gap-1 px-2 py-2 md:px-3 ${active ? 'bg-chart-2/10' : 'hover:bg-muted/50'}`}
              >
                <Button
                  variant="ghost"
                  className="h-auto min-w-0 flex-1 justify-start gap-3 px-2 text-left"
                  aria-current={active ? 'true' : undefined}
                  aria-label={
                    needsFile ? t('mp3.relink', { name: row.name }) : label
                  }
                  disabled={pending === row.id}
                  asChild={needsFile}
                  onClick={() => {
                    if (track) choose(track);
                    else if ('cached' in row && !needsFile) void replay(row);
                  }}
                >
                  {needsFile ? (
                    <label className="cursor-pointer focus-within:ring-2 focus-within:ring-ring">
                      <FolderOpen />
                      <span className="truncate">{row.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {t('mp3.reselect')}
                      </span>
                      <input
                        className="sr-only"
                        type="file"
                        accept={AUDIO_ACCEPT}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) enqueue(row, file);
                          e.target.value = '';
                        }}
                      />
                    </label>
                  ) : (
                    <>
                      {pending === row.id ? (
                        <LoaderCircle className="animate-spin" />
                      ) : active && playing ? (
                        <AudioLines className="text-chart-2" />
                      ) : (
                        <Play />
                      )}
                      <span className="min-w-0">
                        <span className="block truncate" title={row.path}>
                          {row.name}
                        </span>
                        <span className="block truncate text-xs font-normal text-muted-foreground">
                          {formatMediaBytes(row.size)}
                          {'playedAt' in row
                            ? ' · ' + new Date(row.playedAt).toLocaleString()
                            : row.path !== row.name
                              ? ' · ' + row.path.slice(0, -row.name.length)
                              : ''}
                        </span>
                      </span>
                    </>
                  )}
                </Button>
                {'file' in row &&
                  i !== undefined &&
                  !keyword &&
                  queue.length > 1 && (
                    <>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={i === 0}
                        aria-label={t('mp3.up', { name: row.name })}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        disabled={i === queue.length - 1}
                        aria-label={t('mp3.down', { name: row.name })}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown />
                      </Button>
                    </>
                  )}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t('mp3.remove', { name: row.name })}
                  onClick={() => ('file' in row ? remove(row) : forget(row.id))}
                >
                  <X />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="flex items-center justify-center gap-2 rounded-xl border py-10 text-sm text-muted-foreground">
          <Music2 className="h-4 w-4" />
          {t(
            rows === null
              ? 'mp3.storageError'
              : rows === undefined
                ? 'mp3.loading'
                : keyword
                  ? 'mp3.noMatch'
                  : tab === 'recent'
                    ? 'mp3.noRecent'
                    : 'mp3.empty',
          )}
        </div>
      )}
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm">
          <Button
            size="sm"
            variant="outline"
            disabled={!offset}
            onClick={() => setPage(offset / PAGE_SIZE - 1)}
          >
            {t('mp3.prevPage')}
          </Button>
          {offset / PAGE_SIZE + 1} / {pages}
          <Button
            size="sm"
            variant="outline"
            disabled={offset / PAGE_SIZE + 1 >= pages}
            onClick={() => setPage(offset / PAGE_SIZE + 1)}
          >
            {t('mp3.nextPage')}
          </Button>
        </div>
      )}
    </div>
  );
}
