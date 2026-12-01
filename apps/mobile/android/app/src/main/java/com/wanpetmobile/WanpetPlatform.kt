package com.wanpetmobile

import android.util.AtomicFile
import com.facebook.react.bridge.*
import com.facebook.react.ReactPackage
import com.facebook.react.uimanager.ViewManager
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.common.LifecycleState
import java.io.File
import java.security.MessageDigest
import java.security.SecureRandom
import java.security.KeyStore
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import java.util.concurrent.Executors

class WanpetPlatform(private val context: ReactApplicationContext) : ReactContextBaseJavaModule(context), LifecycleEventListener {
  private val executor = Executors.newFixedThreadPool(2)
  private val diskLock = Any()
  private val http = WanpetHttp(BuildConfig.DEBUG)
  private val chatTiming = ChatTimingLog(File(context.cacheDir,"wanpet-chat-stream.jsonl")) { json -> android.util.Log.i("WanpetChatStream","[wanpet.chat.stream] $json"); Unit }
  private val chatStreams = WanpetChatStreams(BuildConfig.DEBUG, initialForeground=context.lifecycleState==LifecycleState.RESUMED,
    diagnostic={ metadata -> chatTiming.record(metadata) })
  private val recorder = WanpetRecorder(context)
  init { context.addLifecycleEventListener(this) }
  override fun getName() = "WanpetPlatform"
  override fun getConstants(): Map<String, Any> = mapOf("apiBaseURL" to BuildConfig.WANPET_API_BASE_URL.ifEmpty { if(BuildConfig.DEBUG) "http://127.0.0.1:3100/v1" else "" }, "resourcePath" to context.filesDir.absolutePath)
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun nowMilliseconds(): Double = android.os.SystemClock.elapsedRealtime().toDouble()
  @ReactMethod(isBlockingSynchronousMethod = true)
  fun newKey(): String { val bytes=ByteArray(24); SecureRandom().nextBytes(bytes); return bytes.joinToString("") { "%02x".format(it.toInt() and 255) } }
  @ReactMethod fun addListener(eventName: String) {}
  @ReactMethod fun removeListeners(count: Double) {}
  @ReactMethod fun completeLaunch() {
    val activity = context.currentActivity as? MainActivity ?: return
    activity.runOnUiThread { activity.completeLaunch() }
  }
  @ReactMethod
  fun recordChatTiming(metadata: ReadableMap, promise: Promise) {
    try { chatTiming.record(metadata.toHashMap()) { error -> if(error==null)promise.resolve(null) else promise.reject("CHAT_TIMING_STORAGE","Cannot persist chat timing") } }
    catch (_: IllegalArgumentException) { promise.reject("INVALID_CHAT_TIMING","Invalid chat timing metadata") }
    catch (_: Exception) { promise.reject("CHAT_TIMING_STORAGE","Cannot persist chat timing") }
  }
  @ReactMethod
  fun startChatStream(connectionId: String, turnId: String, token: String, after: Double, promise: Promise) {
    startStream(connectionId, turnId, token, after, false, promise)
  }
  @ReactMethod
  fun startLifeEventStream(connectionId: String, petId: String, token: String, promise: Promise) {
    startStream(connectionId, petId, token, 0.0, true, promise)
  }
  private fun startStream(connectionId: String, resourceId: String, token: String, after: Double, lifeEvents: Boolean, promise: Promise) {
    try {
      val base = getConstants()["apiBaseURL"] as String
      chatStreams.start(connectionId, base, resourceId, token, after, lifeEvents) { event ->
        if (context.hasActiveReactInstance()) context.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java).emit("WanpetChatStream", Arguments.makeNativeMap(event))
      }
      promise.resolve(null)
    } catch (error: WanpetChatStreams.StreamException) { promise.reject(error.code, "Cannot start chat stream") }
    catch (_: Exception) { promise.reject("NETWORK", "Cannot start chat stream") }
  }
  @ReactMethod
  fun stopChatStream(connectionId: String, promise: Promise) { chatStreams.stop(connectionId); promise.resolve(null) }
  override fun onHostResume() { chatStreams.foreground() }
  override fun onHostPause() { chatStreams.background() }
  override fun onHostDestroy() { chatStreams.background() }
  @ReactMethod
  fun request(url: String, method: String, headers: ReadableMap, body: String?, promise: Promise) {
    executor.execute {
      try {
        val values = mutableMapOf<String, String>()
        val iterator = headers.keySetIterator()
        while(iterator.hasNextKey()) { val key=iterator.nextKey(); headers.getString(key)?.let { values[key]=it } }
        val response=http.request(url,method,values,body)
        val result=Arguments.createMap();result.putInt("status",response.status);result.putString("body",response.body);promise.resolve(result)
      } catch(error:Exception){
        if(BuildConfig.DEBUG) android.util.Log.w("WanpetHttp", "Request failed (${error.javaClass.simpleName})")
        promise.reject("NETWORK","Request failed")
      }
    }
  }
  @ReactMethod
  fun saveImage(imageId: String, token: String, promise: Promise) {
    executor.execute {
      var item: android.net.Uri? = null
      var downloaded = false
      try {
        val base = BuildConfig.WANPET_API_BASE_URL.ifEmpty { if (BuildConfig.DEBUG) "http://127.0.0.1:3100/v1" else "" }
        val image = http.image(base, imageId, token)
        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
        android.graphics.BitmapFactory.decodeByteArray(image.bytes, 0, image.bytes.size, bounds)
        require(bounds.outWidth in 1..8192 && bounds.outHeight in 1..8192 && bounds.outWidth.toLong() * bounds.outHeight <= 36_000_000 && bounds.outMimeType == image.mime)
        downloaded = true
        val values = android.content.ContentValues().apply {
          put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, "wanpet-$imageId.${image.extension}")
          put(android.provider.MediaStore.Images.Media.MIME_TYPE, image.mime)
          put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/丸宠")
          put(android.provider.MediaStore.Images.Media.IS_PENDING, 1)
        }
        val resolver = context.contentResolver
        val target = checkNotNull(resolver.insert(android.provider.MediaStore.Images.Media.getContentUri(android.provider.MediaStore.VOLUME_EXTERNAL_PRIMARY), values))
        item = target
        checkNotNull(resolver.openOutputStream(target)).use { it.write(image.bytes) }
        values.clear(); values.put(android.provider.MediaStore.Images.Media.IS_PENDING, 0)
        check(resolver.update(target, values, null, null) == 1)
        promise.resolve(null)
      } catch (error: Exception) {
        item?.let { try { context.contentResolver.delete(it, null, null) } catch (_: Exception) {} }
        val code = when (error) {
          is WanpetHttp.ImageDownloadException -> error.code
          is SecurityException -> "PHOTO_PERMISSION_DENIED"
          else -> if (downloaded) "IMAGE_SAVE_FAILED" else "IMAGE_DOWNLOAD_FAILED"
        }
        promise.reject(code, "Cannot save image")
      }
    }
  }
  @ReactMethod
  fun locateCity(promise:Promise){
    if(context.checkSelfPermission(android.Manifest.permission.ACCESS_COARSE_LOCATION)!=android.content.pm.PackageManager.PERMISSION_GRANTED){promise.reject("LOCATION_DENIED","City permission required");return}
    val main=android.os.Handler(android.os.Looper.getMainLooper())
    main.post {
      if(context.currentActivity==null){promise.reject("LOCATION_UNAVAILABLE","Open the app to locate your city");return@post}
      val manager=context.getSystemService(android.content.Context.LOCATION_SERVICE) as android.location.LocationManager
      if(!manager.isLocationEnabled||!manager.isProviderEnabled(android.location.LocationManager.NETWORK_PROVIDER)){promise.reject("LOCATION_SERVICES_DISABLED","Enable location services to find your city");return@post}
      var finished=false
      var geocoding=false
      lateinit var listener:android.location.LocationListener
      fun fail(code:String="LOCATION_UNAVAILABLE"){if(finished)return;finished=true;manager.removeUpdates(listener);promise.reject(code,"City location unavailable")}
      listener=object:android.location.LocationListener{
        override fun onLocationChanged(location:android.location.Location){
          if(finished||geocoding)return;geocoding=true;manager.removeUpdates(this)
          executor.execute{try{
            val place=android.location.Geocoder(context,java.util.Locale.getDefault()).getFromLocation(location.latitude,location.longitude,1)?.firstOrNull()?:throw IllegalStateException()
            val name=place.locality?:place.subAdminArea?:place.adminArea?:throw IllegalStateException()
            val country=place.countryCode?:throw IllegalStateException()
            val result=Arguments.createMap();result.putString("name",name);result.putString("countryCode",country);result.putDouble("latitude",kotlin.math.round(location.latitude*10)/10);result.putDouble("longitude",kotlin.math.round(location.longitude*10)/10);main.post{if(!finished){finished=true;promise.resolve(result)}}
          }catch(error:Exception){main.post{fail(if(error is IllegalStateException)"CITY_NOT_FOUND" else "LOCATION_UNAVAILABLE")}}}
        }
        override fun onProviderDisabled(provider:String){fail("LOCATION_SERVICES_DISABLED")}
      }
      try{manager.requestSingleUpdate(android.location.LocationManager.NETWORK_PROVIDER,listener,android.os.Looper.getMainLooper());main.postDelayed({fail("LOCATION_TIMEOUT")},20000)}catch(error:Exception){fail(if(error is SecurityException)"LOCATION_DENIED" else "LOCATION_UNAVAILABLE")}
    }
  }
  @ReactMethod
  fun cacheAsset(url:String,token:String,accountId:String,version:String,hash:String,bytes:Int,promise:Promise){executor.execute{try{
    require(Regex("^[a-f0-9-]{36}$").matches(accountId)&&Regex("^[a-f0-9-]{36}$").matches(version)&&Regex("^[a-f0-9]{64}$").matches(hash)&&bytes in 1..4194304)
    val data=http.asset(url,token,bytes)
    val actual=MessageDigest.getInstance("SHA-256").digest(data).joinToString(""){"%02x".format(it.toInt() and 255)};require(actual==hash)
    // Godot's Android StorageScope accepts filesDir/cacheDir for application filesystem access.
    // noBackupFilesDir is a sibling of filesDir and the Godot reader rejects it on scoped-storage devices.
    val relative = "wanpet-content/$accountId/$version"
    val root = File(context.filesDir, relative)
    check(root.isDirectory || root.mkdirs())
    val target = AtomicFile(File(root, "$hash.png"))
    val output = target.startWrite()
    try { output.write(data); target.finishWrite(output) }
    catch (error: Exception) { target.failWrite(output); throw error }
    // Replace the matching pre-migration cache only after the verified replacement is durable.
    File(File(context.noBackupFilesDir, relative), "$hash.png").delete()
    promise.resolve(target.baseFile.absolutePath)
  }catch(error:Exception){promise.reject("ASSET_DOWNLOAD_FAILED","Cannot verify asset")}}}
  private fun file(key:String):AtomicFile {
    val root=File(context.noBackupFilesDir,"wanpet-journal");check(root.isDirectory || root.mkdirs())
    val hash=MessageDigest.getInstance("SHA-256").digest(key.toByteArray(Charsets.UTF_8)).joinToString(""){"%02x".format(it.toInt() and 255)}
    return AtomicFile(File(root,"$hash.json"))
  }
  @ReactMethod
  fun read(key:String,promise:Promise){executor.execute{synchronized(diskLock){try{val f=file(key);promise.resolve(if(f.baseFile.exists())f.openRead().use{it.readBytes().toString(Charsets.UTF_8)}else null)}catch(error:Exception){promise.reject("STORAGE","Cannot read journal")}}}}
  @ReactMethod
  fun write(key:String,value:String,promise:Promise){executor.execute{synchronized(diskLock){try{
    val f=file(key);val output=f.startWrite()
    try{output.write(value.toByteArray(Charsets.UTF_8));f.finishWrite(output);promise.resolve(null)}catch(error:Exception){f.failWrite(output);throw error}
  }catch(error:Exception){promise.reject("STORAGE","Cannot save journal")}}}}
  @ReactMethod
  fun remove(key:String,promise:Promise){executor.execute{synchronized(diskLock){try{val f=file(key);f.delete();check(!f.baseFile.exists());promise.resolve(null)}catch(error:Exception){promise.reject("STORAGE","Cannot remove journal")}}}}
  private fun credentialFile(key:String):AtomicFile {
    val root=File(context.noBackupFilesDir,"wanpet-credentials");check(root.isDirectory||root.mkdirs())
    val hash=MessageDigest.getInstance("SHA-256").digest(key.toByteArray(Charsets.UTF_8)).joinToString(""){"%02x".format(it.toInt() and 255)}
    return AtomicFile(File(root,"$hash.bin"))
  }
  private fun credentialKey():SecretKey {
    val alias=context.packageName+".sessions"
    val store=KeyStore.getInstance("AndroidKeyStore").apply{load(null)}
    (store.getKey(alias,null) as? SecretKey)?.let{return it}
    return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore").apply{
      init(KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
        .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build())
    }.generateKey()
  }
  @ReactMethod
  fun readCredential(key:String,promise:Promise){executor.execute{synchronized(diskLock){try{
    val f=credentialFile(key)
    if(!f.baseFile.exists()){promise.resolve(null);return@synchronized}
    val bytes=f.openRead().use{it.readBytes()};check(bytes.size in 29..16384)
    val cipher=Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE,credentialKey(),GCMParameterSpec(128,bytes.copyOfRange(0,12)))
    cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
    promise.resolve(cipher.doFinal(bytes.copyOfRange(12,bytes.size)).toString(Charsets.UTF_8))
  }catch(error:Exception){promise.reject("CREDENTIAL_STORAGE","Cannot read saved login")}}}}
  @ReactMethod
  fun writeCredential(key:String,value:String,promise:Promise){executor.execute{synchronized(diskLock){try{
    check(value.toByteArray(Charsets.UTF_8).size<=16000)
    val cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,credentialKey());check(cipher.iv.size==12)
    cipher.updateAAD(key.toByteArray(Charsets.UTF_8))
    val bytes=cipher.iv+cipher.doFinal(value.toByteArray(Charsets.UTF_8));val f=credentialFile(key);val output=f.startWrite()
    try{output.write(bytes);f.finishWrite(output);promise.resolve(null)}catch(error:Exception){f.failWrite(output);throw error}
  }catch(error:Exception){promise.reject("CREDENTIAL_STORAGE","Cannot save login")}}}}
  @ReactMethod
  fun removeCredential(key:String,promise:Promise){executor.execute{synchronized(diskLock){try{
    val f=credentialFile(key);f.delete();check(!f.baseFile.exists());promise.resolve(null)
  }catch(error:Exception){promise.reject("CREDENTIAL_STORAGE","Cannot remove saved login")}}}}
  @ReactMethod
  fun startRecording(promise:Promise){executor.execute{try{recorder.start();promise.resolve(null)}catch(e:SecurityException){promise.reject("MICROPHONE_DENIED","Microphone permission required")}catch(e:Exception){promise.reject("RECORDING_FAILED","Cannot start recording")}}}
  @ReactMethod
  fun stopRecording(promise:Promise){executor.execute{try{val audio=recorder.stop()!!;val result=Arguments.createMap();result.putString("audio",android.util.Base64.encodeToString(audio,android.util.Base64.NO_WRAP));audio.fill(0);promise.resolve(result)}catch(e:Exception){promise.reject("RECORDING_FAILED","Cannot read recording")}}}
  @ReactMethod
  fun cancelRecording(promise:Promise){executor.execute{try{recorder.stop(true);promise.resolve(null)}catch(e:Exception){promise.reject("RECORDING_FAILED","Cannot cancel recording")}}}
  override fun invalidate(){context.removeLifecycleEventListener(this);chatStreams.close();recorder.stop(true);http.close();executor.shutdownNow();super.invalidate()}
}
class WanpetPlatformPackage:ReactPackage{
 override fun createNativeModules(context:ReactApplicationContext):List<NativeModule> = listOf(WanpetPlatform(context))
 override fun createViewManagers(context:ReactApplicationContext):List<ViewManager<*,*>> = emptyList()
}
