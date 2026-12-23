import { useBoundedWorker } from '@/hooks/use-bounded-worker';
import { StringParam, useQueryParam } from '@/hooks/useQueryParams';
import { downloadBytes } from '@/lib/download';
import { formatCodePoint, formatFileSize } from '@/lib/font-inspector';
import type {
  WebFontRequest,
  WebFontResult,
} from '@/lib/web-font-optimization';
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
import { Textarea } from './ui/textarea';

const createWorker = () =>
  new Worker(
    new URL('../workers/web-font-optimization.worker.ts', import.meta.url),
    { type: 'module' },
  );

export function WebFontOptimization() {
  const { t } = useTranslation();
  const tr = (key: string) => t(`mediaExpansion.font.${key}`);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [pack, setPack] = useQueryParam<string>('pack', StringParam, 'single');
  const task = useBoundedWorker<WebFontRequest, WebFontResult>(
    createWorker,
    90_000,
  );
  const total =
    task.result?.fonts.reduce((sum, font) => sum + font.bytes.length, 0) ?? 0;

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="web-font-source">{tr('source')}</Label>
        <Input
          id="web-font-source"
          type="file"
          accept=".ttf,.otf,font/ttf,font/otf"
          disabled={task.busy}
          onChange={(event) => {
            task.clear();
            setFile(event.target.files?.[0] ?? null);
          }}
        />
        <p className="text-sm text-muted-foreground">{tr('limits')}</p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="web-font-text">{tr('text')}</Label>
        <Textarea
          id="web-font-text"
          value={text}
          disabled={task.busy}
          maxLength={60_000}
          onChange={(event) => setText(event.target.value)}
          className="min-h-36"
        />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-2">
          <Label htmlFor="web-font-pack">{tr('pack')}</Label>
          <Select
            value={pack === 'ascii' ? 'ascii' : 'single'}
            disabled={task.busy}
            onValueChange={setPack}
          >
            <SelectTrigger id="web-font-pack">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="single">{tr('single')}</SelectItem>
              <SelectItem value="ascii">{tr('ascii')}</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <Button
          disabled={task.busy || !file || !text.trim()}
          onClick={() =>
            file && task.run({ file, text, split: pack === 'ascii' })
          }
        >
          {tr(task.busy ? 'working' : 'build')}
        </Button>
        {task.busy && (
          <Button variant="outline" onClick={task.cancel}>
            {tr('cancel')}
          </Button>
        )}
      </div>
      {task.error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t('mediaExpansion.font.failed', {
            reason: t(`mediaExpansion.font.errors.${task.error}`, {
              defaultValue: task.error,
            }),
          })}
        </p>
      )}
      {task.result && (
        <div className="space-y-4 rounded-md border p-4">
          <p className="text-sm">
            {t('mediaExpansion.font.size', {
              before: formatFileSize(task.result.originalSize),
              after: formatFileSize(total),
            })}
          </p>
          {task.result.missing.length > 0 && (
            <p className="break-all text-sm text-muted-foreground">
              {t('mediaExpansion.font.missing', {
                count: task.result.missing.length,
                points: task.result.missing
                  .slice(0, 12)
                  .map(formatCodePoint)
                  .join(', '),
              })}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() =>
                task.result &&
                downloadBytes(
                  task.result.zip,
                  'web-fonts.zip',
                  'application/zip',
                )
              }
            >
              {tr('zip')}
            </Button>
            {task.result.fonts.map((font) => (
              <Button
                key={font.name}
                variant="outline"
                onClick={() =>
                  downloadBytes(font.bytes, font.name, 'font/woff2')
                }
              >
                {font.name}
              </Button>
            ))}
          </div>
          <div className="space-y-2">
            <Label htmlFor="web-font-css">CSS</Label>
            <Textarea
              id="web-font-css"
              value={task.result.css}
              readOnly
              className="min-h-44 font-mono"
            />
          </div>
        </div>
      )}
    </div>
  );
}
