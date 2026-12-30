"use client";

/** 单条对话气泡：创作页可传 onDelete 删除单条，集锦页只读回看用 compact 样式。 */
export function ChatBubble({
  role,
  content,
  onDelete,
  disabled,
  streaming = false,
  compact = false,
  mb = 3,
  label,
}: {
  role: "user" | "assistant";
  content: string;
  onDelete?: () => void;
  disabled?: boolean;
  streaming?: boolean;
  compact?: boolean;
  /** 底部外边距档位：3 对应 mb-3，4 对应 mb-4。 */
  mb?: 3 | 4;
  /** 自定义发送者标签，默认按 role 显示「我」/「拾稿」。 */
  label?: string;
}) {
  const isUser = role === "user";
  const bubbleClass = streaming
    ? "border bg-white text-blue-700"
    : isUser
      ? "bg-blue-500 text-white"
      : compact
        ? "border bg-gray-50 text-gray-800"
        : "border bg-white text-gray-800";

  return (
    <div className={`${mb === 4 ? "mb-4" : "mb-3"} flex ${isUser ? "justify-end" : "justify-start"}`}>
      <div className={`max-w-[85%] rounded-lg px-3 py-2 ${bubbleClass}`}>
        <div className="mb-1 flex items-center justify-between gap-3 text-xs opacity-70">
          <span>{label ?? (isUser ? "我" : "拾稿")}</span>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              disabled={disabled}
              aria-label="删除这条消息"
              title="删除这条消息"
              className={`leading-none disabled:opacity-40 ${
                isUser ? "text-white hover:text-red-200" : "text-gray-400 hover:text-red-600"
              }`}
            >
              ×
            </button>
          )}
        </div>
        <div className={`whitespace-pre-wrap ${compact ? "text-sm" : ""}`}>{content}</div>
      </div>
    </div>
  );
}
