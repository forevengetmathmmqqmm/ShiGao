import { chapterGuidePrompt } from "@/lib/story-prompt";
import { BookDraftSchema, ChapterGuideSchema, OutlineNodeSchema } from "@/lib/story-schema";
import { generateStructured } from "@/lib/structured-llm";
import { apiErrorResponse } from "@/lib/api-error";

// 与对话接口一致：结构化生成也走统一 LLM 守卫，需 Node.js 运行时。
export const runtime = "nodejs";

/**
 * 章节指导生成接口：针对指定的大纲节点输出写作指导，
 * 并用 Zod 校验模型返回的 JSON 对象。
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const draft = BookDraftSchema.parse(body.draft);
    const node = OutlineNodeSchema.parse(body.node);
    const modelId = typeof body.modelId === "string" ? body.modelId : undefined;
    const guide = await generateStructured(
      chapterGuidePrompt,
      { draftJson: JSON.stringify(draft), node: JSON.stringify(node) },
      ChapterGuideSchema,
      modelId
    );
    return Response.json({ guide });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
