import { createFileRoute } from '@tanstack/react-router';
import { useEffect, useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChoiceField, Metric, NumberField } from '../components/calculator-ui';
import { Button } from '../components/ui/button';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '../components/ui/card';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import { useBoundedWorker } from '../hooks/use-bounded-worker';
import {
  NumberParam,
  StringParam,
  useQueryParams,
} from '../hooks/useQueryParams';
import {
  calculateTokenBudget,
  DEFAULT_CONTEXT_LIMIT,
  DEFAULT_TOKEN_ENCODING,
  MAX_TOKEN_TEXT_LENGTH,
  TOKEN_ENCODINGS,
  type TokenCountRequest,
  type TokenCountResult,
} from '../lib/token-counter';

export const Route = createFileRoute('/token-counter')({
  component: TokenCounterPage,
});

type TokenSettings = {
  encoding: string;
  context: number;
  output: number;
  inputPrice: number | null;
  outputPrice: number | null;
};

const QUERY = {
  encoding: StringParam,
  context: NumberParam,
  output: NumberParam,
  inputPrice: NumberParam,
  outputPrice: NumberParam,
};

const MAX_BUDGET_TOKENS = 1_000_000_000;
const createWorker = (): Worker =>
  new Worker(new URL('../workers/token-counter.worker.ts', import.meta.url), {
    type: 'module',
  });

function isWithinBudgetRange(
  value: number | undefined,
  min: number,
): value is number {
  return (
    value !== undefined &&
    Number.isInteger(value) &&
    value >= min &&
    value <= MAX_BUDGET_TOKENS
  );
}

function parsePrice(value: number | null | undefined): number | null {
  return value != null && Number.isFinite(value) && value >= 0 ? value : null;
}

function PriceField({
  label,
  placeholder,
  value,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: number | null;
  onChange: (value: number | null) => void;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        min={0}
        step="any"
        inputMode="decimal"
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(event) =>
          onChange(parsePrice(event.currentTarget.valueAsNumber))
        }
      />
    </div>
  );
}

function TokenCounterPage() {
  const { t, i18n } = useTranslation();
  const textId = useId();
  const [query, setQuery] = useQueryParams<TokenSettings>(QUERY);
  const [text, setText] = useState('');
  const { result, busy, error, clear, cancel, run } = useBoundedWorker<
    TokenCountRequest,
    TokenCountResult
  >(createWorker, 15_000);

  const encoding =
    TOKEN_ENCODINGS.find((item) => item === query.encoding) ??
    DEFAULT_TOKEN_ENCODING;
  const contextLimit = isWithinBudgetRange(query.context, 1)
    ? query.context
    : DEFAULT_CONTEXT_LIMIT;
  const outputTokens = isWithinBudgetRange(query.output, 0) ? query.output : 0;
  const inputPrice = parsePrice(query.inputPrice);
  const outputPrice = parsePrice(query.outputPrice);
  const exceedsLimit = text.length > MAX_TOKEN_TEXT_LENGTH;
  const tally = result?.encoding === encoding ? result : null;
  const budget = tally
    ? calculateTokenBudget({
        inputTokens: tally.count,
        outputTokens,
        contextLimit,
        inputPrice,
        outputPrice,
      })
    : null;

  useEffect(() => clear(), [encoding, clear]);

  const number = new Intl.NumberFormat(i18n.language);
  const percent = new Intl.NumberFormat(i18n.language, {
    style: 'percent',
    maximumFractionDigits: 2,
  });
  const dollars = new Intl.NumberFormat(i18n.language, {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 8,
  });
  const cost = (value: number | null): string =>
    value === null ? '—' : dollars.format(value);
  const updateText = (value: string): void => {
    setText(value);
    clear();
  };
  const errorMessage = exceedsLimit
    ? t('tokenCounter.errors.LIMIT')
    : error
      ? t(`tokenCounter.errors.${error}`, {
          defaultValue: t('tokenCounter.errors.WORKER_ERROR'),
        })
      : null;

  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-6">
      <div>
        <h1 className="text-2xl font-bold">{t('tokenCounter.title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('tokenCounter.desc')}
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-3">
        <ChoiceField
          label={t('tokenCounter.encoding')}
          value={encoding}
          onChange={(value) => setQuery({ encoding: value })}
          options={TOKEN_ENCODINGS.map((value) => ({
            value,
            label: t(`tokenCounter.encodings.${value}`),
          }))}
        />
        <NumberField
          label={t('tokenCounter.contextLimit')}
          value={contextLimit}
          onChange={(value) => {
            if (isWithinBudgetRange(value, 1)) setQuery({ context: value });
          }}
          min={1}
          max={MAX_BUDGET_TOKENS}
          step={1}
        />
        <NumberField
          label={t('tokenCounter.outputTokens')}
          value={outputTokens}
          onChange={(value) => {
            if (isWithinBudgetRange(value, 0)) setQuery({ output: value });
          }}
          max={MAX_BUDGET_TOKENS}
          step={1}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={textId}>{t('tokenCounter.inputText')}</Label>
        <Textarea
          id={textId}
          value={text}
          onChange={(event) => updateText(event.target.value)}
          placeholder={t('tokenCounter.placeholder')}
          aria-invalid={exceedsLimit}
          className="h-48 resize-y field-sizing-fixed font-mono"
        />
        <p className="text-sm text-muted-foreground">
          {t('tokenCounter.rawTextOnly')}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => run({ text, encoding })}
          disabled={busy || exceedsLimit}
        >
          {t(busy ? 'tokenCounter.counting' : 'tokenCounter.count')}
        </Button>
        {busy && (
          <Button variant="outline" onClick={cancel}>
            {t('tokenCounter.cancel')}
          </Button>
        )}
        <Button
          variant="outline"
          disabled={!text}
          onClick={() => updateText('')}
        >
          {t('tokenCounter.clear')}
        </Button>
      </div>
      {errorMessage && (
        <p
          role="alert"
          className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {errorMessage}
        </p>
      )}
      {tally && budget && (
        <section className="space-y-3" aria-live="polite">
          <div className="grid gap-3 md:grid-cols-3">
            <Metric
              label={t('tokenCounter.inputTokens')}
              value={number.format(tally.count)}
            />
            <Metric
              label={t('tokenCounter.totalTokens')}
              value={number.format(budget.totalTokens)}
            />
            <Metric
              label={t('tokenCounter.contextUsed')}
              value={percent.format(budget.usedShare)}
            />
          </div>
          <progress
            className="h-2 w-full accent-primary"
            aria-label={t('tokenCounter.contextUsed')}
            max={contextLimit}
            value={Math.min(budget.totalTokens, contextLimit)}
          />
          <p
            className={
              budget.remainingTokens < 0
                ? 'text-sm text-destructive'
                : 'text-sm text-muted-foreground'
            }
          >
            {t(
              budget.remainingTokens < 0
                ? 'tokenCounter.overBudget'
                : 'tokenCounter.remaining',
              { value: number.format(Math.abs(budget.remainingTokens)) },
            )}
          </p>
        </section>
      )}
      <Card>
        <CardHeader>
          <CardTitle>{t('tokenCounter.prices')}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <PriceField
              label={t('tokenCounter.inputPrice')}
              placeholder={t('tokenCounter.pricePlaceholder')}
              value={inputPrice}
              onChange={(value) => setQuery({ inputPrice: value })}
            />
            <PriceField
              label={t('tokenCounter.outputPrice')}
              placeholder={t('tokenCounter.pricePlaceholder')}
              value={outputPrice}
              onChange={(value) => setQuery({ outputPrice: value })}
            />
          </div>
          {budget && (
            <div className="grid gap-3 md:grid-cols-3">
              <Metric
                label={t('tokenCounter.inputCost')}
                value={cost(budget.inputCost)}
              />
              <Metric
                label={t('tokenCounter.outputCost')}
                value={cost(budget.outputCost)}
              />
              <Metric
                label={t('tokenCounter.totalCost')}
                value={cost(budget.totalCost)}
              />
            </div>
          )}
        </CardContent>
      </Card>
      {tally && tally.preview.length > 0 && (
        <details className="rounded-md border px-4 py-3">
          <summary className="cursor-pointer text-sm font-medium">
            {t('tokenCounter.preview')}
          </summary>
          <p className="mt-2 break-all rounded-sm bg-muted p-2 font-mono text-sm">
            {tally.preview.join(', ')}
          </p>
          {tally.preview.length < tally.count && (
            <p className="mt-2 text-xs text-muted-foreground">
              {t('tokenCounter.previewLimit', { count: tally.preview.length })}
            </p>
          )}
        </details>
      )}
    </div>
  );
}
