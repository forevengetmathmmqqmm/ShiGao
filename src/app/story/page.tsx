"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useStoryStore } from "@/store/storyStore";
import { useStoryChat } from "@/hooks/useStoryChat";
import { ChatBubble } from "@/components/ChatBubble";
import { MarkdownDoc } from "@/components/MarkdownDoc";
import { MODEL_CATALOG } from "@/lib/model-catalog";
import { PHASE_LABEL, buildChatDisplay, guideToText, outlineToText } from "@/lib/story-format";
import type { Phase } from "@/lib/story-schema";

// 支持「一键进入下一阶段」的阶段；世界观需确认文档、大纲及之后由生成按钮推进。
const NEXT_PHASE: Partial<Record<Phase, Phase>> = {
  CHARACTER: "CONFLICT",
};

/**
 * 引导助手主页面：输入脑洞 → 直接生成完整世界观 Markdown 文档 → 调整/否定 → 人物/冲突访谈 → 大纲与章节指导。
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
    setWorldviewMd,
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
    start,
    adjustWorldview,
    rejectAndRegenerate,
    send,
    restart,
    clearHistory,
    dismissError,
  } = useStoryChat();
  // 对话区底部锚点，用于自动滚动。
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  // 「修改脑洞」是纯前端 UI 状态：编辑中的文本只存在本地，确认生成前不写数据库、不改 phase。
  const [ideaEditMode, setIdeaEditMode] = useState(false);
  const [editingIdeaText, setEditingIdeaText] = useState("");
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
    setIdeaEditMode(false);
    restart();
  };

  /** 进入修改脑洞态：仅在本地缓存当前脑洞文本，不改数据库 phase。 */
  const beginEditIdea = () => {
    if (!canSubmit) return;
    setEditingIdeaText(draft.rawIdea);
    setIdeaEditMode(true);
  };

  /** 取消修改：丢弃本地编辑文本，数据库草稿与世界观文档均未改动。 */
  const cancelEditIdea = () => {
    setIdeaEditMode(false);
  };

  /** 确认按新脑洞重新生成世界观：此时才把脑洞写回草稿并生成。 */
  const generateWorldview = () => {
    const text = editingIdeaText.trim();
    if (!canSubmit || !text) return;
    setIdeaEditMode(false);
    setRawIdea(text);
    start();
  };

  const confirmClearHistory = () => {
    if (loading) return;
    if (!window.confirm("确定清空所有对话消息吗？草稿设定会保留。")) return;
    clearHistory();
  };

  const confirmRejectWorldview = () => {
    if (!canSubmit) return;
    if (
      !window.confirm(
        "确定完全否定这套世界观吗？当前世界观及基于它生成的人物、冲突、大纲、章节指引都会被清空，随后基于原始脑洞重新扩展一套全新方案。"
      )
    ) {
      return;
    }
    setInput("");
    rejectAndRegenerate();
  };

  const submitAdjust = async () => {
    const text = input.trim();
    if (!text || !canSubmit) return;
    setInput("");
    await adjustWorldview(text);
  };

  const lastGuide = draft.chapterGuides[draft.chapterGuides.length - 1];
  // 展示列表可能在开头补一条原始脑洞；真实消息删除时需减去这个偏移才对应 chatHistory 索引。
  const displayMessages = buildChatDisplay(draft);
  const ideaOffset = displayMessages.length - draft.chatHistory.length;
  const worldviewStreaming = loading && Boolean(streamText);
  const worldviewMd = worldviewStreaming ? streamText : draft.worldviewMd;
  const docUrl = `/api/story/worldview-md?ideaId=${encodeURIComponent(draft.id)}`;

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
        当前阶段：{ideaEditMode ? "修改脑洞（未写入数据库）" : PHASE_LABEL[draft.phase]}
        {!ideaEditMode && NEXT_PHASE[draft.phase] && (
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

      {/* 脑洞输入 / 修改脑洞：修改态下文本只存本地，确认生成才落库 */}
      {(draft.phase === "IDEA_INPUT" || ideaEditMode) && (
        <div className="mb-6">
          <p>
            {ideaEditMode
              ? "正在修改脑洞（仅本地预览，未写入数据库）；确认后会基于新脑洞重新生成世界观，取消则保留原脑洞"
              : "输入你的脑洞想法，拾稿会直接扩展成一套完整的世界观文档"}
          </p>
          <textarea
            className="mt-2 w-full rounded border p-2 focus:border-blue-400 focus:outline-none"
            value={ideaEditMode ? editingIdeaText : draft.rawIdea}
            onChange={(e) =>
              ideaEditMode ? setEditingIdeaText(e.target.value) : setRawIdea(e.target.value)
            }
            placeholder="例如：末世里一个能听懂植物说话的快递员"
            rows={3}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              onClick={ideaEditMode ? generateWorldview : start}
              disabled={!canSubmit || !(ideaEditMode ? editingIdeaText : draft.rawIdea).trim()}
              className="rounded bg-blue-500 px-4 py-2 text-white hover:bg-blue-600 disabled:opacity-50"
            >
              {loading ? "正在生成世界观…" : ideaEditMode ? "按新脑洞生成世界观" : "生成世界观"}
            </button>
            {ideaEditMode && (
              <button
                type="button"
                onClick={cancelEditIdea}
                disabled={!canSubmit}
                className="rounded border border-gray-300 px-4 py-2 text-gray-600 hover:bg-gray-50 disabled:opacity-50"
              >
                取消修改脑洞
              </button>
            )}
          </div>
        </div>
      )}

      {/* 世界观阶段：完整 Markdown 文档 + 调整/否定/确认 */}
      {draft.phase === "WORLD_BUILD" && !ideaEditMode && (
        <div className="mb-6 space-y-3">
          <MarkdownDoc
            md={worldviewMd}
            docUrl={docUrl}
            onSave={setWorldviewMd}
            disabled={!canSubmit}
            streaming={worldviewStreaming}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={confirmRejectWorldview}
              disabled={!canSubmit}
              className="rounded border border-red-300 bg-red-50 px-3 py-1.5 text-sm text-red-700 hover:bg-red-100 disabled:opacity-50"
            >
              完全否定，重新生成
            </button>
            {!worldviewMd.trim() && !loading && (
              <button
                type="button"
                onClick={() => void run({ kind: "worldview" })}
                disabled={!canSubmit || !draft.rawIdea.trim()}
                className="rounded bg-blue-500 px-3 py-1.5 text-sm text-white hover:bg-blue-600 disabled:opacity-50"
              >
                生成世界观
              </button>
            )}
            <button
              type="button"
              onClick={beginEditIdea}
              disabled={!canSubmit}
              className="rounded border px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-50 disabled:opacity-50"
            >
              修改脑洞
            </button>
            <button
              type="button"
              onClick={() => setPhase("CHARACTER")}
              disabled={!canSubmit || !draft.worldviewMd.trim()}
              className="ml-auto rounded bg-green-600 px-3 py-1.5 text-sm text-white hover:bg-green-700 disabled:opacity-50"
            >
              确认世界观，进入人物
            </button>
          </div>
          <div className="flex gap-2">
            <input
              className="flex-1 rounded border p-2 focus:border-blue-400 focus:outline-none"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submitAdjust();
                }
              }}
              placeholder="描述想怎么调整这套世界观，例如：把核心体系改成代价高昂的科技侧"
              disabled={!canSubmit || !draft.worldviewMd.trim()}
            />
            <button
              type="button"
              onClick={() => void submitAdjust()}
              disabled={!canSubmit || !input.trim() || !draft.worldviewMd.trim()}
              className="rounded bg-blue-500 px-4 py-2 text-white hover:bg-blue-600 disabled:opacity-50"
            >
              {cooldown > 0 ? `等待 ${cooldown}s` : "调整世界观"}
            </button>
          </div>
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
          {displayMessages.length === 0 && !loading && (
            <div className="text-sm text-gray-400">对话会从这里开始…</div>
          )}
          {displayMessages.map((msg, idx) => (
            <ChatBubble
              key={idx}
              role={msg.role}
              content={msg.content}
              label={msg.isIdea ? "脑洞" : undefined}
              onDelete={msg.isIdea ? undefined : () => removeChat(idx - ideaOffset)}
              disabled={loading}
            />
          ))}
          {loading && worldviewStreaming && (
            <div className="text-sm text-blue-500">世界观文档正在生成，请稍候…</div>
          )}
          {loading && !worldviewStreaming && streamText && (
            <ChatBubble role="assistant" content={streamText} streaming />
          )}
          {loading && <div className="text-sm text-blue-500">拾稿正在思考…</div>}
          <div ref={chatEndRef} />
        </div>
      </div>

      {/* 人物/核心冲突阶段：回答问题；进入核心冲突阶段后可触发生成大纲 */}
      {(draft.phase === "CHARACTER" || draft.phase === "CONFLICT") && (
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
