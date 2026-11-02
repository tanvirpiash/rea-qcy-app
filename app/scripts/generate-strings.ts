/** Trims docs/re/strings.en.json into src/strings/en.json. Run with `bun`. */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const APP = join(import.meta.dir, "..");
const source = JSON.parse(
  readFileSync(join(APP, "..", "docs", "re", "strings.en.json"), "utf8"),
) as Record<string, string | string[]>;

/** Library strings and excluded features (ui-inventory 1.13). */
const DROP = [
  /^(N|mtrl|abc|material|ucrop|crop|smssdk|x|hw|en|video)_/,
  /^(login|register|forget|user_login|password_tips|emailaddress|toast_login|toast_errorphone)/,
  /(^|_)(share|discover|shop|advert|wechat|weibo|facebook_login|qrcode|feedback|faceback)(_|$)/i,
  /^(question_|malfunctioning_|upload_image|no_feedback|v2_tabbar_(ai|discover|shop))/,
  /^(ota_|LowBatteryWarning)/,
  /exercise|workout|sport|location|gps|sharesdk/i,
];
const KEEP_ARRAYS = new Set([
  "month_string_array",
  "phone_select",
  "phone_tips",
  "quick_reply",
  "remind_method",
  "schedule_category",
  "week_string_array",
  "weight_decimal",
]);
const CJK = /[぀-ヿ一-鿿]/;

const strings: Record<string, string> = {};
const arrays: Record<string, string[]> = {};
for (const [name, value] of Object.entries(source)) {
  if (name.startsWith("array:")) {
    const key = name.slice("array:".length);
    if (KEEP_ARRAYS.has(key) && Array.isArray(value)) arrays[key] = value;
  } else if (typeof value === "string" && name && !CJK.test(value)) {
    if (!DROP.some((pattern) => pattern.test(name))) strings[name] = value;
  }
}
writeFileSync(join(APP, "src", "strings", "en.json"), JSON.stringify({ strings, arrays }, null, 0));
console.log(`${Object.keys(strings).length} strings, ${Object.keys(arrays).length} arrays`);
