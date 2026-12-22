# jontofant.github.io

Personal/academic site of Jon Tofant — PhD researcher in Automation & Robotics
at FERI, University of Maribor. Hybrid RL + classical control for wheeled-biped
and legged robots.

Plain HTML, CSS and JavaScript, no framework and no build step. The one library
is three.js (r180), vendored in `js/vendor/` so nothing loads from a CDN.
Deployed via GitHub Pages from `main`.

## Structure

```
index.html            — the whole site (single page)
css/style.css         — all styling
js/pendulum.js        — robot physics + state feedback (240 Hz), shove/drop buttons, driving
js/course.js          — obstacle course: layout and collision geometry
js/scene.js           — the 3D scene: robot, ground, sky dome, scroll-driven camera
js/main.js            — header and the robot riding on it, footer year, lazy video loading
tools/city.c          — renders the city panoramas in assets/scene/
js/vendor/            — three.js (MIT)
assets/img/           — photos & renders; biped-cutout.png is biped-cad.png without its background
assets/poster/        — first frames for the videos; scene.jpg is a still of the 3D scene, shown only without WebGL
assets/scene/         — dawn and dusk panoramas; -small is for phones
assets/fonts/         — Archivo variable (OFL)
assets/video/         — 13 clips from the Retzhof 2026 talk (~28 MB)
```

## The 3D scene

`#stage` is one fixed canvas behind the page. `.film` (opening) and `.finale`
(contact) are transparent and show it; every other section is opaque, and
rendering stops while neither is on screen.

- **Physics and drawing are separate.** `pendulum.js` publishes `window.robot`;
  `scene.js` only reads `robot.pose()`. Gains, leg stiffness and drop height are
  at the top of `pendulum.js`. From the console: `robot.shove(1)`, `robot.drop()`.
- **Camera.** Each element with `data-shot="name"` is a framing in `SHOTS`
  (azimuth, elevation, distance, screen position). Scrolling interpolates
  between neighbours. `m` holds the overrides for phones.
- **Backdrop.** The city, haze and clouds are ray traced offline by
  `tools/city.c` (procedural buildings, volumetric clouds) and wrapped round a sky
  dome. Build and run lines are at the top of that file; convert its output with
  Pillow or `cwebp` at quality 90 (4096 px wide for `-small`). The
  sun directions there and in `scene.js` must match. The rooftop itself (parapets,
  stairhouse, plant, lamps) is real geometry, laid out in `course.js`.
- **Driving.** Velocity control: see `plan()` in `pendulum.js`. The "Drive the robot" button in `.finale` appears only with a mouse
  and keyboard. Speed, turning and jump settings are at the top of `pendulum.js`;
  obstacles, spools and pulleys are plain lists in `course.js`.
- **Light.** `DAWN` and `NIGHT` in `scene.js` hold the light colours; the sky itself is in the panoramas.
- **Slow machines.** Resolution steps down when the frame rate drops. Without
  WebGL, `assets/poster/scene.jpg` takes the place of the scene.

`scene.js` is an ES module, so opening `index.html` from disk will not load it;
use a local server (below).

## Colour

Custom properties at the top of `css/style.css`, taken from the hardware: black
anodised plate (`--ink`), yellow leg pulleys (`--yellow`), the printed arm
(`--orange`). Yellow and orange carry dark text, or sit on `--ink`; neither is
readable as text on the pale sections.

## Video

The clips are lazy. Each `<video>` ships with `data-src` and no `src`; the
IntersectionObserver in `js/main.js` swaps it in when the clip nears the
viewport and plays it only while it is on screen, so the page does not pull
28 MB on load. Where IntersectionObserver is missing, everything loads eagerly —
slow, but not broken. Under `prefers-reduced-motion` the clips get controls and
do not autoplay.

**Aspect ratios matter here.** Each `<video>` box declares an `aspect-ratio`
that should match its source file, or `object-fit: cover` crops. The two portrait
clips are cropped slightly on purpose, to line up with their neighbours:

| clip | source | class |
|---|---|---|
| most clips | 1280×720 (16:9) | *(default)* |
| `slip-test`, `slip-test-slowmo` | 1280×2276 (9:16, shot portrait) | `.tall` |

`walker-exp05.mp4` was cut from a 1680×490 three-panel comparison, cropped to
the exp05 panel alone with GStreamer:

```
gst-launch-1.0 filesrc location=walker-sim.mp4 ! decodebin ! videoconvert \
  ! videocrop left=1122 right=0 top=126 bottom=50 \
  ! videoconvert ! x264enc pass=quant quantizer=21 speed-preset=slower \
  ! mp4mux ! filesink location=walker-exp05.mp4
```

## Editing

Everything is hand-editable. To add a publication, edit the `#publications`
list in `index.html`. Simulation physics and default gains live at the top of
the respective `js/*.js` files.

To preview locally, serve the folder with any static server, e.g.:

```
python -m http.server 8000
```
