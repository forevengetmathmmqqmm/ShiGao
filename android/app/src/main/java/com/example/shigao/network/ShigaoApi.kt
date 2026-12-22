package com.example.shigao.network

import com.example.shigao.BuildConfig
import com.example.shigao.data.appJson
import com.example.shigao.data.model.BookDraft
import com.example.shigao.data.model.ChapterGuide
import com.example.shigao.data.model.ModelInfo
import com.example.shigao.data.model.OutlineNode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import java.io.IOException
import java.util.concurrent.TimeUnit

/** 与 Web 端 RequestError 对应：携带 HTTP 状态码与是否可重试。 */
class RequestError(message: String, val status: Int) : IOException(message) {
    /** 限流（429）与服务端错误（5xx）允许重试，其余错误视为不可重试。 */
    val retryable: Boolean get() = status == 429 || status in 500..599
}

/** JSON 请求体媒体类型，显式声明 utf-8 以保证中文正确传输。 */
private val JSON_MEDIA = "application/json; charset=utf-8".toMediaType()
/** 每次调用时读取 BuildConfig 中的服务端地址，并去掉末尾斜杠便于拼接路径。 */
private val baseUrl: String get() = BuildConfig.BASE_URL.trimEnd('/')

/** /api/story/chat 请求体，mode 区分首次引导 start 与后续对话 chat。 */
@Serializable
private data class ChatRequest(
    val draft: BookDraft,
    val userInput: String,
    val mode: String,
    val modelId: String,
)

/** /api/story/generate-outline 请求体。 */
@Serializable
private data class DraftAndModel(val draft: BookDraft, val modelId: String)

/** /api/story/generate-chapter 请求体。 */
@Serializable
private data class ChapterRequest(val draft: BookDraft, val node: OutlineNode, val modelId: String)

@Serializable
private data class OutlineResponse(val outline: List<OutlineNode>)

@Serializable
private data class ChapterResponse(val guide: ChapterGuide)

@Serializable
private data class ModelsResponse(val models: List<ModelInfo>, val defaultId: String? = null)

/** 服务端错误响应体，用于提取面向用户的中文提示。 */
@Serializable
private data class ErrorResponse(val error: String? = null, val retryable: Boolean? = null)

/** 对接现有 Next.js 服务端：只负责 HTTP 与流式读取，业务状态留在 ViewModel。 */
class ShigaoApi {
    /** 读超时设为 120 秒，因为大模型流式生成耗时较长；连接与写超时保持较短以便快速失败。 */
    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    /** GET /api/models：读取服务端已配置密钥的模型列表。 */
    suspend fun getModels(): List<ModelInfo> = withContext(Dispatchers.IO) {
        val request = Request.Builder().url("$baseUrl/api/models").get().build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw RequestError(errorText(response), response.code)
            val text = response.body?.string().orEmpty()
            appJson.decodeFromString<ModelsResponse>(text).models
        }
    }

    /**
     * POST /api/story/chat：逐块读取纯文本流。
     * charStream() 由 OkHttp 按响应头 charset=utf-8 增量解码，避免跨块的中文乱码。
     * @param onChunk 每读到一段增量文本即回调一次，用于界面逐字展示；返回完整文本。
     */
    suspend fun chat(
        draft: BookDraft,
        userInput: String,
        mode: String,
        modelId: String,
        onChunk: (String) -> Unit,
    ): String = withContext(Dispatchers.IO) {
        val payload = appJson.encodeToString(ChatRequest(draft, userInput, mode, modelId))
        val request = Request.Builder()
            .url("$baseUrl/api/story/chat")
            .post(payload.toRequestBody(JSON_MEDIA))
            .build()
        client.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw RequestError(errorText(response), response.code)
            val reader = response.body?.charStream()
                ?: throw RequestError("响应中没有可读流", 500)
            val buffer = CharArray(4096)
            val full = StringBuilder()
            // 按 4096 字符分块读取：count < 0 表示流结束，同时累积完整文本供调用方使用
            while (true) {
                val count = reader.read(buffer)
                if (count < 0) break
                if (count == 0) continue
                val piece = String(buffer, 0, count)
                full.append(piece)
                onChunk(piece)
            }
            full.toString()
        }
    }

    /** POST /api/story/generate-outline：返回带设计理由的大纲。 */
    suspend fun generateOutline(draft: BookDraft, modelId: String): List<OutlineNode> {
        val payload = appJson.encodeToString(DraftAndModel(draft, modelId))
        return postJson("$baseUrl/api/story/generate-outline", payload, OutlineResponse.serializer()).outline
    }

    /** POST /api/story/generate-chapter：返回单章写作指导。 */
    suspend fun generateChapter(
        draft: BookDraft,
        node: OutlineNode,
        modelId: String,
    ): ChapterGuide {
        val payload = appJson.encodeToString(ChapterRequest(draft, node, modelId))
        return postJson("$baseUrl/api/story/generate-chapter", payload, ChapterResponse.serializer()).guide
    }

    /** 通用的 JSON POST 请求：处理 IO 线程切换、错误状态与响应反序列化。 */
    private suspend fun <T> postJson(url: String, payload: String, serializer: KSerializer<T>): T =
        withContext(Dispatchers.IO) {
            val request = Request.Builder()
                .url(url)
                .post(payload.toRequestBody(JSON_MEDIA))
                .build()
            client.newCall(request).execute().use { response ->
                if (!response.isSuccessful) throw RequestError(errorText(response), response.code)
                val text = response.body?.string().orEmpty()
                appJson.decodeFromString(serializer, text)
            }
        }

    /** 从错误响应中提取服务端给出的中文提示，解析失败时回退到原始文本。 */
    private fun errorText(response: Response): String {
        val text = runCatching { response.body?.string().orEmpty() }.getOrDefault("")
        val message = runCatching { appJson.decodeFromString<ErrorResponse>(text).error }
            .getOrDefault(text)
        return message.takeIf { it?.isNotBlank() == true } ?: "请求失败（${response.code}）"
    }
}
