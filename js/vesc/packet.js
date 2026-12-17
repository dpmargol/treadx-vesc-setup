// VESC packet framing.
//
//   short:  0x02 | len (1 byte)  | payload | crc16 hi | crc16 lo | 0x03
//   long:   0x03 | len (2 bytes) | payload | crc16 hi | crc16 lo | 0x03
//   longer: 0x04 | len (3 bytes) | payload | crc16 hi | crc16 lo | 0x03
//
// CRC is CRC16-CCITT (XModem: poly 0x1021, init 0x0000) over the payload only.

export function crc16(bytes) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function encodePacket(payload) {
  const len = payload.length;
  let header;
  if (len <= 0xff) header = [0x02, len];
  else if (len <= 0xffff) header = [0x03, len >> 8, len & 0xff];
  else header = [0x04, len >> 16, (len >> 8) & 0xff, len & 0xff];

  const crc = crc16(payload);
  const out = new Uint8Array(header.length + len + 3);
  out.set(header, 0);
  out.set(payload, header.length);
  out[header.length + len] = crc >> 8;
  out[header.length + len + 1] = crc & 0xff;
  out[header.length + len + 2] = 0x03;
  return out;
}

// Largest reply we expect (motor config is well under 1 kB on 5.x/6.x).
const MAX_PAYLOAD = 4096;

// Stream decoder: BLE delivers data in arbitrary chunks, so bytes are buffered
// until a whole valid packet is present. Garbage and bad-CRC frames are skipped
// one byte at a time so the decoder resynchronises on the next start byte.
export class PacketDecoder {
  constructor(onPacket, onError = () => {}) {
    this.onPacket = onPacket;
    this.onError = onError;
    this.buf = new Uint8Array(0);
  }

  reset() {
    this.buf = new Uint8Array(0);
  }

  push(chunk) {
    const next = new Uint8Array(this.buf.length + chunk.length);
    next.set(this.buf, 0);
    next.set(chunk, this.buf.length);
    this.buf = next;

    for (;;) {
      let r = this._tryDecode(this.buf);
      if (r === 'need-more') {
        // The head might be a false start byte (e.g. left over from a damaged
        // packet) claiming a long length. If a complete valid packet exists
        // further on, the head was junk: jump to that packet.
        const j = this._findLaterPacket();
        if (j < 0) break;
        this.onError(`Skipped ${j} junk bytes`);
        this.buf = this.buf.subarray(j);
        continue;
      }
      if (r === 'skip') {
        this.buf = this.buf.subarray(1);
        continue;
      }
      // r is { payload, used }
      this.buf = this.buf.subarray(r.used);
      this.onPacket(r.payload);
    }
    // Keep the buffer compact.
    this.buf = this.buf.slice();
  }

  _findLaterPacket() {
    for (let j = 1; j < this.buf.length; j++) {
      const r = this._tryDecode(this.buf.subarray(j), true);
      if (typeof r === 'object') return j;
    }
    return -1;
  }

  _tryDecode(b, quiet = false) {
    if (b.length === 0) return 'need-more';
    const start = b[0];
    if (start < 0x02 || start > 0x04) return 'skip';

    const lenBytes = start - 1; // 0x02 -> 1, 0x03 -> 2, 0x04 -> 3
    if (b.length < 1 + lenBytes) return 'need-more';
    let len = 0;
    for (let i = 0; i < lenBytes; i++) len = (len << 8) | b[1 + i];
    if (len === 0 || len > MAX_PAYLOAD) return 'skip';

    const total = 1 + lenBytes + len + 3;
    if (b.length < total) return 'need-more';

    const payloadStart = 1 + lenBytes;
    const payload = b.subarray(payloadStart, payloadStart + len);
    const crcRx = (b[payloadStart + len] << 8) | b[payloadStart + len + 1];
    if (b[total - 1] !== 0x03 || crc16(payload) !== crcRx) {
      if (!quiet) this.onError('Dropped a damaged packet');
      return 'skip';
    }
    return { payload: payload.slice(), used: total };
  }
}
