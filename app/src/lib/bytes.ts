/** Byte helpers shared by the protocol layers. No dependencies. */

export function hex(data: Uint8Array, separator = " "): string {
  return Array.from(data, (b) => b.toString(16).padStart(2, "0").toUpperCase()).join(separator);
}

export function fromHex(text: string): Uint8Array {
  const clean = text.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length % 2 !== 0) throw new Error(`Odd hex length: ${text}`);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function concat(...parts: (Uint8Array | number[])[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function u16be(value: number): number[] {
  return [(value >>> 8) & 0xff, value & 0xff];
}

export function u16le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff];
}

export function u32be(value: number): number[] {
  return [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
}

export function u32le(value: number): number[] {
  return [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];
}

export function readU16be(data: Uint8Array, offset: number): number {
  return (data[offset]! << 8) | data[offset + 1]!;
}

export function readU16le(data: Uint8Array, offset: number): number {
  return data[offset]! | (data[offset + 1]! << 8);
}

export function readU32be(data: Uint8Array, offset: number): number {
  return (
    (data[offset]! * 0x1000000 +
      ((data[offset + 1]! << 16) | (data[offset + 2]! << 8) | data[offset + 3]!)) >>>
    0
  );
}

export function readU32le(data: Uint8Array, offset: number): number {
  return (
    (data[offset + 3]! * 0x1000000 +
      ((data[offset + 2]! << 16) | (data[offset + 1]! << 8) | data[offset]!)) >>>
    0
  );
}

export function utf8(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

export function fromUtf8(data: Uint8Array): string {
  return new TextDecoder().decode(data);
}
