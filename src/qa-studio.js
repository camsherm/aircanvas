/** Development-only integration checks against the real studio in an isolated iframe. */
const QA_KEY = 'aircanvas-studio-qa-v1';
const REAL_KEY = 'aircanvas-studio-v1';
const QA_COLLECTION_KEY = 'aircanvas-collection-qa-v1';
const REAL_COLLECTION_KEY = 'aircanvas-collection-v1';
const WIDTH = 1000;
const HEIGHT = 700;
const SYNTHETIC_MIN = 810000;
let iframe;
let app;
let doc;
let canvas;
let pointerId = SYNTHETIC_MIN;
let running = false;

const style = document.createElement('style');
style.textContent = `*{box-sizing:border-box}body{margin:0;padding:28px;background:#e8e7e2;color:#30332f;font:14px/1.6 -apple-system,BlinkMacSystemFont,sans-serif}main{max-width:1100px;margin:auto}h1{font-size:25px;letter-spacing:-.7px;margin:0 0 8px}p{max-width:830px;color:#5a625d}button{font:600 14px inherit;border:0;border-radius:13px;padding:13px 20px;background:#343d35;color:white;cursor:pointer}button:disabled{opacity:.5;cursor:wait}pre{white-space:pre-wrap;overflow-wrap:anywhere;padding:22px;background:#f8f9f5;border:1px solid #d1d6cb;border-radius:18px;font:12px/1.7 ui-monospace,monospace;min-height:115px}#stage{overflow:auto;padding:4px 0 20px}iframe{display:block;width:${WIDTH}px;height:${HEIGHT}px;border:1px solid #cbd0c5;border-radius:22px;background:#e8e5df}small{display:block;margin:12px 0;color:#60675e}`;
document.head.append(style);
document.title = 'AirCanvas studio integration QA';
document.body.innerHTML =
  '<main><h1>AirCanvas · Studio integration checks</h1><p>Exercise the real renderer, symmetry, collection, gallery, undo history, export, and recovery in an isolated development session. Your regular saved sculpture and collection stay untouched. No camera is requested.</p><button id="run-checks">Run checks</button><small>Synthetic pointer events test application gesture logic. Native pointer capture, physical touch, and live hand tracking still require device testing.</small><pre id="results" role="status" aria-live="polite">Ready. Press Run checks.</pre><div id="stage"></div></main>';
document.body.dataset.result = 'ready';
const output = document.querySelector('#results');
const button = document.querySelector('#run-checks');
const log = (text) => {
  output.textContent += `${text}\n`;
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const diagnostics = () => app.airCanvasDiagnostics;

async function until(predicate, message, timeout = 30000) {
  const start = performance.now();
  while (performance.now() - start < timeout) {
    if (predicate()) return;
    await pause(30);
  }
  throw new Error(`Timed out: ${message}`);
}

async function frames(count = 3) {
  for (let i = 0; i < count; i++) await new Promise((resolve) => app.requestAnimationFrame(resolve));
}

// Camera easing is frame-driven. A fixed delay can expire before the next render
// on a busy system, so check the actual view and retain the numeric tolerances.
async function waitForView(yaw, zoom) {
  await until(
    () =>
      Math.abs(diagnostics().cameraYaw - yaw) < 0.003 && Math.abs(diagnostics().cameraZoom - zoom) < 0.003,
    'camera settled at the requested orientation and zoom',
  );
}

function click(selector) {
  const element = doc.querySelector(selector);
  assert(element, `Control exists: ${selector}`);
  assert(!element.disabled, `Control is enabled: ${selector}`);
  element.click();
}

function pointer(type, x, y, { id = pointerId, kind = 'mouse', primary = true } = {}) {
  canvas.dispatchEvent(
    new app.PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: id,
      pointerType: kind,
      isPrimary: primary,
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
      pressure: type === 'pointerup' || type === 'pointercancel' ? 0 : 0.5,
    }),
  );
}

function installSyntheticCapture() {
  // The browser does not register dispatched PointerEvents as active pointers.
  // Shim only capture bookkeeping for our reserved IDs; native gestures retain
  // the real methods. The app's gesture handlers and simulation stay unchanged.
  const captured = new Set();
  for (const name of ['setPointerCapture', 'hasPointerCapture', 'releasePointerCapture']) {
    const native = canvas[name].bind(canvas);
    canvas[name] = (id) => {
      if (id < SYNTHETIC_MIN) return native(id);
      if (name === 'setPointerCapture') captured.add(id);
      if (name === 'releasePointerCapture') captured.delete(id);
      if (name === 'hasPointerCapture') return captured.has(id);
    };
  }
}

async function loadStudio() {
  iframe?.remove();
  iframe = document.createElement('iframe');
  iframe.title = 'Isolated AirCanvas integration studio';
  iframe.src = '/?__qa=1';
  document.querySelector('#stage').replaceChildren(iframe);
  await until(
    () => {
      try {
        return iframe.contentWindow.airCanvasDiagnostics?.renderedFrames > 1;
      } catch {
        return false;
      }
    },
    'studio initialized',
    120000,
  );
  app = iframe.contentWindow;
  doc = iframe.contentDocument;
  canvas = doc.querySelector('#studio');
  assert(
    diagnostics().storageKey === QA_KEY,
    'Refusing checks: development session storage isolation is missing',
  );
  assert(
    diagnostics().collectionKey === QA_COLLECTION_KEY,
    'Refusing checks: development collection storage isolation is missing',
  );
  installSyntheticCapture();
  if (!diagnostics().paused) click('#motion');
  await frames();
}

async function clearScene() {
  if (diagnostics().strokes) {
    click('#clear');
    assert(doc.querySelector('#clear-dialog').open, 'Clear confirmation opens');
    click('#clear-confirm');
    await frames();
  }
  assert(diagnostics().strokes === 0, 'Canvas is empty');
}

function drag(points, kind = 'mouse') {
  const id = ++pointerId;
  pointer('pointerdown', ...points[0], { id, kind });
  for (const p of points.slice(1)) pointer('pointermove', ...p, { id, kind });
  pointer('pointerup', ...points.at(-1), { id, kind });
}

function selectSymmetry(mode) {
  click('#symmetry-open');
  assert(doc.querySelector('#symmetry-dialog').open, 'Symmetry chooser opens');
  click(`[data-symmetry="${mode}"]`);
  assert(!doc.querySelector('#symmetry-dialog').open, 'Choosing symmetry closes its dialog');
  assert(diagnostics().symmetry === mode, 'Chosen symmetry reaches the drawing state');
  assert(
    doc.querySelector(`[data-symmetry="${mode}"]`).getAttribute('aria-pressed') === 'true',
    'Chosen symmetry exposes its pressed state',
  );
}

async function openCollection() {
  click('#collection-open');
  assert(doc.querySelector('#collection-dialog').open, 'Collection opens');
  const preview = doc.querySelector('#collection-preview');
  await until(() => preview.complete && preview.naturalWidth > 0, 'current collection preview decoded');
  assert(
    preview.naturalWidth === 360 && preview.naturalHeight === 270,
    'Current collection preview is a rendered 360 × 270 image',
  );
}

function closeDialogs() {
  doc?.querySelectorAll('dialog[open]').forEach((dialog) => dialog.close());
}

async function exportProject() {
  click('#export');
  await until(() => doc.querySelector('#export-dialog').open, 'export dialog opened');
  const dialog = doc.querySelector('#export-dialog');
  const title = doc.getElementById(dialog.getAttribute('aria-labelledby'));
  assert(title?.textContent.trim(), 'Export dialog has an accessible name');
  const image = doc.querySelector('#export-preview');
  await until(() => image.complete && image.naturalWidth > 0, 'export preview decoded');
  assert(image.naturalWidth === 1800 && image.naturalHeight === 1350, 'Export image is 1800 × 1350');
  const projectURL = doc.querySelector('#save-project').href;
  const imageURL = doc.querySelector('#save-image').href;
  assert(
    projectURL.startsWith('blob:') && imageURL.startsWith('blob:'),
    'Both download links use local Blob URLs',
  );
  assert(
    doc.querySelector('#save-project').download.endsWith('.aircanvas'),
    'Editable sculpture download has its file extension',
  );
  // Reading a Blob URL stays local; this does not issue a network request.
  const data = await (await app.fetch(projectURL)).json();
  return { data, dialog, image };
}

button.addEventListener('click', async () => {
  if (running) return;
  running = true;
  button.disabled = true;
  document.body.dataset.result = 'running';
  output.textContent = '';
  const report = {
    result: 'running',
    checks: [],
    cameraRequested: false,
    syntheticCaptureShim: true,
    startedAt: new Date().toISOString(),
  };
  window.__studioQA = report;
  const userSave = localStorage.getItem(REAL_KEY);
  const previousQA = localStorage.getItem(QA_KEY);
  const userCollection = localStorage.getItem(REAL_COLLECTION_KEY);
  const previousQACollection = localStorage.getItem(QA_COLLECTION_KEY);
  let setupComplete = false;
  const check = async (name, test) => {
    const start = performance.now();
    try {
      const detail = await test();
      report.checks.push({
        name,
        pass: true,
        milliseconds: Math.round(performance.now() - start),
        ...(detail || {}),
      });
      log(`PASS · ${name}${detail ? ` — ${JSON.stringify(detail)}` : ''}`);
    } catch (error) {
      report.checks.push({ name, pass: false, message: error.message });
      log(`FAIL · ${name} — ${error.message}`);
    }
  };
  try {
    log('Actual application integration. No camera, external network calls, or production storage writes.');
    log('Capture bookkeeping is simulated only for dispatched test pointers.\n');
    localStorage.removeItem(QA_KEY);
    localStorage.removeItem(QA_COLLECTION_KEY);
    await loadStudio();
    await clearScene();
    // A reload establishes an empty scene with empty history through real autosave.
    await until(() => {
      try {
        return JSON.parse(localStorage.getItem(QA_KEY))?.sculpture?.strokes?.length === 0;
      } catch {
        return false;
      }
    }, 'empty QA sculpture autosaved');
    await loadStudio();
    setupComplete = true;
    await check('An empty click leaves the sculpture and history untouched', async () => {
      assert(
        diagnostics().strokes === 0 && !diagnostics().canUndo && !diagnostics().canRedo,
        'Fresh saved canvas starts with no history',
      );
      drag([[500, 330]]);
      await frames();
      assert(diagnostics().strokes === 0, 'A click must not leave an invisible stroke');
      assert(!diagnostics().canUndo && !diagnostics().canRedo, 'A click must not create history');
    });
    await check('Draw, Undo, and Redo restore the same stroke', async () => {
      click('[data-tool="draw"]');
      const points = Array.from({ length: 25 }, (_, i) => [390 + i * 8, 330 + Math.sin(i / 4) * 35]);
      drag(points);
      await frames();
      const drawn = diagnostics();
      assert(
        drawn.strokes === 1 && drawn.points > 8 && drawn.canUndo,
        'A real stroke must be drawable and undoable',
      );
      click('#undo');
      await frames();
      assert(
        diagnostics().strokes === 0 && diagnostics().canRedo,
        'Undo removes the stroke and enables Redo',
      );
      click('#redo');
      await frames();
      assert(
        diagnostics().strokes === drawn.strokes && diagnostics().points === drawn.points,
        'Redo restores identical stroke/point counts',
      );
      return { strokes: drawn.strokes, points: drawn.points };
    });
    await check('Two touches orbit and zoom without accidental drawing', async () => {
      await clearScene();
      click('[data-tool="draw"]');
      const before = diagnostics();
      const a = ++pointerId,
        b = ++pointerId;
      pointer('pointerdown', 430, 330, { id: a, kind: 'touch' });
      pointer('pointerdown', 560, 330, { id: b, kind: 'touch', primary: false });
      pointer('pointermove', 420, 350, { id: a, kind: 'touch' });
      pointer('pointermove', 650, 350, { id: b, kind: 'touch', primary: false });
      await until(
        () =>
          Math.abs(diagnostics().cameraYaw - before.cameraYaw) > 0.03 &&
          Math.abs(diagnostics().cameraZoom - before.cameraZoom) > 0.3,
        'two-finger gesture moves camera',
      );
      const transformed = diagnostics();
      assert(
        Math.abs(transformed.cameraYaw - before.cameraYaw) > 0.03,
        'Two-touch movement rotates the sculpture',
      );
      assert(
        Math.abs(transformed.cameraZoom - before.cameraZoom) > 0.3,
        'Two-touch spread changes the camera zoom',
      );
      pointer('pointerup', 650, 350, { id: b, kind: 'touch', primary: false });
      pointer('pointermove', 480, 380, { id: a, kind: 'touch' });
      pointer('pointerup', 480, 380, { id: a, kind: 'touch' });
      await frames();
      assert(
        diagnostics().strokes === 0,
        'Neither the initial touch nor remaining finger draws a stray ribbon',
      );
      return {
        yawDelta: +(transformed.cameraYaw - before.cameraYaw).toFixed(3),
        zoomDelta: +(transformed.cameraZoom - before.cameraZoom).toFixed(3),
      };
    });
    await check('Drawing stays finite and unclipped after a 90-degree orbit', async () => {
      await clearScene();
      click('#reset-view');
      await waitForView(-0.22, 8.6);
      click('[data-tool="orbit"]');
      const delta = (Math.PI / 2 + 0.22) / 0.006;
      drag([
        [300, 330],
        [300 + delta, 330],
      ]);
      await until(() => Math.abs(diagnostics().cameraYaw - Math.PI / 2) < 0.015, 'quarter-turn settled');
      click('[data-tool="draw"]');
      drag(Array.from({ length: 21 }, (_, i) => [430 + i * 7, 325 + Math.sin(i / 3) * 25]));
      await frames();
      assert(
        diagnostics().strokes === 1 && diagnostics().finite,
        'Quarter-turn drawing creates one finite stroke',
      );
      const { data, dialog } = await exportProject();
      const points = data.strokes.flatMap((stroke) => stroke.points);
      assert(points.length > 8, 'Quarter-turn stroke has a continuous path');
      assert(
        points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)),
        'Every exported coordinate is finite',
      );
      assert(
        points.every((p) => Math.abs(p.x) < 5.9 && p.y > -2.2 && p.y < 4.9 && Math.abs(p.z) < 3.9),
        'Central-screen drawing avoids the physics clamping boundaries',
      );
      dialog.close();
      return { yaw: +diagnostics().cameraYaw.toFixed(3), points: points.length };
    });
    await check('Export has a named dialog, decoded PNG preview, and local downloads', async () => {
      const before = diagnostics();
      const { data, dialog } = await exportProject();
      assert(data.strokes.length === before.strokes, 'Editable download contains the current stroke count');
      const points = data.strokes.reduce((n, s) => n + s.points.length, 0);
      assert(points === before.points, 'Editable download contains the current point count');
      const framesBefore = diagnostics().renderedFrames;
      await until(() => diagnostics().renderedFrames > framesBefore, 'renderer advances during export');
      assert(
        diagnostics().renderedFrames > framesBefore,
        'Rendering remains responsive while export is open',
      );
      dialog.close();
      return { image: '1800 × 1350', strokes: data.strokes.length, points };
    });
    await check('Mirror and Fourfold draw complete groups with one-step Undo and Redo', async () => {
      closeDialogs();
      click('#reset-view');
      await waitForView(-0.22, 8.6);
      const results = [];
      for (const [mode, count] of [
        ['mirror', 2],
        ['radial', 4],
      ]) {
        await clearScene();
        selectSymmetry(mode);
        drag(Array.from({ length: 25 }, (_, i) => [470 + i * 5, 330 + Math.sin(i / 4) * 40]));
        await frames();
        const drawn = diagnostics();
        assert(drawn.strokes === count && drawn.points > count * 8, `${mode} creates all ${count} ribbons`);
        assert(drawn.finite && drawn.canUndo, `${mode} drawing is finite and undoable`);
        click('#undo');
        await frames();
        assert(
          diagnostics().strokes === 0 && diagnostics().canRedo,
          `${mode} Undo removes the whole gesture`,
        );
        click('#redo');
        await frames();
        assert(
          diagnostics().strokes === count && diagnostics().points === drawn.points,
          `${mode} Redo restores the whole gesture`,
        );
        results.push({ mode, strokes: drawn.strokes, points: drawn.points });
      }
      return { gestures: results };
    });
    await check('Drawing symmetry survives the actual autosave and studio reload', async () => {
      // Select through the real controls even if a preceding check failed.
      closeDialogs();
      selectSymmetry('radial');
      const before = diagnostics();
      await until(() => {
        try {
          return JSON.parse(localStorage.getItem(QA_KEY))?.preferences?.symmetry === 'radial';
        } catch {
          return false;
        }
      }, 'Fourfold preference autosaved');
      await loadStudio();
      assert(diagnostics().symmetry === 'radial', 'Reload restores Fourfold drawing');
      assert(
        doc.querySelector('#symmetry-label').textContent === 'Fourfold',
        'Reload restores the visible symmetry label',
      );
      assert(
        doc.querySelector('[data-symmetry="radial"]').getAttribute('aria-pressed') === 'true',
        'Reload restores the selected chooser option',
      );
      assert(
        diagnostics().strokes === before.strokes && diagnostics().points === before.points,
        'Reload preserves the drawing alongside the preference',
      );
      return { symmetry: diagnostics().symmetry, strokes: diagnostics().strokes };
    });
    await check(
      'Named collection pieces save thumbnails, load with Undo, and recover removed pieces',
      async () => {
        closeDialogs();
        await clearScene();
        click('#reset-view');
        await waitForView(-0.22, 8.6);
        selectSymmetry('mirror');
        drag(Array.from({ length: 22 }, (_, i) => [480 + i * 5, 330 + Math.sin(i / 3) * 30]));
        await frames();
        const original = diagnostics();
        assert(original.strokes === 2, 'Collection fixture has a mirrored sculpture');
        const name = 'QA · Mirrored daydream';
        try {
          await openCollection();
          assert(
            doc.querySelectorAll('#collection-grid .collection-card').length === 0,
            'The isolated QA collection starts empty',
          );
          const input = doc.querySelector('#sculpture-name');
          input.value = name;
          input.dispatchEvent(new app.Event('input', { bubbles: true }));
          doc.querySelector('#collection-save-form').requestSubmit();
          await until(
            () => doc.querySelectorAll('#collection-grid .collection-card').length === 1,
            'named collection piece saved',
          );
          const saved = JSON.parse(localStorage.getItem(QA_COLLECTION_KEY));
          const entry = saved?.entries?.[0];
          assert(saved.version === 1 && entry?.name === name, 'Persisted collection stores the chosen name');
          assert(
            entry.sculpture.strokes.length === original.strokes,
            'Persisted piece contains the current sculpture',
          );
          assert(entry.theme === original.theme, 'Persisted piece contains its environment');
          assert(
            Math.abs(entry.view.y - original.cameraYaw) < 0.015 &&
              Math.abs(entry.view.zoom - original.cameraZoom) < 0.015,
            'Persisted piece contains its camera view',
          );
          assert(
            entry.thumbnail.startsWith('data:image/jpeg;base64,'),
            'Persisted piece contains its rendered thumbnail',
          );
          const image = doc.querySelector('#collection-grid img');
          await until(() => image.complete && image.naturalWidth > 0, 'saved collection thumbnail decoded');
          assert(
            image.naturalWidth === 360 && image.naturalHeight === 270,
            'Saved thumbnail decodes at 360 × 270',
          );
          assert(
            doc.querySelector('#collection-grid strong').textContent === name,
            'The collection displays the exact name',
          );
          const savedEntry = JSON.stringify(entry);
          closeDialogs();
          selectSymmetry('none');
          drag(Array.from({ length: 20 }, (_, i) => [390 + i * 6, 280 + Math.sin(i / 3) * 20]));
          click('#environment');
          click('[data-tool="orbit"]');
          drag([
            [430, 330],
            [490, 340],
            [550, 350],
          ]);
          canvas.dispatchEvent(new app.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 600 }));
          await waitForView(0.5, 11.6);
          const changed = diagnostics();
          assert(changed.strokes === original.strokes + 1, 'Canvas changed independently after saving');
          assert(changed.theme !== original.theme, 'Environment changed independently after saving');
          assert(
            Math.abs(changed.cameraYaw - original.cameraYaw) > 0.4 &&
              Math.abs(changed.cameraZoom - original.cameraZoom) > 2.4,
            'Camera orientation and zoom changed independently after saving',
          );
          const assertAppearance = async (expected, action) => {
            assert(diagnostics().theme === expected.theme, `${action} restores the environment`);
            await until(
              () =>
                Math.abs(diagnostics().cameraYaw - expected.cameraYaw) < 0.015 &&
                Math.abs(diagnostics().cameraZoom - expected.cameraZoom) < 0.015,
              `${action} restores the camera orientation and zoom`,
            );
          };
          await openCollection();
          click('#collection-grid .collection-art');
          await frames();
          assert(!doc.querySelector('#collection-dialog').open, 'Opening a piece returns to the editor');
          assert(
            diagnostics().strokes === original.strokes && diagnostics().points === original.points,
            'Opening a piece restores its saved geometry',
          );
          assert(doc.querySelector('#art-title').textContent === name, 'Opening a piece restores its name');
          await assertAppearance(original, 'Opening a piece');
          click('#undo');
          await frames();
          assert(
            diagnostics().strokes === changed.strokes && diagnostics().points === changed.points,
            'Undo opening restores the previous canvas',
          );
          await assertAppearance(changed, 'Undo opening');
          click('#redo');
          await frames();
          assert(
            diagnostics().strokes === original.strokes && diagnostics().points === original.points,
            'Redo returns to the saved piece',
          );
          await assertAppearance(original, 'Redo opening');
          await openCollection();
          click('#collection-grid .collection-remove');
          assert(
            doc.querySelectorAll('#collection-grid .collection-card').length === 0,
            'Remove clears the piece from the collection',
          );
          assert(
            JSON.parse(localStorage.getItem(QA_COLLECTION_KEY)).entries.length === 0,
            'Remove is persisted',
          );
          assert(!doc.querySelector('#collection-undo').hidden, 'Remove exposes a visible Undo action');
          click('#collection-undo');
          assert(
            doc.querySelectorAll('#collection-grid .collection-card').length === 1,
            'Undo remove returns the piece',
          );
          assert(
            JSON.stringify(JSON.parse(localStorage.getItem(QA_COLLECTION_KEY)).entries[0]) === savedEntry,
            'Undo remove restores the same ID, geometry, name, thumbnail, and metadata',
          );
          assert(doc.querySelector('#collection-undo').hidden, 'Successful recovery dismisses Undo remove');
          return {
            name,
            thumbnail: '360 × 270 JPEG',
            savedStrokes: original.strokes,
            loadUndo: true,
            appearanceUndo: true,
            removalUndo: true,
          };
        } finally {
          closeDialogs();
        }
      },
    );
    await check(
      'Gallery mode isolates the editor, rotates without drawing, and restores the view on Escape',
      async () => {
        closeDialogs();
        click('[data-tool="draw"]');
        click('#reset-view');
        await waitForView(-0.22, 8.6);
        const before = diagnostics();
        assert(before.strokes > 0, 'Gallery fixture contains a sculpture');
        try {
          await openCollection();
          click('#present');
          await frames();
          assert(
            diagnostics().presenting && !doc.querySelector('#presentation').hidden,
            'Gallery mode is visible',
          );
          assert(!doc.querySelector('#collection-dialog').open, 'Entering gallery closes the collection');
          assert(
            doc.querySelector('#app').inert &&
              doc.querySelector('#app').getAttribute('aria-hidden') === 'true',
            'Editor controls are inert and hidden from assistive navigation',
          );
          assert(
            doc.activeElement === doc.querySelector('#gallery-exit'),
            'Gallery entry moves focus to Done',
          );
          if (!diagnostics().galleryRotating) click('#gallery-rotate');
          assert(
            doc.querySelector('#gallery-rotate').getAttribute('aria-pressed') === 'true',
            'Rotation toggle exposes the running state',
          );
          const spinningYaw = diagnostics().cameraYaw;
          await until(() => Math.abs(diagnostics().cameraYaw - spinningYaw) > 0.02, 'gallery advances');
          assert(
            Math.abs(diagnostics().cameraYaw - spinningYaw) > 0.02,
            'Enabled rotation turns the sculpture',
          );
          click('#gallery-rotate');
          assert(
            !diagnostics().galleryRotating &&
              doc.querySelector('#gallery-rotate').getAttribute('aria-pressed') === 'false',
            'Rotation pauses through its control',
          );
          await frames(6);
          await pause(500);
          const restingYaw = diagnostics().cameraYaw;
          await frames(2);
          await pause(200);
          assert(
            Math.abs(diagnostics().cameraYaw - restingYaw) < 0.005,
            'Paused rotation settles without continuing to spin',
          );
          drag([
            [440, 330],
            [490, 345],
            [550, 355],
          ]);
          await until(() => Math.abs(diagnostics().cameraYaw - restingYaw) > 0.4, 'gallery drag changes yaw');
          assert(Math.abs(diagnostics().cameraYaw - restingYaw) > 0.4, 'Dragging in gallery orbits the view');
          assert(
            diagnostics().strokes === before.strokes && diagnostics().points === before.points,
            'Gallery dragging creates no strokes or points while Draw is selected',
          );
          assert(
            diagnostics().canUndo === before.canUndo && diagnostics().canRedo === before.canRedo,
            'Gallery navigation creates no editing history',
          );
          canvas.dispatchEvent(
            new app.WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 10000 }),
          );
          await until(() => diagnostics().cameraZoom > 25, 'gallery zoom moves beyond the editor range');
          const galleryZoom = diagnostics().cameraZoom;
          const countBeforeSave = JSON.parse(localStorage.getItem(QA_COLLECTION_KEY))?.entries?.length ?? 0;
          doc.dispatchEvent(
            new app.KeyboardEvent('keydown', {
              key: 'Escape',
              code: 'Escape',
              bubbles: true,
              cancelable: true,
            }),
          );
          assert(
            !diagnostics().presenting && doc.querySelector('#presentation').hidden,
            'Escape returns to the studio',
          );
          assert(
            !doc.querySelector('#app').inert && !doc.querySelector('#app').hasAttribute('aria-hidden'),
            'Editor controls become available again',
          );
          assert(
            doc.activeElement === doc.querySelector('#collection-open'),
            'Leaving gallery restores focus to the collection control',
          );
          // Open and save in the same task as Escape, before an animation frame
          // can hide a stale gallery zoom by easing it back into editor bounds.
          click('#collection-open');
          assert(
            doc.querySelector('#collection-dialog').open,
            'Collection opens immediately after leaving gallery',
          );
          doc.querySelector('#sculpture-name').value = 'QA · After gallery';
          doc.querySelector('#collection-save-form').requestSubmit();
          const immediateSave = JSON.parse(localStorage.getItem(QA_COLLECTION_KEY));
          assert(
            immediateSave.entries.length === countBeforeSave + 1,
            'Immediate collection save succeeds after a distant gallery view',
          );
          const savedAfterGallery = immediateSave.entries[0];
          assert(
            savedAfterGallery.name === 'QA · After gallery',
            'Immediate save creates the requested piece',
          );
          assert(
            savedAfterGallery.view.zoom >= 5 && savedAfterGallery.view.zoom <= 15,
            'Immediate save uses a valid editor zoom',
          );
          assert(
            Math.abs(savedAfterGallery.view.zoom - before.cameraZoom) < 0.015 &&
              Math.abs(savedAfterGallery.view.y - before.cameraYaw) < 0.015,
            'Immediate save keeps the original editor camera view',
          );
          assert(
            savedAfterGallery.theme === before.theme &&
              savedAfterGallery.sculpture.strokes.length === before.strokes,
            'Immediate save keeps the environment and sculpture',
          );
          closeDialogs();
          await until(
            () =>
              Math.abs(diagnostics().cameraYaw - before.cameraYaw) < 0.015 &&
              Math.abs(diagnostics().cameraZoom - before.cameraZoom) < 0.015,
            'editor view restored after gallery',
          );
          assert(
            diagnostics().tool === before.tool && diagnostics().paused === before.paused,
            'Gallery preserves the editing tool and motion preference',
          );
          return {
            orbitOnly: true,
            galleryZoom: +galleryZoom.toFixed(3),
            immediateCollectionSave: true,
            restoredYaw: +diagnostics().cameraYaw.toFixed(3),
            restoredZoom: +diagnostics().cameraZoom.toFixed(3),
          };
        } finally {
          if (diagnostics().presenting) click('#gallery-exit');
          closeDialogs();
        }
      },
    );
    await check('WebGL context loss recovers the actual renderer', async () => {
      const gl = canvas.getContext('webgl2');
      const extension = gl?.getExtension('WEBGL_lose_context');
      if (!extension) return { skipped: true, reason: 'WEBGL_lose_context is unavailable in this browser' };
      const before = diagnostics();
      extension.loseContext();
      await until(() => !doc.querySelector('#webgl-error').hidden, 'graphics recovery UI appeared');
      assert(doc.querySelector('#recover-work'), 'Context loss offers sculpture recovery');
      await pause(400);
      extension.restoreContext();
      await until(
        () => doc.querySelector('#webgl-error').hidden && !gl.isContextLost(),
        'graphics context restored',
        12000,
      );
      await until(
        () => diagnostics().renderedFrames > before.renderedFrames + 2,
        'renderer resumed after context restore',
      );
      assert(
        diagnostics().finite &&
          diagnostics().strokes === before.strokes &&
          diagnostics().points === before.points,
        'Recovery preserves sculpture geometry',
      );
      return {
        restored: true,
        strokes: diagnostics().strokes,
        environmentVisualAcceptance: 'Requires visual review',
      };
    });
  } catch (error) {
    report.checks.push({
      name: setupComplete ? 'Integration harness' : 'Isolated studio setup',
      pass: false,
      message: error.message,
    });
    log(`FAIL · ${error.message}`);
  } finally {
    // Ensure the iframe cannot write delayed QA saves after restoring its prior key.
    iframe?.remove();
    iframe = null;
    if (previousQA === null) localStorage.removeItem(QA_KEY);
    else localStorage.setItem(QA_KEY, previousQA);
    if (previousQACollection === null) localStorage.removeItem(QA_COLLECTION_KEY);
    else localStorage.setItem(QA_COLLECTION_KEY, previousQACollection);
    const untouched = localStorage.getItem(REAL_KEY) === userSave;
    report.checks.push({ name: 'Regular saved sculpture stayed untouched', pass: untouched });
    log(`${untouched ? 'PASS' : 'FAIL'} · Regular saved sculpture stayed untouched`);
    const collectionUntouched = localStorage.getItem(REAL_COLLECTION_KEY) === userCollection;
    report.checks.push({ name: 'Regular saved collection stayed untouched', pass: collectionUntouched });
    log(`${collectionUntouched ? 'PASS' : 'FAIL'} · Regular saved collection stayed untouched`);
    const qaRestored =
      localStorage.getItem(QA_KEY) === previousQA &&
      localStorage.getItem(QA_COLLECTION_KEY) === previousQACollection;
    report.checks.push({ name: 'Prior QA sculpture and collection storage restored', pass: qaRestored });
    log(`${qaRestored ? 'PASS' : 'FAIL'} · Prior QA sculpture and collection storage restored`);
    report.result = report.checks.every((check) => check.pass) ? 'pass' : 'fail';
    report.finishedAt = new Date().toISOString();
    document.body.dataset.result = report.result;
    log(
      `\n${report.result.toUpperCase()} · ${report.checks.filter((check) => check.pass && !check.skipped).length} checks passed, ${report.checks.filter((check) => check.skipped).length} skipped, ${report.checks.filter((check) => !check.pass).length} failed.`,
    );
    log(
      'Native pointer capture, physical-device input, live camera gestures, and visual environment fidelity remain separate checks.',
    );
    button.disabled = false;
    running = false;
  }
});
