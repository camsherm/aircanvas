import { RibbonPhysics } from './physics.js';

const VERSION = 1;
const MAX_ITEMS = 12;
const MAX_NAME_LENGTH = 48;
const MAX_THUMBNAIL_LENGTH = 80 * 1024;
const MAX_STORAGE_LENGTH = 16 * 1024 * 1024;
const DEFAULT_VIEW = { x: -0.1, y: -0.22, zoom: 8.6 };
const ID = /^[a-zA-Z0-9-]{8,80}$/;
const JPEG = /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]*={0,2}$/;
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (code, message) => ({ ok: false, error: { code, message } });
const corrupt = () =>
  fail('corrupt_collection', "Your saved collection couldn't be read. It has been left untouched.");

function nameForSave(name) {
  if (name !== undefined && typeof name !== 'string') return null;
  // Names are data. Callers must render them with textContent, never innerHTML.
  const plain = (name ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  return Array.from(plain || 'Untitled sculpture')
    .slice(0, MAX_NAME_LENGTH)
    .join('');
}

function validName(name) {
  return (
    typeof name === 'string' &&
    name.length > 0 &&
    Array.from(name).length <= MAX_NAME_LENGTH &&
    nameForSave(name) === name
  );
}

function normalizeView(view = DEFAULT_VIEW) {
  if (!record(view) || !['x', 'y', 'zoom'].every((key) => finite(view[key]))) return null;
  if (view.x < -1.15 || view.x > 1.15 || view.zoom < 5 || view.zoom > 15) return null;
  // Orbit yaw can grow while dragging. Store an equivalent bounded rotation.
  const y = ((((view.y + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
  return { x: view.x, y, zoom: view.zoom };
}

function validThumbnail(thumbnail) {
  return (
    typeof thumbnail === 'string' &&
    thumbnail.length <= MAX_THUMBNAIL_LENGTH &&
    (thumbnail === '' || JPEG.test(thumbnail))
  );
}

function normalizeSculpture(sculpture) {
  const physics = new RibbonPhysics();
  if (!physics.restore(sculpture)) return null;
  // Re-serialize only supported properties; constraints and velocity are rebuilt.
  return physics.serialize();
}

function normalizeEntry(entry) {
  if (!record(entry) || typeof entry.id !== 'string' || !ID.test(entry.id) || !validName(entry.name))
    return null;
  if (
    typeof entry.createdAt !== 'string' ||
    !Number.isFinite(Date.parse(entry.createdAt)) ||
    new Date(entry.createdAt).toISOString() !== entry.createdAt
  )
    return null;
  if (!['day', 'dusk'].includes(entry.theme) || !validThumbnail(entry.thumbnail) || !record(entry.view))
    return null;
  const view = normalizeView(entry.view);
  const sculpture = normalizeSculpture(entry.sculpture);
  if (!view || !sculpture) return null;
  return {
    id: entry.id,
    name: entry.name,
    createdAt: entry.createdAt,
    sculpture,
    thumbnail: entry.thumbnail,
    theme: entry.theme,
    view,
  };
}

/**
 * Browser-local, named snapshots. Each operation reads storage afresh, validates
 * the whole collection, and writes a complete replacement only after validation.
 * No storage value is changed after a failed read or by a full collection.
 * Successful returns contain detached data and can safely be edited by the UI.
 */
export class SculptureCollection {
  constructor({ storage, key = 'aircanvas-collection-v1', maxItems = MAX_ITEMS } = {}) {
    if (typeof key !== 'string' || !key.length) throw new TypeError('A collection storage key is required.');
    if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > MAX_ITEMS)
      throw new RangeError('A collection holds between 1 and 12 sculptures.');
    this.storage = storage;
    this.key = key;
    this.maxItems = maxItems;
  }

  list() {
    let raw;
    try {
      raw = this.storage.getItem(this.key);
    } catch {
      return fail('read_failed', "Your collection isn't available in this browser right now.");
    }
    if (raw === null) return { ok: true, entries: [] };
    if (typeof raw !== 'string' || raw.length > MAX_STORAGE_LENGTH) return corrupt();
    try {
      const data = JSON.parse(raw);
      if (
        !record(data) ||
        data.version !== VERSION ||
        !Array.isArray(data.entries) ||
        data.entries.length > this.maxItems
      )
        return corrupt();
      const entries = data.entries.map(normalizeEntry);
      if (
        entries.some((entry) => !entry) ||
        new Set(entries.map((entry) => entry.id)).size !== entries.length
      )
        return corrupt();
      return { ok: true, entries };
    } catch {
      return corrupt();
    }
  }

  save(input = {}) {
    const current = this.list();
    if (!current.ok) return current;
    if (current.entries.length >= this.maxItems) return this._full();
    try {
      if (!record(input))
        return fail(
          'invalid_sculpture',
          'This sculpture could not be saved. Your canvas has been left untouched.',
        );
      const { name, sculpture, thumbnail = '', theme = 'day', view } = input;
      const normalizedName = nameForSave(name);
      if (normalizedName === null) return fail('invalid_name', 'Give your sculpture a name.');
      if (!validThumbnail(thumbnail))
        return fail('invalid_thumbnail', 'The sculpture preview could not be saved. Try saving again.');
      if (!['day', 'dusk'].includes(theme))
        return fail('invalid_theme', 'This sculpture has an unsupported environment.');
      const normalizedView = normalizeView(view);
      if (!normalizedView) return fail('invalid_view', 'Recenter your sculpture and try saving again.');
      const normalizedSculpture = normalizeSculpture(sculpture);
      if (!normalizedSculpture)
        return fail(
          'invalid_sculpture',
          'This sculpture could not be saved. Your canvas has been left untouched.',
        );
      const id = globalThis.crypto?.randomUUID?.();
      if (!id || current.entries.some((entry) => entry.id === id))
        return fail('id_unavailable', 'A new sculpture could not be created. Please try saving again.');
      const entry = {
        id,
        name: normalizedName,
        createdAt: new Date().toISOString(),
        sculpture: normalizedSculpture,
        thumbnail,
        theme,
        view: normalizedView,
      };
      const entries = [entry, ...current.entries];
      const result = this._write(entries);
      return result.ok
        ? { ok: true, entry: structuredClone(entry), entries: structuredClone(entries) }
        : result;
    } catch {
      return fail(
        'invalid_sculpture',
        'This sculpture could not be saved. Your canvas has been left untouched.',
      );
    }
  }

  remove(id) {
    const current = this.list();
    if (!current.ok) return current;
    const index = current.entries.findIndex((entry) => entry.id === id);
    if (index === -1) return fail('not_found', 'This sculpture is no longer in your collection.');
    const [entry] = current.entries.splice(index, 1);
    const result = this._write(current.entries);
    return result.ok
      ? { ok: true, entry: structuredClone(entry), entries: structuredClone(current.entries) }
      : result;
  }

  restoreEntry(savedEntry) {
    const current = this.list();
    if (!current.ok) return current;
    let entry;
    try {
      entry = normalizeEntry(savedEntry);
    } catch {
      /* Invalid input is never persisted. */
    }
    if (!entry) return fail('invalid_entry', 'This sculpture could not be restored.');
    if (current.entries.some((item) => item.id === entry.id))
      return fail('already_exists', 'This sculpture is already in your collection.');
    if (current.entries.length >= this.maxItems) return this._full();
    const entries = [entry, ...current.entries];
    const result = this._write(entries);
    return result.ok
      ? { ok: true, entry: structuredClone(entry), entries: structuredClone(entries) }
      : result;
  }

  _write(entries) {
    try {
      const raw = JSON.stringify({ version: VERSION, entries });
      if (raw.length > MAX_STORAGE_LENGTH)
        return fail(
          'save_failed',
          'Your collection is too large to save in this browser. Download your sculpture to keep it.',
        );
      this.storage.setItem(this.key, raw);
      return { ok: true };
    } catch {
      return fail(
        'save_failed',
        "Your collection couldn't be saved in this browser. Download your sculpture to keep it.",
      );
    }
  }

  _full() {
    return fail(
      'collection_full',
      `Your collection has room for ${this.maxItems} sculptures. Remove one to save another.`,
    );
  }
}
