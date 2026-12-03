import { ChatOpenAI } from "@langchain/openai";
import { isRateLimitError, shouldRetry } from "./api-error";

/** 休眠指定毫秒数，用于节流和限流退避。 */
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// 相邻两次模型请求的最小间隔（默认 600ms），降低触发限流的概率。
const MIN_GAP_MS = Math.max(0, Number(process.env.LLM_MIN_GAP_MS ?? 600));
// 限流时的最大重试次数（默认 3 次）。
const MAX_ATTEMPTS = Math.max(1, Number(process.env.LLM_MAX_ATTEMPTS ?? 3));

// 全局串行队列：所有模型调用排队执行，避免并发请求叠加限流。
let queueTail: Promise<unknown> = Promise.resolve();
// 上一次请求开始的时间戳，用于计算两次请求之间的间隔。
let lastStart = 0;

/** 将任务加入全局队列，并保证它与上一个任务至少间隔 MIN_GAP_MS。 */
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queueTail.then(async () => {
    const wait = lastStart + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastStart = Date.now();
    return task();
  });
  queueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

/**
 * 从错误携带的响应头中读取 retry-after（单位为秒），并转换为毫秒。
 * 只接受正数，且等待时间上限为 10 秒，避免被服务端指定的过长等待卡死。
 */
function getRetryAfter(error: unknown): number | undefined {
  const headers = (
    error as { headers?: { get?: (name: string) => string | null } } | null
  )?.headers;
  const raw = headers?.get?.("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 10000);
  return undefined;
}

/**
 * 创建 ChatOpenAI 实例。
 * fallback 使用独立的模型/密钥/地址配置，未单独配置密钥时回退到主模型的凭据。
 * maxRetries 设为 0：重试策略统一由 guardedLlm 控制。
 */
function createModel(kind: "primary" | "fallback", temperature: number, timeout: number) {
  if (kind === "fallback") {
    return new ChatOpenAI({
      model: process.env.LLM_FALLBACK_MODEL,
      apiKey: process.env.LLM_FALLBACK_API_KEY || process.env.OPENAI_API_KEY,
      configuration: { baseURL: process.env.LLM_FALLBACK_BASE_URL || process.env.OPENAI_BASE_URL },
      temperature,
      maxRetries: 0,
      timeout,
    });
  }
  return new ChatOpenAI({
    model: process.env.LLM_MODEL,
    apiKey: process.env.OPENAI_API_KEY,
    configuration: { baseURL: process.env.OPENAI_BASE_URL },
    temperature,
    maxRetries: 0,
    timeout,
  });
}

/**
 * 统一的 LLM 调用入口：串行节流 + 限流重试 + 备用模型降级。
 * @param run 实际发起模型调用的函数，由调用方决定 invoke 还是 stream。
 * @param options temperature 与单次请求超时时间。
 */
export async function guardedLlm<T>(
  run: (model: ChatOpenAI) => Promise<T>,
  options?: { temperature?: number; timeout?: number }
): Promise<T> {
  const temperature = options?.temperature ?? 0.6;
  const timeout = options?.timeout ?? 60000;
  const hasFallback = Boolean(process.env.LLM_FALLBACK_MODEL);

  return enqueue(async () => {
    let lastError: unknown;

    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      try {
        return await run(createModel("primary", temperature, timeout));
      } catch (error) {
        console.log("🚀 ~ guardedLlm ~ error:", error)
        lastError = error;
        // 可重试错误（限流/5xx/超时/网络）才重试；达到最大次数或请求本身有误则跳出。
        if (attempt === MAX_ATTEMPTS - 1 || !shouldRetry(error)) break;
        // 优先遵循服务端 Retry-After，否则使用指数退避 + 随机抖动（上限 6 秒）。
        const delay =
          getRetryAfter(error) ?? Math.min(600 * 2 ** attempt + Math.random() * 300, 6000);
        await sleep(delay);
      }
    }

    // 主模型持续失败时，尝试切换到备用模型（含余额不足，备用可能用不同的 key）。
    if (hasFallback && (shouldRetry(lastError) || isRateLimitError(lastError))) {
      try {
        return await run(createModel("fallback", temperature, timeout));
      } catch {
        // 保留主模型的错误继续向上抛
      }
    }

    throw lastError;
  });
}
