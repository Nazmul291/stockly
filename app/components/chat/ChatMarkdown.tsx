import { Fragment, type ReactNode } from "react";
import { parseMarkdown, type Inline } from "../../lib/markdown-lite";

// Renders the Markdown subset the assistant replies in. Every node becomes a
// React element — there is no HTML string anywhere in this file, so untrusted
// model output can't inject markup no matter what it contains.

function renderInline(nodes: Inline[]): ReactNode {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
        return <Fragment key={i}>{node.value}</Fragment>;
      case "break":
        return <br key={i} />;
      case "bold":
        return <strong key={i} style={{ fontWeight: 700 }}>{renderInline(node.children)}</strong>;
      case "italic":
        return <em key={i}>{renderInline(node.children)}</em>;
      case "code":
        return (
          <code
            key={i}
            style={{
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: "0.92em",
              background: "rgba(127,127,127,0.16)",
              borderRadius: 4,
              padding: "1px 4px",
            }}
          >
            {node.value}
          </code>
        );
      case "link":
        return (
          <a
            key={i}
            href={node.href}
            target="_blank"
            // noopener keeps the opened tab from touching window.opener.
            rel="noopener noreferrer"
            style={{ color: "inherit", textDecoration: "underline" }}
          >
            {renderInline(node.children)}
          </a>
        );
    }
  });
}

export function ChatMarkdown({ text }: { text: string }) {
  const blocks = parseMarkdown(text);

  return (
    <>
      {blocks.map((block, i) => {
        // Margins collapse at the edges so a single-paragraph reply — the
        // common case — sits flush in its bubble.
        const spacing = { margin: i === 0 ? "0 0 0" : "8px 0 0" };

        if (block.type === "heading") {
          // A label above the text it introduces, not a page title — the
          // bubble is small, so weight and spacing carry it rather than size.
          return (
            <div
              key={i}
              style={{ ...spacing, fontWeight: 700, marginTop: i === 0 ? 0 : 10 }}
            >
              {renderInline(block.children)}
            </div>
          );
        }

        if (block.type === "paragraph") {
          return <p key={i} style={spacing}>{renderInline(block.children)}</p>;
        }

        const List = block.ordered ? "ol" : "ul";
        return (
          <List key={i} style={{ ...spacing, paddingLeft: 18 }}>
            {block.items.map((item, j) => (
              <li key={j} style={{ margin: j === 0 ? 0 : "3px 0 0" }}>
                {renderInline(item)}
              </li>
            ))}
          </List>
        );
      })}
    </>
  );
}
