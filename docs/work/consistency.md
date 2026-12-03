# UI consistency pass

Status: done, static only. Nothing was built or seen on a phone. Rules live in `docs/design-system.md`, enforced by `app/src/theme/__tests__/designRules.test.ts`.

## Corners

`radius.control` is gone: `radius` is pill, card, inner. Type `Radius` also keeps `Skeleton rounded` to those three.

| Element | Was | Now |
|---|---|---|
| Button | control | pill |
| SegmentedControl, outer and thumb | control, control - xs | pill |
| ANC mode tabs, outer and tabs | inner + xs, inner | pill (it is a segmented control), side padding 4 to 8 so labels clear the ends |
| ANC skeleton | inner | pill, what it stands in for |
| Both steppers (health, EQ) | control | pill, through `IconButton` |
| Time wheel selection band | control | pill, it indicates |
| OfflineNote strip | control | pill |
| Chart tooltip | control | inner |
| All 8 text inputs | control | inner, through `TextField` |
| Customise row | control | inner |
| Notification app icon and placeholder | raw 8, control / 2 | inner |
| Square watch photo preview | card | inner |
| Skeleton default | control | inner |
| 10 skeletons standing in for cards (hub, permissions, cycle, weather, contacts, city search) | control by default | card |
| EmptyState | no surface | card surface as the rule says, plain when `compact` |

Kept: round watch face previews and avatars are pill. Tiles, sheets and cards are card. Battery tiles, touch action cells, colour options, EQ preview, toasts and the About icon are inner. SVG `rx` on chart marks is left alone.

## Other drift

| Area | Found | Fixed with |
|---|---|---|
| Tiles | `minHeight` 124 watch, 104 buds, 112 modes, each with its own tile code | One `Tile`, 104 (the buds hub must fit a screen); switch tiles use it through `accessory` |
| Rows | Option rows 48 and 52, list rows 56 | `ROW_HEIGHT`, one `OptionSheet` replacing two copies |
| Face rows | Double padding, inset from every other row | Same inset as `ListRow` |
| Pairing card | Rows spaced with a gap instead of card padding | `Section` |
| Row cards | 45 copies of `Card paddingVertical xs` | `Section` |
| Section titles | Three versions: label on watch, heading on health and buds (one without the header role), plus Gallery and Earlier photos | One `SectionTitle` and `Section`, heading style |
| Label and control | Equal gaps, so Display and Goals labels sat as far from their control as from the next | `Labeled`, used in 7 places |
| Stacked buttons | 8 in three places, 12 elsewhere | 12 |
| Sheet content | 16 in two, 12 elsewhere | 12 |
| Text inputs | 8 hand-styled, heights 48 and 52, backgrounds mixed, search with and without an icon | `TextField` |
| Keyboard | Only buds sheets rose above it | Inside `Sheet`, so all do |
| Icon-only buttons | 10 hand-built, sizes 20 to 24, disabled opacity 0.3 and 0.4 | `IconButton` |
| Back button and list bar | Two copies with a magic 52 | Shared in `TopBar.tsx` |
| Icon sizes | 13 sizes, including 12, 16, 22, 26, 28, 44 | `iconSize`, 7 steps |
| Icon stroke | 3 literal 1.75 | `ICON_STROKE` |
| Metric icons | SpO2 was Droplet, Droplets and Wind; stress Zap and Gauge; heart Heart and HeartPulse | `METRIC_ICONS` |
| Offline icon | WifiOff for a Bluetooth link | BluetoothOff |
| Colours | Sheet scrim raw; weight chart in the steps colour; sleep tile repeated the stage tints | `scrim`, accent, `stageColors` |
| Type | EQ axis at raw 10, not on the scale; 2 raw monospace | Caption tokens, `Text mono` |
| Numerals | Phone numbers without tabular figures | `numeric` |
| Notices | 8 hand-built cards, some raised, some not, different text styles | `Notice`, `DeviceNotice` built on it |
| Pills | LastKnownTag and sleep status were separate | `Badge` |
| Empty states | Hidden cards used a separate button; camera permission had no back arrow or top bar; the no-EQ icon was a reset arrow | `EmptyState`, `Screen`, sliders icon |
| Firmware | Watch and buds cards differed | `FirmwareCard`, one wording |
| Refresh spinner | Watch none, buds `tintColor` only, which Android ignores | `useRefreshColors` |
| Spacing | `space.xs + 2`, `space.sm + 2`, 2 px gaps, a spacer at the end of the watch hub | On the scale, spacer removed |
| List screens | Bottom padding ignored the navigation bar | Inset plus 24, as `Screen` |
| Disabled | 0.3, 0.4, 0.45, 0.5, 0.55 | `DISABLED_OPACITY` |
| Danger | Watch: Danger zone rows. Buds: Reset plus a button | Danger zone with rows on both |
| Wording | Unpair and Remove for one action; Open App info; Open settings for notification access; Add alarm and Add an alarm; Could not save that and Could not save; Reset failed; Contacts permission and Camera access; Watch faces and Faces; Unknown and -- | See the wording list in the design system |
| Last known | Tag on Sound, Modes, Power, missing on Touch and EQ | Added |

## Cycle follows the profile

Owner's request. `cycleAvailable(gender)` in `features/health/model/cycle.ts` is the one gate.

- Today and customise: `visibleCards`, `customisableCards`, `hiddenCards`. `keepUnavailable` keeps the stored card in place when a male profile customises.
- Routes: `requireCycle` redirects `/metric/cycle` and `/metric/cycle-edit` home.
- Watch: `pushCycle` and `flushCycle` send nothing. This covers every send: `setMenstrual` has no other caller, and `devices/watchConfig.ts` has no cycle item, so it was not edited.
- Back to female: Today flushes on the gender change, so a record saved meanwhile goes out.
- Checked: the `cycle` in `Alarms.tsx` and `format.ts` is the weekday repeat mask, unrelated. Me and the watch screens have no cycle entry, and export has no cycle table.

## Left

- A cycle record or reminders already sent to a watch stay on it. Clearing them means sending a command, and this change only stops sending.
- ANC tabs are 84 high, so as pills they are large stadiums. Worth a look on the phone.
- Section headings on watch settings are larger than before, and the watch tiles shorter. Same check.
- `Tiles.tsx` `LoadingTile` stays 124: it stands in for a `MetricTile`, not a `Tile`.
