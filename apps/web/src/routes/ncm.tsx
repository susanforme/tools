import { FileDropzone } from '../components/file-dropzone';
import { Button } from '../components/ui/button';
import { runNcmBatch, type PackNcm } from '../lib/ncm-batch';
import { formatMediaBytes } from '../lib/media-tools';
import type { NcmResponse } from '../workers/ncm.worker';
import { createFileRoute } from '@tanstack/react-router';
import { Download, Files, LoaderCircle } from 'lucide-react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export const Route = createFileRoute('/ncm')({ component: NcmPage });

type RowState = Extract<NcmResponse, { index: number }>;
type BatchState = {
  page: number;
  rows: RowState[];
  success: number;
  failed: number;
};
const PAGE_SIZE = 40;

function emptyBatch(): BatchState {
  return { page: 0, rows: [], success: 0, failed: 0 };
}

// 只为当前挂载的下载链接创建 URL，翻页或清空时释放。
function useDownloadRef(file: File | null) {
  return useCallback(
    (anchor: HTMLAnchorElement | null) => {
      if (!anchor || !file) return;
      const url = URL.createObjectURL(file);
      anchor.href = url;
      return () => URL.revokeObjectURL(url);
    },
    [file],
  );
}

const TrackRow = memo(function TrackRow({
  file,
  state,
  stopped,
}: {
  file: File;
  state: RowState | null;
  stopped: boolean;
}) {
  const { t } = useTranslation();
  const download = useDownloadRef(state?.type === 'track' ? state.file : null);
  return (
    <li className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
      <div className="min-w-0">
        <p className="break-all font-medium">{file.name}</p>
        <span className="text-muted-foreground">
          {formatMediaBytes(file.size)}
        </span>
      </div>
      {state?.type === 'track' ? (
        <Button asChild size="sm" variant="outline">
          <a ref={download} download={state.name}>
            <Download />
            {t('ncm.download', {
              ext: state.name.split('.').pop()?.toUpperCase(),
            })}
          </a>
        </Button>
      ) : state?.type === 'failed' ? (
        <span className="text-destructive">{t('ncm.' + state.reason)}</span>
      ) : (
        <span className="shrink-0 text-muted-foreground">
          {stopped
            ? t('ncm.stopped')
            : state
              ? state.percent + '%'
              : t('ncm.waiting')}
        </span>
      )}
    </li>
  );
});

function Batch({ files, clear }: { files: File[]; clear: () => void }) {
  const { t } = useTranslation();
  const batch = useRef<BatchState>(emptyBatch());
  const [{ page, rows, success, failed }, setView] = useState(emptyBatch);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState('');
  const [packing, setPacking] = useState(false);
  const [archive, setArchive] = useState<File | null>(null);
  const archiveRef = useDownloadRef(archive);
  const pack = useRef<PackNcm | null>(null);

  // 全量状态按索引更新，React 每次只接收当前页的快照。
  const showPage = useCallback((page: number) => {
    const state = batch.current;
    state.page = page;
    const start = page * PAGE_SIZE;
    setView({ ...state, rows: state.rows.slice(start, start + PAGE_SIZE) });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const state = batch.current;
    let frame: number | null = null;

    function flush() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      showPage(state.page);
    }

    function schedule() {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        showPage(state.page);
      });
    }

    void runNcmBatch(
      files,
      controller.signal,
      (data) => {
        if (controller.signal.aborted) return;
        switch (data.type) {
          case 'progress':
          case 'track':
          case 'failed':
            state.rows[data.index] = data;
            if (data.type === 'track') state.success++;
            if (data.type === 'failed') state.failed++;
            if (
              data.type !== 'progress' ||
              Math.floor(data.index / PAGE_SIZE) === state.page
            )
              schedule();
            break;
          case 'zip':
            pack.current = null;
            setArchive(data.file);
            setPacking(false);
            break;
          case 'error':
            if (data.reason === 'workerFailed') {
              flush();
              pack.current = null;
              setFinished(true);
            }
            setError(data.reason);
            setPacking(false);
            break;
        }
      },
      (createZip) => {
        if (controller.signal.aborted) return;
        flush();
        pack.current = createZip;
        setFinished(true);
      },
    ).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      flush();
      const message = (cause as Error).message;
      setError(message === 'unsupported' ? message : 'ioError');
      pack.current = null;
      setPacking(false);
      setFinished(true);
    });
    return () => {
      controller.abort();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [files, showPage]);

  const pages = Math.ceil(files.length / PAGE_SIZE);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <p className="mr-auto text-sm" aria-live="polite">
          {t('ncm.summary', {
            total: files.length,
            success,
            failed,
          })}
        </p>
        {finished &&
          success > 1 &&
          (archive ? (
            <Button asChild size="sm">
              <a download="ncm-audio.zip" ref={archiveRef}>
                <Download />
                {t('ncm.downloadZip')}
              </a>
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={packing || !pack.current}
              onClick={() => {
                setError('');
                setPacking(true);
                pack.current?.(
                  batch.current.rows.filter((row) => row.type === 'track'),
                );
              }}
            >
              {packing && <LoaderCircle className="animate-spin" />}
              {t(packing ? 'ncm.packing' : 'ncm.pack')}
            </Button>
          ))}
        <Button size="sm" variant="outline" onClick={clear}>
          {t(finished && !packing ? 'ncm.clear' : 'ncm.cancel')}
        </Button>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t('ncm.' + error)}
        </p>
      )}
      <ul className="divide-y rounded-md border">
        {files
          .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
          .map((file, i) => (
            <TrackRow
              key={page * PAGE_SIZE + i}
              file={file}
              state={rows[i] ?? null}
              stopped={finished && (!rows[i] || rows[i].type === 'progress')}
            />
          ))}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm">
          <Button
            size="sm"
            variant="outline"
            disabled={page === 0}
            onClick={() => showPage(page - 1)}
          >
            {t('ncm.prev')}
          </Button>
          {page + 1} / {pages}
          <Button
            size="sm"
            variant="outline"
            disabled={page + 1 === pages}
            onClick={() => showPage(page + 1)}
          >
            {t('ncm.next')}
          </Button>
        </div>
      )}
    </>
  );
}

function NcmPage() {
  const { t } = useTranslation();
  const [files, setFiles] = useState<File[]>([]);
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold">{t('ncm.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('ncm.desc')}</p>
      </div>
      {files.length ? (
        <Batch files={files} clear={() => setFiles([])} />
      ) : (
        <FileDropzone
          accept=".ncm"
          multiple
          onFiles={(items) => setFiles(items.map(({ file }) => file))}
          className="flex flex-col items-center gap-3 rounded-lg p-10 text-sm focus-within:ring-2 focus-within:ring-ring"
        >
          <Files className="h-8 w-8 text-muted-foreground" />
          {t('ncm.select')}
        </FileDropzone>
      )}
    </div>
  );
}
