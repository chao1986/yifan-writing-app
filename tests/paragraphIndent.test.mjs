import assert from 'node:assert/strict';
import test from 'node:test';
import { paragraphIndentEdit } from '../src/lib/paragraphIndent.ts';

function apply(text, key, start = text.length, end = start) {
  const edit = paragraphIndentEdit(text, start, end, key);
  return edit ? text.slice(0, edit.start) + edit.text + text.slice(edit.end) : text;
}

test('Tab inserts two character-width spaces at a paragraph start without changing returns', () => {
  assert.equal(apply('', 'Tab'), '　　');
  assert.equal(apply('前段。\r\n\r\n', 'Tab'), '前段。\r\n\r\n　　');
  assert.equal(apply('前段。\n后段。', 'Tab', 4), '前段。\n　　后段。');
});

test('the second leading space converts the pair to Chinese paragraph indentation', () => {
  assert.equal(paragraphIndentEdit('', 0, 0, ' '), null);
  assert.equal(apply(' ', ' '), '　　');
  assert.equal(apply('前段。\n ', ' '), '前段。\n　　');
  assert.equal(apply('前段。\n\u00a0', ' '), '前段。\n　　');
});

test('ordinary spaces, non-start Tab and selected text keep their native behavior', () => {
  assert.equal(paragraphIndentEdit('段落中', 3, 3, 'Tab'), null);
  assert.equal(paragraphIndentEdit('段落中 ', 4, 4, ' '), null);
  assert.equal(paragraphIndentEdit('　　', 2, 2, ' '), null);
  assert.equal(paragraphIndentEdit('待替换文字', 0, 5, 'Tab'), null);
  assert.equal(paragraphIndentEdit('待替换文字', 0, 5, ' '), null);
});

test('repeated Tab does not accumulate extra paragraph indentation', () => {
  assert.equal(apply('　　', 'Tab'), '　　');
  assert.equal(apply('前段。\n  ', 'Tab'), '前段。\n　　');
  assert.equal(apply('\n', 'Tab', 0), '　　\n');
});
