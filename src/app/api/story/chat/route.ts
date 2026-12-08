import { ChatPromptTemplate } from "@langchain/core/prompts";
import { interviewPrompt, startPrompt } from "@/lib/story-prompt";
import { ingestDraft, recallSetting } from "@/lib/story-rag";
import { toTextStream } from "@/lib/llm-stream";
import { BookDraftSchema } from "@/lib/story-schema";
import { apiErrorResponse } from "@/lib/api-error";
import { guardedLlm } from "@/lib/llm-guard";

// RAG 依赖本地文件系统，必须使用 Node.js 运行时而非 Edge。
export const runtime = "nodejs";

/**
 * 访谈对话接口：校验草稿 → 召回相关设定 → 流式返回引导提问。
 * 响应为纯文本流，前端可边生成边显示。
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const draft = BookDraftSchema.parse(body.draft);
    const modelId = typeof body.modelId === "string" ? body.modelId : undefined;
    const userInput = String(body.userInput ?? "").trim();
    if (!userInput) {
      return Response.json({ error: "userInput 不能为空", retryable: false }, { status: 400 });
    }

    let context = "";
    try {
      await ingestDraft(draft);
      const recalled = await recallSetting(userInput);
      console.log("🚀 ~ POST ~ recalled:", recalled)
      context = recalled.map((d: { pageContent: string }) => d.pageContent).join("\n");
    } catch (error) {
      // 向量化/召回失败时降级为空上下文，不影响正常对话；但保留日志便于排查。
      console.error("RAG 入库/召回失败，降级为空上下文:", error);
      context = "";
    }

    // 只保留最近 10 轮对话，避免提示词过长。
    const chatHistory =
      draft.chatHistory
        .slice(-10)
        .map((msg) => `${msg.role === "user" ? "用户" : "拾稿"}：${msg.content}`)
        .join("\n") || "（暂无）";

    // 首次引导用 startPrompt：用户脑洞原文放在最前面，与系统指令分区明确分隔。
    // 其余访谈继续用 interviewPrompt，沿用阶段/设定/对话历史的填充方式。
    const isStart = body.mode === "start";
    // 两个模板分别实例化：合并成联合类型会让 format 要求同时传入两套占位符。
    const filled = isStart
      ? await ChatPromptTemplate.fromTemplate(startPrompt).format({ userIdea: userInput })
      : await ChatPromptTemplate.fromTemplate(interviewPrompt).format({
          phase: draft.phase,
          // 对话历史由上面的格式化文本单独提供，注入时将其移除以免重复。
          draftJson: JSON.stringify({ ...draft, chatHistory: undefined, ragContext: context }),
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
