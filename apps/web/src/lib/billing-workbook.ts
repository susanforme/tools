import { unzipTraceEntries } from './playwright-trace';

const SPREADSHEET_NS =
  'http://schemas.openxmlformats.org/spreadsheetml/2006/main';

const xmlHeader = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function xmlText(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export async function createBillingWorkbook(
  rows: (string | number)[][],
): Promise<Blob> {
  const { strToU8, zipSync } = await import('fflate');
  const data = rows
    .map(
      (row, index) =>
        `<row r="${index + 1}">${row
          .map((cell) =>
            typeof cell === 'number'
              ? `<c><v>${cell}</v></c>`
              : `<c t="inlineStr"><is><t xml:space="preserve">${xmlText(cell)}</t></is></c>`,
          )
          .join('')}</row>`,
    )
    .join('');
  const entries = {
    '[Content_Types].xml':
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
    'xl/workbook.xml': `<workbook xmlns="${SPREADSHEET_NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Invoices" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels':
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/worksheets/sheet1.xml': `<worksheet xmlns="${SPREADSHEET_NS}"><sheetData>${data}</sheetData></worksheet>`,
  };
  const archive = zipSync(
    Object.fromEntries(
      Object.entries(entries).map(([name, body]) => [
        name,
        strToU8(xmlHeader + body),
      ]),
    ),
  );
  return new Blob([new Uint8Array(archive)], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export type BillingSheet = {
  rows: string[][];
  date1904: boolean;
};

export async function readBillingWorkbook(
  bytes: Uint8Array,
): Promise<BillingSheet> {
  const entries = await unzipTraceEntries(bytes, (name) =>
    /^xl\/(?:workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[a-z\d_-]+\.xml)$/i.test(
      name,
    ),
  );

  function parse(path: string): XMLDocument {
    const entry = entries.get(path);
    if (!entry || entry.byteLength > 8_000_000) throw new Error('format');
    const source = new TextDecoder().decode(entry);
    if (/<!DOCTYPE|<!ENTITY/i.test(source)) throw new Error('format');
    const xml = new DOMParser().parseFromString(source, 'application/xml');
    if (xml.querySelector('parsererror')) throw new Error('format');
    return xml;
  }

  const workbook = parse('xl/workbook.xml');
  const date1904 = ['true', '1'].includes(
    workbook
      .getElementsByTagNameNS('*', 'workbookPr')[0]
      ?.getAttribute('date1904') ?? '',
  );
  const id = Array.from(
    workbook.getElementsByTagNameNS('*', 'sheet')[0]?.attributes ?? [],
  ).find((attribute) => attribute.localName === 'id')?.value;
  const relationship = Array.from(
    parse('xl/_rels/workbook.xml.rels').getElementsByTagNameNS(
      '*',
      'Relationship',
    ),
  ).find((item) => item.getAttribute('Id') === id);
  const target = relationship?.getAttribute('Target');
  if (!target || relationship?.getAttribute('TargetMode') === 'External')
    throw new Error('format');
  const sheet = parse(
    target.startsWith('/') ? target.slice(1) : `xl/${target}`,
  );
  const sharedStrings = entries.has('xl/sharedStrings.xml')
    ? Array.from(
        parse('xl/sharedStrings.xml').getElementsByTagNameNS('*', 'si'),
        joinText,
      )
    : [];
  const rowNodes = sheet.getElementsByTagNameNS('*', 'row');
  if (rowNodes.length > 5050) throw new Error('limits');
  const rows = Array.from(rowNodes, (node) => {
    const row: string[] = [];
    const cells = node.getElementsByTagNameNS('*', 'c');
    if (cells.length > 64) throw new Error('limits');
    for (const cell of cells) {
      const reference = cell.getAttribute('r');
      const letters = reference?.match(/^([A-Z]{1,2})\d+$/)?.[1];
      const index = letters
        ? [...letters].reduce(
            (column, letter) => column * 26 + letter.charCodeAt(0) - 64,
            0,
          ) - 1
        : row.length;
      if (index >= 64) throw new Error('limits');
      const value = cell.getElementsByTagNameNS('*', 'v')[0]?.textContent ?? '';
      const type = cell.getAttribute('t');
      row[index] =
        type === 's'
          ? (sharedStrings[Number(value)] ?? '')
          : type === 'inlineStr'
            ? joinText(cell)
            : value;
    }
    return row;
  });
  return { rows, date1904 };
}

function joinText(element: Element): string {
  return Array.from(element.getElementsByTagNameNS('*', 't'), (text) =>
    text.parentElement?.localName === 'rPh' ? '' : (text.textContent ?? ''),
  ).join('');
}
