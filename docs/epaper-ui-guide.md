# Designing the e-paper screen UI

A guide for whoever decides what the pedestrian screen shows. For ideas on what to put on it, see [content-ideas.md](content-ideas.md).

## What you're designing for

- **Canvas:** 1440 × 1072 px, landscape. Rotation is possible with `gfx().setRotation(1)` for portrait. The 6" panel is physically 122 × 91 mm, so it's small: **text must be big**.
- **Colours:** 1-bit, black and white only. For greys, use dither patterns. `sign::fillDither(g, x, y, w, h, level)` gives 5 levels, from 0 (white) to 4 (black).
- **Fonts:** Adafruit GFX FreeSans / FreeSansBold at 18pt and 24pt. `setTextSize(2–4)` scales them up, but scaled text looks blocky. If you want sharp large text, we can convert a proper large font.

## How updates work, and why layout matters

- When you change only part of the screen, only that part refreshes. That takes about 0.25 s per area, with no flash.
- Every 20 updates, the areas that changed get a quick flashing clean to remove ghosting. The rest of the screen stays still.
- **Design rule:** put numbers that change often (counts, live indicators) in small fixed boxes. Keep labels, headers and icons static. Avoid moving things around and full-screen animations.

## Where the code is

- **`firmware/src/SignDemo.cpp`**: the current placeholder layout. `sign::draw()` draws the whole sign from a `sign::Data` struct. Edit this, or copy it to make new screens.
- **`firmware/src/SignDemo.h`**: the data the sign shows (steps today, steps per minute, the tile heat map, hourly counts, goal). All of it is simulated for now.
- **Drawing API:** Adafruit GFX. Colour 1 = black, 0 = white. Draw on `screen.gfx()`, then call `screen.update()`. The firmware works out what changed.

## Trying a layout on the real screen

```
cd firmware
pio run -t upload -e main
pio device monitor        # 115200
```

| Command | What it does |
|---|---|
| `d` | Redraw the sign |
| `+` | One batch of simulated steps |
| `a` | Auto demo: steps every 2 s |
| `w` | Clear the screen to white |
| `c` | Run a full clean refresh |

A photo of the current placeholder layout is in the chat history (IMG_2556). The web dashboard in `dashboard/` shows the same data style for the browser.
