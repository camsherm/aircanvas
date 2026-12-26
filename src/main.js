import './style.css';
import { verifyHandModel } from './hand-model.js';
import { welcome } from './welcome.js';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  createIcons,
  Activity,
  ArrowRight,
  ArrowUpRight,
  Box,
  ChevronDown,
  Circle,
  CircleHelp,
  FolderOpen,
  Hand,
  Image as ImageIcon,
  LockKeyhole,
  Moon,
  MousePointer2,
  Orbit,
  PencilLine,
  Plus,
  Scan,
  Share,
  Sparkle,
  Sparkles,
  Sun,
  Undo2,
  Redo2,
  LayoutGrid,
  GitFork,
  Maximize2,
  Play,
  Pause,
  Trash2,
  VideoOff,
  Volume2,
  VolumeX,
  Wind,
  X,
} from 'lucide';
import { RibbonPhysics } from './physics.js';
import { HandInput } from './hands.js';
import { EditHistory, sessionPreferences, writeSession } from './session.js';
import { SculptureCollection } from './collection.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const icons = {
  Activity,
  ArrowRight,
  ArrowUpRight,
  Box,
  ChevronDown,
  Circle,
  CircleHelp,
  FolderOpen,
  Hand,
  Image: ImageIcon,
  LockKeyhole,
  Moon,
  MousePointer2,
  Orbit,
  PencilLine,
  Plus,
  Scan,
  Share,
  Sparkle,
  Sparkles,
  Sun,
  Undo2,
  Redo2,
  LayoutGrid,
  GitFork,
  Maximize2,
  Play,
  Pause,
  Trash2,
  VideoOff,
  Volume2,
  VolumeX,
  Wind,
  X,
};
const clamp = THREE.MathUtils.clamp;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const physics = new RibbonPhysics();
const canvas = $('#studio');
const history = new EditHistory();
const STORAGE_KEY =
  import.meta.env.DEV && new URLSearchParams(location.search).has('__qa')
    ? 'aircanvas-studio-qa-v1'
    : 'aircanvas-studio-v1';
const COLLECTION_KEY = STORAGE_KEY.replace('studio', 'collection');
let collectionStorage;
try {
  collectionStorage = localStorage;
} catch {
  /* Read/save errors are surfaced by the collection. */
}
const collection = new SculptureCollection({ storage: collectionStorage, key: COLLECTION_KEY });
const state = {
  symmetry: 'none',
  presenting: false,
  tool: 'draw',
  color: '#eaa579',
  width: 0.05,
  kind: 'silk',
  theme: 'day',
  sound: false,
  drawing: false,
  dragging: false,
  touched: false,
  preset: 'bloom',
};
const view = { x: -0.1, y: -0.22, zoom: 8.6, targetX: -0.1, targetY: -0.22, targetZoom: 8.6 };
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: false,
  });
} catch {
  $('#webgl-error').hidden = false;
  $('#app').hidden = true;
  throw new Error('WebGL is unavailable');
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.04;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.1, 70);
camera.position.set(0, 0.1, view.zoom);
let environmentTarget;
function refreshEnvironment() {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const environmentScene = new RoomEnvironment();
  const next = pmrem.fromScene(environmentScene, 0.04);
  environmentTarget?.dispose();
  environmentTarget = next;
  scene.environment = next.texture;
  environmentScene.dispose();
  pmrem.dispose();
}
refreshEnvironment();
scene.environmentIntensity = 0.42;
const ambient = new THREE.HemisphereLight(0xffffff, 0xb8a68e, 0.9);
scene.add(ambient);
const key = new THREE.DirectionalLight(0xfff2dc, 2.8);
key.position.set(-3, 5, 4);
scene.add(key);
const rim = new THREE.DirectionalLight(0xb3d8ff, 2.2);
rim.position.set(4, 2, -2);
scene.add(rim);
const fill = new THREE.DirectionalLight(0xffc9a8, 1.3);
fill.position.set(-4, -1, 2);
scene.add(fill);
const sculpture = new THREE.Group();
scene.add(sculpture);
const meshes = new Map();
const raycaster = new THREE.Raycaster();
const drawingPlane = new THREE.Plane();
const pointer = new THREE.Vector2();
const intersect = new THREE.Vector3();
const tangent = new THREE.Vector3();
const side = new THREE.Vector3();
const normal = new THREE.Vector3();
const axisZ = new THREE.Vector3(0, 0, 1);
const axisY = new THREE.Vector3(0, 1, 0);
const positionVector = new THREE.Vector3();
const scratch = new THREE.Vector3();
const clock = new THREE.Clock();
let lastFrame = 0,
  saveTimer,
  toastTimer,
  audioContext,
  handDrawing = false,
  handOrbit = null,
  primaryHandId = null,
  exportedImage = null,
  exportProjectURL = null,
  exportImageURL = null;
let pointerLast = null,
  grabbed = null,
  moveLast = null,
  activePointerId = null;
let gestureBefore = null,
  gestureChanged = false,
  touchView = null,
  exportBusy = false,
  graphicsLost = false;
const touchPoints = new Map();
let geometryDirty = true;
let collectionDraft = null;
let collectionPreview = '',
  lastRemoved = null,
  galleryRotating = false,
  galleryView = null;
const galleryCenter = new THREE.Vector3();
let galleryRadius = 2.5;
let performanceFrames = [],
  renderedFrames = 0;

// A soft contact shadow grounds the floating artwork without a hard horizon.
const shadowCanvas = document.createElement('canvas');
shadowCanvas.width = shadowCanvas.height = 128;
const shadowContext = shadowCanvas.getContext('2d');
const gradient = shadowContext.createRadialGradient(64, 64, 0, 64, 64, 64);
gradient.addColorStop(0, 'rgba(74,65,48,.16)');
gradient.addColorStop(0.4, 'rgba(74,65,48,.065)');
gradient.addColorStop(1, 'rgba(74,65,48,0)');
shadowContext.fillStyle = gradient;
shadowContext.fillRect(0, 0, 128, 128);
const shadowTexture = new THREE.CanvasTexture(shadowCanvas);
const shadow = new THREE.Mesh(
  new THREE.PlaneGeometry(6.4, 2.2),
  new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, opacity: 0.65 }),
);
shadow.position.set(0.5, -2.4, -0.2);
shadow.rotation.x = -1.18;
scene.add(shadow);

function iconRefresh() {
  createIcons({ icons, attrs: { 'aria-hidden': true } });
}
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3300);
}
function tone(frequency = 540, duration = 0.12, volume = 0.025) {
  if (!state.sound) return;
  try {
    audioContext ??= new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') audioContext.resume();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.setValueAtTime(frequency, audioContext.currentTime);
    gain.gain.setValueAtTime(0, audioContext.currentTime);
    gain.gain.linearRampToValueAtTime(volume, audioContext.currentTime + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, audioContext.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start();
    oscillator.stop(audioContext.currentTime + duration + 0.02);
    oscillator.onended = () => {
      oscillator.disconnect();
      gain.disconnect();
    };
  } catch {
    /* Sound is an optional enhancement. */
  }
}
function markCreating() {
  if (!state.touched) {
    state.touched = true;
    document.body.classList.add('creating');
    $('.intro').inert = true;
    $('.intro').setAttribute('aria-hidden', 'true');
  }
}
function editSnapshot() {
  const v = state.presenting && galleryView ? galleryView : view;
  return {
    theme: state.theme,
    view: { x: v.targetX, y: v.targetY, zoom: v.targetZoom },
    sculpture: physics.serialize(),
    preset: state.preset,
    touched: state.touched,
    title: $('#art-title').textContent,
    subtitle: $('#art-meta').textContent,
  };
}
function syncHistory() {
  $('#undo').disabled = !history.canUndo;
  $('#redo').disabled = !history.canRedo;
}
function pushHistory(snapshot = editSnapshot()) {
  history.record(snapshot);
  syncHistory();
}
function saveNow() {
  clearTimeout(saveTimer);
  let saved = false;
  try {
    saved = writeSession(localStorage, STORAGE_KEY, {
      ...editSnapshot(),
      theme: state.theme,
      preferences: {
        color: state.color,
        width: state.width,
        kind: state.kind,
        tool: state.tool,
        symmetry: state.symmetry,
        paused: physics.paused,
      },
    });
  } catch {}
  $('#save-status').textContent = saved ? 'Saved' : 'Export to keep your work';
  $('#save-status').classList.toggle('save-warning', !saved);
  return saved;
}
function scheduleSave() {
  clearTimeout(saveTimer);
  $('#save-status').textContent = 'Saving…';
  saveTimer = setTimeout(saveNow, 500);
}
// The blank canvas doubles as a brush preview. Never draw the guide in the exported scene.
function reflectBrush() {
  const hint = $('#brush-hint'),
    blank = !physics.strokes.length;
  hint.hidden = !blank || state.tool !== 'draw' || state.drawing || state.presenting;
  $('#clear').disabled = blank;
  if (hint.hidden) return;
  const path = hint.querySelector('path');
  const width = Math.max(2, state.width * 140);
  path.style.stroke = state.color;
  path.style.strokeWidth = width;
  path.style.strokeDasharray = state.kind === 'pearl' ? '0.1 ' + width * 1.4 : 'none';
  hint.dataset.material = state.kind;
  hint.querySelector('span').textContent =
    state.symmetry === 'mirror'
      ? 'Drag to mirror'
      : state.symmetry === 'radial'
        ? 'Drag to draw four ribbons'
        : 'Drag to draw';
}
function syncBrush() {
  reflectBrush();
  $$('.swatch').forEach((b) => {
    const selected = b.dataset.color === state.color;
    b.classList.toggle('selected', selected);
    b.setAttribute('aria-pressed', String(selected));
  });
  $$('.material').forEach((b) => {
    const selected = b.dataset.material === state.kind;
    b.classList.toggle('active', selected);
    b.setAttribute('aria-pressed', String(selected));
  });
  $('#width').value = Math.round(state.width * 100);
  $('#width-value').textContent = `${Math.round(state.width * 100)}`;
}
function syncSliders() {
  $('#gravity').value = Math.round(physics.gravity * 100);
  $('#wind').value = Math.round(physics.wind * 100);
  $('#gravity-value').textContent =
    physics.gravity < 0.02
      ? 'Weightless'
      : physics.gravity < 0.45
        ? 'A little pull'
        : physics.gravity < 0.8
          ? 'Earthbound'
          : 'Full gravity';
  $('#wind-value').textContent =
    physics.wind < 0.03
      ? 'Still'
      : physics.wind < 0.4
        ? 'Gentle'
        : physics.wind < 0.75
          ? 'Playful'
          : physics.wind <= 1
            ? 'Wild'
            : 'Stormy';
  $$('input[type=range]').forEach((input) =>
    input.style.setProperty('--fill', `${((input.value - input.min) / (input.max - input.min)) * 100}%`),
  );
}
function syncSymmetry() {
  $('#symmetry-label').textContent = { none: 'Freehand', mirror: 'Mirror', radial: 'Fourfold' }[
    state.symmetry
  ];
  $('#symmetry-open').classList.toggle('is-on', state.symmetry !== 'none');
  $('#symmetry-open').setAttribute('aria-label', `Drawing symmetry: ${$('#symmetry-label').textContent}`);
  $$('[data-symmetry]').forEach((b) =>
    b.setAttribute('aria-pressed', String(b.dataset.symmetry === state.symmetry)),
  );
}
function syncMotion() {
  $('#motion').classList.toggle('on', !physics.paused);
  $('#motion').setAttribute('aria-checked', String(!physics.paused));
}
function syncPreset() {
  reflectBrush();
  const sample = document.getElementById('sample-name');
  if (sample)
    sample.textContent = { bloom: 'Bloom', orbit: 'Orbit', wave: 'Flow' }[state.preset] || 'AirCanvas';
  $$('.preset').forEach((b) => {
    b.classList.toggle('selected', b.dataset.preset === state.preset);
    b.setAttribute('aria-pressed', String(b.dataset.preset === state.preset));
  });
}
function setTool(tool) {
  endGesture();
  state.tool = tool;
  reflectBrush();
  $$('.tool[data-tool]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tool === tool);
    b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
  });
  canvas.style.cursor = tool === 'draw' ? 'crosshair' : tool === 'move' ? 'grab' : 'all-scroll';
  const descriptions = {
    draw:
      state.symmetry === 'none'
        ? 'Drag to draw'
        : state.symmetry === 'mirror'
          ? 'Draw with a reflection'
          : 'One stroke, four ribbons',
    move: 'Drag a ribbon to pull it',
    orbit: 'Drag to look around',
  };
  $('#input-hint').innerHTML =
    `<span class="hint-dot"></span>${descriptions[tool]}<span class="desktop-hint"> &nbsp;·&nbsp; Shift to orbit &nbsp;·&nbsp; Scroll to zoom</span>`;
  scheduleSave();
}
function setTheme(theme, announce = false) {
  state.theme = theme;
  const dusk = theme === 'dusk';
  document.body.classList.toggle('dusk', dusk);
  $('#environment').innerHTML = `<i data-lucide="${dusk ? 'moon' : 'sun'}"></i>`;
  $('#environment').setAttribute('aria-label', `Switch to ${dusk ? 'daylight' : 'dusk'} environment`);
  $('meta[name=theme-color]').content = dusk ? '#232735' : '#e9e6e1';
  renderer.toneMappingExposure = dusk ? 1.03 : 1.04;
  ambient.intensity = dusk ? 0.6 : 0.9;
  key.intensity = dusk ? 2.3 : 2.8;
  rim.intensity = dusk ? 3.4 : 2.2;
  fill.intensity = dusk ? 1.8 : 1.3;
  shadow.material.opacity = dusk ? 0.2 : 0.65;
  for (const entry of meshes.values())
    entry.material.emissiveIntensity = dusk
      ? entry.kind === 'light'
        ? 1.4
        : 0.16
      : entry.kind === 'light'
        ? 0.5
        : 0.025;
  iconRefresh();
  scheduleSave();
  if (announce) tone(dusk ? 390 : 590, 0.18);
}
function selectPreset(name, initial = false) {
  endGesture();
  if (!initial) pushHistory();
  physics.createPreset(name);
  geometryDirty = true;
  physics.gravity = 0;
  physics.wind = 0.28;
  state.preset = name;
  view.targetX = -0.1;
  view.targetY = -0.22;
  view.targetZoom = 8.6;
  $('#art-title').textContent = { bloom: 'Bloom', orbit: 'Orbit', wave: 'Flow' }[name];
  $('#art-meta').textContent = { bloom: 'Silk ribbons', orbit: 'Orbiting ribbons', wave: 'Wave ribbons' }[
    name
  ];
  syncPreset();
  syncSliders();
  scheduleSave();
  if (!initial) {
    tone(640, 0.2);
    if (state.touched) toast($('#art-title').textContent);
  }
}

// Elliptical cross-sections give silk a thin edge and a broad satin face.
function buildMesh(stroke) {
  const count = 220,
    sides = 8;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array(count * sides * 3), 3).setUsage(THREE.DynamicDrawUsage),
  );
  geometry.setAttribute(
    'normal',
    new THREE.BufferAttribute(new Float32Array(count * sides * 3), 3).setUsage(THREE.DynamicDrawUsage),
  );
  const indices = [];
  for (let i = 0; i < count - 1; i++)
    for (let j = 0; j < sides; j++) {
      const a = i * sides + j,
        b = i * sides + ((j + 1) % sides),
        c = (i + 1) * sides + j,
        d = (i + 1) * sides + ((j + 1) % sides);
      indices.push(a, c, b, b, c, d);
    }
  geometry.setIndex(indices);
  const material = new THREE.MeshPhysicalMaterial({
    color: stroke.color,
    metalness: stroke.kind === 'pearl' ? 0.28 : 0.2,
    roughness: stroke.kind === 'pearl' ? 0.17 : 0.36,
    clearcoat: 0.3,
    clearcoatRoughness: 0.3,
    sheen: 0.3,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(stroke.color).lerp(new THREE.Color('#ffffff'), 0.2),
    emissive: stroke.color,
    emissiveIntensity:
      stroke.kind === 'light' ? (state.theme === 'dusk' ? 1.4 : 0.5) : state.theme === 'dusk' ? 0.16 : 0.025,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  sculpture.add(mesh);
  const entry = {
    mesh,
    geometry,
    material,
    count,
    kind: stroke.kind,
    smoothed: Array.from({ length: 220 }, () => new THREE.Vector3()),
  };
  meshes.set(stroke.id, entry);
  return entry;
}
function disposeEntry(entry) {
  sculpture.remove(entry.mesh);
  entry.geometry.dispose();
  entry.material.dispose();
}
function updateMeshes() {
  geometryDirty = false;
  const ids = new Set();
  for (const stroke of physics.strokes) {
    if (stroke.points.length < 2) continue;
    ids.add(stroke.id);
    let entry = meshes.get(stroke.id);
    entry ??= buildMesh(stroke);
    const positions = entry.geometry.attributes.position.array,
      normals = entry.geometry.attributes.normal.array;
    const count = stroke.points.length;
    entry.geometry.setDrawRange(0, (count - 1) * 8 * 6);
    for (let i = 0; i < count; i++) {
      const smoothed = entry.smoothed[i];
      smoothed.set(0, 0, 0);
      let total = 0;
      for (let offset = -3; offset <= 3; offset++) {
        const p = stroke.points[clamp(i + offset, 0, count - 1)],
          weight = 4 - Math.abs(offset);
        smoothed.x += p.x * weight;
        smoothed.y += p.y * weight;
        smoothed.z += p.z * weight;
        total += weight;
      }
      smoothed.divideScalar(total);
    }
    for (let i = 0; i < count; i++) {
      const p = entry.smoothed[i],
        prev = entry.smoothed[Math.max(0, i - 1)],
        next = entry.smoothed[Math.min(count - 1, i + 1)];
      tangent.set(next.x - prev.x, next.y - prev.y, next.z - prev.z).normalize();
      if (tangent.lengthSq() < 0.1) tangent.set(1, 0, 0);
      side.crossVectors(tangent, Math.abs(tangent.z) > 0.92 ? axisY : axisZ).normalize();
      side.applyAxisAngle(tangent, Math.sin((i / count) * Math.PI * 3) * 0.5 + (i / count) * Math.PI * 0.65);
      normal.crossVectors(tangent, side).normalize();
      const taper = Math.min(1, 0.25 + i * 0.26, 0.25 + (count - 1 - i) * 0.26);
      const radius = stroke.width * taper;
      for (let j = 0; j < 8; j++) {
        const a = (j / 8) * Math.PI * 2,
          cs = Math.cos(a),
          sn = Math.sin(a);
        const w = stroke.kind === 'silk' ? radius * 1.8 : radius * (stroke.kind === 'light' ? 0.5 : 1);
        const h = stroke.kind === 'silk' ? radius * 0.22 : w;
        const at = (i * 8 + j) * 3;
        positions[at] = p.x + side.x * cs * w + normal.x * sn * h;
        positions[at + 1] = p.y + side.y * cs * w + normal.y * sn * h;
        positions[at + 2] = p.z + side.z * cs * w + normal.z * sn * h;
        scratch
          .copy(side)
          .multiplyScalar(cs / Math.max(w, 0.001))
          .addScaledVector(normal, sn / Math.max(h, 0.001))
          .normalize();
        normals[at] = scratch.x;
        normals[at + 1] = scratch.y;
        normals[at + 2] = scratch.z;
      }
    }
    entry.geometry.attributes.position.needsUpdate = true;
    entry.geometry.attributes.normal.needsUpdate = true;
  }
  for (const [id, entry] of meshes)
    if (!ids.has(id)) {
      disposeEntry(entry);
      meshes.delete(id);
    }
}
function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  const mobile = innerWidth < 540,
    compact = innerWidth < 801 || innerHeight <= 500;
  // Keep the initial preset beside the intro on tablet and short windows.
  const scale = mobile ? 0.44 : compact ? 0.76 : 1;
  const sideBySide = !mobile && !compact;
  const fit = sideBySide ? Math.min(1, (innerWidth - 350) / (innerHeight * 0.9)) : 1;
  sculpture.scale.setScalar(state.presenting ? 1 : Math.min(scale, fit));
  if (state.presenting) view.targetZoom = galleryFit();
  sculpture.position.set(
    mobile ? 0.12 : compact ? 0.4 : Math.max(0.53, Math.min(1.2, 850 / innerHeight)),
    mobile ? 0.07 : 0.1,
    0,
  );
  shadow.scale.setScalar(mobile ? 0.55 : compact ? 0.8 : 1);
  shadow.position.x = sculpture.position.x;
}
function localFromScreen(x, y, depth = 0) {
  pointer.set((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  // Keep the input plane facing the viewer at every orbit angle.
  const n = camera.getWorldDirection(new THREE.Vector3()).negate();
  sculpture.getWorldPosition(positionVector);
  positionVector.addScaledVector(n, depth * sculpture.scale.x);
  drawingPlane.setFromNormalAndCoplanarPoint(n, positionVector);
  if (!raycaster.ray.intersectPlane(drawingPlane, intersect)) return null;
  return sculpture.worldToLocal(intersect.clone());
}
function addPoint(point) {
  if (!point) return;
  if (state.symmetry === 'radial') {
    point.x = clamp(point.x, -2.3, 2.3);
    point.y = clamp(point.y, -2.3, 2.3);
  }
  const previous = physics.activeStroke?.points.at(-1);
  if (previous) {
    const distance = Math.hypot(point.x - previous.x, point.y - previous.y, point.z - previous.z);
    if (distance > 1) {
      physics.endStroke();
      if (
        !physics.beginStroke({
          color: state.color,
          width: state.width,
          kind: state.kind,
          symmetry: state.symmetry,
        })
      ) {
        capacityMessage();
        return;
      }
    } else if (distance > 0.045) {
      const steps = Math.min(12, Math.ceil(distance / 0.045));
      for (let i = 1; i < steps; i++)
        physics.addPoint({
          x: THREE.MathUtils.lerp(previous.x, point.x, i / steps),
          y: THREE.MathUtils.lerp(previous.y, point.y, i / steps),
          z: THREE.MathUtils.lerp(previous.z, point.z, i / steps),
        });
    }
  }
  geometryDirty = true;
  if (physics.addPoint(point) && physics.activeStroke?.points.length > 1) {
    gestureChanged = true;
    markEdited();
  }
}
function capacityMessage() {
  toast('Your space is full. Save this sculpture, then start a new canvas.');
}
function beginDraw(point) {
  if (!point) return false;
  const before = editSnapshot();
  if (
    !physics.beginStroke({
      color: state.color,
      width: state.width,
      kind: state.kind,
      symmetry: state.symmetry,
    })
  ) {
    capacityMessage();
    return false;
  }
  gestureBefore = before;
  gestureChanged = false;
  addPoint(point);
  state.drawing = true;
  reflectBrush();
  return true;
}
function finishStroke() {
  if (!state.drawing && !handDrawing) return;
  physics.endStroke();
  geometryDirty = true;
  state.drawing = false;
  handDrawing = false;
  reflectBrush();
  if (gestureBefore && gestureChanged) {
    pushHistory(gestureBefore);
    scheduleSave();
  }
  gestureBefore = null;
  gestureChanged = false;
}
function endGesture() {
  document.body.classList.remove('manipulating');
  finishStroke();
  if (gestureBefore && gestureChanged) {
    pushHistory(gestureBefore);
    scheduleSave();
  }
  gestureBefore = null;
  gestureChanged = false;
  state.dragging = false;
  handOrbit = null;
  grabbed = null;
  moveLast = null;
  pointerLast = null;
}
function markEdited() {
  if (
    state.touched &&
    !state.preset &&
    $('#art-title').textContent !== 'Blank canvas' &&
    $('#art-meta').textContent === '3D drawing'
  )
    return;
  const resetName = state.preset || $('#art-title').textContent === 'Blank canvas';
  markCreating();
  state.preset = '';
  syncPreset();
  if (resetName) $('#art-title').textContent = 'Untitled sculpture';
  $('#art-meta').textContent = '3D drawing';
}
function nearestPoint(x, y) {
  let nearest = null,
    best = 65;
  for (const stroke of physics.strokes)
    for (let i = 1; i < stroke.points.length; i++) {
      const p = stroke.points[i];
      scratch.set(p.x, p.y, p.z);
      sculpture.localToWorld(scratch);
      scratch.project(camera);
      const d = Math.hypot(((scratch.x + 1) * innerWidth) / 2 - x, ((1 - scratch.y) * innerHeight) / 2 - y);
      if (d < best) {
        best = d;
        nearest = { stroke, index: i };
      }
    }
  return nearest;
}
function pullTo(point) {
  if (!grabbed || !point || !moveLast) return;
  const dx = clamp(point.x - moveLast.x, -0.25, 0.25),
    dy = clamp(point.y - moveLast.y, -0.25, 0.25),
    dz = clamp(point.z - moveLast.z, -0.25, 0.25);
  const points = grabbed.stroke.points;
  for (let i = 1; i < points.length; i++) {
    const weight = Math.exp(-(((i - grabbed.index) / 13) ** 2)),
      p = points[i];
    p.x += dx * weight;
    p.y += dy * weight;
    p.z += dz * weight;
    p.px += dx * weight * 0.75;
    p.py += dy * weight * 0.75;
    p.pz += dz * weight * 0.75;
    p.x = clamp(p.x, -6, 6);
    p.y = clamp(p.y, -2.3, 5);
    p.z = clamp(p.z, -4, 4);
  }
  if (Math.hypot(dx, dy, dz) > 0.0001) {
    gestureChanged = true;
    markEdited();
  }
  geometryDirty = true;
  moveLast.copy(point);
}
function touchMetrics() {
  const [a, b] = [...touchPoints.values()];
  return a && b
    ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) }
    : null;
}
canvas.addEventListener('pointerdown', (event) => {
  if (exportBusy || graphicsLost) return;
  if (event.pointerType === 'touch') {
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.size > 1) {
      event.preventDefault();
      canvas.setPointerCapture(event.pointerId);
      endGesture();
      activePointerId = null;
      touchView = touchMetrics();
      return;
    }
  }
  if (activePointerId !== null || !event.isPrimary) return;
  if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
  event.preventDefault();
  canvas.setPointerCapture(event.pointerId);
  endGesture();
  activePointerId = event.pointerId;
  if (state.presenting) {
    galleryRotating = false;
    syncGalleryRotation();
  }
  const orbit = state.presenting || state.tool === 'orbit' || event.shiftKey || event.button !== 0;
  if (!state.presenting) document.body.classList.add('manipulating');
  pointerLast = { x: event.clientX, y: event.clientY, orbit };
  if (orbit) {
    state.dragging = true;
    return;
  }
  const point = localFromScreen(event.clientX, event.clientY);
  if (state.tool === 'move') {
    grabbed = nearestPoint(event.clientX, event.clientY);
    if (grabbed) {
      gestureBefore = editSnapshot();
      moveLast = point;
      state.dragging = true;
      canvas.style.cursor = 'grabbing';
    } else toast('Drag directly on a ribbon.');
    return;
  }
  beginDraw(point);
});
canvas.addEventListener('pointermove', (event) => {
  if (touchPoints.has(event.pointerId)) {
    touchPoints.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPoints.size > 1) {
      const next = touchMetrics();
      if (touchView) {
        view.targetY += (next.x - touchView.x) * 0.006;
        view.targetX = clamp(view.targetX + (next.y - touchView.y) * 0.004, -1.15, 1.15);
        view.targetZoom = clamp(
          (view.targetZoom * touchView.distance) / next.distance,
          state.presenting ? 2 : 5,
          state.presenting ? 60 : 15,
        );
      }
      touchView = next;
      return;
    }
  }
  if (event.pointerId !== activePointerId || !pointerLast) return;
  if (pointerLast.orbit) {
    view.targetY += (event.clientX - pointerLast.x) * 0.006;
    view.targetX = clamp(view.targetX + (event.clientY - pointerLast.y) * 0.004, -1.15, 1.15);
  } else if (state.drawing) addPoint(localFromScreen(event.clientX, event.clientY));
  else if (grabbed) pullTo(localFromScreen(event.clientX, event.clientY));
  pointerLast.x = event.clientX;
  pointerLast.y = event.clientY;
});
function releasePointer(event) {
  touchPoints.delete(event.pointerId);
  touchView = touchMetrics();
  if (event.pointerId === activePointerId) {
    activePointerId = null;
    endGesture();
    canvas.style.cursor = state.presenting
      ? 'grab'
      : state.tool === 'draw'
        ? 'crosshair'
        : state.tool === 'move'
          ? 'grab'
          : 'all-scroll';
    scheduleSave();
  }
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
}
canvas.addEventListener('pointerup', releasePointer);
canvas.addEventListener('pointercancel', releasePointer);
canvas.addEventListener('lostpointercapture', releasePointer);
canvas.addEventListener('contextmenu', (event) => event.preventDefault());
canvas.addEventListener(
  'wheel',
  (event) => {
    event.preventDefault();
    view.targetZoom = clamp(
      view.targetZoom + event.deltaY * 0.005,
      state.presenting ? 2 : 5,
      state.presenting ? 60 : 15,
    );
  },
  { passive: false },
);

const handInput = new HandInput({
  onStatus({ state: trackingState, message }) {
    if (trackingState === 'tracking')
      message =
        state.tool === 'orbit' ? 'Pinch to turn' : state.tool === 'move' ? 'Pinch to move' : 'Pinch to draw';
    $('#tracking-status').textContent = message;
    $('#camera-caption').textContent = message;
    $('#camera-toggle').setAttribute(
      'aria-pressed',
      String(['ready', 'tracking', 'searching', 'loading'].includes(trackingState)),
    );
    $('#camera-toggle').setAttribute(
      'aria-label',
      `${trackingState === 'stopped' ? 'Start' : 'Stop'} hand tracking`,
    );
    if (trackingState === 'loading') {
      $('#camera-start').disabled = true;
      $('#camera-preview').hidden = false;
      $('#camera-preview').prepend(handInput.video);
    }
    if (['ready', 'tracking', 'searching'].includes(trackingState)) {
      document.body.classList.add('camera-active');
      $('#camera-start').disabled = false;
      $('#camera-start').innerHTML = '<i data-lucide="video-off"></i> Stop camera';
      iconRefresh();
    }
    if (trackingState === 'stopped') {
      $('#camera-preview').hidden = true;
      document.body.classList.remove('camera-active');
      $('#camera-start').disabled = false;
      $('#camera-start').innerHTML = '<i data-lucide="hand"></i>Use hands';
      $('#camera-caption').textContent = '';
      iconRefresh();
    }
  },
  onError(message) {
    toast(message);
  },
  onFrame({ hands }) {
    if (
      state.presenting ||
      pointerLast ||
      touchPoints.size ||
      exportBusy ||
      graphicsLost ||
      document.hidden ||
      document.querySelector('dialog[open]')
    ) {
      $('#hand-cursor').hidden = true;
      $('#hand-cursor-secondary').hidden = true;
      return;
    }
    const cursors = [$('#hand-cursor'), $('#hand-cursor-secondary')];
    for (let i = 0; i < 2; i++) {
      const hand = hands[i],
        cursor = cursors[i];
      cursor.hidden = !hand;
      if (hand) {
        cursor.style.left = `${hand.x * innerWidth}px`;
        cursor.style.top = `${hand.y * innerHeight}px`;
        cursor.classList.toggle('pinching', hand.pinch);
      }
    }
    const primary = hands[0],
      second = hands[1];
    if (primaryHandId !== (primary?.id ?? null)) {
      if (handDrawing) finishStroke();
      endGesture();
      primaryHandId = primary?.id ?? null;
    }
    if (!primary) {
      if (handDrawing) finishStroke();
      endGesture();
      return;
    }
    if (primary.pinch && second?.pinch) {
      if (handDrawing || grabbed) endGesture();
      moveLast = null;
      const centerX = (primary.x + second.x) * 0.5,
        centerY = (primary.y + second.y) * 0.5;
      const spread = Math.hypot(primary.x - second.x, primary.y - second.y);
      if (handOrbit) {
        view.targetY += (centerX - handOrbit.x) * 5;
        view.targetX = clamp(view.targetX + (centerY - handOrbit.y) * 3, -1.15, 1.15);
        view.targetZoom = clamp(view.targetZoom - (spread - handOrbit.spread) * 8, 5, 15);
      }
      handOrbit = { x: centerX, y: centerY, spread };
      return;
    }
    if (handOrbit) moveLast = null;
    handOrbit = null;
    if (primary.pinch) {
      const x = primary.x * innerWidth,
        y = primary.y * innerHeight;
      const point = localFromScreen(x, y, primary.z * 0.7);
      if (state.tool === 'orbit') {
        if (moveLast) {
          view.targetY += (x - moveLast.x) * 0.006;
          view.targetX = clamp(view.targetX + (y - moveLast.y) * 0.004, -1.15, 1.15);
        }
        moveLast = new THREE.Vector3(x, y, 0);
      } else if (state.tool === 'move') {
        if (!grabbed) {
          grabbed = nearestPoint(x, y);
          if (grabbed) {
            gestureBefore = editSnapshot();
            moveLast = point;
          }
        } else pullTo(point);
      } else if (!handDrawing) handDrawing = beginDraw(point);
      else addPoint(point);
    } else {
      if (handDrawing || grabbed || moveLast) {
        endGesture();
        tone(680, 0.15, 0.014);
      }
    }
  },
});
const setup = $('#camera-setup');
const chooseModel = $('#camera-choose');
const enableCamera = $('#camera-confirm');
const modelFile = $('#hand-model');
const message = $('#model-status');

function toggleCamera() {
  if (handInput.active || $('#camera-start').disabled) handInput.stop();
  else if (handInput.modelBytes) handInput.start();
  else setup.showModal();
}

chooseModel.addEventListener('click', () => modelFile.click());
modelFile.addEventListener('change', async () => {
  const [file] = modelFile.files;
  modelFile.value = '';
  if (!file) return;
  chooseModel.disabled = true;
  message.textContent = 'Checking model…';
  try {
    handInput.modelBytes = await verifyHandModel(file);
    chooseModel.hidden = true;
    message.textContent = 'Model verified. Ready for camera permission.';
    enableCamera.hidden = false;
    if (setup.open) enableCamera.focus();
  } catch (error) {
    message.textContent = error.message || 'Could not read this file.';
  } finally {
    chooseModel.disabled = false;
  }
});
enableCamera.addEventListener('click', () => {
  if (!handInput.modelBytes) return;
  setup.close();
  handInput.start();
});
$('#camera-start').addEventListener('click', toggleCamera);
$('#camera-toggle').addEventListener('click', toggleCamera);
$('#camera-stop').addEventListener('click', () => handInput.stop());
$$('[data-tool]').forEach((button) => button.addEventListener('click', () => setTool(button.dataset.tool)));
$$('.preset').forEach((button) =>
  button.addEventListener('click', () => selectPreset(button.dataset.preset)),
);
$$('.swatch').forEach((button) =>
  button.addEventListener('click', () => {
    endGesture();
    state.color = button.dataset.color;
    reflectBrush();
    $$('.swatch').forEach((b) => {
      b.classList.toggle('selected', b === button);
      b.setAttribute('aria-pressed', String(b === button));
    });
    scheduleSave();
    tone(550, 0.08, 0.014);
  }),
);
$$('.material').forEach((button) =>
  button.addEventListener('click', () => {
    endGesture();
    state.kind = button.dataset.material;
    reflectBrush();
    $$('.material').forEach((b) => {
      b.classList.toggle('active', b === button);
      b.setAttribute('aria-pressed', String(b === button));
    });
    scheduleSave();
    toast({ silk: 'Silk ribbon', light: 'Light trail', pearl: 'Pearl strand' }[state.kind]);
  }),
);
$('#width').addEventListener('input', (event) => {
  state.width = Number(event.target.value) / 100;
  syncBrush();
  syncSliders();
  scheduleSave();
});
$('#gravity').addEventListener('input', (event) => {
  physics.gravity = Number(event.target.value) / 100;
  syncSliders();
  scheduleSave();
});
$('#wind').addEventListener('input', (event) => {
  physics.wind = Number(event.target.value) / 100;
  syncSliders();
  scheduleSave();
});
$('#motion').addEventListener('click', () => {
  physics.paused = !physics.paused;
  syncMotion();
  scheduleSave();
  tone(physics.paused ? 400 : 600, 0.1);
});
$('#nudge').addEventListener('click', () => {
  if (!physics.strokes.length) {
    toast('Draw something first. Then give it a nudge.');
    return;
  }
  if (physics.paused) {
    physics.paused = false;
    syncMotion();
  }
  physics.burst({ x: 0, y: -0.45, z: 1.1 }, 2.4);
  scheduleSave();
  tone(320, 0.35, 0.025);
});
$('#physics-heading').addEventListener('click', () => {
  const collapsed = $('#physics-panel').classList.toggle('collapsed');
  $('#physics-heading').setAttribute('aria-expanded', String(!collapsed));
});
$('#environment').addEventListener('click', () => setTheme(state.theme === 'day' ? 'dusk' : 'day', true));
$('#sound').addEventListener('click', () => {
  state.sound = !state.sound;
  $('#sound').setAttribute('aria-pressed', String(state.sound));
  $('#sound').setAttribute('aria-label', `Turn sound ${state.sound ? 'off' : 'on'}`);
  $('#sound').innerHTML = `<i data-lucide="${state.sound ? 'volume-2' : 'volume-x'}"></i>`;
  iconRefresh();
  tone(640, 0.2);
});
$('#reset-view').addEventListener('click', () => {
  view.targetX = -0.1;
  view.targetY = -0.22;
  view.targetZoom = 8.6;
  tone(580, 0.1);
});
function restoreEdit(snapshot) {
  if (!snapshot || !physics.restore(snapshot.sculpture)) return false;
  geometryDirty = true;
  if (snapshot.theme) setTheme(snapshot.theme);
  if (snapshot.view) {
    view.targetX = snapshot.view.x;
    view.targetY = snapshot.view.y;
    view.targetZoom = snapshot.view.zoom;
  }
  state.preset = snapshot.preset;
  state.touched = snapshot.touched;
  document.body.classList.toggle('creating', state.touched);
  $('.intro').inert = state.touched;
  $('.intro').setAttribute('aria-hidden', String(state.touched));
  $('#art-title').textContent = snapshot.title;
  $('#art-meta').textContent = snapshot.subtitle;
  syncPreset();
  syncSliders();
  scheduleSave();
  return true;
}
function undo() {
  endGesture();
  if (restoreEdit(history.undo(editSnapshot()))) toast('Undone');
  syncHistory();
}
function redo() {
  endGesture();
  if (restoreEdit(history.redo(editSnapshot()))) toast('Redone');
  syncHistory();
}
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#clear').addEventListener('click', () => {
  endGesture();
  if (physics.strokes.length) $('#clear-dialog').showModal();
});
$('#clear-cancel').addEventListener('click', () => $('#clear-dialog').close());
function newCanvas() {
  endGesture();
  pushHistory();
  physics.clear();
  geometryDirty = true;
  state.preset = '';
  syncPreset();
  markCreating();
  setTool('draw');
  $('#art-title').textContent = 'Blank canvas';
  $('#art-meta').textContent = 'Drag to draw';
  $('#clear-dialog').close();
  canvas.focus({ preventScroll: true });
  scheduleSave();
  tone(420, 0.1);
}
$('#clear-confirm').addEventListener('click', newCanvas);
$('#blank-start').addEventListener('click', () => {
  if (!state.touched && state.preset) newCanvas();
  else $('#clear').click();
});
$('#help').addEventListener('click', () => {
  endGesture();
  $('#help-dialog').showModal();
});
$('#guide-done').addEventListener('click', () => $('#help-dialog').close());
$$('.modal-close').forEach((button) =>
  button.addEventListener('click', () => button.closest('dialog').close()),
);
$$('dialog').forEach((dialog) => {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom
    )
      dialog.close();
  });
  dialog.addEventListener('close', () => endGesture());
});
function makeImage({ width = 1800, height = 1350, caption = true } = {}) {
  const originalPosition = sculpture.position.clone(),
    originalScale = sculpture.scale.clone(),
    shadowPosition = shadow.position.clone(),
    shadowScale = shadow.scale.clone(),
    ratio = renderer.getPixelRatio();
  const exportCamera = new THREE.PerspectiveCamera(36, 4 / 3, 0.1, 70);
  updateMeshes();
  try {
    sculpture.position.set(0, 0, 0);
    sculpture.scale.setScalar(1);
    sculpture.updateMatrixWorld(true);
    const bounds = new THREE.Box3();
    for (const stroke of physics.strokes)
      for (const p of stroke.points)
        bounds.expandByPoint(sculpture.localToWorld(new THREE.Vector3(p.x, p.y, p.z)));
    const center = bounds.isEmpty() ? new THREE.Vector3() : bounds.getCenter(new THREE.Vector3());
    const size = bounds.isEmpty() ? new THREE.Vector3(3, 3, 2) : bounds.getSize(new THREE.Vector3());
    const halfFov = Math.tan(THREE.MathUtils.degToRad(18));
    const distance =
      Math.max(size.y / 2 / halfFov, size.x / 2 / ((halfFov * 4) / 3), 2.5) * 1.25 + size.z / 2;
    exportCamera.position.set(center.x, center.y, center.z + distance);
    shadow.position.x = center.x;
    shadow.scale.setScalar(1);
    renderer.setPixelRatio(1);
    renderer.setSize(width, height, false);
    renderer.render(scene, exportCamera);
    const image = document.createElement('canvas');
    image.width = canvas.width;
    image.height = canvas.height;
    const ctx = image.getContext('2d');
    const dusk = state.theme === 'dusk';
    const g = ctx.createRadialGradient(
      image.width * 0.56,
      image.height * 0.42,
      0,
      image.width * 0.5,
      image.height * 0.5,
      image.width * 0.8,
    );
    g.addColorStop(0, dusk ? '#343743' : '#fbfaf5');
    g.addColorStop(1, dusk ? '#171c29' : '#dfddd6');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, image.width, image.height);
    ctx.drawImage(canvas, 0, 0);
    if (caption) {
      const padding = Math.max(24, image.width * 0.035);
      ctx.fillStyle = dusk ? '#d5d6de' : '#777166';
      ctx.font = `${Math.max(14, image.width * 0.013)}px -apple-system,BlinkMacSystemFont,sans-serif`;
      ctx.fillText('AirCanvas', padding, image.height - padding);
      ctx.textAlign = 'right';
      ctx.fillStyle = dusk ? '#858b9c' : '#aca394';
      ctx.fillText('3D drawing.', image.width - padding, image.height - padding);
    }
    return image;
  } finally {
    sculpture.position.copy(originalPosition);
    sculpture.scale.copy(originalScale);
    shadow.position.copy(shadowPosition);
    shadow.scale.copy(shadowScale);
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight, false);
    renderer.render(scene, camera);
  }
}
function renderCollection() {
  const result = collection.list();
  const grid = $('#collection-grid');
  grid.replaceChildren();
  $('#collection-count').textContent = `${result.ok ? result.entries.length : '—'} / 12`;
  $('#collection-message').textContent = !result.ok
    ? result.error.message
    : result.entries.length >= 12
      ? 'Your collection is full. Remove a piece to make room for a new idea.'
      : result.entries.length
        ? ''
        : 'Your favorite ideas belong here. Save your first piece above.';
  $('#collection-save').disabled = !result.ok || result.entries.length >= 12 || !physics.strokes.length;
  if (!result.ok) return;
  for (const entry of result.entries) {
    const card = document.createElement('article');
    card.className = 'collection-card';
    const open = document.createElement('button');
    open.className = 'collection-art';
    open.setAttribute('aria-label', `Open ${entry.name}`);
    const thumbnail = document.createElement('img');
    thumbnail.alt = '';
    thumbnail.src = entry.thumbnail || '/favicon.svg';
    thumbnail.loading = 'lazy';
    const label = document.createElement('span');
    label.className = 'art-label';
    const title = document.createElement('strong');
    title.textContent = entry.name;
    const meta = document.createElement('small');
    meta.textContent = `${entry.sculpture.strokes.length} ribbons · ${new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' }).format(new Date(entry.createdAt))}`;
    label.append(title, meta);
    open.append(thumbnail, label);
    open.addEventListener('click', () => {
      endGesture();
      const before = editSnapshot();
      if (!physics.restore(entry.sculpture)) {
        $('#collection-message').textContent =
          'This piece could not be opened. Your current work is still here.';
        return;
      }
      pushHistory(before);
      geometryDirty = true;
      markCreating();
      state.preset = '';
      syncPreset();
      syncSliders();
      $('#art-title').textContent = entry.name;
      $('#art-meta').textContent = 'From your collection';
      setTheme(entry.theme);
      view.targetX = entry.view.x;
      view.targetY = entry.view.y;
      view.targetZoom = entry.view.zoom;
      $('#collection-dialog').close();
      scheduleSave();
      toast(entry.name);
    });
    const remove = document.createElement('button');
    remove.className = 'collection-remove';
    remove.setAttribute('aria-label', `Remove ${entry.name}`);
    remove.innerHTML = '<i data-lucide="trash-2"></i>';
    remove.addEventListener('click', () => {
      const removed = collection.remove(entry.id);
      if (!removed.ok) {
        $('#collection-message').textContent = removed.error.message;
        return;
      }
      lastRemoved = removed.entry;
      renderCollection();
      $('#collection-undo').hidden = false;
      $('#collection-undo').textContent = `Removed “${entry.name}” · Undo`;
      $('#collection-undo').focus();
    });
    card.append(open, remove);
    grid.append(card);
  }
  iconRefresh();
}
function openCollection() {
  endGesture();
  collectionDraft = {
    sculpture: physics.serialize(),
    theme: state.theme,
    view: { x: view.x, y: view.y, zoom: view.zoom },
  };
  try {
    collectionPreview = makeImage({ width: 360, height: 270, caption: false }).toDataURL('image/jpeg', 0.7);
  } catch {
    collectionPreview = '';
  }
  $('#collection-preview').src = collectionPreview || '/favicon.svg';
  const title = $('#art-title').textContent;
  $('#sculpture-name').value = ['Yours', 'Blank canvas'].includes(title) ? '' : title;
  renderCollection();
  $('#collection-dialog').showModal();
}
$('#collection-open').addEventListener('click', openCollection);
$('#collection-save-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const result = collection.save({
    ...collectionDraft,
    name: $('#sculpture-name').value,
    thumbnail: collectionPreview,
  });
  if (!result.ok) {
    $('#collection-message').textContent = result.error.message;
    return;
  }
  state.preset = '';
  syncPreset();
  $('#art-title').textContent = result.entry.name;
  $('#art-meta').textContent = 'Saved to your collection';
  scheduleSave();
  renderCollection();
  $('#collection-message').textContent = `“${result.entry.name}” is in your collection.`;
  $('#collection-grid button')?.focus();
  tone(720, 0.16);
});
$('#collection-undo').addEventListener('click', () => {
  if (!lastRemoved) return;
  const restored = collection.restoreEntry(lastRemoved);
  if (!restored.ok) {
    $('#collection-message').textContent = restored.error.message;
    return;
  }
  lastRemoved = null;
  $('#collection-undo').hidden = true;
  renderCollection();
  $('#collection-grid button')?.focus();
});
$('#collection-help').addEventListener('click', () => {
  $('#collection-dialog').close();
  $('#help-dialog').showModal();
});
window.addEventListener('storage', (event) => {
  if (event.key === COLLECTION_KEY && $('#collection-dialog').open) renderCollection();
});
$('#symmetry-open').addEventListener('click', () => {
  endGesture();
  $('#symmetry-dialog').showModal();
});
$$('[data-symmetry]').forEach((button) =>
  button.addEventListener('click', () => {
    endGesture();
    state.symmetry = button.dataset.symmetry;
    syncSymmetry();
    setTool('draw');
    $('#symmetry-dialog').close();
    scheduleSave();
    toast(
      { none: 'Freehand', mirror: 'Mirror · Two ribbons', radial: 'Fourfold · Four ribbons' }[state.symmetry],
    );
  }),
);
function galleryFit() {
  return clamp(
    (galleryRadius / Math.sin(THREE.MathUtils.degToRad(18)) / Math.min(1, camera.aspect)) * 1.2,
    3.5,
    60,
  );
}
function syncGalleryRotation() {
  $('#gallery-rotate').setAttribute('aria-pressed', String(galleryRotating));
  $('#gallery-rotate').setAttribute('aria-label', `${galleryRotating ? 'Pause' : 'Start'} rotation`);
  $('#gallery-rotate').innerHTML = `<i data-lucide="${galleryRotating ? 'pause' : 'play'}"></i>`;
  iconRefresh();
}
function enterGallery() {
  endGesture();
  activePointerId = null;
  touchPoints.clear();
  touchView = null;
  handInput.stop();
  $$('dialog[open]').forEach((dialog) => dialog.close());
  galleryView = { ...view };
  state.presenting = true;
  galleryRotating = !reducedMotion.matches;
  const bounds = new THREE.Box3();
  for (const stroke of physics.strokes)
    for (const p of stroke.points) bounds.expandByPoint(new THREE.Vector3(p.x, p.y, p.z));
  if (bounds.isEmpty()) {
    galleryCenter.set(0, 0, 0);
    galleryRadius = 2.5;
  } else {
    bounds.getCenter(galleryCenter);
    galleryRadius = Math.max(0.75, bounds.getSize(new THREE.Vector3()).length() * 0.5 + 0.2);
  }
  $('#presentation-title').textContent = $('#art-title').textContent;
  $('#presentation').hidden = false;
  document.body.classList.add('presenting');
  $('#app').inert = true;
  $('#app').setAttribute('aria-hidden', 'true');
  canvas.style.cursor = 'grab';
  canvas.setAttribute(
    'aria-label',
    'Gallery view of your sculpture. Drag to rotate. Press Escape to return to the studio.',
  );
  syncGalleryRotation();
  resize();
  $('#gallery-exit').focus();
}
function exitGallery() {
  if (!state.presenting) return;
  endGesture();
  activePointerId = null;
  touchPoints.clear();
  touchView = null;
  state.presenting = false;
  galleryRotating = false;
  $('#presentation').hidden = true;
  document.body.classList.remove('presenting');
  $('#app').inert = false;
  $('#app').removeAttribute('aria-hidden');
  Object.assign(view, galleryView);
  camera.position.x = 0;
  camera.position.y = 0.1;
  resize();
  setTool(state.tool);
  canvas.setAttribute(
    'aria-label',
    'Interactive three-dimensional drawing canvas. Drag to draw. Choose Move to pull ribbons, or Orbit to rotate.',
  );
  $('#collection-open').focus();
}
$('#present').addEventListener('click', enterGallery);
$('#present-export').addEventListener('click', enterGallery);
$('#gallery-exit').addEventListener('click', exitGallery);
$('#gallery-rotate').addEventListener('click', () => {
  galleryRotating = !galleryRotating;
  syncGalleryRotation();
});

$('#export').addEventListener('click', async () => {
  $('#export').disabled = true;
  exportBusy = true;
  try {
    endGesture();
    const projectSnapshot = physics.serialize();
    exportedImage = makeImage();
    const imageBlob = await new Promise((resolve) => exportedImage.toBlob(resolve, 'image/png'));
    if (!imageBlob) throw new Error('Image unavailable');
    for (const previousURL of [exportProjectURL, exportImageURL])
      if (previousURL) setTimeout(() => URL.revokeObjectURL(previousURL), 30000);
    exportImageURL = URL.createObjectURL(imageBlob);
    $('#export-preview').src = exportImageURL;
    $('#save-image').href = exportImageURL;
    exportProjectURL = URL.createObjectURL(
      new Blob([JSON.stringify(projectSnapshot)], { type: 'application/json' }),
    );
    $('#save-project').href = exportProjectURL;
    $('#export-dialog').showModal();
  } catch {
    toast('Export couldn’t finish. Please try again.');
  } finally {
    $('#export').disabled = false;
    exportBusy = false;
  }
});
$('#load-project').addEventListener('click', () => $('#project-file').click());
$('#project-file').addEventListener('change', async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  if (file.size > 1_500_000) {
    toast('That file is too large. Try an AirCanvas sculpture.');
    event.target.value = '';
    return;
  }
  try {
    const data = JSON.parse(await file.text());
    endGesture();
    const previous = editSnapshot();
    if (!physics.restore(data)) throw new Error('Invalid');
    geometryDirty = true;
    pushHistory(previous);
    markCreating();
    state.preset = '';
    syncPreset();
    syncSliders();
    $('#art-title').textContent = 'Untitled sculpture';
    $('#art-meta').textContent = 'Welcome back to your imagination';
    $('#export-dialog').close();
    scheduleSave();
    toast('Right where you left it.');
  } catch {
    toast('That isn’t an AirCanvas sculpture. Your work is still here.');
  } finally {
    event.target.value = '';
  }
});
document.addEventListener('keydown', (event) => {
  if (state.presenting) {
    if (event.key === 'Escape') {
      event.preventDefault();
      exitGallery();
    } else if (event.code === 'Space' && !event.target.closest('button,a')) {
      event.preventDefault();
      $('#gallery-rotate').click();
    }
    return;
  }
  if (
    event.target.matches('input,select,textarea,[contenteditable=true]') ||
    document.querySelector('dialog[open]')
  )
    return;
  if (event.code === 'Space' && event.target.closest('button,a')) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    event.shiftKey ? redo() : undo();
  } else if (event.ctrlKey && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    redo();
  } else if (event.metaKey || event.ctrlKey || event.altKey) return;
  else if (event.key.toLowerCase() === 'd') setTool('draw');
  else if (event.key.toLowerCase() === 'm') setTool('move');
  else if (event.key.toLowerCase() === 'o') setTool('orbit');
  else if (event.code === 'Space') {
    event.preventDefault();
    $('#motion').click();
  } else if (event.key === 'Escape') {
    if ($('#physics-heading').getAttribute('aria-expanded') === 'true') {
      $('#physics-heading').click();
      $('#physics-heading').focus({ preventScroll: true });
    } else {
      endGesture();
      handInput.stop();
    }
  }
});
window.addEventListener('blur', () => {
  activePointerId = null;
  touchPoints.clear();
  touchView = null;
  endGesture();
  saveNow();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    activePointerId = null;
    touchPoints.clear();
    touchView = null;
    endGesture();
    saveNow();
  } else {
    clock.getDelta();
    lastFrame = performance.now();
  }
});
window.addEventListener('pagehide', () => {
  endGesture();
  saveNow();
  handInput.stop();
});
canvas.addEventListener('webglcontextlost', (event) => {
  event.preventDefault();
  if (state.presenting) exitGallery();
  graphicsLost = true;
  endGesture();
  saveNow();
  handInput.stop();
  $('#webgl-error').hidden = false;
  $('#webgl-error').innerHTML =
    '<h1>Graphics paused</h1><p>Your browser paused the graphics. Your sculpture is kept in memory.</p><button class="primary-button" id="recover-work">Save sculpture</button><button class="secondary-button" id="reload-studio">Reopen studio</button>';
  $('#recover-work').onclick = () => {
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(physics.serialize())], { type: 'application/json' }),
    );
    const link = document.createElement('a');
    link.href = url;
    link.download = 'Sculpture.aircanvas';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  };
  $('#reload-studio').onclick = () => location.reload();
});
canvas.addEventListener('webglcontextrestored', () => {
  refreshEnvironment();
  graphicsLost = false;
  $('#webgl-error').hidden = true;
  geometryDirty = true;
  resize();
  clock.getDelta();
});
window.addEventListener('resize', resize);
reducedMotion.addEventListener('change', () => {
  physics.paused = reducedMotion.matches;
  syncMotion();
  scheduleSave();
  if (state.presenting && reducedMotion.matches) {
    galleryRotating = false;
    syncGalleryRotation();
  }
});

selectPreset('bloom', true);
physics.paused = reducedMotion.matches;
try {
  const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  if (saved?.sculpture && physics.restore(saved.sculpture)) {
    const preferences = sessionPreferences(saved, { ...state, paused: reducedMotion.matches });
    Object.assign(state, preferences);
    physics.paused = reducedMotion.matches || preferences.paused;
    document.body.classList.toggle('creating', state.touched);
    $('.intro').inert = state.touched;
    $('.intro').setAttribute('aria-hidden', String(state.touched));
    setTheme(state.theme);
    setTool(state.tool);
    syncPreset();
    $('#art-title').textContent = state.preset
      ? { bloom: 'Bloom', orbit: 'Orbit', wave: 'Flow' }[state.preset]
      : physics.strokes.length
        ? typeof saved.title === 'string'
          ? saved.title.slice(0, 48)
          : 'Yours'
        : 'Blank canvas';
    $('#art-meta').textContent =
      { bloom: 'Silk ribbons', orbit: 'Orbiting ribbons', wave: 'Wave ribbons' }[state.preset] ||
      '3D drawing';
  }
} catch {
  /* A damaged save never replaces the initial sculpture. */
}
syncMotion();
syncBrush();
syncSymmetry();
syncSliders();
resize();
iconRefresh();
syncHistory();

function animate(now) {
  requestAnimationFrame(animate);
  if (document.hidden || graphicsLost) return;
  // Camera easing follows elapsed time even when rendering is slower than
  // the maximum stable step for the ribbon simulation.
  const elapsed = Math.min(clock.getDelta(), 0.2);
  const dt = Math.min(elapsed, 0.05);
  if (state.presenting && galleryRotating && !pointerLast && !touchPoints.size)
    view.targetY += elapsed * 0.14;
  const spring = 1 - Math.exp(-10 * elapsed);
  view.x += (view.targetX - view.x) * spring;
  view.y += (view.targetY - view.y) * spring;
  view.zoom += (view.targetZoom - view.zoom) * spring;
  sculpture.rotation.set(view.x, view.y, 0);
  camera.position.z = view.zoom;
  if (state.presenting) {
    sculpture.position.copy(galleryCenter).applyQuaternion(sculpture.quaternion).negate();
    camera.position.x = 0;
    camera.position.y = 0;
    shadow.position.x = 0;
  }
  const simulating =
    !exportBusy &&
    !document.querySelector('dialog[open]') &&
    !physics.paused &&
    !(state.presenting && reducedMotion.matches);
  if (simulating) physics.step(dt);
  if (simulating || geometryDirty) updateMeshes();
  renderer.render(scene, camera);
  if (lastFrame && now - lastFrame < 200) {
    performanceFrames.push(now - lastFrame);
    if (performanceFrames.length > 180) performanceFrames.shift();
  }
  lastFrame = now;
  renderedFrames++;
  if (renderedFrames % 60 === 0)
    $('#diagnostics').dataset.metrics = JSON.stringify(window.airCanvasDiagnostics);
}
requestAnimationFrame(animate);
welcome();

// Read-only diagnostics keep browser QA independent of the rendering internals.
Object.defineProperty(window, 'airCanvasDiagnostics', {
  get: () => ({
    storageKey: STORAGE_KEY,
    collectionKey: COLLECTION_KEY,
    symmetry: state.symmetry,
    presenting: state.presenting,
    galleryRotating,
    cameraZoom: view.zoom,
    canUndo: history.canUndo,
    canRedo: history.canRedo,
    cameraYaw: view.y,
    brush: state.kind,
    width: state.width,
    strokes: physics.strokes.length,
    points: physics.strokes.reduce((n, s) => n + s.points.length, 0),
    frameMs: performanceFrames.length
      ? performanceFrames.reduce((a, b) => a + b, 0) / performanceFrames.length
      : 0,
    renderedFrames,
    geometries: renderer.info.memory.geometries,
    triangles: renderer.info.render.triangles,
    cameraActive: handInput.active,
    paused: physics.paused,
    tool: state.tool,
    theme: state.theme,
    finite: physics.strokes.every((s) =>
      s.points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)),
    ),
  }),
});
