/** Advertisement parsing. ble-plx keeps only the last 0xFF structure, so read the raw record. */

/**
 * Splits manufacturer structures out of a raw scan record into company id to payload, company id
 * bytes removed. The 62-byte Android record holds advert then scan response, zero padded.
 */
export function parseManufacturerData(record: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  let pos = 0;
  while (pos < record.length) {
    const length = record[pos]!;
    if (length === 0 || pos + length >= record.length) break;
    if (record[pos + 1] === 0xff && length >= 3) {
      const company = record[pos + 2]! | (record[pos + 3]! << 8);
      if (!out.has(company)) out.set(company, record.slice(pos + 4, pos + 1 + length));
    }
    pos += length + 1;
  }
  return out;
}

/** The ble-plx `manufacturerData` value: company id LE, then payload. */
export function splitManufacturerValue(value: Uint8Array): Map<number, Uint8Array> {
  const out = new Map<number, Uint8Array>();
  if (value.length >= 2) out.set(value[0]! | (value[1]! << 8), value.slice(2));
  return out;
}
