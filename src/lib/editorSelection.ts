import { readEditableText } from './essayText.ts';

export type EditorSelection = {
  element: HTMLElement;
  startNode: Node;
  startOffset: number;
  endNode: Node;
  endOffset: number;
  start: number;
  end: number;
  backward: boolean;
  scrollTop: number;
  html: string;
};

export function captureEditorSelection(element: HTMLElement): EditorSelection | null {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.commonAncestorContainer)) return null;
  const clone = element.cloneNode(true) as HTMLElement;
  const clonePoint = (node: Node): Node => {
    const path: number[] = [];
    while (node !== element && node.parentNode) {
      const parent = node.parentNode;
      path.unshift(Array.from(parent.childNodes).indexOf(node as ChildNode));
      node = parent;
    }
    return path.reduce<Node>((parent, index) => parent.childNodes[index], clone);
  };
  const startNode = clonePoint(range.startContainer);
  const endNode = clonePoint(range.endContainer);
  const marker = `\uFDD0${Math.random().toString(36)}-`;
  const startMarker = `${marker}start\uFDD1`;
  const endMarker = `${marker}end\uFDD1`;
  const endRange = document.createRange();
  endRange.setStart(endNode, range.endOffset);
  endRange.collapse(true);
  endRange.insertNode(document.createTextNode(endMarker));
  const startRange = document.createRange();
  startRange.setStart(startNode, range.startOffset);
  startRange.collapse(true);
  startRange.insertNode(document.createTextNode(startMarker));
  clone.removeAttribute('id');
  clone.removeAttribute('contenteditable');
  clone.setAttribute('aria-hidden', 'true');
  clone.setAttribute('inert', '');
  Object.assign(clone.style, {
    position: 'fixed', left: '-100000px', top: '0', opacity: '0', pointerEvents: 'none',
    height: 'auto', minHeight: '0', maxHeight: 'none', width: `${element.clientWidth}px`,
    whiteSpace: 'pre-wrap', overflow: 'visible',
  });
  // Measuring an offscreen clone uses the webview's own div/br newline rules
  // without changing the live article or its native undo history.
  document.body.append(clone);
  try {
    const marked = clone.innerText;
    const start = marked.indexOf(startMarker);
    const end = marked.indexOf(endMarker) - startMarker.length;
    if (start < 0 || end < start) return null;
    const length = readEditableText(element).length;
    return {
      element,
      startNode: range.startContainer, startOffset: range.startOffset,
      endNode: range.endContainer, endOffset: range.endOffset,
      start: Math.min(start, length), end: Math.min(end, length),
      backward: !range.collapsed && selection.anchorNode === range.endContainer
        && selection.anchorOffset === range.endOffset,
      scrollTop: element.scrollTop,
      html: element.innerHTML,
    };
  } finally {
    clone.remove();
  }
}

export function restoreEditorSelection(element: HTMLElement, bookmark: EditorSelection) {
  const pointAt = (offset: number): [Node, number] => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    let last: Text | null = null;
    while ((node = walker.nextNode())) {
      const text = node as Text;
      if (offset <= text.length) return [text, offset];
      offset -= text.length;
      last = text;
    }
    return last ? [last, last.length] : [element, 0];
  };
  const originalNodesRemain = element === bookmark.element && element.innerHTML === bookmark.html
    && element.contains(bookmark.startNode) && element.contains(bookmark.endNode);
  const start = originalNodesRemain ? [bookmark.startNode, bookmark.startOffset] as [Node, number] : pointAt(bookmark.start);
  const end = originalNodesRemain ? [bookmark.endNode, bookmark.endOffset] as [Node, number] : pointAt(bookmark.end);
  element.focus({ preventScroll: true });
  const selection = window.getSelection();
  if (!selection) return;
  const [anchor, focus] = bookmark.backward ? [end, start] : [start, end];
  selection.setBaseAndExtent(anchor[0], anchor[1], focus[0], focus[1]);
  element.scrollTop = bookmark.scrollTop;
}
