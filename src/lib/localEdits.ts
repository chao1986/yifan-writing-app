import type { ReviewSuggestion } from '../types';
import { occurrenceAt, preserveLineBreaks } from './essayText.ts';

export type LocalEditRound = {
  id: string;
  instruction: string;
  status: 'pending' | 'complete' | 'error';
  suggestion?: ReviewSuggestion;
  error?: string;
};

export type LocalEditSession = {
  id: string;
  version: number;
  original: string;
  text: string;
  offset: number;
  occurrence: number;
  document: string;
  draftText: string;
  rounds: LocalEditRound[];
  appliedRoundId?: string;
  baseRoundId?: string;
  undoStack?: {
    text: string;
    occurrence: number;
    appliedRoundId?: string;
  }[];
};

// Every candidate replaces the same tracked selection, including after an older
// candidate has already been applied. Never locate it by its generated wording.
export function applyLocalEdit(document: string, session: LocalEditSession, round: LocalEditRound) {
  if (!round.suggestion || round.status !== 'complete') {
    throw new Error('这条回复还没有可替换的内容。');
  }
  if (document !== session.document
    || document.slice(session.offset, session.offset + session.text.length) !== session.text) {
    throw new Error('正文已经发生变化，请重新选择需要修改的文字。');
  }
  const replacement = preserveLineBreaks(session.text, round.suggestion.replacement);
  if (session.appliedRoundId === round.id && replacement === session.text) {
    return { text: document, session };
  }
  const text = `${document.slice(0, session.offset)}${replacement}${document.slice(session.offset + session.text.length)}`;
  const occurrence = occurrenceAt(text, replacement, session.offset);
  if (occurrence < 0) {
    throw new Error('这段文字与相邻内容重复，请重新选择完整的句子或段落后修改。');
  }
  return {
    text,
    session: {
      ...session,
      text: replacement,
      occurrence,
      document: text,
      draftText: replacement,
      appliedRoundId: round.id,
      baseRoundId: round.id,
      undoStack: [...(session.undoStack ?? []), {
        text: session.text,
        occurrence: session.occurrence,
        appliedRoundId: session.appliedRoundId,
      }],
    },
  };
}

export function undoLocalEdit(document: string, session: LocalEditSession) {
  const stack = session.undoStack ?? [];
  const previous = stack[stack.length - 1];
  if (!previous) throw new Error('当前没有可以撤销的局部替换。');
  if (document !== session.document
    || document.slice(session.offset, session.offset + session.text.length) !== session.text) {
    throw new Error('正文已发生变化，暂不能撤销，以免覆盖后续修改。');
  }
  const text = `${document.slice(0, session.offset)}${previous.text}${document.slice(session.offset + session.text.length)}`;
  return {
    text,
    session: {
      ...session,
      text: previous.text,
      occurrence: previous.occurrence,
      document: text,
      appliedRoundId: previous.appliedRoundId,
      undoStack: stack.slice(0, -1),
    },
  };
}
