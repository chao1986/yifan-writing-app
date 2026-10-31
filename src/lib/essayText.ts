export function countEssayCharacters(content: string): number {
  return Array.from(content.replace(/\s/g, '')).length;
}

// Treat line separators as document content, not HTML paragraph spacing.
export function readEditableText(element: HTMLElement): string {
  const text = element.innerText;
  // The final br gives a trailing empty line a caret position. It is not a
  // document newline and may be removed by the browser when the user types.
  const tail = element.lastChild;
  if (tail instanceof Element && tail.hasAttribute('data-editor-tail') && text.endsWith('\n')) {
    return text.slice(0, -1);
  }
  return text;
}

export function findOccurrence(text: string, target: string, occurrence = 0): number {
  if (!target || !Number.isInteger(occurrence) || occurrence < 0) return -1;
  let cursor = 0;
  for (let index = 0; index <= occurrence; index += 1) {
    const match = text.indexOf(target, cursor);
    if (match < 0 || index === occurrence) return match;
    cursor = match + target.length;
  }
  return -1;
}

export function replaceOccurrence(text: string, target: string, replacement: string, occurrence = 0) {
  const match = findOccurrence(text, target, occurrence);
  if (match < 0) return text;
  return `${text.slice(0, match)}${replacement}${text.slice(match + target.length)}`;
}

// Which occurrence of `target` starts exactly at `offset`, counting the same way
// findOccurrence scans. Returns -1 when no occurrence can address that position.
export function occurrenceAt(text: string, target: string, offset: number): number {
  if (!target) return -1;
  let cursor = 0;
  let index = 0;
  while (cursor <= text.length) {
    const match = text.indexOf(target, cursor);
    if (match < 0 || match > offset) return -1;
    if (match === offset) return index;
    cursor = match + target.length;
    index += 1;
  }
  return -1;
}

export type TextEdit = {
  id: string;
  target: string;
  replacement: string;
  occurrence?: number;
};

// Resolve every offset against the incoming text, then rewrite right to left so
// earlier offsets stay valid. Reports where each replacement landed so the same
// edit can be reverted later, even when the text repeats itself.
export function applyEdits(text: string, edits: TextEdit[]) {
  const resolved = edits
    .map((edit) => ({ edit, offset: findOccurrence(text, edit.target, edit.occurrence ?? 0) }))
    .filter((item) => item.offset >= 0)
    .sort((left, right) => right.offset - left.offset);

  const placed: { id: string; offset: number; replacement: string }[] = [];
  let next = text;
  let guard = Number.POSITIVE_INFINITY;

  for (const { edit, offset } of resolved) {
    // Overlaps an edit already written to its right; annotations never pair two
    // suggestions to the same span, so skip instead of corrupting both.
    if (offset + edit.target.length > guard) continue;
    next = `${next.slice(0, offset)}${edit.replacement}${next.slice(offset + edit.target.length)}`;
    const delta = edit.replacement.length - edit.target.length;
    placed.forEach((item) => {
      item.offset += delta;
    });
    placed.push({ id: edit.id, offset, replacement: edit.replacement });
    guard = offset;
  }

  return {
    text: next,
    applied: placed.map((item) => ({
      id: item.id,
      occurrence: occurrenceAt(next, item.replacement, item.offset),
    })),
  };
}

// Pair rewritten lines with the original lines; keep every original separator,
// blank line and indentation. A merged paragraph cannot be safely split by guessing.
export function preserveLineBreaks(original: string, replacement: string): string {
  const originalLines = original.split(/\r\n|\r|\n/).filter((line) => line.trim());
  const replacementLines = replacement.split(/\r\n|\r|\n/).filter((line) => line.trim());
  if (originalLines.length !== replacementLines.length) {
    throw new Error('这条建议改变了原文的段落或换行数量，无法保留原有回车。请按原段落重新生成建议。');
  }
  let index = 0;
  return original.replace(/[^\r\n]+/g, (line) => {
    if (!line.trim()) return line;
    const indent = line.match(/^\s*/)?.[0] ?? '';
    const trailing = line.match(/\s*$/)?.[0] ?? '';
    return `${indent}${replacementLines[index++].trim()}${trailing}`;
  });
}
