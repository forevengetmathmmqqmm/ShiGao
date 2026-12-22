package com.example.shigao.ui.story
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.example.shigao.data.StoryRepository
import com.example.shigao.data.model.BookDraft
import com.example.shigao.data.model.ChatMessage
import com.example.shigao.data.model.ChapterGuide
import com.example.shigao.data.model.ModelCatalog
import com.example.shigao.data.model.ModelInfo
import com.example.shigao.data.model.OutlineNode
import com.example.shigao.data.model.Phase
import com.example.shigao.network.RequestError
import com.example.shigao.network.ShigaoApi
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import java.util.concurrent.atomic.AtomicBoolean

/** 保存请求时的草稿快照，重试时原样重发，与 Web 端 lastRequest 行为一致。 */
sealed interface PendingRequest {
    /** 首次引导请求：以脑洞开启世界观构建。 */
    data class Start(val draft: BookDraft) : PendingRequest
    /** 访谈对话请求：携带本轮用户输入。 */
    data class Chat(val draft: BookDraft, val text: String) : PendingRequest
    /** 生成大纲请求。 */
    data class Outline(val draft: BookDraft) : PendingRequest
    /** 生成单个章节指引请求。 */
    data class Chapter(val draft: BookDraft, val node: OutlineNode) : PendingRequest
}

/** 界面错误信息：message 为展示文案，retryable 决定是否显示「重试」按钮。 */
data class UiError(val message: String, val retryable: Boolean)

/** 页面全部 UI 状态的不可变快照，由 StateFlow 向 Compose 暴露。 */
data class StoryUiState(
    val ready: Boolean = false,                          // 初始化（读本地草稿与模型列表）是否完成
    val draft: BookDraft = BookDraft(),                  // 当前书稿
    val selectedModelId: String = ModelCatalog.DEFAULT_ID,
    val models: List<ModelInfo> = ModelCatalog.all,      // 可选模型列表
    val input: String = "",                              // 访谈输入框内容
    val loading: Boolean = false,                        // 是否有请求进行中
    val streamText: String = "",                         // 流式输出中的增量文本
    val resultText: String = "",                         // 大纲或章节指引的展示文本
    val error: UiError? = null,                          // 当前错误提示
    val cooldown: Int = 0,                               // 429 限流冷却剩余秒数
    val lastRequest: PendingRequest? = null,             // 最近一次请求，用于失败重试
)

/** 承载页面全部交互状态；对应 Web 端的 zustand store + page.tsx 的请求流程。 */
class StoryViewModel(
    private val api: ShigaoApi,
    private val repository: StoryRepository,
) : ViewModel() {
    private val _ui = MutableStateFlow(StoryUiState())
    val ui: StateFlow<StoryUiState> = _ui.asStateFlow()

    /** 原子标志，防止并发触发多个请求。 */
    private val inFlight = AtomicBoolean(false)
    /** 串行化草稿读写，避免流式回调与用户输入竞争。 */
    private val draftMutex = Mutex()
    /** 限流冷却倒计时任务，重新开始或再次触发时会被取消。 */
    private var cooldownJob: Job? = null

    /** 启动时恢复本地草稿与模型选择，并向服务端拉取可用模型；失败则使用本地目录。 */
    init {
        viewModelScope.launch {
            val savedDraft = repository.loadDraft()
            val savedModel = repository.loadModelId()
            val remoteModels = runCatching { api.getModels() }.getOrNull().orEmpty()
            val models = remoteModels.ifEmpty { ModelCatalog.all }
            val modelId = savedModel?.takeIf { id -> models.any { it.id == id } }
                ?: remoteModels.firstOrNull()?.id
                ?: ModelCatalog.DEFAULT_ID
            _ui.value = _ui.value.copy(
                ready = true,
                draft = savedDraft,
                selectedModelId = modelId,
                models = models,
            )
        }
    }

    /** 更新访谈输入框文本（仅 UI 状态，不持久化）。 */
    fun setInput(value: String) {
        _ui.value = _ui.value.copy(input = value)
    }

    /** 更新原始脑洞并持久化到草稿。 */
    fun setRawIdea(value: String) = viewModelScope.launch {
        updateDraft { it.copy(rawIdea = value) }
    }

    /** 手动切换创作阶段并持久化。 */
    fun setPhase(phase: Phase) = viewModelScope.launch {
        updateDraft { it.copy(phase = phase) }
    }

    /** 切换所选模型，并记住选择以便下次启动恢复。 */
    fun selectModel(id: String) = viewModelScope.launch {
        repository.saveModelId(id)
        _ui.value = _ui.value.copy(selectedModelId = id)
    }

    /** 首次引导：把脑洞作为第一条用户消息，并带着 WORLD_BUILD 阶段发起 start 请求。 */
    fun start() = viewModelScope.launch {
        Log.d("ShigaoDebug", "start${_ui.value.draft.rawIdea}")
        println("ShigaoDebug start${_ui.value.draft.rawIdea}")
        if (!available()) return@launch
        var request: PendingRequest? = null
        updateDraft { current ->
            val idea = current.rawIdea.trim()
            if (idea.isBlank()) {
                current
            } else {
                val prepared = current.copy(
                    phase = Phase.WORLD_BUILD,
                    chatHistory = current.chatHistory + ChatMessage("user", idea),
                )
                request = PendingRequest.Start(prepared)
                prepared
            }
        }
        Log.d("ShigaoDebug", "start() 准备发起请求：$request")
        request?.let { execute(it) }
        Log.d("ShigaoDebug", "start() execute 调用结束")
    }

    /** 访谈发言：先写入用户消息，再带着最新草稿发起 chat 请求。 */
    fun send() = viewModelScope.launch {
        val text = _ui.value.input.trim()
        if (text.isBlank() || !available()) return@launch
        var request: PendingRequest? = null
        updateDraft { current ->
            val prepared = current.copy(
                chatHistory = current.chatHistory + ChatMessage("user", text),
            )
            request = PendingRequest.Chat(prepared, text)
            prepared
        }
        _ui.value = _ui.value.copy(input = "")
        request?.let { execute(it) }
    }

    /** 基于当前草稿生成带设计理由的大纲。 */
    fun generateOutline() = viewModelScope.launch {
        if (!available()) return@launch
        execute(PendingRequest.Outline(_ui.value.draft))
    }

    /** 依次生成大纲节点的章节指引；每次只处理第一个尚无指引的节点，全部完成后只提示，不再请求。 */
    fun generateChapter() = viewModelScope.launch {
        if (!available()) return@launch
        val draft = _ui.value.draft
        val node = draft.outline.firstOrNull { item ->
            draft.chapterGuides.none { it.chapterNo == item.chapterIndex }
        }
        if (node == null) {
            appendAssistant("所有章节节点都已生成指引。")
            return@launch
        }
        execute(PendingRequest.Chapter(draft, node))
    }

    /** 使用保存的请求快照原样重发，不读取当前已变化的输入。 */
    fun retry() = viewModelScope.launch {
        val request = _ui.value.lastRequest ?: return@launch
        execute(request)
    }

    /** 关闭错误提示横幅，但保留 lastRequest 以便稍后重试。 */
    fun dismissError() {
        _ui.value = _ui.value.copy(error = null)
    }

    /** 重新开始：生成新 id 的草稿并清空界面状态。 */
    fun restart() = viewModelScope.launch {
        if (_ui.value.loading) return@launch
        cooldownJob?.cancel()
        val fresh = BookDraft()
        updateDraft { fresh }
        _ui.value = _ui.value.copy(
            draft = fresh,
            input = "",
            resultText = "",
            streamText = "",
            error = null,
            cooldown = 0,
            lastRequest = null,
        )
    }

    /** 清空对话记录，但保留世界观、人物等草稿设定。 */
    fun clearHistory() = viewModelScope.launch {
        if (_ui.value.loading) return@launch
        updateDraft { it.copy(chatHistory = emptyList()) }
        _ui.value = _ui.value.copy(streamText = "", error = null)
    }

    /** 按渲染位置删除单条消息；删除后其余消息索引前移。 */
    fun removeChat(index: Int) = viewModelScope.launch {
        if (_ui.value.loading) return@launch
        updateDraft { it.copy(chatHistory = it.chatHistory.filterIndexed { i, _ -> i != index }) }
    }

    /** 初始化完成、无进行中请求且不在限流冷却期时才允许发起新请求。 */
    private fun available(): Boolean =
        _ui.value.ready && !_ui.value.loading && _ui.value.cooldown <= 0

    /** 统一执行各类请求：维护 loading/流式文本、按类型更新草稿，并集中处理错误与资源释放。 */
    private suspend fun execute(request: PendingRequest) {
        if (!available() || !inFlight.compareAndSet(false, true)) return
        _ui.value = _ui.value.copy(
            loading = true,
            error = null,
            streamText = "",
            lastRequest = request,
        )
        // partial 记录流式已收到的文本，请求中途失败时也能保留已生成内容
        var partial = ""
        try {
            val modelId = _ui.value.selectedModelId
            when (request) {
                is PendingRequest.Start -> {
                    val full = api.chat(request.draft, request.draft.rawIdea, "start", modelId) { piece ->
                        partial += piece
                        _ui.value = _ui.value.copy(streamText = partial)
                    }
                    appendAssistant(full)
                }

                is PendingRequest.Chat -> {
                    val full = api.chat(request.draft, request.text, "chat", modelId) { piece ->
                        partial += piece
                        _ui.value = _ui.value.copy(streamText = partial)
                    }
                    appendAssistant(full)
                }

                is PendingRequest.Outline -> {
                    val outline = api.generateOutline(request.draft, modelId)
                    updateDraft { it.copy(outline = outline, phase = Phase.OUTLINE) }
                    _ui.value = _ui.value.copy(resultText = outlineToText(outline))
                }

                is PendingRequest.Chapter -> {
                    val guide = api.generateChapter(request.draft, request.node, modelId)
                    // 按章号去重替换，避免重复点击生成同一章的指引
                    updateDraft { draft ->
                        draft.copy(
                            chapterGuides = draft.chapterGuides
                                .filterNot { it.chapterNo == guide.chapterNo } + guide,
                            phase = Phase.CHAPTER_GUIDE,
                        )
                    }
                    _ui.value = _ui.value.copy(resultText = guideToText(guide))
                }
            }
        } catch (caught: RequestError) {
            // 服务端错误：保留已流式的部分内容，429 限流时启动 5 秒冷却
            if (partial.isNotBlank()) appendAssistant(partial)
            if (caught.status == 429) startCooldown(5)
            val message = if (caught.status == 429) {
                "模型当前访问量较大，已暂停 5 秒，请稍后重试。"
            } else {
                caught.message?.takeIf { it.isNotBlank() } ?: "请求失败，请稍后重试。"
            }
            _ui.value = _ui.value.copy(error = UiError(message, caught.retryable))
        } catch (caught: kotlinx.coroutines.CancellationException) {
            // 协程取消属于正常生命周期行为，必须继续向上抛出
            throw caught
        } catch (caught: Exception) {
            // 网络中断等未知异常：一律按不可重试处理
            if (partial.isNotBlank()) appendAssistant(partial)
            _ui.value = _ui.value.copy(
                error = UiError(
                    caught.message?.takeIf { it.isNotBlank() } ?: "请求失败，请稍后重试。",
                    false,
                )
            )
        } finally {
            // 无论成功或失败都释放请求锁并清空流式展示
            inFlight.set(false)
            _ui.value = _ui.value.copy(loading = false, streamText = "")
        }
    }

    /** 将非空文本作为助手消息追加到对话历史。 */
    private suspend fun appendAssistant(text: String) {
        if (text.isBlank()) return
        updateDraft { it.copy(chatHistory = it.chatHistory + ChatMessage("assistant", text)) }
    }

    /** 串行化草稿写入，避免流式回调与用户输入同时修改草稿。 */
    private suspend fun updateDraft(transform: (BookDraft) -> BookDraft) = draftMutex.withLock {
        saveDraft(transform(_ui.value.draft))
    }

    /** 先持久化草稿到本地，再同步更新 UI 状态。 */
    private suspend fun saveDraft(draft: BookDraft) {
        repository.saveDraft(draft)
        _ui.value = _ui.value.copy(draft = draft)
    }

    /** 限流冷却倒计时：每秒更新剩余秒数，结束后恢复为 0。 */
    private fun startCooldown(seconds: Int) {
        cooldownJob?.cancel()
        cooldownJob = viewModelScope.launch {
            for (left in seconds downTo 1) {
                _ui.value = _ui.value.copy(cooldown = left)
                delay(1000)
            }
            _ui.value = _ui.value.copy(cooldown = 0)
        }
    }
}

/** 为 StoryViewModel 提供 api 与 repository 构造参数的 Factory。 */
class StoryViewModelFactory(
    private val api: ShigaoApi,
    private val repository: StoryRepository,
) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(modelClass: Class<T>): T {
        if (modelClass.isAssignableFrom(StoryViewModel::class.java)) {
            return StoryViewModel(api, repository) as T
        }
        throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
    }
}

/** 将大纲节点列表格式化为可展示的纯文本。 */
fun outlineToText(outline: List<OutlineNode>): String = outline.joinToString("\n\n") { node ->
    "第 ${node.chapterIndex} 章 ${node.title}\n${node.desc}\n【设计理由】${node.reason}"
}

/** 将单章写作指引格式化为可展示的纯文本。 */
fun guideToText(guide: ChapterGuide): String = listOf(
    "第 ${guide.chapterNo} 章 ${guide.title}",
    "核心目标：${guide.coreGoal}",
    "场景与基调：${guide.sceneSuggest}",
    "需带出信息：${guide.needShowInfo}",
    "设定雷区：${guide.avoid}",
    "创作理由：${guide.reason}",
    "参考片段（仅启发，不是代笔）：${guide.sampleSnippet}",
).joinToString("\n")
