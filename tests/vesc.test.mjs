// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc16, encodePacket, PacketDecoder } from '../js/vesc/packet.js';
import { parseFwVersion, COMM } from '../js/vesc/commands.js';
import { VescClient } from '../js/vesc/client.js';
import { DemoTransport } from '../js/transport/demo.js';

test('crc16 matches CRC-16/XMODEM check value', () => {
  assert.equal(crc16(new TextEncoder().encode('123456789')), 0x31c3);
});

test('COMM_FW_VERSION request is the well-known 6-byte frame', () => {
  // VESC Tool sends exactly 02 01 00 00 00 03 for a firmware version request.
  assert.deepEqual([...encodePacket(Uint8Array.of(0))], [0x02, 0x01, 0x00, 0x00, 0x00, 0x03]);
});

test('long packets use the 0x03 header', () => {
  const p = encodePacket(new Uint8Array(300).fill(7));
  assert.equal(p[0], 0x03);
  assert.equal((p[1] << 8) | p[2], 300);
  assert.equal(p.length, 300 + 6);
});

test('decoder reassembles chunks, skips garbage and bad CRCs', () => {
  const got = [];
  const d = new PacketDecoder((p) => got.push([...p]));
  const a = encodePacket(Uint8Array.of(1, 2, 3));
  const b = encodePacket(new Uint8Array(400).fill(9));
  const bad = encodePacket(Uint8Array.of(5, 5));
  bad[3] ^= 0xff; // corrupt payload
  const stream = Uint8Array.from([0xff, 0x00, ...a, ...bad, ...b]);
  for (let i = 0; i < stream.length; i += 7) d.push(stream.slice(i, i + 7));
  assert.equal(got.length, 2);
  assert.deepEqual(got[0], [1, 2, 3]);
  assert.equal(got[1].length, 400);
});

test('parses a 5.02-style firmware reply', () => {
  const body = [COMM.FW_VERSION, 5, 2, ...new TextEncoder().encode('410'), 0,
    ...Array(12).fill(0xab), 0, 0, 0, 0];
  const fw = parseFwVersion(Uint8Array.from(body));
  assert.equal(fw.version, '5.02');
  assert.equal(fw.hwName, '410');
  assert.equal(fw.uuid, 'AB'.repeat(12));
  assert.equal(fw.hwType, 'VESC');
  assert.equal(fw.known, true);
});

test('parses a 6.x-style firmware reply with trailing fields', () => {
  const enc = (s) => [...new TextEncoder().encode(s), 0];
  const body = [COMM.FW_VERSION, 6, 5, ...enc('AESC V4'), ...Array(12).fill(1),
    1, 0, 0, 0, 1, 0, 0, 0, ...enc('custom'), 0xde, 0xad, 0xbe, 0xef];
  const fw = parseFwVersion(Uint8Array.from(body));
  assert.equal(fw.version, '6.05');
  assert.equal(fw.hwName, 'AESC V4');
  assert.equal(fw.fwName, 'custom');
  assert.equal(fw.known, true);
});

test('unknown firmware is flagged', () => {
  const fw = parseFwVersion(Uint8Array.of(0, 4, 1, 0x41, 0));
  assert.equal(fw.version, '4.01');
  assert.equal(fw.known, false);
});

test('client gets firmware version end-to-end through the demo transport', async () => {
  const t = new DemoTransport({ firmware: [6, 2], hwName: 'TEST' });
  await t.connect();
  const fw = await new VescClient(t).getFirmwareVersion();
  assert.equal(fw.version, '6.02');
  assert.equal(fw.hwName, 'TEST');
});
