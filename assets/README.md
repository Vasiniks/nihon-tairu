# Nihon no Tairu (日本のタイル) assets

Ready-to-use images and models of the Nihon no Tairu tile, for slides, Devpost, the pitch site and anyone building on it.

## Images (`images/`)

| File | What |
|---|---|
| `01_hero_closed_tile.png` | Blender render, the closed hex tile (1920×1080) |
| `02_xray_rack_and_pinion.png` | x-ray close-up: rack, pinion, NEMA17 generator |
| `03_xray_full_press_led_flash.png` | full press, LEDs flashing |
| `04_exploded_view.png` | exploded view of the parts |
| `cad_tile.png`, `cad_mechanism.png` | Fusion viewport shots |
| `schematic.png`, `breadboard_layout.png` | circuit and breadboard wiring |
| `dashboard.png` | live step dashboard (demo mode) |
| `pitch_site_hero.jpg` | the 3D pitch site |

Video: [`../media/steptile_mechanism.mp4`](../media/steptile_mechanism.mp4) (14 s, 1080p).

## Models (`models/`)

- **`steptile.glb`**: the assembled tile for WebGL / three.js / Blender / `<model-viewer>`.
  - Metres, Y up, hexagon centred on the origin, floor at y = 0.
  - Named parts: `Base`, `Plate`, `Rack`, `Pinion`, `Motor`, `StopScrew`, `LED_Red`, `LED_Yellow`.
  - One looping animation, **`Step`** (1.2 s): the plate, rack and LEDs press 18 mm and the pinion turns 114.6° in sync.
- **`steptile_assembly.step`**: the CAD assembly, for any CAD program.
- **`print/`**: the print-ready STLs (one tile) and `steptile_2tiles.3mf` (a Bambu Studio project with both tiles on one A1 plate, PLA, about 3 h 50 min).

three.js:

```js
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
new GLTFLoader().load('steptile.glb', (gltf) => {
  scene.add(gltf.scene);
  const mixer = new THREE.AnimationMixer(gltf.scene);
  mixer.clipAction(gltf.animations[0]).play();   // "Step"; call mixer.update(dt) each frame
});
```

Rebuild after a CAD change: `python3 tools/make_glb.py`. The GLB is built from `cad/out/anim/*.stl`.
