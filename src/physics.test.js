import test from 'node:test';
import assert from 'node:assert/strict';
import { RibbonPhysics } from './physics.js';

function line(physics, count = 60) {
  const stroke = physics.beginStroke();
  for (let i = 0; i < count; i++) physics.addPoint({ x: -1.5 + i * 0.05, y: 1, z: 0 });
  physics.endStroke();
  return stroke;
}

function run(physics, seconds, dt = 1 / 60) {
  for (let t = 0; t < seconds - 1e-7; t += dt) physics.step(dt);
}

function assertBounded(physics) {
  assert.ok(physics.strokes.length <= 40);
  assert.ok(physics.strokes.reduce((sum, s) => sum + s.points.length, 0) <= 5000);
  for (const stroke of physics.strokes) {
    assert.ok(stroke.points.length <= 220);
    for (const p of stroke.points) {
      for (const key of ['x', 'y', 'z', 'px', 'py', 'pz']) assert.ok(Number.isFinite(p[key]));
      assert.ok(Math.abs(p.x) <= 6);
      assert.ok(p.y >= -2.3 && p.y <= 5);
      assert.ok(Math.abs(p.z) <= 4);
    }
  }
}

test('presets are deterministic 3D ribbon art and simulation preserves topology', () => {
  for (const name of ['bloom', 'orbit', 'wave']) {
    const a = new RibbonPhysics();
    const b = new RibbonPhysics();
    a.createPreset(name);
    b.createPreset(name);
    assert.deepEqual(a.serialize(), b.serialize());
    assert.ok(a.strokes.length >= 5);
    const references = a.strokes.map((s) => ({ stroke: s, points: s.points, length: s.points.length }));
    run(a, 1);
    references.forEach(({ stroke, points, length }, i) => {
      assert.equal(a.strokes[i], stroke);
      assert.equal(stroke.points, points);
      assert.equal(stroke.points.length, length);
    });
    assertBounded(a);
  }
});

test('active input stays at rest without inherited cursor velocity', () => {
  const physics = new RibbonPhysics();
  const active = physics.beginStroke();
  assert.equal(physics.addPoint({ x: 0, y: 0, z: 0 }), true);
  assert.equal(physics.addPoint({ x: NaN, y: 1, z: 0 }), false);
  physics.addPoint({ x: 1, y: 0.5, z: 0.2 });
  const before = structuredClone(active.points);
  run(physics, 0.5);
  assert.deepEqual(active.points, before);
  physics.endStroke();
  active.points.forEach((p) => assert.equal(p.x, p.px));
});

test('fixed substeps agree at 30, 60, and 120 frames per second', () => {
  const simulations = [1 / 30, 1 / 60, 1 / 120].map((dt) => {
    const physics = new RibbonPhysics();
    line(physics);
    physics.gravity = 0.45;
    run(physics, 2, dt);
    return physics;
  });
  const expected = simulations[0].strokes[0].points;
  for (const physics of simulations.slice(1)) {
    physics.strokes[0].points.forEach((p, i) => {
      assert.ok(Math.abs(p.x - expected[i].x) < 1e-9);
      assert.ok(Math.abs(p.y - expected[i].y) < 1e-9);
      assert.ok(Math.abs(p.z - expected[i].z) < 1e-9);
    });
  }
});

test('gravity droops supported ribbons, while zero gravity retains the drawing', () => {
  const suspended = new RibbonPhysics();
  const falling = new RibbonPhysics();
  suspended.wind = falling.wind = 0;
  const a = line(suspended);
  const b = line(falling);
  falling.gravity = 1;
  run(suspended, 2);
  run(falling, 2);
  assert.ok(Math.abs(a.points.at(-1).y - 1) < 0.001);
  assert.ok(b.points.at(-1).y < 0.35);
  assert.equal(b.points[0].y, 1);
  assertBounded(falling);
});

test('large frame deltas are bounded and pause freezes the sculpture', () => {
  const physics = new RibbonPhysics();
  physics.createPreset('bloom');
  physics.step(500);
  assert.ok(physics.time <= 1 / 15 + 1e-8);
  const before = physics.serialize();
  const beforeTime = physics.time;
  physics.paused = true;
  physics.step(1);
  assert.deepEqual(physics.serialize(), before);
  assert.equal(physics.time, beforeTime);
  physics.paused = false;
  physics.step(NaN);
  physics.step(-1);
  assert.equal(physics.time, beforeTime);
});

test('repeated force and extreme settings remain finite inside the floor and bounds', () => {
  const physics = new RibbonPhysics();
  physics.createPreset('orbit');
  physics.gravity = 100;
  physics.wind = 100;
  physics.stiffness = NaN;
  for (let frame = 0; frame < 360; frame++) {
    if (frame % 15 === 0) physics.burst({ x: 0, y: 0, z: 0 }, 100);
    physics.step(frame % 2 ? 1 / 60 : 5);
  }
  assert.equal(physics.burst({ x: NaN, y: 0, z: 0 }), false);
  assertBounded(physics);
});

test('save and restore roundtrip safely and malformed saves are rejected atomically', () => {
  const source = new RibbonPhysics();
  source.createPreset('wave');
  run(source, 0.2);
  source.gravity = 0.4;
  const save = source.serialize();
  const restored = new RibbonPhysics();
  assert.equal(restored.restore(JSON.parse(JSON.stringify(save))), true);
  assert.deepEqual(restored.serialize(), save);
  const original = restored.serialize();
  const invalids = [
    null,
    {},
    { ...save, version: 2 },
    { ...save, wind: Infinity },
    { ...save, strokes: Array(41).fill(save.strokes[0]) },
  ];
  for (const mutate of [
    (data) => {
      data.strokes[0].points[0].x = NaN;
    },
    (data) => {
      data.strokes[0].points[0].y = -3;
    },
    (data) => {
      data.strokes[0].width = -1;
    },
    (data) => {
      data.strokes[0].color = '<script>';
    },
    (data) => {
      data.strokes[0].color = ['#aabbcc'];
    },
    (data) => {
      data.strokes[0].kind = 'unknown';
    },
    (data) => {
      data.strokes[0].points = Array(221).fill({ x: 0, y: 0, z: 0 });
    },
    (data) => {
      delete data.strokes[0].points[0].oy;
    },
    (data) => {
      data.strokes[0].points[0].ox = Infinity;
    },
    (data) => {
      data.strokes[0].points[0].oy = -3;
    },
    (data) => {
      data.strokes = Array(23).fill({
        ...data.strokes[0],
        points: Array(220).fill(data.strokes[0].points[0]),
      });
    },
  ]) {
    const malformed = structuredClone(save);
    mutate(malformed);
    invalids.push(malformed);
  }
  for (const invalid of invalids) {
    assert.equal(restored.restore(invalid), false);
    assert.deepEqual(restored.serialize(), original);
  }
});

test('long live gestures remain bounded and preserve their first point and current tip', () => {
  const physics = new RibbonPhysics();
  const active = physics.beginStroke();
  for (let i = 0; i < 2500; i++)
    physics.addPoint({ x: Math.sin(i * 0.05), y: Math.cos(i * 0.05), z: Math.sin(i * 0.03) });
  assert.equal(physics.activeStroke, active);
  assert.ok(active.points.length > 100);
  assert.deepEqual(
    { x: active.points[0].x, y: active.points[0].y, z: active.points[0].z },
    { x: 0, y: 1, z: 0 },
  );
  assert.equal(active.points.at(-1).x, Math.sin(2499 * 0.05));
  assertBounded(physics);
  assert.equal(physics.undo(), active);
  assert.equal(physics.activeStroke, null);
  assert.equal(physics.undo(), null);
  physics.clear();
  assert.deepEqual(physics.strokes, []);
});

test('stroke capacity refuses new strokes without silently deleting finished work', () => {
  const physics = new RibbonPhysics();
  for (let i = 0; i < 40; i++) line(physics, 3);
  const saved = physics.serialize();
  const references = [...physics.strokes];
  assert.equal(physics.capacity.reason, 'strokes');
  assert.equal(physics.capacity.canBeginStroke, false);
  for (let i = 0; i < 5; i++) {
    assert.equal(physics.beginStroke(), null);
    assert.equal(physics.addPoint({ x: 1, y: 0, z: 0 }), false);
  }
  assert.deepEqual(physics.serialize(), saved);
  assert.deepEqual(physics.strokes, references);
  assert.equal(physics.undo(), references.at(-1));
  assert.equal(physics.capacity.canBeginStroke, true);
  assert.ok(physics.beginStroke());
  // An unfinished click does not consume one of the remaining stroke slots.
  physics.addPoint({ x: 0, y: 0, z: 0 });
  physics.endStroke();
  assert.equal(physics.capacity.remainingStrokes, 1);
  physics.clear();
  assert.equal(physics.capacity.remainingStrokes, 40);
  assert.equal(physics.capacity.remainingPoints, 5000);
});

test('total point capacity preserves previous ribbons and bounds even a two-point remainder', () => {
  const physics = new RibbonPhysics();
  const makeStroke = (count) => ({
    color: '#aabbcc',
    kind: 'silk',
    width: 0.04,
    points: Array.from({ length: count }, (_, i) => ({ x: Math.sin(i * 0.05), y: Math.cos(i * 0.05), z: 0 })),
  });
  assert.equal(
    physics.restore({
      version: 1,
      gravity: 0,
      wind: 0,
      stiffness: 0.8,
      strokes: [...Array.from({ length: 22 }, () => makeStroke(220)), makeStroke(158)],
    }),
    true,
  );
  assert.equal(physics.capacity.remainingPoints, 2);
  const previous = physics.serialize().strokes;
  const active = physics.beginStroke();
  assert.ok(active);
  for (let i = 0; i < 500; i++) {
    assert.equal(physics.addPoint({ x: i * 0.01, y: 0, z: 0 }), true);
    assertBounded(physics);
  }
  physics.endStroke();
  assert.equal(physics.capacity.points, 5000);
  assert.equal(physics.capacity.reason, 'points');
  assert.equal(physics.beginStroke(), null);
  assert.deepEqual(physics.serialize().strokes.slice(0, -1), previous);
  assert.equal(active.points.length, 2);
  assert.equal(active.points[0].x, 0);
  assert.equal(active.points[1].x, 4.99);
  physics.undo();
  assert.equal(physics.capacity.canBeginStroke, true);
});

test('save and restore preserve elastic rest geometry through repeated reloads', () => {
  const physics = new RibbonPhysics();
  physics.wind = 0;
  physics.gravity = 0.7;
  const original = line(physics);
  const lengths = [...original.restLengths];
  const bends = structuredClone(original.bendLengths);
  run(physics, 1);
  assert.ok(original.points.at(-1).y < original.points.at(-1).oy);
  let saved = physics.serialize();
  for (let i = 0; i < 5; i++) {
    const restored = new RibbonPhysics();
    assert.equal(restored.restore(JSON.parse(JSON.stringify(saved))), true);
    assert.deepEqual(restored.serialize(), saved);
    assert.deepEqual(restored.strokes[0].restLengths, lengths);
    assert.deepEqual(restored.strokes[0].bendLengths, bends);
    assert.equal(restored.strokes[0].points.at(-1).oy, 1);
    run(restored, 0.1);
    assertBounded(restored);
    saved = restored.serialize();
  }
});

test('legacy version 1 sculptures without rest coordinates still open at their saved pose', () => {
  const source = new RibbonPhysics();
  source.createPreset('bloom');
  const legacy = source.serialize();
  legacy.strokes.forEach((stroke) =>
    stroke.points.forEach((point) => {
      delete point.ox;
      delete point.oy;
      delete point.oz;
    }),
  );
  const restored = new RibbonPhysics();
  assert.equal(restored.restore(legacy), true);
  restored.strokes.forEach((stroke) =>
    stroke.points.forEach((point) => {
      assert.equal(point.ox, point.x);
      assert.equal(point.oy, point.y);
      assert.equal(point.oz, point.z);
    }),
  );
  assertBounded(restored);
});

function assertSymmetry(physics, mode, group = physics.strokes) {
  const primary = group[0];
  const transforms =
    mode === 'mirror'
      ? [(x, y, z) => [x, y, z], (x, y, z) => [-x, y, z]]
      : [(x, y, z) => [x, y, z], (x, y, z) => [-y, x, z], (x, y, z) => [-x, -y, z], (x, y, z) => [y, -x, z]];
  assert.equal(group.length, transforms.length);
  group.forEach((copy, copyIndex) => {
    assert.equal(copy.points.length, primary.points.length);
    assert.equal(copy.color, primary.color);
    assert.equal(copy.kind, primary.kind);
    assert.equal(copy.width, primary.width);
    copy.points.forEach((point, index) => {
      const original = primary.points[index];
      const expected = transforms[copyIndex](original.x, original.y, original.z);
      ['x', 'y', 'z'].forEach((key, axis) => assert.ok(Math.abs(point[key] - expected[axis]) < 1e-12));
      assert.equal(point.ox, point.x);
      assert.equal(point.oy, point.y);
      assert.equal(point.oz, point.z);
    });
  });
}

test('mirrored gestures draw exact copies, stay still during input, then both enter physics', () => {
  const physics = new RibbonPhysics();
  physics.wind = 0;
  physics.gravity = 1;
  const primary = physics.beginStroke({ symmetry: 'mirror', color: '#aabbcc', kind: 'light', width: 0.08 });
  for (let i = 0; i < 20; i++) assert.equal(physics.addPoint({ x: 0.3 + i * 0.06, y: 1, z: i * 0.02 }), true);
  assert.equal(physics.activeStroke, primary);
  assertSymmetry(physics, 'mirror');
  const before = structuredClone(physics.strokes);
  physics.burst({ x: 0, y: 0, z: 0 }, 3);
  run(physics, 0.3);
  assert.deepEqual(physics.strokes, before);
  assert.equal(physics.endStroke(), primary);
  for (const stroke of physics.strokes) {
    stroke.points.forEach((point) => {
      assert.equal(point.x, point.px);
      assert.equal(point.y, point.py);
      assert.equal(point.z, point.pz);
    });
  }
  run(physics, 1);
  for (const stroke of physics.strokes) assert.ok(stroke.points.at(-1).y < 0.8);
  assertBounded(physics);
});

test('radial gestures keep four exact rotations and valid bounds even at the drawing edge', () => {
  const physics = new RibbonPhysics();
  const primary = physics.beginStroke({ symmetry: 'radial', color: '#bbaacc', kind: 'pearl', width: 0.1 });
  assert.equal(physics.strokes.length, 4);
  assert.equal(physics.activeStroke, primary);
  physics.addPoint({ x: 100, y: 100, z: 100 });
  physics.addPoint({ x: -100, y: -100, z: -100 });
  physics.addPoint({ x: 0.6, y: 1.3, z: 0.5 });
  assertSymmetry(physics, 'radial');
  assertBounded(physics);
  const before = structuredClone(physics.strokes);
  assert.equal(physics.addPoint({ x: Infinity, y: 0, z: 0 }), false);
  assert.equal(physics.addPoint({ x: 0.6, y: 1.3, z: 0.5 }), false);
  run(physics, 0.4);
  assert.deepEqual(physics.strokes, before);
  physics.endStroke();
  assert.equal(physics.activeStroke, null);
  assert.equal(physics.serialize().strokes.length, 4);
});

test('symmetry reserves complete stroke groups without altering finished artwork', () => {
  const physics = new RibbonPhysics();
  for (let i = 0; i < 37; i++) line(physics, 3);
  const before = physics.serialize();
  const references = [...physics.strokes];
  assert.equal(physics.capacityFor('radial').requiredStrokes, 4);
  assert.equal(physics.capacityFor('radial').reason, 'strokes');
  assert.equal(physics.beginStroke({ symmetry: 'radial' }), null);
  assert.equal(physics.addPoint({ x: 1, y: 1, z: 0 }), false);
  assert.deepEqual(physics.serialize(), before);
  assert.deepEqual(physics.strokes, references);
  assert.equal(physics.capacityFor('mirror').canBeginStroke, true);
  physics.beginStroke({ symmetry: 'mirror' });
  physics.addPoint({ x: 0, y: 1, z: 0 });
  physics.addPoint({ x: 1, y: 1, z: 0 });
  physics.endStroke();
  assert.equal(physics.strokes.length, 39);
  assert.equal(physics.beginStroke({ symmetry: 'mirror' }), null);
  assert.equal(physics.capacity.canBeginStroke, true);
  assert.deepEqual(physics.serialize().strokes.slice(0, 37), before.strokes);
});

test('symmetry shares the point budget atomically and resamples all copies together', () => {
  const physics = new RibbonPhysics();
  const makeStroke = (count) => ({
    color: '#aabbcc',
    kind: 'silk',
    width: 0.04,
    points: Array.from({ length: count }, (_, i) => ({ x: Math.sin(i * 0.05), y: Math.cos(i * 0.05), z: 0 })),
  });
  assert.equal(
    physics.restore({
      version: 1,
      gravity: 0,
      wind: 0,
      stiffness: 0.8,
      strokes: [...Array.from({ length: 22 }, () => makeStroke(220)), makeStroke(153)],
    }),
    true,
  );
  const before = physics.serialize().strokes;
  assert.equal(physics.capacity.remainingPoints, 7);
  assert.equal(physics.capacityFor('radial').requiredPoints, 8);
  assert.equal(physics.capacityFor('radial').reason, 'points');
  assert.equal(physics.beginStroke({ symmetry: 'radial' }), null);
  assert.deepEqual(physics.serialize().strokes, before);
  assert.ok(physics.beginStroke({ symmetry: 'mirror' }));
  for (let i = 0; i < 1000; i++) {
    assert.equal(physics.addPoint({ x: Math.sin(i * 0.05), y: Math.cos(i * 0.05), z: 0.2 }), true);
    assert.ok(physics.capacity.points <= 5000);
  }
  const group = physics.strokes.slice(-2);
  assertSymmetry(physics, 'mirror', group);
  assert.equal(group[0].points[0].x, 0);
  assert.equal(group[0].points.at(-1).x, Math.sin(999 * 0.05));
  group.forEach((stroke) => assert.ok(stroke.points.length <= 3));
  assert.deepEqual(physics.serialize().strokes.slice(0, -2), before);
  assertBounded(physics);
});

test('long radial gestures preserve their starts and tips across synchronized resampling', () => {
  const physics = new RibbonPhysics();
  physics.beginStroke({ symmetry: 'radial' });
  for (let i = 0; i < 2500; i++)
    physics.addPoint({ x: Math.sin(i * 0.05), y: Math.cos(i * 0.05), z: Math.sin(i * 0.03) });
  assertSymmetry(physics, 'radial');
  assert.equal(physics.strokes[0].points[0].x, 0);
  assert.equal(physics.strokes[0].points[0].y, 1);
  assert.equal(physics.strokes[0].points.at(-1).x, Math.sin(2499 * 0.05));
  assert.ok(physics.strokes[0].points.length > 100);
  assertBounded(physics);
});

test('undo and incomplete clicks remove entire symmetry gestures without affecting earlier work', () => {
  const physics = new RibbonPhysics();
  const prior = line(physics, 3);
  for (const symmetry of ['mirror', 'radial']) {
    physics.beginStroke({ symmetry });
    physics.addPoint({ x: 0.5, y: 1, z: 0 });
    assert.equal(physics.endStroke(), null);
    assert.deepEqual(physics.strokes, [prior]);
    const primary = physics.beginStroke({ symmetry });
    physics.addPoint({ x: 0.5, y: 1, z: 0 });
    physics.addPoint({ x: 1, y: 1, z: 0 });
    assert.equal(physics.undo(), primary);
    assert.equal(physics.activeStroke, null);
    assert.equal(physics.addPoint({ x: 1.5, y: 1, z: 0 }), false);
    assert.deepEqual(physics.strokes, [prior]);
    const finished = physics.beginStroke({ symmetry });
    physics.addPoint({ x: 0.5, y: 1, z: 0 });
    physics.addPoint({ x: 1, y: 1, z: 0 });
    physics.endStroke();
    assert.equal(physics.undo(), finished);
    assert.deepEqual(physics.strokes, [prior]);
  }
  physics.clear();
  assert.equal(physics.capacityFor('radial').canBeginStroke, true);
  assert.equal(physics.undo(), null);
});

test('symmetry art saves as ordinary version 1 ribbons and unknown saved settings cannot duplicate it', () => {
  const physics = new RibbonPhysics();
  physics.beginStroke({ symmetry: 'radial' });
  physics.addPoint({ x: 0.5, y: 1, z: 0.2 });
  physics.addPoint({ x: 1, y: 1.5, z: 0.3 });
  physics.endStroke();
  const saved = physics.serialize();
  assert.equal(saved.version, 1);
  assert.equal(saved.strokes.length, 4);
  const withUnknownSettings = structuredClone(saved);
  withUnknownSettings.strokes.forEach((stroke) => {
    stroke.symmetry = 'radial';
  });
  const restored = new RibbonPhysics();
  assert.equal(restored.restore(withUnknownSettings), true);
  assert.deepEqual(restored.serialize(), saved);
  assert.equal(restored.activeStroke, null);
  run(restored, 0.1);
  assertBounded(restored);
});
