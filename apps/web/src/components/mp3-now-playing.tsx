import type { Track } from '../lib/mp3-player';
import type { TrackInfo } from '../workers/mp3-info.worker';
import { formatMediaBytes } from '../lib/media-tools';
import { useEffect, useState } from 'react';
import { Music2 } from 'lucide-react';

export function RecordArt() {
  return (
    <div
      aria-hidden="true"
      className="grid size-20 shrink-0 place-items-center rounded-full bg-radial from-foreground/70 to-foreground shadow-md dark:from-muted dark:to-background dark:ring-1 dark:ring-border"
    >
      <div className="grid size-16 place-items-center rounded-full border border-background/20 ring-1 ring-background/10 ring-offset-4 ring-offset-transparent dark:border-foreground/20">
        <div className="grid size-12 place-items-center rounded-full border border-background/15 dark:border-foreground/15">
          <div className="grid size-9 place-items-center rounded-full bg-chart-2 text-background">
            <Music2 className="h-5 w-5" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function NowPlaying({ track }: { track: Track }) {
  const [info, setInfo] = useState<{
    title: string;
    subtitle: string;
    url: string | null;
  } | null>(null);
  useEffect(() => {
    if (typeof Worker === 'undefined') return;
    let url: string | null = null;
    const worker = new Worker(
      new URL('../workers/mp3-info.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = ({ data }: MessageEvent<TrackInfo | null>) => {
      worker.terminate();
      if (!data) return;
      if (data.cover) url = URL.createObjectURL(data.cover);
      setInfo({ title: data.title, subtitle: data.subtitle, url });
    };
    worker.onerror = () => worker.terminate();
    worker.postMessage(track.file);
    return () => {
      worker.terminate();
      if (url) URL.revokeObjectURL(url);
    };
  }, [track.file]);

  const title = info?.title || track.name.replace(/\.[^.]+$/, '');
  return (
    <div className="flex min-w-0 flex-1 items-center gap-4">
      {info?.url ? (
        <img
          className="size-20 rounded-lg object-cover shadow-sm"
          src={info.url}
          alt=""
        />
      ) : (
        <RecordArt />
      )}
      <div className="min-w-0 space-y-1" aria-live="polite">
        <h2 className="truncate text-lg font-semibold" title={title}>
          {title}
        </h2>
        {info?.subtitle && (
          <p className="truncate text-sm" title={info.subtitle}>
            {info.subtitle}
          </p>
        )}
        <p
          className="truncate text-xs text-muted-foreground"
          title={track.path}
        >
          {track.name} · {formatMediaBytes(track.size)}
        </p>
      </div>
    </div>
  );
}
