import { StringParam, useQueryParam } from '@/hooks/useQueryParams';
import {
  buildContextBundle,
  CONTEXT_LIMITS,
  formatContextBundle,
  scanContextProject,
  type ContextBundle,
  type ContextFile,
  type ContextFormat,
  type ContextProject,
} from '@/lib/code-context';
import { formatMediaBytes } from '@/lib/media-tools';
import { createFileRoute } from '@tanstack/react-router';
import { FolderOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChoiceField } from '../components/calculator-ui';
import { FileDropzone } from '../components/file-dropzone';
import { ExportText, useLatestJob } from '../components/practical-ui';
import { Button } from '../components/ui/button';
import { Checkbox } from '../components/ui/checkbox';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';

export const Route = createFileRoute('/code-context')({
  validateSearch: (search: Record<string, unknown>) => search,
  component: CodeContextPage,
});

const PAGE_SIZE = 80;

function CodeContextPage() {
  const { t } = useTranslation();
  const [formatParam, setFormat] = useQueryParam<ContextFormat>(
    'format',
    StringParam,
    'markdown',
  );
  const format = formatParam === 'text' ? 'text' : 'markdown';
  const [files, setFiles] = useState<ContextFile[]>([]);
  const [rules, setRules] = useState('');
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [revision, setRevision] = useState(0);
  const scan = useLatestJob<ContextProject>('scan');
  const pack = useLatestJob<ContextBundle>(String(revision));
  const project = scan.result;
  const matches = useMemo(() => {
    const query = filter.trim().toLowerCase();
    return (
      project?.files.filter(({ path }) => path.toLowerCase().includes(query)) ??
      []
    );
  }, [project, filter]);
  const selected = useMemo(
    () => project?.files.filter(({ path }) => !excluded.has(path)) ?? [],
    [project, excluded],
  );
  const pageCount = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageFiles = matches.slice(
    currentPage * PAGE_SIZE,
    (currentPage + 1) * PAGE_SIZE,
  );
  const hasPendingRules = project !== null && project.rules !== rules;
  const bundle = hasPendingRules ? null : pack.result;
  const output = useMemo(
    () => (bundle ? formatContextBundle(bundle, format) : ''),
    [bundle, format],
  );

  function scanFiles(next: ContextFile[]) {
    setPage(0);
    setRevision((value) => value + 1);
    void scan.run(() => scanContextProject(next, rules));
  }

  function changeSelection(items: readonly ContextFile[], include: boolean) {
    setExcluded((previous) => {
      const next = new Set(previous);
      for (const { path } of items) {
        if (include) next.delete(path);
        else next.add(path);
      }
      return next;
    });
    setRevision((value) => value + 1);
  }

  const error = scan.error ?? pack.error;

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <header>
        <h1 className="text-2xl font-bold">{t('codeContext.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('codeContext.description')}
        </p>
      </header>

      <FileDropzone
        directory
        className="flex flex-col items-center gap-2 rounded-lg p-6 text-sm focus-within:ring-2 focus-within:ring-ring"
        onFiles={(next) => {
          setFiles(next);
          setExcluded(new Set());
          setFilter('');
          scanFiles(next);
        }}
      >
        <FolderOpen className="h-5 w-5" aria-hidden />
        <span className="font-medium">{t('codeContext.pickFolder')}</span>
        <span className="text-muted-foreground">
          {t('codeContext.encoding')}
        </span>
      </FileDropzone>

      <div className="space-y-2">
        <Label htmlFor="context-rules">
          {t('codeContext.additionalRules')}
        </Label>
        <Textarea
          id="context-rules"
          className="max-h-40 resize-y font-mono"
          value={rules}
          onChange={(event) => setRules(event.target.value)}
          maxLength={CONTEXT_LIMITS.ruleBytes}
          placeholder={'fixtures/\n*.min.js'}
        />
        {files.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            disabled={scan.busy || (!!project && !hasPendingRules)}
            onClick={() => scanFiles(files)}
          >
            {t('codeContext.apply')}
          </Button>
        )}
      </div>

      {scan.busy && <p role="status">{t('codeContext.scan')}</p>}
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t('codeContext.error', {
            message: t(`codeContext.${error}`, { defaultValue: error }),
          })}
        </p>
      )}

      {project && (
        <section className="space-y-3">
          <p className="text-sm text-muted-foreground" role="status">
            {t('codeContext.fileSummary', {
              name: project.name || t('codeContext.project'),
              available: project.files.length,
              selected: selected.length,
              bytes: formatMediaBytes(
                selected.reduce((sum, item) => sum + item.file.size, 0),
              ),
              skipped: Object.values(project.skipped).reduce(
                (sum, count) => sum + count,
                0,
              ),
            })}
          </p>
          {project.files.length === 0 ? (
            <p className="text-sm">{t('codeContext.noFiles')}</p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  className="w-full md:max-w-xs"
                  aria-label={t('codeContext.filter')}
                  placeholder={t('codeContext.filter')}
                  value={filter}
                  onChange={(event) => {
                    setFilter(event.target.value);
                    setPage(0);
                  }}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={matches.length === 0}
                  onClick={() => changeSelection(matches, true)}
                >
                  {t('codeContext.includeShown')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={matches.length === 0}
                  onClick={() => changeSelection(matches, false)}
                >
                  {t('codeContext.excludeShown')}
                </Button>
              </div>

              {pageFiles.length > 0 ? (
                <ul className="max-h-96 divide-y overflow-y-auto rounded-md border">
                  {pageFiles.map((item, index) => {
                    const id = `context-file-${index}`;
                    return (
                      <li
                        key={item.path}
                        className="flex items-center gap-3 px-3 py-2"
                      >
                        <Checkbox
                          id={id}
                          checked={!excluded.has(item.path)}
                          onCheckedChange={(value) =>
                            changeSelection([item], value === true)
                          }
                        />
                        <Label
                          htmlFor={id}
                          title={item.path}
                          className="min-w-0 flex-1 cursor-pointer break-all font-mono text-xs"
                        >
                          {item.path}
                        </Label>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {formatMediaBytes(item.file.size)}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t('codeContext.noMatches')}
                </p>
              )}

              {pageCount > 1 && (
                <div className="flex items-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage === 0}
                    onClick={() => setPage(currentPage - 1)}
                  >
                    {t('codeContext.previous')}
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    {t('codeContext.browsePage', {
                      page: currentPage + 1,
                      pages: pageCount,
                    })}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={currentPage >= pageCount - 1}
                    onClick={() => setPage(currentPage + 1)}
                  >
                    {t('codeContext.next')}
                  </Button>
                </div>
              )}
            </>
          )}
        </section>
      )}

      {selected.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <ChoiceField
            label={t('codeContext.format')}
            value={format}
            options={[
              { value: 'markdown', label: t('codeContext.markdown') },
              { value: 'text', label: t('codeContext.text') },
            ]}
            onChange={(value) =>
              setFormat(value === 'text' ? 'text' : 'markdown')
            }
          />
          <Button
            disabled={pack.busy || hasPendingRules}
            onClick={() => void pack.run(() => buildContextBundle(selected))}
          >
            {t(pack.busy ? 'codeContext.generating' : 'codeContext.generate')}
          </Button>
        </div>
      )}

      {bundle && (
        <section className="space-y-2">
          <p role="status" className="text-sm text-muted-foreground">
            {t('codeContext.packSummary', {
              count: bundle.chunks.length,
              ...bundle.skipped,
            })}
          </p>
          {output && (
            <>
              <Label htmlFor="context-preview">
                {t('codeContext.preview')}
              </Label>
              <Textarea
                id="context-preview"
                className="h-72 resize-y overflow-auto font-mono [field-sizing:fixed]"
                wrap="off"
                value={output}
                readOnly
              />
              <ExportText
                key={format}
                value={output}
                name={`${project?.name || 'project'}-context.${format === 'text' ? 'txt' : 'md'}`}
                type={format === 'text' ? 'text/plain' : 'text/markdown'}
              />
            </>
          )}
        </section>
      )}
    </div>
  );
}
