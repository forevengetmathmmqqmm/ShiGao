"use client";

import { buildWritingSections } from "@/lib/story-format";
import type { BookDraft } from "@/lib/story-schema";

/** 写作记录分区卡片：按设定/大纲/章节指引分组展示，并支持一键复制全部。 */
export function WritingSections({ draft }: { draft: BookDraft }) {
  const sections = buildWritingSections(draft);
  if (sections.length === 0) {
    return (
      <div className="py-12 text-center text-sm text-gray-400">
        这个脑洞还没有写作记录（设定、大纲与章节指引会出现在这里）
      </div>
    );
  }
  const allWritingText = sections.map((s) => `## ${s.title}\n${s.content}`).join("\n\n");

  return (
    <>
      <div className="mb-3 flex justify-end">
        <button
          onClick={() => void navigator.clipboard?.writeText(allWritingText)}
          className="rounded border px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50"
        >
          复制全部写作记录
        </button>
      </div>
      <div className="space-y-4">
        {sections.map((section) => (
          <div key={section.title} className="rounded border">
            <div className="border-b bg-gray-50 px-3 py-2 text-sm font-medium text-gray-700">
              {section.title}
            </div>
            <pre className="whitespace-pre-wrap wrap-break-word p-3 font-sans text-sm leading-relaxed text-gray-800">
              {section.content}
            </pre>
          </div>
        ))}
      </div>
    </>
  );
}
