// VescClient: speaks the VESC protocol over any transport.
//
// A transport is any object with:
//   write(Uint8Array): Promise<void>    send raw bytes
//   onData = (Uint8Array) => void       set by the client; called with received bytes
// The client does not know or care whether that is Web Bluetooth, a native
// Capacitor plugin, or the demo simulator.

import { encodePacket, PacketDecoder } from './packet.js';
import { COMM, parseFwVersion } from './commands.js';
import { ConfigBlob } from './config.js';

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

  // ---- configuration -------------------------------------------------------
  async getMcconf() {
    const p = await this.request(COMM.GET_MCCONF, [], { timeoutMs: 4000, what: 'read motor settings' });
    return new ConfigBlob('mcconf', p.subarray(1));
  }

  async getAppconf() {
    const p = await this.request(COMM.GET_APPCONF, [], { timeoutMs: 4000, what: 'read app settings' });
    return new ConfigBlob('appconf', p.subarray(1));
  }

  // The controller stores to flash and replies with the bare command id.
  // No retry: a lost ack must not cause a second write mid-flash.
  async setMcconf(blob) {
    await this.request(COMM.SET_MCCONF, blob.bytes, { timeoutMs: 6000, retries: 0, what: 'save motor settings' });
  }

  async setAppconf(blob) {
    await this.request(COMM.SET_APPCONF, blob.bytes, { timeoutMs: 6000, retries: 0, what: 'save app settings' });
  }

  // ---- motor control -------------------------------------------------------
  // Stop the PPM/remote app from driving the motor for timeMs (0 = re-enable).
  async disableAppOutput(timeMs) {
    await this.send(Uint8Array.from([COMM.APP_DISABLE_OUTPUT, 0, ...i32(timeMs)]));
  }

  async setDuty(duty) {
    await this.send(Uint8Array.from([COMM.SET_DUTY, ...i32(Math.round(duty * 100000))]));
  }

  async setCurrent(amps) {
    await this.send(Uint8Array.from([COMM.SET_CURRENT, ...i32(Math.round(amps * 1000))]));
  }

  // FOC detect-and-apply, as VESC Tool's motor wizard does it. Returns the
  // firmware's result code (>= 0 success, < 0 failure). Takes up to ~2 minutes.
  async detectApplyAllFoc({ detectCan = false, maxPowerLoss, minCurrentIn = 0, maxCurrentIn = 0, openloopErpm, sensorlessErpm }) {
    const data = [
      detectCan ? 1 : 0,
      ...i32(Math.round(maxPowerLoss * 1000)),
      ...i32(Math.round(minCurrentIn * 1000)),
      ...i32(Math.round(maxCurrentIn * 1000)),
      ...i32(Math.round(openloopErpm * 1000)),
      ...i32(Math.round(sensorlessErpm * 1000)),
    ];
    const p = await this.request(COMM.DETECT_APPLY_ALL_FOC, data, {
      timeoutMs: 180000, retries: 0, what: 'motor detection',
    });
    return new DataView(p.buffer, p.byteOffset).getInt16(1);
  }

  // Live remote input. pulseMs is the raw pulse length (e.g. 1.0 .. 2.0 ms);
  // 0 means no signal.
  async getDecodedPpm() {
    const p = await this.request(COMM.GET_DECODED_PPM, [], { timeoutMs: 800, retries: 1, what: 'read remote input' });
    const v = new DataView(p.buffer, p.byteOffset);
    return { level: v.getInt32(1) / 1e6, pulseMs: v.getInt32(5) / 1e6 };
  }

  // Fail any outstanding requests (e.g. after a disconnect).
  abortAll(err = new Error('Disconnected')) {
    for (const w of this.waiters.splice(0)) {
      clearTimeout(w.timer);
      w.reject(err);
    }
  }
}

function i32(n) {
  return [(n >> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}
