import { describe, expect, it } from 'vitest';
import { generateKeyBetween, generateNKeysBetween, comparePositions } from '../src/shared/fractionalIndex.js';

describe('fractionalIndex', () => {
  it('generates initial midpoint when both bounds are null', () => {
    expect(generateKeyBetween(null, null)).toBe('V');
  });

  it('maintains strict ordering across 1000 consecutive appends', () => {
    const keys = [generateKeyBetween(null, null)];
    for (let i = 0; i < 1000; i++) {
      const next = generateKeyBetween(keys[keys.length - 1], null);
      expect(keys[keys.length - 1] < next).toBe(true);
      expect(next.endsWith('0')).toBe(false);
      keys.push(next);
    }
  });

  it('maintains strict ordering across 1000 consecutive prepends', () => {
    const keys = [generateKeyBetween(null, null)];
    for (let i = 0; i < 1000; i++) {
      const prev = generateKeyBetween(null, keys[0]);
      expect(prev < keys[0]).toBe(true);
      expect(prev.endsWith('0')).toBe(false);
      keys.unshift(prev);
    }
  });

  it('maintains strict ordering across 500 consecutive midpoint insertions', () => {
    let left = generateKeyBetween(null, null);
    let right = generateKeyBetween(left, null);
    for (let i = 0; i < 500; i++) {
      const mid = generateKeyBetween(left, right);
      expect(left < mid).toBe(true);
      expect(mid < right).toBe(true);
      expect(mid.endsWith('0')).toBe(false);
      if (i % 2 === 0) left = mid;
      else right = mid;
    }
  });

  it('handles tight adjacent bounds such as "1" and "11"', () => {
    const mid = generateKeyBetween('1', '11');
    expect('1' < mid && mid < '11').toBe(true);
    expect(mid.endsWith('0')).toBe(false);
  });

  it('generates N balanced sorted keys', () => {
    const keys = generateNKeysBetween(null, null, 15);
    expect(keys).toHaveLength(15);
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i - 1] < keys[i]).toBe(true);
    }
  });

  it('breaks ties deterministically by id', () => {
    const items = [
      { id: 'b', position: 'V' },
      { id: 'a', position: 'V' },
      { id: 'c', position: 'F' },
    ];
    items.sort(comparePositions);
    expect(items.map((x) => x.id)).toEqual(['c', 'a', 'b']);
  });
});
