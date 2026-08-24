// A deliberately small Markdown subset, for rendering assistant replies in
// the chat bubbles.
//
// The model answers in Markdown whether or not you ask it not to, so support
// replies were arriving with literal "**Enterprise**" and "- " in them. This
// parses the handful of constructs that actually show up in a two-paragraph
// support answer: bold, italic, inline code, links, and bullet/numbered
// lists. Anything else is left as plain text.
//
// Why a parser and not a regex-to-HTML pass: the output here is rendered as
// React elements (see ChatMarkdown.tsx), never as an HTML string. Model
// output is untrusted — it can quote whatever a merchant typed — and going
// through dangerouslySetInnerHTML would mean shipping a sanitizer to make it
// safe. Returning a tree makes injection structurally impossible instead.
//
// Unterminated markers are intentionally *not* an error: they render as the
// literal characters. That matters while a reply is still streaming in, when
// the text legitimately ends mid-token as "**Enter".

export type Inline =
  | { type: "text"; value: string }
  | { type: "break" }
  | { type: "bold"; children: Inline[] }
  | { type: "italic"; children: Inline[] }
  | { type: "code"; value: string }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "paragraph"; children: Inline[] }
  | { type: "heading"; children: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] };

// Only schemes that are safe to put in an href. A model repeating a
// "javascript:" or "data:" URL back at the merchant must never become a
// clickable version of itself.
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

const BULLET = /^\s*[-*+]\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const ATX_HEADING = /^#{1,6}\s+(.*)$/;

// A line that is nothing but one bold span is a title, not a sentence — the
// model writes "**Notification Center**" on its own line and means it as a
// heading. Treated as prose it got swallowed into the paragraph below it and
// rendered mid-row, which is not what it was trying to say.
const BOLD_ONLY_LINE = /^(?:\*\*|__)(.+?)(?:\*\*|__)$/;

export function parseMarkdown(src: string): Block[] {
  const blocks: Block[] = [];
  const lines = (src ?? "").replace(/\r\n?/g, "\n").split("\n");

  let paragraph: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    // Line breaks are preserved rather than collapsed into spaces. Strict
    // Markdown would rejoin them, but these replies aren't hand-wrapped prose
    // — every newline the model emits is one it meant.
    const children: Inline[] = [];
    paragraph.forEach((line, i) => {
      if (i > 0) children.push({ type: "break" });
      children.push(...parseInline(line));
    });
    blocks.push({ type: "paragraph", children });
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    blocks.push({ type: "list", ordered: list.ordered, items: list.items.map(parseInline) });
    list = null;
  };

  for (const raw of lines) {
    const line = raw.trimEnd();

    if (line.trim() === "") {
      flushParagraph();
      flushList();
      continue;
    }

    const heading = ATX_HEADING.exec(line) ?? BOLD_ONLY_LINE.exec(line.trim());
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ type: "heading", children: parseInline(heading[1].trim()) });
      continue;
    }

    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);

    if (bullet || numbered) {
      flushParagraph();
      const ordered = !!numbered;
      const text = (bullet ?? numbered)![1];
      // A change of list type starts a new list rather than mixing markers.
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push(text);
      continue;
    }

    flushList();
    paragraph.push(line);
  }

  flushParagraph();
  flushList();
  return blocks;
}

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let buf = "";
  let i = 0;

  const flush = () => {
    if (buf) out.push({ type: "text", value: buf });
    buf = "";
  };

  // Finds the closing marker, treating "not found" as "this was never a
  // marker" so the opener survives as literal text.
  const closeAt = (marker: string, from: number): number => src.indexOf(marker, from);

  const isWordChar = (c: string | undefined) => !!c && /[A-Za-z0-9]/.test(c);

  // Underscores bounded by word characters are part of the word, not
  // emphasis: field_name_here must survive intact, and identifiers like that
  // turn up constantly in support answers. Asterisks don't need this rule —
  // they're already excluded by the "no space after the opener" check, which
  // is what stops "2 * 3 * 4" from italicising.
  const underscoreIsEmphasis = (start: number, end: number, len: number) =>
    !isWordChar(src[start - 1]) && !isWordChar(src[end + len]);

  while (i < src.length) {
    const rest = src.slice(i);

    // Escapes first, so \** is a literal asterisk pair.
    if (rest[0] === "\\" && rest.length > 1) {
      buf += rest[1];
      i += 2;
      continue;
    }

    if (rest.startsWith("`")) {
      const end = closeAt("`", i + 1);
      if (end > i) {
        flush();
        out.push({ type: "code", value: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (rest.startsWith("**") || rest.startsWith("__")) {
      const marker = rest.slice(0, 2);
      const end = closeAt(marker, i + 2);
      if (end > i + 1 && (marker === "**" || underscoreIsEmphasis(i, end, 2))) {
        flush();
        out.push({ type: "bold", children: parseInline(src.slice(i + 2, end)) });
        i = end + 2;
        continue;
      }
    }

    if (rest.startsWith("*") || rest.startsWith("_")) {
      const marker = rest[0];
      const end = closeAt(marker, i + 1);
      // Reject the empty span, a marker followed by whitespace, and
      // intraword underscores.
      if (
        end > i + 1 &&
        !/\s/.test(src[i + 1]) &&
        (marker === "*" || underscoreIsEmphasis(i, end, 1))
      ) {
        flush();
        out.push({ type: "italic", children: parseInline(src.slice(i + 1, end)) });
        i = end + 1;
        continue;
      }
    }

    if (rest.startsWith("[")) {
      const match = /^\[([^\]]*)\]\(([^)\s]+)\)/.exec(rest);
      if (match) {
        const [whole, label, href] = match;
        flush();
        if (SAFE_LINK.test(href)) {
          out.push({ type: "link", href, children: parseInline(label) });
        } else {
          // Unsafe scheme: show what it said, don't make it clickable.
          out.push({ type: "text", value: `${label} (${href})` });
        }
        i += whole.length;
        continue;
      }
    }

    buf += src[i];
    i += 1;
  }

  flush();
  return out;
}

// Flattens Markdown to readable plain text, for places that can only show a
// single unstyled line — the inbox preview under each conversation. Rendering
// bold there is pointless (the line is truncated with an ellipsis anyway) but
// leaving the raw "**" in is exactly the noise this module exists to remove.
export function toPlainText(src: string): string {
  const inlineText = (nodes: Inline[]): string =>
    nodes
      .map((n) =>
        n.type === "text" ? n.value
        : n.type === "code" ? n.value
        : n.type === "break" ? " "
        : inlineText(n.children),
      )
      .join("");

  return parseMarkdown(src)
    .map((block) =>
      block.type === "list" ? block.items.map(inlineText).join(" · ") : inlineText(block.children),
    )
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}
