package com.wanpetmobile

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.SocketTimeoutException
import java.net.URI
import java.nio.ByteBuffer
import java.nio.charset.CodingErrorAction
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import okhttp3.Call
import okhttp3.Callback
import okhttp3.Dispatcher
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response

internal class SseProtocolException : IOException("SSE_PROTOCOL_ERROR")

internal class SseLines {
  private val pending = ByteArrayOutputStream()
  private var skipLF = false
  fun feed(bytes: ByteArray, size: Int = bytes.size, line: (String) -> Unit) {
    for (index in 0 until size) {
      val byte = bytes[index].toInt() and 255
      if (skipLF) { skipLF = false; if (byte == 10) continue }
      if (byte == 10 || byte == 13) {
        val text = try {
          Charsets.UTF_8.newDecoder().onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT).decode(ByteBuffer.wrap(pending.toByteArray())).toString()
        } catch (_: java.nio.charset.CharacterCodingException) { throw SseProtocolException() }
        pending.reset(); skipLF = byte == 13; line(text)
      } else {
        if (pending.size() == 128 * 1024) throw SseProtocolException()
        pending.write(byte)
      }
    }
  }
}

internal class WanpetChatStreams(
  private val development: Boolean,
  private val headerTimeoutMillis: Long = 12000,
  idleTimeoutMillis: Long = 45000,
  initialForeground: Boolean = true,
  private val diagnostic: (Map<String, Any>) -> Unit = {},
) {
  class StreamException(val code: String) : IllegalStateException(code)
  private class Stream(val id: String, val lifeEvents: Boolean, val trace: String, val call: Call, val emit: (Map<String, Any>) -> Unit) {
    var seq = 0
    var opened = false
    val startedNanos = System.nanoTime()
    var receivedBytes = 0L
    var receivedAtMs = 0.0
    var firstReceived = false
    var firstEmitted = false
    var deadline: ScheduledFuture<*>? = null
  }
  private val lock = Any()
  private val streams = mutableMapOf<String, Stream>()
  private val network = Executors.newFixedThreadPool(5)
  private val timer = Executors.newSingleThreadScheduledExecutor()
  private var foreground = initialForeground
  private var closed = false
  private val client = OkHttpClient.Builder()
    .dispatcher(Dispatcher(network).apply { maxRequests = 5; maxRequestsPerHost = 5 })
    .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
    .connectTimeout(headerTimeoutMillis, TimeUnit.MILLISECONDS)
    .readTimeout(idleTimeoutMillis, TimeUnit.MILLISECONDS)
    .callTimeout(0, TimeUnit.MILLISECONDS).build()

  fun start(id: String, baseURL: String, turnId: String, token: String, after: Double, lifeEvents: Boolean = false, emit: (Map<String, Any>) -> Unit) {
    val base = try { URI(baseURL) } catch (_: Exception) { throw StreamException("INVALID_ENDPOINT") }
    val allowed = base.scheme == "https" || (development && base.scheme == "http" && base.host in listOf("localhost", "127.0.0.1") && base.port > 0)
    if (!allowed || base.host == null || base.userInfo != null || base.fragment != null || base.query != null) throw StreamException("INVALID_ENDPOINT")
    if (!Regex("^[A-Za-z0-9_-]{16,128}$").matches(id) || !Regex("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$").matches(turnId) ||
      token.isBlank() || token.length > 4096 || token.any { it.code !in 33..126 } || !after.isFinite() || after < 0 || after > 9007199254740991.0 || after != kotlin.math.floor(after)) throw StreamException("INVALID_INPUT")
    val path = if (lifeEvents) "/me/pets/$turnId/events/stream" else "/me/pet/chat/$turnId/stream"
    val request = Request.Builder().url(baseURL.trimEnd('/') + path)
      .header("Authorization", "Bearer $token").header("Accept", "text/event-stream")
      .header("Cache-Control", "no-cache").header("Accept-Encoding", "identity")
      .header("X-Wanpet-Chat-Faces", "2")
    if (after > 0) request.header("Last-Event-ID", after.toLong().toString())
    synchronized(lock) {
      if (closed) throw StreamException("SSE_UNAVAILABLE")
      if (!foreground) throw StreamException("STREAM_BACKGROUND")
      if (streams.containsKey(id)) throw StreamException("INVALID_INPUT")
      val sameKind = streams.values.count { it.lifeEvents == lifeEvents }
      if (sameKind >= (if (lifeEvents) 1 else 4)) throw StreamException("STREAM_LIMIT")
      val traceId = MessageDigest.getInstance("SHA-256").digest(turnId.toByteArray(Charsets.UTF_8)).take(6).joinToString("") { "%02x".format(it.toInt() and 255) }
      val stream = Stream(id, lifeEvents, traceId, client.newCall(request.build()), emit)
      streams[id] = stream
      trace(stream, "native_start")
      stream.deadline = timer.schedule({ finish(stream, mapOf("type" to "error", "code" to "SSE_HEADER_TIMEOUT")) }, headerTimeoutMillis, TimeUnit.MILLISECONDS)
      stream.call.enqueue(object : Callback {
        override fun onFailure(call: Call, error: IOException) {
          finish(stream, mapOf("type" to "error", "code" to if (error is SocketTimeoutException) { if (stream.opened) "SSE_IDLE_TIMEOUT" else "SSE_HEADER_TIMEOUT" } else "NETWORK"))
        }
        override fun onResponse(call: Call, response: Response) {
          response.use {
            val status = response.code
            val mime = response.header("Content-Type")?.substringBefore(';')?.trim()?.lowercase()
            if (status != 200 || mime != "text/event-stream") {
              val code = when (status) { 401 -> "UNAUTHENTICATED"; 403 -> "FORBIDDEN"; 404 -> "CHAT_NOT_FOUND"; 429 -> "RATE_LIMITED"; in 500..599 -> "SERVER_ERROR"; else -> "SSE_PROTOCOL_ERROR" }
              val event = mutableMapOf<String, Any>("type" to "error", "code" to code, "status" to status)
              response.header("Retry-After")?.takeIf { value -> value.length <= 6 && value.all { it in '0'..'9' } }?.toLongOrNull()?.let { seconds -> event["retryAfterMs"] = (seconds * 1000).coerceIn(1000, 30000) }
              finish(stream, event); return
            }
            synchronized(lock) {
              if (streams[id] !== stream) return
              stream.opened = true; stream.deadline?.cancel(false)
              send(stream, mapOf("type" to "open"))
            }
            try {
              val input = response.body?.byteStream() ?: throw SseProtocolException()
              val lines = SseLines(); val buffer = ByteArray(8192)
              while (true) {
                val size = input.read(buffer)
                if (size < 0) break
                if (size == 0) continue
                val receivedAtMs = System.currentTimeMillis().toDouble()
                synchronized(lock) {
                  if (streams[id] !== stream) return
                  stream.receivedAtMs = receivedAtMs; stream.receivedBytes += size
                  if (!stream.firstReceived) { stream.firstReceived = true; trace(stream, "first_receive", receivedAtMs) }
                }
                val batch = mutableListOf<String>()
                lines.feed(buffer, size) { line ->
                  batch.add(line)
                  if (batch.size == 32) { synchronized(lock) { if (streams[id] === stream) send(stream, mapOf("type" to "lines", "lines" to batch.toList())) }; batch.clear() }
                }
                if (batch.isNotEmpty()) synchronized(lock) { if (streams[id] === stream) send(stream, mapOf("type" to "lines", "lines" to batch)) }
              }
              finish(stream, mapOf("type" to "closed", "reason" to "eof"))
            } catch (error: IOException) {
              finish(stream, mapOf("type" to "error", "code" to when (error) { is SseProtocolException -> "SSE_PROTOCOL_ERROR"; is SocketTimeoutException -> "SSE_IDLE_TIMEOUT"; else -> "NETWORK" }))
            }
          }
        }
      })
    }
  }

  private fun send(stream: Stream, event: Map<String, Any>) {
    val metadata = mutableMapOf<String, Any>("connectionId" to stream.id, "seq" to ++stream.seq, "trace" to stream.trace)
    if (event["type"] == "lines") {
      metadata["receivedAtMs"] = stream.receivedAtMs
      if (!stream.firstEmitted) { stream.firstEmitted = true; trace(stream, "first_emit") }
    }
    stream.emit(event + metadata)
  }
  private fun trace(stream: Stream, stage: String, timestampMs: Double = System.currentTimeMillis().toDouble()) {
    val metadata = mapOf<String, Any>("stage" to stage, "trace" to stream.trace, "timestampMs" to timestampMs, "bytes" to stream.receivedBytes, "elapsedMs" to (System.nanoTime() - stream.startedNanos) / 1_000_000.0)
    try { diagnostic(metadata) } catch (_: Exception) { /* Diagnostics must not interrupt a response. */ }
  }
  private fun finish(stream: Stream, event: Map<String, Any>) = synchronized(lock) {
    if (streams[stream.id] !== stream) return@synchronized
    streams.remove(stream.id); stream.deadline?.cancel(false); stream.call.cancel()
    trace(stream, "native_end")
    send(stream, event)
  }
  fun stop(id: String, reason: String = "cancelled") = synchronized(lock) {
    streams[id]?.let { finish(it, mapOf("type" to "closed", "reason" to reason)) }
  }
  fun background() = synchronized(lock) {
    foreground = false; streams.keys.toList().forEach { stop(it, "background") }
  }
  fun foreground() = synchronized(lock) { foreground = true }
  fun close() = synchronized(lock) {
    if (!closed) {
      closed = true; streams.keys.toList().forEach { stop(it) }
      client.dispatcher.cancelAll(); client.connectionPool.evictAll(); timer.shutdownNow(); network.shutdownNow()
    }
  }
}
