import { ChatPromptTemplate } from "@langchain/core/prompts";
import { interviewPrompt, worldviewAdjustPrompt, worldviewPrompt } from "@/lib/story-prompt";
import { ingestDraft, recallSetting } from "@/lib/story-rag";
import { getIdea } from "@/lib/idea-repo";
import { toTextStream } from "@/lib/llm-stream";
import { apiErrorResponse } from "@/lib/api-error";
import { guardedLlm } from "@/lib/llm-guard";

// RAG 依赖 PostgreSQL/pgvector，必须使用 Node.js 运行时而非 Edge。
export const runtime = "nodejs";

/** 否定重生成时给模型的避让说明，避免换汤不换药。 */
function buildAvoidBlock(avoid: string) {
  const brief = avoid.trim().slice(0, 800);
  if (!brief) return "";
  return [
    "【需要彻底避开的上一版方向】",
    "用户已完全否定上一套世界观，上一版大致内容为：",
    brief,
    "请另起炉灶，在基调、核心体系、势力格局与主要矛盾上都与上一版明显拉开差异，不要沿用其中的专有名词与关键设定。",
  ].join("\n");
}

/**
 * 对话接口：按 ideaId 从数据库读取草稿，按 mode 生成/调整世界观 Markdown 或进行后续阶段访谈。
 * 世界观相关模式返回完整 Markdown 文档文本流，前端流式展示并写回 worldviewMd。
 */
export async function POST(req: Request) {
  let ideaId = "";
  let mode = "chat";
  let modelId: string | undefined;
  try {
    const body = await req.json();
    ideaId = String(body.ideaId ?? "").trim();
    if (!ideaId) {
      return Response.json({ error: "缺少 ideaId" }, { status: 400 });
    }
    const draft = await getIdea(ideaId);
    if (!draft) {
      return Response.json({ error: "脑洞不存在或已被删除" }, { status: 404 });
    }
    modelId = typeof body.modelId === "string" ? body.modelId : undefined;
    const userInput = String(body.userInput ?? "").trim();
    mode = String(body.mode ?? "chat");
    const isWorldview = mode === "worldview" || mode === "regenerate" || mode === "adjust";
    // 前端保存队列可能尚未落库，以请求携带的最新脑洞/世界观文档为准，避免读到旧版本。
    const effectiveDraft = {
      ...draft,
      ...(typeof body.rawIdea === "string" ? { rawIdea: body.rawIdea } : {}),
      ...(typeof body.worldviewMd === "string" ? { worldviewMd: body.worldviewMd } : {}),
    };

    if (isWorldview && mode !== "adjust" && !effectiveDraft.rawIdea.trim()) {
      return Response.json({ error: "请先输入脑洞再生成世界观", retryable: false }, { status: 400 });
    }
    if (
      mode === "adjust" &&
      !effectiveDraft.worldviewMd.trim() &&
      !Object.keys(effectiveDraft.worldSetting).length
    ) {
      return Response.json({ error: "当前还没有可调整的世界观", retryable: false }, { status: 400 });
    }
    if (!isWorldview && !userInput) {
      return Response.json({ error: "userInput 不能为空", retryable: false }, { status: 400 });
    }

    let filled: string;
    let temperature = 0.6;

    if (mode === "worldview" || mode === "regenerate") {
      // 首次生成或完全否定后重生成：直接把脑洞扩展为完整世界观 Markdown 文档。
      filled = await ChatPromptTemplate.fromTemplate(worldviewPrompt).format({
        userIdea: effectiveDraft.rawIdea,
        avoidBlock: mode === "regenerate" ? buildAvoidBlock(String(body.avoid ?? "")) : "",
      });
      temperature = 0.7;
    } else if (mode === "adjust") {
      // 按用户意见修改整套世界观，输出修改后的完整 Markdown 文档。
      filled = await ChatPromptTemplate.fromTemplate(worldviewAdjustPrompt).format({
        userIdea: effectiveDraft.rawIdea,
        worldviewMd:
          effectiveDraft.worldviewMd.trim() || JSON.stringify(effectiveDraft.worldSetting),
        feedback: userInput,
      });
    } else {
      // 后续阶段访谈：召回同脑洞设定（含世界观文档）注入提示词，仅作上下文增强。
      let context = "";
      try {
        await ingestDraft(effectiveDraft);
        const recalled = await recallSetting(userInput, ideaId);
        context = recalled.map((d: { pageContent: string }) => d.pageContent).join("\n");
      } catch (error) {
        // 向量化/召回失败时降级为空上下文，不影响正常对话；但保留日志便于排查。
        console.error("RAG 入库/召回失败，降级为空上下文:", error);
        context = "";
      }

      const chatHistory =
        draft.chatHistory
          .slice(-10)
          .map((msg) => `${msg.role === "user" ? "用户" : "拾稿"}：${msg.content}`)
          .join("\n") || "（暂无）";

      filled = await ChatPromptTemplate.fromTemplate(interviewPrompt).format({
        phase: effectiveDraft.phase,
        draftJson: JSON.stringify({ ...effectiveDraft, chatHistory: undefined, ragContext: context }),
        chatHistory,
        userInput,
      });
    }

    const stream = await guardedLlm((llm) => llm.stream(filled), {
      temperature,
      modelId,
    });
    // 转换为文本流并关闭缓存，确保浏览器逐块接收。
    return new Response(toTextStream(stream), {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (error) {
    console.error("[/api/story/chat] 失败", { ideaId, mode, modelId, error });
    return apiErrorResponse(error);
  }
}
