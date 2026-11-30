import { describe, it, expect } from 'vitest';
import { classifyKeystroke, streamLines, streamWordCount, estimateTextWidth } from '../src/typing';

describe('classifyKeystroke', () => {
  it('a typed character at the end', () => {
    expect(classifyKeystroke('hel', 'hell')).toEqual({ kind: 'char', caret: 4 });
  });
  it('a space', () => {
    expect(classifyKeystroke('hello', 'hello ')).toEqual({ kind: 'space', caret: 6 });
  });
  it('a deletion at the end and in the middle', () => {
    expect(classifyKeystroke('hello', 'hell')).toEqual({ kind: 'delete', caret: 4 });
    expect(classifyKeystroke('hello', 'helo')).toEqual({ kind: 'delete', caret: 3 });
  });
  it('an insertion mid-text puts the caret after it', () => {
    expect(classifyKeystroke('helo', 'hello')).toEqual({ kind: 'char', caret: 4 });
    expect(classifyKeystroke('ab', 'aXb')).toEqual({ kind: 'char', caret: 2 });
  });
  it('a repeated letter is still one insertion', () => {
    expect(classifyKeystroke('aa', 'aaa')).toEqual({ kind: 'char', caret: 3 });
  });
  it('autocorrect replacing a word with a trailing space counts as a space', () => {
    expect(classifyKeystroke('teh', 'the ')).toEqual({ kind: 'space', caret: 4 });
  });
  it('paste and clear', () => {
    expect(classifyKeystroke('', 'pasted text')).toEqual({ kind: 'char', caret: 11 });
    expect(classifyKeystroke('gone', '')).toEqual({ kind: 'delete', caret: 0 });
  });
  it('no change', () => {
    expect(classifyKeystroke('same', 'same')).toBeNull();
  });
});

describe('streamLines', () => {
  it('holds back the word still arriving', () => {
    expect(streamLines('Sleep first. Two ear', false)).toEqual([{ kind: 'text', words: ['Sleep', 'first.', 'Two'] }]);
  });
  it('shows every word once done', () => {
    expect(streamLines('Sleep first. Two earlier', true)[0].words).toEqual(['Sleep', 'first.', 'Two', 'earlier']);
  });
  it('a trailing space means the last word is whole', () => {
    expect(streamLines('Got it. ', false)[0].words).toEqual(['Got', 'it.']);
  });
  it('keeps lines and blank lines, strips light markdown', () => {
    const lines = streamLines('## Plan\n\n- **Bench** 4 × 5\nkeep `squats`', true);
    expect(lines).toEqual([
      { kind: 'text', words: ['Plan'] },
      { kind: 'blank', words: [] },
      { kind: 'text', words: ['•', 'Bench', '4', '×', '5'] },
      { kind: 'text', words: ['keep', 'squats'] },
    ]);
    expect(streamWordCount(lines)).toBe(8);
  });
  it('nothing whole yet', () => {
    expect(streamWordCount(streamLines('Mor', false))).toBe(0);
  });
});

describe('estimateTextWidth', () => {
  it('is zero for nothing and grows with the text', () => {
    expect(estimateTextWidth('')).toBe(0);
    expect(estimateTextWidth('hello')).toBeLessThan(estimateTextWidth('hello world'));
  });
  it('is close to Inter 17 for an ordinary sentence (about 8.5–9.5 pt a character)', () => {
    const s = 'how should I train my squat this week';
    const per = estimateTextWidth(s) / s.length;
    expect(per).toBeGreaterThan(7.5);
    expect(per).toBeLessThan(10);
  });
  it('narrow, wide and full-width glyphs differ', () => {
    expect(estimateTextWidth('iiii')).toBeLessThan(estimateTextWidth('mmmm'));
    expect(estimateTextWidth('日本')).toBeCloseTo(34, 0);
  });
  it('scales with the font size', () => {
    expect(estimateTextWidth('abc', 34)).toBeCloseTo(estimateTextWidth('abc', 17) * 2, 5);
  });
});
