/**
 * 模型目录：所有可切换模型的元数据（不含密钥），前后端共用。
 * 新增模型只需在此添加一项，并在 .env.local 配置对应的 apiKeyEnv。
 */
export const MODEL_CATALOG = [
  {
    id: "qwen-omni",
    label: "千问 3.5 Omni",
    provider: "千问 MaaS",
    description: "免费额度 100 万 token（至 2027-03），响应快，默认模型",
    model: "qwen3.5-omni-plus",
    baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
    apiKeyEnv: "QWEN_API_KEY",
    reasoning: false,
  },
  {
    id: "ds-v4-flash",
    label: "DeepSeek V4.1 Flash",
    provider: "阿里云百炼",
    description: "高速推理模型，1017 版本",
    model: "deepseek-v4.1-flash-1017",
    baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
    apiKeyEnv: "QWEN_API_KEY",
    reasoning: true,
  },
  {
    id: "qwen4-max",
    label: "千问 4 Max",
    provider: "阿里云百炼",
    description: "旗舰级模型，能力最强",
    model: "qwen4-max",
    baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
    apiKeyEnv: "QWEN_API_KEY",
    reasoning: true,
  },
  {
    id: "kimi-k3-pro",
    label: "Kimi K3.1 Pro",
    provider: "阿里云百炼",
    description: "月之暗面旗舰模型",
    model: "kimi-k3.1-pro",
    baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
    apiKeyEnv: "QWEN_API_KEY",
    reasoning: true,
  },
  {
    id: "ds-v4-flash-latest",
    label: "DeepSeek V4.1 Flash",
    provider: "阿里云百炼",
    description: "高速推理模型，最新别名",
    model: "deepseek-v4.1-flash",
    baseURL: "https://maas.qianwenaiapi.com/compatible-mode/v1",
    apiKeyEnv: "QWEN_API_KEY",
    reasoning: true,
  },
  {
    id: "hy4",
    label: "腾讯混元 hy4",
    provider: "腾讯云 TokenHub",
    description: "推理模型，思考更深入，适合复杂情节",
    model: "hy4",
    baseURL: "https://tokenhub.tencentmaas.com/v1",
    apiKeyEnv: "HUNYUAN_API_KEY",
    reasoning: true,
  },
  {
    id: "hy4-flash",
    label: "腾讯混元 hy4-flash",
    provider: "腾讯云 TokenHub",
    description: "推理模型，响应更快，作为自动降级备选",
    model: "hy4-flash",
    baseURL: "https://tokenhub.tencentmaas.com/v1",
    apiKeyEnv: "HUNYUAN_API_KEY",
    reasoning: true,
  },
  {
    id: "glm-flash",
    label: "智谱 GLM 4.7 Flash",
    provider: "智谱开放平台",
    description: "高峰期容易限流，仅作手动备用",
    model: "glm-4.7-flash",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    apiKeyEnv: "GLM_API_KEY",
    reasoning: false,
  },
] as const;

export type ModelId = (typeof MODEL_CATALOG)[number]["id"];

export const DEFAULT_MODEL_ID: ModelId = "qwen-omni";
export const FALLBACK_MODEL_ID: ModelId = "hy4-flash";

/** 判断字符串是否为已注册的模型 ID。 */
export function isModelId(value: string | undefined): value is ModelId {
  return MODEL_CATALOG.some((item) => item.id === value);
}
