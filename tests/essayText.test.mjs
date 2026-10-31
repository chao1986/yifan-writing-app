import assert from 'node:assert/strict';
import test from 'node:test';
import { applyEdits, findOccurrence, occurrenceAt, preserveLineBreaks, replaceOccurrence } from '../src/lib/essayText.ts';

test('accepting a sentence leaves surrounding returns and blank lines unchanged', () => {
  const text = '\n　　开头。\n原句。\n\n\n结尾。\n';
  const accepted = replaceOccurrence(text, '原句。', '修改后的句子。');
  assert.equal(accepted, '\n　　开头。\n修改后的句子。\n\n\n结尾。\n');
  assert.equal(replaceOccurrence(accepted, '修改后的句子。', '原句。'), text);
});

test('multi-line changes keep the original CRLF, blank lines and indentation', () => {
  const original = '　　第一段。\r\n\r\n \r\n\t第二段。  \r\n';
  assert.equal(
    preserveLineBreaks(original, '新第一段。\n新第二段。'),
    '　　新第一段。\r\n\r\n \r\n\t新第二段。  \r\n',
  );
});

test('repeated acceptance/undo cycles retain the same paragraph structure', () => {
  const text = '前文。\n\n第一段。\n\n\n第二段。\n后文。';
  const original = '第一段。\n\n\n第二段。';
  const replacement = preserveLineBreaks(original, '第一段扩写。\n第二段扩写。');
  let current = text;
  for (let index = 0; index < 3; index += 1) {
    current = replaceOccurrence(current, original, replacement);
    assert.equal(current, '前文。\n\n第一段扩写。\n\n\n第二段扩写。\n后文。');
    current = replaceOccurrence(current, replacement, original);
    assert.equal(current, text);
  }
});

test('merged or split paragraphs are rejected rather than guessing return positions', () => {
  assert.throws(() => preserveLineBreaks('第一段。\n第二段。', '被合并的一段。'), /换行数量/);
  assert.throws(() => preserveLineBreaks('同一段。', '第一部分。\n第二部分。'), /换行数量/);
});

test('the selected occurrence is found across the entire document', () => {
  const text = '重复句。\n\n重复句。\n\n\n尾段。';
  assert.equal(findOccurrence(text, '重复句。', 1), 6);
  assert.equal(replaceOccurrence(text, '重复句。', '新句。', 1), '重复句。\n\n新句。\n\n\n尾段。');
  assert.equal(findOccurrence(text, ''), -1);
  assert.equal(replaceOccurrence(text, '', '新句。'), text);
});

test('occurrenceAt names the occurrence sitting at a given offset', () => {
  const text = '甲。甲。甲。';
  assert.equal(occurrenceAt(text, '甲。', 0), 0);
  assert.equal(occurrenceAt(text, '甲。', 2), 1);
  assert.equal(occurrenceAt(text, '甲。', 4), 2);
  assert.equal(occurrenceAt(text, '甲。', 1), -1);
  assert.equal(occurrenceAt(text, '', 0), -1);
});

test('undo restores the right copy when the replacement repeats differently', () => {
  // 甲。 appears twice, the replacement 乙。 already appears once. Reusing the
  // original occurrence (1) on the way back would rewrite the wrong sentence.
  const text = '甲。甲。乙。';
  const accepted = applyEdits(text, [{ id: 's1', target: '甲。', replacement: '乙。', occurrence: 1 }]);
  assert.equal(accepted.text, '甲。乙。乙。');
  // The inserted 乙。 lands ahead of the one already in the essay, so it is
  // occurrence 0 now even though the original was occurrence 1.
  assert.deepEqual(accepted.applied, [{ id: 's1', occurrence: 0 }]);
  const undone = applyEdits(accepted.text, [
    { id: 's1', target: '乙。', replacement: '甲。', occurrence: accepted.applied[0].occurrence },
  ]);
  assert.equal(undone.text, text);
  // Reusing suggestion.occurrence would have restored the wrong sentence.
  assert.equal(replaceOccurrence(accepted.text, '乙。', '甲。', 1), '甲。乙。甲。');
});

test('accepting everything keeps later occurrences aligned while the text shifts', () => {
  const text = '他很高兴。\n中间段。\n他很高兴。';
  const result = applyEdits(text, [
    { id: 's1', target: '他很高兴。', replacement: '他喜不自胜，笑得合不上嘴。', occurrence: 0 },
    { id: 's2', target: '他很高兴。', replacement: '他眉梢都扬了起来。', occurrence: 1 },
  ]);
  assert.equal(result.text, '他喜不自胜，笑得合不上嘴。\n中间段。\n他眉梢都扬了起来。');
  const occurrences = new Map(result.applied.map(({ id, occurrence }) => [id, occurrence]));
  assert.equal(occurrences.get('s1'), 0);
  assert.equal(occurrences.get('s2'), 0);
});

test('a batch accept then a batch undo round-trips the whole essay', () => {
  const text = '　　开头。\r\n重复句。\r\n\r\n重复句。\r\n结尾。';
  const accepted = applyEdits(text, [
    { id: 's1', target: '重复句。', replacement: '第一处改写。', occurrence: 0 },
    { id: 's2', target: '重复句。', replacement: '第二处改写。', occurrence: 1 },
    { id: 's3', target: '开头。', replacement: '新的开头。', occurrence: 0 },
  ]);
  assert.equal(accepted.text, '　　新的开头。\r\n第一处改写。\r\n\r\n第二处改写。\r\n结尾。');
  const undone = applyEdits(
    accepted.text,
    accepted.applied.map(({ id, occurrence }) => {
      const source = [
        { id: 's1', target: '第一处改写。', replacement: '重复句。' },
        { id: 's2', target: '第二处改写。', replacement: '重复句。' },
        { id: 's3', target: '新的开头。', replacement: '开头。' },
      ].find((item) => item.id === id);
      return { ...source, occurrence };
    }),
  );
  assert.equal(undone.text, text);
});

test('overlapping edits apply once instead of corrupting both spans', () => {
  const text = '山路很坚难。';
  const result = applyEdits(text, [
    { id: 's1', target: '很坚难', replacement: '很艰难', occurrence: 0 },
    { id: 's2', target: '坚难。', replacement: '艰难。', occurrence: 0 },
  ]);
  assert.equal(result.text, '山路很艰难。');
  assert.equal(result.applied.length, 1);
});

test('edits that no longer match the text are reported as not applied', () => {
  const result = applyEdits('改过的正文。', [
    { id: 's1', target: '原来的句子。', replacement: '新句子。', occurrence: 0 },
  ]);
  assert.equal(result.text, '改过的正文。');
  assert.deepEqual(result.applied, []);
});
