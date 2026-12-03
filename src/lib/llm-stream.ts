// LangChain 的流式内容可能是纯字符串，也可能是含 text 字段的片段数组。
type StreamChunk = { content?: unknown };

/** 将单块流式输出归一化为可显示的文本，忽略无法识别的内容。 */
function chunkToText(chunk: StreamChunk): string {
  const content = chunk.content;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .map((part: unknown) => {
      if (typeof part === "string") return part;
      if (part && typeof part === "object" && "text" in part) {
        const text = (part as { text?: unknown }).text;
        return typeof text === "string" ? text : "";
      }
      return "";
    })
    .join("");
}

/**
 * 把 LLM 的异步迭代流转换成 ReadableStream。
 * 输出为 UTF-8 编码的纯文本块，可直接作为 Response 的 body 返回给前端逐字渲染。
 */
export function toTextStream(source: AsyncIterable<StreamChunk>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const chunk of source) {
          const text = chunkToText(chunk);
          if (text) controller.enqueue(encoder.encode(text));
        }
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  });
}
