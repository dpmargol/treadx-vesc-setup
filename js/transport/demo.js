// Demo transport: a pretend VESC, so the app can be tried (and tested)
// without a controller. Open the app with ?demo to use it.

import { encodePacket, PacketDecoder } from '../vesc/packet.js';
import { COMM } from '../vesc/commands.js';

export class DemoTransport {
  constructor({ log = () => {}, firmware = [5, 2], hwName = '410' } = {}) {
    this.log = log;
    this.firmware = firmware;
    this.hwName = hwName;
    this.onData = () => {};
    this.onDisconnect = () => {};
    this.connected = false;
    this.decoder = new PacketDecoder((p) => this._reply(p));
  }

  static async isAvailable() {
    return true;
  }

  async connect() {
    await sleep(600);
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

  _reply(payload) {
    if (payload[0] !== COMM.FW_VERSION) return;
    const name = new TextEncoder().encode(this.hwName);
    const body = [
      COMM.FW_VERSION, this.firmware[0], this.firmware[1],
      ...name, 0,
      0x00, 0x2a, 0x00, 0x1e, 0x33, 0x47, 0x50, 0x14, 0x20, 0x31, 0x38, 0x36,
      0, 0, 0, 0,
    ];
    const pkt = encodePacket(Uint8Array.from(body));
    // Deliver in BLE-sized pieces, like the real thing.
    setTimeout(() => {
      for (let i = 0; i < pkt.length; i += 20) this.onData(pkt.slice(i, i + 20));
    }, 120);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
