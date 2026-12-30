import { getIdea } from "@/lib/idea-repo";
import { apiErrorResponse } from "@/lib/api-error";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 世界观 Markdown 文档接口：按 ideaId 从数据库读取最新世界观文档，
 * 以 text/markdown 返回；?download=1 时作为 .md 文件下载，否则在浏览器中直接打开。
 */
export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const ideaId = url.searchParams.get("ideaId")?.trim() ?? "";
    if (!ideaId) {
      return Response.json({ error: "缺少 ideaId" }, { status: 400 });
    }
    const draft = await getIdea(ideaId);
    if (!draft) {
      return Response.json({ error: "脑洞不存在或已被删除" }, { status: 404 });
    }
    const md = draft.worldviewMd.trim() || "# 世界观设定\n\n（尚未生成世界观文档）\n";
    const safeName =
      (draft.title || "世界观设定").replace(/[\\/:*?"<>|\r\n]/g, "_").slice(0, 40) + ".md";
    const disposition = url.searchParams.get("download") === "1" ? "attachment" : "inline";
    return new Response(md, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `${disposition}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiErrorResponse(error);
  }
}
