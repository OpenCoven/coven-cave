"use client";

import "@/styles/document-reader.css";

import {
  Fragment,
  createContext,
  createElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { parse, parseInlineContent, type Block, type TextSpan } from "@create-markdown/core";
import { copyText } from "@/lib/clipboard";
import { useAnnouncer } from "@/components/ui/live-region";

type DocumentReaderMarkdownProps = {
  content: string;
  mode?: "rendered" | "raw";
  className?: string;
};

function safeLink(url: string):
  | { href: string }
  | { href: string; target: "_blank"; rel: "noopener noreferrer" }
  | null {
  if (/^#[^\s]*$/.test(url)) return { href: url };
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return {
      href: parsed.href,
      target: "_blank",
      rel: "noopener noreferrer",
    };
  } catch {
    return null;
  }
}

/**
 * Optional `[[wiki-link]]` handling for hosts that index linkable documents
 * (the Memories Library). Without a provider, `[[...]]` stays literal text —
 * every existing reader renders exactly as before.
 */
export type ReaderWikiLinks = {
  /** Whether a link target resolves to a document the host can open. */
  resolves: (target: string) => boolean;
  open: (target: string) => void;
};

export const ReaderWikiLinkContext = createContext<ReaderWikiLinks | null>(null);

// Mirrors `src/lib/wiki-link-parser.ts`: `[[target]]` or `[[target|alias]]`,
// single-line, no nested brackets.
const READER_WIKI_LINK_RE = /\[\[([^[\]\n|]+?)(?:\|([^[\]\n]+?))?\]\]/g;

function renderWikiText(text: string, key: string, wiki: ReaderWikiLinks): ReactNode {
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(READER_WIKI_LINK_RE)) {
    const index = match.index ?? 0;
    const target = (match[1] ?? "").trim();
    if (!target) continue;
    const display = match[2]?.trim() || target;
    if (index > cursor) parts.push(text.slice(cursor, index));
    const linkKey = `${key}:wiki:${index}`;
    parts.push(
      wiki.resolves(target)
        ? createElement(
            "button",
            {
              key: linkKey,
              type: "button",
              className: "document-reader__wikilink focus-ring",
              title: `Open ${target}`,
              onClick: () => wiki.open(target),
            },
            display,
          )
        : createElement(
            "span",
            {
              key: linkKey,
              className: "document-reader__wikilink",
              "data-unresolved": "true",
              title: "No matching Memories doc",
            },
            display,
          ),
    );
    cursor = index + match[0].length;
  }
  if (parts.length === 0) return text;
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

function renderSpan(span: TextSpan, key: string, wiki: ReaderWikiLinks | null = null): ReactNode {
  let content: ReactNode =
    wiki && !span.styles.code && !span.styles.link && span.text.includes("[[")
      ? renderWikiText(span.text, key, wiki)
      : span.text;
  if (span.styles.code) content = createElement("code", null, content);
  if (span.styles.bold) content = createElement("strong", null, content);
  if (span.styles.italic) content = createElement("em", null, content);
  if (span.styles.strikethrough) content = createElement("del", null, content);
  if (span.styles.underline) content = createElement("u", null, content);
  if (span.styles.highlight) content = createElement("mark", null, content);

  const link = span.styles.link && safeLink(span.styles.link.url);
  if (link) content = createElement("a", link, content);
  return createElement(Fragment, { key }, content);
}

function renderInline(
  content: TextSpan[],
  key: string,
  wiki: ReaderWikiLinks | null = null,
): ReactNode[] {
  return content.map((span, index) => renderSpan(span, `${key}:span:${index}`, wiki));
}

function propsOf(block: Block): Record<string, unknown> {
  return block.props as Record<string, unknown>;
}

function renderListItem(
  block: Block,
  key: string,
  wiki: ReaderWikiLinks | null = null,
): ReactNode {
  return createElement(
    "li",
    { key },
    renderInline(block.content, key, wiki),
    block.children.map((child, index) =>
      renderBlockNode(child, `${key}:child:${index}`, wiki)
    ),
  );
}

export function ReaderCodeBlock({
  code,
  language,
}: {
  code: string;
  language?: string;
}) {
  const { announce } = useAnnouncer();
  const [wrap, setWrap] = useState(false);
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    const ok = await copyText(code);
    setCopied(ok);
    announce(ok ? "Code copied." : "Code could not be copied.", ok ? "polite" : "assertive");
    if (ok) window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div
      className="document-reader__code-frame document-reader__wide-block"
      data-wrap={wrap}
    >
      <div className="document-reader__code-toolbar">
        <span className="document-reader__code-language">
          {language || "Plain text"}
        </span>
        <button
          type="button"
          className="document-reader__code-action focus-ring"
          aria-label="Copy code"
          onClick={() => void copy()}
        >
          {copied ? "Copied" : "Copy"}
        </button>
        <button
          type="button"
          className="document-reader__code-action focus-ring"
          aria-label="Wrap code"
          aria-pressed={wrap}
          onClick={() => setWrap((current) => !current)}
        >
          Wrap
        </button>
      </div>
      <pre>
        <code {...(language ? { "data-language": language } : {})}>{code}</code>
      </pre>
    </div>
  );
}

/** A cell holding one name, path or ID with no spaces ("OpenCoven/coven-cave",
 *  "v0.5.25"). It stays on one line rather than splitting at its hyphens or
 *  slashes; a longer token still wraps so a runaway value can't widen the
 *  table without limit (#7073). */
const SINGLE_TERM_MAX = 40;
function isSingleTerm(cell: string): boolean {
  const text = cell.trim();
  return text.length > 0 && text.length <= SINGLE_TERM_MAX && !/\s/.test(text);
}

export function ReaderTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: string[][];
}) {
  const wiki = useContext(ReaderWikiLinkContext);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [more, setMore] = useState({ before: false, after: false });
  // A table wider than the column fades at each edge that has more to scroll
  // to, so cut-off columns read as "keep going" rather than missing (#7073).
  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const update = () => {
      const hidden = frame.scrollWidth - frame.clientWidth;
      const before = frame.scrollLeft > 1;
      const after = hidden - frame.scrollLeft > 1;
      setMore((current) => (current.before === before && current.after === after ? current : { before, after }));
    };
    update();
    frame.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(frame);
    const table = frame.querySelector("table");
    if (table) observer?.observe(table);
    return () => {
      frame.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, []);
  return (
    <div
      ref={frameRef}
      className="document-reader__table-frame document-reader__wide-block focus-ring"
      role="region"
      aria-label="Scrollable table"
      tabIndex={0}
      data-more-before={more.before ? "" : undefined}
      data-more-after={more.after ? "" : undefined}
    >
      <table>
        <thead>
          <tr>
            {headers.map((header, index) => (
              <th key={`header:${index}`} scope="col">
                {renderInline(parseInlineContent(header), `header:${index}`, wiki)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={`row:${rowIndex}`}>
              {row.map((cell, cellIndex) => (
                <td key={`cell:${rowIndex}:${cellIndex}`} data-single-term={isSingleTerm(cell) ? "" : undefined}>{renderInline(parseInlineContent(cell), `cell:${rowIndex}:${cellIndex}`, wiki)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function renderBlockNode(
  block: Block,
  key: string,
  wiki: ReaderWikiLinks | null = null,
): ReactNode {
  const children = block.children.map((child, index) =>
    renderBlockNode(child, `${key}:child:${index}`, wiki)
  );
  switch (block.type) {
    case "paragraph":
      return createElement(
        "p",
        { key, className: "document-reader__paragraph" },
        renderInline(block.content, key, wiki),
        children,
      );
    case "heading": {
      const level = propsOf(block).level;
      const tag = typeof level === "number" && level >= 1 && level <= 6
        ? `h${level}`
        : "h2";
      return createElement(
        tag,
        { key, className: "document-reader__heading" },
        renderInline(block.content, key, wiki),
        children,
      );
    }
    case "bulletList":
      return createElement(
        "ul",
        { key, className: "document-reader__list document-reader__list--unordered" },
        block.children.map((child, index) =>
          renderListItem(child, `${key}:item:${index}`, wiki)
        ),
      );
    case "numberedList":
      return createElement(
        "ol",
        { key, className: "document-reader__list document-reader__list--ordered" },
        block.children.map((child, index) =>
          renderListItem(child, `${key}:item:${index}`, wiki)
        ),
      );
    case "checkList":
      return createElement(
        "ul",
        { key, className: "document-reader__list document-reader__list--tasks" },
        createElement(
          "li",
          null,
          createElement(
            "label",
            null,
            createElement("input", {
              type: "checkbox",
              checked: propsOf(block).checked === true,
              disabled: true,
              readOnly: true,
            }),
            renderInline(block.content, key, wiki),
          ),
          children,
        ),
      );
    case "codeBlock": {
      const language = propsOf(block).language;
      return createElement(ReaderCodeBlock, {
        key,
        code: block.content.map((span) => span.text).join(""),
        language: typeof language === "string" && language ? language : undefined,
      });
    }

    case "blockquote":
      return createElement(
        "blockquote",
        { key, className: "document-reader__blockquote" },
        renderInline(block.content, key, wiki),
        children,
      );
    case "table": {
      const props = propsOf(block);
      const headers = Array.isArray(props.headers)
        ? props.headers.filter((value): value is string => typeof value === "string")
        : [];
      const rows = Array.isArray(props.rows)
        ? props.rows.filter(
            (row): row is string[] =>
              Array.isArray(row) && row.every((value) => typeof value === "string"),
          )
        : [];
      return createElement(ReaderTable, { key, headers, rows });
    }
    case "image": {
      const alt = propsOf(block).alt;
      return createElement(
        "p",
        { key, className: "document-reader__paragraph" },
        `[Image: ${typeof alt === "string" && alt.trim() ? alt : "image"}]`,
      );
    }
    case "divider":
      return createElement("hr", { key, className: "document-reader__divider" });
    case "callout": {
      const calloutType = propsOf(block).type;
      return createElement(
        "aside",
        {
          key,
          role: "note",
          className: "document-reader__callout",
          "data-callout":
            typeof calloutType === "string" ? calloutType : "note",
        },
        renderInline(block.content, key, wiki),
        children,
      );
    }
  }
}

export function MarkdownReaderBlock({
  block,
  blockKey,
}: {
  block: Block;
  blockKey: string;
}) {
  const wiki = useContext(ReaderWikiLinkContext);
  return renderBlockNode(block, blockKey, wiki);
}

export function DocumentReaderMarkdown({
  content,
  mode = "rendered",
  className,
}: DocumentReaderMarkdownProps) {
  if (mode === "raw") {
    return createElement(
      "pre",
      { className },
      createElement("code", null, content),
    );
  }
  return createElement(
    "div",
    { className },
    parse(content).map((block, index) =>
      renderBlockNode(block, `block:${index}`)
    ),
  );
}
