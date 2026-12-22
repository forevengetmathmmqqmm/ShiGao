package com.example.shigao.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.shigao.data.model.BookDraft
import kotlinx.coroutines.flow.first
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.encodeToString

/** 应用级 DataStore 委托，以「story-guide-storage」为文件名持久化轻量键值数据。 */
private val Context.storyDataStore: DataStore<Preferences> by preferencesDataStore(name = "story-guide-storage")

/** 替代 Web 端的 zustand persist：把草稿与所选模型存入 DataStore。 */
class StoryRepository(private val context: Context) {
    // 草稿以序列化后的 JSON 字符串存储，模型以 id 字符串存储
    private val draftKey = stringPreferencesKey("draft_json")
    private val modelKey = stringPreferencesKey("selected_model_id")

    /** 读取本地草稿；无记录或 JSON 损坏时回退为全新 BookDraft。 */
    suspend fun loadDraft(): BookDraft {
        val json = context.storyDataStore.data.first()[draftKey]
        return if (json.isNullOrBlank()) {
            BookDraft()
        } else {
            runCatching { appJson.decodeFromString<BookDraft>(json) }.getOrDefault(BookDraft())
        }
    }

    /** 将草稿序列化为 JSON 并写入本地存储。 */
    suspend fun saveDraft(draft: BookDraft) {
        context.storyDataStore.edit { it[draftKey] = appJson.encodeToString(draft) }
    }

    /** 读取上次选择的模型 id，未选择过时返回 null。 */
    suspend fun loadModelId(): String? = context.storyDataStore.data.first()[modelKey]

    /** 保存当前选择的模型 id。 */
    suspend fun saveModelId(id: String) {
        context.storyDataStore.edit { it[modelKey] = id }
    }
}
