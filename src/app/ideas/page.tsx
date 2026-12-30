"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useStoryStore } from "@/store/storyStore";
import { ChatBubble } from "@/components/ChatBubble";
import { WritingSections } from "@/components/WritingSections";
import { PHASE_LABEL, buildChatDisplay, buildWritingSections, writingCount } from "@/lib/story-format";
import type { BookDraft } from "@/lib/story-schema";

type Tab = "chat" | "writing";

/** 脑洞集锦：集中管理所有历史脑洞，切换脑洞即可查看对应的聊天记录与写作记录。 */
export default function IdeasPage() {
  const router = useRouter();
  const {
    drafts,
    activeId,
    hydrate,
    hydrated,
    syncError,
    selectIdea,
    startNewIdea,
    renameIdea,
    deleteIdea,
  } = useStoryStore();
  const [tab, setTab] = useState<Tab>("chat");
  const [keyword, setKeyword] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  // 从服务端加载脑洞列表（含旧 localStorage 数据迁移）后再渲染。
  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  const active = drafts.find((d) => d.id === activeId) ?? drafts[0];
  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return drafts;
    return drafts.filter(
      (d) => d.title.toLowerCase().includes(q) || d.rawIdea.toLowerCase().includes(q)
    );
  }, [drafts, keyword]);

  const beginRename = (d: BookDraft) => {
    setEditingId(d.id);
    setEditTitle(d.title);
  };

  const commitRename = () => {
    if (editingId) renameIdea(editingId, editTitle);
    setEditingId(null);
  };

  const handleDelete = (d: BookDraft) => {
    if (!window.confirm(`确定删除脑洞「${d.title}」吗？其聊天记录与写作记录将一并删除。`)) return;
    void deleteIdea(d.id);
  };

  const handleNewIdea = async () => {
    await startNewIdea();
    router.push("/");
  };

  if (!hydrated) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-gray-50 text-sm text-gray-400">
        正在加载脑洞集锦…
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
          <div>
            <h1 className="text-xl font-bold text-gray-900">拾稿｜脑洞集锦</h1>
            <p className="text-xs text-gray-500">所有灵感与创作记录都在这里，选择一个脑洞即可回看</p>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/"
              className="rounded border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-50"
            >
              返回创作助手
            </Link>
            <button
              onClick={handleNewIdea}
              className="rounded bg-blue-500 px-3 py-1.5 text-sm text-white hover:bg-blue-600"
            >
              + 新脑洞
            </button>
          </div>
        </div>
      </header>

      {syncError && (
        <div className="mx-auto mt-4 flex max-w-6xl items-center justify-between gap-3 rounded border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          <span>{syncError}</span>
          <button onClick={() => void hydrate()} className="shrink-0 underline">
            重试加载
          </button>
        </div>
      )}

      <div className="mx-auto flex max-w-6xl flex-col gap-5 p-6 md:flex-row">
        {/* 左侧：脑洞列表 */}
        <aside className="w-full shrink-0 md:w-72">
          <div className="rounded-lg border bg-white">
            <div className="border-b p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-700">历史脑洞</span>
                <span className="text-xs text-gray-400">共 {drafts.length} 个</span>
              </div>
              <input
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
                placeholder="搜索脑洞…"
                className="w-full rounded border px-2.5 py-1.5 text-sm focus:border-blue-400 focus:outline-none"
              />
            </div>
            <div className="max-h-[70vh] divide-y overflow-y-auto">
              {filtered.length === 0 && (
                <div className="p-4 text-center text-sm text-gray-400">没有匹配的脑洞</div>
              )}
              {filtered.map((d) => {
                const selected = active?.id === d.id;
                return (
                  <div
                    key={d.id}
                    onClick={() => selectIdea(d.id)}
                    className={`cursor-pointer p-3 transition-colors ${
                      selected ? "bg-blue-50" : "hover:bg-gray-50"
                    }`}
                  >
                    {editingId === d.id ? (
                      <div onClick={(e) => e.stopPropagation()}>
                        <input
                          autoFocus
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") commitRename();
                            if (e.key === "Escape") setEditingId(null);
                          }}
                          onBlur={commitRename}
                          className="w-full rounded border px-2 py-1 text-sm focus:border-blue-400 focus:outline-none"
                        />
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div
                            className={`truncate text-sm font-medium ${
                              selected ? "text-blue-700" : "text-gray-800"
                            }`}
                          >
                            {d.title}
                          </div>
                          {d.rawIdea.trim() && (
                            <div className="mt-1 line-clamp-2 text-xs text-gray-500">
                              {d.rawIdea}
                            </div>
                          )}
                        </div>
                        <div
                          className="flex shrink-0 gap-1 opacity-60 transition-opacity hover:opacity-100"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => beginRename(d)}
                            title="重命名"
                            aria-label="重命名脑洞"
                            className="rounded px-1.5 py-0.5 text-xs text-gray-400 hover:bg-white hover:text-blue-600"
                          >
                            改
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(d)}
                            title="删除脑洞"
                            aria-label="删除脑洞"
                            className="rounded px-1.5 py-0.5 text-xs text-gray-400 hover:bg-white hover:text-red-600"
                          >
                            删
                          </button>
                        </div>
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-2 text-[11px] text-gray-400">
                      <span className="rounded bg-gray-100 px-1.5 py-0.5">
                        {PHASE_LABEL[d.phase]}
                      </span>
                      <span>对话 {buildChatDisplay(d).length}</span>
                      <span>写作 {writingCount(d)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </aside>

        {/* 右侧：当前脑洞的聊天记录与写作记录 */}
        <section className="min-w-0 flex-1">
          {!active ? (
            <div className="rounded-lg border bg-white p-10 text-center text-sm text-gray-400">
              还没有脑洞，点击右上角「+ 新脑洞」开始吧
            </div>
          ) : (
            <div className="rounded-lg border bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b p-4">
                <div className="min-w-0">
                  <h2 className="truncate text-lg font-semibold text-gray-900">{active.title}</h2>
                  <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                    <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-700">
                      {PHASE_LABEL[active.phase]}
                    </span>
                    <span>聊天 {buildChatDisplay(active).length} 条</span>
                    <span>写作 {buildWritingSections(active).length} 组</span>
                  </div>
                </div>
                <Link
                  href="/"
                  className="rounded bg-blue-500 px-3 py-1.5 text-sm text-white hover:bg-blue-600"
                >
                  继续创作这个脑洞
                </Link>
              </div>

              <div className="flex gap-1 border-b px-4">
                {(
                  [
                    { key: "chat", label: "聊天记录" },
                    { key: "writing", label: "写作记录" },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    onClick={() => setTab(item.key)}
                    className={`border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
                      tab === item.key
                        ? "border-blue-500 text-blue-600"
                        : "border-transparent text-gray-500 hover:text-gray-800"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {tab === "chat" ? (
                <div className="max-h-[65vh] overflow-y-auto p-5">
                  {(() => {
                    const display = buildChatDisplay(active);
                    return display.length === 0 ? (
                      <div className="py-12 text-center text-sm text-gray-400">
                        这个脑洞还没有聊天记录
                      </div>
                    ) : (
                      display.map((msg, idx) => (
                        <ChatBubble
                          key={idx}
                          role={msg.role}
                          content={msg.content}
                          label={msg.isIdea ? "脑洞" : undefined}
                          compact
                          mb={4}
                        />
                      ))
                    );
                  })()}
                </div>
              ) : (
                <div className="max-h-[65vh] overflow-y-auto p-5">
                  <WritingSections draft={active} />
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
