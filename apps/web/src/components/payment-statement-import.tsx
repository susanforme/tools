import {
  linkStatementRefund,
  loadPaymentStatement,
  statementDuplicate,
  type PaymentPlatform,
  type StatementResult,
  type StatementRow,
} from '@/lib/payment-statement';
import type { LedgerEntry } from '@/lib/organizer-records';
import { StringParam, useQueryParam } from '@/hooks/useQueryParams';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChoiceField } from './calculator-ui';
import { OrganizerInput } from './organizer-store';
import { Button } from './ui/button';
import { Checkbox } from './ui/checkbox';
import { Input } from './ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui/table';

type PreviewRow = StatementRow & {
  selected: boolean;
  duplicate: 'exact' | 'possible' | null;
};
const PAGE_SIZE = 30;

export function PaymentStatementImport({
  entries,
  onImport,
}: {
  entries: LedgerEntry[];
  onImport: (rows: LedgerEntry[]) => boolean;
}) {
  const { t } = useTranslation();
  const tr = (key: string) => t(`paymentStatement.${key}`);
  const [requestedPlatform, setPlatform] = useQueryParam<PaymentPlatform>(
    'statement',
    StringParam,
    'wechat',
  );
  const platform = requestedPlatform === 'alipay' ? 'alipay' : 'wechat';
  const [preview, setPreview] = useState<PreviewRow[]>([]);
  const [result, setResult] = useState<StatementResult | null>(null);
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const operation = useRef(0);

  useEffect(
    () => () => {
      operation.current += 1;
    },
    [],
  );

  async function read(file: File, source: PaymentPlatform) {
    const id = ++operation.current;
    setBusy(true);
    setMessage('');
    setPreview([]);
    setResult(null);
    setPage(0);
    try {
      const parsed = await loadPaymentStatement(file, source);
      if (id !== operation.current) return;
      const prior = [...entries];
      const rows = parsed.rows.map((raw): PreviewRow => {
        const row = linkStatementRefund(raw, entries);
        const duplicate = statementDuplicate(row.entry, prior);
        if (!duplicate) prior.push(row.entry);
        return { ...row, duplicate, selected: duplicate === null };
      });
      setResult(parsed);
      setPreview(rows);
    } catch (error) {
      if (id === operation.current)
        setMessage(
          tr((error as Error).message === 'limits' ? 'limits' : 'formatError'),
        );
    } finally {
      if (id === operation.current) setBusy(false);
    }
  }

  const categories = new Map(
    preview
      .filter((row) => row.entry.kind === 'expense')
      .map((row) => [row.entry.id, row.entry.category]),
  );
  const seen = new Set(entries.map(({ id }) => id));
  const selected: LedgerEntry[] = [];
  for (const row of preview) {
    if (!row.selected || seen.has(row.entry.id)) continue;
    const expense = row.entry.refundOf;
    seen.add(row.entry.id);
    selected.push(
      expense
        ? {
            ...row.entry,
            category: categories.get(expense) ?? row.entry.category,
          }
        : row.entry,
    );
  }

  function update(index: number, fields: Partial<PreviewRow>) {
    setPreview((rows) =>
      rows.map((row, current) =>
        current === index ? { ...row, ...fields } : row,
      ),
    );
  }

  return (
    <section className="space-y-3 rounded-lg border p-4">
      <h2 className="font-semibold">{tr('title')}</h2>
      <div className="flex flex-wrap items-end gap-3">
        <ChoiceField
          label={tr('source')}
          value={platform}
          options={[
            { value: 'wechat', label: tr('wechat') },
            { value: 'alipay', label: tr('alipay') },
          ]}
          onChange={(value) => setPlatform(value as PaymentPlatform)}
        />
        <OrganizerInput
          label={tr('file')}
          type="file"
          accept=".csv,.xlsx"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void read(file, platform);
            event.target.value = '';
          }}
        />
      </div>
      {busy && (
        <p role="status" className="text-sm">
          {tr('reading')}
        </p>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {result && (
        <>
          <p className="text-sm text-muted-foreground">
            {t('paymentStatement.summary', {
              count: preview.length,
              skipped: result.skipped,
              selected: selected.length,
            })}
          </p>
          {preview.length > 0 && (
            <>
              <Table>
                <TableHeader>
                  <TableRow>
                    {[
                      'select',
                      'time',
                      'category',
                      'amount',
                      'description',
                      'status',
                    ].map((key) => (
                      <TableHead key={key}>{tr(key)}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview
                    .slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
                    .map((row, offset) => {
                      const index = page * PAGE_SIZE + offset;
                      return (
                        <TableRow key={index}>
                          <TableCell>
                            <Checkbox
                              aria-label={t('paymentStatement.selectRow', {
                                row: index + 1,
                              })}
                              checked={row.selected}
                              disabled={row.duplicate === 'exact'}
                              onCheckedChange={(checked) =>
                                update(index, { selected: checked === true })
                              }
                            />
                          </TableCell>
                          <TableCell className="whitespace-nowrap">
                            {row.time}
                          </TableCell>
                          <TableCell>
                            <Input
                              aria-label={tr('category')}
                              className="min-w-28"
                              maxLength={200}
                              value={row.entry.category}
                              disabled={row.refund === 'matched'}
                              onChange={(event) =>
                                update(index, {
                                  entry: {
                                    ...row.entry,
                                    category: event.target.value,
                                  },
                                })
                              }
                            />
                          </TableCell>
                          <TableCell className="whitespace-nowrap tabular-nums">
                            {row.entry.kind === 'income' ? '+' : '−'}
                            {(row.entry.cents / 100).toFixed(2)}
                          </TableCell>
                          <TableCell className="max-w-72 whitespace-normal break-words">
                            {row.entry.note}
                          </TableCell>
                          <TableCell className="whitespace-normal">
                            {[
                              row.status,
                              row.refund && tr(row.refund),
                              row.duplicate && tr(row.duplicate),
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  onClick={() => {
                    if (onImport(selected)) {
                      setResult(null);
                      setPreview([]);
                      setMessage(
                        t('paymentStatement.added', { count: selected.length }),
                      );
                    } else setMessage(tr('saveError'));
                  }}
                  disabled={
                    !selected.length || selected.length + entries.length > 5000
                  }
                >
                  {tr('confirm')}
                </Button>
                {selected.length + entries.length > 5000 && (
                  <span className="text-sm text-destructive">
                    {tr('ledgerLimit')}
                  </span>
                )}
                {preview.length > PAGE_SIZE && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={page === 0}
                      onClick={() => setPage(page - 1)}
                    >
                      {tr('previous')}
                    </Button>
                    <span className="text-sm">
                      {page + 1} / {Math.ceil(preview.length / PAGE_SIZE)}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={(page + 1) * PAGE_SIZE >= preview.length}
                      onClick={() => setPage(page + 1)}
                    >
                      {tr('next')}
                    </Button>
                  </>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
