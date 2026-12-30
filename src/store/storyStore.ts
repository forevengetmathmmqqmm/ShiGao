import { create } from "zustand";
import { BookDraft, ChapterGuide, Character, OutlineNode, Phase } from "@/lib/story-schema";

/** 书稿状态及其更新操作，所有变更都会同步写入 PostgreSQL。 */
interface StoryState {
  /** 当前正在编辑的脑洞草稿（始终与 drafts 中 activeId 对应的项一致）。 */
  draft: BookDraft;
  /** 全部历史脑洞，按最近有内容更新的顺序排列。 */
  drafts: BookDraft[];
  /** 当前选中的脑洞 id。 */
  activeId: string;
  selectedModelId: string;
  /** 是否已从服务端加载完成。 */
  hydrated: boolean;
  /** 数据库同步失败时的提示，成功时清空。 */
  syncError: string | null;
  /** 从服务端拉取脑洞列表，并迁移浏览器里的旧 localStorage 数据。 */
  hydrate: () => Promise<void>;
  setSelectedModelId: (id: string) => void;
  setPhase: (p: Phase) => void;
  setRawIdea: (idea: string) => void;
  /** 写入大模型生成/调整后的完整世界观 Markdown 文档。 */
  setWorldviewMd: (md: string) => void;
  /** 完全否定当前世界观：清空世界观及基于它生成的全部设定，保留原始脑洞。 */
  rejectWorldview: () => void;
  addWorldItem: (key: string, val: string) => void;
  addCharacter: (c: Character) => void;
  setConflict: (s: string) => void;
  setOutline: (outline: OutlineNode[]) => void;
  setChapterGuide: (guide: ChapterGuide) => void;
  pushChat: (role: "user" | "assistant", content: string) => void;
  removeChat: (index: number) => void;
  clearChatHistory: () => void;
  /** 归档当前脑洞并开启一个新的空白脑洞。 */
  startNewIdea: () => Promise<void>;
  /** 切换当前脑洞，draft 及其聊天/写作记录随之切换。 */
  selectIdea: (id: string) => void;
  /** 重命名指定脑洞。 */
  renameIdea: (id: string, title: string) => void;
  /** 删除指定脑洞；若删空则自动补一个空白脑洞。 */
  deleteIdea: (id: string) => Promise<void>;
  /** 兼容旧的「重新开始」语义：归档当前脑洞并新建空白脑洞。 */
  resetDraft: () => Promise<void>;
}

const DEFAULT_TITLE = "未命名书稿";
const LEGACY_STORAGE_KEY = "story-guide-storage";
const PREF_MODEL_KEY = "shigao:selected-model-id";
const PREF_ACTIVE_KEY = "shigao:active-idea-id";

/** 创建一份全新的空白草稿，每次都生成独立 id 与独立的数组/对象引用。 */
function makeEmptyDraft(): BookDraft {
  return {
    id: crypto.randomUUID(),
    title: DEFAULT_TITLE,
    rawIdea: "",
    phase: "IDEA_INPUT",
    worldviewMd: "",
    worldSetting: {},
    characters: [],
    coreConflict: "",
    outline: [],
    chapterGuides: [],
    chatHistory: [],
    hooks: [],
  };
}

/** 尚未填写任何内容的空白草稿不需要在集锦中留档。 */
function hasContent(d: BookDraft): boolean {
  return Boolean(
    d.rawIdea.trim() ||
      d.chatHistory.length ||
      d.outline.length ||
      d.chapterGuides.length ||
      d.characters.length ||
      Object.keys(d.worldSetting).length ||
      d.worldviewMd.trim() ||
      d.coreConflict.trim()
      );
}

/** 首次用原始脑洞生成标题，避免集锦列表里全是「未命名书稿」。 */
function withAutoTitle(d: BookDraft): BookDraft {
  if (d.title !== DEFAULT_TITLE || !d.rawIdea.trim()) return d;
  const summary = d.rawIdea.trim().replace(/\s+/g, " ").slice(0, 24);
  return { ...d, title: summary.length < d.rawIdea.trim().length ? `${summary}…` : summary };
}

/** 读取浏览器里旧版 persist 存储的脑洞，用于一次性迁移到数据库。 */
function readLegacyDrafts(): BookDraft[] {
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { state?: { drafts?: BookDraft[]; draft?: BookDraft } };
    const list = Array.isArray(parsed.state?.drafts) ? parsed.state.drafts : [];
    if (parsed.state?.draft && !list.some((d) => d.id === parsed.state!.draft!.id)) {
      list.push(parsed.state.draft);
    }
    return list.filter((d) => d && typeof d.id === "string" && hasContent(d)).map(withAutoTitle);
  } catch {
    return [];
  }
}

// 串行保存队列：按脑洞 id 只保留最新待保存版本，保证多个脑洞的编辑都不会丢失。
const pendingSaves = new Map<string, BookDraft>();
let saveChain: Promise<void> = Promise.resolve();
let saveFailed = false;

function enqueueSave(draft: BookDraft) {
  pendingSaves.set(draft.id, draft);
  saveChain = saveChain.then(async () => {
    const entry = pendingSaves.entries().next().value;
    if (!entry) return;
    const [id, latest] = entry;
    pendingSaves.delete(id);
    try {
      const res = await fetch("/api/ideas", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft: latest }),
      });
      if (!res.ok) throw new Error(`保存失败（${res.status}）`);
      if (saveFailed) {
        saveFailed = false;
        useStoryStore.setState({ syncError: null });
      }
    } catch {
      saveFailed = true;
      useStoryStore.setState({ syncError: "同步到数据库失败，请检查服务是否可用。" });
    }
  });
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof data?.error === "string" ? data.error : `请求失败（${res.status}）`);
  }
  return data as T;
}

/** 统一更新当前脑洞，并把有变更的脑洞置顶、同步落库。 */
function updateActive(
  set: (partial: Partial<StoryState> | ((s: StoryState) => Partial<StoryState>)) => void,
  updater: (d: BookDraft) => BookDraft
) {
  set((s) => {
    const next = updater(s.draft);
    enqueueSave(next);
    return {
      draft: next,
      activeId: next.id,
      drafts: [next, ...s.drafts.filter((d) => d.id !== next.id)],
    };
  });
}

let hydrating: Promise<void> | null = null;

const initDraft = makeEmptyDraft();

/**
 * 全局书稿状态：服务端 PostgreSQL 为唯一数据源，localStorage 只存模型/选中脑洞偏好。
 */
export const useStoryStore = create<StoryState>()((set, get) => ({
  draft: initDraft,
  drafts: [initDraft],
  activeId: initDraft.id,
  selectedModelId: "qwen-omni",
  hydrated: false,
  syncError: null,

  hydrate: async () => {
    // 已加载且没有错误则跳过；有错误时允许点「重试加载」重新拉取。
    if (get().hydrated && !get().syncError) return;
    if (hydrating) return hydrating;
    hydrating = (async () => {
      try {
        // 1. 迁移旧版 localStorage 中有内容的脑洞（成功后清除旧键，避免重复迁移）。
        const legacy = readLegacyDrafts();
        if (legacy.length) {
          await apiJson("/api/ideas", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ drafts: legacy }),
          });
          window.localStorage.removeItem(LEGACY_STORAGE_KEY);
        }

        // 2. 拉取服务端脑洞列表；空库时创建一个空白草稿。
        let { drafts } = await apiJson<{ drafts: BookDraft[] }>("/api/ideas");
        if (drafts.length === 0) {
          ({ drafts } = await apiJson<{ drafts: BookDraft[] }>("/api/ideas", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
          }));
        }

        const remembered = window.localStorage.getItem(PREF_ACTIVE_KEY);
        const activeId =
          remembered && drafts.some((d) => d.id === remembered) ? remembered : drafts[0].id;
        const model = window.localStorage.getItem(PREF_MODEL_KEY);
        set({
          drafts,
          activeId,
          draft: drafts.find((d) => d.id === activeId) ?? drafts[0],
          selectedModelId: model || get().selectedModelId,
          hydrated: true,
          syncError: null,
        });
      } catch (error) {
        set({
          hydrated: true,
          syncError: error instanceof Error ? error.message : "加载脑洞失败，请检查数据库连接。",
        });
      } finally {
        hydrating = null;
      }
    })();
    return hydrating;
  },

  setSelectedModelId: (id) => {
    window.localStorage.setItem(PREF_MODEL_KEY, id);
    set({ selectedModelId: id });
  },
  setPhase: (p) => updateActive(set, (d) => ({ ...d, phase: p })),
  setRawIdea: (idea) => updateActive(set, (d) => withAutoTitle({ ...d, rawIdea: idea })),
  setWorldviewMd: (md) => updateActive(set, (d) => ({ ...d, worldviewMd: md })),
  rejectWorldview: () =>
    updateActive(set, (d) => ({
      ...d,
      phase: "WORLD_BUILD",
      worldviewMd: "",
      worldSetting: {},
      characters: [],
      coreConflict: "",
      outline: [],
      chapterGuides: [],
      hooks: [],
      chatHistory: [],
    })),
  addWorldItem: (k, v) =>
    updateActive(set, (d) => ({ ...d, worldSetting: { ...d.worldSetting, [k]: v } })),
  addCharacter: (c) =>
    updateActive(set, (d) => ({ ...d, characters: [...d.characters, c] })),
  setConflict: (str) => updateActive(set, (d) => ({ ...d, coreConflict: str })),
  setOutline: (outline) => updateActive(set, (d) => ({ ...d, outline })),
  setChapterGuide: (guide) =>
    updateActive(set, (d) => ({
      ...d,
      // 按章节号去重覆盖，重新生成同一章时不会留下旧版本。
      chapterGuides: [...d.chapterGuides.filter((g) => g.chapterNo !== guide.chapterNo), guide],
    })),
  pushChat: (role, content) =>
    updateActive(set, (d) => ({
      ...d,
      chatHistory: [...d.chatHistory, { role, content }],
    })),
  // 按索引删除单条消息；索引来自渲染时的位置，删除后其余消息会前移。
  removeChat: (index) =>
    updateActive(set, (d) => ({
      ...d,
      chatHistory: d.chatHistory.filter((_, i) => i !== index),
    })),
  // 清空对话记录，保留其它草稿设定与当前阶段。
  clearChatHistory: () => updateActive(set, (d) => ({ ...d, chatHistory: [] })),

  startNewIdea: async () => {
    const current = withAutoTitle(get().draft);
    // 确保当前脑洞最新内容先落库，再创建新脑洞。
    enqueueSave(current);
    const fresh = makeEmptyDraft();
    try {
      await apiJson("/api/ideas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft: fresh }),
      });
      window.localStorage.setItem(PREF_ACTIVE_KEY, fresh.id);
      set((s) => ({
        draft: fresh,
        activeId: fresh.id,
        drafts: [fresh, ...s.drafts.filter((d) => d.id !== current.id && d.id !== fresh.id)],
      }));
    } catch (error) {
      set({ syncError: error instanceof Error ? error.message : "新建脑洞失败" });
    }
  },

  selectIdea: (id) =>
    set((s) => {
      const found = s.drafts.find((d) => d.id === id);
      if (!found) return {};
      // 切换只改变当前脑洞，不打乱列表顺序；后台队列会继续刷完未保存变更。
      window.localStorage.setItem(PREF_ACTIVE_KEY, id);
      return { draft: found, activeId: id };
    }),

  renameIdea: (id, title) =>
    set((s) => {
      const nextTitle = title.trim() || DEFAULT_TITLE;
      const drafts = s.drafts.map((d) => (d.id === id ? { ...d, title: nextTitle } : d));
      const target = drafts.find((d) => d.id === id);
      if (target) enqueueSave(target);
      return {
        drafts,
        draft: s.activeId === id ? { ...s.draft, title: nextTitle } : s.draft,
      };
    }),

  deleteIdea: async (id) => {
    pendingSaves.delete(id);
    try {
      await apiJson(`/api/ideas?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    } catch (error) {
      set({ syncError: error instanceof Error ? error.message : "删除脑洞失败" });
      return;
    }
    const rest = get().drafts.filter((d) => d.id !== id);
    if (rest.length === 0) {
      const fresh = makeEmptyDraft();
      try {
        await apiJson("/api/ideas", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ draft: fresh }),
        });
        window.localStorage.setItem(PREF_ACTIVE_KEY, fresh.id);
        set({ draft: fresh, drafts: [fresh], activeId: fresh.id });
      } catch (error) {
        set({ syncError: error instanceof Error ? error.message : "创建空白脑洞失败" });
      }
      return;
    }
    if (get().activeId === id) {
      window.localStorage.setItem(PREF_ACTIVE_KEY, rest[0].id);
      set({ draft: rest[0], activeId: rest[0].id, drafts: rest });
    } else {
      set({ drafts: rest });
    }
  },

  resetDraft: async () => {
    await get().startNewIdea();
  },
}));
