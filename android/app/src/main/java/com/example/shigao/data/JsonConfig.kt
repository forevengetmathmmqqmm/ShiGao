package com.example.shigao.data

import kotlinx.serialization.json.Json

/**
 * 全局 JSON 配置：兼容服务端字段增减，并保证默认值写入本地存储。
 * - ignoreUnknownKeys：忽略服务端新增字段，避免旧客户端解析失败
 * - encodeDefaults：序列化时写出默认值，保证从本地恢复的数据完整
 */
val appJson = Json {
    ignoreUnknownKeys = true
    encodeDefaults = true
}
