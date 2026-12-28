import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

/**
 * PostgreSQL 连接池（懒加载单例）。
 * 只在首次请求时创建，避免 Next.js 构建/收集页面数据时就要求 DATABASE_URL。
 */
let pool: Pool | null = null;
let schemaReady: Promise<void> | null = null;

export function getPool(): Pool {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("未配置 DATABASE_URL，请先在 .env.local 中填写数据库连接串");
  }
  pool = new Pool({ connectionString, max: 5, idleTimeoutMillis: 30000 });
  return pool;
}

/** 幂等建表：应用首次访问数据库时自动执行，省去手动导入 SQL 的步骤。 */
async function ensureSchema() {
  const client = await getPool().connect();
  try {
    await client.query(`
      CREATE TABLE IF NOT EXISTS ideas (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '未命名书稿',
        phase TEXT NOT NULL DEFAULT 'IDEA_INPUT',
        draft_json JSONB NOT NULL,
        rag_fingerprint TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        idea_id TEXT NOT NULL REFERENCES ideas(id) ON DELETE CASCADE,
        chunk_index INTEGER NOT NULL,
        page_content TEXT NOT NULL,
        embedding vector(1024)
      );
      CREATE INDEX IF NOT EXISTS documents_idea_id_idx ON documents(idea_id);
    `);
  } finally {
    client.release();
  }
}

/** 执行 SQL 前确保表结构存在；并发调用共享同一次初始化。 */
export async function dbQuery<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<QueryResult<T>> {
  if (!schemaReady) {
    schemaReady = ensureSchema().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
  return getPool().query<T>(text, params);
}

/** 在单个事务中执行多条 SQL，任一条失败则整体回滚。 */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  if (!schemaReady) {
    schemaReady = ensureSchema().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
