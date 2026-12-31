import { countTokens as countO200k } from 'gpt-tokenizer/encoding/o200k_base';
import type { TokenizerId, TokenizerInfo } from './types.js';

let cl100kCounter: ((text: string) => number) | null = null;
let cl100kPromise: Promise<void> | null = null;

export const TOKENIZER_CATALOG: Record<TokenizerId, TokenizerInfo> = {
  o200k_base: {
    id: 'o200k_base',
    label: 'OpenAI o200k_base',
    provider: 'OpenAI',
    models: 'GPT-4o, GPT-4.1, GPT-5, o3, o4-mini',
    accuracy: 'exact',
    note: 'Exact local BPE count via gpt-tokenizer (o200k_base).',
  },
  cl100k_base: {
    id: 'cl100k_base',
    label: 'OpenAI cl100k_base',
    provider: 'OpenAI',
    models: 'GPT-4, GPT-3.5-turbo, text-embedding-3',
    accuracy: 'exact',
    note: 'Exact local BPE count via gpt-tokenizer (cl100k_base, lazy-loaded).',
  },
  claude_approx: {
    id: 'claude_approx',
    label: 'Claude (Approx.)',
    provider: 'Anthropic',
    models: 'Claude 3.5 / 3.7 / 4 Sonnet & Opus',
    accuracy: 'approximate',
    note: 'Approximate token estimate calibrated from o200k_base (~1.08× for JSON, ~1.04× for prose). Anthropic does not publish a local BPE vocab.',
  },
  gemini_approx: {
    id: 'gemini_approx',
    label: 'Gemini (Approx.)',
    provider: 'Google',
    models: 'Gemini 2.5 Pro / Flash',
    accuracy: 'approximate',
    note: 'Approximate token estimate calibrated from o200k_base (~1.02× for JSON, ~1.00× for prose). Google uses SentencePiece server-side.',
  },
};

export const TOKENIZER_IDS: readonly TokenizerId[] = [
  'o200k_base',
  'cl100k_base',
  'claude_approx',
  'gemini_approx',
];

export function isTokenizerId(value: string): value is TokenizerId {
  return value in TOKENIZER_CATALOG;
}

/**
 * Returns true if the requested tokenizer's exact encoder is already loaded in memory.
 */
export function isTokenizerLoaded(id: TokenizerId): boolean {
  if (id === 'cl100k_base') return cl100kCounter !== null;
  return true;
}

/**
 * Lazily loads optional BPE vocabularies (currently cl100k_base) so the initial
 * web bundle only ships o200k_base upfront.
 */
export async function ensureTokenizerLoaded(id: TokenizerId): Promise<void> {
  if (id !== 'cl100k_base' || cl100kCounter !== null) return;
  if (!cl100kPromise) {
    cl100kPromise = import('gpt-tokenizer/encoding/cl100k_base').then((mod) => {
      cl100kCounter = mod.countTokens;
    });
  }
  await cl100kPromise;
}

function isJsonHeavy(text: string): boolean {
  const sample = text.length > 2000 ? text.slice(0, 2000) : text;
  if (sample.length === 0) return false;
  let structural = 0;
  for (let i = 0; i < sample.length; i++) {
    const ch = sample[i];
    if (ch === '{' || ch === '}' || ch === '[' || ch === ']' || ch === '"' || ch === ':') {
      structural++;
    }
  }
  return structural / sample.length >= 0.08;
}

function rawCount(text: string, tokenizer: TokenizerId): number {
  if (!text) return 0;
  switch (tokenizer) {
    case 'o200k_base':
      return countO200k(text);
    case 'cl100k_base':
      if (cl100kCounter) return cl100kCounter(text);
      // Temporary estimate if called synchronously before ensureTokenizerLoaded('cl100k_base').
      return Math.round(countO200k(text) * 1.03);
    case 'claude_approx': {
      const base = countO200k(text);
      const factor = isJsonHeavy(text) ? 1.08 : 1.04;
      return Math.round(base * factor);
    }
    case 'gemini_approx': {
      const base = countO200k(text);
      const factor = isJsonHeavy(text) ? 1.02 : 1.0;
      return Math.round(base * factor);
    }
  }
}

/**
 * Counts tokens for the given text and tokenizer.
 */
export function countTokens(text: string, tokenizer: TokenizerId = 'o200k_base'): number {
  return rawCount(text, tokenizer);
}

/**
 * Returns a memoized token counter function for fast repeated counts within one audit run.
 */
export function createTokenCounter(tokenizer: TokenizerId = 'o200k_base'): (text: string) => number {
  const cache = new Map<string, number>();
  return (text: string) => {
    if (!text) return 0;
    const hit = cache.get(text);
    if (hit !== undefined) return hit;
    const value = rawCount(text, tokenizer);
    if (cache.size < 10_000) {
      cache.set(text, value);
    }
    return value;
  };
}

/**
 * Counts tokens across all supported tokenizers in one call.
 */
export function countAllTokenizers(text: string): Record<TokenizerId, number> {
  if (!text) {
    return {
      o200k_base: 0,
      cl100k_base: 0,
      claude_approx: 0,
      gemini_approx: 0,
    };
  }
  const o200k = countO200k(text);
  const cl100k = cl100kCounter ? cl100kCounter(text) : Math.round(o200k * 1.03);
  const jsonHeavy = isJsonHeavy(text);
  return {
    o200k_base: o200k,
    cl100k_base: cl100k,
    claude_approx: Math.round(o200k * (jsonHeavy ? 1.08 : 1.04)),
    gemini_approx: Math.round(o200k * (jsonHeavy ? 1.02 : 1.0)),
  };
}
