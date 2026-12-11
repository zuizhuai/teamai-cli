import { describe, expect, it } from 'vitest';
import { boundedEnds, boundedTail } from './bounded-tail.js';

// The tail of a stream a provider keeps while it streams the whole of it (cases from sandcastle's
// tests/noSandboxOutputTail.test.ts, on chunks as a pipe delivers them).

function tailOf(chunks: string[], max?: number): string {
  const tail = boundedTail(max);

  for (const chunk of chunks) tail.push(chunk);

  return tail.text();
}

/** Whether `text` holds half of a character with the other half missing, which a reader cannot decode. */
function loneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);

    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(index + 1);

      if (next < 0xdc00 || next > 0xdfff) return true;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) return true;
  }

  return false;
}

describe('boundedTail', () => {
  it('is empty when nothing was pushed', () => {
    expect(tailOf([])).toBe('');
  });

  it('keeps every chunk, joined with no separator, while under its budget', () => {
    expect(tailOf(['ab', 'cd', 'ef\n'], 100)).toBe('abcdef\n');
  });

  it('drops the oldest chunks once the output passes its budget', () => {
    expect(tailOf(['aaaa\n', 'bbbb\n', 'cccc\n'], 10)).toBe('bbbb\ncccc\n');
  });

  it('stays within its budget over many chunks, keeping the newest', () => {
    const text = tailOf(Array.from({ length: 10_000 }, (_, index) => `line-${index}\n`), 50);

    expect(text.length).toBeLessThanOrEqual(50);
    expect(text).toMatch(/line-9999\n$/);
  });

  it('keeps only the end of one chunk longer than its budget', () => {
    expect(tailOf(['0123456789ABCDEF'], 10)).toBe('6789ABCDEF');
  });

  it('keeps only the end of an oversized chunk that follows others', () => {
    expect(tailOf(['hello\n', 'X'.repeat(100)], 10)).toBe('X'.repeat(10));
  });

  it('never starts with half a character', () => {
    // Each 😀 is two UTF-16 units; a cut at an odd count would keep the second half alone.
    const text = tailOf(['😀'.repeat(10)], 5);

    expect(text).toBe('😀😀');
    expect(text.codePointAt(0)).toBe(0x1f600);
  });

  it('keeps its whole budget, cutting the oldest chunk it still holds part of', () => {
    expect(tailOf(['aaaaaaaa', 'bbbb'], 10)).toBe('aaaaaabbbb');
  });

  it('keeps the last 64 Ki characters by default', () => {
    expect(tailOf(['y'.repeat(100_000)])).toHaveLength(64 * 1024);
  });
});

describe('the start and the end of a stream', () => {
  const endsOf = (chunks: string[]): string => {
    const ends = boundedEnds({ head: 4, tail: 3 });

    for (const chunk of chunks) ends.push(chunk);

    return ends.text();
  };

  it('keeps a stream no longer than both whole, however its chunks fall', () => {
    expect(endsOf(['ab', 'cdef', 'g'])).toBe('abcdefg');
  });

  it('keeps the start and the end of a longer one, a newline where the middle was', () => {
    expect(endsOf(['abc', 'defgh', 'ijk', 'lm'])).toBe('abcd\nklm');
  });

  it('keeps a stream that meets its budgets inside one character whole', () => {
    // Its seven code units fit head 4 + tail 3, and the cut would fall between the halves of the 😀 at units 4 and 5.
    expect(endsOf(['abc😀xy'])).toBe('abc😀xy');
  });

  it('keeps that stream whole however the chunks fall between the halves', () => {
    expect(endsOf(['abc\ud83d', '\ude00xy'])).toBe('abc😀xy');
    expect(endsOf(['abc', '😀xy'])).toBe('abc😀xy');
    expect(endsOf(['a', 'bc', '😀', 'x', 'y'])).toBe('abc😀xy');
  });

  it('cuts a longer stream between characters at both edges', () => {
    // The head would take the high half of the 😀 on its own, and the end would start with the low half.
    const text = endsOf(['abc😀xyz']);

    expect(text).toBe('abc\nxyz');
    expect(loneSurrogate(text)).toBe(false);
  });

  it('leaves no half character at the head across many characters of two units', () => {
    const text = endsOf(['😀'.repeat(10)]);

    expect(text).toBe('😀😀\n😀');
    expect(loneSurrogate(text)).toBe(false);
  });
});
