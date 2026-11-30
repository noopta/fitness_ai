// Chat typing feel — "Thread" (design handoff option 1b): the pure parts.
//
// classifyKeystroke  one TextInput.onChangeText step, diffed against the
//                    previous value: a character, a space or a deletion, and
//                    where the caret ends up (the end of the edit).
// streamLines        a streaming reply as lines of whole words. While the
//                    reply is still arriving, the word being typed is held
//                    back; light markdown (#, **, __, `, list bullets) is
//                    stripped or turned into "•" until the reply settles.

export type KeyKind = 'char' | 'space' | 'delete';

export function classifyKeystroke(prev: string, next: string): { kind: KeyKind; caret: number } | null {
  if (prev === next) return null;
  let p = 0;
  const max = Math.min(prev.length, next.length);
  while (p < max && prev[p] === next[p]) p++;
  let s = 0;
  while (s < max - p && prev[prev.length - 1 - s] === next[next.length - 1 - s]) s++;
  const inserted = next.slice(p, next.length - s);
  const caret = next.length - s;
  if (!inserted) return { kind: 'delete', caret };
  return { kind: /\s$/.test(inserted) ? 'space' : 'char', caret };
}

export interface StreamLine { kind: 'text' | 'blank'; words: string[] }

export function streamLines(text: string, done: boolean): StreamLine[] {
  let t = text;
  if (!done) { const cut = t.search(/\S+$/); if (cut >= 0) t = t.slice(0, cut); }
  return t.split('\n').map((raw) => {
    const line = raw
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^(\s*)[*\-•]\s+/, '$1• ')
      .replace(/\*\*|__|`/g, '');
    const words = line.split(/\s+/).filter(Boolean);
    return words.length ? { kind: 'text' as const, words } : { kind: 'blank' as const, words: [] };
  });
}

/** Words in the lines, for the pacer and the progress hairline. */
export const streamWordCount = (lines: StreamLine[]): number => lines.reduce((n, l) => n + l.words.length, 0);
