// Motor config (mcconf) and app config (appconf) blobs.
//
// Safety model: we never rebuild a config from scratch. We keep the exact bytes
// the controller sent, and only overwrite the bytes of the fields a profile
// changes. Every other byte (detected motor parameters etc.) goes back
// untouched. The layout is chosen by the 4-byte signature at the start of the
// config, so an unknown firmware layout is refused instead of misread.

import { LAYOUTS } from './layouts.js';

export class UnsupportedConfigError extends Error {
  constructor(kind, signature) {
    super(`Unknown ${kind} layout (signature ${signature})`);
    this.name = 'UnsupportedConfigError';
  }
}

function findLayout(kind, signature, length) {
  for (const [ver, l] of Object.entries(LAYOUTS)) {
    if (l[kind].signature === signature && l[kind].size === length) return { ver, layout: l[kind] };
  }
  return null;
}

export class ConfigBlob {
  // bytes: the config as sent by the controller (without the command byte).
  constructor(kind, bytes) {
    this.kind = kind;
    this.bytes = Uint8Array.from(bytes);
    this.view = new DataView(this.bytes.buffer);
    const signature = bytes.length >= 4 ? this.view.getUint32(0) : -1;
    const found = findLayout(kind, signature, bytes.length);
    if (!found) throw new UnsupportedConfigError(kind, signature);
    this.layoutVersion = found.ver;
    this.layout = found.layout;
    this.index = new Map(this.layout.fields.map((f) => [f[0], f]));
  }

  has(name) {
    return this.index.has(name);
  }

  _field(name) {
    const f = this.index.get(name);
    if (!f) throw new Error(`Setting "${name}" doesn't exist in this firmware`);
    return f;
  }

  get(name) {
    const [, type, off, scale] = this._field(name);
    const v = this.view;
    switch (type) {
      case 'u8': return v.getUint8(off);
      case 'i8': return v.getInt8(off);
      case 'u16': return v.getUint16(off);
      case 'i16': return v.getInt16(off);
      case 'u32': return v.getUint32(off);
      case 'i32': return v.getInt32(off);
      case 'f32a': return v.getFloat32(off); // VESC "float32_auto" is IEEE-754 big-endian
      case 'f16': return v.getInt16(off) / scale;
      default: throw new Error(`Unknown type ${type}`);
    }
  }

  set(name, value) {
    const [, type, off, scale] = this._field(name);
    const v = this.view;
    switch (type) {
      case 'u8': v.setUint8(off, value); break;
      case 'i8': v.setInt8(off, value); break;
      case 'u16': v.setUint16(off, value); break;
      case 'i16': v.setInt16(off, value); break;
      case 'u32': v.setUint32(off, value); break;
      case 'i32': v.setInt32(off, value); break;
      case 'f32a': v.setFloat32(off, value); break;
      case 'f16': v.setInt16(off, Math.round(value * scale)); break;
      default: throw new Error(`Unknown type ${type}`);
    }
  }

  // Apply { name: value } and return a list of what actually changed.
  apply(changes) {
    const changed = [];
    for (const [name, value] of Object.entries(changes)) {
      const before = this.get(name);
      this.set(name, value);
      if (!same(before, this.get(name))) changed.push({ name, before, after: this.get(name) });
    }
    return changed;
  }

  // List every { name: value } that does NOT match (floats within a small tolerance).
  mismatches(expected) {
    return Object.entries(expected).filter(([n, v]) => !same(this.get(n), v)).map(([n, v]) => ({
      name: n, expected: v, actual: this.get(n),
    }));
  }

  toObject() {
    const o = {};
    for (const [name] of this.layout.fields) o[name] = this.get(name);
    return o;
  }
}

export function same(a, b) {
  return Math.abs(a - b) <= 1e-4 * Math.max(1, Math.abs(a), Math.abs(b));
}

export function supportedFirmware() {
  return Object.keys(LAYOUTS);
}
