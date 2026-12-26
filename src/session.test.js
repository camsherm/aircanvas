import test from 'node:test';
import assert from 'node:assert/strict';
import { EditHistory, sessionPreferences, writeSession } from './session.js';

test('undo and redo preserve sculpture and its caption without retaining mutable references', () => {
  const history = new EditHistory();
  const original = { sculpture: { strokes: [{ points: [{ x: 1 }] }] }, preset: 'bloom' };
  history.record(original);
  original.sculpture.strokes[0].points[0].x = 99;
  const edited = { sculpture: { strokes: [] }, preset: '' };
  assert.equal(history.undo(edited).sculpture.strokes[0].points[0].x, 1);
  edited.sculpture.strokes.push({});
  assert.deepEqual(history.redo(original), { sculpture: { strokes: [] }, preset: '' });
});
test('new edits invalidate redo and history is bounded', () => {
  const history = new EditHistory(3);
  for (let i = 0; i < 5; i++) history.record({ i });
  assert.deepEqual(history.past, [{ i: 2 }, { i: 3 }, { i: 4 }]);
  history.undo({ i: 5 });
  assert.equal(history.canRedo, true);
  history.record({ i: 6 });
  assert.equal(history.canRedo, false);
  assert.equal(new EditHistory().undo({}), null);
});
test('old saves migrate preferences and malformed settings use bounded defaults', () => {
  const defaults = { color: '#eaa579', width: 0.05, kind: 'silk', paused: false };
  assert.deepEqual(sessionPreferences({ theme: 'dusk', preset: 'bloom', touched: true }, defaults), {
    ...defaults,
    theme: 'dusk',
    preset: 'bloom',
    touched: true,
    tool: 'draw',
    symmetry: 'none',
  });
  const bad = sessionPreferences(
    {
      theme: {},
      preset: 'invalid',
      preferences: { color: 'bad', width: Infinity, kind: 'bad', tool: 'bad', paused: 'false' },
    },
    defaults,
  );
  assert.equal(bad.width, 0.05);
  assert.equal(bad.paused, false);
  assert.equal(bad.preset, '');
});
test('storage failures are reported without changing the current session', () => {
  const snapshot = { sculpture: { strokes: [] } };
  assert.equal(
    writeSession(
      {
        setItem() {
          throw new Error('Quota exceeded');
        },
      },
      'key',
      snapshot,
    ),
    false,
  );
  let saved;
  assert.equal(
    writeSession(
      {
        setItem(key, value) {
          saved = [key, value];
        },
      },
      'key',
      snapshot,
    ),
    true,
  );
  assert.deepEqual(JSON.parse(saved[1]), snapshot);
});
