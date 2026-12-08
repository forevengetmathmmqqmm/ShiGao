import { create } from "zustand";
import { BookDraft, ChapterGuide, Character, OutlineNode, Phase } from "@/lib/story-schema";
import { persist } from "zustand/middleware";

/** 书稿状态及其更新操作，所有变更都会落到 draft 上以便统一持久化。 */
interface StoryState {
  draft: BookDraft;
  selectedModelId: string;
  setSelectedModelId: (id: string) => void;
  setPhase: (p: Phase) => void;
  setRawIdea: (idea: string) => void;
  addWorldItem: (key: string, val: string) => void;
  addCharacter: (c: Character) => void;
  setConflict: (s: string) => void;
  setOutline: (outline: OutlineNode[]) => void;
  setChapterGuide: (guide: ChapterGuide) => void;
  pushChat: (role: "user" | "assistant", content: string) => void;
  removeChat: (index: number) => void;
  clearChatHistory: () => void;
  resetDraft: () => void;
}

/** 初始空草稿；每次重置时还会重新生成 id。 */
const initDraft: BookDraft = {
  id: crypto.randomUUID(),
  title: "未命名书稿",
  rawIdea: "",
  phase: "IDEA_INPUT",
  worldSetting: {},
  characters: [],
  coreConflict: "",
  outline: [],
  chapterGuides: [],
  chatHistory: [],
  hooks: [],
};

/**
 * 全局书稿状态。
 * persist 中间件将 draft 存入 localStorage（键：story-guide-storage），刷新页面后可继续编辑。
 */
export const useStoryStore = create<StoryState>()(
  persist(
    (set) => ({
      draft: initDraft,
      selectedModelId: "qwen-omni",
      setSelectedModelId: (id) => set({ selectedModelId: id }),
      setPhase: (p) => set((s) => ({ draft: { ...s.draft, phase: p } })),
      setRawIdea: (idea) => set((s) => ({ draft: { ...s.draft, rawIdea: idea } })),
      addWorldItem: (k, v) => set((s) => ({ draft: { ...s.draft, worldSetting: { ...s.draft.worldSetting, [k]: v } } })),
      addCharacter: (c) => set((s) => ({ draft: { ...s.draft, characters: [...s.draft.characters, c] } })),
      setConflict: (str) => set((s) => ({ draft: { ...s.draft, coreConflict: str } })),
      setOutline: (outline) => set((s) => ({ draft: { ...s.draft, outline } })),
      setChapterGuide: (guide) =>
        set((s) => ({
          draft: {
            ...s.draft,
            // 按章节号去重覆盖，重新生成同一章时不会留下旧版本。
            chapterGuides: [
              ...s.draft.chapterGuides.filter((g) => g.chapterNo !== guide.chapterNo),
              guide,
            ],
          },
        })),
      pushChat: (role, content) => set((s) => ({ draft: { ...s.draft, chatHistory: [...s.draft.chatHistory, { role, content }] } })),
      // 按索引删除单条消息；索引来自渲染时的位置，删除后其余消息会前移。
      removeChat: (index) =>
        set((s) => ({
          draft: { ...s.draft, chatHistory: s.draft.chatHistory.filter((_, i) => i !== index) },
        })),
      // 清空对话记录，保留其它草稿设定与当前阶段。
      clearChatHistory: () => set((s) => ({ draft: { ...s.draft, chatHistory: [] } })),
      // 重新生成 id，使新草稿与旧草稿的向量库记录相互隔离。
      resetDraft: () => set({ draft: { ...initDraft, id: crypto.randomUUID() } }),
    }),
    { name: "story-guide-storage" }
  )
);
