import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigBlob, UnsupportedConfigError } from '../js/vesc/config.js';
import { LAYOUTS } from '../js/vesc/layouts.js';
import { VescClient } from '../js/vesc/client.js';
import { DemoTransport } from '../js/transport/demo.js';
import { ROBOTS } from '../js/profiles.js';
import { runSettingsOnly, detectMotor, hallsFound, preparePpmReading, writeDriveSettings, SetupError } from '../js/setup.js';

const blank = (ver, kind) => {
  const l = LAYOUTS[ver][kind];
  const b = new Uint8Array(l.size);
  new DataView(b.buffer).setUint32(0, l.signature);
  return b;
};

test('every layout is contiguous and matches its declared size', () => {
  const sz = { u8: 1, i8: 1, u16: 2, i16: 2, u32: 4, i32: 4, f32a: 4, f16: 2 };
  for (const [ver, l] of Object.entries(LAYOUTS)) {
    for (const kind of ['mcconf', 'appconf']) {
      let off = 4;
      for (const [name, type, o] of l[kind].fields) {
        assert.equal(o, off, `${ver} ${kind} ${name}`);
        off += sz[type];
      }
      assert.equal(off, l[kind].size, `${ver} ${kind} size`);
    }
  }
});

test('changing one field changes only its bytes', () => {
  for (const ver of Object.keys(LAYOUTS)) {
    const orig = blank(ver, 'appconf').map((b, i) => (i < 4 ? b : (i * 37) & 0xff));
    const c = new ConfigBlob('appconf', orig);
    c.set('app_ppm_conf.ramp_time_pos', 1.2);
    const [, , off] = c.layout.fields.find((f) => f[0] === 'app_ppm_conf.ramp_time_pos');
    for (let i = 0; i < orig.length; i++) {
      if (i < off || i >= off + 4) assert.equal(c.bytes[i], orig[i], `${ver} byte ${i}`);
    }
    assert.ok(Math.abs(c.get('app_ppm_conf.ramp_time_pos') - 1.2) < 1e-6);
  }
});

test('float32_auto matches VESC encoding of 45 and -45', () => {
  const c = new ConfigBlob('mcconf', blank('5.02', 'mcconf'));
  c.set('l_current_max', 45);
  const off = c.layout.fields.find((f) => f[0] === 'l_current_max')[2];
  assert.deepEqual([...c.bytes.subarray(off, off + 4)], [0x42, 0x34, 0x00, 0x00]);
});

test('unknown signature or size is refused', () => {
  const b = blank('6.06', 'mcconf');
  b[0] ^= 0xff;
  assert.throws(() => new ConfigBlob('mcconf', b), UnsupportedConfigError);
  assert.throws(() => new ConfigBlob('mcconf', blank('6.06', 'mcconf').subarray(0, 100)), UnsupportedConfigError);
});

const role = (k, robot = 'plow') => ROBOTS.find((r) => r.id === robot).roles[k];
const quiet = { step() {}, log() {} };
const demo = async (opts = '') => {
  const t = new DemoTransport({ options: new URLSearchParams('fast&' + opts) });
  await t.connect();
  return { t, c: new VescClient(t) };
};

for (const fw of Object.keys(LAYOUTS)) {
  test(`actuator profile on ${fw}: DC + PPM duty, ramps untouched`, async () => {
    const { t, c } = await demo(`fw=${fw}`);
    const rampsBefore = [t.app.get('app_ppm_conf.ramp_time_pos'), t.app.get('app_ppm_conf.ramp_time_neg')];
    const currentBefore = t.mc.get('l_current_max');
    const { mc, app } = await runSettingsOnly(c, role('actuator'), quiet);
    assert.equal(mc.get('motor_type'), 1);
    assert.equal(app.get('app_to_use'), 1);
    assert.equal(app.get('app_ppm_conf.ctrl_type'), 4);
    assert.equal(app.get('uavcan_raw_mode'), 2);
    assert.deepEqual([app.get('app_ppm_conf.ramp_time_pos'), app.get('app_ppm_conf.ramp_time_neg')], rampsBefore);
    assert.equal(mc.get('l_current_max'), currentBefore);
  });
}

test('drive profile: detection → halls → settings written last', async () => {
  const { t, c } = await demo('fw=6.05');
  const fw = await c.getFirmwareVersion();
  const mc = await detectMotor(c, role('drive'), fw, () => {});
  assert.ok(hallsFound(mc));
  assert.equal(mc.get('l_current_max'), 87.5); // detection's own limit…
  await preparePpmReading(c, () => {});
  assert.equal(t.app.get('app_ppm_conf.ctrl_type'), 0); // stick can't drive during calibration
  const res = await writeDriveSettings(c, role('drive'), { invert: true, pulses: { min: 1.02, center: 1.5, max: 1.98 } }, quiet);
  assert.equal(res.mc.get('l_current_max'), 45); // …overwritten at the end
  assert.equal(res.mc.get('l_current_min'), -45);
  assert.equal(res.mc.get('m_invert_direction'), 1);
  assert.equal(res.mc.get('motor_type'), 2);
  assert.ok(Math.abs(res.mc.get('foc_motor_r') - 0.032) < 1e-6); // detected values kept
  assert.ok(Math.abs(res.app.get('app_ppm_conf.ramp_time_pos') - 1.2) < 1e-6);
  assert.ok(Math.abs(res.app.get('app_ppm_conf.ramp_time_neg') - 0.8) < 1e-6);
  assert.ok(Math.abs(res.app.get('app_ppm_conf.pulse_center') - 1.5) < 1e-6);
  assert.equal(res.app.get('app_ppm_conf.ctrl_type'), 4);
});

test('drive profile: missing halls is reported', async () => {
  const { c } = await demo('fw=5.02&nohall');
  const mc = await detectMotor(c, role('drive'), await c.getFirmwareVersion(), () => {});
  assert.equal(hallsFound(mc), false);
});

test('5.02 gets the halved power-loss value like VESC Tool sends', async () => {
  const { c } = await demo('fw=5.02');
  let sent;
  const orig = c.detectApplyAllFoc.bind(c);
  c.detectApplyAllFoc = (a) => { sent = a; return orig(a); };
  await detectMotor(c, role('drive'), await c.getFirmwareVersion(), () => {});
  assert.equal(sent.maxPowerLoss, 200);
  assert.equal(sent.detectCan, false);
});

test('read-back mismatch is caught', async () => {
  const { t, c } = await demo('fw=6.06');
  const origSet = t._handle.bind(t);
  t._handle = (p) => (p[0] === 13 ? t._send([13]) : origSet(p)); // ack but don't store
  await assert.rejects(runSettingsOnly(c, role('actuator'), quiet), SetupError);
});

test('Cow drive: FOC 60/-60, UART + UAVCAN duty, ramps and PPM untouched', async () => {
  const { t, c } = await demo('fw=6.06');
  const before = t.app.toObject();
  const fw = await c.getFirmwareVersion();
  const mc = await detectMotor(c, role('drive', 'cow-cutter'), fw, () => {});
  assert.ok(hallsFound(mc));
  const res = await writeDriveSettings(c, role('drive', 'cow-cutter'), { invert: false, pulses: null }, quiet);
  assert.equal(res.mc.get('motor_type'), 2);
  assert.equal(res.mc.get('l_current_max'), 60);
  assert.equal(res.mc.get('l_current_min'), -60);
  assert.equal(res.app.get('app_to_use'), 3);
  assert.equal(res.app.get('uavcan_raw_mode'), 2);
  for (const k of ['app_ppm_conf.ramp_time_pos', 'app_ppm_conf.ramp_time_neg', 'app_ppm_conf.ctrl_type', 'app_ppm_conf.pulse_center']) {
    assert.equal(res.app.get(k), before[k], k);
  }
});

test('Cow turn: DC + UART + UAVCAN duty, currents untouched', async () => {
  const { t, c } = await demo('fw=5.02');
  const cur = t.mc.get('l_current_max');
  const { mc, app } = await runSettingsOnly(c, role('turn', 'cow-cutter'), quiet);
  assert.equal(mc.get('motor_type'), 1);
  assert.equal(mc.get('l_current_max'), cur);
  assert.equal(app.get('app_to_use'), 3);
  assert.equal(app.get('uavcan_raw_mode'), 2);
});

test('Cow Horse: drive only, 65 A / -70 A, UART', async () => {
  const horse = ROBOTS.find((r) => r.id === 'cow-horse');
  assert.deepEqual(Object.keys(horse.roles), ['drive']);
  const { c } = await demo('fw=6.06');
  let sent;
  const orig = c.detectApplyAllFoc.bind(c);
  c.detectApplyAllFoc = (a) => { sent = a; return orig(a); };
  const mcAfter = await detectMotor(c, horse.roles.drive, await c.getFirmwareVersion(), () => {});
  // VESC Tool "Medium Inrunner (~750 g)" preset
  assert.deepEqual([sent.maxPowerLoss, sent.openloopErpm, sent.sensorlessErpm, sent.detectCan], [140, 1400, 4000, false]);
  assert.equal(mcAfter.get('si_motor_poles'), 4);
  const res = await writeDriveSettings(c, horse.roles.drive, { invert: false, pulses: null }, quiet);
  assert.equal(res.mc.get('l_current_max'), 65);
  assert.equal(res.mc.get('l_current_min'), -70);
  assert.equal(res.mc.get('motor_type'), 2);
  assert.equal(res.app.get('app_to_use'), 3);
  assert.equal(res.app.get('uavcan_raw_mode'), 2);
});
