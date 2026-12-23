import { StringParam, useQueryParams } from '@/hooks/useQueryParams';
import {
  compareHarCaptures,
  readHarCompareCapture,
  summarizeHarCapture,
  type HarCompareEntry,
  type HarCompareRow,
} from '@/lib/har-compare';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDropzone } from './file-dropzone';
import { Button } from './ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from './ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui/table';

type Side = 'baseline' | 'current';
type Capture = {
  name: string;
  entries: HarCompareEntry[] | null;
  status: 'loading' | 'ready' | 'invalid' | 'tooLarge';
};

const SIDES = ['baseline', 'current'] as const;
const FILTERS = ['changes', 'all', 'added', 'removed', 'changed'] as const;
const QUERY = { match: StringParam, comparison: StringParam };
const PAGE_SIZE = 50;
const MAX_BYTES = 30 * 1024 * 1024;

const KIND_STYLE: Record<HarCompareRow['kind'], string> = {
  added: 'font-medium text-emerald-700 dark:text-emerald-400',
  removed: 'font-medium text-destructive',
  changed: 'font-medium',
  unchanged: 'text-muted-foreground',
};

function delta(value: number, formatter: (n: number) => string): string {
  return `${value > 0 ? '+' : value < 0 ? '−' : ''}${formatter(Math.abs(value))}`;
}

function measurement(
  before: number | null,
  after: number | null,
  formatter: (n: number) => string,
): string {
  if (before === null && after === null) return '—';
  const values = `${before === null ? '—' : formatter(before)} → ${after === null ? '—' : formatter(after)}`;
  if (before === null || after === null || before === after) return values;
  return `${values} (${delta(after - before, formatter)})`;
}

export function HarComparePanel() {
  const { t, i18n } = useTranslation();
  const [options, setOptions] = useQueryParams(QUERY);
  const filter =
    FILTERS.find((value) => value === options.comparison) ?? 'changes';
  const ignoreQuery = options.match === 'path';
  const [captures, setCaptures] = useState<Record<Side, Capture | null>>({
    baseline: null,
    current: null,
  });
  const [page, setPage] = useState(0);
  const latestUpload = useRef({ baseline: 0, current: 0 });
  const before = captures.baseline?.entries;
  const after = captures.current?.entries;

  const results = useMemo(() => {
    if (!before || !after) return null;
    const rows = compareHarCaptures(before, after, ignoreQuery);
    const added = rows.filter((row) => row.kind === 'added').length;
    const removed = rows.filter((row) => row.kind === 'removed').length;
    const changed = rows.filter((row) => row.kind === 'changed').length;
    return {
      rows,
      added,
      removed,
      changed,
      baseline: summarizeHarCapture(before),
      current: summarizeHarCapture(after),
    };
  }, [before, after, ignoreQuery]);

  const rows = useMemo(
    () =>
      results?.rows.filter(
        ({ kind }) =>
          filter === 'all' ||
          (filter === 'changes' && kind !== 'unchanged') ||
          filter === kind,
      ) ?? [],
    [results, filter],
  );
  const pageCount = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const activePage = Math.min(page, pageCount - 1);
  const number = new Intl.NumberFormat(i18n.resolvedLanguage, {
    maximumFractionDigits: 2,
  });
  const bytes = (value: number) => `${number.format(value)} B`;
  const millis = (value: number) => `${number.format(value)} ms`;

  async function load(side: Side, file: File) {
    const version = ++latestUpload.current[side];
    const update = (
      status: Capture['status'],
      entries: HarCompareEntry[] | null = null,
    ) => {
      if (latestUpload.current[side] !== version) return;
      setCaptures((previous) => ({
        ...previous,
        [side]: { name: file.name, entries, status },
      }));
    };
    setPage(0);
    if (file.size > MAX_BYTES) {
      update('tooLarge');
      return;
    }
    update('loading');
    try {
      update('ready', readHarCompareCapture(await file.text()));
    } catch {
      update('invalid');
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        {SIDES.map((side) => {
          const capture = captures[side];
          return (
            <div key={side} className="min-w-0 space-y-1">
              <FileDropzone
                accept=".har,.json,application/json"
                onFiles={(files) => files[0] && void load(side, files[0].file)}
                className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-lg p-4 text-center"
              >
                <span className="text-sm font-medium">
                  {t(`harCompare.${side}`)}
                </span>
                <span className="max-w-full truncate text-sm text-muted-foreground">
                  {capture?.name ?? t('harAnalyzer.drop')}
                </span>
              </FileDropzone>
              {capture?.status === 'loading' && (
                <p className="text-sm text-muted-foreground" role="status">
                  {t('harCompare.loading')}
                </p>
              )}
              {(capture?.status === 'invalid' ||
                capture?.status === 'tooLarge') && (
                <p className="text-sm text-destructive" role="alert">
                  {t(`harCompare.${capture.status}`)}
                </p>
              )}
            </div>
          );
        })}
      </div>

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={ignoreQuery}
          onChange={(event) => {
            setOptions({
              match: event.currentTarget.checked ? 'path' : undefined,
            });
            setPage(0);
          }}
        />
        {t('harCompare.ignoreQuery')}
      </label>
      <p className="text-xs text-muted-foreground">
        {t('harCompare.matchNote')}
      </p>

      {results && (
        <>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('harCompare.metric')}</TableHead>
                <TableHead>{t('harCompare.baseline')}</TableHead>
                <TableHead>{t('harCompare.current')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(['requests', 'failureCount', 'bytes'] as const).map(
                (metric) => (
                  <TableRow key={metric}>
                    <TableCell>{t(`harCompare.${metric}`)}</TableCell>
                    {SIDES.map((side) => (
                      <TableCell key={side} className="tabular-nums">
                        {metric === 'bytes'
                          ? bytes(results[side].bytes)
                          : number.format(results[side][metric])}
                        {metric === 'bytes' &&
                          results[side].unknownBytes > 0 &&
                          ` · ${t('harCompare.unknownBytes', { count: results[side].unknownBytes })}`}
                      </TableCell>
                    ))}
                  </TableRow>
                ),
              )}
            </TableBody>
          </Table>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm" role="status">
              {t('harCompare.summary', {
                added: results.added,
                removed: results.removed,
                changed: results.changed,
              })}
            </p>
            <Select
              value={filter}
              onValueChange={(value) => {
                setOptions({
                  comparison: value === 'changes' ? undefined : value,
                });
                setPage(0);
              }}
            >
              <SelectTrigger aria-label={t('harCompare.filter')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FILTERS.map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(`harCompare.${value}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {rows.length === 0 ? (
            <p className="rounded-lg border px-4 py-6 text-center text-sm text-muted-foreground">
              {t('harCompare.noResults')}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('harCompare.request')}</TableHead>
                  <TableHead>{t('harCompare.result')}</TableHead>
                  <TableHead>{t('harCompare.status')}</TableHead>
                  <TableHead>{t('harCompare.duration')}</TableHead>
                  <TableHead>{t('harCompare.bytes')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows
                  .slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE)
                  .map(({ before, after, kind }, index) => {
                    const entry = after ?? before;
                    return (
                      <TableRow key={activePage * PAGE_SIZE + index}>
                        <TableCell className="max-w-xs font-mono text-xs whitespace-normal wrap-anywhere">
                          {entry?.method} {entry?.route}
                        </TableCell>
                        <TableCell className={KIND_STYLE[kind]}>
                          {t(`harCompare.${kind}`)}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {before?.status ?? '—'} → {after?.status ?? '—'}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {measurement(
                            before?.duration ?? null,
                            after?.duration ?? null,
                            millis,
                          )}
                        </TableCell>
                        <TableCell className="tabular-nums">
                          {measurement(
                            before?.bytes ?? null,
                            after?.bytes ?? null,
                            bytes,
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
              </TableBody>
            </Table>
          )}

          {pageCount > 1 && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <span className="text-sm text-muted-foreground">
                {t('harCompare.page', {
                  current: activePage + 1,
                  total: pageCount,
                })}
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPage(activePage - 1)}
                disabled={activePage === 0}
              >
                {t('harCompare.previous')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setPage(activePage + 1)}
                disabled={activePage >= pageCount - 1}
              >
                {t('harCompare.next')}
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
