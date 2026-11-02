/** Lucide glyphs read from the installed package, so generated icons stay the real thing. */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type LucideNode = [tag: string, attributes: Record<string, string>];

const APP = join(import.meta.dir, "..");

/** The package's own icon data, without loading its React Native entry. */
export function lucideNodes(name: string): LucideNode[] {
  const file = join(APP, `node_modules/lucide-react-native/dist/esm/icons/${name}.mjs`);
  const source = readFileSync(file, "utf8");
  const literal = /const __iconData = (\{[\s\S]*?\n\});/.exec(source)?.[1];
  if (!literal) throw new Error(`No icon data in ${file}`);
  return (new Function(`return ${literal}`)() as { node: LucideNode[] }).node;
}

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
const ARC_ARGS = 7;
const isArcFlag = (index: number) => index % ARC_ARGS === 3 || index % ARC_ARGS === 4;

/**
 * SVG lets arc flags run together, as in `a1.5 1.5 0 00-2.4-1.5`. Android's parser reads `00` as one
 * number, so the arc comes up short and the drawable throws while inflating, which in a foreground
 * notification crashes the app on every start. Every number gets its own separator.
 */
export function spaceArcFlags(path: string): string {
  return path.replace(/([aA])([^a-zA-Z]*)/g, (_, command: string, args: string) => {
    const values: string[] = [];
    let rest = args;
    for (;;) {
      rest = rest.replace(/^[\s,]+/, "");
      if (!rest) break;
      const value = isArcFlag(values.length) ? rest[0] : NUMBER.exec(rest)?.[0];
      if (!value) throw new Error(`Bad arc in ${path}`);
      values.push(value);
      rest = rest.slice(value.length);
    }
    if (values.length % ARC_ARGS !== 0) throw new Error(`Bad arc in ${path}`);
    return `${command}${values.join(" ")} `;
  });
}

/** Vector drawables have no circle: two arcs. */
export function vectorPath([tag, attributes]: LucideNode): string {
  if (tag === "path") return spaceArcFlags(attributes.d!);
  if (tag === "circle") {
    const [cx, cy, r] = [attributes.cx, attributes.cy, attributes.r].map(Number) as [
      number,
      number,
      number,
    ];
    return `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
  }
  throw new Error(`Add a conversion for <${tag}>`);
}
