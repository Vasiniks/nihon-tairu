// StepTile BLE advertisement: format, parser, and Web Bluetooth sources.
//
// Each tile advertises (no connection needed, so any number of phones can watch):
//   local name         "StepTile-<id>"
//   manufacturer data  company 0xFFFF (Bluetooth SIG: reserved for testing), 8 bytes:
//     [0]    format version (1)
//     [1]    tile id (0-255)
//     [2..5] step count, uint32 little-endian
//     [6]    measured RSSI at 1 m, int8 dBm (calibration; -59 if unknown)
//     [7]    peak volts of the last step x10, uint8
//
// Browser support (Dec 2026): Web Bluetooth is Chrome on Android/desktop only.
// Reading advertisements (and so RSSI) needs chrome://flags/#enable-experimental-web-platform-features
// for both requestLEScan() and watchAdvertisements(). Requires HTTPS (or localhost).

export const COMPANY_ID = 0xFFFF;
export const NAME_PREFIX = 'StepTile';

/** Parse the 8-byte payload. Returns null if it isn't ours. */
export function parsePayload(view) {
  if (!view || view.byteLength < 8 || view.getUint8(0) !== 1) return null;
  return {
    id: view.getUint8(1),
    steps: view.getUint32(2, true),
    txPower: view.getInt8(6),
    peakV: view.getUint8(7) / 10,
  };
}

/** Build a payload (used by the simulator and tests; mirrors what firmware would send). */
export function buildPayload({ id, steps, txPower = -59, peakV = 0 }) {
  const v = new DataView(new ArrayBuffer(8));
  v.setUint8(0, 1); v.setUint8(1, id); v.setUint32(2, steps >>> 0, true);
  v.setInt8(6, txPower); v.setUint8(7, Math.min(255, Math.round(peakV * 10)));
  return v;
}

/** What this browser can do. */
export function bluetoothSupport() {
  const bt = navigator.bluetooth;
  if (!window.isSecureContext) return { ok: false, why: 'Bluetooth needs HTTPS (this page is not a secure context).' };
  if (!bt) return { ok: false, why: 'No Web Bluetooth in this browser. Use Chrome on Android.' };
  if (typeof bt.requestLEScan === 'function') return { ok: true, mode: 'scan' };
  return { ok: true, mode: 'watch', why: 'Pick tiles one at a time. For RSSI, turn on chrome://flags/#enable-experimental-web-platform-features.' };
}

function toReading(event) {
  const data = event.manufacturerData?.get(COMPANY_ID);
  const p = parsePayload(data);
  const nameId = /StepTile-(\d+)/.exec(event.device?.name || event.name || '')?.[1];
  if (!p && nameId === undefined) return null;
  return {
    key: event.device?.id || `name:${nameId}`,
    id: p ? p.id : Number(nameId),
    name: event.device?.name || event.name || `StepTile-${p?.id}`,
    rssi: event.rssi,
    txPower: p?.txPower ?? (event.txPower ?? -59),
    steps: p?.steps ?? null,
    peakV: p?.peakV ?? null,
    t: performance.now(),
  };
}

/**
 * Start receiving tile adverts. Calls onReading({key, id, name, rssi, txPower, steps, peakV, t}).
 * Must be called from a user gesture (it opens Chrome's permission prompt).
 * Returns { stop(), addMore() }.
 */
export async function startBluetooth(onReading, onStatus = () => {}) {
  const sup = bluetoothSupport();
  if (!sup.ok) throw new Error(sup.why);
  const bt = navigator.bluetooth;
  const handler = e => { const r = toReading(e); if (r && Number.isFinite(r.rssi)) onReading(r); };

  if (sup.mode === 'scan') {
    // One prompt, all tiles, repeated adverts.
    const scan = await bt.requestLEScan({ filters: [{ namePrefix: NAME_PREFIX }], keepRepeatedDevices: true });
    bt.addEventListener('advertisementreceived', handler);
    onStatus('Scanning for tiles');
    return {
      stop() { bt.removeEventListener('advertisementreceived', handler); scan.stop?.(); },
      addMore: null,
    };
  }

  // Fallback: the user picks each tile in Chrome's chooser, then we watch its adverts.
  const watched = [];
  async function addOne() {
    const device = await bt.requestDevice({
      filters: [{ namePrefix: NAME_PREFIX }],
      optionalManufacturerData: [COMPANY_ID],
    });
    if (typeof device.watchAdvertisements !== 'function') {
      throw new Error('This Chrome cannot read adverts (RSSI). Turn on chrome://flags/#enable-experimental-web-platform-features.');
    }
    device.addEventListener('advertisementreceived', handler);
    await device.watchAdvertisements();
    watched.push(device);
    onStatus(`Watching ${watched.length} tile${watched.length > 1 ? 's' : ''}`);
  }
  await addOne();
  return {
    stop() { for (const d of watched) { d.removeEventListener('advertisementreceived', handler); d.unwatchAdvertisements?.(); } },
    addMore: addOne,
  };
}
