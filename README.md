# Photo Snow Globe

A browser-only prototype. Drop in a photo and get an interactive snow globe with it inside. Nothing is uploaded: the photo stays in the browser, and the only network traffic is the one-time model download from Hugging Face.

## Commands

Requires Node 20+ and npm.

```bash
npm install
npm run dev      # dev server at http://localhost:5173
npm run build    # type-check, then production build into dist/
npm run preview  # serve dist/ locally
```

For HTTPS (needed for motion/shake on phones), serve `dist/` over HTTPS, or use a local HTTPS tunnel.

## Theme

Christmas first pass: evergreen background, green lacquered pedestal, and a string of red and gold fairy lights around the base. This is a first look for review, not a final design.

## Scenes and floor

- **Scene** button cycles Forest, Village and Mountains. Each is a painted panorama on the back wall of the globe, with its horizon at the snow line, so the photo stands in front of the land.
- The floor has soft drifts, a grain bump map and sheen, and a few glints.

## Use

- Four icon buttons: choose photo, scene, shake, record (each has a label for screen readers and a tooltip).
- **Choose photo**: JPEG, PNG or WebP. The first photo downloads the models (about 120 MB at fp16, about 70 MB at q8). Later photos reuse the browser cache.
- **Figure only**: the cut-out subject stands on the snow. The Diorama mode is no longer offered; its code is still in `src/relief.ts`.
- **Shake**: a button, a quick drag, or a jolt of the phone (iOS asks for motion permission on the first Shake tap).
- **Record**: saves a 6-second clip as MP4 where the browser supports it, otherwise WebM.
- Drag to tilt, limited to 25° each way. A flick keeps the globe gliding for a moment.
- On a phone, tilting it tilts the globe too. Tap **Shake** once first: that also asks for motion and orientation access on iPhone. The phone's pose when you tap is treated as level.
- On Android, shakes and button taps give a short vibration where the browser supports it.

## Deploy to GitHub Pages

The app is a static site, so it can run on GitHub Pages. `.github/workflows/deploy.yml` builds `dist/` and publishes it on every push to `main`.

One-time setup on GitHub: push this repo, then go to Settings > Pages and set Source to "GitHub Actions". The site appears at `https://<user>.github.io/<repo>/`. Pages is served over HTTPS, which the phone motion features need.

Notes:
- The build uses relative asset paths (`vite.config.ts`), so it works under the `/<repo>/` sub-path.
- The models download from Hugging Face on first use, so the page needs internet access the first time.
- `test-photos/` is git-ignored and never copied into the build.

## Testing without a GPU

Add `?cpu` to the URL to force the CPU (WASM) model path.

## Layout

- `index.html`: page shell and buttons.
- `src/main.ts`: scene, glass, base, input, pipeline wiring, shake, recording, loop.
- `src/vision.worker.ts`: cutout and depth models in a Web Worker; WebGPU first, WASM fallback.
- `src/relief.ts`: picks the mode, builds the 256-segment displaced mesh, removes stretched triangles.
- `src/snow.ts`: flake simulation and snow surface height.
- `src/strings.ts`: all user-facing text, for translation.
- `src/style.css`: layout and button styles.

See `THIRD_PARTY.md` for code and model licenses.

## Test results

Measured in the in-app browser (Apple M2, WebGPU, models cached). Times run from selecting the photo to the result. Photos are CC0 from Wikimedia Commons, listed in `test-photos/SOURCES.md`. That folder is git-ignored and kept out of the build.

| Photo | Category | Mode chosen | Time |
|---|---|---|---|
| 01-dog-labrador.jpg | Pet | Figure | 3.5 s |
| 02-portrait-phebe-coffin.jpg | Portrait | Figure | 2.1 s |
| 03-busy-market-street.jpg | Busy background | Diorama | 2.1 s |
| 04-group-lobby.jpg | Group | Figure (crowd, see below) | 2.3 s |
| 05-objects-carts-street.jpg | Object / street | Figure (weak, see below) | 4.2 s |
| 06-building-basilica.jpg | Building | Diorama | 5.0 s |
| 07-vertical-tower.jpg | Vertical | Diorama | 3.4 s |
| 08-landscape-cabin.jpg | Landscape | Figure (foliage, see below) | 7.5 s |

Selfie set (main use):

| Photo | Mode chosen | Assessment |
|---|---|---|
| 09-selfie-outdoor.jpg | Figure | Good: person and phone cut out cleanly |
| 11-selfie-parade.jpg | Diorama | Reasonable: wide street shot with a small crowd, not a close selfie |
| 12-selfie-meeting.jpg | Figure | Good: two people cut out and standing on the snow |
| 10-negative-no-person-graffiti.jpg | Figure | Wrong: no person in it, so the cutout is the graffiti lettering |

Only three real selfies were found under CC0. Results are from a small sample; more selfies are needed before relying on the rules.

Mode rule (`src/relief.ts`), tuned for people photos (the main use), applied in order:
1. Figure needs 5–85% mask coverage. Otherwise Diorama.
2. Subject box under 90% of the frame. Otherwise Diorama.
3. At least 60% of the mask in one connected blob. Otherwise Diorama.

Landscapes are not a target use, so the earlier frame-edge rule was removed; it kept people photos out of Figure as well.

Known limits:
- The lobby crowd gets Figure. Its cutout forms one large blob, which the rules can't tell apart from a single subject. Small groups should work; large crowds need a switch by hand.
- The carts and the cabin get Figure too. Foliage and scattered objects read as one blob. Not a target use, so left as is.
- Figure mode on busy scenes is weak: the cutout keeps several objects. Diorama is usually the better choice there.
- CPU fallback (`?cpu`): 26.5 s on the first run after page load (includes creating sessions).
- Recording: an MP4 is produced. In the in-app browser pane the clip came out 4.1 s, not 6 s, which I believe is the pane's background-tab throttling, but I haven't confirmed that.
- Frame rate: the pane ran at about 1 fps, which matches background-tab throttling. Real frame rate needs measuring on a visible screen: open the page with `?fps` in the URL.

Not tested: Safari and Firefox; device motion (needs a phone over HTTPS); frame rate on a laptop and a phone.
