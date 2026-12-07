/**
 * Lexicographical fractional indexing over base-62 ASCII digits ('0'-'9', 'A'-'Z', 'a'-'z').
 * ASCII code points match ALPHABET order ('0'=48 < '9'=57 < 'A'=65 < 'Z'=90 < 'a'=97 < 'z'=122),
 * so standard JS string comparison (`a < b`) and MongoDB binary/default string sort agree 100%.
 *
 * Invariant: generated keys NEVER end with '0' (index 0), which guarantees that for any
 * two distinct valid keys `a < b`, a strictly intermediate key always exists.
 */

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = ALPHABET.length; // 62
const MID_CHAR = ALPHABET[Math.floor(BASE / 2)]; // 'V' (31)

function charIndex(ch) {
  const idx = ALPHABET.indexOf(ch);
  if (idx === -1) {
    throw new Error(`Invalid fractional index character: "${ch}"`);
  }
  return idx;
}

function validateKey(key) {
  if (typeof key !== 'string' || key.length === 0) {
    throw new Error('Fractional index key must be a non-empty string');
  }
  if (key.endsWith('0')) {
    throw new Error(`Fractional index key cannot end with '0': "${key}"`);
  }
  for (let i = 0; i < key.length; i++) {
    charIndex(key[i]);
  }
}

/**
 * Generates a key strictly between `a` and `b` (`a < result < b`).
 * Either `a` or `b` (or both) may be `null` / `undefined`.
 */
export function generateKeyBetween(a, b) {
  if (a != null) validateKey(a);
  if (b != null) validateKey(b);
  if (a != null && b != null && a >= b) {
    throw new Error(`Invalid key order: "${a}" >= "${b}"`);
  }

  if (a == null && b == null) {
    return MID_CHAR;
  }

  let result = '';
  let i = 0;

  while (true) {
    const lo = a != null && i < a.length ? charIndex(a[i]) : 0;
    const hi = b != null && i < b.length ? charIndex(b[i]) : BASE;

    if (lo === hi) {
      result += ALPHABET[lo];
      i++;
      continue;
    }

    if (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      // Avoid ending the key with '0' (index 0)
      if (mid > 0) {
        return result + ALPHABET[mid];
      }
      result += ALPHABET[0];
      // Once lo=0 and mid=0, we are strictly below b[i] (>=2 only if hi>1),
      // actually hi-lo>1 means hi>=2 so mid>=1 when lo=0; guard kept for clarity.
      i++;
      continue;
    }

    // hi - lo === 1: must preserve prefix digit `lo` and continue within (a suffix, infinity)
    result += ALPHABET[lo];
    // After branching left of b at position i, b no longer bounds subsequent positions!
    b = null;
    i++;
  }
}

/**
 * Generates `n` evenly spaced keys strictly between `a` and `b`.
 */
export function generateNKeysBetween(a, b, n) {
  if (n <= 0) return [];
  if (n === 1) return [generateKeyBetween(a, b)];

  if (b == null) {
    let curr = generateKeyBetween(a, null);
    const out = [curr];
    for (let i = 1; i < n; i++) {
      curr = generateKeyBetween(curr, null);
      out.push(curr);
    }
    return out;
  }

  if (a == null) {
    let curr = generateKeyBetween(null, b);
    const out = [curr];
    for (let i = 1; i < n; i++) {
      curr = generateKeyBetween(null, curr);
      out.push(curr);
    }
    return out.reverse();
  }

  const midIdx = Math.floor(n / 2);
  const midKey = generateKeyBetween(a, b);
  return [
    ...generateNKeysBetween(a, midKey, midIdx),
    midKey,
    ...generateNKeysBetween(midKey, b, n - midIdx - 1),
  ];
}

/**
 * Deterministic comparator matching MongoDB sort `{ position: 1, _id: 1 }`.
 */
export function comparePositions(a, b) {
  if (a.position < b.position) return -1;
  if (a.position > b.position) return 1;
  const idA = String(a.id || a._id || '');
  const idB = String(b.id || b._id || '');
  if (idA < idB) return -1;
  if (idA > idB) return 1;
  return 0;
}
