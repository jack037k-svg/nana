import { describe, expect, it } from 'vitest';
import { createSeededRng, shuffleArray } from './random';

describe('random helpers', () => {
  it('produces deterministic sequences for the same seed', () => {
    const a = createSeededRng(12345);
    const b = createSeededRng(12345);
    const seqA = [a(), a(), a(), a()];
    const seqB = [b(), b(), b(), b()];
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('shuffles without mutating the input array', () => {
    const input = [1, 2, 3, 4, 5, 6];
    const shuffled = shuffleArray(input, createSeededRng(42));
    expect(input).toEqual([1, 2, 3, 4, 5, 6]);
    expect([...shuffled].sort((x, y) => x - y)).toEqual(input);
  });
});
