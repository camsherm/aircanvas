import test from 'node:test';
import assert from 'node:assert/strict';
import { SculptureCollection } from './collection.js';
import { RibbonPhysics } from './physics.js';

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    values,
  };
}
function sculpture() {
  const physics = new RibbonPhysics();
  physics.beginStroke({ color: '#aabbcc', kind: 'silk', width: 0.05 });
  physics.addPoint({ x: 0, y: 0, z: 0 });
  physics.addPoint({ x: 1, y: 1, z: 1 });
  physics.endStroke();
  return physics.serialize();
}
const validThumbnail = 'data:image/jpeg;base64,/9j/2Q==';

test('named snapshots round-trip with sculpture, environment, thumbnail and bounded view', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage });
  const result = library.save({
    name: '  Afternoon\n study  ',
    sculpture: sculpture(),
    thumbnail: validThumbnail,
    theme: 'dusk',
    view: { x: 0.5, y: Math.PI * 8 + 0.2, zoom: 9 },
  });
  assert.equal(result.ok, true);
  assert.equal(result.entry.name, 'Afternoon study');
  assert.equal(result.entry.theme, 'dusk');
  assert.equal(result.entry.thumbnail, validThumbnail);
  assert.ok(Math.abs(result.entry.view.y - 0.2) < 1e-12);
  assert.equal(result.entry.view.zoom, 9);
  assert.equal(new Date(result.entry.createdAt).toISOString(), result.entry.createdAt);
  assert.equal(new RibbonPhysics().restore(result.entry.sculpture), true);
  assert.deepEqual(new SculptureCollection({ storage }).list().entries, result.entries);
});

test('saving or reading never exposes mutable stored snapshots', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage });
  const input = sculpture();
  const saved = library.save({ name: 'Original', sculpture: input });
  input.strokes[0].points[0].x = 5;
  saved.entry.sculpture.strokes[0].points[0].x = 4;
  saved.entries[0].name = 'Modified';
  const firstRead = library.list();
  assert.equal(firstRead.entries[0].name, 'Original');
  assert.equal(firstRead.entries[0].sculpture.strokes[0].points[0].x, 0);
  firstRead.entries[0].sculpture.strokes.length = 0;
  assert.equal(library.list().entries[0].sculpture.strokes.length, 1);
});

test('capacity never evicts old sculptures and independent instances read the latest collection', () => {
  const storage = memoryStorage();
  const first = new SculptureCollection({ storage });
  const second = new SculptureCollection({ storage });
  const ids = [];
  for (let index = 0; index < 12; index++) {
    const result = (index % 2 ? first : second).save({ name: `Study ${index + 1}`, sculpture: sculpture() });
    assert.equal(result.ok, true);
    ids.push(result.entry.id);
  }
  const before = storage.getItem(first.key);
  assert.equal(first.save({ name: 'Thirteenth', sculpture: sculpture() }).error.code, 'collection_full');
  assert.equal(storage.getItem(first.key), before);
  assert.deepEqual(
    first.list().entries.map((entry) => entry.id),
    ids.reverse(),
  );
});

test('malformed stored collections remain untouched, including partially valid entries and duplicate IDs', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage });
  const entry = library.save({ sculpture: sculpture() }).entry;
  const invalidValues = [
    '',
    '{unfinished',
    'null',
    JSON.stringify({ version: 2, entries: [] }),
    JSON.stringify({ version: 1, entries: [entry, { ...entry, id: 'other-id-123', sculpture: {} }] }),
    JSON.stringify({ version: 1, entries: [entry, entry] }),
  ];
  for (const value of invalidValues) {
    storage.setItem(library.key, value);
    assert.equal(library.list().error.code, 'corrupt_collection');
    assert.equal(library.save({ sculpture: sculpture() }).error.code, 'corrupt_collection');
    assert.equal(library.remove(entry.id).error.code, 'corrupt_collection');
    assert.equal(library.restoreEntry(entry).error.code, 'corrupt_collection');
    assert.equal(storage.getItem(library.key), value);
  }
});

test('storage read and quota errors surface without losing the previous collection', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage });
  const saved = library.save({ name: 'Keep me', sculpture: sculpture() });
  const before = storage.getItem(library.key);
  storage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  assert.equal(library.save({ sculpture: sculpture() }).error.code, 'save_failed');
  assert.equal(library.remove(saved.entry.id).error.code, 'save_failed');
  assert.equal(storage.getItem(library.key), before);
  assert.equal(library.list().entries[0].name, 'Keep me');
  storage.getItem = () => {
    throw new Error('SecurityError');
  };
  assert.equal(library.list().error.code, 'read_failed');
  assert.equal(library.save({ sculpture: sculpture() }).error.code, 'read_failed');
  assert.equal(new SculptureCollection().list().error.code, 'read_failed');
});

test('names remain plain data and previews reject external, executable and oversized sources', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage });
  const name = '<img src=x onerror=alert(1)>';
  assert.equal(library.save({ name, sculpture: sculpture() }).entry.name, name);
  assert.equal(library.save({ name: '🪷'.repeat(60), sculpture: sculpture() }).entry.name, '🪷'.repeat(48));
  assert.equal(library.save({ name: ' \n ', sculpture: sculpture() }).entry.name, 'Untitled sculpture');
  assert.equal(library.save({ name: {}, sculpture: sculpture() }).error.code, 'invalid_name');
  const before = storage.getItem(library.key);
  for (const thumbnail of [
    'https://example.com/image.jpg',
    'data:image/svg+xml,<svg onload="alert(1)"/>',
    'javascript:alert(1)',
    'data:image/jpeg;base64,/9j/' + 'A'.repeat(82_000),
  ]) {
    assert.equal(library.save({ sculpture: sculpture(), thumbnail }).error.code, 'invalid_thumbnail');
  }
  assert.equal(storage.getItem(library.key), before);
});

test('invalid sculpture, theme and camera values fail before touching storage', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage });
  library.save({ sculpture: sculpture() });
  const before = storage.getItem(library.key);
  const badShape = sculpture();
  badShape.strokes[0].points[0].x = Infinity;
  assert.equal(library.save(null).error.code, 'invalid_sculpture');
  assert.equal(library.save({ sculpture: badShape }).error.code, 'invalid_sculpture');
  assert.equal(library.save({ sculpture: sculpture(), theme: 'unknown' }).error.code, 'invalid_theme');
  for (const view of [null, { x: 0, y: NaN, zoom: 8 }, { x: 10, y: 0, zoom: 8 }, { x: 0, y: 0, zoom: 100 }]) {
    assert.equal(library.save({ sculpture: sculpture(), view }).error.code, 'invalid_view');
  }
  assert.equal(storage.getItem(library.key), before);
});

test('remove is recoverable with identical identity and geometry; restore is bounded and atomic', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage, maxItems: 2 });
  const first = library.save({ name: 'One', sculpture: sculpture() }).entry;
  library.save({ name: 'Two', sculpture: sculpture() });
  const removed = library.remove(first.id);
  assert.equal(removed.ok, true);
  assert.equal(removed.entries.length, 1);
  assert.deepEqual(removed.entry, first);
  assert.equal(library.remove('not-an-id').error.code, 'not_found');
  const restored = library.restoreEntry(removed.entry);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.entry, first);
  assert.equal(library.restoreEntry(first).error.code, 'already_exists');
  assert.equal(library.restoreEntry({ ...first, id: 'another-valid-id' }).error.code, 'collection_full');
  library.remove(first.id);
  const before = storage.getItem(library.key);
  assert.equal(library.restoreEntry({ ...first, sculpture: {} }).error.code, 'invalid_entry');
  storage.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  assert.equal(library.restoreEntry(first).error.code, 'save_failed');
  assert.equal(storage.getItem(library.key), before);
});

test('duplicate restoration does not duplicate a sculpture when another tab already restored it', () => {
  const storage = memoryStorage();
  const library = new SculptureCollection({ storage });
  const entry = library.save({ sculpture: sculpture() }).entry;
  const before = storage.getItem(library.key);
  assert.equal(library.restoreEntry(entry).error.code, 'already_exists');
  assert.equal(storage.getItem(library.key), before);
});

test('version one imported sculptures without origins remain compatible and unsupported properties are stripped', () => {
  const input = sculpture();
  for (const point of input.strokes[0].points) {
    delete point.ox;
    delete point.oy;
    delete point.oz;
  }
  input.arbitrary = '<script>bad()</script>';
  input.strokes[0].velocity = 100;
  const library = new SculptureCollection({ storage: memoryStorage() });
  const result = library.save({ name: 'Imported', sculpture: JSON.parse(JSON.stringify(input)) });
  assert.equal(result.ok, true);
  assert.equal(result.entry.sculpture.arbitrary, undefined);
  assert.equal(result.entry.sculpture.strokes[0].velocity, undefined);
  assert.equal(result.entry.sculpture.strokes[0].points[1].ox, 1);
  assert.equal(new RibbonPhysics().restore(result.entry.sculpture), true);
});
