import { ChoiceField } from '@/components/calculator-ui';
import { FileDropzone } from '@/components/file-dropzone';
import { OrganizerInput } from '@/components/organizer-store';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  NumberParam,
  StringParam,
  useQueryParams,
} from '@/hooks/useQueryParams';
import { downloadBlob } from '@/lib/download';
import {
  archiveInvoices,
  duplicateInvoiceIds,
  INVOICE_FIELDS,
  invoiceCents,
  invoicePrintPdf,
  invoiceWorkbook,
  readInvoice,
  type InvoiceFields,
  type InvoiceRecord,
} from '@/lib/invoice-tool';
import { createFileRoute } from '@tanstack/react-router';
import { FileSpreadsheet, FileUp, Printer, Trash2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export const Route = createFileRoute('/invoice-tool')({
  component: InvoiceToolPage,
});

type InvoiceSettings = {
  ocr: string;
  layout: number;
};
const SETTINGS = { ocr: StringParam, layout: NumberParam };
const MAX_FILE = 20 * 1024 ** 2;
const MAX_BATCH = 80 * 1024 ** 2;

function InvoiceToolPage() {
  const { t } = useTranslation();
  const tr = (key: string) => t(`invoiceTool.${key}`);
  const [settings, setSettings] = useQueryParams<InvoiceSettings>(SETTINGS);
  const perSheet =
    settings.layout === 1 || settings.layout === 4 ? settings.layout : 2;
  const [records, setRecords] = useState<InvoiceRecord[]>([]);
  const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<{
    name: string;
    current: number;
    total: number;
  } | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const ocrId = useId();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  const duplicates = duplicateInvoiceIds(records);
  const selected = records.filter(({ id }) => !excluded.has(id));
  const total = selected.reduce(
    (sum, { fields }) => sum + (invoiceCents(fields.amount) ?? 0),
    0,
  );
  const busy = progress !== null || exportBusy;

  async function readFiles(files: File[]) {
    if (controller.current || exportBusy || files.length === 0) return;
    setError('');
    if (
      records.length + files.length > 50 ||
      [...records.map(({ file }) => file), ...files].reduce(
        (sum, file) => sum + file.size,
        0,
      ) > MAX_BATCH ||
      files.some(
        (file) =>
          !/\.(pdf|jpe?g|png)$/i.test(file.name) ||
          !file.size ||
          file.size > MAX_FILE,
      )
    ) {
      setError(tr('limits'));
      return;
    }
    const job = new AbortController();
    controller.current = job;
    try {
      for (const [index, file] of files.entries()) {
        if (job.signal.aborted) return;
        setProgress({
          name: file.name,
          current: index + 1,
          total: files.length,
        });
        const record = await readInvoice(
          file,
          settings.ocr !== 'off',
          job.signal,
        );
        if (job.signal.aborted) return;
        setRecords((items) => [...items, record]);
      }
    } catch (cause) {
      if (!job.signal.aborted)
        setError(
          t('invoiceTool.readError', { message: (cause as Error).message }),
        );
    } finally {
      controller.current = null;
      if (mounted.current) setProgress(null);
    }
  }

  async function exportInvoices(format: 'excel' | 'archive' | 'print') {
    if (busy || !selected.length) return;
    setExportBusy(true);
    setError('');
    try {
      const headings = [...INVOICE_FIELDS.map(tr), tr('source')];
      if (format === 'excel') {
        downloadBlob(
          await invoiceWorkbook(selected, headings),
          'invoices.xlsx',
        );
      } else if (format === 'archive') {
        downloadBlob(await archiveInvoices(selected, headings), 'invoices.zip');
      } else {
        downloadBlob(
          await invoicePrintPdf(selected, perSheet),
          'invoices-a4.pdf',
        );
      }
    } catch (cause) {
      const message = (cause as Error).message;
      setError(
        message === 'printLimit'
          ? tr('printLimit')
          : t('invoiceTool.exportError', { message }),
      );
    } finally {
      if (mounted.current) setExportBusy(false);
    }
  }

  function update(id: string, field: keyof InvoiceFields, value: string) {
    setRecords((items) =>
      items.map((row) =>
        id === row.id
          ? { ...row, fields: { ...row.fields, [field]: value } }
          : row,
      ),
    );
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6">
      <header>
        <h1 className="text-2xl font-bold">{tr('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {tr('description')}
        </p>
      </header>
      <div className="flex flex-wrap items-center gap-2">
        <Checkbox
          id={ocrId}
          checked={settings.ocr !== 'off'}
          disabled={busy}
          onCheckedChange={(value) =>
            setSettings({ ocr: value === true ? 'on' : 'off' })
          }
        />
        <Label htmlFor={ocrId}>{tr('ocr')}</Label>
      </div>
      <FileDropzone
        accept=".pdf,.jpg,.jpeg,.png"
        multiple
        disabled={busy}
        onFiles={(files) => void readFiles(files.map(({ file }) => file))}
      >
        <div className="flex flex-col items-center gap-2">
          <FileUp className="h-5 w-5" aria-hidden />
          <span className="font-medium">{tr('upload')}</span>
          <span className="text-sm text-muted-foreground">{tr('limits')}</span>
        </div>
      </FileDropzone>
      {progress && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-sm">
            {t('invoiceTool.progress', progress)}
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => controller.current?.abort()}
          >
            {tr('cancel')}
          </Button>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {error}
        </p>
      )}
      {records.length > 0 && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <Button
              size="sm"
              onClick={() => void exportInvoices('excel')}
              disabled={busy || !selected.length}
            >
              <FileSpreadsheet className="h-4 w-4" />
              {tr('excel')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void exportInvoices('archive')}
              disabled={busy || !selected.length}
            >
              {tr('archive')}
            </Button>
            <ChoiceField
              label={tr('layout')}
              value={String(perSheet)}
              options={[1, 2, 4].map((value) => ({
                value: String(value),
                label: t('invoiceTool.perSheet', { count: value }),
              }))}
              onChange={(value) => setSettings({ layout: Number(value) })}
            />
            <Button
              size="sm"
              variant="outline"
              onClick={() => void exportInvoices('print')}
              disabled={busy || !selected.length}
            >
              <Printer className="h-4 w-4" />
              {tr('print')}
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {t('invoiceTool.summary', {
              count: selected.length,
              total: (total / 100).toFixed(2),
              duplicates: duplicates.size,
            })}
          </p>
          {exportBusy && (
            <p role="status" className="text-sm">
              {tr('exporting')}
            </p>
          )}
          <div className="space-y-3">
            {records.map((row) => {
              const issue =
                row.issue &&
                (!row.fields.number ||
                  !row.fields.date ||
                  invoiceCents(row.fields.amount) === null)
                  ? row.issue
                  : null;
              const duplicate = duplicates.has(row.id);
              return (
                <section
                  key={row.id}
                  className="space-y-3 rounded-lg border p-4"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <Checkbox
                      aria-label={t('invoiceTool.select', {
                        name: row.file.name,
                      })}
                      checked={!excluded.has(row.id)}
                      onCheckedChange={(checked) =>
                        setExcluded((previous) => {
                          const next = new Set(previous);
                          if (checked === true) next.delete(row.id);
                          else next.add(row.id);
                          return next;
                        })
                      }
                    />
                    <h2
                      className="min-w-0 grow truncate text-sm font-semibold"
                      title={row.file.name}
                    >
                      {row.file.name}
                    </h2>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={tr('delete')}
                      onClick={() =>
                        setRecords((items) =>
                          items.filter((item) => item.id !== row.id),
                        )
                      }
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  {(duplicate || issue) && (
                    <p className="text-sm text-destructive">
                      {[
                        duplicate ? tr('duplicate') : '',
                        issue ? tr(issue) : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                  )}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {INVOICE_FIELDS.map((field) => (
                      <OrganizerInput
                        key={field}
                        label={tr(field)}
                        value={row.fields[field]}
                        type={field === 'date' ? 'date' : 'text'}
                        inputMode={field === 'amount' ? 'decimal' : undefined}
                        maxLength={field === 'note' ? 500 : 160}
                        aria-invalid={
                          field === 'amount' &&
                          row.fields.amount !== '' &&
                          invoiceCents(row.fields.amount) === null
                        }
                        onChange={(event) =>
                          update(row.id, field, event.target.value)
                        }
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
