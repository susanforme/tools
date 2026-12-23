import { FileDropzone } from '@/components/file-dropzone';
import { OfficeEditor } from '@/components/office-editor';
import { PdfPageEditor } from '@/components/office-pdf-editor';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  MAX_OFFICE_MB,
  OFFICE_ACCEPT,
  OFFICE_FORMATS,
  officeFormat,
  type OfficeFormat,
} from '@/lib/office-preview';
import { cn } from '@/lib/utils';
import { createFileRoute, useBlocker } from '@tanstack/react-router';
import {
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Presentation,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

export const Route = createFileRoute('/office-preview')({
  component: OfficePreviewPage,
});

const FORMATS: {
  kind: keyof typeof OFFICE_FORMATS;
  icon: LucideIcon;
  color: string;
}[] = [
  { kind: 'word', icon: FileText, color: 'text-blue-500' },
  { kind: 'excel', icon: FileSpreadsheet, color: 'text-emerald-500' },
  { kind: 'slides', icon: Presentation, color: 'text-orange-500' },
  { kind: 'pdf', icon: FileText, color: 'text-red-500' },
];

function UnsavedChanges() {
  const { t } = useTranslation();
  useBlocker({
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== next.pathname &&
      !window.confirm(t('officePreview.discard')),
    enableBeforeUnload: true,
  });
  return null;
}

function OfficePreviewPage() {
  const { t } = useTranslation();
  const [source, setSource] = useState<{
    file: File;
    format: OfficeFormat;
    id: number;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  const [dirty, setDirty] = useState(false);

  function exitEditor() {
    if (dirty && !window.confirm(t('officePreview.discard'))) return false;
    setDirty(false);
    setError(null);
    return true;
  }

  function openFile(file: File) {
    setError(null);
    try {
      const format = officeFormat(file);
      if (exitEditor()) setSource({ file, format, id: ++generation.current });
    } catch (cause) {
      setError((cause as Error).message);
    }
  }

  return (
    <div className="mx-auto max-w-screen-2xl space-y-4 px-4 py-6 md:px-6">
      {dirty && <UnsavedChanges />}
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-2xl font-bold">
          {t('officePreview.title')}
        </h1>
        {source && (
          <>
            {dirty && (
              <span role="status" className="text-xs text-muted-foreground">
                {t('officePreview.unsaved')}
              </span>
            )}
            <FileDropzone
              accept={OFFICE_ACCEPT}
              onFiles={([item]) => item && openFile(item.file)}
              className={cn(
                buttonVariants({ variant: 'outline', size: 'sm' }),
                'border-solid focus-within:ring-2 focus-within:ring-ring',
              )}
            >
              <FolderOpen />
              {t('officePreview.change')}
            </FileDropzone>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t('officePreview.close')}
              onClick={() => {
                if (exitEditor()) setSource(null);
              }}
            >
              <X />
            </Button>
          </>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {t(`officePreview.errors.${error}`, { size: MAX_OFFICE_MB })}
        </p>
      )}
      {!source ? (
        <FileDropzone
          accept={OFFICE_ACCEPT}
          onFiles={([item]) => item && openFile(item.file)}
          className="flex min-h-[50vh] flex-col items-center justify-center gap-5 rounded-xl bg-muted/20 p-6 text-center focus-within:ring-2 focus-within:ring-ring"
        >
          <div className="flex items-center justify-center gap-2" aria-hidden>
            {FORMATS.map(({ kind, icon: Icon, color }) => (
              <span
                key={kind}
                className={cn(
                  'rounded-xl border bg-background p-3 shadow-sm',
                  color,
                )}
              >
                <Icon className="h-8 w-8" />
              </span>
            ))}
          </div>
          <div className="space-y-2">
            <p className="text-lg font-medium">{t('officePreview.drop')}</p>
            <p className="text-sm text-muted-foreground">
              {t('officePreview.limit', { size: MAX_OFFICE_MB })}
            </p>
          </div>
          <span className={buttonVariants()}>
            <Upload />
            {t('officePreview.choose')}
          </span>
          <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {FORMATS.map(({ kind }) => (
              <span key={kind}>
                {OFFICE_FORMATS[kind].join(' · ').toUpperCase()}
              </span>
            ))}
          </div>
        </FileDropzone>
      ) : (
        <section key={source.id} className="overflow-hidden rounded-xl border">
          {source.format === 'pdf' ? (
            <PdfPageEditor file={source.file} onDirtyChange={setDirty}>
              {(file) => <OfficeEditor file={file} format="pdf" />}
            </PdfPageEditor>
          ) : (
            <OfficeEditor
              file={source.file}
              format={source.format}
              onDirtyChange={setDirty}
            />
          )}
        </section>
      )}
    </div>
  );
}
