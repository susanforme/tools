import { useTheme } from '@/hooks/use-theme';
import { downloadBlob } from '@/lib/download';
import { officeExportFormat, type OfficeFormat } from '@/lib/office-preview';
import { LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

async function loadOfficeEditor() {
  const [{ DocViewer, en }, { zhCn }] = await Promise.all([
    import('@p10node/office-engine'),
    import('@p10node/office-engine/locales/zh-cn'),
  ]);
  return { DocViewer, en, zhCn };
}

type OfficeEngine = Awaited<ReturnType<typeof loadOfficeEditor>>;
let enginePromise: Promise<OfficeEngine> | null = null;

function getOfficeEngine(): Promise<OfficeEngine> {
  // 快速换文件时共用加载任务，下载失败后允许重试。
  enginePromise ??= loadOfficeEditor().catch((error: unknown) => {
    enginePromise = null;
    throw error;
  });
  return enginePromise;
}

async function loadPdfJs() {
  const pdfjs = await import('pdfjs-dist');
  const { loadRuntimeAssetUrl } = await import('@/lib/runtime-assets');
  pdfjs.GlobalWorkerOptions.workerSrc = await loadRuntimeAssetUrl(
    'pdfWorker',
    'text/javascript',
  );
  return pdfjs;
}

export function OfficeEditor({
  file,
  format,
  onDirtyChange,
}: {
  file: File;
  format: OfficeFormat;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { theme } = useTheme();
  const [engine, setEngine] = useState<OfficeEngine | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void getOfficeEngine().then(
      (loaded) => {
        if (active) setEngine(loaded);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  if (failed)
    return (
      <p role="alert" className="p-4 text-sm text-destructive">
        {t('officePreview.errors.network')}
      </p>
    );
  if (!engine)
    return (
      <p
        role="status"
        className="flex items-center justify-center gap-2 py-20 text-sm text-muted-foreground"
      >
        <LoaderCircle className="h-4 w-4 animate-spin" />
        {t('officePreview.loading')}
      </p>
    );

  const { DocViewer, en, zhCn } = engine;
  const strings = i18n.language.startsWith('zh') ? zhCn : en;
  const label = t('officePreview.export', {
    format: officeExportFormat(format).toUpperCase(),
  });
  const pdf = format === 'pdf';
  return (
    <div
      className={
        pdf
          ? 'h-[calc(100dvh-228px)] min-h-96'
          : 'h-[calc(100dvh-170px)] min-h-96'
      }
    >
      <DocViewer
        src={file}
        theme={theme}
        editable={!pdf}
        allowOpen={false}
        fileMenu={!pdf}
        pdfjs={loadPdfJs}
        captureSelectAll={false}
        strings={{
          ...strings,
          bar: { ...strings.bar, save: label, saveTitle: label },
          file: { ...strings.file, save: label },
        }}
        onDirtyChange={onDirtyChange}
        onSave={downloadBlob}
      />
    </div>
  );
}
