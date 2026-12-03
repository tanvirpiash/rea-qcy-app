# Face `.bin` format (QCY Active GT, 466x466, Realtek 8763EWE)

Research for building our own faces (owner request 2026-11-05). Samples: gallery dials 103, 116, 149
(urls in `docs/re/captured/dial-list-47860.json`). Scripts: scratchpad `re/` (parse.py, lz4.py,
render.py); re-create from this file if gone. All integers little-endian. Nothing here has been
sent to the watch yet.

## File

| Offset | Size | Field |
|---|---|---|
| 0 | u32 | face number (= dial `name` = `sortPage` = id the watch reports) |
| 4 | u32 | body length = file length - 24 |
| 8 | u32 | CRC-32 (zlib) of bytes 24..end |
| 12 | u16 | width (466) |
| 14 | u16 | height (466) |
| 16 | 4 | `00 01 FF 03` (same in all 3) |
| 20 | u8 | element count n |
| 21 | 3 | `FF FF FF` |
| 24 | 24*n | element table, sorted by type |
| 24+24n | 2 | `00 00` |
| 26+24n | ... | image sets in table order, back to back, shared sets once; nothing after the last |

## Element record (24 bytes)

| Offset | Size | Field |
|---|---|---|
| 0 | u16 | element type (see table below) |
| 2 | u16 | image width |
| 4 | u32 | file offset of the first image |
| 8 | u16 | image height |
| 10 | u16 | x (top-left; hands: rotation centre 233) |
| 12 | u16 | y |
| 14 | u16 | 0 in all samples |
| 16 | u32 | image count (14 for digit sets, 4, 11, 24, 34 ... per type) |
| 20 | 4 | 0, except hands: `00 <h> <?> <w>` (pivot data, TBD) |

Several elements may point at the same image set (hour tens/ones share one digit set).

## Image (20-byte header + LZ4)

| Offset | Size | Field |
|---|---|---|
| 0 | u32 | this image's own file offset |
| 4 | u16 | width |
| 6 | u16 | height |
| 8 | u32 | format: `0x0200` RGB565 (2 B/px), `0x0301` ARGB6666 (3 B/px) |
| 12 | u32 | LZ4 length L (bytes after this header) |
| 16 | 4 | `02 01 CC CC` |
| 20 | L | LZ4 **block** (no frame), decodes to exactly w*h*bpp |

Pixels, row-major, top-left first:
- `0x0200`: RGB565, u16 little-endian.
- `0x0301`: **ARGB6666** packed in 24 bits, little-endian (`b0 | b1<<8 | b2<<16`): alpha bits
  23-18, red 17-12, green 11-6, blue 5-0. E.g. `28 8A FE` = A63 R40 G40 B40 (light grey glyph),
  `FF FF 03` = A0 (transparent), `00 00 00` = A0. Reading it as RGB565+A8 gives wrong colours.

Images of a set follow each other back to back. Verified: dial 116's preview (type 10) renders as
its gallery picture, and all its elements render in the right colours.

Image-set orders seen:
- digit set, 14: `- . / 0 1 2 3 4 5 6 7 8 9 :`; an element draws a whole number with it
- month, 24: 一月..十二月, then JAN..DEC (watch language picks the half)
- weekday, 14: Chinese Sun..Sat, then English SUN..SAT
- AM/PM, 4: 上午 下午 AM PM
- weather, 34 icons; progress arcs, 11 (0..100 %); battery, 11

## Element types (in progress)

Dial 116 (preview checked: 10:08, MAY 26, 75 %, 24 °C, HR 97, 7645 steps):

| Type | Count | Meaning |
|---|---|---|
| 1, 2, 3 | 1 | hour, minute, second hand, rotate about (233,233) |
| 4 | 14 digits | hour (both digits) |
| 5 | 14 digits | minute |
| 8 | 11 | battery level picture |
| 10 | 1 RGB565 | preview picture |
| 12 | 24 | month name |
| 13 | 14 digits | day of month |
| 15 | 14 | weekday (here: a whole ring per day) |
| 16 | 4 | AM/PM |
| 17 | 1 | background 466x466 |
| 18 | 1 | static picture? TBD |
| 19 | 14 digits | heart rate |
| 20 | 34 | weather icon |
| 21 | 14 digits | temperature |
| 22 | 2 | °C / °F |
| 25 | 14 digits | steps |
| 32 | 11 | steps progress |
| 33 | 14 digits | battery % |
| 34 | 1 | % sign |

All 12 gallery dials in `docs/re/captured/dial-sections-47860.json` checked (1, 41, 43, 53, 76,
95, 103, 116, 129, 132, 148, 149). Header bytes 16-19 always `00 01 FF 03`. Record bytes 14-15
always 0, bytes 20-23 always 0 except hands. Types seen across all of them:

| Type | Meaning | Type | Meaning |
|---|---|---|---|
| 6 | seconds (digits) | 26 | label, 2 imgs zh/en (e.g. STEP) |
| 11 | month number (digits) | 27 | year (digits) |
| 23 | label, 2 imgs zh/en (BATTERY, BPM) | 28 | 1 img, TBD |
| 30 | calories (digits) | 31 | label, 2 imgs zh/en (KACL) |
| 47 | distance (digits, uses `.`) | 48 | distance unit 4 imgs: 公里 英里 KM MI |
| 71 | calories progress, 11 | 8 | battery picture, any count (5, 6, 11) |

Labels 23/26/31 carry whatever word the designer drew; the type only places them.

**Watch rules (found on the watch, 2026-11-05)**: every image must be an EVEN number of pixels
wide and placed at an EVEN x (hands excepted: their x/y is the rotation centre 233,233). All 158
gallery elements obey this; ours with odd width (91, 23, 21) or odd x (75, 281) were silently not
drawn, the rest of the face still was. y and height may be odd. `encodeFaceBin` enforces both.

**Drawing order (found on the watch, 2026-11-05)**: the background (type 17) first, then the
elements in TABLE order, not type order. A table out of type order is accepted: Digits time lists
minute (5), a fixed picture (18), seconds (6), so the dot covers the minute and the seconds sit on
the dot. Type 18 is a single fixed picture.

Layout facts:
- A number element draws all its digits side by side from (x, y), each `w` wide. No sample has a
  separate element per digit, so two digits of one number cannot be stacked or split.
- Dial 1 stacks hour (type 4, 160x216 at 74,17) over minute (type 5, at 74,233): big stacked
  digits work.
- Type 15 can be a whole ring per weekday (dial 116, 76: 150x150 / 134x134).
- Hands: ext bytes `00 <h> <p> <w>`; `p` is not inside the image (139 for h=128), meaning TBD.
- Preview (type 10) is 382x298 RGB565, apparently the middle band of the face.

Open: leading zero for hour, 12/24 h, alignment of shorter numbers (steps), the hand pivot byte.
