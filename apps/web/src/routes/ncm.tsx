import { FileDropzone } from '../components/file-dropzone';
import { Button } from '../components/ui/button';
import { runNcmBatch } from '../lib/ncm-batch';
import { formatMediaBytes } from '../lib/media-tools';
import { createFileRoute } from '@tanstack/react-router';
import { Download, Files, LoaderCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export const Route = createFileRoute('/ncm')({ component: NcmPage });

type Result = { name: string; url: string } | { error: string };
const PAGE_SIZE = 40;

function Batch({ files, clear }: { files: File[]; clear: () => void }) {
  const { t } = useTranslation();
  const [results, setResults] = useState<Record<number, Result>>({});
  const [progress, setProgress] = useState<Record<number, number>>({});
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState('');
  const [packing, setPacking] = useState(false);
  const [archive, setArchive] = useState('');
  const [page, setPage] = useState(0);
  const pack = useRef<(() => void) | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const urls: string[] = [];
    function link(file: File): string {
      const url = URL.createObjectURL(file);
      urls.push(url);
      return url;
    }

    void runNcmBatch(
      files,
      controller.signal,
      (data) => {
        switch (data.type) {
          case 'progress':
            setProgress((prev) => ({ ...prev, [data.index]: data.percent }));
            break;
          case 'track': {
            const result = { name: data.name, url: link(data.file) };
            setResults((prev) => ({ ...prev, [data.index]: result }));
            break;
          }
          case 'failed':
            setResults((prev) => ({
              ...prev,
              [data.index]: { error: data.reason },
            }));
            break;
          case 'zip':
            setArchive(link(data.file));
            setPacking(false);
            break;
          case 'error':
            if (data.reason === 'workerFailed') {
              pack.current = null;
              setFinished(true);
            }
            setError(data.reason);
            setPacking(false);
            break;
        }
      },
      (createZip) => {
        pack.current = createZip;
        setFinished(true);
      },
    ).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      const message = (cause as Error).message;
      setError(message === 'unsupported' ? message : 'ioError');
      pack.current = null;
      setPacking(false);
      setFinished(true);
    });
    return () => {
      controller.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [files]);

  const completed = Object.values(results);
  const success = completed.filter((r) => 'url' in r).length;
  const pages = Math.ceil(files.length / PAGE_SIZE);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <p className="mr-auto text-sm" aria-live="polite">
          {t('ncm.summary', {
            total: files.length,
            success,
            failed: completed.length - success,
          })}
        </p>
        {finished &&
          success > 1 &&
          (archive ? (
            <Button asChild size="sm">
              <a download="ncm-audio.zip" href={archive}>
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
                pack.current?.();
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
          .map((file, i) => {
            const index = page * PAGE_SIZE + i;
            const result = results[index];
            return (
              <li
                key={index}
                className="flex items-center justify-between gap-4 px-4 py-3 text-sm"
              >
                <div className="min-w-0">
                  <p className="break-all font-medium">{file.name}</p>
                  <span className="text-muted-foreground">
                    {formatMediaBytes(file.size)}
                  </span>
                </div>
                {result && 'url' in result ? (
                  <Button asChild size="sm" variant="outline">
                    <a href={result.url} download={result.name}>
                      <Download />
                      {t('ncm.download', {
                        ext: result.name.split('.').pop()?.toUpperCase(),
                      })}
                    </a>
                  </Button>
                ) : result ? (
                  <span className="text-destructive">
                    {t('ncm.' + result.error)}
                  </span>
                ) : (
                  <span className="shrink-0 text-muted-foreground">
                    {finished
                      ? t('ncm.stopped')
                      : progress[index] !== undefined
                        ? progress[index] + '%'
                        : t('ncm.waiting')}
                  </span>
                )}
              </li>
            );
          })}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm">
          <Button
            size="sm"
            variant="outline"
            disabled={page === 0}
            onClick={() => setPage(page - 1)}
          >
            {t('ncm.prev')}
          </Button>
          {page + 1} / {pages}
          <Button
            size="sm"
            variant="outline"
            disabled={page + 1 === pages}
            onClick={() => setPage(page + 1)}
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
