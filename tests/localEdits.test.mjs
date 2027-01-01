import assert from 'node:assert/strict';
import test from 'node:test';
import { applyLocalEdit, undoLocalEdit } from '../src/lib/localEdits.ts';
import { findOccurrence } from '../src/lib/essayText.ts';

function makeSession(document, text, occurrence = 0) {
  return {
    id: 'selection-1', version: 2, original: text, text,
    offset: findOccurrence(document, text, occurrence), occurrence,
    document, draftText: text, rounds: [],
  };
}

function makeRound(id, replacement) {
  return {
    id, instruction: '修改这段', status: 'complete',
    suggestion: { id, kind: '局部修改', original: '', replacement, reason: '', location: '', status: 'pending' },
  };
}

test('switching between chat replies always replaces the same occurrence without duplication', () => {
  const original = '重复句。\n\n重复句。\n结尾。';
  const session = makeSession(original, '重复句。', 1);
  const b = makeRound('round-b', '重复句。增加细节。');
  const c = makeRound('round-c', '换一种写法。');
  const first = applyLocalEdit(original, session, b);
  assert.equal(first.text, '重复句。\n\n重复句。增加细节。\n结尾。');
  const repeated = applyLocalEdit(first.text, first.session, b);
  assert.equal(repeated.text, first.text);
  const second = applyLocalEdit(first.text, first.session, c);
  assert.equal(second.text, '重复句。\n\n换一种写法。\n结尾。');
  const olderReply = applyLocalEdit(second.text, second.session, b);
  assert.equal(olderReply.text, first.text);
  assert.equal(olderReply.session.appliedRoundId, 'round-b');
  assert.equal(olderReply.session.draftText, '重复句。增加细节。');
  assert.equal(session.text, '重复句。');
});

test('chat replacements retain every original paragraph separator and indentation', () => {
  const selected = '第一段。\r\n\r\n\t第二段。';
  const document = `开头。\r\n${selected}\r\n结尾。`;
  const result = applyLocalEdit(document, makeSession(document, selected), makeRound('b', '改写第一段。\n改写第二段。'));
  assert.equal(result.text, '开头。\r\n改写第一段。\r\n\r\n\t改写第二段。\r\n结尾。');
});

test('a reply cannot overwrite a document edited after its selection was captured', () => {
  const document = '前文。\n原句。\n后文。';
  const session = makeSession(document, '原句。');
  assert.throws(() => applyLocalEdit(`手动新增。\n${document}`, session, makeRound('b', '改写。')), /正文已经发生变化/);
  assert.equal(session.document, document);
});

test('a reply that merges paragraphs remains unapplied', () => {
  const document = '第一段。\n\n第二段。';
  const session = makeSession(document, document);
  assert.throws(() => applyLocalEdit(document, session, makeRound('b', '被合并的一段。')), /换行数量/);
});

test('undo restores the right occurrence and repeated apply does not add extra undo steps', () => {
  const document = '重复句。\n\n重复句。\n结尾。';
  const session = makeSession(document, '重复句。', 1);
  const round = makeRound('b', '重复句。扩写内容。');
  const accepted = applyLocalEdit(document, session, round);
  const repeated = applyLocalEdit(accepted.text, accepted.session, round);
  assert.equal(repeated.session.undoStack.length, 1);
  const undone = undoLocalEdit(repeated.text, repeated.session);
  assert.equal(undone.text, document);
  assert.equal(undone.session.text, '重复句。');
  assert.equal(undone.session.occurrence, 1);
  assert.equal(undone.session.appliedRoundId, undefined);
  assert.equal(undone.session.undoStack.length, 0);
  assert.throws(() => undoLocalEdit(undone.text, undone.session), /没有可以撤销/);
  assert.equal(applyLocalEdit(undone.text, undone.session, round).text, accepted.text);
});

test('undo walks back consecutive replacements while keeping the generated drafts available', () => {
  const document = '前文。\n原句。\n后文。';
  const first = applyLocalEdit(document, makeSession(document, '原句。'), makeRound('b', '第一种改写。'));
  const second = applyLocalEdit(first.text, first.session, makeRound('c', '第二种改写。'));
  const undoSecond = undoLocalEdit(second.text, second.session);
  assert.equal(undoSecond.text, first.text);
  assert.equal(undoSecond.session.appliedRoundId, 'b');
  assert.equal(undoSecond.session.draftText, '第二种改写。');
  const undoFirst = undoLocalEdit(undoSecond.text, undoSecond.session);
  assert.equal(undoFirst.text, document);
  assert.equal(undoFirst.session.draftText, '第二种改写。');
});

test('undo retains the exact original returns, blank lines and indentation', () => {
  const selected = '　　第一段。\r\n\r\n\t第二段。';
  const document = `前文。\r\n${selected}\r\n后文。`;
  const accepted = applyLocalEdit(document, makeSession(document, selected), makeRound('b', '新第一段。\n新第二段。'));
  assert.equal(undoLocalEdit(accepted.text, accepted.session).text, document);
});

test('undo refuses to overwrite later document edits', () => {
  const document = '原句。\n后文。';
  const accepted = applyLocalEdit(document, makeSession(document, '原句。'), makeRound('b', '改写后的句子。'));
  const edited = `${accepted.text}\n手动新增。`;
  assert.throws(() => undoLocalEdit(edited, accepted.session), /覆盖后续修改/);
  assert.equal(accepted.session.document, accepted.text);
  assert.equal(accepted.session.undoStack.length, 1);
});
