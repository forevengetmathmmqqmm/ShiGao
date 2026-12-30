// 统一的错误信息结构：HTTP 状态码、面向用户的提示、是否值得自动/手动重试。
type ApiErrorInfo = { status: number; message: string; retryable: boolean };

/**
 * 判断错误是否为模型限流。
 * 兼容 HTTP 状态码、LangChain 错误码，以及不同服务商的错误文案。
 */
export function isRateLimitError(error: unknown): boolean {
  const err = error as {
    status?: number;
    lc_error_code?: string;
    message?: string;
  } | null;
  return (
    err?.status === 429 ||
    err?.lc_error_code === "MODEL_RATE_LIMIT" ||
    /429|rate.?limit|访问量过大|capacity/i.test(err?.message ?? "")
  );
}

/**
 * 判断错误是否值得重试。
 * 覆盖限流、服务端 5xx、超时与网络类错误；4xx 参数错误和余额不足不重试。
 */
export function shouldRetry(error: unknown): boolean {
  const err = error as {
    status?: number;
    code?: string;
    message?: string;
  } | null;
  const message = err?.message ?? "";

  // 余额不足虽然返回 429，但重试无意义。
  if (/insufficient_quota|billing|credit balance/i.test(message)) return false;

  if (err?.status === 408 || (err?.status !== undefined && err.status >= 500)) return true;
  // 其余 4xx 属于请求本身的问题，重试不会改变结果。
  if (err?.status !== undefined && err.status < 500) return false;

  const code = err?.code ?? "";
  if (["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN"].includes(code)) return true;

  return /429|rate.?limit|访问量过大|capacity|timeout|timed out|connection|fetch failed|socket/i.test(
    message
  );
}

/**
 * 把异常转换为对用户友好的提示与对应的 HTTP 状态。
 * - ZodError：客户端提交的数据不合法（400，不可重试）
 * - 限流：提示稍后再试（429，可重试）
 * - 其他：统一按服务不可用处理（500）
 */
export function describeApiError(error: unknown): ApiErrorInfo {
  const err = error as { name?: string } | null;

  if (err?.name === "ZodError") {
    return { status: 400, message: "提交的数据格式有误，请刷新页面后重试。", retryable: false };
  }

  if (isRateLimitError(error)) {
    return { status: 429, message: "模型当前访问量较大，请稍后再试。", retryable: true };
  }

  const message = (error as { message?: string } | null)?.message ?? "";
  if (/DATABASE_URL|ECONNREFUSED|relation|connect|password|pgvector/i.test(message)) {
    return { status: 503, message: "数据库连接失败，请检查 DATABASE_URL 与 PostgreSQL 服务状态。", retryable: true };
  }

  return { status: 500, message: "服务暂时不可用，请稍后重试。", retryable: true };
}

/**
 * 构造统一格式的 API 错误响应。
 * 限流时附带 Retry-After 响应头，建议客户端 30 秒后再试。
 */
export function apiErrorResponse(error: unknown): Response {
  // 兜底 500 会隐藏真实异常，务必在服务端日志中打印完整错误供排查。
  console.error("[API 错误]", error);
  const info = describeApiError(error);
  return Response.json(
    { error: info.message, retryable: info.retryable },
    {
      status: info.status,
      headers: info.status === 429 ? { "Retry-After": "30" } : undefined,
    }
  );
}
