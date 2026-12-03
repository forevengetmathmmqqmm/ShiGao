import { ChatPromptTemplate } from "@langchain/core/prompts";
import type { z } from "zod";
import { guardedLlm } from "./llm-guard";

/**
 * 从模型输出中提取 JSON 文本。
 * 兼容 Markdown 代码块包裹以及 JSON 前后的解释性文字。
 */
function extractJson(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const raw = fenced ? fenced[1] : text;
  const start = raw.search(/[[{]/);
  const end = Math.max(raw.lastIndexOf("}"), raw.lastIndexOf("]"));
  if (start < 0 || end < start) throw new Error("模型输出中未找到 JSON 内容");
  return raw.slice(start, end + 1);
}

/**
 * 调用 LLM 生成结构化结果，并用 Zod Schema 校验输出。
 * 解析失败或字段不符合要求时会抛出异常，交由 API 路由统一处理。
 */
export async function generateStructured<T>(
  template: string,
  values: Record<string, string>,
  schema: z.ZodType<T>,
  modelId?: string
): Promise<T> {
  const prompt = ChatPromptTemplate.fromTemplate(template);
  const filled = await prompt.format(values);
  const result = await guardedLlm((llm) => llm.invoke(filled), {
    temperature: 0.5,
    timeout: 30000,
    modelId,
  });
  // 部分模型会返回片段数组，统一序列化为字符串后再提取 JSON。
  const content = typeof result.content === "string" ? result.content : JSON.stringify(result.content);
  // 先解析 JSON，再交给 Zod 校验字段结构。
  return schema.parse(JSON.parse(extractJson(content)));
}
