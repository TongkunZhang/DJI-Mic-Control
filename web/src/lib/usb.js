// WebUSB transport and multi-device manager — the browser counterpart of
// crates/device. Each opened receiver runs its own read loop on the bulk-IN
// endpoint, decoding heartbeats into a status object; setting changes are
// written to bulk-OUT, serialized per device.

import { Dialect, takeFrame, heartbeatDialect } from "../protocol/packet.js";
import { MODELS, modelForUsb, disconnectedStatus } from "../protocol/micMini.js";

/** A device is "connected" only if a heartbeat arrived within this window. */
const LIVE_WINDOW_MS = 1500;

export const supported = typeof navigator !== "undefined" && "usb" in navigator;

/** The host OS, as the setup help needs to distinguish it. */
export function currentOs() {
  const p = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();
  if (p.includes("mac")) return "macos";
  if (p.includes("win")) return "windows";
  if (p.includes("linux") || p.includes("x11") || p.includes("cros")) return "linux";
  return "other";
}

/** Classify an open/claim failure so the UI can show the right fix. */
function classifyError(e) {
  const msg = String(e?.message ?? e);
  if (e?.name === "SecurityError" || /access denied/i.test(msg)) return "access";
  if (/claim/i.test(msg)) return "busy";
  return "other";
}

const endpointNumber = (address) => address & 0x0f;

class Receiver {
  constructor(usb, model, id) {
    this.usb = usb;
    this.model = model;
    this.id = id;
    this.status = disconnectedStatus(model.id);
    this.lastSeen = 0;
    this.seq = 1;
    // Learned from the first heartbeat; v2 is the common case.
    this.dialect = Dialect.V2;
    this.alive = false;
    this.buf = [];
    this.queue = Promise.resolve();
  }

  get live() {
    return this.lastSeen !== 0 && Date.now() - this.lastSeen <= LIVE_WINDOW_MS;
  }

  async open() {
    const dev = this.usb;
    if (!dev.opened) await dev.open();
    if (dev.configuration === null) await dev.selectConfiguration(1);
    await dev.claimInterface(this.model.interface);
    this.alive = true;
    this.readLoop();
  }

  async readLoop() {
    const ep = endpointNumber(this.model.bulkIn);
    while (this.alive) {
      let result;
      try {
        result = await this.usb.transferIn(ep, 512);
      } catch {
        break; // unplugged, closed, or a fatal transfer error
      }
      if (result.status === "stall") {
        try {
          await this.usb.clearHalt("in", ep);
        } catch {
          break;
        }
        continue;
      }
      if (!result.data) continue;
      const bytes = new Uint8Array(result.data.buffer, result.data.byteOffset, result.data.byteLength);
      for (const b of bytes) this.buf.push(b);
      let frame;
      while ((frame = takeFrame(this.buf))) {
        const d = heartbeatDialect(frame);
        if (d !== null) this.dialect = d;
        const next = this.model.decode(this.status, frame);
        if (next) {
          this.status = next;
          this.lastSeen = Date.now();
        }
      }
    }
    this.alive = false;
  }

  /** Write one setting; resolves once the transfer completes. */
  set(settingId, value, tx) {
    const run = async () => {
      if (!this.alive) throw new Error("device disconnected");
      const pkt = this.model.buildCommand(this.seq, this.dialect, settingId, value, tx);
      if (!pkt) throw new Error(`unknown setting: ${settingId}`);
      this.seq = (this.seq + 1) & 0xffff;
      const r = await this.usb.transferOut(endpointNumber(this.model.bulkOut), Uint8Array.from(pkt));
      if (r.status !== "ok") throw new Error(`usb error: ${r.status}`);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  async close() {
    this.alive = false;
    try {
      await this.usb.releaseInterface(this.model.interface);
    } catch {
      /* already gone */
    }
    try {
      await this.usb.close();
    } catch {
      /* already gone */
    }
  }
}

/** Owns every opened receiver and mediates access from the UI. */
export class DeviceManager {
  constructor() {
    /** @type {Map<USBDevice, Receiver>} */
    this.receivers = new Map();
    /** Devices that are authorized but couldn't be opened: USBDevice -> {kind, message}. */
    this.failures = new Map();
    this.anon = 0;
  }

  /** Adopt every previously authorized device and watch for (un)plugging. */
  async init() {
    if (!supported) return;
    navigator.usb.addEventListener("connect", (e) => this.adopt(e.device));
    navigator.usb.addEventListener("disconnect", (e) => this.drop(e.device));
    for (const dev of await navigator.usb.getDevices()) await this.adopt(dev);
  }

  /** Show Chrome's device picker; resolves once the chosen device is opened. */
  async request() {
    const filters = MODELS.flatMap((m) => m.usbIds.map(([vendorId, productId]) => ({ vendorId, productId })));
    let dev;
    try {
      dev = await navigator.usb.requestDevice({ filters });
    } catch (e) {
      if (e?.name === "NotFoundError") return null; // picker dismissed
      throw e;
    }
    await this.adopt(dev);
    const failure = this.failures.get(dev);
    if (failure) throw Object.assign(new Error(failure.message), { kind: failure.kind });
    return this.receivers.get(dev)?.id ?? null;
  }

  /** Retry every authorized device that failed to open. */
  async retry() {
    for (const dev of [...this.failures.keys()]) await this.adopt(dev);
  }

  async adopt(dev) {
    const model = modelForUsb(dev.vendorId, dev.productId);
    if (!model || this.receivers.has(dev)) return;
    const id = dev.serialNumber || `usb-${++this.anon}`;
    const rx = new Receiver(dev, model, id);
    try {
      await rx.open();
      this.failures.delete(dev);
      this.receivers.set(dev, rx);
    } catch (e) {
      this.failures.set(dev, { kind: classifyError(e), message: String(e?.message ?? e) });
      try {
        if (dev.opened) await dev.close();
      } catch {
        /* ignore */
      }
    }
  }

  drop(dev) {
    this.failures.delete(dev);
    const rx = this.receivers.get(dev);
    if (!rx) return;
    rx.alive = false;
    this.receivers.delete(dev);
  }

  /** Forget a device: close it and revoke this site's permission for it. */
  async forget(id) {
    const entry = [...this.receivers.entries()].find(([, r]) => r.id === id);
    if (!entry) return;
    const [dev, rx] = entry;
    this.receivers.delete(dev);
    await rx.close();
    try {
      await dev.forget?.();
    } catch {
      /* not supported */
    }
  }

  get(id) {
    for (const r of this.receivers.values()) if (r.id === id) return r;
    return null;
  }

  probe() {
    const failures = [...this.failures.values()];
    return {
      os: currentOs(),
      present: this.receivers.size + failures.length,
      accessible: this.receivers.size,
      permission_issue: failures.some((f) => f.kind === "access"),
      busy: failures.some((f) => f.kind === "busy"),
      failure: failures[0]?.message ?? null,
    };
  }

  list() {
    return [...this.receivers.values()]
      .map((r) => ({
        id: r.id,
        model_id: r.model.id,
        model_name: r.model.name,
        pictogram_key: r.model.pictogramKey,
        connected: r.live,
        rx_serial: r.status.rx?.serial ?? null,
        tx: r.status.tx.map((t) => (t ? { battery: t.battery, charging: !!t.charging } : null)),
      }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }

  /** Everything the UI needs for one render, like the desktop app's `snapshot`. */
  snapshot(selected) {
    const devices = this.list();
    const id = selected ?? (devices.length === 1 ? devices[0].id : null);
    const r = id ? this.get(id) : null;
    return {
      os: currentOs(),
      probe: this.probe(),
      devices,
      status: r ? { ...r.status, connected: r.live } : null,
      settings: r ? r.model.settings : [],
    };
  }

  /** Apply `value` to `setting` on device `id` (`tx` only for per-TX settings). */
  async set(id, settingId, value, tx = null) {
    const r = this.get(id);
    if (!r) throw new Error(`device not found: ${id}`);
    const desc = r.model.settings.find((s) => s.id === settingId);
    if (!desc) throw new Error(`unknown setting: ${settingId}`);
    if (!desc.options.some((o) => o.value === value)) {
      throw new Error(`invalid value "${value}" for setting "${settingId}"`);
    }
    if (desc.v2_target === "tx" && tx == null) {
      throw new Error(`setting "${settingId}" must be targeted at a specific transmitter`);
    }
    if (desc.v2_target !== "tx" && tx != null) {
      throw new Error(`setting "${settingId}" does not target a specific transmitter`);
    }
    await r.set(settingId, value, tx);
  }
}

/** The Linux udev rule granting the browser non-root access. */
export function udevHelp() {
  const ids = MODELS.flatMap((m) => m.usbIds);
  const hex4 = (n) => n.toString(16).padStart(4, "0");
  const rule =
    "# DJI wireless microphones — non-root USB access\n" +
    "# Install to /etc/udev/rules.d/60-dji-mic.rules\n" +
    ids
      .map(
        ([v, p]) =>
          `SUBSYSTEM=="usb", ATTRS{idVendor}=="${hex4(v)}", ATTRS{idProduct}=="${hex4(p)}", MODE="0660", TAG+="uaccess"\n`,
      )
      .join("");
  return {
    file: "/etc/udev/rules.d/60-dji-mic.rules",
    rule,
    steps: [
      "Save the rule below to /etc/udev/rules.d/60-dji-mic.rules (needs sudo).",
      "Reload the rules: sudo udevadm control --reload-rules",
      "Re-trigger: sudo udevadm trigger",
      "Unplug and replug the receiver, then click Retry.",
    ],
  };
}
