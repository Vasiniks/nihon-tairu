# What the pedestrian screen could show (brainstorm)

This is a rough list, not a plan. The screen gets data from a region of tiles and is read by people walking past, so content needs to read in a 2-3 second glance.

## Counts and live activity

- **Steps today on this block.** One big number. This is the simplest thing that works.
- **Steps right now** (per minute), or a busy/quiet word: "Quiet", "Steady", "Busy".
- **"You were step #12,481."** Shown immediately after someone steps, so they connect their step to the screen. This is the most engaging idea, but it needs fast refresh on a small area.
- **Busiest hour today**, or a trend: "busier than usual for a Tuesday".

## Map of the tile region

- **Heat map of the tiles**, showing where people walk. In 1-bit this uses dither shades (already in the demo).
- **Popular path or desire line**, built up over a day.
- **"Most stepped-on tile"** with a small marker.

## Energy (if the tiles harvest anything)

- **Energy collected today** in a relatable unit, e.g. "enough to run this screen for 4 minutes" or "1 phone charge". Be honest about how small it is.
- **"This screen is powered by your steps"**, only if that's true.

## Community and goals

- **Daily goal progress bar** (in the demo).
- **Milestones:** "100,000th step this week!" as a short celebration message.
- **Comparison with another block or station:** "Main St is ahead by 2,300".

## Practical, city-useful

- **Time and date**, which gives people a reason to look.
- **Walking times to nearby places:** "Station 4 min, Library 7 min".
- **Crowd advice:** "Platform side is busy, use the north entrance".
- **Accessibility note:** "Step-free route →".

## Display-friendly design rules (from the hardware)

- **Big, high-contrast black and white.** It's 6", so text needs to be large to read while walking. That means 1-3 facts per screen, not dashboards.
- **Keep things that change often in small fixed boxes** (the counter, the live indicator). They refresh fast with no flash. Big layout changes trigger a full flashing redraw, so do those rarely, e.g. one rotating "page" per minute.
- **Rotate pages slowly.** One idea: a counter that is always shown, plus a bottom panel that cycles between the map, goal and walking times.
