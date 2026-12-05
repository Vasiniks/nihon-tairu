# Nihon no Tairu (日本のタイル) live bench dashboard

Two tiles, live generator volts, a 10 s graph. Python stdlib + pyserial, one HTML file, no internet needed.

    # real board (pyserial lives in PlatformIO's python)
    ~/.platformio/penv/bin/python dashboard/live/server.py --serial /dev/cu.usbmodem5A4E1299721 --baud 115200 --http 8430
    # fake data, no board
    ~/.platformio/penv/bin/python dashboard/live/server.py --mock

Open http://127.0.0.1:8430. Keys `A` / `B` simulate a step; Reset asks inline. The server owns the port (close any serial monitor first),
reconnects after a re-flash, and sends `v1` until `V,` lines arrive. Protocol: `HELLO`, `STEP`, `S`, `V` lines (see `parse_line` in server.py).
