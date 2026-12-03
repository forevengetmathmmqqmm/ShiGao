import { outlinePrompt } from "@/lib/story-prompt";
import { BookDraftSchema, OutlineNodeSchema } from "@/lib/story-schema";
import { generateStructured } from "@/lib/structured-llm";
import { apiErrorResponse } from "@/lib/api-error";

// 与对话接口一致：结构化生成也走统一 LLM 守卫，需 Node.js 运行时。
export const runtime = "nodejs";

/**
 * 大纲生成接口：基于已确认的书稿设定生成带设计理由的章节大纲，
 * 并用 Zod 校验模型返回的 JSON 数组。
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const draft = BookDraftSchema.parse(body.draft);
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
