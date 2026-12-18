import { createElement } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Treat model text as untrusted Markdown. Raw HTML is omitted and the
 * renderer's default URL policy rejects script and data protocols. */
export function AssistantMarkdown({ source }: { source: string }) {
  return createElement(ReactMarkdown, {
    remarkPlugins: [remarkGfm],
    skipHtml: true,
    disallowedElements: ["img"],
    components: {
      table: ({ children }) => createElement("div", { className: "diagram-ai-table" }, createElement("table", null, children)),
      a: ({ href, children }) => createElement("a", { href, target: "_blank", rel: "noopener noreferrer" }, children),
    },
  }, source);
}
