// Immutable, bounded edit history. Animation frames never become undo entries.
export class EditHistory {
  constructor(limit = 24) {
    this.limit = limit;
    this.past = [];
    this.future = [];
  }
  record(snapshot) {
    this.past.push(structuredClone(snapshot));
    if (this.past.length > this.limit) this.past.shift();
    this.future.length = 0;
  }
  undo(current) {
    if (!this.past.length) return null;
    this.future.push(structuredClone(current));
    return this.past.pop();
  }
  redo(current) {
    if (!this.future.length) return null;
    this.past.push(structuredClone(current));
    return this.future.pop();
  }
  get canUndo() {
    return this.past.length > 0;
  }
  get canRedo() {
    return this.future.length > 0;
  }
}

export function sessionPreferences(saved, defaults) {
  const preferences = saved?.preferences ?? {};
  return {
    theme: saved?.theme === 'dusk' ? 'dusk' : 'day',
    preset: ['bloom', 'orbit', 'wave'].includes(saved?.preset) ? saved.preset : '',
    touched: saved?.touched === true,
    color:
      typeof preferences.color === 'string' && /^#[0-9a-f]{6}$/i.test(preferences.color)
        ? preferences.color
        : defaults.color,
    width:
      Number.isFinite(preferences.width) && preferences.width >= 0.02 && preferences.width <= 0.12
        ? preferences.width
        : defaults.width,
    kind: ['silk', 'light', 'pearl'].includes(preferences.kind) ? preferences.kind : defaults.kind,
    tool: ['draw', 'move', 'orbit'].includes(preferences.tool) ? preferences.tool : 'draw',
    symmetry: ['none', 'mirror', 'radial'].includes(preferences.symmetry) ? preferences.symmetry : 'none',
    paused: typeof preferences.paused === 'boolean' ? preferences.paused : defaults.paused,
  };
}

export function writeSession(storage, key, snapshot) {
  try {
    storage.setItem(key, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}
