import { useBoundedWorker } from '@/hooks/use-bounded-worker';
import {
  NumberParam,
  StringParam,
  useQueryParams,
  withDefault,
} from '@/hooks/useQueryParams';
import { downloadBlob, downloadBytes } from '@/lib/download';
import {
  HEIC_MAX_BYTES,
  HEIC_MAX_FILES,
  type HeicRequest,
  type HeicResult,
} from '@/lib/heic-conversion';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';

const createWorker = () =>
  new Worker(new URL('../workers/heic-conversion.worker.ts', import.meta.url), {
    type: 'module',
  });

export function HeicConverter() {
  const { t } = useTranslation();
  const [files, setFiles] = useState<File[]>([]);
  const [query, setQuery] = useQueryParams<{
    heicFormat: string;
    heicQuality: number;
    heicDate: string;
  }>({
    heicFormat: withDefault<string>(StringParam, 'jpg'),
    heicQuality: withDefault<number>(NumberParam, 90),
    heicDate: withDefault<string>(StringParam, 'keep'),
  });
  const format = query.heicFormat === 'png' ? 'png' : 'jpg';
  const quality = Number.isFinite(query.heicQuality)
    ? Math.max(1, Math.min(100, Number(query.heicQuality)))
    : 90;
  const keepDate = query.heicDate !== 'omit';
  const task = useBoundedWorker<HeicRequest, HeicResult[]>(
    createWorker,
    180_000,
  );
  const [zipping, setZipping] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const filesTooLarge =
    files.length > HEIC_MAX_FILES ||
    files.reduce((bytes, file) => bytes + file.size, 0) > HEIC_MAX_BYTES;
  const successful = task.result?.filter((file) => 'blob' in file) ?? [];
  const tr = (key: string) => t(`mediaExpansion.heic.${key}`);

  async function downloadZip(): Promise<void> {
    setZipping(true);
    setZipError(null);
    try {
      const { zipSync } = await import('fflate');
      const entries: Record<string, Uint8Array> = Object.create(null) as Record<
        string,
        Uint8Array
      >;
      for (const file of successful) {
        entries[file.name] = new Uint8Array(await file.blob.arrayBuffer());
      }
      downloadBytes(
        zipSync(entries, { level: 0 }),
        'heic-photos.zip',
        'application/zip',
      );
    } catch (cause) {
      setZipError((cause as Error).message);
    } finally {
      setZipping(false);
    }
  }

  function errorText(code: string): string {
    return t(`mediaExpansion.heic.errors.${code}`, { defaultValue: code });
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="heic-files">{tr('files')}</Label>
        <Input
          id="heic-files"
          type="file"
          accept=".heic,.heif,image/heic,image/heif,image/heic-sequence,image/heif-sequence"
          multiple
          disabled={task.busy || zipping}
          onChange={(event) => {
            task.clear();
            setZipError(null);
            setFiles(Array.from(event.target.files ?? []));
          }}
        />
        <p className="text-sm text-muted-foreground">{tr('limits')}</p>
        {files.length > 0 && (
          <p className="text-sm">
            {t('mediaExpansion.heic.fileCount', { count: files.length })}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-4">
        <div className="space-y-2">
          <Label htmlFor="heic-format">{tr('format')}</Label>
          <Select
            value={format}
            disabled={task.busy}
            onValueChange={(heicFormat) => setQuery({ heicFormat })}
          >
            <SelectTrigger id="heic-format">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="jpg">JPG</SelectItem>
              <SelectItem value="png">PNG</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {format === 'jpg' && (
          <div className="space-y-2">
            <Label htmlFor="heic-quality">{tr('quality')}</Label>
            <Input
              id="heic-quality"
              className="w-24"
              type="number"
              min={1}
              max={100}
              value={quality}
              disabled={task.busy}
              onChange={(event) =>
                setQuery({ heicQuality: event.target.valueAsNumber || 1 })
              }
            />
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="heic-date">{tr('date')}</Label>
          <Select
            value={keepDate ? 'keep' : 'omit'}
            disabled={task.busy}
            onValueChange={(heicDate) => setQuery({ heicDate })}
          >
            <SelectTrigger id="heic-date">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="keep">{tr('keepDate')}</SelectItem>
              <SelectItem value="omit">{tr('omitDate')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          disabled={!files.length || filesTooLarge || task.busy || zipping}
          onClick={() =>
            task.run({ files, format, quality: quality / 100, keepDate })
          }
        >
          {tr(task.busy ? 'working' : 'convert')}
        </Button>
        {task.busy && (
          <Button variant="outline" onClick={task.cancel}>
            {tr('cancel')}
          </Button>
        )}
        {successful.length > 0 && (
          <Button
            variant="outline"
            disabled={task.busy || zipping}
            onClick={() => void downloadZip()}
          >
            {tr(zipping ? 'zipping' : 'zip')}
          </Button>
        )}
      </div>
      {(task.error || filesTooLarge || zipError) && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t('mediaExpansion.heic.failed', {
            reason: errorText(
              filesTooLarge ? 'LIMIT' : (task.error ?? zipError ?? ''),
            ),
          })}
        </p>
      )}
      {task.result && (
        <ul className="divide-y rounded-md border">
          {task.result.map((file) => (
            <li
              key={file.name}
              className="flex flex-wrap items-center justify-between gap-2 p-3"
            >
              <div className="min-w-0">
                <p className="break-all text-sm font-medium">{file.source}</p>
                {'blob' in file ? (
                  <p className="text-xs text-muted-foreground">
                    {file.width} × {file.height} · {file.name}
                    {file.captureDate ? ` · ${file.captureDate}` : ''}
                  </p>
                ) : (
                  <p className="text-sm text-destructive">
                    {errorText(file.error)}
                  </p>
                )}
              </div>
              {'blob' in file && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => downloadBlob(file.blob, file.name)}
                >
                  {tr('download')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
