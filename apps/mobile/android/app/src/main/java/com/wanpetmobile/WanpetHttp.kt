package com.wanpetmobile

import java.net.URI
import java.util.concurrent.TimeUnit
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

internal class WanpetHttp(private val development: Boolean, timeoutMillis: Long = 12000, imageTimeoutMillis: Long = 20000) {
  class ImageDownloadException(val code: String) : java.io.IOException(code)
  data class Image(val bytes: ByteArray, val mime: String, val extension: String)
  private val client = OkHttpClient.Builder()
    .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
    .callTimeout(timeoutMillis, TimeUnit.MILLISECONDS)
    .connectTimeout(timeoutMillis, TimeUnit.MILLISECONDS)
    .readTimeout(timeoutMillis, TimeUnit.MILLISECONDS)
    .writeTimeout(timeoutMillis, TimeUnit.MILLISECONDS)
    .build()

  // Reads can recover stale pooled sockets; writes are retried explicitly by Session.
  private val readClient = client.newBuilder().retryOnConnectionFailure(true).build()
  private val imageClient = readClient.newBuilder().callTimeout(imageTimeoutMillis, TimeUnit.MILLISECONDS).build()

  data class Result(val status: Int, val body: String)

  fun request(url: String, method: String, headers: Map<String, String>, body: String?): Result {
    val uri = URI(url)
    val allowed = uri.scheme == "https" || (development && uri.scheme == "http" && uri.host in listOf("127.0.0.1", "localhost") && uri.port > 0)
    require(allowed && uri.userInfo == null && uri.fragment == null && uri.host != null)
    val request = Request.Builder().url(url).method(method, body?.toRequestBody())
    headers.forEach { (name, value) -> request.header(name, value) }
    (if (method == "GET" || method == "HEAD") readClient else client).newCall(request.build()).execute().use { response ->
      val responseBody = response.body
      val limit = 2 * 1024 * 1024
      require((responseBody?.contentLength() ?: 0) <= limit)
      val output = java.io.ByteArrayOutputStream()
      responseBody?.byteStream()?.use { input ->
        val buffer = ByteArray(8192)
        while (true) {
          val size = input.read(buffer)
          if (size < 0) break
          require(output.size() + size <= limit)
          output.write(buffer, 0, size)
        }
      }
      return Result(response.code, output.toString(Charsets.UTF_8.name()))
    }
  }

  fun asset(url: String, token: String, expectedBytes: Int): ByteArray {
    val uri=URI(url)
    require((uri.scheme=="https"||(development&&uri.scheme=="http"&&uri.host in listOf("localhost","127.0.0.1")&&uri.port>0))&&uri.userInfo==null&&uri.fragment==null&&uri.query==null&&uri.path.contains("/me/content-assets/"))
    readClient.newCall(Request.Builder().url(url).header("Authorization","Bearer $token").build()).execute().use { response ->
      require(response.code==200)
      val body=requireNotNull(response.body);require(body.contentLength()<=expectedBytes)
      val output=java.io.ByteArrayOutputStream()
      body.byteStream().use { input -> val buffer=ByteArray(8192);while(true){val size=input.read(buffer);if(size<0)break;require(output.size()+size<=expectedBytes);output.write(buffer,0,size)} }
      val bytes=output.toByteArray();require(bytes.size==expectedBytes&&bytes.size>=8&&bytes[0].toInt()==-119&&bytes[1].toInt()==80&&bytes[2].toInt()==78&&bytes[3].toInt()==71);return bytes
    }
  }

  fun image(baseURL: String, imageId: String, token: String): Image {
    val base = URI(baseURL)
    require(Regex("^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$").matches(imageId))
    require((base.scheme == "https" || (development && base.scheme == "http" && base.host in listOf("localhost", "127.0.0.1") && base.port > 0)) && base.host != null && base.userInfo == null && base.query == null && base.fragment == null)
    require(token.isNotBlank() && token.length <= 4096 && !token.contains('\r') && !token.contains('\n'))
    val url = baseURL.trimEnd('/') + "/me/media/$imageId/content?preview=0"
    imageClient.newCall(Request.Builder().url(url).header("Authorization", "Bearer $token").build()).execute().use { response ->
      if (response.code != 200) throw ImageDownloadException(if (response.code == 401) "UNAUTHENTICATED" else if (response.code == 404) "IMAGE_NOT_FOUND" else "IMAGE_DOWNLOAD_FAILED")
      val mime = response.header("Content-Type")?.substringBefore(';')?.trim()?.lowercase()
      require(mime == "image/jpeg" || mime == "image/png")
      val body = requireNotNull(response.body)
      val limit = 10 * 1024 * 1024
      require(body.contentLength() <= limit)
      val output = java.io.ByteArrayOutputStream()
      body.byteStream().use { input ->
        val buffer = ByteArray(8192)
        while (true) { val size = input.read(buffer); if (size < 0) break; require(output.size() + size <= limit); output.write(buffer, 0, size) }
      }
      val bytes = output.toByteArray()
      val png = bytes.size >= 8 && bytes.copyOfRange(0, 8).contentEquals(byteArrayOf(-119, 80, 78, 71, 13, 10, 26, 10))
      val jpeg = bytes.size >= 4 && bytes[0] == (-1).toByte() && bytes[1] == (-40).toByte() && bytes[bytes.size - 2] == (-1).toByte() && bytes.last() == (-39).toByte()
      require(if (mime == "image/png") png else jpeg)
      return Image(bytes, mime, if (png) "png" else "jpg")
    }
  }

  fun close() { client.dispatcher.cancelAll(); client.connectionPool.evictAll() }
}
