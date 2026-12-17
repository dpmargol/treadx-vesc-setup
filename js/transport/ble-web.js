// Web Bluetooth transport (Android Chrome, iPhone Bluefy).
//
// This is the ONLY file that touches navigator.bluetooth. For the native
// iPhone app, write a sibling (e.g. ble-capacitor.js) with the same shape:
//   static isAvailable(): Promise<boolean>
//   connect({ showAll }): Promise<{ deviceName }>
//   disconnect(): Promise<void>
//   write(Uint8Array): Promise<void>
//   onData        = (Uint8Array) => void   (set by VescClient)
//   onDisconnect  = () => void             (set by the UI)

export const NUS_SERVICE = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const NUS_RX = '6e400002-b5a3-f393-e0a9-e50e24dcca9e'; // phone -> controller
export const NUS_TX = '6e400003-b5a3-f393-e0a9-e50e24dcca9e'; // controller -> phone

const CHUNK = 20; // safe for the default BLE MTU (23 - 3 bytes overhead)

export class WebBleTransport {
  constructor({ log = () => {} } = {}) {
    this.log = log;
    this.device = null;
    this.rx = null;
    this.tx = null;
    this.onData = () => {};
    this.onDisconnect = () => {};
    this._writeChain = Promise.resolve();
    this._handleNotify = (ev) => {
      const v = ev.target.value;
      this.onData(new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
    };
    this._handleGone = () => {
      this.log('Bluetooth link dropped');
      this._cleanup();
      this.onDisconnect();
    };
  }

  static async isAvailable() {
    if (!('bluetooth' in navigator)) return false;
    if (navigator.bluetooth.getAvailability) {
      try {
        return await navigator.bluetooth.getAvailability();
      } catch {
        return true;
      }
    }
    return true;
  }

  get connected() {
    return !!(this.device && this.device.gatt && this.device.gatt.connected);
  }

  // showAll: list every nearby BLE device, for modules that don't advertise
  // the UART service in their advert.
  async connect({ showAll = false } = {}) {
    const options = showAll
      ? { acceptAllDevices: true, optionalServices: [NUS_SERVICE] }
      : { filters: [{ services: [NUS_SERVICE] }], optionalServices: [NUS_SERVICE] };

    const device = await navigator.bluetooth.requestDevice(options);
    this.device = device;
    device.addEventListener('gattserverdisconnected', this._handleGone);
    this.log(`Picked "${device.name || 'unnamed device'}", connecting…`);

    const server = await device.gatt.connect();
    const service = await server.getPrimaryService(NUS_SERVICE);
    this.rx = await service.getCharacteristic(NUS_RX);
    this.tx = await service.getCharacteristic(NUS_TX);
    await this.tx.startNotifications();
    this.tx.addEventListener('characteristicvaluechanged', this._handleNotify);

    const p = this.rx.properties || {};
    this._noResponse = !!(p.writeWithoutResponse && this.rx.writeValueWithoutResponse);
    this.log(`Connected. Write mode: ${this._noResponse ? 'without response' : 'with response'}`);
    return { deviceName: device.name || 'Bluetooth module' };
  }

  // Writes are serialised (GATT allows one operation at a time) and chunked.
  write(bytes) {
    const run = async () => {
      if (!this.rx) throw new Error('Not connected');
      for (let i = 0; i < bytes.length; i += CHUNK) {
        const chunk = bytes.slice(i, i + CHUNK);
        if (this._noResponse) await this.rx.writeValueWithoutResponse(chunk);
        else await this.rx.writeValue(chunk);
      }
    };
    const p = this._writeChain.then(run, run);
    this._writeChain = p.catch(() => {});
    return p;
  }

  async disconnect() {
    const d = this.device;
    if (d) d.removeEventListener('gattserverdisconnected', this._handleGone);
    try {
      if (this.tx) await this.tx.stopNotifications();
    } catch {
      /* already gone */
    }
    if (d && d.gatt && d.gatt.connected) d.gatt.disconnect();
    this._cleanup();
  }

  _cleanup() {
    if (this.tx) this.tx.removeEventListener('characteristicvaluechanged', this._handleNotify);
    this.rx = this.tx = null;
    this.device = null;
  }
}
