import { z } from "zod";

/** 创作流程阶段：脑洞输入 → 世界观 → 人物 → 核心冲突 → 大纲 → 章节指引。 */
export const PhaseEnum = z.enum([
  "IDEA_INPUT",
  "WORLD_BUILD",
  "CHARACTER",
  "CONFLICT",
  "OUTLINE",
  "CHAPTER_GUIDE",
]);
export type Phase = z.infer<typeof PhaseEnum>;

/** 人物设定：身份、动机、弱点、秘密与人物弧线，供访谈和大纲生成使用。 */
export const CharacterSchema = z.object({
  name: z.string(),
  identity: z.string(),
  motivation: z.string(),
  weakness: z.string(),
  secret: z.string(),
  arc: z.string(),
});
export type Character = z.infer<typeof CharacterSchema>;

/** 大纲节点：章节标题与内容，以及必须附带的设计理由。 */
export const OutlineNodeSchema = z.object({
  id: z.string(),
  title: z.string(),
  desc: z.string(),
  reason: z.string(), // 核心：为什么这么设计
  chapterIndex: z.number(),
});
export type OutlineNode = z.infer<typeof OutlineNodeSchema>;

/** 章节指导：包含叙事目标、场景建议、伏笔、设定雷区与参考片段。 */
export const ChapterGuideSchema = z.object({
  chapterNo: z.number(),
  title: z.string(),
  coreGoal: z.string(),
  sceneSuggest: z.string(),
  needShowInfo: z.string(),
  avoid: z.string(),
  reason: z.string(),
  sampleSnippet: z.string(),
});
export type ChapterGuide = z.infer<typeof ChapterGuideSchema>;

/**
 * 书稿聚合结构：贯穿引导全流程的核心数据。
 * 由 Zustand 持久化在浏览器，也是各 API 请求/校验的统一载荷。
 */
export const BookDraftSchema = z.object({
  id: z.string(),
  title: z.string().default("未命名书稿"),
  rawIdea: z.string(),
  phase: PhaseEnum,
  /** 由脑洞直接扩展生成的完整世界观 Markdown 文档（新流程的核心产出）。 */
  worldviewMd: z.string().default(""),
  /** 兼容旧草稿的键值对世界观；新流程以 worldviewMd 为准。 */
  worldSetting: z.record(z.string(), z.string()),
  characters: z.array(CharacterSchema),
  coreConflict: z.string(),
  outline: z.array(OutlineNodeSchema),
  chapterGuides: z.array(ChapterGuideSchema),
  chatHistory: z.array(
    z.object({ role: z.enum(["user", "assistant"]), content: z.string() })
  ),
  hooks: z.array(z.string()),
});
export type BookDraft = z.infer<typeof BookDraftSchema>;
