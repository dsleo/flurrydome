# Third-party code and assets

Every runtime and build dependency, and the models, with licenses. Versions are exact pins from `package.json`; model revisions are pinned in `src/vision.worker.ts`.

## Code

| Name | Version | Used for | License |
|---|---|---|---|
| three | 0.187.0 | 3D rendering, incl. `examples/jsm/environments/RoomEnvironment.js` | MIT |
| @huggingface/transformers | 4.3.2 | In-browser model inference (Web Worker) | Apache-2.0 |
| gifenc | 1.0.3 | Encodes the shareable GIF | MIT |
| @fontsource/mountains-of-christmas | 5.3.1 | Title font (bundled) | OFL-1.1 |
| @types/three | 0.187.0 | TypeScript types (dev) | MIT |
| vite | 8.4.1 | Dev server and bundler (dev) | MIT |
| typescript | 5.9.3 | Type checking (dev) | Apache-2.0 |

## Models

Both are ONNX exports run by Transformers.js. Downloads are cached by the browser after the first run.

| Task | Model | Revision (commit) | License (model card) | Download size, measured on the Hub |
|---|---|---|---|---|
| Subject cutout | onnx-community/ormbg-ONNX | `034e2d884afbab897e10e78fc5bb566b29533fd6` | Apache-2.0 | fp16 (WebGPU) 88 MB; q8 (CPU) 44 MB |
| Depth | onnx-community/depth-anything-v2-small | `4472b7362082ad9968fee890ca0f1e5aca36b93d` | Apache-2.0 | fp16 (WebGPU) 50 MB; q8 (CPU) 27 MB |

The sizes above are the file sizes listed for the Hub files, not bytes measured on the wire.

Not used: RMBG models (non-commercial), larger Depth Anything V2 models (non-commercial), the stock 1024 px BiRefNet ONNX export (out of memory in browsers), and EsseGr/snowglobe (no license; no code copied).

## Assets

- Globe backdrops in `public/backdrops/` are CC0 photos from Wikimedia Commons, resized: `forest.jpg` "Snowy cabin in the woods (Unsplash)", `village.jpg` "A cabin among the snowy forest (Unsplash)" and `mountains.jpg` "Snow-capped mountain range" (cropped). No attribution is required.
- The wood texture and the test photos are drawn in code at runtime (canvas 2D). They are not third-party files.
- No fonts, images or audio are bundled.

## Test photos (`test-photos/`)

Twelve CC0 photos from Wikimedia Commons, with each file page checked for CC0 1.0 (or public domain dedication). They are listed in `test-photos/SOURCES.md`. The folder sits outside `public/`, so it is not copied into the build, and it is git-ignored, so it is not in the repository. Keep it on your own machine for testing only.

## Parked experiment: full 3D (`experiments/triposr/`)

Not part of the app. Kept for later. Nothing here is loaded by the main app.

| Name | Version / revision | Used for | License |
|---|---|---|---|
| isosurface | 1.0.0 | Marching cubes in the experiment | MIT |
| cgb/triposr-onnx-webgpu | commit `6f63d20348a169e9a2f04bdd8c520816dd3200e0` | Photo to triplane, and decoder (about 485 MB, fetched by the browser at run time) | MIT (upstream TripoSR weights and code); DINO ViT-B/16 encoder Apache-2.0 |

The experiment imports `onnxruntime-web` (already installed as a dependency of `@huggingface/transformers`, not listed directly).
