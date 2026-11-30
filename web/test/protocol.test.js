// Ports of the Rust protocol tests (crates/protocol), run with `node --test`.
import { test } from "node:test";
import assert from "node:assert/strict";

import * as crc from "../src/protocol/crc.js";
import {
  Dialect,
  buildV1Command,
  buildV2Command,
  frameKind,
  heartbeatDialect,
  takeFrame,
  V1_COMMAND_LEN,
  V2_COMMAND_LEN,
} from "../src/protocol/packet.js";
import { MicMini, disconnectedStatus } from "../src/protocol/micMini.js";

const hex = (h) => h.match(/../g).map((b) => parseInt(b, 16));
const v2 = (h) => crc.append(hex(h), crc.V2_INIT, crc.V2_RESIDUE);
const fresh = () => disconnectedStatus();
const decode = (prev, f) => MicMini.decode(prev, f);

// ---- crc ----

test("appended packet has valid residue", () => {
  const p = crc.append([0x55, 0x13, 0x04, 0x03, 0x02, 0x5a], crc.V1_INIT, crc.V1_RESIDUE);
  assert.ok(crc.verify(p, crc.V1_INIT, crc.V1_RESIDUE));
});

test("matches documented v1 and v2 command CRCs", () => {
  const v1 = hex("55130403025a0100405b0100031d00010191fb");
  assert.ok(crc.verify(v1, crc.V1_INIT, crc.V1_RESIDUE));
  assert.deepEqual(crc.crcBytes(v1.slice(0, -2), crc.V1_INIT, crc.V1_RESIDUE), [0x91, 0xfb]);
  const p2 = hex("551604fc025a40b6405b0102ffff000037000100dde2");
  assert.ok(crc.verify(p2, crc.V2_INIT, crc.V2_RESIDUE));
  assert.deepEqual(crc.crcBytes(p2.slice(0, -2), crc.V2_INIT, crc.V2_RESIDUE), [0xdd, 0xe2]);
});

// ---- packet ----

test("builds documented v1 NC strong command", () => {
  assert.deepEqual(buildV1Command(1, 0x031d, 0x01), hex("55130403025a0100405b0100031d00010191fb"));
  assert.equal(frameKind(buildV1Command(1, 0x031d, 0x01)), "command");
});

test("builds documented v2 NC basic command", () => {
  assert.deepEqual(
    buildV2Command(0xb640, 0xffff, 0x0037, 0x00),
    hex("551604fc025a40b6405b0102ffff000037000100dde2"),
  );
});

test("extracts frame and resyncs past junk", () => {
  const cmd = buildV1Command(7, 0x0303, 0x01);
  const buf = [0xaa, 0xbb, ...cmd, 0x55];
  assert.deepEqual(takeFrame(buf), cmd);
  assert.deepEqual(buf, [0x55]);
  assert.equal(takeFrame(buf), null);
});

test("skips start marker inside payload", () => {
  const cmd = buildV1Command(3, 0x031d, 0x01);
  const buf = [0x55, 0x30, 0x31, 0x34, 0x51, ...cmd];
  assert.deepEqual(takeFrame(buf), cmd);
  assert.equal(buf.length, 0);
});

test("detects dialect from heartbeat marker", () => {
  assert.equal(heartbeatDialect([0x55, 0x38, 4, 0xe1, 0x5a, 2, 0, 0, 0, 0x5b, 3, 0]), Dialect.V1);
  assert.equal(heartbeatDialect([0x55, 0x36, 4, 0x3d, 0x5a, 2, 0, 0, 0, 0x5b, 3, 3]), Dialect.V2);
  assert.equal(heartbeatDialect(buildV1Command(1, 0x031d, 0x01)), null);
});

// ---- fixtures ----

const sample2txV1 = () =>
  crc.append(
    hex(
      "555404f65a020e79005b03004700" + // header
        "b0253800010100380e4242424242424242424242424242" + // TX1 "BBBBBBBBBBBBBB"
        "b0253800010100380e4343434343434343434343434343" + // TX2 "CCCCCCCCCCCCCC"
        "3220010100380e414141414141414141414141414100", // RX "AAAAAAAAAAAAAA"
    ),
    crc.V1_INIT,
    crc.V1_RESIDUE,
  );

const V2_2TX =
  "557604a65a020000005b0303660003000000002028310c00000000000000" +
  "0000000000000000000000000000030000001c00000002010000001ab825" +
  "04010078000000000000000000000000000000000000000002020000001a" +
  "b825040100780000000000000000000000000000000000000000";
const sample2txV2 = () => v2(V2_2TX);

const IDENTITY_RX =
  "5546048b5a020000005b0303360001000000001200110302444444444444444444" +
  "444444444404000000000630303030303006000000000c444a49204d6963204d69" +
  "6e69";
const IDENTITY_RX_TX =
  "557c04415a020000005b03036c0001000000001200110302444444444444444444" +
  "444444444404000000000630303030303006000000000c444a49204d6963204d69" +
  "6e6901010000001200110302454545454545454545454545454504010000000630" +
  "303030303006010000000c444a49204d6963204d696e69";
const IDENTITY_RX_2TX =
  "55b204295a020000005b0303a20001000000001200110302444444444444444444" +
  "444444444404000000000630303030303006000000000c444a49204d6963204d69" +
  "6e6901010000001200110302454545454545454545454545454504010000000630" +
  "303030303006010000000c444a49204d6963204d696e6901020000001200110302" +
  "464646464646464646464646464604020000000630303030303006020000000c44" +
  "4a49204d6963204d696e69";
const LEVEL_2TX = "551e048a5a020000005b03030e000501000000013005020000000130";
const TX2_ONLY =
  "555604a65a020000005b0303460003000000002028310c000000000000000000000000000000000000000000020000001c00000002020000001ab825040100780000000000000000000000000000000000000000";
const TX1_ONLY =
  "555604a65a020000005b0303460003000000002028310c000000000000000000000000000000000000000000010000001c00000002010000001ab825040100780000000000000000000000000000000000000000";

// ---- decoding ----

test("decodes two-TX v1 heartbeat", () => {
  const st = decode(fresh(), sample2txV1());
  assert.ok(st.connected);
  assert.equal(st.protocol_version, 1);
  assert.equal(st.tx[0].serial, "BBBBBBBBBBBBBB");
  assert.equal(st.tx[0].firmware, "01.01.00.56");
  assert.equal(st.tx[1].serial, "CCCCCCCCCCCCCC");
  assert.equal(st.rx.serial, "AAAAAAAAAAAAAA");
  assert.equal(st.settings["noise-cancel"], "strong");
  assert.equal(st.settings["low-cut"], "off");
  assert.ok(st.nc_enabled);
  assert.equal(st.settings["noise-cancel-power"], "on");
  assert.equal(st.settings["auto-off-15m"], "on");
  assert.equal(st.settings["stereo"], "mono");
  assert.equal(st.settings["clip-limiter"], "on");
  assert.equal(st.settings["safety-track"], "off");
  assert.equal(st.settings["plug-free"], "off");
});

test("decodes two-TX v2 heartbeat", () => {
  const st = decode(fresh(), sample2txV2());
  assert.equal(st.protocol_version, 2);
  assert.ok(st.tx[0] && st.tx[1]);
  assert.equal(st.tx[0].serial, null);
  assert.equal(st.rx.serial, null);
  const s = st.settings;
  assert.equal(s["noise-cancel"], "strong");
  assert.equal(s["noise-cancel-power"], "on");
  assert.equal(s["camera-power"], "off");
  assert.equal(s["auto-off-15m"], "on");
  assert.equal(s["stereo"], "mono");
  assert.equal(st.gain_dial, 12);
  assert.equal(s["plug-free"], "off");
  assert.equal(s["clip-limiter"], "on");
  assert.equal(s["safety-track"], "off");
  assert.equal(s["mic-leds"], "on");
  assert.equal(s["tx-auto-off-15m"], "on");
  assert.equal(s["noise-cancel-button"], "on");
  assert.equal(s["low-cut"], "off");
  assert.equal(st.tx[0].voice_tone, "standard");
  assert.equal(st.tx[1].voice_tone, "standard");
});

test("decodes negative gain dial", () => {
  const st = decode(fresh(), v2(V2_2TX.replace("2028310c", "202831f4")));
  assert.equal(st.gain_dial, -12);
});

test("decodes voice tone independently per TX", () => {
  const h =
    "557604a65a020000005b0303660003000000002028310c000000000000000000000000000000000000000000030000001c00000002010000001ab82504410078000000000000000000000000000000000000000002020000001ab825048100780000000000000000000000000000000000000000";
  const st = decode(fresh(), v2(h));
  assert.equal(st.tx[0].voice_tone, "rich");
  assert.equal(st.tx[1].voice_tone, "bright");
});

const tx2Battery = (b) =>
  v2(
    "557604a65a020000005b0303660003000000002028310c000000000000000000000000000000000000000000030000001c" +
      "00000002010000001ab82504010078000000000000000000000000000000000000000002020000001ab8" +
      b.toString(16).padStart(2, "0") +
      "040100780000000000000000000000000000000000000000",
  );

test("decodes charging and battery independently per TX", () => {
  let st = decode(fresh(), tx2Battery(0x27));
  assert.equal(st.tx[0].charging, false);
  assert.equal(st.tx[1].charging, true);
  st = decode(fresh(), tx2Battery(0x39));
  assert.equal(st.tx[0].battery, 1);
  assert.equal(st.tx[1].battery, 6);
  assert.equal(decode(fresh(), tx2Battery(0x31)).tx[1].battery, 4);
  assert.equal(decode(fresh(), tx2Battery(0x3d)).tx[1].battery, 7);
  assert.equal(decode(fresh(), tx2Battery(0x21)).tx[1].battery, 0);
});

test("decodes v2 identity pushes", () => {
  let st = decode(fresh(), v2(IDENTITY_RX));
  assert.equal(st.rx.serial, "DDDDDDDDDDDDDD");
  assert.equal(st.rx.firmware, "02.03.17.00");

  st = decode(fresh(), v2(IDENTITY_RX_TX));
  assert.equal(st.tx[0].serial, "EEEEEEEEEEEEEE");
  assert.equal(st.tx[0].firmware, "02.03.17.00");
  assert.equal(st.tx[0].product_name, "DJI Mic Mini");

  st = decode(fresh(), v2(IDENTITY_RX_2TX));
  assert.equal(st.tx[1].serial, "FFFFFFFFFFFFFF");
  assert.equal(st.tx[1].product_name, "DJI Mic Mini");
});

test("decodes variable-length product name", () => {
  const h =
    "557e040000000000005b0303000001000000001200110302444444444444444444444444444404000000000637626165386606000000000c444a49204d6963204d696e69010100000012000b0302454545454545454545454545454504010000000661376330313206010000000e444a49204d6963204d696e692032";
  assert.equal(decode(fresh(), v2(h)).tx[0].product_name, "DJI Mic Mini 2");
});

test("takeFrame does not drop the 178-byte identity push", () => {
  const buf = v2(IDENTITY_RX_2TX);
  assert.equal(takeFrame(buf).length, 178);
  assert.equal(buf.length, 0);
});

test("decodes v2 level push and carries identity forward", () => {
  const afterId = decode(fresh(), v2(IDENTITY_RX_TX));
  const withLevel = decode(afterId, v2(LEVEL_2TX));
  assert.equal(withLevel.tx[0].level, 0x30);
  assert.equal(withLevel.tx[1].level, 0x30);
  const st = decode(withLevel, sample2txV2());
  assert.equal(st.rx.serial, "DDDDDDDDDDDDDD");
  assert.equal(st.rx.firmware, "02.03.17.00");
  assert.equal(st.tx[0].serial, "EEEEEEEEEEEEEE");
  assert.equal(st.tx[0].level, 0x30);
  assert.equal(st.settings["noise-cancel"], "strong");
});

test("solo TX status pushes land by physical unit", () => {
  const a = decode(fresh(), v2(TX1_ONLY));
  assert.ok(a.tx[0] && !a.tx[1]);
  const b = decode(fresh(), v2(TX2_ONLY));
  assert.ok(!b.tx[0] && b.tx[1]);
});

test("TX1 disconnecting resolves on the next frame", () => {
  const both = decode(decode(fresh(), v2(IDENTITY_RX_2TX)), sample2txV2());
  const after = decode(both, v2(TX2_ONLY));
  assert.equal(after.tx[0], null);
  assert.equal(after.tx[1].serial, "FFFFFFFFFFFFFF");
});

test("TX shows connected before its slot appears", () => {
  const h =
    "553604a65a020000005b0303260003000000002028310c000000000000000000000000000000000000000000020000001c000000";
  const st = decode(fresh(), v2(h));
  assert.equal(st.tx[0], null);
  assert.equal(st.tx[1].serial, null);
});

test("decode does not mutate the previous status", () => {
  const afterId = decode(fresh(), v2(IDENTITY_RX_TX));
  const snapshot = JSON.stringify(afterId);
  decode(afterId, v2(LEVEL_2TX));
  decode(afterId, sample2txV2());
  assert.equal(JSON.stringify(afterId), snapshot);
});

// ---- commands ----

test("builds commands from setting slugs", () => {
  const p1 = MicMini.buildCommand(1, Dialect.V1, "noise-cancel", "strong");
  assert.equal(p1.length, V1_COMMAND_LEN);
  assert.equal(p1[16], 0x01);
  assert.equal(MicMini.buildCommand(1, Dialect.V1, "bogus", "x"), null);
  assert.equal(MicMini.buildCommand(1, Dialect.V1, "stereo", "maybe"), null);
  const p2 = MicMini.buildCommand(1, Dialect.V2, "noise-cancel", "strong");
  assert.equal(p2.length, V2_COMMAND_LEN);
  assert.equal(p2[19], 0x01);
});

test("v2-only setting has no v1 command", () => {
  assert.equal(MicMini.buildCommand(1, Dialect.V1, "noise-cancel-power", "on"), null);
  assert.ok(MicMini.buildCommand(1, Dialect.V2, "noise-cancel-power", "on"));
});

test("voice tone targets a specific TX", () => {
  assert.equal(MicMini.buildCommand(1, Dialect.V2, "voice-tone", "rich"), null);
  const a = MicMini.buildCommand(1, Dialect.V2, "voice-tone", "rich", 0);
  assert.deepEqual([a[12], a[13], a[19]], [0x01, 0x00, 0x01]);
  const b = MicMini.buildCommand(1, Dialect.V2, "voice-tone", "bright", 1);
  assert.deepEqual([b[12], b[19]], [0x02, 0x02]);
  assert.equal(MicMini.buildCommand(1, Dialect.V1, "voice-tone", "rich", 0), null);
});
