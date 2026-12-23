import { readBillingWorkbook, type BillingSheet } from './billing-workbook';
import { parseMoney, validDay, type LedgerEntry } from './organizer-records';

export type PaymentPlatform = 'wechat' | 'alipay';

export type StatementRow = {
  entry: LedgerEntry;
  time: string;
  status: string;
  refund: 'matched' | 'unmatched' | null;
};

export type StatementResult = {
  rows: StatementRow[];
  skipped: number;
};

const PLATFORM_NAMES: Record<PaymentPlatform, string> = {
  wechat: '微信支付',
  alipay: '支付宝',
};

const HEADERS = {
  date: ['交易时间', '交易创建时间', '交易日期', '付款时间'],
  direction: ['收/支', '收支'],
  amount: ['金额', '金额(元)', '交易金额', '交易金额(元)'],
  category: ['交易分类', '交易类型', '类型'],
  merchant: ['交易对方', '对方', '商户名称'],
  description: ['商品', '商品说明', '商品名称'],
  account: ['支付方式', '收/付款方式', '收付款方式'],
  status: ['当前状态', '交易状态', '状态'],
  externalId: ['交易单号', '交易订单号', '交易号', '订单号'],
  orderId: ['商户单号', '商家订单号', '商户订单号'],
  note: ['备注', '交易备注'],
  refund: ['成功退款(元)', '退款金额(元)', '退款金额'],
  updated: ['最近修改时间', '退款时间'],
} as const;

export async function loadPaymentStatement(
  file: File,
  platform: PaymentPlatform,
): Promise<StatementResult> {
  if (file.size > 5_000_000) throw new Error('limits');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.xlsx$/i.test(file.name))
    return parsePaymentSheet(await readBillingWorkbook(bytes), platform);
  if (!/\.csv$/i.test(file.name)) throw new Error('format');

  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('gb18030', { fatal: true }).decode(bytes);
  }
  const { default: Papa } = await import('papaparse');
  const csv = Papa.parse<string[]>(text, {
    delimiter: ',',
    skipEmptyLines: 'greedy',
  });
  if (csv.errors.length) throw new Error('format');
  return parsePaymentSheet({ rows: csv.data, date1904: false }, platform);
}

type Payment = {
  entry: LedgerEntry;
  time: string;
  status: string;
  refund: boolean;
  refundCents: number;
  refundTime: string;
  fullRefund: boolean;
};

export function parsePaymentSheet(
  sheet: BillingSheet,
  platform: PaymentPlatform,
): StatementResult {
  if (sheet.rows.length > 5050) throw new Error('limits');
  const normalization = (value: string) =>
    value.normalize('NFKC').replace(/\s+/g, '');
  const headerIndex = sheet.rows.findIndex((row) => {
    const fields = row.map(normalization);
    return [HEADERS.date, HEADERS.direction, HEADERS.amount].every((names) =>
      names.some((name) => fields.includes(name)),
    );
  });
  if (headerIndex < 0) throw new Error('format');
  const headers = sheet.rows[headerIndex]!.map(normalization);
  const positions = Object.fromEntries(
    Object.entries(HEADERS).map(([key, names]) => [
      key,
      names.map((name) => headers.indexOf(name)).find((index) => index >= 0) ??
        -1,
    ]),
  ) as Record<keyof typeof HEADERS, number>;

  let skipped = 0;
  const payments: Payment[] = [];
  for (const [index, row] of sheet.rows.slice(headerIndex + 1).entries()) {
    const field = (name: keyof typeof HEADERS) =>
      row[positions[name]]?.trim() ?? '';
    const time = normalizedTime(field('date'), sheet.date1904);
    if (!time) {
      if (/^\d/.test(field('date'))) skipped++;
      continue;
    }
    const status = field('status');
    const category = field('category');
    const description = field('description');
    const direction = field('direction');
    const cents = readCents(field('amount'));
    // 退款状态常同时出现在原支出和单独的退款记录中。
    const refund =
      /^(?:退款|退货|退回)/.test(category) ||
      (direction !== '支出' && /^(?:退款|退货)/.test(description)) ||
      (/退款成功/.test(status) && direction !== '支出');
    const kind = refund || direction === '收入' ? 'income' : 'expense';
    if (
      !cents ||
      /关闭|待支付|未支付|支付失败|交易失败|退款失败|已撤销|退款中|已取消/.test(
        status,
      ) ||
      (!refund && direction !== '收入' && direction !== '支出')
    ) {
      skipped++;
      continue;
    }
    const merchant = field('merchant').slice(0, 200);
    const externalId = cleanOrderId(field('externalId'));
    const orderId = cleanOrderId(field('orderId'));
    const accountLabel = field('account');
    const account = (
      accountLabel && accountLabel !== '/'
        ? `${PLATFORM_NAMES[platform]} · ${accountLabel}`
        : PLATFORM_NAMES[platform]
    ).slice(0, 200);
    const id = externalId
      ? `${platform}:${kind}:${externalId}`
      : `${platform}:row:${time}:${kind}:${cents}:${(orderId || merchant || description).slice(0, 65)}:${index}`;
    payments.push({
      entry: {
        id,
        date: time.slice(0, 10),
        kind,
        category: (category && !['商户消费', '即时到账交易'].includes(category)
          ? category
          : categorize(`${merchant} ${description}`)
        ).slice(0, 200),
        account,
        to: '',
        cents,
        note: [merchant, description, field('note')]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 1000),
        statement: { platform, time, merchant, orderId, externalId },
      },
      time,
      status,
      refund,
      refundCents:
        !refund && kind === 'expense' ? readCents(field('refund')) : 0,
      refundTime: normalizedTime(field('updated'), sheet.date1904),
      fullRefund:
        !refund && /^(?:已)?(?:全额退款|已退款|退款成功)$/.test(status),
    });
  }

  const refundIds = new Map<Payment, Payment>();
  const expenses = payments.filter(({ entry }) => entry.kind === 'expense');
  for (const payment of payments.filter(({ refund }) => refund)) {
    const original = findRefundExpense(payment, expenses);
    if (original) refundIds.set(payment, original);
  }
  const refundedExpenses = new Set(refundIds.values());
  const rows: StatementRow[] = [];
  for (const payment of payments) {
    const original = refundIds.get(payment);
    if (
      payment.fullRefund &&
      payment.refundCents === 0 &&
      !refundedExpenses.has(payment)
    ) {
      skipped++;
      continue;
    }
    rows.push({
      entry: original
        ? matchRefund(payment.entry, original.entry)
        : payment.entry,
      time: payment.time,
      status: payment.status,
      refund: payment.refund ? (original ? 'matched' : 'unmatched') : null,
    });
    if (
      payment.refundCents &&
      payment.refundCents <= payment.entry.cents &&
      payment.refundTime &&
      !refundedExpenses.has(payment)
    ) {
      const entry = matchRefund(
        {
          ...payment.entry,
          id: `${payment.entry.id}:refund`,
          kind: 'income',
          date: payment.refundTime.slice(0, 10),
          cents: payment.refundCents,
          statement: { ...payment.entry.statement!, time: payment.refundTime },
        },
        payment.entry,
      );
      rows.push({
        entry,
        time: payment.refundTime,
        status: payment.status,
        refund: 'matched',
      });
    }
  }
  return { rows, skipped };
}

function findRefundExpense(
  refund: Payment,
  expenses: Payment[],
): Payment | undefined {
  const metadata = refund.entry.statement!;
  const possible = expenses.filter(
    ({ entry, time }) =>
      time <= refund.time && entry.cents >= refund.entry.cents,
  );
  const exact = possible.filter(
    ({ entry }) =>
      (metadata.orderId && metadata.orderId === entry.statement?.orderId) ||
      (metadata.externalId &&
        metadata.externalId === entry.statement?.externalId),
  );
  return exact.length === 1 ? exact[0] : undefined;
}

function matchRefund(refund: LedgerEntry, expense: LedgerEntry): LedgerEntry {
  return { ...refund, category: expense.category, refundOf: expense.id };
}

function cleanOrderId(value: string): string {
  // 某些 Excel 账单用前置单引号保护长订单号。
  return value.replace(/^'/, '').match(/^[a-z\d_-]{4,80}$/i)?.[0] ?? '';
}

function readCents(value: string): number {
  try {
    return parseMoney(
      value
        .normalize('NFKC')
        .replace(/[¥￥,\s]/g, '')
        .replace(/^-/, ''),
    );
  } catch {
    return 0;
  }
}

function normalizedTime(value: string, date1904: boolean): string {
  if (/^\d{4,5}(?:\.\d+)?$/.test(value)) {
    const serial = Number(value);
    const adjusted = date1904 ? serial + 1462 : serial;
    return new Date(
      Date.UTC(1899, 11, 30) + Math.round(adjusted * 86400) * 1000,
    )
      .toISOString()
      .slice(0, 19)
      .replace('T', ' ');
  }
  const match = value.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):([0-5]\d)(?::([0-5]\d))?)?$/,
  );
  if (!match) return '';
  const [, year, month, day, hour = '0', minutes = '00', seconds = '00'] =
    match;
  const date = `${year}-${month!.padStart(2, '0')}-${day!.padStart(2, '0')}`;
  return validDay(date) && Number(hour) < 24
    ? `${date} ${hour.padStart(2, '0')}:${minutes}:${seconds}`
    : '';
}

function categorize(text: string): string {
  if (/超市|便利店|生鲜/.test(text)) return '日用百货';
  if (/餐饮|咖啡|奶茶|饭店|外卖|美团/.test(text)) return '餐饮';
  if (/滴滴|出租车|地铁|公交|火车票|高铁/.test(text)) return '交通';
  if (/医院|药房|门诊|药店/.test(text)) return '医疗';
  return '其他';
}

export function statementDuplicate(
  entry: LedgerEntry,
  existing: LedgerEntry[],
): 'exact' | 'possible' | null {
  if (existing.some((other) => other.id === entry.id)) return 'exact';
  const meta = entry.statement;
  if (!meta) return null;
  return existing.some((other) => {
    if (
      entry.date !== other.date ||
      entry.kind !== other.kind ||
      entry.cents !== other.cents
    )
      return false;
    const otherMeta = other.statement;
    if (otherMeta?.platform === meta.platform)
      return (
        !meta.externalId &&
        meta.time === otherMeta.time &&
        meta.merchant === otherMeta.merchant
      );
    if (!meta.merchant) return false;
    return (
      (otherMeta && !!meta.orderId && meta.orderId === otherMeta.orderId) ||
      otherMeta?.merchant === meta.merchant ||
      (!otherMeta && other.note.includes(meta.merchant))
    );
  })
    ? 'possible'
    : null;
}

export function linkStatementRefund(
  row: StatementRow,
  existing: LedgerEntry[],
): StatementRow {
  const meta = row.entry.statement;
  if (row.refund !== 'unmatched' || !meta) return row;
  const matching = existing.filter((expense) => {
    const from = expense.statement;
    return (
      expense.kind === 'expense' &&
      expense.cents >= row.entry.cents &&
      from?.platform === meta.platform &&
      from.time <= meta.time &&
      ((meta.orderId && from.orderId === meta.orderId) ||
        (meta.externalId && from.externalId === meta.externalId))
    );
  });
  return matching.length === 1
    ? { ...row, entry: matchRefund(row.entry, matching[0]!), refund: 'matched' }
    : row;
}
