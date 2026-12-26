import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { HandInput } from './hands.js';

const globals = [
  'document',
  'window',
  'navigator',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'Worker',
  'createImageBitmap',
  'OffscreenCanvas',
];
const originalGlobals = new Map(
  globals.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
);
let environment;
const flushPromises = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function fakeStream() {
  const listeners = new Map();
  const track = {
    stopped: 0,
    stop() {
      this.stopped++;
    },
    addEventListener(name, listener) {
      listeners.set(name, listener);
    },
  };
  return {
    track,
    getTracks: () => [track],
    getVideoTracks: () => [track],
    disconnect: () => listeners.get('ended')?.(),
  };
}

function fakeLandmarks(gap = 0.01) {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  points[5] = { x: 0.4, y: 0.6, z: 0 };
  points[17] = { x: 0.6, y: 0.6, z: 0 };
  points[4] = { x: 0.3, y: 0.4, z: -0.02 };
  points[8] = { x: 0.3 + gap, y: 0.4, z: -0.03 };
  return points;
}

function result(points, name = 'Right') {
  return { landmarks: [points], handedness: [[{ categoryName: name }]] };
}

function controller() {
  const frames = [];
  const statuses = [];
  const errors = [];
  const input = new HandInput({
    onFrame: (frame) => frames.push(frame),
    onStatus: (status) => statuses.push(status),
    onError: (message) => errors.push(message),
  });
  environment.inputs.push(input);
  return { input, frames, statuses, errors };
}

beforeEach(() => {
  const visibilityListeners = new Set();
  const canceledFrames = [];
  environment = {
    inputs: [],
    visibilityListeners,
    canceledFrames,
    cameraCalls: [],
    streams: [],
    nextFrame: 0,
  };
  const document = {
    hidden: false,
    createElement(tag) {
      assert.equal(tag, 'video');
      return {
        videoWidth: 640,
        videoHeight: 480,
        readyState: 1,
        currentTime: 0,
        srcObject: null,
        setAttribute() {},
        async play() {
          this.playCount = (this.playCount || 0) + 1;
        },
        pause() {
          this.pauseCount = (this.pauseCount || 0) + 1;
        },
        remove() {
          this.removed = true;
        },
      };
    },
    addEventListener(name, listener) {
      if (name === 'visibilitychange') visibilityListeners.add(listener);
    },
    removeEventListener(name, listener) {
      if (name === 'visibilitychange') visibilityListeners.delete(listener);
    },
  };
  const replacements = {
    document,
    window: { location: { href: 'https://example.test/aircanvas/' } },
    navigator: {
      mediaDevices: {
        async getUserMedia(constraints) {
          environment.cameraCalls.push(constraints);
          const stream = fakeStream();
          environment.streams.push(stream);
          return stream;
        },
      },
    },
    requestAnimationFrame: () => ++environment.nextFrame,
    cancelAnimationFrame: (frame) => canceledFrames.push(frame),
    Worker: undefined,
    createImageBitmap: undefined,
    OffscreenCanvas: undefined,
  };
  for (const [name, value] of Object.entries(replacements)) {
    Object.defineProperty(globalThis, name, { value, writable: true, configurable: true });
  }
});

afterEach(() => {
  for (const input of environment.inputs) input.dispose();
  for (const [name, descriptor] of originalGlobals) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete globalThis[name];
  }
});

test('camera gestures produce mirrored coordinates, stable pinch hysteresis, and bounded depth', () => {
  const { input, frames } = controller();
  input._active = true;
  input._consume(result(fakeLandmarks(0.01)), 100);
  let hand = frames.at(-1).hands[0];
  assert.ok(Math.abs(hand.x - 0.695) < 1e-9, 'The cursor follows the mirrored pinch midpoint');
  assert.equal(hand.y, 0.4);
  assert.equal(hand.landmarks[4].x, 0.7, 'The hand overlay is mirrored with the cursor');
  assert.equal(hand.pinch, true);
  assert.ok(hand.z >= -0.8 && hand.z <= 0.8);

  input._consume(result(fakeLandmarks(0.09)), 145);
  assert.equal(frames.at(-1).hands[0].pinch, true, 'Small finger movement does not break a stroke');
  input._consume(result(fakeLandmarks(0.14)), 190);
  assert.equal(frames.at(-1).hands[0].pinch, false, 'Opening the fingers ends the stroke');
  input._consume(result(fakeLandmarks(0.09)), 235);
  assert.equal(
    frames.at(-1).hands[0].pinch,
    false,
    'A released pinch does not re-trigger inside the hysteresis band',
  );
  input._consume(result(fakeLandmarks(0.01)), 280);
  assert.equal(frames.at(-1).hands[0].pinch, true);
});

test('losing a hand ends the frame immediately and clears its previous pinch state', () => {
  const { input, frames, statuses } = controller();
  input._active = true;
  input._consume(result(fakeLandmarks(0.01)), 100);
  assert.equal(frames.at(-1).hands[0].pinch, true);
  input._consume({ landmarks: [] }, 145);
  assert.deepEqual(frames.at(-1).hands, []);
  assert.equal(statuses.at(-1).state, 'searching');
  input._consume(result(fakeLandmarks(0.09)), 190);
  assert.equal(frames.at(-1).hands[0].pinch, false, 'Reacquiring a hand starts a new gesture');
});

test('a second hand retains its identity when detector output order changes', () => {
  const { input, frames } = controller();
  input._active = true;
  const right = fakeLandmarks(0.01);
  const left = fakeLandmarks(0.14);
  input._consume(result(right), 100);
  input._consume(
    { landmarks: [left, right], handedness: [[{ categoryName: 'Left' }], [{ categoryName: 'Right' }]] },
    145,
  );
  assert.deepEqual(
    frames.at(-1).hands.map((hand) => hand.handedness),
    ['Right', 'Left'],
  );
  assert.equal(frames.at(-1).hands[0].pinch, true);
  assert.equal(frames.at(-1).hands[1].pinch, false);
});

test('starting, stopping, and restarting release camera and inference resources', async () => {
  const { input, frames, statuses } = controller();
  let modelClosed = 0;
  input._initWorker = async () => {
    throw new Error('Worker unavailable in this test');
  };
  input._initMain = async () => {
    input._model = { close: () => modelClosed++ };
  };
  assert.equal(environment.cameraCalls.length, 0, 'Construction never opens the camera');

  await input.start();
  assert.equal(input.active, true);
  assert.equal(statuses.at(-1).state, 'ready');
  assert.equal(environment.cameraCalls[0].audio, false);
  assert.equal(environment.cameraCalls[0].video.facingMode, 'user');
  assert.equal(environment.cameraCalls[0].video.frameRate.max, 30);
  assert.equal(environment.visibilityListeners.size, 1);
  await input.start();
  assert.equal(environment.cameraCalls.length, 1, 'Repeated start does not create another capture stream');

  input.stop();
  assert.equal(input.active, false);
  assert.equal(environment.streams[0].track.stopped, 1);
  assert.equal(input.video.srcObject, null);
  assert.equal(modelClosed, 1);
  assert.equal(environment.visibilityListeners.size, 0);
  assert.deepEqual(frames.at(-1).hands, []);
  assert.equal(statuses.at(-1).state, 'stopped');

  await input.start();
  assert.equal(input.active, true);
  assert.equal(environment.cameraCalls.length, 2);
  assert.equal(input.video.srcObject, environment.streams[1]);
  assert.equal(environment.visibilityListeners.size, 1);
  input.stop();
  assert.equal(environment.streams[1].track.stopped, 1);
  assert.equal(modelClosed, 2);
});

test('a permission grant arriving after stop is released without activating tracking', async () => {
  const grant = deferred();
  navigator.mediaDevices.getUserMedia = () => grant.promise;
  const { input, statuses, errors } = controller();
  const starting = input.start();
  input.stop();
  const stream = fakeStream();
  grant.resolve(stream);
  await starting;
  assert.equal(stream.track.stopped, 1);
  assert.equal(input.active, false);
  assert.equal(input.video.srcObject, null);
  assert.equal(statuses.at(-1).state, 'stopped');
  assert.deepEqual(errors, []);
});

test('stop during worker initialization terminates the worker and allows a new start', async () => {
  const workers = [];
  globalThis.Worker = class {
    constructor() {
      workers.push(this);
    }
    postMessage(message) {
      this.message = message;
    }
    terminate() {
      this.terminated = true;
    }
    ready() {
      this.onmessage?.({ data: { type: 'ready' } });
    }
  };
  globalThis.createImageBitmap = async () => {
    throw new Error('No camera frames should be requested');
  };
  globalThis.OffscreenCanvas = class {};
  const { input, statuses, errors } = controller();
  const firstStart = input.start();
  // Settle startup promises without opening a real media device.
  await flushPromises();
  assert.equal(workers.length, 1);
  assert.equal(workers[0].message.type, 'init');
  input.stop();
  await firstStart;
  assert.equal(workers[0].terminated, true);
  assert.equal(environment.streams[0].track.stopped, 1);
  assert.equal(input.active, false);

  const restart = input.start();
  await flushPromises();
  assert.equal(workers.length, 2);
  workers[1].ready();
  await restart;
  assert.equal(input.active, true);
  assert.equal(statuses.at(-1).state, 'ready');
  assert.deepEqual(errors, []);
  input.stop();
  assert.equal(workers[1].terminated, true);
  assert.equal(environment.streams[1].track.stopped, 1);
});

test('permission rejection leaves the pointer fallback available and no camera session active', async () => {
  navigator.mediaDevices.getUserMedia = async () => {
    throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
  };
  const { input, frames, errors } = controller();
  await input.start();
  assert.equal(input.active, false);
  assert.equal(input.video.srcObject, null);
  assert.deepEqual(frames.at(-1).hands, []);
  assert.match(errors[0], /declined/);
  assert.match(errors[0], /pointer/);
});

test('a camera disconnect immediately releases the session and ends an in-progress stroke', async () => {
  const { input, frames, errors } = controller();
  input._initWorker = async () => {};
  await input.start();
  input._consume(result(fakeLandmarks()), 100);
  assert.equal(frames.at(-1).hands[0].pinch, true);
  environment.streams[0].disconnect();
  assert.equal(input.active, false);
  assert.equal(environment.streams[0].track.stopped, 1);
  assert.deepEqual(frames.at(-1).hands, []);
  assert.match(errors[0], /disconnected/);
});

test('a stalled worker releases a pinch before the worker recovery timeout', () => {
  const { input, frames, statuses } = controller();
  input._active = true;
  input._consume(result(fakeLandmarks()), 100);
  input._lastResult = performance.now() - 800;
  input._lastInference = performance.now() - 1000;
  input._inFlight = true;
  let recoveries = 0;
  input._switchToMain = () => recoveries++;
  input._tick(input._generation);
  assert.deepEqual(frames.at(-1).hands, [], 'A stalled frame cannot leave a drawing gesture held down');
  assert.equal(statuses.at(-1).state, 'searching');
  assert.equal(recoveries, 0, 'A temporary delay does not prematurely rebuild the model');
});

function fakeWorkers() {
  const workers = [];
  globalThis.Worker = class {
    constructor() {
      this.messages = [];
      workers.push(this);
    }
    postMessage(message) {
      this.messages.push(message);
    }
    terminate() {
      this.terminated = true;
    }
    deliver(data) {
      this.onmessage?.({ data });
    }
  };
  globalThis.createImageBitmap = async () => ({
    close() {
      this.closed = true;
    },
  });
  globalThis.OffscreenCanvas = class {};
  return workers;
}

async function startFakeWorker(input, workers) {
  const starting = input.start();
  await flushPromises();
  workers.at(-1).deliver({ type: 'ready' });
  await starting;
  return workers.at(-1);
}

async function requestFrame(input) {
  input.video.readyState = 2;
  input.video.currentTime += 1;
  input._lastInference = performance.now() - 100;
  input._tick(input._generation);
  await flushPromises();
}

test('an inference captured before hiding the tab cannot resume its old pinch after returning', async () => {
  const workers = fakeWorkers();
  const { input, frames } = controller();
  const worker = await startFakeWorker(input, workers);
  await requestFrame(input);
  const captured = worker.messages.at(-1);
  assert.equal(captured.type, 'frame');
  document.hidden = true;
  for (const listener of environment.visibilityListeners) listener();
  document.hidden = false;
  for (const listener of environment.visibilityListeners) listener();
  worker.deliver({ type: 'result', time: captured.time, result: result(fakeLandmarks()) });
  assert.deepEqual(frames.at(-1).hands, [], 'The pre-hide result is discarded');
  assert.equal(input._inFlight, false, 'Discarding a result frees the next frame');

  await requestFrame(input);
  worker.deliver({ type: 'result', time: worker.messages.at(-1).time, result: result(fakeLandmarks()) });
  assert.equal(frames.at(-1).hands[0].pinch, true, 'A new visible frame works normally');
});

test('a delayed bitmap from a previous session closes without clearing the new session frame', async () => {
  const workers = fakeWorkers();
  const { input } = controller();
  await startFakeWorker(input, workers);
  const delayed = deferred();
  globalThis.createImageBitmap = () => delayed.promise;
  await requestFrame(input);
  input.stop();
  const worker = await startFakeWorker(input, workers);
  globalThis.createImageBitmap = async () => ({ close() {} });
  await requestFrame(input);
  assert.equal(input._inFlight, true);
  const currentPending = input._pendingFrame;
  const bitmap = {
    closed: false,
    close() {
      this.closed = true;
    },
  };
  delayed.resolve(bitmap);
  await flushPromises();
  assert.equal(bitmap.closed, true);
  assert.equal(input._pendingFrame, currentPending);
  assert.equal(input._inFlight, true, 'A previous capture cannot unlock a new in-flight request');
  worker.deliver({ type: 'result', time: currentPending.time, result: { landmarks: [] } });
  assert.equal(input._inFlight, false);
});

test('stopping during video startup immediately settles startup and releases the camera', async () => {
  const play = deferred();
  const { input, errors } = controller();
  input.video.play = () => play.promise;
  const starting = input.start();
  await flushPromises();
  assert.equal(input._startupWaits.size, 1);
  input.stop();
  await starting;
  assert.equal(environment.streams[0].track.stopped, 1);
  assert.equal(input._startupWaits.size, 0);
  assert.equal(input.video.srcObject, null);
  play.reject(new Error('Late video failure'));
  await flushPromises();
  assert.deepEqual(errors, [], 'A canceled startup does not report a late error');
});

test('a hung fallback initialization times out, releases camera, and can be retried', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const initialization = deferred();
  const { input, errors } = controller();
  input._initWorker = async () => {
    throw new Error('No worker');
  };
  input._initMain = () => initialization.promise;
  const starting = input.start();
  await flushPromises();
  assert.equal(input._startupWaits.size, 1);
  t.mock.timers.tick(20000);
  await starting;
  assert.equal(input.active, false);
  assert.equal(environment.streams[0].track.stopped, 1);
  assert.equal(input._startupWaits.size, 0);
  assert.match(errors[0], /took too long/);
  initialization.reject(new Error('Late model failure'));
  await flushPromises();
  assert.equal(errors.length, 1);
  input._initMain = async () => {
    input._model = { close() {} };
  };
  await input.start();
  assert.equal(input.active, true);
  assert.equal(environment.cameraCalls.length, 2);
});

test('a worker stall recovers once and stop cancels the pending recovery', async () => {
  const workers = fakeWorkers();
  const { input, frames, errors } = controller();
  const worker = await startFakeWorker(input, workers);
  input._consume(result(fakeLandmarks()), 100);
  input._inFlight = true;
  input._lastInference = performance.now() - 3000;
  const recovery = deferred();
  let fallbackCalls = 0;
  input._initMain = () => {
    fallbackCalls++;
    return recovery.promise;
  };
  input._tick(input._generation);
  input._tick(input._generation);
  assert.equal(fallbackCalls, 1);
  assert.equal(worker.terminated, true);
  assert.deepEqual(frames.at(-1).hands, []);
  input.stop();
  assert.equal(input._startupWaits.size, 0);
  recovery.resolve();
  await flushPromises();
  assert.equal(input.active, false);
  assert.equal(environment.streams[0].track.stopped, 1);
  assert.deepEqual(errors, []);
});

test('a model cleanup exception never leaves the camera running', async () => {
  const { input, frames } = controller();
  input._initWorker = async () => {
    throw new Error('No worker');
  };
  input._initMain = async () => {
    input._model = {
      close() {
        throw new Error('WASM already failed');
      },
    };
  };
  await input.start();
  assert.doesNotThrow(() => input.stop());
  assert.equal(environment.streams[0].track.stopped, 1);
  assert.equal(input.video.srcObject, null);
  assert.equal(input._model, null);
  assert.deepEqual(frames.at(-1).hands, []);
});

test('invalid detection data cannot poison gesture coordinates or the hand overlay', () => {
  const { input, frames } = controller();
  input._active = true;
  const malformed = fakeLandmarks();
  malformed[0] = null;
  assert.doesNotThrow(() => input._consume(result(malformed), 100));
  assert.deepEqual(frames.at(-1).hands, []);
  const infiniteDepth = fakeLandmarks();
  infiniteDepth[0].z = Infinity;
  input._consume(result(infiniteDepth), 145);
  assert.equal(frames.at(-1).hands[0].landmarks[0].z, 0);
  assert.doesNotThrow(() => input._consume(null, 190));
  assert.deepEqual(frames.at(-1).hands, []);
});
