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

/** Vector drawables have no circle: two arcs. */
export function vectorPath([tag, attributes]: LucideNode): string {
  if (tag === "path") return attributes.d!;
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
