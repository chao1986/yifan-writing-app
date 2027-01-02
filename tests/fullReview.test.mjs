import assert from 'node:assert/strict';
import test from 'node:test';
import { changeFullSuggestions, undoFullReviewBatch } from '../src/lib/fullReview.ts';

const suggestion = (id, original, replacement, extra = {}) => ({
  id, original, replacement, kind: '语句替换', reason: '原因', location: '正文', status: 'pending', occurrence: 0, ...extra,
});
const state = () => ({ content: '　　甲。\r\n\r\n　　乙。\r\n', suggestions: [suggestion('a', '甲。', '新甲。'), suggestion('b', '乙。', '新乙。')] });

test('accept all retains resolved items until save and undo restores exact text and choices', () => {
  const before = state();
  const result = changeFullSuggestions(before, ['a', 'b'], 'accepted');
  assert.equal(result.state.content, '　　新甲。\r\n\r\n　　新乙。\r\n');
  assert.equal(result.state.suggestions.length, 2);
  assert.deepEqual(result.state.suggestions.map(item => item.status), ['accepted', 'accepted']);
  assert.deepEqual(undoFullReviewBatch(result.state, { action: 'accepted', before, after: result.state }), before);
});

test('ignore all retains items and its undo returns every item to its previous state', () => {
  const before = state();
  const result = changeFullSuggestions(before, ['a', 'b'], 'ignored');
  assert.equal(result.state.content, before.content);
  assert.deepEqual(result.state.suggestions.map(item => item.status), ['ignored', 'ignored']);
  assert.deepEqual(undoFullReviewBatch(result.state, { action: 'ignored', before, after: result.state }), before);
});

test('accept, ignore, undo ignore, undo accept walks back both bulk operations', () => {
  const before = state();
  const accepted = changeFullSuggestions(before, ['a', 'b'], 'accepted').state;
  const ignored = changeFullSuggestions(accepted, ['a', 'b'], 'ignored').state;
  assert.equal(ignored.content, before.content);
  const backToAccepted = undoFullReviewBatch(ignored, { action: 'ignored', before: accepted, after: ignored });
  assert.deepEqual(backToAccepted, accepted);
  assert.deepEqual(undoFullReviewBatch(backToAccepted, { action: 'accepted', before, after: accepted }), before);
});

test('a single accepted or ignored item can return to pending without changing another item', () => {
  const before = state();
  const accepted = changeFullSuggestions(before, ['a'], 'accepted').state;
  assert.deepEqual(accepted.suggestions.map(item => item.status), ['accepted', 'pending']);
  const undone = changeFullSuggestions(accepted, ['a'], 'pending').state;
  assert.equal(undone.content, before.content);
  assert.deepEqual(undone.suggestions.map(item => item.status), ['pending', 'pending']);
  const ignored = changeFullSuggestions(undone, ['b'], 'ignored').state;
  const unignored = changeFullSuggestions(ignored, ['b'], 'pending').state;
  assert.equal(unignored.content, before.content);
  assert.deepEqual(unignored.suggestions.map(item => item.status), ['pending', 'pending']);
});

test('mixed pre-existing choices are preserved when undoing a later bulk operation', () => {
  const before = changeFullSuggestions(state(), ['a'], 'accepted').state;
  const result = changeFullSuggestions(before, ['a', 'b'], 'ignored');
  assert.deepEqual(result.state.suggestions.map(item => item.status), ['ignored', 'ignored']);
  assert.deepEqual(undoFullReviewBatch(result.state, { action: 'ignored', before, after: result.state }), before);
});

test('visible target IDs leave a previously saved decision untouched', () => {
  const before = { content: '已采用。甲。', suggestions: [
    suggestion('saved', '旧句。', '已采用。', { status: 'accepted', appliedOccurrence: 0 }),
    suggestion('pending', '甲。', '新甲。'),
  ] };
  const result = changeFullSuggestions(before, ['pending'], 'ignored');
  assert.equal(result.state.content, before.content);
  assert.equal(result.state.suggestions[0].status, 'accepted');
  assert.equal(result.state.suggestions[1].status, 'ignored');
});

test('repeated quotes stay aligned across individual choices and reversals', () => {
  const before = { content: '甲。甲。乙。', suggestions: [suggestion('a', '甲。', '乙。'), suggestion('b', '甲。', '丙。', { occurrence: 1 })] };
  const first = changeFullSuggestions(before, ['a'], 'accepted').state;
  const second = changeFullSuggestions(first, ['b'], 'accepted').state;
  assert.equal(second.content, '乙。丙。乙。');
  const undone = changeFullSuggestions(second, ['a'], 'pending').state;
  assert.equal(undone.content, '甲。丙。乙。');
  assert.deepEqual(undone.suggestions.map(item => item.status), ['pending', 'accepted']);
});

test('invalid or overlapping edits remain unresolved and never redirect to another copy', () => {
  const before = { content: '甲乙。甲乙。', suggestions: [suggestion('outer', '甲乙。', '新句。'), suggestion('inner', '乙', '丁')] };
  const result = changeFullSuggestions(before, ['outer', 'inner'], 'accepted');
  assert.equal(result.state.content, '甲丁。甲乙。');
  assert.deepEqual(result.failedIds, ['outer']);
  const retry = changeFullSuggestions(result.state, ['outer'], 'accepted');
  assert.equal(retry.state.content, result.state.content);
  assert.equal(retry.state.suggestions[0].status, 'pending');
  assert.deepEqual(retry.failedIds, ['outer']);
  assert.deepEqual(undoFullReviewBatch(result.state, { action: 'accepted', before, after: result.state }), before);
});

test('unsafe paragraph changes stay pending while valid suggestions can be processed', () => {
  const before = { content: '甲。\n\n乙。\n\n丙。', suggestions: [suggestion('a', '甲。\n\n乙。', '合并一段。'), suggestion('b', '丙。', '新丙。')] };
  const result = changeFullSuggestions(before, ['a', 'b'], 'accepted');
  assert.equal(result.state.content, '甲。\n\n乙。\n\n新丙。');
  assert.deepEqual(result.state.suggestions.map(item => item.status), ['pending', 'accepted']);
  assert.deepEqual(result.failedIds, ['a']);
});

test('bulk undo refuses to overwrite later text or suggestion decisions', () => {
  const before = state();
  const after = changeFullSuggestions(before, ['a', 'b'], 'accepted').state;
  const batch = { action: 'accepted', before, after };
  assert.throws(() => undoFullReviewBatch({ ...after, content: after.content + '后来输入。' }, batch), /发生变化/);
  const changed = { ...after, suggestions: after.suggestions.map(item => ({ ...item, status: 'ignored' })) };
  assert.throws(() => undoFullReviewBatch(changed, batch), /发生变化/);
});
