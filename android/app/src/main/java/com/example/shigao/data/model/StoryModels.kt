package com.example.shigao.data.model

import kotlinx.serialization.Serializable
import java.util.UUID

/** 创作流程阶段，与服务端 story-schema.ts 中的 PhaseEnum 一一对应。 */
enum class Phase {
    IDEA_INPUT,      // 脑洞输入
    WORLD_BUILD,     // 世界观构建
    CHARACTER,       // 人物设定
    CONFLICT,        // 核心冲突
    OUTLINE,         // 大纲生成
    CHAPTER_GUIDE,   // 章节写作指引
}

/** 对话消息，role 直接使用 "user" / "assistant"，与服务端载荷保持一致。 */
@Serializable
data class ChatMessage(val role: String, val content: String)

/** 人物设定：包含身份、动机、弱点、秘密与人物成长弧线。 */
@Serializable
data class Character(
    val name: String,         // 人物姓名
    val identity: String,     // 身份背景
    val motivation: String,   // 核心动机
    val weakness: String,     // 弱点
    val secret: String,       // 隐藏秘密
    val arc: String,          // 人物成长弧线
)

/** 大纲章节节点，chapterIndex 用于与章节指引按章号关联。 */
@Serializable
data class OutlineNode(
    val id: String,           // 节点唯一标识
    val title: String,        // 章节标题
    val desc: String,         // 章节梗概
    val reason: String,       // 该章节的设计理由
    val chapterIndex: Int,    // 章号（从 1 开始）
)

/** 单章写作指导：给出目标、场景、信息点、雷区及参考片段。 */
@Serializable
data class ChapterGuide(
    val chapterNo: Int,          // 章号
    val title: String,           // 章节标题
    val coreGoal: String,        // 本章核心目标
    val sceneSuggest: String,    // 场景与基调建议
    val needShowInfo: String,    // 需要带出的信息
    val avoid: String,           // 需要避开的设定雷区
    val reason: String,          // 设计理由
    val sampleSnippet: String,   // 参考片段（仅作启发，不是代笔）
)

/** 书稿聚合结构，对应 src/lib/story-schema.ts 的 BookDraft。 */
@Serializable
data class BookDraft(
    val id: String = UUID.randomUUID().toString(),  // 书稿唯一 id，重新开始时会重新生成
    val title: String = "未命名书稿",
    val rawIdea: String = "",                       // 用户输入的原始脑洞
    val phase: Phase = Phase.IDEA_INPUT,            // 当前创作阶段
    val worldSetting: Map<String, String> = emptyMap(), // 世界观条目（键为维度名）
    val characters: List<Character> = emptyList(),
    val coreConflict: String = "",
    val outline: List<OutlineNode> = emptyList(),
    val chapterGuides: List<ChapterGuide> = emptyList(),
    val chatHistory: List<ChatMessage> = emptyList(),
    val hooks: List<String> = emptyList(),          // 待回收的伏笔
)

/** 模型元数据，对应 /api/models 返回项；不含任何密钥。 */
@Serializable
data class ModelInfo(
    val id: String,                    // 请求时传给服务端的模型标识
    val label: String,                 // 界面展示名称
    val provider: String = "",         // 提供方
    val description: String = "",      // 模型简介
    val reasoning: Boolean = false,    // 是否为推理模型
)

/** 服务端未启动时使用的本地模型目录镜像，仅用于展示，不承载密钥。 */
object ModelCatalog {
    /** 默认选中的模型 id。 */
    const val DEFAULT_ID = "qwen-omni"

    /** 本地可用的模型清单，作为服务端不可用时的兜底选项。 */
    val all: List<ModelInfo> = listOf(
        ModelInfo("qwen-omni", "千问 3.5 Omni", "千问 MaaS", "免费额度，响应快，默认模型"),
        ModelInfo("ds-v4-flash", "DeepSeek V4.1 Flash", "阿里云百炼", "高速推理模型"),
        ModelInfo("qwen4-max", "千问 4 Max", "阿里云百炼", "旗舰级模型，能力最强"),
        ModelInfo("kimi-k3-pro", "Kimi K3.1 Pro", "阿里云百炼", "月之暗面旗舰模型"),
        ModelInfo("ds-v4-flash-latest", "DeepSeek V4.1 Flash", "阿里云百炼", "高速推理模型，最新别名"),
        ModelInfo("hy4", "腾讯混元 hy4", "腾讯云 TokenHub", "推理模型，适合复杂情节"),
        ModelInfo("hy4-flash", "腾讯混元 hy4-flash", "腾讯云 TokenHub", "推理模型，自动降级备选"),
        ModelInfo("glm-flash", "智谱 GLM 4.7 Flash", "智谱开放平台", "高峰期容易限流，手动备用"),
    )
}
