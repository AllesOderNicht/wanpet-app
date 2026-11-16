package com.wanpetmobile

import java.io.File
import java.nio.file.Files
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class ChatTimingLogTest {
  private val metadata = mapOf("stage" to "ui_commit", "trace" to "232a373eb43a", "timestampMs" to 1234.0, "elapsedMs" to 56.0, "chars" to 10.0)
  private fun record(log: ChatTimingLog, value: Map<String, *> = metadata): Exception? {
    val done = CountDownLatch(1); var error: Exception? = null
    log.record(value) { error = it; done.countDown() }
    assertTrue("diagnostic persisted", done.await(5, TimeUnit.SECONDS)); return error
  }
  private fun temp(run: (File) -> Unit) {
    val directory = Files.createTempDirectory("wanpet-chat-timing-test").toFile()
    try { run(File(directory, "cache/wanpet-chat-stream.jsonl")) } finally { directory.deleteRecursively() }
  }

  @Test fun preservesJsWallclockAndWritesTheSameSanitizedJsonToTheSink() = temp { file ->
    val emitted = mutableListOf<String>(); val log = ChatTimingLog(file) { emitted.add(it) }
    assertNull(record(log)); val line = file.readText()
    assertEquals(emitted.single() + "\n", line)
    assertTrue(line.contains("\"timestampMs\":1234.0")); assertTrue(line.contains("\"trace\":\"232a373eb43a\""))
    assertNull(record(log, mapOf("stage" to "post_accepted", "timestampMs" to 0.0, "elapsedMs" to 0.0)))
    assertEquals(2, file.readLines().size)
  }

  @Test fun rejectsPayloadKeysInvalidTracesStagesBooleansAndNonFiniteOrNegativeNumbersBeforeAnyWrite() = temp { file ->
    val emitted = mutableListOf<String>(); val log = ChatTimingLog(file) { emitted.add(it) }
    val invalid = listOf(
      emptyMap<String, Any>(), metadata - "timestampMs", metadata + ("stage" to "arbitrary text"),
      metadata + ("trace" to "12345678-1234-4234-8234-123456789abc"), metadata + ("trace" to "ABCDEF123456"),
      metadata + ("trace" to null), metadata + ("timestampMs" to true), metadata + ("elapsedMs" to -1.0),
      metadata + ("chars" to Double.NaN), metadata + ("attempt" to Double.POSITIVE_INFINITY),
      metadata + ("cursor" to "12"), metadata + ("text" to "private"), metadata + ("token" to "private"),
      metadata + ("accountId" to "private"), metadata + ("turnId" to "private"), metadata + ("connectionId" to "private"),
      metadata + ("url" to "https://example.test/private")
    )
    for (value in invalid) assertThrows(IllegalArgumentException::class.java) { log.record(value) }
    assertFalse(file.exists()); assertTrue(emitted.isEmpty())
  }

  @Test fun rotatesAt256KiBAndSerializesWritersAcrossModuleInstances() = temp { file ->
    file.parentFile!!.mkdirs(); file.writeBytes(ByteArray(ChatTimingLog.MAX_BYTES) { 'x'.code.toByte() })
    assertNull(record(ChatTimingLog(file))); assertEquals(1, file.readLines().size)
    assertTrue(file.length() <= ChatTimingLog.MAX_BYTES); assertFalse(file.readText().startsWith("x"))
    val first = ChatTimingLog(file); val reloaded = ChatTimingLog(file)
    val done = CountDownLatch(200); val failures = java.util.Collections.synchronizedList(mutableListOf<Exception>())
    repeat(200) { i ->
      (if (i % 2 == 0) first else reloaded).record(metadata + ("cursor" to i)) { error -> if (error != null) failures.add(error); done.countDown() }
    }
    assertTrue(done.await(10, TimeUnit.SECONDS)); assertTrue(failures.isEmpty())
    val lines = file.readLines(); assertEquals(201, lines.size)
    repeat(200) { i -> assertTrue(lines[i + 1].contains("\"cursor\":$i.0")) }
    assertTrue(file.length() <= ChatTimingLog.MAX_BYTES)
  }

  @Test fun reportsStorageFailureWithoutReturningFilesystemPaths() = temp { file ->
    file.parentFile!!.writeText("not a directory")
    assertNotNull(record(ChatTimingLog(file)))
  }
}
