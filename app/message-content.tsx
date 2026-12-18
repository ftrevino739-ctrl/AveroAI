import { Fragment, type ReactNode } from "react";

function inlineNodes(text: string, key: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)/g;
  let last = 0;
  let index = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(text.slice(last, start));
    const token = match[0];
    if (token.startsWith("`")) {
      nodes.push(<code key={key + index} className="inline-code">{token.slice(1, -1)}</code>);
    } else {
      nodes.push(<strong key={key + index}>{token.slice(2, -2)}</strong>);
    }
    last = start + token.length;
    index += 1;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
}

function splitRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

function renderRichText(source: string, key: string): ReactNode[] {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let block = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    if (line.trim().startsWith("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const header = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div className="table-wrap" key={key + block}>
          <table>
            <thead><tr>{header.map((cell, cellIndex) => <th key={cellIndex}>{inlineNodes(cell, key + block + "h" + cellIndex)}</th>)}</tr></thead>
            <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{header.map((_, cellIndex) => <td key={cellIndex}>{inlineNodes(row[cellIndex] || "", key + block + "c" + rowIndex + cellIndex)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      );
      block += 1;
      continue;
    }

    if (/^\s*>/.test(line)) {
      const quoted: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        quoted.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push(<blockquote key={key + block}>{inlineNodes(quoted.join(" "), key + "q" + block)}</blockquote>);
      block += 1;
      continue;
    }

    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const ordered = /^\s*\d+\.\s+/.test(line);
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ""));
        i += 1;
      }
      const List = ordered ? "ol" : "ul";
      blocks.push(<List key={key + block}>{items.map((item, itemIndex) => <li key={itemIndex}>{inlineNodes(item, key + block + "l" + itemIndex)}</li>)}</List>);
      block += 1;
      continue;
    }

    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !lines[i].trim().startsWith("|") && !/^\s*>/.test(lines[i]) && !/^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
      paragraph.push(lines[i]);
      i += 1;
    }
    blocks.push(<p key={key + block}>{inlineNodes(paragraph.join(" "), key + "p" + block)}</p>);
    block += 1;
  }

  return blocks;
}

export function MessageContent({ text }: { text: string }) {
  const parts = text.split(/```/);
  return (
    <>
      {parts.map((part, index) => {
        if (index % 2 === 1) {
          const newline = part.indexOf("\n");
          const label = newline === -1 ? "" : part.slice(0, newline).trim();
          const code = newline === -1 ? part : part.slice(newline + 1).replace(/\n$/, "");
          const language = /^[A-Za-z0-9+.#-]{1,20}$/.test(label) ? label : "";
          const body = language ? code : (label ? label + (newline === -1 ? "" : "\n" + code) : part);
          return (
            <pre className="code-block" key={index}>
              {language ? <span className="code-lang">{language}</span> : null}
              <code>{body}</code>
            </pre>
          );
        }
        return <Fragment key={index}>{renderRichText(part, "t" + index)}</Fragment>;
      })}
    </>
  );
}
