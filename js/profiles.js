// Robot profiles, as dictated by David (see CLAUDE.md). Only the settings
// listed here are changed; everything else on the controller is left as is.

import { MOTOR_TYPE, APP_USE, PPM_CTRL, UAVCAN_RAW_MODE } from './vesc/commands.js';

// Role kinds:
//   'drive'    → safety warning, motor detection, Hall check, direction test,
//                optional joystick calibration, then write settings last.
//   'settings' → just write settings (motor never moves).

// VESC Tool motor wizard → "Large Outrunner (~2000 g)", run detection without CAN.
const LARGE_OUTRUNNER = { maxPowerLoss: 400, openloopErpm: 700, sensorlessErpm: 4000, motorPoles: 14, detectCan: false };
// Spin in reverse at this duty cycle for this long.
const DIRECTION_TEST = { duty: -0.10, ms: 1500 };

export const ROBOTS = [
  {
    id: 'plow',
    name: 'Plow / Dozer robot',
    roles: {
      drive: {
        name: 'Drive motor',
        blurb: 'Moves the tracks. Has motor sensors.',
        kind: 'drive',
        detection: LARGE_OUTRUNNER,
        requireHalls: true,
        directionTest: DIRECTION_TEST,
        joystick: true, // calibrate the drive stick on our remote (PPM)
        // Written LAST (detection and input setup would otherwise overwrite them).
        mcconf: {
          motor_type: MOTOR_TYPE.FOC,
          l_current_max: 45,
          l_current_min: -45,
        },
        appconf: {
          app_to_use: APP_USE.PPM,
          uavcan_raw_mode: UAVCAN_RAW_MODE.DUTY,
          'app_ppm_conf.ctrl_type': PPM_CTRL.DUTY,
          'app_ppm_conf.ramp_time_pos': 1.2,
          'app_ppm_conf.ramp_time_neg': 0.8,
        },
      },
      actuator: {
        name: 'Linear actuator',
        blurb: 'Raises and lowers the blade. Brushed motor.',
        kind: 'settings',
        // Brushed DC. Ramping times and current limits are deliberately NOT touched.
        mcconf: {
          motor_type: MOTOR_TYPE.DC,
        },
        appconf: {
          app_to_use: APP_USE.PPM,
          uavcan_raw_mode: UAVCAN_RAW_MODE.DUTY,
          'app_ppm_conf.ctrl_type': PPM_CTRL.DUTY,
        },
      },
    },
  },
  {
    id: 'cow',
    name: 'Cow robot',
    roles: {
      drive: {
        name: 'Drive motor',
        blurb: 'Drives the robot. Has motor sensors.',
        kind: 'drive',
        detection: LARGE_OUTRUNNER,
        requireHalls: true,
        directionTest: DIRECTION_TEST,
        joystick: false, // controlled over UART: no remote input setup
        // Ramping times are left as they are (UART doesn't use them).
        mcconf: {
          motor_type: MOTOR_TYPE.FOC,
          l_current_max: 60,
          l_current_min: -60,
        },
        appconf: {
          app_to_use: APP_USE.UART,
          uavcan_raw_mode: UAVCAN_RAW_MODE.DUTY,
        },
      },
      turn: {
        name: 'Turn motor',
        blurb: 'Steers the robot. Brushed motor.',
        kind: 'settings',
        mcconf: {
          motor_type: MOTOR_TYPE.DC,
        },
        appconf: {
          app_to_use: APP_USE.UART,
          uavcan_raw_mode: UAVCAN_RAW_MODE.DUTY,
        },
      },
    },
  },
];

// Human-readable labels for the settings we show / save.
export const LABELS = {
  motor_type: ['Motor type', { 0: 'BLDC', 1: 'DC (brushed)', 2: 'FOC' }],
  foc_sensor_mode: ['Motor sensors', { 0: 'None (sensorless)', 1: 'Encoder', 2: 'Hall sensors', 3: 'HFI' }],
  l_current_max: ['Motor current max', 'A'],
  l_current_min: ['Motor current max brake', 'A'],
  m_invert_direction: ['Direction inverted', { 0: 'No', 1: 'Yes' }],
  si_motor_poles: ['Motor poles', ''],
  app_to_use: ['App to use', { 0: 'None', 1: 'PPM', 2: 'ADC', 3: 'UART', 4: 'PPM and UART' }],
  uavcan_raw_mode: ['UAVCAN raw throttle mode', { 0: 'Current', 1: 'Current, no reverse brake', 2: 'Duty cycle', 3: 'RPM' }],
  'app_ppm_conf.ctrl_type': ['PPM control type', { 0: 'Off', 1: 'Current', 2: 'Current, no reverse', 3: 'Current, no reverse, brake', 4: 'Duty cycle', 5: 'Duty cycle, no reverse' }],
  'app_ppm_conf.ramp_time_pos': ['Positive ramping time', 's'],
  'app_ppm_conf.ramp_time_neg': ['Negative ramping time', 's'],
  'app_ppm_conf.pulse_start': ['Joystick pulse min', 'ms'],
  'app_ppm_conf.pulse_center': ['Joystick pulse center', 'ms'],
  'app_ppm_conf.pulse_end': ['Joystick pulse max', 'ms'],
};

export const KEY_MCCONF = ['motor_type', 'foc_sensor_mode', 'l_current_max', 'l_current_min', 'm_invert_direction', 'si_motor_poles'];
export const KEY_APPCONF = ['app_to_use', 'uavcan_raw_mode', 'app_ppm_conf.ctrl_type', 'app_ppm_conf.ramp_time_pos',
  'app_ppm_conf.ramp_time_neg', 'app_ppm_conf.pulse_start', 'app_ppm_conf.pulse_center', 'app_ppm_conf.pulse_end'];

export function describe(name, value) {
  const l = LABELS[name];
  if (!l) return [name, String(value)];
  const [label, fmt] = l;
  if (typeof fmt === 'object') return [label, fmt[value] ?? String(value)];
  const n = Number.isInteger(value) ? value : Math.round(value * 1000) / 1000;
  return [label, fmt ? `${n} ${fmt}` : String(n)];
}
