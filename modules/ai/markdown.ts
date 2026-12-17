export type MarkdownBlock =
  | { type: "paragraph"; parts: MarkdownPart[] }
  | { type: "code"; text: string }
  | { type: "list"; items: MarkdownPart[][] };

export type MarkdownPart = { type: "text" | "code" | "strong"; text: string };

function parts(source: string): MarkdownPart[] {
  const pieces = source.split(/(`[^`\n]+`|\*\*[^*]+\*\*)/g).filter(Boolean);
  return pieces.map((piece) => {
    if (piece.startsWith("`") && piece.endsWith("`")) return { type: "code" as const, text: piece.slice(1, -1) };
    if (piece.startsWith("**") && piece.endsWith("**")) return { type: "strong" as const, text: piece.slice(2, -2) };
    return { type: "text" as const, text: piece };
  });
}

export function markdownBlocks(source: string): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  let code: string[] | null = null;
  let list: string[] | null = null;
  const flushList = () => {
    if (!list?.length) return;
    blocks.push({ type: "list", items: list.map((item) => parts(item)) });
    list = null;
  };
  for (const line of lines) {
    if (line.startsWith("```")) {
      flushList();
      if (code) {
        blocks.push({ type: "code", text: code.join("\n") });
        code = null;
      } else code = [];
      continue;
    }
    if (code) {
      code.push(line);
      continue;
    }
    const item = /^(?:[-*]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      list ??= [];
      list.push(item[1]);
      continue;
    }
    flushList();
    if (!line.trim()) continue;
    blocks.push({ type: "paragraph", parts: parts(line) });
  }
  if (code) blocks.push({ type: "code", text: code.join("\n") });
  flushList();
  return blocks;
}
