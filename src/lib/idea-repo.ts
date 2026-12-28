import { dbQuery, withTransaction } from "./db";
import type { BookDraft } from "./story-schema";

interface IdeaRow {
  id: string;
  title: string;
  phase: string;
  draft_json: BookDraft;
  rag_fingerprint: string;
  updated_at: string;
}

/** 按最近更新顺序返回全部脑洞草稿。 */
export async function listIdeas(): Promise<BookDraft[]> {
  const { rows } = await dbQuery<IdeaRow>(
    "SELECT draft_json FROM ideas ORDER BY updated_at DESC, created_at DESC"
  );
  return rows.map((r) => r.draft_json);
}

/** 读取单个脑洞；不存在返回 null。 */
export async function getIdea(id: string): Promise<BookDraft | null> {
  const { rows } = await dbQuery<IdeaRow>(
    "SELECT draft_json FROM ideas WHERE id = $1",
    [id]
  );
  return rows[0]?.draft_json ?? null;
}

/** 读取某个脑洞的向量入库指纹（用于跳过未变更设定的重复嵌入）。 */
export async function getRagFingerprint(id: string): Promise<string | null> {
  const { rows } = await dbQuery<{ rag_fingerprint: string }>(
    "SELECT rag_fingerprint FROM ideas WHERE id = $1",
    [id]
  );
  return rows[0]?.rag_fingerprint ?? null;
}

/** 更新某个脑洞的向量入库指纹。 */
export async function setRagFingerprint(id: string, fingerprint: string): Promise<void> {
  await dbQuery("UPDATE ideas SET rag_fingerprint = $1 WHERE id = $2", [fingerprint, id]);
}

/** 新建脑洞；相同 id 已存在时直接返回已有草稿，避免重复入库。 */
export async function createIdea(draft: BookDraft): Promise<BookDraft> {
  await dbQuery(
    `INSERT INTO ideas (id, title, phase, draft_json)
     VALUES ($1, $2, $3, $4::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [draft.id, draft.title, draft.phase, JSON.stringify(draft)]
  );
  return draft;
}

/** 覆盖保存整份草稿（以数据库中的 id 为准，防止改 id 造成幽灵记录）。 */
export async function updateIdea(draft: BookDraft): Promise<void> {
  await dbQuery(
    `UPDATE ideas
     SET title = $2, phase = $3, draft_json = $4::jsonb, updated_at = now()
     WHERE id = $1`,
    [draft.id, draft.title, draft.phase, JSON.stringify(draft)]
  );
}

/** 删除脑洞，其向量文档通过外键 CASCADE 自动清理。 */
export async function deleteIdea(id: string): Promise<void> {
  await dbQuery("DELETE FROM ideas WHERE id = $1", [id]);
}

/** 批量导入旧脑洞（按 id 去重，已存在的保留），返回导入后的完整列表。 */
export async function importIdeas(drafts: BookDraft[]): Promise<BookDraft[]> {
  await withTransaction(async (client) => {
    for (const d of drafts) {
      await client.query(
        `INSERT INTO ideas (id, title, phase, draft_json)
         VALUES ($1, $2, $3, $4::jsonb)
         ON CONFLICT (id) DO NOTHING`,
        [d.id, d.title, d.phase, JSON.stringify(d)]
      );
    }
  });
  return listIdeas();
}
