import { BookDraftSchema, type BookDraft } from "@/lib/story-schema";
import { createIdea, deleteIdea, importIdeas, listIdeas, updateIdea } from "@/lib/idea-repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 数据库不可用时给出明确提示，方便部署排查。 */
function dbErrorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (/DATABASE_URL|ECONNREFUSED|relation|connect|password|pgvector/i.test(message)) {
    return Response.json(
      { error: "数据库连接失败，请检查 DATABASE_URL 与 PostgreSQL 服务状态。", retryable: true },
      { status: 503 }
    );
  }
  return Response.json({ error: "服务暂时不可用，请稍后重试。", retryable: true }, { status: 500 });
}

/** 获取全部脑洞（按最近更新排序）。 */
export async function GET() {
  try {
    return Response.json({ drafts: await listIdeas() });
  } catch (error) {
    return dbErrorResponse(error);
  }
}

/**
 * 新建或导入脑洞：
 * - body.drafts 为数组时批量导入（用于迁移 localStorage 旧数据）
 * - body.draft 为单个草稿时创建该草稿
 * - 均无参数时创建一个空白草稿
 * 统一返回导入/创建后的完整列表。
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    if (Array.isArray(body.drafts)) {
      const drafts = BookDraftSchema.array().parse(body.drafts);
      return Response.json({ drafts: await importIdeas(drafts) });
    }
    const draft: BookDraft = body.draft
      ? BookDraftSchema.parse(body.draft)
      : {
          id: crypto.randomUUID(),
          title: "未命名书稿",
          rawIdea: "",
          phase: "IDEA_INPUT",
          worldviewMd: "",
          worldSetting: {},
          characters: [],
          coreConflict: "",
          outline: [],
          chapterGuides: [],
          chatHistory: [],
          hooks: [],
        };
    await createIdea(draft);
    return Response.json({ drafts: await listIdeas() });
  } catch (error) {
    return dbErrorResponse(error);
  }
}

/** 覆盖保存整份草稿。 */
export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    const draft = BookDraftSchema.parse(body.draft);
    await updateIdea(draft);
    return Response.json({ ok: true });
  } catch (error) {
    return dbErrorResponse(error);
  }
}

/** 删除指定脑洞及其向量文档。 */
export async function DELETE(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get("id");
    if (!id) return Response.json({ error: "缺少 id 参数" }, { status: 400 });
    await deleteIdea(id);
    return Response.json({ ok: true });
  } catch (error) {
    return dbErrorResponse(error);
  }
}
