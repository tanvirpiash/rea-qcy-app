/** Vendor English strings. `t('add_device')`, `t('about_curversion', '1.0')`, `tArray('quick_reply')`. */

import data from "./en.json";

export type StringKey = keyof typeof data.strings;
export type ArrayKey = keyof typeof data.arrays;

const strings: Record<string, string> = data.strings;

/** Android format specifiers: %s, %d, %1$s, %.1f, %%. */
export function formatString(template: string, args: readonly (string | number)[]): string {
  let next = 0;
  return template.replace(
    /%(?:(\d+)\$)?(?:\.(\d+))?([sdf%])/g,
    (match, position, precision, type) => {
      if (type === "%") return "%";
      const index = position ? Number(position) - 1 : next++;
      const value = args[index];
      if (value === undefined) return match;
      if (type === "f")
        return Number(value).toFixed(precision === undefined ? 6 : Number(precision));
      if (type === "d") return String(Math.trunc(Number(value)));
      return String(value);
    },
  );
}

export function t(key: StringKey, ...args: (string | number)[]): string {
  const template = strings[key] ?? key;
  return args.length === 0 && !template.includes("%%") ? template : formatString(template, args);
}

export const tArray = (key: ArrayKey): readonly string[] => data.arrays[key];
