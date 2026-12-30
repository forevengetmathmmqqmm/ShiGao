import type { BookDraft, ChapterGuide, OutlineNode, Phase } from "@/lib/story-schema";

/** 阶段标识到界面文案的映射。 */
export const PHASE_LABEL: Record<Phase, string> = {
  IDEA_INPUT: "脑洞输入",
  WORLD_BUILD: "世界观",
  CHARACTER: "人物",
  CONFLICT: "核心冲突",
  OUTLINE: "大纲",
  CHAPTER_GUIDE: "章节指引",
};

/** 把大纲节点格式化为可展示的纯文本。 */
export function outlineToText(outline: OutlineNode[]) {
  return outline
    .map((node) => `第 ${node.chapterIndex} 章 ${node.title}\n${node.desc}\n【设计理由】${node.reason}`)
    .join("\n\n");
}

/** 把章节指导对象格式化为可展示的纯文本。 */
export function guideToText(guide: ChapterGuide) {
  return [
    `第 ${guide.chapterNo} 章 ${guide.title}`,
    `核心目标：${guide.coreGoal}`,
    `场景与基调：${guide.sceneSuggest}`,
    `需带出信息：${guide.needShowInfo}`,
    `设定雷区：${guide.avoid}`,
    `创作理由：${guide.reason}`,
    `参考片段（仅启发，不是代笔）：${guide.sampleSnippet}`,
  ].join("\n");
}

/** 写作记录分区：标题 + 纯文本内容。 */
export interface WritingSection {
  title: string;
  content: string;
}

/** 把草稿中的创作产出拆成有序的写作记录分区，空分区自动省略。 */
export function buildWritingSections(d: BookDraft): WritingSection[] {
  const sections: WritingSection[] = [];
  if (d.rawIdea.trim()) {
    sections.push({ title: "原始脑洞", content: d.rawIdea });
  }
  // 新流程以世界观 Markdown 文档为准；旧草稿回退到键值对设定。
  if (d.worldviewMd.trim()) {
    sections.push({ title: "世界观设定", content: d.worldviewMd.trim() });
  } else {
    const world = Object.entries(d.worldSetting).filter(([, v]) => v.trim());
    if (world.length) {
      sections.push({
        title: "世界观设定",
        content: world.map(([k, v]) => `【${k}】${v}`).join("\n\n"),
      });
    }
  }
  if (d.characters.length) {
    sections.push({
      title: "人物设定",
      content: d.characters
        .map((c) =>
          [
            `【${c.name}】`,
            `身份：${c.identity}`,
            `动机：${c.motivation}`,
            `弱点：${c.weakness}`,
            `秘密：${c.secret}`,
            `人物弧线：${c.arc}`,
          ].join("\n")
        )
        .join("\n\n"),
    });
  }
  if (d.coreConflict.trim()) {
    sections.push({ title: "核心冲突", content: d.coreConflict });
  }
  if (d.outline.length) {
    sections.push({ title: "故事大纲", content: outlineToText(d.outline) });
  }
  if (d.chapterGuides.length) {
    sections.push({
      title: "章节指引",
      content: [...d.chapterGuides]
        .sort((a, b) => a.chapterNo - b.chapterNo)
        .map(guideToText)
        .join("\n\n"),
    });
  }
  if (d.hooks.length) {
    sections.push({ title: "灵感钩子", content: d.hooks.map((h, i) => `${i + 1}. ${h}`).join("\n") });
  }
  return sections;
}

/** 聊天记录展示项：role/content 与 chatHistory 一致，isIdea 标记补展示的原始脑洞。 */
export interface ChatDisplayItem {
  role: "user" | "assistant";
  content: string;
  /** 由 rawIdea 补到开头的脑洞消息，不对应 chatHistory 中的真实消息，不参与删除。 */
  isIdea?: boolean;
}

/**
 * 构造聊天记录展示列表：若 rawIdea 尚未出现在 chatHistory 中，则把它补到最前面作为第一条「我」的消息。
 * 这样历史/导入/清空过对话的脑洞，在聊天记录里也能看到最初的脑洞，且不会与 start() 写入的那条重复。
 */
export function buildChatDisplay(d: BookDraft): ChatDisplayItem[] {
  const items: ChatDisplayItem[] = d.chatHistory.map((msg) => ({ ...msg }));
  const idea = d.rawIdea.trim();
  if (idea && !d.chatHistory.some((msg) => msg.role === "user" && msg.content.trim() === idea)) {
    items.unshift({ role: "user", content: d.rawIdea, isIdea: true });
  }
  return items;
}

/** 统计单个脑洞的写作产出条目总数。 */
export function writingCount(d: BookDraft) {
  return (
    (d.worldviewMd.trim() ? 1 : Object.keys(d.worldSetting).length) +
    d.characters.length +
    d.outline.length +
    d.chapterGuides.length +
    d.hooks.length +
    (d.rawIdea.trim() ? 1 : 0) +
    (d.coreConflict.trim() ? 1 : 0)
  );
}
