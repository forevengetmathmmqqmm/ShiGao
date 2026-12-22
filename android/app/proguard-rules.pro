# 保留 kotlinx.serialization 生成的伴生对象，避免 R8 移除序列化器。
-keepattributes *Annotation*, InnerClasses
-dontnote kotlinx.serialization.**
-keepclassmembers class kotlinx.serialization.json.** {
    *** Companion;
}
-keepclasseswithmembers class kotlinx.serialization.json.** {
    kotlinx.serialization.KSerializer serializer(...);
}

# BookDraft 等数据类通过反射名参与 JSON 字段映射，保持字段名不被混淆。
-keep class com.example.shigao.data.model.** { *; }
