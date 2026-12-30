"use client";

import { Fragment, useState, type ReactNode } from "react";

type Block =
  | { type: "heading"; level: number; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; ordered: boolean; items: { text: string; indent: number }[] }
  | { type: "quote"; text: string }
  | { type: "code"; text: string; lang: string }
  | { type: "table"; header: string[]; rows: string[][] }
  | { type: "hr" };

/** 解析行内 Markdown：**粗体**、*斜体*、`行内代码`。 */
function renderInline(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return <strong key={idx} className="font-semibold text-gray-900">{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code key={idx} className="rounded bg-gray-100 px-1 py-0.5 font-mono text-[0.85em] text-rose-700">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return <em key={idx}>{part.slice(1, -1)}</em>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function splitRow(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

/** 把 Markdown 文本解析成块级结构，供 React 直接渲染（不使用 dangerouslySetInnerHTML）。 */
function parseMarkdown(md: string): Block[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks: Block[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 代码块
    const fence = line.match(/^\s*```(.*)$/);
    if (fence) {
      const lang = fence[1].trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: "code", lang, text: codeLines.join("\n") });
      continue;
    }

    // 标题
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      blocks.push({ type: "heading", level: heading[1].length, text: heading[2].trim() });
      i += 1;
      continue;
    }

    // 水平线
    if (/^\s*(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    // 引用
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "quote", text: quoteLines.join("\n") });
      continue;
    }

    // 表格（表头 + 分隔行）
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      lines[i + 1].includes("-") &&
      /^\|?[\s:|-]+\|?$/.test(lines[i + 1])
    ) {
      const header = splitRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(splitRow(lines[i]));
        i += 1;
      }
      blocks.push({ type: "table", header, rows });
      continue;
    }

    // 有序/无序列表
    const bullet = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (bullet) {
      const ordered = /\d+\./.test(bullet[2]);
      const items: { text: string; indent: number }[] = [];
      while (i < lines.length) {
        const match = lines[i].match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
        if (!match || (/\d+\./.test(match[2]) !== ordered)) break;
        items.push({ text: match[3], indent: Math.floor(match[1].length / 2) });
        i += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    // 普通段落：合并连续非空且非特殊开头的行
    const paraLines: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      if (
        !cur.trim() ||
        /^(#{1,6})\s+/.test(cur) ||
        /^\s*```/.test(cur) ||
        /^\s*>\s?/.test(cur) ||
        /^\s*(?:---+|\*\*\*+|___+)\s*$/.test(cur) ||
        /^\s*(?:[-*+]|\d+\.)\s+/.test(cur)
      ) {
        break;
      }
      paraLines.push(cur.trim());
      i += 1;
    }
    if (paraLines.length) blocks.push({ type: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}

/** Markdown 正文渲染（标题、列表、表格、引用、代码块、粗体/斜体/行内代码）。 */
export function MarkdownView({ md }: { md: string }) {
  const blocks = parseMarkdown(md);
  return (
    <div className="space-y-3 text-sm leading-relaxed text-gray-800">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case "heading": {
            const size =
              block.level === 1
                ? "text-xl font-bold text-gray-900 border-b pb-2"
                : block.level === 2
                  ? "text-base font-bold text-gray-900 mt-5 first:mt-0"
                  : "text-sm font-semibold text-gray-900 mt-3 first:mt-0";
            return (
              <div key={idx} className={size}>
                {renderInline(block.text)}
              </div>
            );
          }
          case "paragraph":
            return <p key={idx}>{renderInline(block.text)}</p>;
          case "quote":
            return (
              <blockquote
                key={idx}
                className="border-l-4 border-blue-300 bg-blue-50/60 py-1 pl-3 text-gray-700"
              >
                {renderInline(block.text)}
              </blockquote>
            );
          case "code":
            return (
              <pre key={idx} className="overflow-x-auto rounded bg-gray-900 p-3 text-xs text-gray-100">
                <code>{block.text}</code>
              </pre>
            );
          case "table":
            return (
              <div key={idx} className="overflow-x-auto rounded border">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-gray-50">
                    <tr>
                      {block.header.map((cell, c) => (
                        <th key={c} className="border-b px-2.5 py-1.5 font-semibold text-gray-700">
                          {renderInline(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr key={r} className="border-b last:border-b-0">
                        {row.map((cell, c) => (
                          <td key={c} className="px-2.5 py-1.5 align-top text-gray-700">
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            return (
              <Tag
                key={idx}
                className={`space-y-1 pl-5 ${block.ordered ? "list-decimal" : "list-disc"}`}
              >
                {block.items.map((item, n) => (
                  <li key={n} style={{ paddingLeft: item.indent * 12 }}>
                    {renderInline(item.text)}
                  </li>
                ))}
              </Tag>
            );
          }
          case "hr":
            return <hr key={idx} className="border-gray-200" />;
        }
      })}
    </div>
  );
}

/**
 * 世界观 Markdown 文档卡片：支持预览/编辑切换、复制原文、下载 .md 与打开服务端 .md 文档。
 * 手动编辑保存会写回草稿的 worldviewMd 并落库，作为后续阶段的权威设定。
 */
export function MarkdownDoc({
  md,
  docUrl,
  onSave,
  disabled,
  streaming = false,
}: {
  md: string;
  /** /api/story/worldview-md?ideaId=...，用于直接在浏览器打开或下载最新落库版本。 */
  docUrl: string;
  onSave?: (md: string) => void;
  disabled?: boolean;
  streaming?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [draftText, setDraftText] = useState(md);
  const [copied, setCopied] = useState(false);

  const startEdit = () => {
    setDraftText(md);
    setEditing(true);
  };

  const save = () => {
    onSave?.(draftText);
    setEditing(false);
  };

  const copy = async () => {
    await navigator.clipboard?.writeText(md);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  const download = () => {
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "世界观设定.md";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-lg border bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-gray-50 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-gray-800">世界观文档</span>
          <span className="rounded bg-gray-200 px-1.5 py-0.5 font-mono text-[11px] text-gray-600">
            .md
          </span>
          {streaming && <span className="text-xs text-blue-600">正在生成…</span>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {!editing && !streaming && onSave && (
            <button
              type="button"
              onClick={startEdit}
              disabled={disabled}
              className="rounded border px-2 py-1 text-gray-600 hover:bg-white disabled:opacity-40"
            >
              编辑
            </button>
          )}
          <button
            type="button"
            onClick={() => void copy()}
            disabled={!md || streaming}
            className="rounded border px-2 py-1 text-gray-600 hover:bg-white disabled:opacity-40"
          >
            {copied ? "已复制" : "复制"}
          </button>
          <button
            type="button"
            onClick={download}
            disabled={!md || streaming}
            className="rounded border px-2 py-1 text-gray-600 hover:bg-white disabled:opacity-40"
          >
            下载 .md
          </button>
          <a
            href={docUrl}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!md}
            className={`rounded border px-2 py-1 text-gray-600 hover:bg-white ${
              !md ? "pointer-events-none opacity-40" : ""
            }`}
          >
            打开文档
          </a>
        </div>
      </div>

      {editing ? (
        <div className="p-4">
          <textarea
            className="min-h-105 w-full rounded border p-3 font-mono text-xs leading-relaxed focus:border-blue-400 focus:outline-none"
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
          />
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="rounded border px-3 py-1.5 text-xs text-gray-600 hover:bg-gray-50"
            >
              取消
            </button>
            <button
              type="button"
              onClick={save}
              className="rounded bg-blue-500 px-3 py-1.5 text-xs text-white hover:bg-blue-600"
            >
              保存世界观
            </button>
          </div>
        </div>
      ) : md.trim() ? (
        <div className="max-h-[65vh] overflow-y-auto p-5">
          <MarkdownView md={md} />
        </div>
      ) : (
        <div className="p-10 text-center text-sm text-gray-400">
          世界观文档尚未生成，点击「生成世界观」开始扩展
        </div>
      )}
    </div>
  );
}
