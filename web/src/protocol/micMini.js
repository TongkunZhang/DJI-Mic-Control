// DJI Mic Mini model definition and heartbeat decoder — a JavaScript port of
// crates/protocol/src/models/mic_mini.rs. Status objects have the same shape
// the desktop GUI receives from Rust (firmware versions as dotted strings).

import { Dialect, heartbeatDialect, buildV1Command, buildV2Command } from "./packet.js";

const MODEL_ID = "dji-mic-mini";

// v2 target addresses (see PROTOCOL.md).
const TARGET_RX = { fixed: 0x0000 };
const TARGET_TX = { fixed: 0xffff };
const TARGET_TX_ONE = "tx"; // one specific transmitter, chosen by the caller

const offOn = () => [
  { value: "off", label: "Off", wire: 0x00 },
  { value: "on", label: "On", wire: 0x01 },
];

const G_AUDIO = "Audio";
const G_POWER = "Power & Startup";
const G_DEVICE = "Device";

const setting = (s) => ({ exclusive_with: [], note: null, ...s });

export const SETTINGS = [
  setting({
    id: "noise-cancel",
    label: "Noise Cancel",
    group: G_AUDIO,
    kind: "enum",
    v1_command: 0x031d,
    v2_command: 0x0037,
    v2_target: TARGET_TX,
    options: [
      { value: "basic", label: "Basic", wire: 0x00 },
      { value: "strong", label: "Strong", wire: 0x01 },
    ],
  }),
  setting({
    id: "noise-cancel-power",
    label: "Noise Cancelling",
    group: G_AUDIO,
    kind: "toggle",
    v1_command: null, // v2 only
    v2_command: 0x0038,
    v2_target: TARGET_TX,
    options: offOn(),
  }),
  setting({
    id: "noise-cancel-button",
    label: "Toggle via TX power button",
    group: G_AUDIO,
    kind: "toggle",
    v1_command: null, // v2 only
    v2_command: 0x000f,
    v2_target: TARGET_TX,
    options: offOn(),
  }),
  setting({
    id: "low-cut",
    label: "Low Cut",
    group: G_AUDIO,
    kind: "toggle",
    v1_command: 0x0303,
    v2_command: 0x0003,
    v2_target: TARGET_TX,
    options: offOn(),
  }),
  setting({
    id: "stereo",
    label: "Audio Channels",
    group: G_AUDIO,
    kind: "enum",
    v1_command: 0x0008,
    v2_command: 0x0008,
    v2_target: TARGET_RX,
    options: [
      { value: "mono", label: "Mono", wire: 0x00 },
      { value: "stereo", label: "Stereo", wire: 0x02 },
    ],
    exclusive_with: ["safety-track"],
  }),
  setting({
    id: "safety-track",
    label: "Safety Track",
    group: G_AUDIO,
    kind: "toggle",
    v1_command: 0x0021,
    v2_command: 0x0021,
    v2_target: TARGET_RX,
    options: offOn(),
    exclusive_with: ["stereo"],
  }),
  setting({
    id: "clip-limiter",
    label: "Clipping Control",
    group: G_AUDIO,
    kind: "toggle",
    v1_command: 0x001e,
    v2_command: 0x001e,
    v2_target: TARGET_RX,
    options: offOn(),
  }),
  setting({
    id: "auto-off-15m",
    label: "Auto Off RX (15 min)",
    group: G_POWER,
    kind: "toggle",
    v1_command: 0x0010,
    v2_command: 0x0010,
    v2_target: TARGET_RX,
    options: offOn(),
  }),
  setting({
    id: "tx-auto-off-15m",
    label: "Auto Off TX (15 min)",
    group: G_POWER,
    kind: "toggle",
    v1_command: null, // v2 only
    v2_command: 0x0010,
    v2_target: TARGET_TX,
    options: offOn(),
  }),
  setting({
    id: "camera-power",
    label: "RX On/Off follows Camera",
    group: G_POWER,
    kind: "toggle",
    v1_command: 0x0020,
    v2_command: 0x0020,
    v2_target: TARGET_RX,
    options: offOn(),
  }),
  setting({
    id: "plug-free",
    label: "Plug-Free Ext. Speaker",
    group: G_DEVICE,
    kind: "toggle",
    v1_command: 0x0023,
    v2_command: 0x0023,
    v2_target: TARGET_RX,
    options: offOn(),
    note: "Changing this reboots the receiver.",
  }),
  setting({
    id: "mic-leds",
    label: "Mic LEDs",
    group: G_DEVICE,
    kind: "toggle",
    v1_command: 0x030a,
    v2_command: 0x000a,
    v2_target: TARGET_TX,
    // Wire values are inverted (On=0x00, Off=0x02).
    options: [
      { value: "off", label: "Off", wire: 0x02 },
      { value: "on", label: "On", wire: 0x00 },
    ],
  }),
  setting({
    id: "voice-tone",
    label: "Voice Tone",
    group: G_AUDIO,
    kind: "enum",
    v1_command: null, // DJI Mic Mini 2 only
    v2_command: 0x0029,
    v2_target: TARGET_TX_ONE,
    options: [
      { value: "standard", label: "Standard", wire: 0x00 },
      { value: "rich", label: "Rich", wire: 0x01 },
      { value: "bright", label: "Bright", wire: 0x02 },
    ],
  }),
];

/** An empty, disconnected status. */
export function disconnectedStatus(modelId = MODEL_ID) {
  return {
    model_id: modelId,
    connected: false,
    nc_enabled: false,
    tx: [null, null],
    rx: null,
    settings: {},
    protocol_version: null,
    gain_dial: null,
  };
}

const emptyTx = () => ({
  level: null,
  serial: null,
  firmware: null,
  product_name: null,
  voice_tone: null,
  charging: null,
  battery: null,
});

const pad2 = (n) => String(n).padStart(2, "0");
const firmware = (a, b, c, d) => `${pad2(a)}.${pad2(b)}.${pad2(c)}.${pad2(d)}`;

const decoder = new TextDecoder("utf-8");
function readAscii(bytes) {
  const end = bytes.indexOf(0);
  return decoder.decode(Uint8Array.from(end === -1 ? bytes : bytes.slice(0, end))).trim();
}

const bit = (b, yes, no) => (b ? yes : no);
const onOff = (b) => bit(b, "on", "off");

const cloneStatus = (s) => ({
  ...s,
  tx: s.tx.map((t) => (t ? { ...t } : null)),
  rx: s.rx ? { ...s.rx } : null,
  settings: { ...s.settings },
});

// ---- v1 heartbeat -------------------------------------------------------

const HEADER_LEN = 14;
const PRESENT_TX_LEN = 23;
const ABSENT_TX_LEN = 9;
const RX_LEN = 22;

function parseV1Slot(f, off) {
  if (off + 1 >= f.length) return null;
  const flags = f[off + 1];
  if (flags & 0x20) {
    if (f.length < off + PRESENT_TX_LEN) return null;
    return {
      tx: {
        ...emptyTx(),
        level: f[off + 2],
        firmware: firmware(f[off + 4], f[off + 5], f[off + 6], f[off + 7]),
        serial: readAscii(f.slice(off + 9, off + 23)),
      },
      state: f[off],
      flags,
      ledOff: (f[off + 3] & 0x80) !== 0,
      len: PRESENT_TX_LEN,
    };
  }
  if (f.length < off + ABSENT_TX_LEN) return null;
  return { tx: null, state: f[off], flags, ledOff: null, len: ABSENT_TX_LEN };
}

function decodeV1(f) {
  if (f.length < HEADER_LEN + RX_LEN) return null;
  const a = parseV1Slot(f, HEADER_LEN);
  if (!a) return null;
  const b = parseV1Slot(f, HEADER_LEN + a.len);
  if (!b) return null;
  const rxOff = HEADER_LEN + a.len + b.len;
  if (f.length < rxOff + RX_LEN) return null;

  const { state, flags } = a.tx ? a : b;
  const ledOff = a.ledOff ?? b.ledOff;
  const rxFlags0 = f[rxOff];
  const rxFlags1 = f[rxOff + 1];

  const status = disconnectedStatus();
  status.connected = true;
  status.nc_enabled = (flags & 0x01) !== 0;
  status.tx = [a.tx, b.tx];
  status.rx = {
    firmware: firmware(f[rxOff + 2], f[rxOff + 3], f[rxOff + 4], f[rxOff + 5]),
    serial: readAscii(f.slice(rxOff + 7, rxOff + 21)),
  };

  const s = status.settings;
  s["noise-cancel"] = bit(state & 0x20, "strong", "basic");
  s["noise-cancel-power"] = onOff(status.nc_enabled);
  s["low-cut"] = onOff(state & 0x04);
  s["stereo"] = bit(rxFlags0 & 0x08, "stereo", "mono");
  s["camera-power"] = onOff(rxFlags0 & 0x01);
  s["auto-off-15m"] = onOff(rxFlags0 & 0x02);
  s["safety-track"] = onOff(rxFlags1 & 0x80);
  s["clip-limiter"] = onOff(rxFlags1 & 0x20);
  s["plug-free"] = onOff(f[rxOff + 21] === 0x01);
  if (ledOff !== null) s["mic-leds"] = bit(ledOff, "off", "on");
  return status;
}

// ---- v2 status push -----------------------------------------------------

const V2_HEADER_LEN = 52;
const V2_TX_SLOT_LEN = 32;
const V2_TX_CONNECTED_OFFSET = 44;

function decodeV2Status(previous, f) {
  if (f.length < V2_HEADER_LEN + 2) return null;
  const remainder = f.length - (V2_HEADER_LEN + 2);
  if (remainder % V2_TX_SLOT_LEN !== 0) return null;
  const txCount = Math.min(remainder / V2_TX_SLOT_LEN, 2);

  const flags1 = f[20]; // strong-NC 0x08, NC power 0x20, camera-power 0x80
  const flags2 = f[21]; // auto-off (RX) 0x01, stereo 0x04
  const gainDial = (f[22] << 24) >> 24; // signed dB
  const flags3 = f[48]; // plug-free 0x02, clip limiter 0x10, safety track 0x40

  const txFlags = txCount > 0 ? f[V2_HEADER_LEN + 6] : null;
  const lowCutFlags = txCount > 0 ? f[V2_HEADER_LEN + 9] : null;

  const status = disconnectedStatus();
  status.connected = true;
  status.nc_enabled = (flags1 & 0x20) !== 0;
  status.gain_dial = gainDial;

  const connected = f[V2_TX_CONNECTED_OFFSET];
  status.tx = [0, 1].map((i) =>
    connected & (1 << i) ? (previous.tx[i] ? { ...previous.tx[i] } : emptyTx()) : null,
  );

  // Voice Tone, charging, and battery are read per slot, keyed by the slot's
  // own physical unit byte at +1.
  for (let pos = 0; pos < txCount; pos++) {
    const off = V2_HEADER_LEN + V2_TX_SLOT_LEN * pos;
    const i = f[off + 1] - 1;
    if (i < 0 || i > 1 || !status.tx[i]) continue;
    const tx = status.tx[i];
    const tone = f[off + 9];
    tx.voice_tone = tone & 0x80 ? "bright" : tone & 0x40 ? "rich" : "standard";
    const battery = f[off + 7];
    tx.charging = (battery & 0x02) !== 0;
    tx.battery = (battery >> 2) & 0x07;
  }
  status.rx = previous.rx ? { ...previous.rx } : { serial: null, firmware: null };

  const s = status.settings;
  s["noise-cancel"] = bit(flags1 & 0x08, "strong", "basic");
  s["noise-cancel-power"] = onOff(flags1 & 0x20);
  s["camera-power"] = onOff(flags1 & 0x80);
  s["auto-off-15m"] = onOff(flags2 & 0x01);
  s["stereo"] = bit(flags2 & 0x04, "stereo", "mono");
  s["plug-free"] = onOff(flags3 & 0x02);
  s["clip-limiter"] = onOff(flags3 & 0x10);
  s["safety-track"] = onOff(flags3 & 0x40);
  if (txFlags !== null) {
    s["mic-leds"] = bit(txFlags & 0x02, "off", "on");
    s["tx-auto-off-15m"] = onOff(txFlags & 0x10);
    s["noise-cancel-button"] = onOff(txFlags & 0x80);
  }
  if (lowCutFlags !== null) s["low-cut"] = onOff(lowCutFlags & 0x20);
  return status;
}

// ---- v2 identity / level pushes ----------------------------------------

const RECORDS_START = 14;
const RECORD_HEADER_LEN = 6;

function decodeV2Records(previous, f) {
  if (f.length < RECORDS_START + 2) return null;
  const end = f.length - 2; // exclude CRC
  const status = cloneStatus(previous);
  let matched = false;
  let i = RECORDS_START;

  const txSlot = (idx) => (status.tx[idx] ??= emptyTx());

  while (i + RECORD_HEADER_LEN <= end) {
    const tag = f[i];
    const index = f[i + 1];
    const length = f[i + 5];
    const dataStart = i + RECORD_HEADER_LEN;
    const dataEnd = dataStart + length;
    if (dataEnd > end) break;
    const data = f.slice(dataStart, dataEnd);

    if (tag === 0x01 && data.length > 4) {
      // Firmware, most-significant component last; then the ASCII serial.
      const fw = firmware(data[3], data[2], data[1], data[0]);
      const serial = readAscii(data.slice(4));
      if (index === 0) {
        status.rx = { ...(status.rx ?? {}), serial, firmware: fw };
      } else if (index === 1 || index === 2) {
        Object.assign(txSlot(index - 1), { serial, firmware: fw });
      }
      matched = true;
    } else if (tag === 0x05 && data.length === 1 && (index === 1 || index === 2)) {
      txSlot(index - 1).level = data[0];
      matched = true;
    } else if (tag === 0x06 && (index === 1 || index === 2)) {
      txSlot(index - 1).product_name = readAscii(data);
      matched = true;
    }
    i = dataEnd;
  }
  return matched ? status : null;
}

function decodeV2(previous, f) {
  return decodeV2Status(previous, f) ?? decodeV2Records(previous, f);
}

// ---- model --------------------------------------------------------------

export const MicMini = {
  id: MODEL_ID,
  name: "DJI Mic Mini",
  pictogramKey: "mic-mini",
  usbIds: [[0x2ca3, 0x4011]],
  interface: 6,
  bulkIn: 0x86,
  bulkOut: 0x06,
  settings: SETTINGS,

  /**
   * Build a command packet setting `settingId` to `value`, or `null` if the
   * setting/value is unknown, doesn't exist in `dialect`, or is TX-targeted
   * without a `tx` slot (0-based).
   */
  buildCommand(seq, dialect, settingId, value, tx = null) {
    const s = SETTINGS.find((x) => x.id === settingId);
    const opt = s?.options.find((o) => o.value === value);
    if (!opt) return null;
    if (dialect === Dialect.V1) {
      if (s.v1_command == null) return null;
      return buildV1Command(seq, s.v1_command, opt.wire);
    }
    let target;
    if (s.v2_target === "tx") {
      if (tx == null || tx < 0 || tx > 1) return null;
      target = tx + 1;
    } else {
      target = s.v2_target.fixed;
    }
    return buildV2Command(seq, target, s.v2_command, opt.wire);
  },

  /** Decode a device→host frame, or `null` if it isn't one this model understands. */
  decode(previous, f) {
    const dialect = heartbeatDialect(f);
    if (dialect === null) return null;
    const status = dialect === Dialect.V1 ? decodeV1(f) : decodeV2(previous, f);
    if (!status) return null;
    status.protocol_version = dialect;
    return status;
  },
};

export const MODELS = [MicMini];

export function modelForUsb(vendorId, productId) {
  return MODELS.find((m) => m.usbIds.some(([v, p]) => v === vendorId && p === productId)) ?? null;
}
