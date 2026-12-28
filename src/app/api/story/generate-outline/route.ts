import { outlinePrompt } from "@/lib/story-prompt";
import { OutlineNodeSchema } from "@/lib/story-schema";
import { getIdea } from "@/lib/idea-repo";
import { generateStructured } from "@/lib/structured-llm";
import { apiErrorResponse } from "@/lib/api-error";

// 与对话接口一致：结构化生成也走统一 LLM 守卫，需 Node.js 运行时。
export const runtime = "nodejs";

/**
 * 大纲生成接口：按 ideaId 读取草稿，基于已确认设定生成带设计理由的章节大纲，
 * 并用 Zod 校验模型返回的 JSON 数组。
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const ideaId = String(body.ideaId ?? "").trim();
    if (!ideaId) return Response.json({ error: "缺少 ideaId" }, { status: 400 });
    const draft = await getIdea(ideaId);
    if (!draft) return Response.json({ error: "脑洞不存在或已被删除" }, { status: 404 });
    const modelId = typeof body.modelId === "string" ? body.modelId : undefined;
    const outline = await generateStructured(
      outlinePrompt,
      { draftJson: JSON.stringify(draft) },
      OutlineNodeSchema.array(),
      modelId
    );
    return Response.json({ outline });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
