import { OpenAIEmbeddings } from "@langchain/openai";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { dbQuery, withTransaction } from "./db";
import { getRagFingerprint, setRagFingerprint } from "./idea-repo";
import type { BookDraft } from "./story-schema";

// 嵌入模型独立配置；未配置时由环境变量决定，超时 15 秒、失败最多重试 1 次。
const embeddings = new OpenAIEmbeddings({
  model: process.env.EMBEDDING_MODEL,
  apiKey: process.env.EMBEDDING_API_KEY,
  configuration: { baseURL: process.env.EMBEDDING_BASE_URL },
  maxRetries: 1,
  timeout: 15000,
});

// 按字符递归切分设定文本，片段 600 字符、重叠 80 字符以保留上下文。
const splitter = new RecursiveCharacterTextSplitter({ chunkSize: 600, chunkOverlap: 80 });

/** 把向量数组序列化为 pgvector 可识别的字面量。 */
function toVectorLiteral(vector: number[]) {
  return `[${vector.join(",")}]`;
}

/**
 * 根据参与检索的字段生成草稿指纹。
 * 对话记录、大纲等字段变化不会影响设定召回，因此不计入指纹。
 */
function draftFingerprint(draft: BookDraft) {
  return JSON.stringify([
    draft.id,
    draft.rawIdea,
    draft.worldviewMd,
    draft.worldSetting,
    draft.characters,
    draft.coreConflict,
    draft.hooks,
  ]);
}

/**
 * 将草稿中的关键设定切分、向量化并写入 PostgreSQL（按 idea_id 隔离）。
 * 指纹存在 ideas.rag_fingerprint 列，与向量同事务更新：
 * 设定未变则跳过嵌入调用；换脑洞或重启进程都不会串味。
 */
export async function ingestDraft(draft: BookDraft) {
  const fingerprint = draftFingerprint(draft);
  const saved = await getRagFingerprint(draft.id);
  if (saved === fingerprint) return;

  const textBlocks = [
    `原始脑洞：${draft.rawIdea}`,
    `世界观设定文档：${draft.worldviewMd}`,
    `世界观：${JSON.stringify(draft.worldSetting)}`,
    `人物：${JSON.stringify(draft.characters)}`,
    `核心冲突：${draft.coreConflict}`,
    `伏笔列表：${draft.hooks.join("；")}`,
  ];
  const docs = await splitter.createDocuments(textBlocks);
  const vectors = await embeddings.embedDocuments(docs.map((doc) => doc.pageContent));

  await withTransaction(async (client) => {
    // 先清掉该脑洞的旧向量，再写入新向量，最后更新指纹，三者同事务保证一致。
    await client.query("DELETE FROM documents WHERE idea_id = $1", [draft.id]);
    for (let index = 0; index < docs.length; index += 1) {
      await client.query(
        `INSERT INTO documents (id, idea_id, chunk_index, page_content, embedding)
         VALUES ($1, $2, $3, $4, $5::vector)`,
        [
          `${draft.id}-${index}`,
          draft.id,
          index,
          docs[index].pageContent,
          toVectorLiteral(vectors[index]),
        ]
      );
    }
    await client.query("UPDATE ideas SET rag_fingerprint = $1 WHERE id = $2", [
      fingerprint,
      draft.id,
    ]);
  });
}

/**
 * 按查询文本召回指定脑洞最相关的 k 条设定片段。
 * 使用 pgvector 的余弦距离（<=>）排序，严格限定 idea_id，不会跨脑洞召回。
 */
export async function recallSetting(query: string, ideaId: string, k = 4) {
  if (!ideaId) return [];
  const vector = await embeddings.embedQuery(query);
  const { rows } = await dbQuery<{ page_content: string }>(
    `SELECT page_content
     FROM documents
     WHERE idea_id = $1
     ORDER BY embedding <=> $2::vector
     LIMIT $3`,
    [ideaId, toVectorLiteral(vector), k]
  );
  return rows.map((row) => ({ pageContent: row.page_content, metadata: {} }));
}

// 保留导出以兼容可能的调用方；指纹现在由 PostgreSQL 存储。
export { setRagFingerprint };
