// DUML packet framing — a JavaScript port of crates/protocol/src/packet.rs.
//
// Every packet is 0x55, a total-length byte, a body, and a two-byte CRC. This
// module extracts whole frames from a byte stream and builds outgoing command
// packets. Byte arrays are plain `number[]`s throughout.

import * as crc from "./crc.js";

export const SOF = 0x55;
export const V1_COMMAND_LEN = 19;
export const V2_COMMAND_LEN = 22;

/** Protocol dialects: v1 firmware (19-byte commands) or v2 (22-byte, target-addressed). */
export const Dialect = Object.freeze({ V1: 1, V2: 2 });

const CRC_PARAMS = {
  [Dialect.V1]: [crc.V1_INIT, crc.V1_RESIDUE],
  [Dialect.V2]: [crc.V2_INIT, crc.V2_RESIDUE],
};

/**
 * Detect a heartbeat frame's dialect from its marker byte (offset 11):
 * 0x00 on v1 firmware, 0x03 on v2. `null` for anything that isn't a heartbeat.
 */
export function heartbeatDialect(f) {
  if (f.length < 12 || f[8] !== 0x00 || f[9] !== 0x5b || f[10] !== 0x03) return null;
  if (f[11] === 0x00) return Dialect.V1;
  if (f[11] === 0x03) return Dialect.V2;
  return null;
}

/** Classify a frame by its ACK-flag byte (offset 8). */
export function frameKind(f) {
  switch (f[8]) {
    case 0x40:
      return "command";
    case 0x80:
      return "ack";
    case 0x00:
      return "heartbeat";
    default:
      return "other";
  }
}

const VERSION = 0x04;
const MIN_FRAME = 4;
// The v2 identity push listing receiver + two transmitters is 178 bytes.
const MAX_FRAME = 256;

/**
 * Drain and return the next complete frame from `buf` (mutated in place), or
 * `null` when no complete frame is buffered yet. Bytes that can't begin a
 * valid frame are discarded to resync; a partial frame is kept.
 */
export function takeFrame(buf) {
  for (;;) {
    let start = -1;
    for (let i = 0; i < buf.length; i++) {
      if (buf[i] !== SOF) continue;
      if (i + 2 >= buf.length) {
        // Not enough bytes to validate yet — keep this candidate.
        buf.splice(0, i);
        return null;
      }
      if (buf[i + 2] === VERSION) {
        start = i;
        break;
      }
    }

    if (start === -1) {
      // Keep a lone trailing 0x55 whose version byte may still be coming.
      if (buf.length && buf[buf.length - 1] === SOF) buf.splice(0, buf.length - 1);
      else buf.length = 0;
      return null;
    }

    buf.splice(0, start);
    const len = buf[1];
    if (len < MIN_FRAME || len > MAX_FRAME) {
      buf.shift(); // implausible length — skip and resync
      continue;
    }
    if (buf.length < len) return null;
    return buf.splice(0, len);
  }
}

/** Build a 19-byte v1 setting command packet. */
export function buildV1Command(seq, command, value) {
  const body = [
    SOF,
    V1_COMMAND_LEN,
    0x04, // protocol version
    0x03, // header CRC-8 for a 19-byte frame
    0x02, // command set: audio subsystem
    0x5a, // attribute flags
    seq & 0xff, // sequence, little-endian
    (seq >> 8) & 0xff,
    0x40, // ACK requested
    0x5b,
    0x01,
    0x00,
    (command >> 8) & 0xff, // command id, big-endian
    command & 0xff,
    0x00,
    0x01, // payload length
    value,
  ];
  return crc.append(body, ...CRC_PARAMS[Dialect.V1]);
}

/**
 * Build a 22-byte v2 setting command packet. `target` is 0x0000 for the
 * receiver, 0xffff to broadcast to every transmitter, or 1/2 for one TX.
 */
export function buildV2Command(seq, target, command, value) {
  const body = [
    SOF,
    V2_COMMAND_LEN,
    0x04, // protocol version
    0xfc, // header CRC-8 for a 22-byte frame
    0x02, // command set: audio subsystem
    0x5a, // attribute flags
    seq & 0xff, // sequence, little-endian
    (seq >> 8) & 0xff,
    0x40, // ACK requested
    0x5b,
    0x01,
    0x02, // v2/target-addressed command sub-type
    target & 0xff, // target unit, little-endian
    (target >> 8) & 0xff,
    0x00,
    0x00,
    command & 0xff, // command id, little-endian
    (command >> 8) & 0xff,
    0x01, // payload length
    value,
  ];
  return crc.append(body, ...CRC_PARAMS[Dialect.V2]);
}
