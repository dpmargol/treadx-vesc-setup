// VescClient: speaks the VESC protocol over any transport.
//
// A transport is any object with:
//   write(Uint8Array): Promise<void>    send raw bytes
//   onData = (Uint8Array) => void       set by the client; called with received bytes
// The client does not know or care whether that is Web Bluetooth, a native
// Capacitor plugin, or the demo simulator.

import { encodePacket, PacketDecoder } from './packet.js';
import { COMM, parseFwVersion } from './commands.js';

export class VescTimeoutError extends Error {
  constructor(what) {
    super(`No answer from the controller (${what})`);
    this.name = 'VescTimeoutError';
  }
}

export class VescClient {
  constructor(transport, { log = () => {} } = {}) {
    this.transport = transport;
    this.log = log;
    this.waiters = []; // { cmd, resolve, reject, timer }
    this.decoder = new PacketDecoder(
      (p) => this._onPacket(p),
      (msg) => this.log(msg),
    );
    transport.onData = (bytes) => this.decoder.push(bytes);
  }

  _onPacket(payload) {
    const cmd = payload[0];
    const idx = this.waiters.findIndex((w) => w.cmd === cmd);
    if (idx < 0) {
      this.log(`Ignored packet, command ${cmd}, ${payload.length} bytes`);
      return;
    }
    const [w] = this.waiters.splice(idx, 1);
    clearTimeout(w.timer);
    w.resolve(payload);
  }

  async send(payload) {
    await this.transport.write(encodePacket(payload));
  }

  // Send a command and wait for the reply that starts with the same command id.
  async request(cmd, data = [], { timeoutMs = 1500, retries = 2, what = `command ${cmd}` } = {}) {
    const payload = new Uint8Array(1 + data.length);
    payload[0] = cmd;
    payload.set(data, 1);

    for (let attempt = 0; ; attempt++) {
      const reply = new Promise((resolve, reject) => {
        const w = { cmd, resolve, reject };
        w.timer = setTimeout(() => {
          this.waiters.splice(this.waiters.indexOf(w), 1);
          reject(new VescTimeoutError(what));
        }, timeoutMs);
        this.waiters.push(w);
      });
      try {
        await this.send(payload);
        return await reply;
      } catch (e) {
        if (!(e instanceof VescTimeoutError) || attempt >= retries) throw e;
        this.log(`No reply to ${what}, retrying (${attempt + 1}/${retries})`);
        this.decoder.reset();
      }
    }
  }

  async getFirmwareVersion() {
    const p = await this.request(COMM.FW_VERSION, [], { what: 'firmware version' });
    return parseFwVersion(p);
  }

  // Fail any outstanding requests (e.g. after a disconnect).
  abortAll(err = new Error('Disconnected')) {
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer);
      w.reject(err);
    }
  }
}
