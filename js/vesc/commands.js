// VESC command IDs and reply parsers.
// Verified against vedderb/bldc datatypes.h + commands.c at tags 5.02 and 6.00.
// Add further commands only after checking them against those sources.

export const COMM = {
  FW_VERSION: 0,
};

// Firmware versions we have seen on our controllers. Milestone 1 only *reports*
// whether the version is known; later milestones (config read/write) must
// refuse anything not listed here, because the config binary layout changes
// between versions.
export const KNOWN_FIRMWARE = [
  { major: 5, minor: 2, note: 'Flipsky FSESC (do not update)' },
  { major: 6, minor: null, note: 'Autoro AESC V4 (6.x)' }, // minor null = any 6.x for now
];

const HW_TYPES = ['VESC', 'VESC BMS', 'Custom module'];

export function formatFirmware(major, minor) {
  return `${major}.${String(minor).padStart(2, '0')}`;
}

export function isKnownFirmware(major, minor) {
  return KNOWN_FIRMWARE.some(
    (f) => f.major === major && (f.minor === null || f.minor === minor),
  );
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
