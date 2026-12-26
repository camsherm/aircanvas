/** Development-only inference smoke test. No camera is opened or requested. */
import { verifyHandModel } from './hand-model.js';
import { HandInput } from './hands.js';

const output = document.createElement('pre');
output.style.cssText =
  'white-space:pre-wrap;max-width:880px;margin:48px auto;padding:28px;border:1px solid #cbd5e1;border-radius:20px;background:#f8fafc;color:#0f172a;font:15px/1.7 ui-monospace,monospace';
document.body.style.cssText = 'margin:0;background:#e2e8f0';
document.body.append(output);
document.body.dataset.result = 'ready';
document.title = 'AirCanvas hand inference QA';
const report = { result: 'running', cameraRequested: false, checks: [], startedAt: new Date().toISOString() };
window.__handQA = report;
const log = (message) => {
  output.textContent += `${message}\n`;
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const root = new URL(import.meta.env.BASE_URL || '/', window.location.href).href;
const elapsed = (since) => Math.round(performance.now() - since);

function withTimeout(promise, label, milliseconds = 35000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${milliseconds}ms`)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function run(modelBytes) {
  let worker = null;
  let input = null;
  let bitmap = null;
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 480;
  const context = canvas.getContext('2d');
  assert(context, '2D canvas is available');
  context.fillStyle = '#d6d9e2';
  context.fillRect(0, 0, canvas.width, canvas.height);
  log('AirCanvas — local inference smoke test');
  log('Input: generated 640 × 480 blank canvas. No camera or user video.');

  try {
    log('\n1. Initializing the actual MediaPipe model inside a classic worker…');
    const workerStart = performance.now();
    worker = new Worker(new URL('./hands-worker.js', import.meta.url));
    let resolveReady;
    let rejectReady;
    let resolveResult;
    let rejectResult;
    const ready = new Promise((resolve, reject) => {
      resolveReady = resolve;
      rejectReady = reject;
    });
    const result = new Promise((resolve, reject) => {
      resolveResult = resolve;
      rejectResult = reject;
    });
    // Both promises may reject before they are awaited; attach handlers immediately.
    ready.catch(() => {});
    result.catch(() => {});
    worker.onmessage = ({ data }) => {
      if (data.type === 'ready') resolveReady(data);
      if (data.type === 'result') resolveResult(data);
      if (data.type === 'init-error' || data.type === 'frame-error') {
        const error = new Error(data.message || data.type);
        rejectReady(error);
        rejectResult(error);
      }
    };
    worker.onerror = (event) => {
      const error = new Error(event.message || 'Worker failed');
      rejectReady(error);
      rejectResult(error);
    };
    worker.postMessage({ type: 'init', root, modelBytes });
    const initialized = await withTimeout(ready, 'Worker model initialization');
    const workerInitMs = elapsed(workerStart);
    log(`   PASS: worker ready using ${initialized.delegate || 'unknown'} delegate (${workerInitMs}ms).`);
    report.checks.push({
      name: 'worker model initialization',
      pass: true,
      delegate: initialized.delegate,
      milliseconds: workerInitMs,
    });

    log('2. Running real worker inference on an ImageBitmap…');
    const inferStart = performance.now();
    bitmap = await createImageBitmap(canvas);
    worker.postMessage({ type: 'frame', bitmap, time: performance.now() }, [bitmap]);
    bitmap = null; // Ownership now belongs to the worker, which closes it after inference.
    const detected = await withTimeout(result, 'Worker inference', 12000);
    assert(Array.isArray(detected.result?.landmarks), 'Worker returns a landmarks array');
    assert(detected.result.landmarks.length === 0, 'Blank input should not produce a hand');
    const workerInferMs = elapsed(inferStart);
    log(`   PASS: ${detected.result.landmarks.length} hands in blank input (${workerInferMs}ms).`);
    report.checks.push({
      name: 'worker inference',
      pass: true,
      detectedHands: detected.result.landmarks.length,
      milliseconds: workerInferMs,
    });
    worker.postMessage({ type: 'dispose' });
    worker.terminate();
    worker = null;

    log('3. Initializing the main-thread fallback with the same actual model…');
    const mainStart = performance.now();
    const emptyFrames = [];
    input = new HandInput({ onFrame: (frame) => emptyFrames.push(frame) });
    input.modelBytes = modelBytes;
    await withTimeout(input._initMain(0), 'Main-thread model initialization');
    assert(input._model, 'Main-thread fallback created a model');
    const mainInitMs = elapsed(mainStart);
    log(`   PASS: fallback model ready (${mainInitMs}ms).`);
    report.checks.push({ name: 'main-thread model initialization', pass: true, milliseconds: mainInitMs });

    log('4. Running real fallback inference on the canvas…');
    const mainInferStart = performance.now();
    const mainDetected = input._model.detectForVideo(canvas, performance.now());
    assert(Array.isArray(mainDetected.landmarks), 'Fallback returns a landmarks array');
    assert(mainDetected.landmarks.length === 0, 'Blank fallback input should not produce a hand');
    const mainInferMs = elapsed(mainInferStart);
    log(`   PASS: ${mainDetected.landmarks.length} hands in blank input (${mainInferMs}ms).`);
    report.checks.push({
      name: 'main-thread inference',
      pass: true,
      detectedHands: mainDetected.landmarks.length,
      milliseconds: mainInferMs,
    });
    log('5. Checking stop and cleanup…');
    input.stop();
    assert(!input.active, 'Stopped input is inactive');
    assert(input._model === null, 'Stop closes and releases the fallback model');
    assert(input._worker === null, 'Stop leaves no worker reference');
    assert(input._stream === null && input.video.srcObject === null, 'Stop leaves no capture stream');
    assert(input._raf === 0, 'Stop leaves no scheduled animation callback');
    assert(emptyFrames.at(-1)?.hands.length === 0, 'Stop emits an empty hand frame');
    input.dispose();
    input = null;
    report.checks.push({ name: 'stop and cleanup', pass: true });
    log('   PASS: model closed, worker terminated, no camera or animation resources.');
    report.result = 'pass';
    report.finishedAt = new Date().toISOString();
    document.body.dataset.result = 'pass';
    log('\nPASS — Actual worker and fallback model initialization and inference completed.');
    log(
      'This smoke test does not verify real-hand accuracy, camera permission behavior, or gesture quality.',
    );
  } catch (error) {
    report.result = 'fail';
    report.error = error?.message || String(error);
    report.finishedAt = new Date().toISOString();
    document.body.dataset.result = 'fail';
    log(`\nFAIL — ${report.error}`);
    console.error('AirCanvas inference QA failed:', error);
  } finally {
    bitmap?.close();
    worker?.terminate();
    input?.dispose();
    canvas.remove();
  }
}

const picker = document.createElement('input');
picker.type = 'file';
picker.accept = '.task';
picker.setAttribute('aria-label', 'Local Hand Landmarker model');
log('Choose a local Hand Landmarker v1 file to start the blank-frame inference check.');
output.append(picker);
picker.addEventListener('change', async () => {
  try {
    const modelBytes = await verifyHandModel(picker.files[0]);
    document.body.dataset.result = 'running';
    picker.remove();
    await run(modelBytes);
  } catch (error) {
    report.result = document.body.dataset.result = 'fail';
    log(error.message);
  }
});
