// Demo transport: a pretend VESC, so the app can be tried (and tested)
// without a controller. Open the app with ?demo to use it.
//   ?demo&fw=6.05   pretend firmware version (any version in layouts.js)
//   ?demo&nohall    detection finds no Hall sensors
//   ?demo&fast      skip the slow parts (for automated tests)

import { encodePacket, PacketDecoder } from '../vesc/packet.js';
import { COMM } from '../vesc/commands.js';
import { LAYOUTS } from '../vesc/layouts.js';
import { ConfigBlob } from '../vesc/config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function blankConfig(kind, layout) {
  const bytes = new Uint8Array(layout.size);
  new DataView(bytes.buffer).setUint32(0, layout.signature);
  return new ConfigBlob(kind, bytes);
}

export class DemoTransport {
  constructor({ log = () => {}, firmware, hwName = '410', options } = {}) {
    const q = options ?? (typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams());
    const fwStr = q.get('fw') || (firmware ? `${firmware[0]}.${String(firmware[1]).padStart(2, '0')}` : '5.02');
    this.firmware = fwStr.split('.').map(Number);
    this.noHall = q.has('nohall');
    this.fast = q.has('fast');
    this.log = log;
    this.hwName = hwName;
    this.onData = () => {};
    this.onDisconnect = () => {};
    this.connected = false;
    this.decoder = new PacketDecoder((p) => this._handle(p));

    const layouts = LAYOUTS[fwStr];
    if (layouts) {
      this.mc = blankConfig('mcconf', layouts.mcconf);
      this.app = blankConfig('appconf', layouts.appconf);
      // Factory-ish values
      this.mc.apply({ motor_type: 2, l_current_max: 60, l_current_min: -60, si_motor_poles: 14, foc_motor_r: 0.05, foc_motor_flux_linkage: 0.02 });
      this.app.apply({ app_to_use: 0, 'app_ppm_conf.ctrl_type': 0, 'app_ppm_conf.ramp_time_pos': 0.4, 'app_ppm_conf.ramp_time_neg': 0.2,
        'app_ppm_conf.pulse_start': 1.0, 'app_ppm_conf.pulse_center': 1.5, 'app_ppm_conf.pulse_end': 2.0 });
    }
    this.t0 = Date.now();
  }

  static async isAvailable() {
    return true;
  }

  async connect() {
    await sleep(this.fast ? 10 : 600);
    this.connected = true;
    this.log('Demo: connected to simulated controller');
    return { deviceName: 'VESC BLE UART (demo)' };
  }

  async disconnect() {
    this.connected = false;
  }

  async write(bytes) {
    if (!this.connected) throw new Error('Not connected');
    this.decoder.push(bytes);
  }

  _send(body, delay = 40) {
    const pkt = encodePacket(Uint8Array.from(body));
    setTimeout(() => {
      for (let i = 0; i < pkt.length; i += 20) this.onData(pkt.slice(i, i + 20));
    }, delay);
  }

  async _handle(p) {
    const cmd = p[0];
    switch (cmd) {
      case COMM.FW_VERSION: {
        const name = new TextEncoder().encode(this.hwName);
        this._send([cmd, this.firmware[0], this.firmware[1], ...name, 0,
          0x00, 0x2a, 0x00, 0x1e, 0x33, 0x47, 0x50, 0x14, 0x20, 0x31, 0x38, 0x36, 0, 0, 0, 0], 120);
        break;
      }
      case COMM.GET_MCCONF: this._send([cmd, ...this.mc.bytes]); break;
      case COMM.GET_APPCONF: this._send([cmd, ...this.app.bytes]); break;
      case COMM.SET_MCCONF:
        this.mc = new ConfigBlob('mcconf', p.subarray(1));
        this._send([cmd], 250);
        break;
      case COMM.SET_APPCONF:
        this.app = new ConfigBlob('appconf', p.subarray(1));
        this._send([cmd], 250);
        break;
      case COMM.DETECT_APPLY_ALL_FOC: {
        this.log('Demo: detecting motor…');
        await sleep(this.fast ? 300 : 4000);
        // Detection sets its own current limits and sensor mode.
        this.mc.apply({ motor_type: 2, foc_sensor_mode: this.noHall ? 0 : 2, l_current_max: 87.5, l_current_min: -87.5,
          foc_motor_r: 0.032, foc_motor_flux_linkage: 0.0158 });
        this._send([cmd, 0, 0]);
        break;
      }
      case COMM.GET_DECODED_PPM: {
        // Simulated stick: sweeps full range for a few seconds, then rests at center.
        const t = (Date.now() - this.t0) / 1000;
        const pulse = this.app.get('app_to_use') === 1
          ? (t % 12 < 5 ? 1.5 + 0.48 * Math.sin(t * 2.2) : 1.502 + (Math.random() - 0.5) * 0.004)
          : 0;
        const i32 = (n) => [(n >> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
        this._send([cmd, ...i32(0), ...i32(Math.round(pulse * 1e6))], 20);
        break;
      }
      default:
        break; // duty / current / disable-output: nothing to simulate
    }
  }
}
