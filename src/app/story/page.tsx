"use client";
import { useEffect, useRef, useState } from "react";
import { useStoryStore } from "@/store/storyStore";
import { MODEL_CATALOG } from "@/lib/model-catalog";
import {
  ChapterGuideSchema,
  OutlineNodeSchema,
  type ChapterGuide,
  type OutlineNode,
  type Phase,
} from "@/lib/story-schema";

// 可重试的请求描述：记录请求类型与原始文本，便于限流后原样重新发送。
type PendingRequest =
  | { kind: "start" }
  | { kind: "chat"; text: string }
  | { kind: "outline" }
  | { kind: "chapter" };

/** 前端统一的请求异常，携带 HTTP 状态码与是否可重试标记。 */
class RequestError extends Error {
  status: number;
  retryable: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.status = status;
    this.retryable = status === 429 || status >= 500;
  }
}

// 阶段标识到界面文案的映射。
const PHASE_LABEL: Record<Phase, string> = {
  IDEA_INPUT: "脑洞输入",
  WORLD_BUILD: "世界观",
  CHARACTER: "人物",
  CONFLICT: "核心冲突",
  OUTLINE: "大纲",
  CHAPTER_GUIDE: "章节指引",
};

// 支持「一键进入下一阶段」的阶段；大纲及之后由生成按钮推进。
const NEXT_PHASE: Partial<Record<Phase, Phase>> = {
  WORLD_BUILD: "CHARACTER",
  CHARACTER: "CONFLICT",
};

/** 从错误响应中提取服务端给出的提示文案。 */
async function readError(res: Response) {
  const data = await res.json().catch(() => null);
  if (data && typeof data.error === "string") return data.error;
  return `请求失败（${res.status}）`;
}

/**
 * 读取文本流并通过 onChunk 实时回调每一块内容，最后返回完整文本。
 * 非 2xx 响应或无响应体会抛出 RequestError。
 */
async function consumeStream(res: Response, onChunk: (text: string) => void) {
  if (!res.ok) throw new RequestError(await readError(res), res.status);
  if (!res.body) throw new RequestError("响应中没有可读流", 500);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let full = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const piece = decoder.decode(value, { stream: true });
    full += piece;
    onChunk(piece);
  }
  // 刷出解码器中残留的多字节字符。
  full += decoder.decode();
  return full;
}

/** 解析 JSON 响应；失败时抛出带状态码的 RequestError。 */
async function readJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new RequestError(
      typeof data?.error === "string" ? data.error : `请求失败（${res.status}）`,
      res.status
    );
  }
  return data as T;
}

/** 把各类异常转换为可展示给用户的中文提示；限流单独给出说明。 */
function describeError(error: unknown) {
  if (error instanceof RequestError) {
    if (error.status === 429) return "模型当前访问量较大，请稍后再试。";
    return error.message || "请求失败，请稍后重试。";
  }
  return error instanceof Error ? error.message : "请求失败，请稍后重试。";
}

function outlineToText(outline: OutlineNode[]) {
  return outline
    .map((node) => `第 ${node.chapterIndex} 章 ${node.title}\n${node.desc}\n【设计理由】${node.reason}`)
    .join("\n\n");
}

/** 把章节指导对象格式化为可展示的纯文本。 */
function guideToText(guide: ChapterGuide) {
  return [
    `第 ${guide.chapterNo} 章 ${guide.title}`,
    `核心目标：${guide.coreGoal}`,
    `场景与基调：${guide.sceneSuggest}`,
    `需带出信息：${guide.needShowInfo}`,
    `设定雷区：${guide.avoid}`,
    `创作理由：${guide.reason}`,
    `参考片段（仅启发，不是代笔）：${guide.sampleSnippet}`,
  ].join("\n");
}

/**
 * 引导助手主页面：分阶段完成访谈、生成大纲和章节指导。
 * 统一处理加载状态、流式显示、限流冷却与失败重试。
 */
export default function StoryGuidePage() {
  const {
    draft,
    selectedModelId,
    setSelectedModelId,
    setRawIdea,
    setPhase,
    setOutline,
    setChapterGuide,
    pushChat,
    removeChat,
    clearChatHistory,
    resetDraft,
  } = useStoryStore();
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  // 对话流已收到的文本；请求完成后会写入 chatHistory。
  const [streamText, setStreamText] = useState("");
  // 大纲或章节指导的展示文本。
  const [resultText, setResultText] = useState("");
  const [error, setError] = useState<{ message: string; retryable: boolean } | null>(null);
  // 限流后的冷却倒计时（秒），归零前禁止再次发起请求。
  const [cooldown, setCooldown] = useState(0);
  // 保存最近一次请求，供错误提示中的「重试」按钮原样重发。
  const lastRequest = useRef<PendingRequest | null>(null);
  // 同步请求锁：loading 是异步 state，快速点击时不可靠，用 ref 保证同一时刻只有一个请求。
  const inFlightRef = useRef(false);
  // 对话区底部锚点，用于自动滚动。
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // 新消息或流式文本出现时，自动滚动到对话底部。
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ block: "end" });
  }, [draft.chatHistory, streamText, loading]);

  // 限流冷却：每秒递减，倒计时结束后解除请求限制。
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const run = async (request: PendingRequest) => {
    if (inFlightRef.current || loading || cooldown > 0) return;
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    setStreamText("");
    lastRequest.current = request;

    let partial = "";
    try {
      if (request.kind === "start" || request.kind === "chat") {
        // 首次引导：把原始脑洞原样作为 userInput，后端据此拼接专属提示词让模型主动提问。
        const isStart = request.kind === "start";
        const res = await fetch("/api/story/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            draft: isStart
              ? {
                  ...draft,
                  phase: "WORLD_BUILD",
                  // 把最初脑洞也作为一条用户消息写入历史，供后续对话的模型参考。
                  chatHistory: [
                    ...draft.chatHistory,
                    { role: "user" as const, content: draft.rawIdea },
                  ],
                }
              : draft,
            userInput: isStart ? draft.rawIdea : request.text,
            mode: isStart ? "start" : "chat",
            modelId: selectedModelId,
          }),
        });
        // 每收到一块文本就更新气泡，实现逐字显示效果。
        const full = await consumeStream(res, (piece) => {
          partial += piece;
          setStreamText(partial);
        });
        if (full.trim()) pushChat("assistant", full);
      } else if (request.kind === "outline") {
        const res = await fetch("/api/story/generate-outline", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draft, modelId: selectedModelId }),
        });
        const data = await readJson<{ outline: unknown }>(res);
        // 前端再用 Zod 校验一次，防止服务端返回结构意外变化。
        const outline = OutlineNodeSchema.array().parse(data.outline);
        setOutline(outline);
        setResultText(outlineToText(outline));
        setPhase("OUTLINE");
      } else {
        // 找到第一个还没有生成指引的章节节点。
        const node = draft.outline.find(
          (item) => !draft.chapterGuides.some((guide) => guide.chapterNo === item.chapterIndex)
        );
        if (!node) {
          pushChat("assistant", "所有章节节点都已生成指引。");
          return;
        }
        const res = await fetch("/api/story/generate-chapter", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draft, node, modelId: selectedModelId }),
        });
        const data = await readJson<{ guide: unknown }>(res);
        const guide = ChapterGuideSchema.parse(data.guide);
        // store 内按章节号覆盖，重复生成不会产生多条指引。
        setChapterGuide(guide);
        setResultText(guideToText(guide));
        setPhase("CHAPTER_GUIDE");
      }
    } catch (caught) {
      // 流中途失败时保留已经收到的部分回答，避免内容丢失。
      if (partial.trim()) pushChat("assistant", partial);
      const limited = caught instanceof RequestError && caught.status === 429;
      // 触发限流时冷却 5 秒，并在错误提示中显示重试按钮。
      if (limited) setCooldown(5);
      setError({
        message: limited ? "模型当前访问量较大，已暂停 5 秒，请稍后重试。" : describeError(caught),
        retryable: caught instanceof RequestError ? caught.retryable : false,
      });
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  /** 发送输入框中的问题；Enter 键与非聊天阶段也会复用 run。 */
  const send = async () => {
    const text = input.trim();
    if (!text || inFlightRef.current || loading || cooldown > 0) return;
    // 用户消息只在首次发送时写入历史；重试只重发请求，不重复记录。
    pushChat("user", text);
    setInput("");
    await run({ kind: "chat", text });
  };

  /** 重新开始：清空草稿、对话与界面状态，并生成新的书稿 id。 */
  const restart = () => {
    if (!window.confirm("确定重新开始吗？当前草稿和对话将被清空。")) return;
    resetDraft();
    setInput("");
    setResultText("");
    setStreamText("");
    setError(null);
    lastRequest.current = null;
  };

  /** 只清空对话记录，保留世界观、大纲等草稿设定。 */
  const clearHistory = () => {
    if (loading) return;
    if (!window.confirm("确定清空所有对话消息吗？草稿设定会保留。")) return;
    clearChatHistory();
    setStreamText("");
    setError(null);
  };

  const lastGuide = draft.chapterGuides[draft.chapterGuides.length - 1];

  return (
    <main className="max-w-4xl mx-auto p-6">
      <div className="flex items-center justify-between mb-1">
        <h1 className="text-2xl font-bold">拾稿｜小说引导助手</h1>
        <button
          onClick={restart}
          className="px-3 py-1.5 border rounded text-sm text-gray-600 hover:bg-gray-50"
        >
          重新开始
        </button>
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
                disabled={loading || cooldown > 0}
                className="rounded bg-red-600 px-2 py-1 text-white disabled:opacity-50"
              >
                重试
              </button>
            )}
            <button onClick={() => setError(null)} className="text-red-600 underline">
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
            onClick={() => {
              if (inFlightRef.current || loading || cooldown > 0 || !draft.rawIdea.trim()) return;
              // 把最初脑洞作为第一条用户消息写入历史，界面可见且随草稿持久化。
              pushChat("user", draft.rawIdea);
              setPhase("WORLD_BUILD");
              void run({ kind: "start" });
            }}
            disabled={loading || cooldown > 0 || !draft.rawIdea.trim()}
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
              onClick={clearHistory}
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
            <div
              key={idx}
              className={`mb-3 flex ${msg.role === "user" ? "justify-end" : "justify-start"}`}
            >
              <div
                className={`max-w-[85%] rounded-lg px-3 py-2 ${
                  msg.role === "user" ? "bg-blue-500 text-white" : "border bg-white text-gray-800"
                }`}
              >
                <div className="mb-1 flex items-center justify-between gap-3 text-xs opacity-70">
                  <span>{msg.role === "user" ? "我" : "拾稿"}</span>
                  <button
                    type="button"
                    onClick={() => removeChat(idx)}
                    disabled={loading}
                    aria-label="删除这条消息"
                    title="删除这条消息"
                    className={`leading-none disabled:opacity-40 ${
                      msg.role === "user" ? "text-white hover:text-red-200" : "text-gray-400 hover:text-red-600"
                    }`}
                  >
                    ×
                  </button>
                </div>
                <div className="whitespace-pre-wrap">{msg.content}</div>
              </div>
            </div>
          ))}
          {loading && streamText && (
            <div className="mb-3 flex justify-start">
              <div className="max-w-[85%] rounded-lg border bg-white px-3 py-2 text-blue-700">
                <div className="mb-1 text-xs opacity-70">拾稿</div>
                <div className="whitespace-pre-wrap">{streamText}</div>
              </div>
            </div>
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
            disabled={loading || cooldown > 0}
          />
          <button
            onClick={() => void send()}
            disabled={loading || cooldown > 0 || !input.trim()}
            className="rounded bg-blue-500 px-4 py-2 text-white hover:bg-blue-600 disabled:opacity-50"
          >
            {cooldown > 0 ? `等待 ${cooldown}s` : "发送"}
          </button>
          {draft.phase === "CONFLICT" && (
            <button
              onClick={() => void run({ kind: "outline" })}
              disabled={loading || cooldown > 0}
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
            disabled={loading || cooldown > 0}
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
              disabled={loading || cooldown > 0}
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
