import type { Tiktoken } from 'js-tiktoken/lite';

const RANKS = {
  o200k_base: () => import('js-tiktoken/ranks/o200k_base'),
  cl100k_base: () => import('js-tiktoken/ranks/cl100k_base'),
  p50k_base: () => import('js-tiktoken/ranks/p50k_base'),
} as const;

export type TokenEncoding = keyof typeof RANKS;
export const TOKEN_ENCODINGS = Object.keys(RANKS) as TokenEncoding[];
export const MAX_TOKEN_TEXT_LENGTH = 1_000_000;
export const DEFAULT_TOKEN_ENCODING: TokenEncoding = 'o200k_base';
export const DEFAULT_CONTEXT_LIMIT = 128_000;

export type TokenCountRequest = {
  text: string;
  encoding: TokenEncoding;
};

export type TokenCountResult = {
  encoding: TokenEncoding;
  count: number;
  preview: number[];
};

const encoders = new Map<TokenEncoding, Promise<Tiktoken>>();

function loadEncoder(encoding: TokenEncoding): Promise<Tiktoken> {
  const cached = encoders.get(encoding);
  if (cached) return cached;
  const loading = Promise.all([import('js-tiktoken/lite'), RANKS[encoding]()])
    .then(([{ Tiktoken }, { default: ranks }]) => new Tiktoken(ranks))
    .catch((error: unknown) => {
      encoders.delete(encoding);
      throw error;
    });
  encoders.set(encoding, loading);
  return loading;
}

export async function countTextTokens({
  text,
  encoding,
}: TokenCountRequest): Promise<TokenCountResult> {
  if (text.length > MAX_TOKEN_TEXT_LENGTH) throw new Error('LIMIT');
  if (text.length === 0) return { encoding, count: 0, preview: [] };
  const encoder = await loadEncoder(encoding);
  // 把形似保留标记的输入按普通文本编码。
  const tokens = encoder.encode(text, [], []);
  return { encoding, count: tokens.length, preview: tokens.slice(0, 128) };
}

type TokenBudget = {
  inputTokens: number;
  outputTokens: number;
  contextLimit: number;
  inputPrice: number | null;
  outputPrice: number | null;
};

export function calculateTokenBudget({
  inputTokens,
  outputTokens,
  contextLimit,
  inputPrice,
  outputPrice,
}: TokenBudget) {
  const totalTokens = inputTokens + outputTokens;
  const inputCost =
    inputPrice === null ? null : (inputTokens / 1e6) * inputPrice;
  const outputCost =
    outputPrice === null ? null : (outputTokens / 1e6) * outputPrice;
  const totalCost =
    (inputCost === null && inputTokens > 0) ||
    (outputCost === null && outputTokens > 0) ||
    (inputCost === null && outputCost === null)
      ? null
      : (inputCost ?? 0) + (outputCost ?? 0);

  return {
    totalTokens,
    remainingTokens: contextLimit - totalTokens,
    usedShare: totalTokens / contextLimit,
    inputCost,
    outputCost,
    totalCost,
  };
}
