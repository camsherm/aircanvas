/**
 * Private, on-device camera input. Nothing in this module uploads camera frames.
 * A single frame is in flight at a time; rendering never waits for inference.
 */
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const distance = (a, b, aspect = 1) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
const noOp = () => {};
const FRAME_STALE_MS = 700;
const WORKER_STALL_MS = 2500;
const closeModel = (model) => {
  // Cleanup must still release the camera if a damaged WASM model cannot close.
  try {
    model?.close();
  } catch {}
};
const assetRoot = () => new URL(import.meta.env?.BASE_URL || '/', window.location.href).href;

function cameraMessage(error) {
  switch (error?.name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Camera access was declined. You can still draw with your pointer.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No camera found. Connect a camera or draw with your pointer.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Your camera is in use. Close the other camera app and try again.';
    case 'TrackingTimeoutError':
      return 'Hand tracking took too long to start. Try again, or draw with your pointer.';
    case 'SecurityError':
      return 'Camera access needs HTTPS or localhost. You can still use your pointer.';
    default:
      return 'Hand tracking couldn’t start. Try again, or draw with your pointer.';
  }
}

export class HandInput {
  constructor({ onFrame = noOp, onStatus = noOp, onError = noOp } = {}) {
    this.modelBytes = null;
    this.onFrame = onFrame;
    this.onStatus = onStatus;
    this.onError = onError;
    this.video = document.createElement('video');
    this.video.autoplay = true;
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('aria-label', 'Your camera preview. Video stays on this device.');
    this.video.className = 'hand-camera-video';
    this._active = false;
    this._generation = 0;
    this._starting = null;
    this._worker = null;
    this._model = null;
    this._stream = null;
    this._raf = 0;
    this._states = new Map();
    this._stateOrder = 0;
    this._statusKey = '';
    this._inFlight = false;
    this._pendingFrame = null;
    this._frameEpoch = 0;
    this._startupWaits = new Set();
    this._fallbackPending = false;
    this._lastVideoTime = -1;
    this._lastInference = 0;
    this._lastResult = 0;
    this._visibility = () => {
      // A frame captured before leaving the tab must never resume an old pinch.
      this._frameEpoch++;
      this._lastVideoTime = -1;
      if (document.hidden && this._active) this._emitEmpty();
    };
  }

  get active() {
    return this._active;
  }

  async start() {
    if (this._active) return;
    if (this._starting) return this._starting;
    const generation = ++this._generation;
    this._status('loading', 'Opening your camera…');
    const pending = this._start(generation);
    this._starting = pending;
    try {
      await pending;
    } finally {
      if (this._starting === pending) this._starting = null;
    }
  }

  async _start(generation) {
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        const error = new Error('Camera unavailable');
        error.name = 'SecurityError';
        throw error;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          facingMode: 'user',
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 24, max: 30 },
        },
      });
      if (generation !== this._generation) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this._stream = stream;
      this.video.srcObject = stream;
      stream.getVideoTracks().forEach((track) =>
        track.addEventListener(
          'ended',
          () => {
            if (generation !== this._generation) return;
            this._fail(new Error('Camera disconnected. Reconnect it and try again.'), true);
          },
          { once: true },
        ),
      );
      await this._waitForStartup(this.video.play(), generation, 10000);
      if (generation !== this._generation) return;
      this._status('loading', 'Preparing on-device hand tracking…');
      try {
        await this._initWorker(generation);
      } catch (error) {
        if (generation !== this._generation) return;
        this._terminateWorker();
        await this._waitForStartup(this._initMain(generation), generation);
      }
      if (generation !== this._generation) return;
      this._active = true;
      this._inFlight = false;
      this._pendingFrame = null;
      this._lastVideoTime = -1;
      this._lastInference = 0;
      this._lastResult = performance.now();
      document.addEventListener('visibilitychange', this._visibility);
      this._status('ready', 'Camera ready. Bring your hand into view.');
      this._tick(generation);
    } catch (error) {
      if (generation !== this._generation) return;
      this._fail(error);
    }
  }

  async _initWorker(generation) {
    if (
      typeof Worker === 'undefined' ||
      typeof createImageBitmap !== 'function' ||
      typeof OffscreenCanvas === 'undefined'
    ) {
      throw new Error('Worker camera processing unavailable');
    }
    // A classic worker is intentional: the MediaPipe WASM loader uses importScripts.
    const worker = new Worker(new URL('./hands-worker.js', import.meta.url));
    this._worker = worker;
    await new Promise((resolve, reject) => {
      let settled = false;
      const timeout = setTimeout(() => finish(new Error('Hand tracking initialization timed out')), 20000);
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        this._cancelWorkerInit = null;
        if (error) reject(error);
        else resolve();
      };
      this._cancelWorkerInit = () => finish(new Error('Hand tracking stopped'));
      worker.onmessage = ({ data }) => {
        if (generation !== this._generation || this._worker !== worker) return;
        if (data.type === 'ready') finish();
        if (data.type === 'init-error') finish(new Error(data.message));
        if (data.type === 'result') {
          const pending = this._pendingFrame;
          if (!pending || data.time !== pending.time) return;
          this._finishFrame(pending);
          const now = performance.now();
          if (pending.epoch !== this._frameEpoch || document.hidden || now - pending.time > FRAME_STALE_MS)
            return;
          this._lastResult = now;
          this._consume(data.result, data.time);
        }
        if (data.type === 'frame-error') this._switchToMain(generation);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        if (!settled) finish(new Error('Worker initialization failed'));
        else this._switchToMain(generation);
      };
      worker.postMessage({ type: 'init', root: assetRoot(), modelBytes: this.modelBytes });
    });
  }

  _waitForStartup(operation, generation, milliseconds = 20000) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this._startupWaits.delete(cancel);
        if (error) reject(error);
        else resolve(value);
      };
      const cancel = () => finish(new Error('Hand tracking stopped'));
      const timer = setTimeout(
        () =>
          finish(
            Object.assign(new Error('Hand tracking startup timed out'), { name: 'TrackingTimeoutError' }),
          ),
        milliseconds,
      );
      this._startupWaits.add(cancel);
      // Attach both handlers even after cancellation so late failures are handled.
      Promise.resolve(operation).then(
        (value) => finish(null, value),
        (error) => finish(error),
      );
      if (generation !== this._generation) cancel();
    });
  }

  async _initMain(generation) {
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    if (generation !== this._generation) return;
    const vision = await FilesetResolver.forVisionTasks(`${assetRoot()}wasm`);
    if (generation !== this._generation) return;
    const options = {
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    };
    const model = await HandLandmarker.createFromOptions(vision, {
      ...options,
      baseOptions: { modelAssetBuffer: this.modelBytes.slice(), delegate: 'CPU' },
    });
    if (generation !== this._generation) {
      closeModel(model);
      return;
    }
    try {
      const warmup = document.createElement('canvas');
      warmup.width = warmup.height = 64;
      const context = warmup.getContext('2d');
      context.fillStyle = '#c8c8c8';
      context.fillRect(0, 0, 64, 64);
      model.detectForVideo(warmup, 1);
    } catch (error) {
      closeModel(model);
      throw error;
    }
    this._model = model;
  }

  async _switchToMain(generation) {
    if (generation !== this._generation || !this._active || this._fallbackPending) return;
    this._fallbackPending = true;
    this._inFlight = false;
    this._pendingFrame = null;
    this._terminateWorker();
    this._emitEmpty();
    this._status('loading', 'Optimizing hand tracking for this browser…');
    try {
      await this._waitForStartup(this._initMain(generation), generation);
      if (generation === this._generation) {
        this._lastResult = performance.now();
        this._status('ready', 'Camera ready. Bring your hand into view.');
      }
    } catch (error) {
      if (generation === this._generation) this._fail(error);
    } finally {
      if (generation === this._generation) this._fallbackPending = false;
    }
  }

  _tick(generation) {
    if (!this._active || generation !== this._generation) return;
    this._raf = requestAnimationFrame(() => this._tick(generation));
    const now = performance.now();
    if (document.hidden || this._fallbackPending) return;
    // End stale gestures while a worker is stalled, before the longer recovery timeout.
    if (now - this._lastResult > FRAME_STALE_MS && this._states.size) {
      this._emitEmpty();
      this._status('searching', 'Waiting for your camera…');
    }
    if (this._inFlight) {
      if (now - this._lastInference > WORKER_STALL_MS) this._switchToMain(generation);
      return;
    }
    if (this.video.readyState < 2 || this.video.currentTime === this._lastVideoTime) return;
    const interval = this._worker ? 1000 / 24 : 1000 / 15;
    if (now - this._lastInference < interval) return;
    this._lastInference = now;
    this._lastVideoTime = this.video.currentTime;
    if (this._worker) {
      this._inFlight = true;
      const worker = this._worker;
      const pending = { time: now, epoch: this._frameEpoch };
      this._pendingFrame = pending;
      createImageBitmap(this.video)
        .then((bitmap) => {
          if (
            !this._active ||
            generation !== this._generation ||
            this._worker !== worker ||
            pending.epoch !== this._frameEpoch ||
            document.hidden
          ) {
            bitmap.close();
            this._finishFrame(pending);
            return;
          }
          try {
            worker.postMessage({ type: 'frame', bitmap, time: now }, [bitmap]);
          } catch (error) {
            bitmap.close();
            this._switchToMain(generation);
          }
        })
        .catch(() => {
          if (generation === this._generation) this._switchToMain(generation);
        });
    } else if (this._model) {
      try {
        const result = this._model.detectForVideo(this.video, now);
        this._lastResult = performance.now();
        this._consume(result, now);
      } catch (error) {
        this._fail(new Error('Hand tracking paused. Try starting the camera again.'), true);
      }
    }
  }

  _finishFrame(pending) {
    if (this._pendingFrame !== pending) return;
    this._pendingFrame = null;
    this._inFlight = false;
  }

  _consume(result, time) {
    if (!this._active || document.hidden) return;
    const aspect = (this.video.videoWidth || 640) / (this.video.videoHeight || 480);
    const seen = new Set();
    const hands = [];
    const categories = result?.handedness || result?.handednesses || [];
    for (let i = 0; i < (result?.landmarks?.length || 0); i++) {
      const raw = result.landmarks[i];
      if (
        !Array.isArray(raw) ||
        raw.length < 21 ||
        !raw.every((point) => point && Number.isFinite(point.x) && Number.isFinite(point.y))
      )
        continue;
      const handedness = categories[i]?.[0]?.categoryName || `Hand ${i + 1}`;
      const id = seen.has(handedness) ? `${handedness}-${i}` : handedness;
      seen.add(id);
      const span = Math.max(0.025, distance(raw[5], raw[17], aspect));
      const ratio = distance(raw[4], raw[8], aspect) / span;
      const x = clamp(1 - (raw[4].x + raw[8].x) * 0.5, 0, 1);
      const y = clamp((raw[4].y + raw[8].y) * 0.5, 0, 1);
      // Palm span provides relative depth only; this is intentionally bounded.
      const z = clamp((span - 0.17) * 5, -0.8, 0.8);
      let state = this._states.get(id);
      if (!state) state = { x, y, z, pinch: false, time, order: this._stateOrder++ };
      const dt = clamp((time - state.time) / 1000, 0, 0.15);
      const xyAlpha = 1 - Math.exp(-dt / 0.022);
      const zAlpha = 1 - Math.exp(-dt / 0.085);
      state.x += (x - state.x) * xyAlpha;
      state.y += (y - state.y) * xyAlpha;
      state.z += (z - state.z) * zAlpha;
      state.pinch = state.pinch ? ratio < 0.56 : ratio < 0.35;
      state.time = time;
      this._states.set(id, state);
      hands.push({
        id,
        x: state.x,
        y: state.y,
        z: state.z,
        pinch: state.pinch,
        handedness,
        landmarks: raw.map((point) => ({
          x: 1 - point.x,
          y: point.y,
          z: Number.isFinite(point.z) ? point.z : 0,
        })),
        _order: state.order,
      });
    }
    for (const id of this._states.keys()) if (!seen.has(id)) this._states.delete(id);
    hands.sort((a, b) => a._order - b._order);
    hands.forEach((hand) => {
      delete hand._order;
    });
    this._status(
      hands.length ? 'tracking' : 'searching',
      hands.length ? 'Hand tracking is live.' : 'Bring your hand into view.',
    );
    this.onFrame({ hands, time });
  }

  _status(state, message) {
    const key = `${state}:${message}`;
    if (key === this._statusKey) return;
    this._statusKey = key;
    this.onStatus({ state, message });
  }

  _emitEmpty() {
    this._states.clear();
    this.onFrame({ hands: [], time: performance.now() });
  }

  _terminateWorker() {
    this._cancelWorkerInit?.();
    this._cancelWorkerInit = null;
    if (this._worker) {
      this._worker.onmessage = null;
      this._worker.onerror = null;
      this._worker.terminate();
      this._worker = null;
    }
  }

  _fail(error, useMessage = false) {
    this.stop();
    this.onError(useMessage ? error.message : cameraMessage(error));
  }

  stop() {
    ++this._generation;
    this._active = false;
    this._starting = null;
    this._fallbackPending = false;
    this._inFlight = false;
    this._pendingFrame = null;
    this._frameEpoch++;
    for (const cancel of this._startupWaits) cancel();
    cancelAnimationFrame(this._raf);
    this._raf = 0;
    document.removeEventListener('visibilitychange', this._visibility);
    this._terminateWorker();
    closeModel(this._model);
    this._model = null;
    if (this._stream) {
      this._stream.getTracks().forEach((track) => track.stop());
      this._stream = null;
    }
    this.video.pause();
    this.video.srcObject = null;
    this._emitEmpty();
    this._status('stopped', 'Camera off.');
  }

  dispose() {
    this.stop();
    this.video.remove();
  }
}
