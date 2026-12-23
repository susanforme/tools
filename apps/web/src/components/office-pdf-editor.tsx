import { downloadBlob } from '@/lib/download';
import { Download, Eye, RotateCw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Label } from './ui/label';

export function PdfPageEditor({
  file,
  onDirtyChange,
  children,
}: {
  file: File;
  onDirtyChange: (dirty: boolean) => void;
  children: (file: File) => ReactNode;
}) {
  const { t } = useTranslation();
  const [rotation, setRotation] = useState(0);
  const [watermark, setWatermark] = useState('');
  const [result, setResult] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  function change(angle: number, text: string) {
    setRotation(angle);
    setWatermark(text);
    setFailed(false);
    setResult(null);
    onDirtyChange(angle !== 0 || !!text.trim());
  }

  async function generate(download: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      let output = result ?? file;
      if (!result) {
        const { watermarkPdf } = await import('@/lib/pdf-tools');
        if (watermark.trim()) {
          const bytes = await watermarkPdf(file, watermark.trim());
          output = new File([new Uint8Array(bytes)], file.name, {
            type: 'application/pdf',
          });
        }
        if (rotation) {
          const { PDFDocument, degrees } = await import('pdf-lib');
          const pdf = await PDFDocument.load(await output.arrayBuffer());
          for (const page of pdf.getPages()) {
            page.setRotation(
              degrees((page.getRotation().angle + rotation) % 360),
            );
          }
          output = new File([new Uint8Array(await pdf.save())], file.name, {
            type: 'application/pdf',
          });
        }
        if (active.current) setResult(output);
      }
      if (active.current && download) {
        downloadBlob(output, file.name);
        onDirtyChange(false);
      }
    } catch {
      if (active.current) setFailed(true);
    } finally {
      if (active.current) setBusy(false);
    }
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b p-3">
        <Label htmlFor="office-watermark">{t('officePreview.watermark')}</Label>
        <Input
          id="office-watermark"
          className="h-8 min-w-32 flex-1"
          maxLength={80}
          value={watermark}
          disabled={busy}
          onChange={(event) => change(rotation, event.target.value)}
        />
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => change((rotation + 90) % 360, watermark)}
        >
          <RotateCw />
          {t('officePreview.rotate')} {rotation}°
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => void generate(false)}
        >
          <Eye />
          {t('officePreview.apply')}
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void generate(true)}>
          <Download />
          {t('officePreview.export', { format: 'PDF' })}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="p-3 text-sm text-destructive">
          {t('officePreview.errors.pdf')}
        </p>
      )}
      {children(result ?? file)}
    </>
  );
}
