import { chapterGuidePrompt } from "@/lib/story-prompt";
import { ChapterGuideSchema, OutlineNodeSchema } from "@/lib/story-schema";
import { getIdea } from "@/lib/idea-repo";
import { generateStructured } from "@/lib/structured-llm";
import { apiErrorResponse } from "@/lib/api-error";

// 与对话接口一致：结构化生成也走统一 LLM 守卫，需 Node.js 运行时。
export const runtime = "nodejs";

/**
 * 章节指导生成接口：按 ideaId 读取草稿，针对指定的大纲节点输出写作指导，
 * 并用 Zod 校验模型返回的 JSON 对象。
 */
export async function POST(req: Request) {
  try {
    const body = await req.json();
    const ideaId = String(body.ideaId ?? "").trim();
    if (!ideaId) return Response.json({ error: "缺少 ideaId" }, { status: 400 });
    const draft = await getIdea(ideaId);
    if (!draft) return Response.json({ error: "脑洞不存在或已被删除" }, { status: 404 });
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
