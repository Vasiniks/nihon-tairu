# Judging the city sim

A panel of independent judges grades the website itself, not the energy numbers.
Each judge owns one question, scores it from 1 to 10, and lists findings with exact fixes.
Judges are harsh on purpose: a judge who finds nothing wrong has not looked hard enough.

Run it in Claude Code with the server running on port 8770:
`Workflow({scriptPath: 'city/judge-city-sim.workflow.js', args: {rounds: 2}})`.
- `fix: true` (the default) applies the confirmed fixes and judges again, for up to `rounds` rounds.
- `fix: false` only reports.

## What is judged

Screenshots are taken first; judges read them and the code.

| State | Viewport |
|---|---|
| laptop day, laptop night, laptop heat | 1440×900 |
| phone day, phone night, phone sheet open, phone mid-walk | 390×844 |
| booth `?screen=1` | 1920×1080 |
| small phone | 360×740 |
| tablet | 768×1024 |
| the main tile dashboard `dashboard/index.html?demo=1` | 1440×900 |

The spec is `city/DESIGN.md`. The user's decisions are binding: the night-market direction, the map as the whole page with an info panel, tiles only as patches at the chokepoints of the main routes (never the whole sidewalk), one language per element, no English glosses, and a short sidebar. A fix that contradicts them is rejected.

## The questions

| # | Judge | Asks |
|---|---|---|
| 1 | **Useless info** | Does every element earn its place? Is anything shown twice, unexplained, or there only to fill space? Would a judge with 30 seconds miss the point because of noise? |
| 2 | **Tile layout** | Are the tiles too clustered or too sparse? Do the tiled bands follow where people really walk? Does the heat map show a believable spread, not stripes or one blob? Are tree pits, doors and crossings handled sensibly? |
| 3 | **Do the models make sense** | People, cars, the 510 streetcar, trees, shops, lamps, crates: right scale against 0.5 m tiles, readable at default zoom, moving believably? Any blobs, eyes, beetles or Venn diagrams? |
| 4 | **Visual appeal** | Composition, hierarchy and contrast. Are the tiles the hero? Is the night scene beautiful and the day scene calm? Is anything ugly? |
| 5 | **AI slop** | Templated patterns: generic glow, gradient soup, default-looking buttons or cards, tiny grey glosses, emoji-ish icons, wide-tracked micro caps, over-rounded everything, too many accents. Uses the `design-taste-frontend` skill's checklist. |
| 6 | **Consistency with DESIGN.md** | Exactly one panel style, Dot for every number, vermilion only for you, the type sizes on the list, the language rule, the layout positions. Lists every deviation. |
| 7 | **Japanese** | Natural wording, correct readings, no font fallback inside a word, vertical text set properly. Would a Japanese designer wince anywhere? |
| 8 | **Phone, 30 seconds** | Scan, land, tap, walk, see your tiles light, open the numbers, close them. Is anything confusing, small, overlapping or broken? This judge drives the browser. |
| 9 | **Main dashboard** | Does the blue stand out against the white? Is the page one colour family? Suggest the smallest CSS change that fixes it, without touching the data logic. |

## Scores

| Score | Meaning |
|---|---|
| **10** | A senior designer would ship it as is. |
| **8** | Good; only small polish left. |
| **6** | Works, but a careful viewer can tell it was generated or rushed. |
| **4** | Clearly off: ugly, confusing or inconsistent. |
| **2** | Broken. |

**Pass:** every question scores 7 or more, and the mean is 8 or more.

## Findings

Each finding has:
- **Severity:** blocker, major or minor.
- **Where:** the screenshot and the spot on it.
- **Why:** what is wrong.
- **Fix:** the exact change, as file plus selector or function plus values.
- **Spec:** whether the fix agrees with DESIGN.md.

A synthesis step then:
- merges duplicates
- drops fixes that break the spec or the user's decisions
- orders the rest by severity and groups them by file, so one fixer per file can apply them without conflicts

The results of each run are written to `city/review/judging-<round>.md`.
