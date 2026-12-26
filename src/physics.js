// A small, deliberately bounded position-based solver for floating ribbon art.
// Coordinates are world-space units; the renderer owns every GPU resource.
const STEP = 1 / 120;
const MAX_STROKES = 40;
const MAX_POINTS = 220;
const MAX_TOTAL_POINTS = 5000;
const FLOOR = -2.3;
const LIMITS = { x: 6, y: 5, z: 4 };
const PALETTE = ['#dfc5a0', '#e49b6d', '#7ca8cf', '#d9827f', '#ada0d0'];

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const finite = (value) => typeof value === 'number' && Number.isFinite(value);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const symmetryMode = (value) => (['mirror', 'radial'].includes(value) ? value : 'none');
const symmetryCount = (value) => ({ none: 1, mirror: 2, radial: 4 })[symmetryMode(value)];
const position = (p) => ({
  x: clamp(p.x, -LIMITS.x, LIMITS.x),
  y: clamp(p.y, FLOOR, LIMITS.y),
  z: clamp(p.z, -LIMITS.z, LIMITS.z),
});

function pointAt(p) {
  const { x, y, z } = position(p);
  return { x, y, z, px: x, py: y, pz: z, ox: x, oy: y, oz: z };
}

function buildConstraints(stroke) {
  const { points } = stroke;
  // Rest lengths belong to the original drawing, even if a saved sculpture
  // happens to be stretched or falling when it is reopened.
  const rest = points.map(({ ox: x, oy: y, oz: z }) => ({ x, y, z }));
  stroke.restLengths = rest.slice(1).map((point, index) => distance(point, rest[index]));
  stroke.bendLengths = [];
  for (let i = 0; i + 2 < points.length; i += 2) {
    stroke.bendLengths.push({ a: i, b: i + 2, length: distance(rest[i], rest[i + 2]) });
  }
}

function solveDistance(points, ai, bi, rest, amount) {
  const a = points[ai];
  const b = points[bi];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const length = Math.hypot(dx, dy, dz);
  if (length < 0.000001) return;
  const correction = ((length - rest) / length) * amount;
  // The first point supports the ribbon when gravity is enabled.
  const aWeight = ai === 0 ? 0 : 0.5;
  const bWeight = ai === 0 ? 1 : 0.5;
  a.x += dx * correction * aWeight;
  a.y += dy * correction * aWeight;
  a.z += dz * correction * aWeight;
  b.x -= dx * correction * bWeight;
  b.y -= dy * correction * bWeight;
  b.z -= dz * correction * bWeight;
}

export class RibbonPhysics {
  constructor() {
    this.strokes = [];
    this.gravity = 0;
    this.wind = 0.28;
    this.stiffness = 0.82;
    this.paused = false;
    this.time = 0;
    this.activeStroke = null;
    this._activeStrokes = [];
    this._activeSymmetry = 'none';
    this._strokeGroups = new WeakMap();
    this._nextId = 1;
    this._accumulator = 0;
  }

  beginStroke({ color = '#a8d8ef', width = 0.045, kind = 'silk', symmetry = 'none' } = {}) {
    this.endStroke();
    const mode = symmetryMode(symmetry);
    const capacity = this.capacityFor(mode);
    // Reserve the entire gesture before allocating anything. A full canvas
    // must never create only some copies or evict a visitor's finished art.
    if (!capacity.canBeginStroke) return null;
    const group = Array.from({ length: capacity.requiredStrokes }, () => ({
      id: `ribbon-${this._nextId++}`,
      color: typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color) ? color : '#a8d8ef',
      width: finite(width) ? clamp(width, 0.008, 0.24) : 0.045,
      kind: ['silk', 'light', 'pearl'].includes(kind) ? kind : 'silk',
      points: [],
      restLengths: [],
      bendLengths: [],
    }));
    for (const stroke of group) this._strokeGroups.set(stroke, group);
    this.strokes.push(...group);
    this._activeStrokes = group;
    this._activeSymmetry = mode;
    this.activeStroke = group[0];
    return this.activeStroke;
  }

  addPoint(input) {
    const stroke = this.activeStroke;
    if (!stroke || !input || !['x', 'y', 'z'].every((key) => finite(input[key]))) return false;
    const primary = position(input);
    if (this._activeSymmetry === 'radial') {
      // The floor is asymmetric. Use the shared XY extent for all four copies
      // so a rotation remains exact instead of clipping just its lower arm.
      const extent = Math.min(LIMITS.x, LIMITS.y, -FLOOR);
      primary.x = clamp(primary.x, -extent, extent);
      primary.y = clamp(primary.y, -extent, extent);
    }
    const point = pointAt(primary);
    const last = stroke.points.at(-1);
    if (last && distance(last, point) < 0.006) return false;
    const group = this._activeStrokes;
    const finishedPoints = this.strokes.reduce(
      (sum, item) => sum + (group.includes(item) ? 0 : item.points.length),
      0,
    );
    const budget = Math.min(MAX_POINTS, Math.floor((MAX_TOTAL_POINTS - finishedPoints) / group.length));
    if (budget < 2) return false;
    const { x, y, z } = primary;
    const copies =
      this._activeSymmetry === 'radial'
        ? [point, pointAt({ x: -y, y: x, z }), pointAt({ x: -x, y: -y, z }), pointAt({ x: y, y: -x, z })]
        : this._activeSymmetry === 'mirror'
          ? [point, pointAt({ x: -x, y, z })]
          : [point];
    // Resample every copy using the same indices. The current tip and the
    // original starting point survive even with only two points per copy.
    let retainedIndices = null;
    if (stroke.points.length >= budget) {
      const keep = Math.max(1, Math.ceil(budget / 2));
      const lastIndex = stroke.points.length - 1;
      retainedIndices = Array.from({ length: keep }, (_, index) =>
        keep === 1 ? 0 : Math.round((index * lastIndex) / (keep - 1)),
      );
    }
    for (let index = 0; index < group.length; index++) {
      const copy = group[index];
      if (retainedIndices) copy.points = retainedIndices.map((index) => copy.points[index]);
      copy.points.push(copies[index]);
      buildConstraints(copy);
    }
    return true;
  }

  endStroke() {
    const stroke = this.activeStroke;
    if (!stroke) return null;
    const group = this._activeStrokes;
    this.activeStroke = null;
    this._activeStrokes = [];
    this._activeSymmetry = 'none';
    if (stroke.points.length < 2) {
      this.strokes = this.strokes.filter((item) => !group.includes(item));
      return null;
    }
    // Do not inherit cursor speed as physical velocity on release.
    for (const copy of group) {
      for (const point of copy.points) {
        point.px = point.x;
        point.py = point.y;
        point.pz = point.z;
      }
    }
    return stroke;
  }

  clear() {
    this.strokes = [];
    this.activeStroke = null;
    this._activeStrokes = [];
    this._activeSymmetry = 'none';
    this._strokeGroups = new WeakMap();
    this._accumulator = 0;
  }

  undo() {
    const stroke = this.strokes.at(-1);
    if (!stroke) return null;
    const group = this._strokeGroups.get(stroke) ?? [stroke];
    this.strokes = this.strokes.filter((item) => !group.includes(item));
    if (group.includes(this.activeStroke)) {
      this.activeStroke = null;
      this._activeStrokes = [];
      this._activeSymmetry = 'none';
    }
    return group[0];
  }

  get capacity() {
    return this.capacityFor('none');
  }

  capacityFor(symmetry = 'none') {
    const points = this.strokes.reduce((sum, stroke) => sum + stroke.points.length, 0);
    const remainingStrokes = Math.max(0, MAX_STROKES - this.strokes.length);
    const remainingPoints = Math.max(0, MAX_TOTAL_POINTS - points);
    const requiredStrokes = symmetryCount(symmetry);
    const requiredPoints = requiredStrokes * 2;
    const reason =
      remainingStrokes < requiredStrokes ? 'strokes' : remainingPoints < requiredPoints ? 'points' : null;
    return {
      strokes: this.strokes.length,
      points,
      maxStrokes: MAX_STROKES,
      maxPointsPerStroke: MAX_POINTS,
      maxPoints: MAX_TOTAL_POINTS,
      remainingStrokes,
      remainingPoints,
      requiredStrokes,
      requiredPoints,
      canBeginStroke: reason === null,
      reason,
    };
  }

  step(dt) {
    if (this.paused || !finite(dt) || dt <= 0) return;
    // A background tab or debugger pause cannot inject a large energy spike.
    this._accumulator += Math.min(dt, 1 / 15);
    const gravity = finite(this.gravity) ? clamp(this.gravity, 0, 1) : 0;
    const wind = finite(this.wind) ? clamp(this.wind, 0, 2) : 0;
    const stiffness = finite(this.stiffness) ? clamp(this.stiffness, 0, 1) : 0.82;
    let substeps = 0;
    while (this._accumulator + 1e-10 >= STEP && substeps < 8) {
      this._integrate(STEP, gravity, wind, stiffness);
      this._accumulator = Math.max(0, this._accumulator - STEP);
      substeps++;
    }
  }

  _integrate(dt, gravity, wind, stiffness) {
    this.time += dt;
    const damping = Math.exp(-2.5 * dt);
    const restSpring = 5.5 * (1 - gravity) ** 2 + 0.14;
    const edgeStrength = 0.74 + stiffness * 0.23;
    const bendStrength = (0.1 + 0.25 * stiffness) * (1 - 0.72 * gravity);
    for (const stroke of this.strokes) {
      if (this._activeStrokes.includes(stroke) || stroke.points.length < 2) continue;
      const { points } = stroke;
      for (let index = 0; index < points.length; index++) {
        const p = points[index];
        if (index === 0) {
          p.x = p.px = p.ox;
          p.y = p.py = p.oy;
          p.z = p.pz = p.oz;
          continue;
        }
        const x = p.x;
        const y = p.y;
        const z = p.z;
        const flow = this.time * 0.62 + p.ox * 0.73 + p.oy * 0.38;
        const ax = (p.ox - x) * restSpring + Math.sin(flow) * wind * 1.6;
        const ay = (p.oy - y) * restSpring - gravity * 5.5 + Math.cos(flow * 0.81) * wind * 0.3;
        const az = (p.oz - z) * restSpring + Math.cos(flow + p.oz * 0.6) * wind * 1.05;
        p.x += clamp((x - p.px) * damping, -0.06, 0.06) + ax * dt * dt;
        p.y += clamp((y - p.py) * damping, -0.06, 0.06) + ay * dt * dt;
        p.z += clamp((z - p.pz) * damping, -0.06, 0.06) + az * dt * dt;
        p.px = x;
        p.py = y;
        p.pz = z;
      }
      for (let iteration = 0; iteration < 5; iteration++) {
        // Alternate order so a long ribbon has no consistent solver bias.
        if (iteration % 2 === 0) {
          for (let i = 0; i < points.length - 1; i++) {
            solveDistance(points, i, i + 1, stroke.restLengths[i], edgeStrength);
          }
        } else {
          for (let i = points.length - 2; i >= 0; i--) {
            solveDistance(points, i, i + 1, stroke.restLengths[i], edgeStrength);
          }
        }
        for (const bend of stroke.bendLengths) {
          solveDistance(points, bend.a, bend.b, bend.length, bendStrength);
        }
        for (const p of points) {
          p.x = clamp(p.x, -LIMITS.x, LIMITS.x);
          p.y = clamp(p.y, FLOOR, LIMITS.y);
          p.z = clamp(p.z, -LIMITS.z, LIMITS.z);
        }
      }
      for (const p of points) {
        if (p.y <= FLOOR + 0.00001) {
          // A soft, almost inelastic floor collision, plus lateral friction.
          p.py = p.y + Math.min(0.006, Math.max(0, p.py - p.y) * 0.12);
          p.px = p.x - (p.x - p.px) * 0.84;
          p.pz = p.z - (p.z - p.pz) * 0.84;
        }
      }
    }
  }

  burst(origin, strength = 1) {
    if (!origin || !['x', 'y', 'z'].every((key) => finite(origin[key]))) return false;
    const power = finite(strength) ? clamp(strength, 0, 3) : 1;
    for (const stroke of this.strokes) {
      if (this._activeStrokes.includes(stroke)) continue;
      for (let i = 1; i < stroke.points.length; i++) {
        const p = stroke.points[i];
        let dx = p.x - origin.x;
        let dy = p.y - origin.y;
        let dz = p.z - origin.z;
        let length = Math.hypot(dx, dy, dz);
        if (length > 3.6) continue;
        if (length < 0.001) {
          dx = Math.sin(i * 2.4);
          dy = 0.6;
          dz = Math.cos(i * 1.7);
          length = Math.hypot(dx, dy, dz);
        }
        const impulse = power * 3.5 * (1 - Math.min(1, length / 3.6)) ** 2 * STEP;
        p.px = p.x - clamp(p.x - p.px + (dx / length) * impulse, -0.055, 0.055);
        p.py = p.y - clamp(p.y - p.py + (dy / length) * impulse, -0.055, 0.055);
        p.pz = p.z - clamp(p.z - p.pz + (dz / length) * impulse, -0.055, 0.055);
      }
    }
    return true;
  }

  serialize() {
    return {
      version: 1,
      gravity: clamp(finite(this.gravity) ? this.gravity : 0, 0, 1),
      wind: clamp(finite(this.wind) ? this.wind : 0.28, 0, 2),
      stiffness: clamp(finite(this.stiffness) ? this.stiffness : 0.82, 0, 1),
      strokes: this.strokes
        .filter((stroke) => stroke.points.length > 1)
        .map((stroke) => ({
          color: stroke.color,
          width: stroke.width,
          kind: stroke.kind,
          // Preserve the visible shape and its elastic rest pose, without velocity.
          points: stroke.points.map(({ x, y, z, ox, oy, oz }) => ({ x, y, z, ox, oy, oz })),
        })),
    };
  }

  restore(data) {
    // Validate fully before replacing a visitor's current work.
    if (!data || data.version !== 1 || !Array.isArray(data.strokes) || data.strokes.length > MAX_STROKES)
      return false;
    const settings = [
      ['gravity', 0, 1],
      ['wind', 0, 2],
      ['stiffness', 0, 1],
    ];
    if (settings.some(([key, low, high]) => !finite(data[key]) || data[key] < low || data[key] > high))
      return false;
    let total = 0;
    for (const stroke of data.strokes) {
      if (
        !stroke ||
        typeof stroke.color !== 'string' ||
        !/^#[0-9a-f]{6}$/i.test(stroke.color) ||
        !finite(stroke.width) ||
        stroke.width < 0.008 ||
        stroke.width > 0.24
      )
        return false;
      if (
        !['silk', 'light', 'pearl'].includes(stroke.kind) ||
        !Array.isArray(stroke.points) ||
        stroke.points.length < 2 ||
        stroke.points.length > MAX_POINTS
      )
        return false;
      total += stroke.points.length;
      if (total > MAX_TOTAL_POINTS) return false;
      for (const p of stroke.points) {
        if (!p || !['x', 'y', 'z'].every((key) => finite(p[key]))) return false;
        if (Math.abs(p.x) > LIMITS.x || p.y < FLOOR || p.y > LIMITS.y || Math.abs(p.z) > LIMITS.z)
          return false;
        // Version 1 files without origins remain supported. If an origin is
        // supplied it must be complete, finite, and inside the same bounds.
        if (['ox', 'oy', 'oz'].some((key) => key in p)) {
          if (!['ox', 'oy', 'oz'].every((key) => finite(p[key]))) return false;
          if (Math.abs(p.ox) > LIMITS.x || p.oy < FLOOR || p.oy > LIMITS.y || Math.abs(p.oz) > LIMITS.z)
            return false;
        }
      }
    }
    this.clear();
    this.gravity = data.gravity;
    this.wind = data.wind;
    this.stiffness = data.stiffness;
    for (const saved of data.strokes) {
      const stroke = this.beginStroke({ color: saved.color, width: saved.width, kind: saved.kind });
      stroke.points = saved.points.map((savedPoint) => {
        const point = pointAt(savedPoint);
        if ('ox' in savedPoint) {
          point.ox = savedPoint.ox;
          point.oy = savedPoint.oy;
          point.oz = savedPoint.oz;
        }
        return point;
      });
      buildConstraints(stroke);
      this.endStroke();
    }
    return true;
  }

  createPreset(name = 'bloom') {
    const selected = ['bloom', 'orbit', 'wave'].includes(name) ? name : 'bloom';
    this.clear();
    this.time = 0;
    const draw = (color, width, kind, count, sample) => {
      const stroke = this.beginStroke({ color, width, kind });
      for (let i = 0; i < count; i++) stroke.points.push(pointAt(sample(i / (count - 1))));
      buildConstraints(stroke);
      this.endStroke();
    };
    if (selected === 'bloom') {
      // A family of open, gently twisting petals; real depth rewards orbiting.
      for (let layer = 0; layer < 5; layer++) {
        const phase = layer * Math.PI * 0.4;
        draw(PALETTE[layer], layer === 0 ? 0.075 : 0.053, 'silk', 200, (u) => {
          const t = u * Math.PI * 2;
          const r = 1.62 + 0.47 * Math.cos(3 * t + phase);
          return {
            x: r * Math.cos(t + phase * 0.1),
            y: 0.17 + r * Math.sin(t + phase * 0.1) * 0.7 + 0.15 * Math.sin(2 * t + phase),
            z: 0.42 * Math.sin(3 * t + phase) + (layer - 2) * 0.11,
          };
        });
      }
      draw('#f5e9d4', 0.022, 'light', 170, (u) => {
        const t = u * Math.PI * 4;
        const r = 0.24 + u * 1.28;
        return { x: r * Math.cos(t), y: 0.12 + r * Math.sin(t) * 0.75, z: 0.5 * Math.sin(t * 0.5) };
      });
    } else if (selected === 'orbit') {
      for (let layer = 0; layer < 6; layer++) {
        const angle = (layer - 2.5) * 0.43;
        draw(PALETTE[layer % PALETTE.length], layer % 3 === 0 ? 0.065 : 0.043, 'silk', 200, (u) => {
          const t = u * Math.PI * 2 - Math.PI * 0.42;
          const x = 2.1 * Math.cos(t);
          const y = 1.27 * Math.sin(t);
          return {
            x: x * Math.cos(angle) - y * Math.sin(angle),
            y: 0.16 + x * Math.sin(angle) * 0.7 + y * Math.cos(angle),
            z: 0.85 * Math.sin(t + layer * 0.75),
          };
        });
      }
    } else {
      for (let layer = 0; layer < 7; layer++) {
        draw(PALETTE[layer % PALETTE.length], 0.038 + (layer % 3) * 0.009, 'silk', 190, (u) => {
          const t = (u - 0.5) * Math.PI * 3.2;
          const envelope = Math.sin(Math.PI * u) * 0.8 + 0.22;
          return {
            x: (u - 0.5) * 4.4,
            y: 0.15 + Math.sin(t + layer * 0.22) * envelope + (layer - 3) * 0.12,
            z: Math.cos(t * 0.8 + layer * 0.43) * 0.68,
          };
        });
      }
    }
    return this.strokes;
  }
}
