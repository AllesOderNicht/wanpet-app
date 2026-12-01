package com.wanpetmobile

import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import okhttp3.mockwebserver.SocketPolicy
import org.junit.Assert.*
import org.junit.Test

class WanpetChatStreamsTest {
  private val turn = "12345678-1234-4234-8234-123456789abc"
  private val connection = "connection-00000001"
  private fun event(events: LinkedBlockingQueue<Map<String, Any>>, type: String): Map<String, Any> {
    val next = events.poll(3, TimeUnit.SECONDS) ?: fail("Missing $type").let { emptyMap<String, Any>() }
    assertEquals(type, next["type"]); return next
  }
  private fun server(response: MockResponse, run: (MockWebServer, String) -> Unit) {
    val server = MockWebServer(); server.enqueue(response); server.start()
    try { run(server, server.url("/v1/").toString()) } finally { server.shutdown() }
  }

  @Test fun framesEveryByteBoundaryIncludingUtf8CrLfBomAndEmptyLines() {
    val bytes = "\uFEFFid: 1\r\ndata: 猫🐈\rdata: second\n\r\npartial".toByteArray()
    val expected = listOf("\uFEFFid: 1", "data: 猫🐈", "data: second", "")
    for (split in 0..bytes.size) {
      val lines = SseLines(); val actual = mutableListOf<String>()
      lines.feed(bytes.copyOfRange(0, split)) { actual.add(it) }
      lines.feed(bytes.copyOfRange(split, bytes.size)) { actual.add(it) }
      assertEquals("split $split", expected, actual)
    }
    val lines = SseLines(); val actual = mutableListOf<String>()
    for (byte in bytes) lines.feed(byteArrayOf(byte)) { actual.add(it) }
    assertEquals(expected, actual)
  }

  @Test fun rejectsMalformedUtf8AndBoundsUnfinishedLines() {
    assertThrows(SseProtocolException::class.java) { SseLines().feed(byteArrayOf(-1, 10)) {} }
    val exact = SseLines(); var size = 0
    exact.feed(ByteArray(128 * 1024) { 32 }) { fail("incomplete") }
    exact.feed(byteArrayOf(10)) { size = it.length }; assertEquals(128 * 1024, size)
    assertThrows(SseProtocolException::class.java) { SseLines().feed(ByteArray(128 * 1024 + 1) { 32 }) {} }
  }

  @Test fun receivesBeforeEofAndCancellationDoesNotBlockOrdinaryPost() {
    val head = "data: 猫🐈\r\n\r\n"
    server(MockResponse().setHeader("Content-Type", "text/event-stream; charset=utf-8").setBody(head + " ".repeat(1024)).throttleBody(head.toByteArray().size.toLong(), 1, TimeUnit.SECONDS)) { server, base ->
      server.enqueue(MockResponse().setBody("posted"))
      val streams = WanpetChatStreams(true); val http = WanpetHttp(true); val events = LinkedBlockingQueue<Map<String, Any>>()
      try {
        streams.start(connection, base, turn, "test-only", 42.0) { events.add(it) }
        assertEquals(1, event(events, "open")["seq"])
        val lines = event(events, "lines"); assertEquals(listOf("data: 猫🐈", ""), lines["lines"])
        assertEquals("232a373eb43a", lines["trace"])
        assertTrue(lines["receivedAtMs"] is Double)
        val request = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("/v1/me/pet/chat/$turn/stream", request.path)
        assertEquals("Bearer test-only", request.getHeader("Authorization")); assertEquals("42", request.getHeader("Last-Event-ID"))
        assertEquals("2", request.getHeader("X-Wanpet-Chat-Faces"))
        assertFalse(request.path!!.contains("test-only"))
        assertEquals("posted", http.request(base, "POST", emptyMap(), "{}").body)
        streams.stop(connection); assertEquals("cancelled", event(events, "closed")["reason"])
        streams.stop(connection); assertNull(events.poll(150, TimeUnit.MILLISECONDS))
      } finally { streams.close(); http.close() }
    }
  }

  @Test fun lifeEventStreamUsesTheOwnedPetRouteAndForwardsDataBeforeClose() {
    server(MockResponse().setHeader("Content-Type", "text/event-stream").setBody("data: 新卡\n\n")) { server, base ->
      val streams = WanpetChatStreams(true)
      val events = LinkedBlockingQueue<Map<String, Any>>()
      try {
        streams.start(connection, base, turn, "test-only", 0.0, lifeEvents = true) { events.add(it) }
        event(events, "open")
        assertEquals(listOf("data: 新卡", ""), event(events, "lines")["lines"])
        assertEquals("eof", event(events, "closed")["reason"])
        val request = server.takeRequest(1, TimeUnit.SECONDS)!!
        assertEquals("/v1/me/pets/$turn/events/stream", request.path)
        assertEquals("Bearer test-only", request.getHeader("Authorization"))
        assertNull(request.getHeader("Last-Event-ID"))
      } finally { streams.close() }
    }
  }

  @Test fun mapsHttpErrorsAndRejectsRedirectsAndWrongMime() {
    for ((status, code) in listOf(401 to "UNAUTHENTICATED", 403 to "FORBIDDEN", 404 to "CHAT_NOT_FOUND", 429 to "RATE_LIMITED", 503 to "SERVER_ERROR", 302 to "SSE_PROTOCOL_ERROR", 200 to "SSE_PROTOCOL_ERROR")) {
      server(MockResponse().setResponseCode(status).setHeader("Location", "/must-not-follow").setHeader("Retry-After", "8").setHeader("Content-Type", "application/json").setBody("private-body-must-not-escape")) { server, base ->
        val streams = WanpetChatStreams(true); val events = LinkedBlockingQueue<Map<String, Any>>()
        try {
          streams.start(connection, base, turn, "test-only", 0.0) { events.add(it) }
          val error = event(events, "error"); assertEquals(code, error["code"]); assertEquals(status, error["status"]); assertEquals(8000L, error["retryAfterMs"])
          assertFalse(error.toString().contains("private-body")); assertEquals(1, server.requestCount)
          assertNull(events.poll(50, TimeUnit.MILLISECONDS))
        } finally { streams.close() }
      }
    }
  }

  @Test fun separatelyTimesOutHeadersAndIdleReads() {
    server(MockResponse().setHeadersDelay(500, TimeUnit.MILLISECONDS).setHeader("Content-Type", "text/event-stream").setBody("data: x\n\n")) { _, base ->
      val streams = WanpetChatStreams(true, headerTimeoutMillis = 80); val events = LinkedBlockingQueue<Map<String, Any>>()
      try { streams.start(connection, base, turn, "test-only", 0.0) { events.add(it) }; assertEquals("SSE_HEADER_TIMEOUT", event(events, "error")["code"]) }
      finally { streams.close() }
    }
    server(MockResponse().setHeader("Content-Type", "text/event-stream").setBody(" \n").throttleBody(1, 500, TimeUnit.MILLISECONDS)) { _, base ->
      val streams = WanpetChatStreams(true, idleTimeoutMillis = 80); val events = LinkedBlockingQueue<Map<String, Any>>()
      try { streams.start(connection, base, turn, "test-only", 0.0) { events.add(it) }; event(events, "open"); assertEquals("SSE_IDLE_TIMEOUT", event(events, "error")["code"]) }
      finally { streams.close() }
    }
  }

  @Test fun survivesBeyondTheOrdinaryRequestTotalTimeoutWithHeartbeatTraffic() {
    server(MockResponse().setHeader("Content-Type", "text/event-stream").setBody(": heartbeat\n\n".repeat(400)).throttleBody(15, 60, TimeUnit.MILLISECONDS)) { _, base ->
      val streams = WanpetChatStreams(true, idleTimeoutMillis = 500); val events = LinkedBlockingQueue<Map<String, Any>>()
      try {
        streams.start(connection, base, turn, "test-only", 0.0) { events.add(it) }; event(events, "open")
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(12200)
        while (System.nanoTime() < deadline) event(events, "lines")
        streams.stop(connection)
        while (true) { val next=events.poll(3,TimeUnit.SECONDS)!!;if(next["type"]=="closed")break;assertEquals("lines",next["type"]) }
      } finally { streams.close() }
    }
  }

  @Test fun limitsConnectionsAndClosesAllOnBackgroundWithoutReusingCallbacks() {
    server(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)) { server, base ->
      repeat(4) { server.enqueue(MockResponse().setSocketPolicy(SocketPolicy.NO_RESPONSE)) }
      val streams = WanpetChatStreams(true); val events = LinkedBlockingQueue<Map<String, Any>>()
      try {
        repeat(4) { streams.start("connection-0000000$it", base, turn, "test-only", 0.0) { events.add(it) } }
        assertEquals("STREAM_LIMIT", assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start("connection-00000009", base, turn, "test-only", 0.0) {} }.code)
        streams.start("life-connection-001", base, turn,"test-only",0.0,lifeEvents=true) { events.add(it) }
        assertEquals("STREAM_LIMIT", assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start("life-connection-002", base, turn,"test-only",0.0,lifeEvents=true) {} }.code)
        val requests = (1..5).map { server.takeRequest(2, TimeUnit.SECONDS)!! }
        assertEquals(4, requests.count { it.path == "/v1/me/pet/chat/$turn/stream" })
        assertEquals("Bearer test-only", requests.single { it.path == "/v1/me/pets/$turn/events/stream" }.getHeader("Authorization"))
        streams.background(); repeat(5) { assertEquals("background", event(events, "closed")["reason"]) }
        assertEquals("STREAM_BACKGROUND", assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection, base, turn, "test-only", 0.0) {} }.code)
        streams.foreground(); streams.start(connection, base, turn, "test-only", 0.0) { events.add(it) }; streams.stop(connection)
        assertEquals(connection, event(events, "closed")["connectionId"]); assertNull(events.poll(100, TimeUnit.MILLISECONDS))
      } finally { streams.close() }
    }
  }

  @Test fun validatesOriginsIdsTokensAndCursorsBeforeSending() {
    val streams = WanpetChatStreams(false)
    try {
      assertEquals("INVALID_ENDPOINT", assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection, "http://127.0.0.1:3100/v1", turn, "test-only", 0.0) {} }.code)
      for (base in listOf("https://example.test/v1?token=bad", "https://user:pass@example.test/v1", "https://example.test/v1#bad")) assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection, base, turn, "test-only", 0.0) {} }
      for (cursor in listOf(-1.0, 0.5, Double.NaN, 9007199254740992.0)) assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection, "https://example.test/v1", turn, "test-only", cursor) {} }
      assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection, "https://example.test/v1", "../bad", "test-only", 0.0) {} }
      assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection, "https://example.test/v1", turn, "bad\r\ntoken", 0.0) {} }
      assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection, "https://example.test/v1", turn, "猫", 0.0) {} }
    } finally { streams.close() }
  }

  @Test fun aModuleCreatedInTheBackgroundCannotStartANetworkCall() {
    val streams=WanpetChatStreams(true,initialForeground=false)
    try { assertEquals("STREAM_BACKGROUND",assertThrows(WanpetChatStreams.StreamException::class.java) { streams.start(connection,"http://127.0.0.1:3100/v1",turn,"test-only",0.0) {} }.code) }
    finally { streams.close() }
  }

  @Test fun tracesOnlyFirstReceiveAndEmitWithWhitelistedMetadataAndNoPayload() {
    server(MockResponse().setHeader("Content-Type","text/event-stream").setChunkedBody("data: private text\n\ndata: more text\n\n",1)) { _,base ->
      val diagnostics=java.util.Collections.synchronizedList(mutableListOf<Map<String,Any>>())
      val events=LinkedBlockingQueue<Map<String,Any>>()
      val streams=WanpetChatStreams(true,diagnostic={diagnostics.add(it)})
      val before=System.currentTimeMillis().toDouble()
      try {
        streams.start(connection,base,turn,"test-only",0.0){events.add(it)}
        while(true){val e=events.poll(3,TimeUnit.SECONDS)!!;assertEquals("232a373eb43a",e["trace"]);if(e["type"]=="lines"){val received=e["receivedAtMs"] as Double;assertTrue(received>=before&&received<=System.currentTimeMillis())};if(e["type"]=="closed")break}
        val snapshot=synchronized(diagnostics){diagnostics.toList()}
        assertEquals(listOf("native_start","first_receive","first_emit","native_end"),snapshot.map{it["stage"]})
        for(d in snapshot){assertEquals(setOf("stage","trace","timestampMs","bytes","elapsedMs"),d.keys);assertEquals("232a373eb43a",d["trace"]);assertTrue((d["elapsedMs"] as Double)>=0);assertFalse(d.toString().contains(turn));assertFalse(d.toString().contains("test-only"));assertFalse(d.toString().contains("private text"));assertFalse(d.toString().contains(connection))}
      } finally { streams.close() }
    }
  }
}
