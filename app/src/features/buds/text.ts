/** Server strings to clean text. No WebView, and nothing here renders markup. */

const ENTITIES: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

/** `<br/>` becomes a line, other tags go, and the full-width colon reads as a colon. */
export function cleanInfoText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&[a-z#0-9]+;/gi, (entity) => ENTITIES[entity.toLowerCase()] ?? entity)
    .replace(/：\s*/g, ": ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();
}

/** Panel option text: `5Minute` to `5 minutes`, curly apostrophes to straight ones. */
export function cleanOptionLabel(label: string): string {
  const minutes = /^(\d+)\s*min(?:ute)?s?$/i.exec(label.trim());
  if (minutes) return `${minutes[1]} ${minutes[1] === "1" ? "minute" : "minutes"}`;
  return label.replace(/[‘’]/g, "'").trim();
}

/** Vendor `Not work` is the "nothing happens" choice. */
export function cleanKeyFunctionName(name: string): string {
  return name === "Not work" ? "No action" : name;
}

export function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}
