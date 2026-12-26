/* Inference runs separately from the WebGL animation. Camera pixels never leave this worker. */
let model = null;
let initializing = false;
let disposed = false;

async function initialize(root, modelBytes) {
  if (initializing) return;
  initializing = true;
  try {
    const { FilesetResolver, HandLandmarker } = await import('@mediapipe/tasks-vision');
    const vision = await FilesetResolver.forVisionTasks(`${root}wasm`);
    const options = {
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.6,
      minHandPresenceConfidence: 0.6,
      minTrackingConfidence: 0.6,
    };
    // CPU inference stays off the UI thread and avoids competing with the studio's GPU.
    let delegate = 'CPU';
    try {
      model = await HandLandmarker.createFromOptions(vision, {
        ...options,
        canvas: new OffscreenCanvas(640, 480),
        baseOptions: { modelAssetBuffer: modelBytes.slice(), delegate },
      });
    } catch (error) {
      delegate = 'GPU';
      model = await HandLandmarker.createFromOptions(vision, {
        ...options,
        canvas: new OffscreenCanvas(640, 480),
        baseOptions: { modelAssetBuffer: modelBytes.slice(), delegate },
      });
    }
    if (disposed) {
      model.close();
      model = null;
      return;
    }
    const warmup = new OffscreenCanvas(64, 64);
    const context = warmup.getContext('2d');
    context.fillStyle = '#c8c8c8';
    context.fillRect(0, 0, 64, 64);
    model.detectForVideo(warmup, 1);
    self.postMessage({ type: 'ready', delegate });
  } catch (error) {
    model?.close();
    model = null;
    self.postMessage({ type: 'init-error', message: error?.message || 'Hand tracking unavailable' });
  } finally {
    initializing = false;
  }
}

self.onmessage = ({ data }) => {
  if (data.type === 'init') initialize(data.root, data.modelBytes);
  if (data.type === 'dispose') {
    disposed = true;
    model?.close();
    model = null;
    self.close();
  }
  if (data.type === 'frame') {
    const { bitmap, time } = data;
    try {
      if (!model || disposed) return;
      const result = model.detectForVideo(bitmap, time);
      self.postMessage({
        type: 'result',
        time,
        result: {
          landmarks: result.landmarks,
          handedness: result.handedness,
        },
      });
    } catch (error) {
      self.postMessage({ type: 'frame-error', message: error?.message || 'Frame unavailable' });
    } finally {
      bitmap.close();
    }
  }
};
