package com.wanpetmobile

import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors

internal class ChatTimingLog(private val file: File, private val emit: (String) -> Unit = {}) {
  companion object {
    const val MAX_BYTES = 256 * 1024
    private val writer = Executors.newSingleThreadExecutor { task -> Thread(task, "WanpetChatTiming").apply { isDaemon = true } }
    private val stages = setOf("native_start", "first_receive", "first_emit", "native_end", "post_accepted", "subscribe", "native_delivery", "state", "ui_commit")
    private val numeric = setOf("timestampMs", "elapsedMs", "chars", "cursor", "attempt", "bytes", "bridgeMs")
    private val keys = numeric + setOf("stage", "trace")
  }

  fun record(metadata: Map<String, *>, completion: (Exception?) -> Unit = {}) {
    require(metadata.keys.all { it in keys } && metadata["stage"] in stages && metadata["timestampMs"] is Number) { "INVALID_CHAT_TIMING" }
    val validated = metadata.mapValues { (key, value) ->
      when (key) {
        "stage" -> value as String
        "trace" -> { require(value is String && Regex("^[a-f0-9]{12}$").matches(value)) { "INVALID_CHAT_TIMING" }; value }
        else -> { require(value is Number && value.toDouble().isFinite() && value.toDouble() >= 0) { "INVALID_CHAT_TIMING" }; value.toDouble() }
      }
    }
    // Strings can only be fixed stages or validated hex; arbitrary text never reaches this encoder.
    val json = validated.entries.joinToString(",", "{", "}") { (key, value) -> "\"$key\":" + if (value is String) "\"$value\"" else value.toString() }
    val bytes = (json + "\n").toByteArray(Charsets.UTF_8)
    require(bytes.size <= MAX_BYTES) { "INVALID_CHAT_TIMING" }
    writer.execute {
      try {
        emit(json)
        val directory = file.parentFile ?: throw java.io.IOException("CHAT_TIMING_STORAGE")
        check(directory.isDirectory || directory.mkdirs())
        FileOutputStream(file, file.length() + bytes.size <= MAX_BYTES).use { it.write(bytes) }
        completion(null)
      } catch (error: Exception) { completion(error) }
    }
  }
}
