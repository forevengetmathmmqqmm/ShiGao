import { promises as fs } from "node:fs";
import path from "node:path";
import { OpenAIEmbeddings } from "@langchain/openai";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import type { BookDraft } from "./story-schema";

// 入库单元：文本片段、对应的文档 ID 与向量。
type StoredDoc = { id: string; pageContent: string; vector: number[] };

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

/** 返回向量库文件的绝对路径（默认项目根目录下的 .chroma/story-setting.json）。 */
function storePath() {
  const dir = process.env.CHROMA_PERSIST_DIR || ".chroma";
  return path.resolve(dir, "story-setting.json");
}

/** 从本地 JSON 文件读取所有文档；文件不存在或损坏时按空库处理。 */
async function readStore(): Promise<StoredDoc[]> {
  try {
    return JSON.parse(await fs.readFile(storePath(), "utf8")) as StoredDoc[];
  } catch {
    return [];
  }
}

/** 覆盖写入向量库，必要时自动创建父目录。 */
async function writeStore(docs: StoredDoc[]) {
  const file = storePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(docs), "utf8");
}

/** 计算两个向量的余弦相似度，用于按语义匹配相关设定，值越大越相关。 */
function cosineSimilarity(a: number[], b: number[]) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (!normA || !normB) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

// 进程内缓存的上次入库指纹，避免对未变更的草稿重复调用嵌入接口。
let cachedFingerprint = "";

/**
 * 根据参与检索的字段生成草稿指纹。
 * 对话记录、大纲等字段变化不会影响设定召回，因此不计入指纹。
 */
function draftFingerprint(draft: BookDraft) {
  return JSON.stringify([
    draft.id,
    draft.rawIdea,
    draft.worldSetting,
    draft.characters,
    draft.coreConflict,
    draft.hooks,
  ]);
}

/**
 * 将草稿中的关键设定切分、向量化并写入本地 JSON "向量库"。
 * 若指纹未变化且文件已存在，则跳过处理以节省嵌入调用。
 */
export async function ingestDraft(draft: BookDraft) {
  // 指纹是对"参与向量化的设定字段"做 JSON 序列化得到的字符串：
  // 字段内容不变 → 字符串不变；任一字段变化 → 字符串变化。它相当于设定内容的版本号。
  // 参与拼接的字段（见 draftFingerprint）：
  // - id：书稿 ID，换一本书时强制重新入库，避免复用上一本书的向量；
  // - rawIdea：用户输入的原始脑洞；
  // - worldSetting：世界观键值对，例如时代、地点、能力规则；
  // - characters：人物设定数组，包括身份、动机、弱点、秘密、人物弧线；
  // - coreConflict：核心冲突，即故事的主要矛盾；
  // - hooks：伏笔列表，用于后续按语义召回。
  // 对话记录、大纲、章节指导不参与指纹：它们不影响设定召回。
  const fingerprint = draftFingerprint(draft);
  // 还要确认库文件真实存在：进程重启后 cachedFingerprint 会清空，
  // 即使指纹相同，也必须重新入库，否则召回时无文件可读。
  const exists = await fs
    .access(storePath())
    .then(() => true)
    .catch(() => false);
  console.log("🚀 ~ ingestDraft ~ exists:", exists)
  // 指纹一致（设定未变）且库文件存在，就跳过切分与嵌入，节省模型调用开销。
  if (fingerprint === cachedFingerprint && exists) return;

  // 先把要参与检索的设定整理成 5 类文本块；每段都带中文前缀作为语义标签，
  // 这样切片后即使脱离原上下文，也能看出它属于脑洞/世界观/人物/冲突/伏笔中的哪一类。
  const textBlocks = [
    `原始脑洞：${draft.rawIdea}`,
    `世界观：${JSON.stringify(draft.worldSetting)}`,
    `人物：${JSON.stringify(draft.characters)}`,
    `核心冲突：${draft.coreConflict}`,
    `伏笔列表：${draft.hooks.join("；")}`,
  ];
  // 切分成小片段（600 字符、重叠 80 字符）后再向量化，原因有三：
  // 1. 嵌入模型有 token 上限，整篇设定直接编码可能被截断或失败；
  // 2. 片段粒度更细，召回时能只取与当前问题相关的部分，避免无关设定稀释提示词；
  // 3. 片段之间保留重叠，避免某条设定恰好被切在边界上而丢失上下文。
  const docs = await splitter.createDocuments(textBlocks);
  // 为每个片段生成向量，把文本映射到语义空间。这里有两个向量概念：
  // - "用户问题的向量"：提问时由 embeddings.embedQuery(问题) 现场生成，见 recallSetting；
  // - "片段向量"：这里由 embeddings.embedDocuments() 为每个设定片段生成，并存入 JSON 库的 vector。
  // 它们由同一个嵌入模型输出，都是定长数字数组，因此可用余弦相似度比较语义接近程度，
  // 实现语义检索，而不是只能做关键词匹配（问"能力从哪来"也能命中"能力是意外获得"）。
  const vectors = await embeddings.embedDocuments(docs.map((doc) => doc.pageContent));
  // 用本地 JSON 文件充当一个轻量"向量数据库"：
  // - id = 书稿 ID + 序号，保证片段唯一，且换书稿时不会与旧向量混淆；
  // - pageContent 保留切片原文，命中后可直接拼进提示词；
  // - vector 与片段一一对应，是相似度排序的依据。
  await writeStore(
    docs.map((doc, index) => ({
      id: `${draft.id}-${index}`,
      pageContent: doc.pageContent,
      vector: vectors[index],
    }))
  );
  // 入库成功后更新指纹：设定没变时直接跳过，避免重复调用嵌入接口产生开销。
  cachedFingerprint = fingerprint;
}

/**
 * 按查询文本召回最相关的 k 条设定片段。
 * 返回结构与 LangChain 文档一致；库中无内容时直接返回空数组。
 */
export async function recallSetting(query: string, k = 4) {
  const docs = await readStore();
  if (docs.length === 0) return [];
  const vector = await embeddings.embedQuery(query);
  return docs
    .map((doc) => ({ doc, score: cosineSimilarity(vector, doc.vector) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, k)
    .map(({ doc }) => ({ pageContent: doc.pageContent, metadata: {} }));
}
