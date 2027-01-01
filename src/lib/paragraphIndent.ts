const PARAGRAPH_INDENT = '\u3000\u3000';

export function paragraphIndentEdit(text: string, start: number, end: number, key: string) {
  if (!Number.isInteger(start) || start < 0 || start !== end || end > text.length) return null;
  const before = text.slice(0, start);
  const lineStart = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) + 1;
  const prefix = before.slice(lineStart);
  if (key === 'Tab' ? !/^[ \t\u00a0\u3000]*$/.test(prefix)
    : key !== ' ' || !/^[ \u00a0]$/.test(prefix)) return null;
  return { start: lineStart, end: start, text: PARAGRAPH_INDENT };
}

export function indentTextareaParagraph(element: HTMLTextAreaElement, key: string): string | null {
  const edit = paragraphIndentEdit(element.value, element.selectionStart, element.selectionEnd, key);
  if (!edit) return null;
  if (element.value.slice(edit.start, edit.end) === edit.text) return element.value;
  element.setSelectionRange(edit.start, edit.end);
  let inserted = false;
  try {
    // Native insertion keeps the browser's typing/undo behavior where supported.
    inserted = document.execCommand('insertText', false, edit.text);
  } catch { /* Fall back to the standard textarea range API. */ }
  if (!inserted) element.setRangeText(edit.text, edit.start, edit.end, 'end');
  return element.value;
}

export function indentEditableParagraph(element: HTMLElement, key: string): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const caret = selection.getRangeAt(0);
  if (!element.contains(caret.startContainer)) return false;

  // Enter may create a text newline, a br, or a nested paragraph depending on
  // the webview. Only use this prefix to detect indentation; never rewrite it.
  const caretElement = caret.startContainer.nodeType === Node.ELEMENT_NODE
    ? caret.startContainer as Element : caret.startContainer.parentElement;
  const block = caretElement?.closest('div, p');
  const paragraph = block && element.contains(block) ? block : element;
  const prefixRange = caret.cloneRange();
  prefixRange.selectNodeContents(paragraph);
  prefixRange.setEnd(caret.startContainer, caret.startOffset);
  const fragment = prefixRange.cloneContents();
  fragment.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
  fragment.querySelectorAll('div, p').forEach((node) => node.prepend('\n'));
  const prefix = fragment.textContent ?? '';
  const edit = paragraphIndentEdit(prefix, prefix.length, prefix.length, key);
  if (!edit) return false;
  if (prefix.slice(edit.start) === edit.text) return true;

  const replacementRange = caret.cloneRange();
  let remaining = prefix.length - edit.start;
  if (remaining > 0) {
    const previous: { node: Text; end: number }[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const text = node as Text;
      if (node === caret.startContainer) {
        previous.push({ node: text, end: caret.startOffset });
        break;
      }
      if (caret.comparePoint(node, text.length) > 0) break;
      previous.push({ node: text, end: text.length });
    }
    for (let index = previous.length - 1; index >= 0; index -= 1) {
      const part = previous[index];
      if (remaining <= part.end) {
        replacementRange.setStart(part.node, part.end - remaining);
        remaining = 0;
        break;
      }
      remaining -= part.end;
    }
    if (remaining) return false;
  }
  selection.removeAllRanges();
  selection.addRange(replacementRange);
  let inserted = false;
  try {
    inserted = document.execCommand('insertText', false, edit.text);
  } catch { /* The range fallback preserves the rest of the article. */ }
  if (!inserted) {
    replacementRange.deleteContents();
    const text = document.createTextNode(edit.text);
    replacementRange.insertNode(text);
    replacementRange.setStartAfter(text);
    replacementRange.collapse(true);
    selection.removeAllRanges();
    selection.addRange(replacementRange);
  }
  element.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}
