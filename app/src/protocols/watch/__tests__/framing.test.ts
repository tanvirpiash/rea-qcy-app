import { describe, expect, test } from "bun:test";

import { fromHex, hex } from "../../../lib/bytes";
import {
  isUteBackendModel,
  parseBindQr,
  parseWatchAdvert,
  parseWatchManufacturerData,
} from "../advert";
import {
  effectiveMaxPacket,
  hasFunction,
  parseFunctionLists,
  supportedServices,
} from "../capabilities";
import { parseTlv, utf16be } from "../codec";
import { WatchParameterError } from "../errors";
import { fragment, isBulkPacket, Reassembler, releasesGate, xorOf } from "../framing";

const packets = (list: Uint8Array[]) => list.map((p) => hex(p));

describe("advert", () => {
  const data = fromHex("BA F4 00 64 00 00 00 00 00 00");

  test("spec 1.1 worked example", () => {
    expect(parseWatchManufacturerData(data)).toEqual({ modelId: 47860, battery: 100 });
    expect(47860 & 0xf000).toBe(0xb000);
    expect(isUteBackendModel(47860)).toBe(true);
  });

  const scan = (bytes: Uint8Array, company = 0x521c) => ({
    id: "id",
    name: null,
    rssi: -50,
    manufacturerData: new Map([[company, bytes]]),
    serviceUuids: [],
  });

  test("accepts only the S7 10-byte format", () => {
    expect(parseWatchAdvert(scan(data))).toEqual({
      id: "id",
      name: "",
      rssi: -50,
      modelId: 47860,
      battery: 100,
    });
    expect(parseWatchAdvert(scan(data, 21036))).toBeNull();
    expect(parseWatchAdvert(scan(data.subarray(0, 9)))).toBeNull();
    expect(parseWatchAdvert(scan(fromHex("BA F5 00 64 00 00 00 00 00 00")))).toBeNull();
  });

  test("spec 1.4 QR example", () => {
    expect(parseBindQr("https://qr.watch.qcy.com/?id=BAF4&mac=AA:BB:CC:DD:EE:FF")).toEqual({
      vendorId: 47860,
      mac: "AA:BB:CC:DD:EE:FF",
    });
    expect(parseBindQr("https://qr.watch.qcy.com/?id=ZZZZ&mac=AA:BB:CC:DD:EE:FF")).toBeNull();
    expect(parseBindQr("https://example.com/?id=BAF4&mac=AA:BB:CC:DD:EE:FF")).toBeNull();
    expect(parseBindQr("https://qr.watch.qcy.com/BAF4")).toBeNull();
  });
});

describe("fragment", () => {
  test("spec 3.3 worked example", () => {
    const data = Uint8Array.from({ length: 25 }, (_, i) => 0x10 + i);
    expect(packets(fragment(0x01c7, 0xabab, data, 20))).toEqual([
      "01 C7 AB AB 00 10 11 12 13 14 15 16 17 18 19 1A 1B 1C 1D 1E",
      "01 C7 AB AB 01 1F 20 21 22 23 24 25 26 27 28",
      "01 C7 AB AB FD 29",
    ]);
  });

  test("exact multiple has no short tail", () => {
    const out = fragment(0x01c7, 0xabab, new Uint8Array(30).fill(1), 20);
    expect(out.map((p) => p.length)).toEqual([20, 20, 6]);
  });

  test("refuses empty data and index collision", () => {
    expect(() => fragment(0x01c7, 0xabab, new Uint8Array(), 20)).toThrow(WatchParameterError);
    expect(fragment(0x01c7, 0xabab, new Uint8Array(253), 6).length).toBe(254);
    expect(() => fragment(0x01c7, 0xabab, new Uint8Array(254), 6)).toThrow(WatchParameterError);
  });
});

describe("reassembly", () => {
  test("one-byte index, XOR verified, chunks across packets", () => {
    const r = new Reassembler();
    const data = Uint8Array.from({ length: 40 }, (_, i) => i + 1);
    const sent = fragment(0x01c7, 0xaaaa, data, 20);
    expect(r.feed(sent[0]!)).toBeNull();
    expect(r.feed(sent[1]!)).toBeNull();
    expect(r.feed(sent[2]!)).toBeNull();
    const m = r.feed(sent[3]!)!;
    expect(m.fragmented).toBe(true);
    expect(m.xorOk).toBe(true);
    expect([...m.payload]).toEqual([...data]);
  });

  test("two-byte index family ends on FD FD", () => {
    const r = new Reassembler();
    r.feed(fromHex("01 E8 AA 01 00 00 00 01"));
    r.feed(fromHex("01 E8 AA 01 00 01 02 03"));
    const m = r.feed(fromHex("01 E8 AA 01 FD FD 00"))!;
    expect(hex(m.payload)).toBe("00 01 02 03");
    expect(m.xorOk).toBe(false);
  });

  test("FD inside a two-byte index packet is not an end", () => {
    const r = new Reassembler();
    r.feed(fromHex("01 E8 AA 01 00 00 01"));
    expect(r.feed(fromHex("01 E8 AA 01 FD 00 02"))).toBeNull();
    expect(hex(r.feed(fromHex("01 E8 AA 01 FD FD 00"))!.payload)).toBe("01 02");
  });

  test("index 0 replaces the buffer", () => {
    const r = new Reassembler();
    r.feed(fromHex("01 C7 AA AA 00 AA"));
    r.feed(fromHex("01 C7 AA AA 00 BB"));
    expect(hex(r.feed(fromHex("01 C7 AA AA FD 00"))!.payload)).toBe("BB");
  });

  test("streams on different flags do not mix", () => {
    const r = new Reassembler();
    r.feed(fromHex("01 C6 AA 01 00 11"));
    r.feed(fromHex("01 C6 AC 01 00 22"));
    r.feed(fromHex("01 C6 AA 01 01 33"));
    expect(hex(r.feed(fromHex("01 C6 AA 01 FD 00"))!.payload)).toBe("11 33");
    expect(hex(r.feed(fromHex("01 C6 AC 01 FD 00"))!.payload)).toBe("22");
  });

  test("first packet skip: stress total and log total", () => {
    const r = new Reassembler();
    r.feed(fromHex("01 E1 AA 02 00 00 08 69 00"));
    r.feed(fromHex("01 E1 AA 02 01 01"));
    expect(hex(r.feed(fromHex("01 E1 AA 02 FD 00"))!.payload)).toBe("69 00 01");
    r.feed(fromHex("01 D1 AA 04 00 00 00 00 00 05 AB"));
    expect(hex(r.feed(fromHex("01 D1 AA 04 FD FD 00"))!.payload)).toBe("AB");
  });

  test("a lone end packet is an empty message", () => {
    const r = new Reassembler();
    const m = r.feed(fromHex("01 C6 AA 04 FD FD 00"))!;
    expect(m.payload.length).toBe(0);
    expect(m.xorOk).toBe(true);
  });

  test("an empty list may end on the XOR of its own header", () => {
    const r = new Reassembler();
    expect(r.feed(fromHex("01 C7 AA AA"))).toBeNull();
    const m = r.feed(fromHex("01 C7 AA AA FD 3B"))!;
    expect(m.payload.length).toBe(0);
    expect(m.xorOk).toBe(true);
  });

  test("unlisted flags are single packets", () => {
    const r = new Reassembler();
    const m = r.feed(fromHex("01 A5 AA 09 01 05"))!;
    expect(m.fragmented).toBe(false);
    expect(hex(m.payload)).toBe("01 05");
  });
});

describe("gate filter", () => {
  test("spec 3.5 rows", () => {
    expect(releasesGate(fromHex("01 C7 AB AB 00"))).toBe(true);
    expect(releasesGate(fromHex("01 A5 AB 01 00"))).toBe(true);
    expect(releasesGate(fromHex("01 C7 AA AA 00 11"))).toBe(false);
    expect(releasesGate(fromHex("01 C7 AA AA FD 11"))).toBe(true);
    expect(releasesGate(fromHex("01 C6 AA 04 00 01 11"))).toBe(false);
    expect(releasesGate(fromHex("01 C6 AA 04 FD 00 11"))).toBe(false);
    expect(releasesGate(fromHex("01 C6 AA 04 FD FD 11"))).toBe(true);
    expect(releasesGate(fromHex("01 E1 AC 03 05"))).toBe(false);
    expect(releasesGate(fromHex("01 E8 AC 02 FD 00"))).toBe(false);
    expect(releasesGate(fromHex("01 E8 AA 09 00 00 11"))).toBe(true);
  });

  test("bulk packets skip the gate only with a payload", () => {
    expect(isBulkPacket(fromHex("01 E4 AB 01 00 00 11"))).toBe(true);
    expect(isBulkPacket(fromHex("01 E4 AB 02 00 00 11"))).toBe(true);
    expect(isBulkPacket(fromHex("01 E9 AB 04 00 00 11"))).toBe(true);
    expect(isBulkPacket(fromHex("01 E4 AB 01"))).toBe(false);
    expect(isBulkPacket(fromHex("01 E3 AB 03 01 01"))).toBe(false);
  });
});

describe("function lists", () => {
  test("spec 2.5 byte positions", () => {
    const cap = fromHex("40 00 000006 000005 000004 000003 020000 800003");
    const cmd = fromHex("00 F4 00000D 00000C 00000B 00000A 000009 000008");
    const { lists, phoneMtu, complete } = parseFunctionLists(cap, cmd);
    expect(complete).toBe(true);
    expect(phoneMtu).toBe(244);
    expect(lists.slice(1)).toEqual([0x800003, 0x020000, 3, 4, 5, 6, 0x4000, 8, 9, 10, 11, 12, 13]);
    expect(hasFunction(lists, 2, 0x20000)).toBe(true);
    expect(hasFunction(lists, 7, 0x4000)).toBe(true);
    expect(hasFunction(lists, 2, 0x4000)).toBe(false);
    expect(supportedServices(lists)).toEqual(["ACCOUNT", "ALARM", "NOTIFICATION"]);
  });

  test("short reads keep lists empty but take the MTU", () => {
    const f = parseFunctionLists(fromHex("00"), fromHex("00 64"));
    expect(f.complete).toBe(false);
    expect(f.phoneMtu).toBe(100);
    expect(f.lists.every((v) => v === 0)).toBe(true);
  });

  test("spec 2.4 clamp", () => {
    expect(effectiveMaxPacket(244, 247)).toBe(244);
    expect(effectiveMaxPacket(100, 247)).toBe(100);
    expect(effectiveMaxPacket(244, 185)).toBe(182);
    expect(effectiveMaxPacket(0, 247)).toBe(244);
    expect(effectiveMaxPacket(244, 23)).toBe(20);
  });
});

describe("codec", () => {
  test("string filter, spec 5a.0", () => {
    expect(hex(utf16be("A\u0001B\u007FC D "))).toBe("00 41 00 42 00 43 00 44");
    expect(hex(utf16be("\u{1F600}"))).toBe("D8 3D DE 00");
  });

  test("TLV packetValue rules", () => {
    const t = parseTlv(
      fromHex("01 01 05 02 02 FF FB 03 04 FF FF FF FF 04 05 01 02 03 04 05"),
      0,
      1,
    );
    expect(t.map((x) => x.num)).toEqual([5, 0xfffb, -1, 0]);
  });

  test("a truncated TLV stops the walk", () => {
    expect(parseTlv(fromHex("01 01 05 02 05 FF"), 0, 1).length).toBe(1);
  });

  test("xorOf spans parts", () => {
    expect(xorOf(fromHex("01 02"), fromHex("03"))).toBe(0);
  });
});
