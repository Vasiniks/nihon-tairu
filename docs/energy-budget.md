# Energy budget: what a step makes, what things use

Estimates for the pitch, from the motor's typical listed specs (17HS3401: 0.28 N·m at 1.3 A, 2.4 Ω and 2.8 mH per phase, 50 pole pairs) and our gearing (9 mm pinion, 18 mm travel = 2 rad per press). **Measure on the day and replace these with real numbers.**

## Production per step (one tile, direct drive, no gearbox)

| Step | Motor voltage (peak) | Best-case harvest |
|---|---|---|
| Gentle (0.2 s press) | ~2.3 V | ~3 mJ: LEDs won't light; only just detectable |
| Walking (0.1 s) | ~4.6 V | ~30 mJ |
| Stomp (0.05 s) | ~9 V | ~70 mJ |

- Mechanical input is at most 70 kg × 9.81 × 0.018 m ≈ **12 J**; we capture well under 1% of it. Most of the work goes into the springs and the hard stop.
- "Best case" means an ideal resistive load matched to the coils. Two 220 Ω LED branches are a poor match, so the LEDs take only a few mJ.
- The two bridge diodes (~1.4 V) eat most of a gentle step. Schottky diodes or a gear-up (faster spin = higher voltage) are the obvious next steps.

## Consumption, and the steps needed per day to pay for it

| Load | Energy per day | Steps at 30 mJ | Steps at 100 mJ |
|---|---|---|---|
| Our prototype brain: ESP32-S3 + WiFi hotspot, 24 h | ~43 kJ | ~1.4 million | ~430,000 |
| Low-power counter (µA sleep) + radio report every 15 min | ~2.4 J | **~80** | ~25 |
| One 1 mA wayfinding LED, 12 h night | ~86 J | ~2,900 | ~900 |
| One 50 W LED streetlight, 12 h night | ~2.2 MJ | ~72 million | ~22 million |

## What this means

1. **The tile can't light streets.** Don't claim it.
2. **It can easily power its own pedestrian counter**, if the counter is a µA-class microcontroller reporting a few times an hour. That needs only ~80 steps a day. This is the honest headline: *the step pays for the sensor that counts the step.*
3. **Lighting is a poor use of the energy.** In the product, the harvest goes to storage first and powers the counter and radio. Only the surplus runs a single low-power wayfinding LED shared by a group of tiles, at night.
4. **In the demo, one LED stays** as a "proof of power" indicator. Judges can see the step made electricity. Pitch it as a meter, not a light.
5. **The prototype ESP32 runs on USB**, because WiFi for the live dashboard costs far more than a tile makes. Say so.
