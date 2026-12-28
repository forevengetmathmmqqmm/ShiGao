import { ChatPromptTemplate } from "@langchain/core/prompts";
import { interviewPrompt, startPrompt } from "@/lib/story-prompt";
import { ingestDraft, recallSetting } from "@/lib/story-rag";
import { getIdea } from "@/lib/idea-repo";
import { toTextStream } from "@/lib/llm-stream";
import { apiErrorResponse } from "@/lib/api-error";
import { guardedLlm } from "@/lib/llm-guard";

// RAG 依赖 PostgreSQL/pgvector，必须使用 Node.js 运行时而非 Edge。
export const runtime = "nodejs";

/**
 * 访谈对话接口：按 ideaId 从数据库读取草稿 → 召回该脑洞相关设定 → 流式返回引导提问。
 * 响应为纯文本流，前端可边生成边显示。
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const ideaId = String(body.ideaId ?? "").trim();
    if (!ideaId) {
      return Response.json({ error: "缺少 ideaId" }, { status: 400 });
    }
    const draft = await getIdea(ideaId);
    if (!draft) {
      return Response.json({ error: "脑洞不存在或已被删除" }, { status: 404 });
    }
    const modelId = typeof body.modelId === "string" ? body.modelId : undefined;
    const userInput = String(body.userInput ?? "").trim();
    if (!userInput) {
      return Response.json({ error: "userInput 不能为空", retryable: false }, { status: 400 });
    }

    const isStart = body.mode === "start";
    // 首次引导：把原始脑洞作为一条用户消息纳入上下文；草稿本身的落库由前端同步队列负责。
    const effectiveDraft = isStart
      ? {
          ...draft,
          phase: "WORLD_BUILD" as const,
          chatHistory: [...draft.chatHistory, { role: "user" as const, content: draft.rawIdea }],
        }
      : draft;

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

    // 只保留最近 10 轮对话，避免提示词过长。
    const chatHistory =
      effectiveDraft.chatHistory
        .slice(-10)
        .map((msg) => `${msg.role === "user" ? "用户" : "拾稿"}：${msg.content}`)
        .join("\n") || "（暂无）";

    // 首次引导用 startPrompt：用户脑洞原文放在最前面，与系统指令分区明确分隔。
    const filled = isStart
      ? await ChatPromptTemplate.fromTemplate(startPrompt).format({ userIdea: userInput })
      : await ChatPromptTemplate.fromTemplate(interviewPrompt).format({
          phase: effectiveDraft.phase,
          // 对话历史由上面的格式化文本单独提供，注入时将其移除以免重复。
          draftJson: JSON.stringify({ ...effectiveDraft, chatHistory: undefined, ragContext: context }),
          chatHistory,
          userInput,
        });
    const stream = await guardedLlm((llm) => llm.stream(filled), {
      temperature: 0.6,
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
    return apiErrorResponse(error);
  }
}
