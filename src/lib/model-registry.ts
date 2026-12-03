import { ChatOpenAI } from "@langchain/openai";
import {
  DEFAULT_MODEL_ID,
  FALLBACK_MODEL_ID,
  isModelId,
  MODEL_CATALOG,
  type ModelId,
} from "./model-catalog";

/**
 * 服务端模型注册表：按 modelId 从目录取配置，密钥从环境变量读取。
 * 未知或缺失密钥的 id 会回退到默认模型，避免前端传入非法值导致整条链路崩溃。
 */
export function resolveModelId(requested: string | undefined): ModelId {
  if (!isModelId(requested)) return DEFAULT_MODEL_ID;
  const item = MODEL_CATALOG.find((m) => m.id === requested);
  return item && process.env[item.apiKeyEnv] ? requested : DEFAULT_MODEL_ID;
}

/** 选择降级目标：使用环境变量指定的备用模型，并避免与当前主模型相同。 */
export function resolveFallbackId(primary: ModelId): ModelId | null {
  // 未配置 LLM_FALLBACK_MODEL 时关闭自动降级。
  const configured = process.env.LLM_FALLBACK_MODEL;
  if (!configured) return null;
  const candidate = isModelId(configured) ? configured : FALLBACK_MODEL_ID;
  if (candidate === primary) return null;
  const item = MODEL_CATALOG.find((m) => m.id === candidate);
  return item && process.env[item.apiKeyEnv] ? candidate : null;
}

/** 创建 ChatOpenAI 实例。maxRetries 交由 guardedLlm 统一控制。 */
export function createChatModel(
  id: ModelId,
  temperature: number,
  timeout: number
): ChatOpenAI {
  const item = MODEL_CATALOG.find((m) => m.id === id)!;
  return new ChatOpenAI({
    model: item.model,
    apiKey: process.env[item.apiKeyEnv],
    configuration: { baseURL: item.baseURL },
    temperature,
    maxRetries: 0,
    timeout,
  });
}
