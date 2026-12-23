import type { PDFDocument, PDFPage } from 'pdf-lib';
import { createBillingWorkbook } from './billing-workbook';
import { validDay } from './organizer-records';

export const INVOICE_FIELDS = [
  'number',
  'code',
  'date',
  'seller',
  'buyer',
  'amount',
  'note',
] as const;
export type InvoiceFields = Record<(typeof INVOICE_FIELDS)[number], string>;
export type InvoiceRecord = {
  id: string;
  file: File;
  fields: InvoiceFields;
  issue: 'review' | 'unreadable' | null;
};

export function extractInvoiceFields(source: string): InvoiceFields {
  const text = source.normalize('NFKC').replace(/\r/g, '\n');
  const compact = text.replace(/\s+/g, '');
  const code =
    compact.match(/发票代码[:：]?([0-9]{12}|[0-9]{10})(?!\d)/)?.[1] ?? '';
  const number =
    compact.match(
      /(?:发票号码|发票号|票据号码)[:：]?([0-9]{20}|[0-9]{8})(?!\d)/,
    )?.[1] ?? '';
  const partialDate = compact.match(
    /(?:开票日期|开具日期)[:：]?(\d{4})[年./-](\d{1,2})[月./-](\d{1,2})(?:日|\b)/,
  );
  const date = partialDate
    ? `${partialDate[1]}-${partialDate[2]!.padStart(2, '0')}-${partialDate[3]!.padStart(2, '0')}`
    : '';
  const moneyLabels = compact.match(
    /(?:小写\)[:：]?|小写金额[:：]?|价税合计[:：]?[¥￥])([¥￥]?[-−]?\d[\d,]*(?:\.\d{1,2})?)/,
  );
  const amount =
    moneyLabels?.[1]?.replace(/[¥￥,]/g, '').replace('−', '-') ?? '';
  return {
    number,
    code,
    date: validDay(date) ? date : '',
    amount: invoiceCents(amount) === null ? '' : amount,
    seller: partyName(text, '销'),
    buyer: partyName(text, '购'),
    note: '',
  };
}

function partyName(source: string, side: '购' | '销'): string {
  const pairedHeaders = source.match(
    /([购销])\s*[买售]\s*方\s*信\s*息\s*([购销])\s*[买售]\s*方\s*信\s*息\s*名\s*称\s*[:：]?([^\n:：]+?)\s*名\s*称\s*[:：]?([^\n:：]+)/,
  );
  if (pairedHeaders && pairedHeaders[1] !== pairedHeaders[2]) {
    return cleanPartyName(
      pairedHeaders[pairedHeaders[1] === side ? 3 : 4] ?? '',
    );
  }
  const label = new RegExp(
    `${side}\\s*[买售]\\s*方\\s*(?:信\\s*息\\s*)?[:：]?\\s*(?:名\\s*称\\s*[:：]?\\s*)?([^\\n:：]{2,160})`,
  );
  return cleanPartyName(source.match(label)?.[1] ?? '');
}

function cleanPartyName(value: string): string {
  return value
    .split(
      /\s*(?:统一社会信用代码|纳税人识别号|[销购][售买]方(?:信息|\s*[:：])|名称\s*[:：])\s*/,
    )[0]!
    .trim();
}

export function invoiceCents(value: string): number | null {
  const text = value.trim();
  if (!/^-?\d{1,10}(?:\.\d{1,2})?$/.test(text)) return null;
  const [integer, fraction = ''] = text.replace(/^-/, '').split('.');
  const cents = Number(integer) * 100 + Number(fraction.padEnd(2, '0'));
  return text.startsWith('-') ? -cents : cents;
}

export function duplicateInvoiceIds(records: InvoiceRecord[]): Set<string> {
  const byNumber = new Map<string, { code: string; id: string }[]>();
  for (const { fields, id } of records) {
    const number = fields.number.trim();
    if (!number) continue;
    const group = byNumber.get(number) ?? [];
    group.push({ id, code: fields.code.trim() });
    byNumber.set(number, group);
  }
  const duplicates = new Set<string>();
  for (const [number, group] of byNumber) {
    if (group.length < 2) continue;
    for (const invoice of group) {
      if (
        group.some(
          (other) =>
            other.id !== invoice.id &&
            (number.length === 20 ||
              !invoice.code ||
              !other.code ||
              invoice.code === other.code),
        )
      )
        duplicates.add(invoice.id);
    }
  }
  return duplicates;
}

export async function readInvoice(
  file: File,
  useOcr: boolean,
  signal: AbortSignal,
): Promise<InvoiceRecord> {
  const record: InvoiceRecord = {
    id: crypto.randomUUID(),
    file,
    fields: extractInvoiceFields(''),
    issue: 'unreadable',
  };
  let text = '';
  if (/\.pdf$/i.test(file.name)) {
    try {
      const { extractSearchDocument } =
        await import('./document-search-extraction');
      const pdf = await extractSearchDocument(file);
      text = pdf.sections.map((page) => page.text).join('\n');
    } catch {
      signal.throwIfAborted();
    }
  }
  let fields = extractInvoiceFields(text);
  if (useOcr && (!fields.date || !fields.number || !fields.amount)) {
    try {
      const { recognizeFile } = await import('./ocr');
      const recognized: string[] = [];
      await recognizeFile(
        file,
        'eng+chi_sim',
        signal,
        () => {},
        (page) => recognized.push(page),
      );
      const fallback = extractInvoiceFields(recognized.join('\n'));
      for (const key of INVOICE_FIELDS) fields[key] ||= fallback[key];
      text ||= recognized.join('\n');
    } catch {
      signal.throwIfAborted();
    }
  }
  signal.throwIfAborted();
  return {
    ...record,
    fields,
    issue: !text.trim()
      ? 'unreadable'
      : !fields.date || !fields.number || !fields.amount
        ? 'review'
        : null,
  };
}

export async function invoiceWorkbook(
  records: InvoiceRecord[],
  headings: string[],
): Promise<Blob> {
  return createBillingWorkbook([
    headings,
    ...records.map(({ file, fields }) => [
      ...INVOICE_FIELDS.map((key) => {
        if (key !== 'amount') return fields[key];
        const cents = invoiceCents(fields.amount);
        return cents === null ? fields.amount : cents / 100;
      }),
      file.name,
    ]),
  ]);
}

function fileStem(value: string): string {
  return value
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 100);
}

export async function archiveInvoices(
  records: InvoiceRecord[],
  headings: string[],
): Promise<Blob> {
  const files = new Map<string, Uint8Array>();
  const used = new Set<string>();
  const workbook = await invoiceWorkbook(records, headings);
  files.set('invoices.xlsx', new Uint8Array(await workbook.arrayBuffer()));
  for (const { file, fields } of records) {
    const extension =
      file.name.match(/\.(pdf|jpe?g|png)$/i)?.[0]?.toLowerCase() ?? '';
    const name =
      fileStem(
        [fields.date, fields.number, fields.seller].filter(Boolean).join('_'),
      ) ||
      fileStem(file.name.slice(0, -extension.length)) ||
      'invoice';
    const stem = `invoices/${name}`;
    let path = stem + extension;
    for (let index = 2; used.has(path.toLowerCase()); index++)
      path = `${stem}_${index}${extension}`;
    used.add(path.toLowerCase());
    files.set(path, new Uint8Array(await file.arrayBuffer()));
  }
  const { zipSync } = await import('fflate');
  return new Blob(
    [new Uint8Array(zipSync(Object.fromEntries(files), { level: 0 }))],
    {
      type: 'application/zip',
    },
  );
}

type PrintSlot = {
  page: PDFPage;
  left: number;
  bottom: number;
  width: number;
  height: number;
};
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;

export async function invoicePrintPdf(
  records: InvoiceRecord[],
  perSheet: 1 | 2 | 4,
): Promise<Blob> {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const output = await PDFDocument.create();
  const columns = perSheet === 4 ? 2 : 1;
  const rows = perSheet / columns;
  const gutter = 24;
  const cellWidth = (A4_WIDTH - gutter * (columns + 1)) / columns;
  const cellHeight = (A4_HEIGHT - gutter * (rows + 1)) / rows;
  let drawIndex = 0;
  let page: PDFPage | null = null;
  function nextSlot(): PrintSlot {
    if (drawIndex >= 200) throw new Error('printLimit');
    const index = drawIndex % perSheet;
    if (!page || index === 0) page = output.addPage([A4_WIDTH, A4_HEIGHT]);
    drawIndex++;
    return {
      page,
      left: gutter + (index % columns) * (cellWidth + gutter),
      bottom:
        A4_HEIGHT - (Math.floor(index / columns) + 1) * (cellHeight + gutter),
      width: cellWidth,
      height: cellHeight,
    };
  }
  for (const { file } of records) {
    try {
      if (/\.pdf$/i.test(file.name)) {
        const document = await PDFDocument.load(await file.arrayBuffer());
        for (const original of document.getPages()) {
          const crop = original.getCropBox();
          const embedded = await output.embedPage(original, {
            left: crop.x,
            bottom: crop.y,
            right: crop.x + crop.width,
            top: crop.y + crop.height,
          });
          const slot = nextSlot();
          const rotation = ((original.getRotation().angle % 360) + 360) % 360;
          const swapped = rotation === 90 || rotation === 270;
          const rect = fitSlot(
            slot,
            swapped ? embedded.height : embedded.width,
            swapped ? embedded.width : embedded.height,
          );
          const width = swapped ? rect.height : rect.width;
          const height = swapped ? rect.width : rect.height;
          slot.page.drawPage(embedded, {
            x:
              rect.x +
              (rotation === 180 ? width : rotation === 270 ? height : 0),
            y: rect.y + (rotation === 90 || rotation === 180 ? rect.height : 0),
            width,
            height,
            rotate: degrees(-rotation),
          });
        }
      } else await drawPrintImage(output, file, nextSlot());
    } catch (error) {
      if ((error as Error).message === 'printLimit') throw error;
      throw new Error(file.name);
    }
  }
  return new Blob([new Uint8Array(await output.save())], {
    type: 'application/pdf',
  });
}

function fitSlot(slot: PrintSlot, width: number, height: number) {
  const scale = Math.min(slot.width / width, slot.height / height);
  const drawnWidth = width * scale;
  const drawnHeight = height * scale;
  return {
    x: slot.left + (slot.width - drawnWidth) / 2,
    y: slot.bottom + (slot.height - drawnHeight) / 2,
    width: drawnWidth,
    height: drawnHeight,
  };
}

async function drawPrintImage(
  document: PDFDocument,
  file: File,
  slot: PrintSlot,
) {
  const bitmap = await createImageBitmap(file);
  try {
    if (bitmap.width * bitmap.height > 16_000_000) throw new Error('size');
    const canvas = window.document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    try {
      const context = canvas.getContext('2d');
      if (!context) throw new Error('canvas');
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0);
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (image) => (image ? resolve(image) : reject(new Error('image'))),
          'image/jpeg',
          0.93,
        );
      });
      const image = await document.embedJpg(await blob.arrayBuffer());
      slot.page.drawImage(image, fitSlot(slot, image.width, image.height));
    } finally {
      canvas.width = canvas.height = 0;
    }
  } finally {
    bitmap.close();
  }
}
