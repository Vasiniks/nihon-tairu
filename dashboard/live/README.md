# Nihon no Tairu (日本のタイル) live bench dashboard

One channel (the two inputs read the same), live generator volts with a 10 s graph, an optional Kalman filter, a step count
(one step each time the raw voltage passes 4.5 V, adjustable), and the tile model pressed down by the voltage.
Python stdlib + pyserial, one HTML file, three.js and the model come from site/ (no internet needed).

    # real board (pyserial lives in PlatformIO's python)
    ~/.platformio/penv/bin/python dashboard/live/server.py --serial /dev/cu.usbmodem5A4E1299721 --baud 115200 --http 8430
    # fake data, no board
    ~/.platformio/penv/bin/python dashboard/live/server.py --mock

Open http://127.0.0.1:8430. Test step injects a fake 11.6 V spike; Reset count zeroes the dashboard's own count. The server owns the port (close any serial monitor first),
reconnects after a re-flash, and sends `v1` until `V,` lines arrive. Protocol: `HELLO`, `STEP`, `S`, `V` lines (see `parse_line` in server.py).
