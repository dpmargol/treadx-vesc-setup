// The steps of each profile. No UI in here: app.js drives the screens and
// calls these. Every write is followed by a read-back check.

import { FOC_SENSOR_MODE, APP_USE, PPM_CTRL, FAULTS } from './vesc/commands.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class SetupError extends Error {
  constructor(plain, detail) {
    super(plain);
    this.name = 'SetupError';
    this.detail = detail;
  }
}

// Write changes to one config and confirm by reading it back.
async function writeAndVerify(client, kind, changes, log) {
  const read = kind === 'mcconf' ? () => client.getMcconf() : () => client.getAppconf();
  const write = kind === 'mcconf' ? (b) => client.setMcconf(b) : (b) => client.setAppconf(b);
  const blob = await read();
  const changed = blob.apply(changes);
  for (const c of changed) log(`${kind}: ${c.name} ${round(c.before)} → ${round(c.after)}`);
  if (changed.length) await write(blob);
  else log(`${kind}: already correct, nothing to write`);
  const back = await read();
  const bad = back.mismatches(changes);
  if (bad.length) {
    throw new SetupError(
      "The controller didn't keep the new settings. Try again; if it keeps happening, contact TreadX.",
      `Read-back mismatch: ${bad.map((b) => `${b.name}=${b.actual} (wanted ${b.expected})`).join(', ')}`,
    );
  }
  return back;
}

// ---- Settings only (linear actuator, Cow turn motor) ------------------------
export async function runSettingsOnly(client, role, { step, log }) {
  step('Saving motor settings');
  const mc = await writeAndVerify(client, 'mcconf', role.mcconf, log);
  step('Saving app settings');
  const app = await writeAndVerify(client, 'appconf', role.appconf, log);
  step('Checked ✓');
  return { mc, app };
}

// ---- Drive motor ---------------------------------------------------------------
// Firmware before 5.03 (beta 53) doubles max power loss; VESC Tool halves it.
function hasPowerLossBug(fw) {
  if (fw.major < 5 || (fw.major === 5 && fw.minor < 3)) return true;
  return fw.major === 5 && fw.minor === 3 && fw.testVersion > 0 && fw.testVersion <= 52;
}

export async function detectMotor(client, role, fw, log) {
  const d = role.detection;
  // The wizard sets the pole count from the motor preset before detecting.
  await writeAndVerify(client, 'mcconf', { si_motor_poles: d.motorPoles }, log);

  await client.disableAppOutput(180000);
  await sleep(100);
  const maxPowerLoss = hasPowerLossBug(fw) ? d.maxPowerLoss / 2 : d.maxPowerLoss;
  log(`Detection: power loss ${maxPowerLoss} W, openloop ${d.openloopErpm} ERPM, sensorless ${d.sensorlessErpm} ERPM, CAN ${d.detectCan ? 'yes' : 'no'}`);

  let res;
  try {
    res = await client.detectApplyAllFoc({
      detectCan: d.detectCan,
      maxPowerLoss,
      openloopErpm: d.openloopErpm,
      sensorlessErpm: d.sensorlessErpm,
    });
  } finally {
    await client.disableAppOutput(0).catch(() => {});
  }
  log(`Detection result code: ${res}`);
  if (res < 0) throw new SetupError(detectionMessage(res), `Detection failed, code ${res}`);

  await sleep(300);
  const mc = await client.getMcconf();
  log(`After detection: sensors=${mc.get('foc_sensor_mode')}, current max=${round(mc.get('l_current_max'))} A, ` +
      `R=${round(mc.get('foc_motor_r') * 1000)} mΩ, flux=${round(mc.get('foc_motor_flux_linkage') * 1000)} mWb`);
  return mc;
}

export function hallsFound(mc) {
  return mc.get('foc_sensor_mode') === FOC_SENSOR_MODE.HALL;
}

function detectionMessage(code) {
  const generic = 'Check the three thick motor wires are connected firmly and the battery is charged, then try again.';
  if (code === -1) return `The controller has a fault and can't spin the motor. ${generic}`;
  if (code === -10) return `The motor didn't spin properly during detection. Make sure the track can move freely. ${generic}`;
  // -100 + fault code: detection stopped because of a controller fault.
  if (code > -100 && code < -100 + FAULTS.length) {
    return `Motor detection stopped: ${FAULTS[code + 100]}. ${generic}`;
  }
  return `Motor detection failed. ${generic}`;
}

// Spin the motor briefly. dir = -1 reverse, +1 forward. The firmware stops the
// motor by itself if commands stop arriving (app timeout), so keep re-sending.
export async function spinMotor(client, role, dir, log) {
  const { duty, ms } = role.directionTest;
  const d = Math.abs(duty) * (dir < 0 ? -1 : 1);
  log(`Spin ${dir < 0 ? 'reverse' : 'forward'}: duty ${d} for ${ms} ms`);
  await client.disableAppOutput(ms + 3000);
  const end = Date.now() + ms;
  try {
    while (Date.now() < end) {
      await client.setDuty(d);
      await sleep(100);
    }
  } finally {
    await client.setCurrent(0).catch(() => {});
    await sleep(100);
    await client.setCurrent(0).catch(() => {});
    await client.disableAppOutput(0).catch(() => {});
  }
}

// Save the motor direction now, so the next test spin uses it.
export async function setInvert(client, invert, log) {
  await writeAndVerify(client, 'mcconf', { m_invert_direction: invert ? 1 : 0 }, log);
}

// The servo/PPM decoder only runs while the PPM app is active. Turn it on with
// control type "Off" so moving the stick can't drive the motor during calibration.
export async function preparePpmReading(client, log) {
  await writeAndVerify(client, 'appconf', { app_to_use: APP_USE.PPM, 'app_ppm_conf.ctrl_type': PPM_CTRL.NONE }, log);
  await sleep(300);
}

export async function writeDriveSettings(client, role, { invert, pulses }, { step, log }) {
  step('Saving motor settings');
  const mc = await writeAndVerify(client, 'mcconf', { ...role.mcconf, m_invert_direction: invert ? 1 : 0 }, log);
  step('Saving app settings');
  const app = await writeAndVerify(client, 'appconf', {
    ...role.appconf,
    ...(pulses ? {
      'app_ppm_conf.pulse_start': pulses.min,
      'app_ppm_conf.pulse_center': pulses.center,
      'app_ppm_conf.pulse_end': pulses.max,
    } : {}),
  }, log);
  step('Checked ✓');
  return { mc, app };
}

function round(v) {
  return Number.isInteger(v) ? v : Math.round(v * 1000) / 1000;
}
