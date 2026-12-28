"use client";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { useStoryStore } from "@/store/storyStore";
import { useStoryChat } from "@/hooks/useStoryChat";
import { ChatBubble } from "@/components/ChatBubble";
import { MODEL_CATALOG } from "@/lib/model-catalog";
import { PHASE_LABEL, guideToText, outlineToText } from "@/lib/story-format";
import type { Phase } from "@/lib/story-schema";

// 支持「一键进入下一阶段」的阶段；大纲及之后由生成按钮推进。
const NEXT_PHASE: Partial<Record<Phase, Phase>> = {
  WORLD_BUILD: "CHARACTER",
  CHARACTER: "CONFLICT",
};

/**
 * 引导助手主页面：分阶段完成访谈、生成大纲和章节指导。
 * 请求编排由 useStoryChat 负责，本文件只负责界面渲染。
 */
export default function StoryGuidePage() {
  const {
    draft,
    drafts,
    selectedModelId,
    hydrate,
    hydrated,
    syncError,
    setSelectedModelId,
    setRawIdea,
    setPhase,
    removeChat,
  } = useStoryStore();
  const {
    input,
    setInput,
    loading,
    streamText,
    resultText,
    error,
    cooldown,
    lastRequest,
    canSubmit,
    run,
    send,
    start,
    restart,
    clearHistory,
    dismissError,
  } = useStoryChat();
  // 对话区底部锚点，用于自动滚动。
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // 从服务端加载脑洞列表（含旧 localStorage 数据迁移）后再渲染。
  useEffect(() => {
    void hydrate();
  }, [hydrate]);

  // 新消息或流式文本出现时，自动滚动到对话底部。
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: "end" });
  }, [draft.chatHistory, streamText, loading]);

  const confirmRestart = () => {
    if (!window.confirm("开启一个新脑洞吗？当前脑洞会保存到「脑洞集锦」，可随时回看。")) return;
    restart();
  };

  const confirmClearHistory = () => {
    if (loading) return;
    if (!window.confirm("确定清空所有对话消息吗？草稿设定会保留。")) return;
    clearHistory();
  };

  const lastGuide = draft.chapterGuides[draft.chapterGuides.length - 1];

  if (!hydrated) {
    return <main className="max-w-4xl mx-auto p-6 text-sm text-gray-400">正在加载草稿…</main>;
  }

  return (
    <main className="max-w-4xl mx-auto p-6">
      {syncError && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between gap-3 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <span>{syncError}</span>
          <button onClick={() => void hydrate()} className="shrink-0 underline">
            重试加载
          </button>
        </div>
      )}
      <div className="flex items-center justify-between mb-1">
        <div>
          <h1 className="text-2xl font-bold">拾稿｜小说引导助手</h1>
          <p className="text-xs text-gray-500">当前脑洞：{draft.title}</p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/ideas"
            className="px-3 py-1.5 border rounded text-sm text-gray-600 hover:bg-gray-50"
          >
            脑洞集锦（{drafts.length}）
          </Link>
          <button
            onClick={confirmRestart}
            className="px-3 py-1.5 border rounded text-sm text-gray-600 hover:bg-gray-50"
          >
            新脑洞
          </button>
        </div>
      </div>
      {/* 模型切换：选择后持久化，后续所有请求（含重试）都使用所选模型 */}
      <div className="mb-4 rounded border bg-gray-50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="model-select" className="text-sm font-medium text-gray-700">
            当前模型
          </label>
          <select
            id="model-select"
            value={selectedModelId}
            onChange={(e) => setSelectedModelId(e.target.value)}
            disabled={loading}
            className="rounded border bg-white px-3 py-1.5 text-sm focus:border-blue-400 focus:outline-none disabled:opacity-50"
          >
            {MODEL_CATALOG.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}（{item.provider}）
              </option>
            ))}
          </select>
          <span className="text-xs text-gray-500">
            {MODEL_CATALOG.find((item) => item.id === selectedModelId)?.description}
          </span>
        </div>
      </div>

      <div className="text-sm text-gray-500 mb-4 flex items-center gap-3">
        当前阶段：{PHASE_LABEL[draft.phase]}
        {NEXT_PHASE[draft.phase] && (
          <button
            onClick={() => setPhase(NEXT_PHASE[draft.phase]!)}
            className="px-2 py-1 border rounded text-gray-600 hover:bg-gray-50"
          >
            进入下一阶段
          </button>
        )}
      </div>

      {/* 错误提示：可重试的错误会显示「重试」按钮，复用最近一次请求 */}
      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start justify-between gap-3 rounded border border-red-200 bg-red-50 p-3 text-sm text-red-700"
        >
          <span>{error.message}</span>
          <span className="flex shrink-0 gap-2">
            {error.retryable && lastRequest.current && (
              <button
                onClick={() => lastRequest.current && void run(lastRequest.current)}
                disabled={!canSubmit}
                className="rounded bg-red-600 px-2 py-1 text-white disabled:opacity-50"
              >
                重试
              </button>
            )}
            <button onClick={dismissError} className="text-red-600 underline">
              关闭
            </button>
          </span>
        </div>
      )}

      {/* 阶段一：输入原始脑洞，点击后进入世界观访谈 */}
      {draft.phase === "IDEA_INPUT" && (
        <div className="mb-6">
          <p>输入你的脑洞想法，我们一步步落地小说</p>
          <textarea
            className="mt-2 w-full rounded border p-2 focus:border-blue-400 focus:outline-none"
            value={draft.rawIdea}
            onChange={(e) => setRawIdea(e.target.value)}
            placeholder="例如：末世里一个能听懂植物说话的快递员"
            rows={3}
          />
          <button
            onClick={start}
            disabled={!canSubmit || !draft.rawIdea.trim()}
            className="mt-2 rounded bg-blue-500 px-4 py-2 text-white hover:bg-blue-600 disabled:opacity-50"
          >
            {loading ? "正在生成引导…" : "开始引导"}
          </button>
        </div>
      )}

      {/* 对话区：顶部提供清空入口，每条消息可单独删除 */}
      <div className="mb-4 rounded border bg-gray-50">
        <div className="flex items-center justify-between border-b px-4 py-2">
          <span className="text-sm text-gray-500">对话记录</span>
          {draft.chatHistory.length > 0 && (
            <button
              type="button"
              onClick={confirmClearHistory}
              disabled={loading}
              className="text-xs text-gray-500 hover:text-red-600 disabled:opacity-40"
            >
              清空对话
            </button>
          )}
        </div>
        <div className="h-80 overflow-y-auto p-4">
          {draft.chatHistory.length === 0 && !loading && (
            <div className="text-sm text-gray-400">对话会从这里开始…</div>
          )}
          {draft.chatHistory.map((msg, idx) => (
            <ChatBubble
              key={idx}
              role={msg.role}
              content={msg.content}
              onDelete={() => removeChat(idx)}
              disabled={loading}
            />
          ))}
          {loading && streamText && (
            <ChatBubble role="assistant" content={streamText} streaming />
          )}
          {loading && <div className="text-sm text-blue-500">拾稿正在思考…</div>}
          <div ref={chatEndRef} />
        </div>
      </div>

      {/* 访谈阶段：回答问题；进入核心冲突阶段后可触发生成大纲 */}
      {draft.phase !== "IDEA_INPUT" && draft.phase !== "OUTLINE" && draft.phase !== "CHAPTER_GUIDE" && (
        <div className="flex gap-2">
          <input
            className="flex-1 rounded border p-2 focus:border-blue-400 focus:outline-none"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder="回答问题，按 Enter 发送"
            disabled={!canSubmit}
          />
          <button
            onClick={() => void send()}
            disabled={!canSubmit || !input.trim()}
            className="rounded bg-blue-500 px-4 py-2 text-white hover:bg-blue-600 disabled:opacity-50"
          >
            {cooldown > 0 ? `等待 ${cooldown}s` : "发送"}
          </button>
          {draft.phase === "CONFLICT" && (
            <button
              onClick={() => void run({ kind: "outline" })}
              disabled={!canSubmit}
              className="rounded bg-green-600 px-4 py-2 text-white hover:bg-green-700 disabled:opacity-50"
            >
              生成大纲（带理由）
            </button>
          )}
        </div>
      )}

      {/* 大纲阶段：展示生成结果，并可逐章生成章节指导 */}
      {draft.phase === "OUTLINE" && (
        <div>
          <pre className="whitespace-pre-wrap rounded border p-4">
            {resultText || outlineToText(draft.outline)}
          </pre>
          <button
            onClick={() => void run({ kind: "chapter" })}
            disabled={!canSubmit}
            className="mt-3 rounded bg-amber-500 px-4 py-2 text-white hover:bg-amber-600 disabled:opacity-50"
          >
            生成章节指引
          </button>
        </div>
      )}

      {/* 章节指导阶段：展示最新指引，尚有未覆盖章节时继续生成 */}
      {draft.phase === "CHAPTER_GUIDE" && (
        <div>
          <pre className="whitespace-pre-wrap rounded border p-4">
            {resultText || (lastGuide ? guideToText(lastGuide) : "")}
          </pre>
          {draft.outline.some(
            (item) => !draft.chapterGuides.some((g) => g.chapterNo === item.chapterIndex)
          ) && (
            <button
              onClick={() => void run({ kind: "chapter" })}
              disabled={!canSubmit}
              className="mt-3 rounded bg-amber-500 px-4 py-2 text-white hover:bg-amber-600 disabled:opacity-50"
            >
              生成下一章指引
            </button>
          )}
        </div>
      )}
    </main>
  );
}
