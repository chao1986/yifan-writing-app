import type { ReviewSuggestion, SuggestionStatus } from '../types';
import { applyEdits, findOccurrence, occurrenceAt, preserveLineBreaks } from './essayText.ts';
import type { TextEdit } from './essayText.ts';

export type FullReviewState = { content: string; suggestions: ReviewSuggestion[] };
export type FullReviewBatch = {
  action: 'accepted' | 'ignored';
  before: FullReviewState;
  after: FullReviewState;
};

// A valid u32 that cannot address a real occurrence in an essay. An overlapping
// edit must not redirect a stale suggestion to another copy of the same quote.
const STALE_OCCURRENCE = 0xffff_ffff;

export function changeFullSuggestions(state: FullReviewState, ids: string[], status: SuggestionStatus) {
  const targets = new Set(ids);
  const plans: (TextEdit & { offset: number })[] = [];
  const replacements = new Map<string, string>();
  const failed = new Set<string>();
  const stateOnly = new Set<string>();
  const anchors = new Map(state.suggestions.map((item) => {
    const quote = item.status === 'accepted' ? item.replacement : item.original;
    const occurrence = item.status === 'accepted' ? item.appliedOccurrence ?? 0 : item.occurrence ?? 0;
    return [item.id, { offset: findOccurrence(state.content, quote, occurrence), length: quote.length }];
  }));

  for (const item of state.suggestions) {
    if (!targets.has(item.id) || item.status === status) continue;
    if (status !== 'accepted' && item.status !== 'accepted') {
      stateOnly.add(item.id);
      continue;
    }
    let replacement: string;
    try {
      replacement = status === 'accepted' ? preserveLineBreaks(item.original, item.replacement) : item.original;
    } catch {
      failed.add(item.id);
      continue;
    }
    const target = item.status === 'accepted' ? item.replacement : item.original;
    const occurrence = item.status === 'accepted' ? item.appliedOccurrence ?? 0 : item.occurrence ?? 0;
    const offset = findOccurrence(state.content, target, occurrence);
    if (offset < 0) { failed.add(item.id); continue; }
    plans.push({ id: item.id, target, replacement, occurrence, offset });
    if (status === 'accepted') replacements.set(item.id, replacement);
  }

  const result = applyEdits(state.content, plans);
  const landed = new Set(result.applied.map((item) => item.id));
  const applied = plans.filter((plan) => landed.has(plan.id));
  plans.filter((plan) => !landed.has(plan.id)).forEach((plan) => failed.add(plan.id));
  const changed = new Set([...landed, ...stateOnly]);
  const suggestions = state.suggestions.map((item) => {
    const next = changed.has(item.id)
      ? { ...item, status, replacement: replacements.get(item.id) ?? item.replacement }
      : { ...item };
    const anchor = anchors.get(item.id)!;
    let occurrence = STALE_OCCURRENCE;
    if (anchor.offset >= 0) {
      const overlap = applied.some((plan) => plan.id !== item.id
        && plan.offset < anchor.offset + anchor.length && plan.offset + plan.target.length > anchor.offset);
      if (!overlap) {
        const offset = anchor.offset + applied.filter((plan) => plan.offset < anchor.offset)
          .reduce((delta, plan) => delta + plan.replacement.length - plan.target.length, 0);
        occurrence = occurrenceAt(result.text, next.status === 'accepted' ? next.replacement : next.original, offset);
        if (occurrence < 0) occurrence = STALE_OCCURRENCE;
      }
    }
    if (next.status === 'accepted') next.appliedOccurrence = occurrence;
    else { next.occurrence = occurrence; next.appliedOccurrence = undefined; }
    return next;
  });
  return { state: { content: result.text, suggestions }, changedIds: [...changed], failedIds: [...failed] };
}

export function undoFullReviewBatch(current: FullReviewState, batch: FullReviewBatch): FullReviewState {
  if (current.content !== batch.after.content || JSON.stringify(current.suggestions) !== JSON.stringify(batch.after.suggestions)) {
    throw new Error('正文或建议已发生变化，无法撤销这次批量操作。');
  }
  return { content: batch.before.content, suggestions: batch.before.suggestions.map((item) => ({ ...item })) };
}
