import { describe, expect, it } from 'vitest';
import {
  countAllTokenizers,
  countTokens,
  createTokenCounter,
  ensureTokenizerLoaded,
  isTokenizerLoaded,
  TOKENIZER_CATALOG,
  TOKENIZER_IDS,
} from '../src/core';

describe('tokenizer', () => {
  it('loads cl100k_base lazily and counts tokens accurately for o200k_base and cl100k_base', async () => {
    const sample = '{"name":"list_files","inputSchema":{"type":"object"}}';
    expect(isTokenizerLoaded('o200k_base')).toBe(true);
    await ensureTokenizerLoaded('cl100k_base');
    expect(isTokenizerLoaded('cl100k_base')).toBe(true);
    expect(countTokens(sample, 'o200k_base')).toBeGreaterThan(5);
    expect(countTokens(sample, 'cl100k_base')).toBeGreaterThan(5);
    expect(countTokens('', 'o200k_base')).toBe(0);
  });

  it('marks OpenAI tokenizers exact and Claude/Gemini approximate', () => {
    expect(TOKENIZER_CATALOG.o200k_base.accuracy).toBe('exact');
    expect(TOKENIZER_CATALOG.cl100k_base.accuracy).toBe('exact');
    expect(TOKENIZER_CATALOG.claude_approx.accuracy).toBe('approximate');
    expect(TOKENIZER_CATALOG.gemini_approx.accuracy).toBe('approximate');
  });

  it('returns consistent memoized counts and all-tokenizer maps', () => {
    const counter = createTokenCounter('o200k_base');
    const text = 'Search GitHub issues and pull requests';
    expect(counter(text)).toBe(counter(text));
    const all = countAllTokenizers(text);
    for (const id of TOKENIZER_IDS) {
      expect(all[id]).toBeGreaterThan(0);
    }
    expect(all.o200k_base).toBe(counter(text));
  });
});
