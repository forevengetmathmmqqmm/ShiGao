package com.example.shigao

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import com.example.shigao.data.StoryRepository
import com.example.shigao.network.ShigaoApi
import com.example.shigao.ui.story.StoryScreen
import com.example.shigao.ui.theme.ShigaoTheme

/** 应用唯一入口 Activity：用 Compose 承载界面，并组装网络层与本地存储依赖。 */
class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            // 用 remember 缓存依赖实例，避免重组时重复创建 DataStore 与 OkHttpClient
            val repository = remember { StoryRepository(applicationContext) }
            val api = remember { ShigaoApi() }
            ShigaoTheme {
                Surface(
                    modifier = Modifier.fillMaxSize(),
                    color = MaterialTheme.colorScheme.background,
                ) {
                    StoryScreen(api = api, repository = repository)
                }
            }
        }
    }
}
