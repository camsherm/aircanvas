# AirCanvas

Draw a curve, pull it into shape, then let gravity and breeze take over. AirCanvas is a browser-based 3D drawing studio with a custom ribbon simulation, a Three.js renderer and optional on-device hand tracking.

![AirCanvas studio with 21 colored strands woven into the Aurora infinity loop](docs/aircanvas.png)

## Run locally

Use Node.js 24 or Node.js 22.12+ on the 22.x line, npm and a browser with WebGL 2. From the repository root, run

```sh
npm ci --ignore-scripts
npm run dev
```

Open the loopback URL printed by Vite. The drawing studio needs no account, API key, environment variables or camera.

## Make a sculpture

1. Select **Blank canvas**. Open **Freehand** and choose **Fourfold**. Drag a curve from the center toward a corner. AirCanvas repeats the stroke at quarter turns.
2. Choose **Move** and pull one of the ribbons. In **Motion**, adjust **Gravity** and **Breeze** or select **Nudge**. Switch between silk ribbons, light trails and pearl strands for subsequent strokes.
3. Hold **Shift** while dragging to orbit. Scroll to zoom. On a touchscreen, turn and pinch with two fingers.
4. Open **Your collection** using the grid icon. Give the sculpture a name and select **Add to collection**. **Gallery mode** frames the whole piece and hides the editor.
5. Select **Export** to save a 1800 × 1350 PNG or an editable `.aircanvas` file. Choose **Open sculpture** in the same menu to bring an exported piece back.

| Shortcut | Action |
| --- | --- |
| D / M / O | Draw, move or orbit |
| Space | Pause or resume motion when the canvas has focus |
| Ctrl or ⌘ + Z | Undo a gesture, including all its symmetry copies |
| Ctrl or ⌘ + Shift + Z | Redo |
| Escape | Leave Gallery, close a dialog or stop hand tracking in the editor |

## Optional hand tracking

The app processes camera frames locally. It requests video only after you select a verified model and choose **Enable camera**. It never requests audio. The hand model is loaded into memory for the current page and is excluded from this repository and the static build.

1. Review the [Google Hand Landmarker documentation](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker) and applicable terms. Download the [float16 v1 model](https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task) outside the project directory.
2. Open the app on localhost or HTTPS. Click **Use camera** or the hand icon in the top toolbar. Choose the local `.task` file. The app checks the file size and SHA-256 digest against the pinned version before offering camera access.
3. Enable the camera. Pinch your thumb and index finger to draw. With both hands pinched, move together to rotate or apart to zoom. Use the close button in the preview to stop capture.

Depth is estimated from apparent palm size. Lighting, occlusion and camera angle affect tracking. Pointer and touch editing remain available if permission is denied.

## How it works

| Module | Responsibility |
| --- | --- |
| [Studio](src/main.js) | Projects pointer coordinates onto a camera-facing plane, updates Three.js geometry, and handles editing, Gallery and export. |
| [Physics](src/physics.js) | Advances a position-based solver in 1/120-second steps. Distance and bending constraints use each stroke’s original shape, so edits can stretch and rebound. |
| [Session](src/session.js) and [collection](src/collection.js) | Store bounded undo snapshots, preferences, named pieces and JPEG thumbnails. Imports are validated before they replace the current work. |
| [Camera input](src/hands.js) and [worker](src/hands-worker.js) | Pass one frame at a time to MediaPipe. A throttled main-thread path handles browsers without compatible workers. |
| [Vite configuration](vite.config.js) | Serves the pinned npm package’s WebAssembly runtime from the same origin and keeps browser test pages out of production. |

The solver reserves capacity for an entire gesture before drawing it. A sculpture supports 40 strokes and 5,000 points, with up to 220 points per stroke. At capacity, save a copy and start a new canvas.

Autosave and the collection of up to 12 pieces use browser storage on the current origin. Another browser, profile or port has a separate collection. Export important pieces before clearing site data.

### Try the solver without a browser

Run this from the project root to create a mirrored stroke and advance the simulation by one second.

```sh
node --input-type=module <<'JS'
import { RibbonPhysics } from './src/physics.js'

const art = new RibbonPhysics()
art.beginStroke({ kind: 'silk', symmetry: 'mirror' })
art.addPoint({ x: 0.2, y: 0, z: 0 })
art.addPoint({ x: 1, y: 0.5, z: 0 })
art.endStroke()
art.gravity = 0.4
for (let i = 0; i < 120; i++) art.step(1 / 120)
console.log(art.serialize().strokes.length) // 2
JS
```

## Test and build

```sh
npm test
npm run build
npm run preview
```

The Node test suite covers physics, symmetry, edit history, storage failures, input validation, camera lifecycle and model rejection. For browser checks, run `npm run dev` and open these paths on its local origin.

| Path | Check |
| --- | --- |
| `/__studioqa` | Select **Run checks** to exercise synthetic gestures, collection recovery, PNG export, Gallery and WebGL context recovery in isolated storage. |
| `/__handqa` | Select the optional model file to run worker and fallback inference on a generated blank frame without opening a camera. |
| `/__qa?width=390&height=844` | Inspect the studio at a phone-sized viewport. |

For static hosting, serve `dist/` at the root of an HTTPS origin with `.wasm` files served as `application/wasm`. Include the generated license and third-party notice files. Use a static web server for deployment and reserve the development and preview scripts for local use.

## License

AirCanvas code and its original artwork are available under the [MIT License](LICENSE). Three.js, Lucide, Feather-derived icons and the MediaPipe runtime retain their [upstream licenses](THIRD_PARTY_NOTICES.txt). The optional model is obtained separately from Google.
