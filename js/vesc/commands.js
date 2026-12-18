// VESC command IDs and reply parsers.
// Verified against vedderb/bldc datatypes.h + commands.c at tags 5.02 and 6.00.
// Add further commands only after checking them against those sources.

import { LAYOUTS } from './layouts.js';

// Command ids and enum values below are identical in 5.02, 5.03, 6.00, 6.02,
// 6.05 and 6.06 (checked by script against each version's datatypes.h).
export const COMM = {
  FW_VERSION: 0,
  SET_DUTY: 5,
  SET_CURRENT: 6,
  SET_MCCONF: 13,
  GET_MCCONF: 14,
  SET_APPCONF: 16,
  GET_APPCONF: 17,
  GET_DECODED_PPM: 31,
  DETECT_APPLY_ALL_FOC: 58,
  APP_DISABLE_OUTPUT: 63,
};

export const MOTOR_TYPE = { BLDC: 0, DC: 1, FOC: 2 };
export const FOC_SENSOR_MODE = { SENSORLESS: 0, ENCODER: 1, HALL: 2 };
export const APP_USE = { NONE: 0, PPM: 1, UART: 3 };
export const PPM_CTRL = { NONE: 0, DUTY: 4 };
export const UAVCAN_RAW_MODE = { CURRENT: 0, CURRENT_NO_REV_BRAKE: 1, DUTY: 2 };

// mc_fault_code 0..10, same in every supported version.
export const FAULTS = [
  'none', 'battery voltage too high', 'battery voltage too low', 'motor driver fault',
  'current too high', 'controller too hot', 'motor too hot', 'gate driver voltage too high',
  'gate driver voltage too low', 'controller supply voltage too low', 'controller restarted itself',
];

// Firmware versions whose config layout we know (generated from the sources).
export function isKnownFirmware(major, minor) {
  return formatFirmware(major, minor) in LAYOUTS;
}

const HW_TYPES = ['VESC', 'VESC BMS', 'Custom module'];

export function formatFirmware(major, minor) {
  return `${major}.${String(minor).padStart(2, '0')}`;
}

// Reply to COMM_FW_VERSION. Payload starts with the command byte.
//   5.02: cmd, major, minor, hw_name\0, uuid[12], pairing_done, test_ver, hw_type, custom_cfg_num
//   6.x : ...as above, then phase_filters, qml_hw, qml_app, nrf_flags, fw_name\0, hw_crc(u32)
// Fields are read only while bytes remain, so older/shorter replies parse fine.
export function parseFwVersion(payload) {
  if (!payload || payload.length < 3 || payload[0] !== COMM.FW_VERSION) {
    throw new Error('Not a firmware version reply');
  }
  let i = 1;
  const left = () => payload.length - i;
  const u8 = () => (left() >= 1 ? payload[i++] : undefined);
  const str = () => {
    if (left() <= 0) return undefined;
    let end = payload.indexOf(0, i);
    if (end < 0) end = payload.length;
    const s = new TextDecoder().decode(payload.subarray(i, end));
    i = Math.min(end + 1, payload.length);
    return s;
  };

  const out = {};
  out.major = u8();
  out.minor = u8();
  out.hwName = str() ?? '';
  if (left() >= 12) {
    out.uuid = Array.from(payload.subarray(i, i + 12), (b) => b.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase();
    i += 12;
  }
  out.pairingDone = u8();
  out.testVersion = u8();
  const hwType = u8();
  out.hwType = hwType === undefined ? undefined : HW_TYPES[hwType] ?? `Type ${hwType}`;
  out.customConfigs = u8();
  out.hasPhaseFilters = u8();
  u8(); // qml hw
  u8(); // qml app
  u8(); // nrf flags
  out.fwName = str();

  out.version = formatFirmware(out.major, out.minor);
  if (out.testVersion) out.version += ` (beta ${out.testVersion})`;
  out.known = isKnownFirmware(out.major, out.minor);
  return out;
}
