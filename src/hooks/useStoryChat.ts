"use client";
import { useEffect, useRef, useState } from "react";
import { useStoryStore } from "@/store/storyStore";
import { guideToText, outlineToText } from "@/lib/story-format";
import { ChapterGuideSchema, OutlineNodeSchema } from "@/lib/story-schema";

// 可重试的请求描述：记录请求类型与原始文本，便于限流后原样重新发送。
export type PendingRequest =
  | { kind: "worldview" }
  | { kind: "worldview-adjust"; text: string }
  | { kind: "worldview-regen"; avoid: string }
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

/**
 * 创作助手的请求编排 hook：统一处理流式显示、加载状态、限流冷却与失败重试。
 * 页面只负责渲染，业务动作（生成/调整/否定世界观、访谈、生成大纲与章节指引）由此 hook 提供。
 */
export function useStoryChat() {
  const {
    draft,
    selectedModelId,
    setPhase,
    setWorldviewMd,
    rejectWorldview,
    setOutline,
    setChapterGuide,
    pushChat,
    clearChatHistory,
    startNewIdea,
  } = useStoryStore();

  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  // 对话流/世界观流已收到的文本；请求完成后会写入 chatHistory 或 worldviewMd。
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

  // 限流冷却：每秒递减，倒计时结束后解除请求限制。
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((value) => value - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  /** 发起一次请求：世界观生成/调整/否定重生成、访谈对话、生成大纲或生成章节指引。 */
  const run = async (request: PendingRequest) => {
    if (inFlightRef.current || loading || cooldown > 0) return;
    inFlightRef.current = true;
    setLoading(true);
    setError(null);
    setStreamText("");
    lastRequest.current = request;
    // 从 store 取最新草稿，避免同一事件内先 setRawIdea 后闭包仍是旧值。
    const current = useStoryStore.getState().draft;

    let partial = "";
    try {
      if (
        request.kind === "worldview" ||
        request.kind === "worldview-adjust" ||
        request.kind === "worldview-regen"
      ) {
        // 世界观生成/调整/否定重生成：后端流式返回完整 Markdown 文档，完成后写回 worldviewMd。
        const mode =
          request.kind === "worldview"
            ? "worldview"
            : request.kind === "worldview-adjust"
              ? "adjust"
              : "regenerate";
        const res = await fetch("/api/story/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ideaId: current.id,
            userInput: request.kind === "worldview-adjust" ? request.text : "",
            mode,
            avoid: request.kind === "worldview-regen" ? request.avoid : undefined,
            rawIdea: current.rawIdea,
            worldviewMd: current.worldviewMd,
            modelId: selectedModelId,
          }),
        });
        const full = await consumeStream(res, (piece) => {
          partial += piece;
          setStreamText(partial);
        });
        if (full.trim()) {
          setWorldviewMd(full.trim());
          // 聊天区只记录调整轨迹，不重复展示整份 Markdown 文档。
          const note =
            request.kind === "worldview"
              ? "已根据脑洞生成完整世界观文档，可在上方查看、调整或完全否定重生成。"
              : request.kind === "worldview-adjust"
                ? "已按你的意见更新世界观文档，可在上方查看。"
                : "已完全否定上一套世界观，并重新生成了一套新方案，可在上方查看。";
          pushChat("assistant", note);
        }
      } else if (request.kind === "chat") {
        const res = await fetch("/api/story/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ideaId: current.id,
            userInput: request.text,
            mode: "chat",
            rawIdea: current.rawIdea,
            worldviewMd: current.worldviewMd,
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
          body: JSON.stringify({ ideaId: draft.id, modelId: selectedModelId }),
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
          body: JSON.stringify({ ideaId: draft.id, node, modelId: selectedModelId }),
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
      if (partial.trim()) {
        if (
          request.kind === "worldview" ||
          request.kind === "worldview-adjust" ||
          request.kind === "worldview-regen"
        ) {
          setWorldviewMd(partial.trim());
        } else {
          pushChat("assistant", partial);
        }
      }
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

  /** 输入原始脑洞并直接扩展生成完整世界观文档。 */
  const start = () => {
    const current = useStoryStore.getState().draft;
    if (inFlightRef.current || loading || cooldown > 0 || !current.rawIdea.trim()) return;
    pushChat("user", current.rawIdea);
    // 修改脑洞时本就处于 WORLD_BUILD，无需再写阶段，避免额外落库。
    if (current.phase !== "WORLD_BUILD") setPhase("WORLD_BUILD");
    void run({ kind: "worldview" });
  };

  /** 按用户意见调整整套世界观（输出完整新版文档）。 */
  const adjustWorldview = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || inFlightRef.current || loading || cooldown > 0) return;
    pushChat("user", trimmed);
    await run({ kind: "worldview-adjust", text: trimmed });
  };

  /**
   * 完全否定当前世界观：清空世界观及基于它生成的全部设定，
   * 再把被否定的方向交给模型，基于原脑洞重新扩展一套明显不同的新方案。
   */
  const rejectAndRegenerate = () => {
    if (inFlightRef.current || loading || cooldown > 0) return;
    const avoid = draft.worldviewMd.trim() || JSON.stringify(draft.worldSetting);
    rejectWorldview();
    void run({ kind: "worldview-regen", avoid });
  };

  /** 发送输入框中的问题；Enter 键也会复用此方法。 */
  const send = async () => {
    const text = input.trim();
    if (!text || inFlightRef.current || loading || cooldown > 0) return;
    // 用户消息只在首次发送时写入历史；重试只重发请求，不重复记录。
    pushChat("user", text);
    setInput("");
    await run({ kind: "chat", text });
  };

  /** 开启新脑洞：归档当前脑洞到集锦，并重置界面状态。 */
  const restart = () => {
    void startNewIdea();
    setInput("");
    setResultText("");
    setStreamText("");
    setError(null);
    lastRequest.current = null;
  };

  /** 只清空对话记录，保留世界观、大纲等草稿设定。 */
  const clearHistory = () => {
    if (loading) return;
    clearChatHistory();
    setStreamText("");
    setError(null);
  };

  return {
    input,
    setInput,
    loading,
    streamText,
    resultText,
    error,
    cooldown,
    lastRequest,
    canSubmit: !loading && cooldown === 0,
    run,
    start,
    adjustWorldview,
    rejectAndRegenerate,
    send,
    restart,
    clearHistory,
    dismissError: () => setError(null),
  };
}
