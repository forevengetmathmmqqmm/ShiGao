import { MODEL_CATALOG } from "@/lib/model-catalog";

/** 返回当前已配置密钥的模型列表，供前端展示切换控件。 */
export const runtime = "nodejs";

export async function GET() {
  const models = MODEL_CATALOG.filter((item) => Boolean(process.env[item.apiKeyEnv])).map(
    ({ id, label, provider, description, reasoning }) => ({
      id,
      label,
      provider,
      description,
      reasoning,
    })
  );
  return Response.json({ models, defaultId: models[0]?.id ?? null });
}
