package com.example.shigao.ui.story

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.shigao.data.StoryRepository
import com.example.shigao.data.model.ChatMessage
import com.example.shigao.data.model.ModelInfo
import com.example.shigao.data.model.Phase
import com.example.shigao.network.ShigaoApi

/** 将阶段枚举映射为界面展示的中文标签。 */
private fun phaseLabel(phase: Phase): String = when (phase) {
    Phase.IDEA_INPUT -> "脑洞输入"
    Phase.WORLD_BUILD -> "世界观"
    Phase.CHARACTER -> "人物"
    Phase.CONFLICT -> "核心冲突"
    Phase.OUTLINE -> "大纲"
    Phase.CHAPTER_GUIDE -> "章节指引"
}

/** 返回访谈阶段可手动进入的下一阶段；其余阶段由服务端流程自动推进。 */
private fun nextPhase(phase: Phase): Phase? = when (phase) {
    Phase.WORLD_BUILD -> Phase.CHARACTER
    Phase.CHARACTER -> Phase.CONFLICT
    else -> null
}

/** 对应 src/app/story/page.tsx：按阶段渲染引导流程，并统一处理加载、重试与冷却。 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun StoryScreen(api: ShigaoApi, repository: StoryRepository) {
    val vm: StoryViewModel = viewModel(
        factory = remember { StoryViewModelFactory(api, repository) }
    )
    val state by vm.ui.collectAsState()
    var showRestartDialog by remember { mutableStateOf(false) }
    var showClearDialog by remember { mutableStateOf(false) }
    val chatListState = rememberLazyListState()

    // 新增消息或流式文本变化时，自动滚动对话列表到底部
    LaunchedEffect(state.draft.chatHistory.size, state.streamText, state.loading) {
        val last = chatListState.layoutInfo.totalItemsCount - 1
        if (last >= 0) chatListState.animateScrollToItem(last)
    }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("拾稿｜小说引导助手") },
                actions = {
                    TextButton(onClick = { showRestartDialog = true }) { Text("重新开始") }
                },
            )
        }
    ) { padding ->
        Column(
            modifier = Modifier
                .padding(padding)
                .padding(16.dp)
                .fillMaxSize()
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // 模型选择：请求进行中禁用切换
            ModelSelector(
                models = state.models,
                selectedId = state.selectedModelId,
                enabled = !state.loading,
                onSelect = { vm.selectModel(it) },
            )

            // 当前阶段提示与「进入下一阶段」快捷按钮
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(
                    text = "当前阶段：${phaseLabel(state.draft.phase)}",
                    style = MaterialTheme.typography.bodyMedium,
                )
                Spacer(Modifier.weight(1f))
                nextPhase(state.draft.phase)?.let { next ->
                    TextButton(onClick = { vm.setPhase(next) }) { Text("进入下一阶段") }
                }
            }

            // 错误横幅：可重试错误在冷却结束后才允许点击重试
            state.error?.let { error ->
                ErrorBanner(
                    error = error,
                    loading = state.loading,
                    cooldown = state.cooldown,
                    onRetry = { vm.retry() },
                    onDismiss = { vm.dismissError() },
                )
            }

            // 脑洞输入页仅出现在初始阶段
            if (state.draft.phase == Phase.IDEA_INPUT) {
                IdeaInput(
                    idea = state.draft.rawIdea,
                    loading = state.loading,
                    cooldown = state.cooldown,
                    onIdeaChange = { vm.setRawIdea(it) },
                    onStart = { vm.start() },
                )
            }

            // 对话记录：流式输出作为临时气泡展示，未落库前不可删除
            ChatCard(
                history = state.draft.chatHistory,
                streamText = state.streamText,
                loading = state.loading,
                listState = chatListState,
                onDelete = { vm.removeChat(it) },
                onClear = { showClearDialog = true },
            )

            // 访谈输入仅在世界观 / 人物 / 冲突阶段显示，核心冲突阶段额外提供生成大纲入口
            if (state.draft.phase in setOf(Phase.WORLD_BUILD, Phase.CHARACTER, Phase.CONFLICT)) {
                ChatInput(
                    input = state.input,
                    loading = state.loading,
                    cooldown = state.cooldown,
                    onChange = { vm.setInput(it) },
                    onSend = { vm.send() },
                    showOutlineButton = state.draft.phase == Phase.CONFLICT,
                    onOutline = { vm.generateOutline() },
                )
            }

            // 大纲 / 章节指引结果区：resultText 为空时从草稿重新渲染已有内容
            if (state.draft.phase == Phase.OUTLINE || state.draft.phase == Phase.CHAPTER_GUIDE) {
                val hasUncovered = state.draft.outline.any { item ->
                    state.draft.chapterGuides.none { it.chapterNo == item.chapterIndex }
                }
                ResultCard(
                    text = state.resultText.ifBlank {
                        if (state.draft.phase == Phase.OUTLINE) {
                            outlineToText(state.draft.outline)
                        } else {
                            state.draft.chapterGuides.lastOrNull()?.let(::guideToText).orEmpty()
                        }
                    },
                    loading = state.loading,
                    cooldown = state.cooldown,
                    label = if (state.draft.phase == Phase.OUTLINE) "生成章节指引" else "生成下一章指引",
                    // 大纲阶段或仍有未覆盖的章节节点时才显示生成按钮
                    showButton = state.draft.phase == Phase.OUTLINE || hasUncovered,
                    onGenerate = { vm.generateChapter() },
                )
            }
        }
    }

    // 重新开始确认框：清空草稿与对话
    if (showRestartDialog) {
        AlertDialog(
            onDismissRequest = { showRestartDialog = false },
            title = { Text("重新开始") },
            text = { Text("确定重新开始吗？当前草稿和对话将被清空。") },
            confirmButton = {
                TextButton(onClick = { vm.restart(); showRestartDialog = false }) { Text("确定") }
            },
            dismissButton = {
                TextButton(onClick = { showRestartDialog = false }) { Text("取消") }
            },
        )
    }

    // 清空对话确认框：仅删除聊天记录，保留草稿设定
    if (showClearDialog) {
        AlertDialog(
            onDismissRequest = { showClearDialog = false },
            title = { Text("清空对话") },
            text = { Text("确定清空所有对话消息吗？草稿设定会保留。") },
            confirmButton = {
                TextButton(onClick = { vm.clearHistory(); showClearDialog = false }) { Text("确定") }
            },
            dismissButton = {
                TextButton(onClick = { showClearDialog = false }) { Text("取消") }
            },
        )
    }
}

/** 模型下拉选择器，并在下方展示当前模型的简介。 */
@Composable
private fun ModelSelector(
    models: List<ModelInfo>,
    selectedId: String,
    enabled: Boolean,
    onSelect: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    val current = models.find { it.id == selectedId }
    Column {
        Box {
            OutlinedButton(onClick = { expanded = true }, enabled = enabled) {
                Text("当前模型：${current?.label ?: selectedId}")
            }
            DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
                models.forEach { model ->
                    DropdownMenuItem(
                        text = { Text("${model.label}（${model.provider}）") },
                        onClick = {
                            onSelect(model.id)
                            expanded = false
                        },
                    )
                }
            }
        }
        if (!current?.description.isNullOrBlank()) {
            Text(
                text = current.description,
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

/** 错误提示条：可重试错误显示「重试」按钮，请求中或冷却期内置灰。 */
@Composable
private fun ErrorBanner(
    error: UiError,
    loading: Boolean,
    cooldown: Int,
    onRetry: () -> Unit,
    onDismiss: () -> Unit,
) {
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)) {
        Column(Modifier.padding(12.dp)) {
            Text(
                text = error.message,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onErrorContainer,
            )
            Row {
                if (error.retryable) {
                    TextButton(
                        onClick = onRetry,
                        enabled = !loading && cooldown <= 0,
                    ) { Text("重试") }
                }
                TextButton(onClick = onDismiss) { Text("关闭") }
            }
        }
    }
}

/** 脑洞输入卡片：输入初始想法并触发首次引导。 */
@Composable
private fun IdeaInput(
    idea: String,
    loading: Boolean,
    cooldown: Int,
    onIdeaChange: (String) -> Unit,
    onStart: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("输入你的脑洞想法，我们一步步落地小说")
        OutlinedTextField(
            value = idea,
            onValueChange = onIdeaChange,
            label = { Text("脑洞想法") },
            placeholder = { Text("例如：末世里一个能听懂植物说话的快递员") },
            minLines = 3,
            modifier = Modifier.fillMaxWidth(),
        )
        Button(
            onClick = onStart,
            enabled = idea.isNotBlank() && !loading && cooldown <= 0,
        ) {
            Text(if (loading) "正在生成引导…" else "开始引导")
        }
    }
}

/** 对话列表卡片：渲染已保存的消息，并在请求期间追加流式气泡与思考提示。 */
@Composable
private fun ChatCard(
    history: List<ChatMessage>,
    streamText: String,
    loading: Boolean,
    listState: LazyListState,
    onDelete: (Int) -> Unit,
    onClear: () -> Unit,
) {
    Card {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("对话记录", style = MaterialTheme.typography.bodyMedium)
                Spacer(Modifier.weight(1f))
                if (history.isNotEmpty()) {
                    TextButton(onClick = onClear, enabled = !loading) { Text("清空对话") }
                }
            }
            LazyColumn(
                state = listState,
                modifier = Modifier
                    .height(320.dp)
                    .padding(horizontal = 12.dp),
            ) {
                itemsIndexed(history) { index, message ->
                    ChatBubble(
                        message = message,
                        onDelete = { onDelete(index) },
                        deleteEnabled = !loading,
                    )
                }
                // 流式输出气泡尚未写入草稿，因此不提供删除按钮
                if (loading && streamText.isNotBlank()) {
                    item {
                        ChatBubble(
                            message = ChatMessage("assistant", streamText),
                            onDelete = null,
                            deleteEnabled = false,
                        )
                    }
                }
                // 流式内容为空时展示思考中提示
                if (loading) {
                    item {
                        Text(
                            text = "拾稿正在思考…",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.padding(vertical = 4.dp),
                        )
                    }
                }
            }
        }
    }
}

/** 单条聊天气泡：用户消息右对齐高亮，助手消息左对齐；onDelete 为 null 时不显示删除按钮。 */
@Composable
private fun ChatBubble(
    message: ChatMessage,
    onDelete: (() -> Unit)?,
    deleteEnabled: Boolean,
) {
    val isUser = message.role == "user"
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
    ) {
        Surface(
            shape = RoundedCornerShape(12.dp),
            color = if (isUser) {
                MaterialTheme.colorScheme.primary
            } else {
                MaterialTheme.colorScheme.surfaceVariant
            },
            modifier = Modifier.fillMaxWidth(0.85f),
        ) {
            Column(Modifier.padding(10.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (isUser) "我" else "拾稿",
                        style = MaterialTheme.typography.labelSmall,
                    )
                    Spacer(Modifier.weight(1f))
                    if (onDelete != null) {
                        IconButton(
                            onClick = onDelete,
                            enabled = deleteEnabled,
                            modifier = Modifier.size(24.dp),
                        ) {
                            Icon(
                                imageVector = Icons.Default.Close,
                                contentDescription = "删除这条消息",
                                modifier = Modifier.size(16.dp),
                            )
                        }
                    }
                }
                Text(
                    text = message.content,
                    style = MaterialTheme.typography.bodyMedium,
                    color = if (isUser) {
                        MaterialTheme.colorScheme.onPrimary
                    } else {
                        MaterialTheme.colorScheme.onSurfaceVariant
                    },
                )
            }
        }
    }
}

/** 访谈输入区：支持 Enter 发送，冷却期间显示倒计时；核心冲突阶段额外显示生成大纲按钮。 */
@Composable
private fun ChatInput(
    input: String,
    loading: Boolean,
    cooldown: Int,
    onChange: (String) -> Unit,
    onSend: () -> Unit,
    showOutlineButton: Boolean,
    onOutline: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            OutlinedTextField(
                value = input,
                onValueChange = onChange,
                placeholder = { Text("回答问题，按 Enter 发送") },
                modifier = Modifier.weight(1f),
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                keyboardActions = KeyboardActions(onSend = { onSend() }),
            )
            Button(
                onClick = onSend,
                enabled = input.isNotBlank() && !loading && cooldown <= 0,
                modifier = Modifier.padding(start = 8.dp),
            ) {
                Text(if (cooldown > 0) "等待 ${cooldown}s" else "发送")
            }
        }
        if (showOutlineButton) {
            Button(
                onClick = onOutline,
                enabled = !loading && cooldown <= 0,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("生成大纲（带理由）")
            }
        }
    }
}

/** 大纲 / 章节指引展示卡片：内容超高时内部可滚动，按需显示「生成指引」按钮。 */
@Composable
private fun ResultCard(
    text: String,
    loading: Boolean,
    cooldown: Int,
    label: String,
    showButton: Boolean,
    onGenerate: () -> Unit,
) {
    Card {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                text = text.ifBlank { "暂无内容" },
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier
                    .heightIn(max = 360.dp)
                    .verticalScroll(rememberScrollState()),
            )
            if (showButton) {
                Button(
                    onClick = onGenerate,
                    enabled = !loading && cooldown <= 0,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(label)
                }
            }
        }
    }
}
