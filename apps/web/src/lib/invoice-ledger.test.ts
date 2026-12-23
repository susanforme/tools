// @vitest-environment jsdom

import { Blob as NodeBlob } from 'node:buffer';
import { degrees, PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createBillingWorkbook, readBillingWorkbook } from './billing-workbook';
import {
  archiveInvoices,
  duplicateInvoiceIds,
  extractInvoiceFields,
  invoicePrintPdf,
} from './invoice-tool';
import { ledgerReport, validLedger } from './organizer-records';
import {
  linkStatementRefund,
  loadPaymentStatement,
  parsePaymentSheet,
  statementDuplicate,
} from './payment-statement';
import { unzipTraceEntries } from './playwright-trace';

beforeEach(() => vi.stubGlobal('Blob', NodeBlob));
afterEach(() => vi.unstubAllGlobals());

function testFile(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const file = new File([bytes], name);
  Object.defineProperty(file, 'arrayBuffer', {
    value: async () => bytes.buffer,
  });
  return file;
}

it('extracts invoices and flags repeated numbers without losing leading zeros', () => {
  const fields = extractInvoiceFields(
    [
      '电子发票（普通发票）',
      '发票号码：00123456789012345678',
      '开票日期：2026 年 9 月 1 日',
      '购 买 方 信 息 销 售 方 信 息 名称：测试购买方 名称：测试销售方',
      '价税合计（大写）负壹佰元（小写）￥-100.00',
    ].join('\n'),
  );
  expect(fields).toMatchObject({
    number: '00123456789012345678',
    date: '2026-09-01',
    amount: '-100.00',
    buyer: '测试购买方',
    seller: '测试销售方',
  });
  const file = testFile('receipt.pdf', new Uint8Array([1]));
  expect(
    duplicateInvoiceIds([
      { id: 'a', file, fields, issue: null },
      { id: 'b', file, fields, issue: null },
    ]),
  ).toEqual(new Set(['a', 'b']));
});

it('archives renamed original files and creates a two-up PDF from rotated sources', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([400, 250]);
  page.setRotation(degrees(90));
  page.drawText('Invoice fixture', { x: 20, y: 24 });
  const file = testFile('receipt.pdf', new Uint8Array(await pdf.save()));
  const fields = extractInvoiceFields(
    '发票号码：12345678\n开票日期：2026-09-01\n(小写)¥100.00',
  );
  const records = ['a', 'b'].map((id) => ({ id, file, fields, issue: null }));
  const archive = await archiveInvoices(records, [
    'Number',
    'Code',
    'Date',
    'Seller',
    'Buyer',
    'Amount',
    'Note',
    'Source',
  ]);
  const bytes = await unzipTraceEntries(
    new Uint8Array(await archive.arrayBuffer()),
    () => true,
  );
  expect([...bytes.keys()]).toEqual([
    'invoices.xlsx',
    'invoices/2026-09-01_12345678.pdf',
    'invoices/2026-09-01_12345678_2.pdf',
  ]);
  const workbook = await readBillingWorkbook(bytes.get('invoices.xlsx')!);
  expect(workbook.rows[1]).toEqual([
    '12345678',
    '',
    '2026-09-01',
    '',
    '',
    '100',
    '',
    'receipt.pdf',
  ]);
  const print = await invoicePrintPdf(records, 2);
  const result = await PDFDocument.load(
    new Uint8Array(await print.arrayBuffer()),
  );
  expect(result.getPageCount()).toBe(1);
  expect(result.getPages()[0]?.getHeight()).toBeCloseTo(841.89);
});

const header = [
  '交易时间',
  '交易类型',
  '交易对方',
  '商品',
  '收/支',
  '金额(元)',
  '支付方式',
  '当前状态',
  '交易单号',
  '商户单号',
];
const original = [
  '2026-09-01 12:00:00',
  '商户消费',
  '咖啡馆',
  '拿铁',
  '支出',
  '¥30.00',
  '零钱',
  '支付成功',
  '20260101000001',
  'M12345',
];
const refund = [
  '2026-09-02 14:12:40',
  '退款',
  '咖啡馆',
  '退款',
  '收入',
  '¥10.25',
  '零钱',
  '退款成功',
  '20260102000001',
  'M12345',
];

it('previews spreadsheet/CSV statement imports and nets matched refunds against spending', async () => {
  const workbook = await createBillingWorkbook([
    ['微信支付账单'],
    header,
    original,
    refund,
  ]);
  const file = testFile(
    'wechat.xlsx',
    new Uint8Array(await workbook.arrayBuffer()),
  );
  const wechat = await loadPaymentStatement(file, 'wechat');
  const entries = wechat.rows.map(({ entry }) => entry);
  expect(entries[0]?.category).toBe('餐饮');
  expect(wechat.rows[1]?.refund).toBe('matched');
  expect(validLedger({ entries, budgets: [] })).toBe(true);
  expect(ledgerReport({ entries, budgets: [] }, '2026-09')).toMatchObject({
    expense: 1975,
    income: 0,
    categories: { 餐饮: 1975 },
  });
  expect(statementDuplicate(entries[0]!, entries)).toBe('exact');
  const sheet = { rows: [header, original], date1904: false };
  const alipay = parsePaymentSheet(sheet, 'alipay');
  expect(statementDuplicate(alipay.rows[0]!.entry, entries)).toBe('possible');
  const unmatched = parsePaymentSheet(
    { rows: [header, refund], date1904: false },
    'wechat',
  );
  expect(linkStatementRefund(unmatched.rows[0]!, entries).refund).toBe(
    'matched',
  );

  const csv = [header, original].map((row) => row.join(',')).join('\n');
  const statement = await loadPaymentStatement(
    testFile('alipay.csv', new TextEncoder().encode(csv)),
    'alipay',
  );
  expect(statement.rows[0]?.entry.cents).toBe(3000);
});
