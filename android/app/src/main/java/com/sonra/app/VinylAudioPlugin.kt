package com.sonra.app

import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.pm.ActivityInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.MediaStore
import android.util.Base64
import android.view.HapticFeedbackConstants
import android.view.Surface
import android.view.WindowManager
import android.webkit.CookieManager
import androidx.core.content.ContextCompat
import kotlin.math.atan2
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import androidx.media3.session.SessionToken
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.google.common.util.concurrent.ListenableFuture
import java.util.concurrent.ExecutionException

@CapacitorPlugin(name = "VinylAudio")
class VinylAudioPlugin : Plugin() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private var controllerFuture: ListenableFuture<MediaController>? = null
    private var mediaController: MediaController? = null
    private val pendingActions = mutableListOf<Pair<PluginCall, (MediaController) -> Unit>>()
    private var isTickerRunning = false
    @Volatile
    private var destroyed = false
    private var loginDialog: PlatformWebLoginDialog? = null
    private var verificationDialog: KuGouVerificationDialog? = null
    private var sensorManager: SensorManager? = null
    private var gravityListener: SensorEventListener? = null
    private var gravityRequested = false
    private var lastGravityEmitMs = 0L
    @Volatile
    private var keepScreenOnRequested = false

    private val queueTrackListener = object : NativePlaybackQueueStore.Listener {
        override fun onTrackChanged(track: NativeQueueTrack, index: Int) {
            mainHandler.post {
                if (destroyed) return@post
                val payload = JSObject()
                    .put("trackId", track.id)
                    .put("queueIndex", index)
                notifyListeners("trackChanged", payload)
            }
        }

        override fun onQueueStalled(message: String) {
            mainHandler.post {
                if (destroyed) return@post
                stopProgressTicker()
                emitStateChange(false)
                notifyListeners("error", JSObject().put("message", message))
            }
        }

        override fun onSleepTimerEnded(mode: String, endAtMs: Long) {
            mainHandler.post {
                if (destroyed) return@post
                val payload = JSObject()
                    .put("mode", mode)
                    .put("endAt", endAtMs)
                notifyListeners("sleepTimerEnded", payload)
            }
        }
    }

    override fun load() {
        super.load()
        destroyed = false
        NativePlaybackQueueStore.addListener(queueTrackListener)
    }

    private val progressRunnable = object : Runnable {
        override fun run() {
            val ctrl = mediaController
            if (ctrl != null && ctrl.isPlaying) {
                emitTimeUpdate(ctrl)
                mainHandler.postDelayed(this, PROGRESS_INTERVAL_MS)
            } else {
                isTickerRunning = false
            }
        }
    }

    private val playerListener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            emitStateChange(isPlaying)
            if (isPlaying) {
                startProgressTicker()
            } else {
                stopProgressTicker()
                mediaController?.let { emitTimeUpdate(it) }
            }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            val ctrl = mediaController ?: return
            when (playbackState) {
                Player.STATE_READY -> emitTimeUpdate(ctrl)
                Player.STATE_ENDED -> {
                    stopProgressTicker()
                    if (!NativePlaybackQueueStore.hasQueue()) {
                        emitStateChange(false)
                        notifyListeners("ended", JSObject())
                    }
                }
                else -> Unit
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            stopProgressTicker()
            emitStateChange(false)
            val payload = JSObject()
            payload.put("message", error.localizedMessage ?: "ExoPlayer error (${error.errorCodeName})")
            notifyListeners("error", payload)
        }
    }

    @PluginMethod
    fun play(call: PluginCall) {
        val url = call.getString("url")?.trim().orEmpty()
        if (url.isEmpty()) {
            call.reject("Missing audio url")
            return
        }

        val args = Bundle().apply {
            call.getString("trackId")?.trim()?.takeIf { it.isNotEmpty() }?.let {
                putString(VinylMediaService.EXTRA_TRACK_ID, it)
            }
            putString(VinylMediaService.EXTRA_URL, url)
            putString(VinylMediaService.EXTRA_TITLE, call.getString("title", "未知曲目"))
            putString(VinylMediaService.EXTRA_ARTIST, call.getString("artist", ""))
            putString(VinylMediaService.EXTRA_ALBUM, call.getString("album", ""))
            call.getString("artwork")?.let { putString(VinylMediaService.EXTRA_ARTWORK, it) }

            val headersObj = call.getObject("headers")
            if (headersObj != null) {
                val headersBundle = Bundle()
                val keys = headersObj.keys()
                while (keys.hasNext()) {
                    val key = keys.next()
                    val value = headersObj.optString(key, "")
                    if (value.isNotBlank()) {
                        headersBundle.putString(key, value)
                    }
                }
                putBundle(VinylMediaService.EXTRA_HEADERS, headersBundle)
            }
        }

        withController(call) { ctrl ->
            val command = SessionCommand(VinylMediaService.ACTION_PLAY_TRACK, Bundle.EMPTY)
            val resultFuture = ctrl.sendCustomCommand(command, args)
            resultFuture.addListener(
                {
                    try {
                        val result = resultFuture.get()
                        if (result.resultCode == SessionResult.RESULT_SUCCESS) {
                            call.resolve()
                        } else {
                            call.reject("Failed to start playback (code=${result.resultCode})")
                        }
                    } catch (err: Exception) {
                        val message = (err as? ExecutionException)?.cause?.message ?: err.message
                        call.reject(message ?: "Failed to dispatch play command")
                    }
                },
                ContextCompat.getMainExecutor(context),
            )
        }
    }

    @PluginMethod
    fun pause(call: PluginCall) {
        withController(call) { ctrl ->
            ctrl.pause()
            call.resolve()
        }
    }

    @PluginMethod
    fun resume(call: PluginCall) {
        withController(call) { ctrl ->
            ctrl.play()
            call.resolve()
        }
    }

    @PluginMethod
    fun seek(call: PluginCall) {
        val rawSec = call.getDouble("positionSec") ?: 0.0
        val clampedSec = if (rawSec.isFinite() && rawSec >= 0.0) rawSec else 0.0
        val targetMs = (clampedSec * 1000.0).toLong()

        withController(call) { ctrl ->
            ctrl.seekTo(targetMs)
            emitTimeUpdate(ctrl)
            call.resolve()
        }
    }

    @PluginMethod
    fun setOrientationLock(call: PluginCall) {
        val hostActivity = activity
        if (hostActivity == null) {
            call.resolve()
            return
        }
        hostActivity.runOnUiThread {
            // SharkWave is permanently locked to sensorLandscape (auto-rotates between left & right landscape only)
            hostActivity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            call.resolve()
        }
    }

    @PluginMethod
    fun hapticTick(call: PluginCall) {
        val rawIntensity = call.getDouble("intensity", 0.72) ?: 0.72
        val intensity = rawIntensity.coerceIn(0.18, 1.0)
        val hostActivity = activity
        val runTick = {
            var performed = false
            try {
                val vibrator = resolveDefaultVibrator()
                if (vibrator != null && vibrator.hasVibrator()) {
                    if (
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.R &&
                        vibrator.areAllPrimitivesSupported(VibrationEffect.Composition.PRIMITIVE_TICK)
                    ) {
                        val scale = (0.24f + 0.56f * intensity.toFloat()).coerceIn(0.2f, 0.85f)
                        val composed = VibrationEffect.startComposition()
                            .addPrimitive(VibrationEffect.Composition.PRIMITIVE_TICK, scale)
                            .compose()
                        vibrator.vibrate(composed)
                        performed = true
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && intensity >= 0.45) {
                        vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK))
                        performed = true
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        val durationMs = if (intensity < 0.45) 5L else 7L
                        val amp = if (vibrator.hasAmplitudeControl()) {
                            (38 + (108 * intensity).toInt()).coerceIn(32, 165)
                        } else {
                            VibrationEffect.DEFAULT_AMPLITUDE
                        }
                        vibrator.vibrate(VibrationEffect.createOneShot(durationMs, amp))
                        performed = true
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(6L)
                        performed = true
                    }
                }
            } catch (_: Exception) {
                performed = false
            }

            if (!performed) {
                try {
                    bridge?.webView?.performHapticFeedback(
                        HapticFeedbackConstants.CLOCK_TICK,
                        HapticFeedbackConstants.FLAG_IGNORE_GLOBAL_SETTING,
                    )
                } catch (_: Exception) {
                    // Ignore if view feedback unavailable
                }
            }
            call.resolve()
        }

        if (hostActivity != null) {
            hostActivity.runOnUiThread(runTick)
        } else {
            runTick()
        }
    }

    private fun resolveDefaultVibrator(): Vibrator? {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                val manager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                manager?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
        } catch (_: Exception) {
            null
        }
    }

    @PluginMethod
    fun playStartupHaptics(call: PluginCall) {
        val runWaveform = {
            try {
                val vibrator = resolveDefaultVibrator()
                if (vibrator != null && vibrator.hasVibrator()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        val timings = longArrayOf(
                            0L, 18L, 120L, 16L, 140L, 22L, 104L,
                            15L, 150L, 16L, 150L, 16L, 155L, 17L, 155L, 18L, 160L, 18L, 180L,
                            85L, 140L, 18L,
                        )
                        if (vibrator.hasAmplitudeControl()) {
                            val amplitudes = intArrayOf(
                                0, 32, 0, 42, 0, 52, 0,
                                64, 0, 78, 0, 94, 0, 110, 0, 126, 0, 142, 0,
                                92, 0, 165,
                            )
                            vibrator.vibrate(VibrationEffect.createWaveform(timings, amplitudes, -1))
                        } else {
                            val sparseTimings = longArrayOf(
                                0L, 8L, 130L, 8L, 150L, 10L, 110L,
                                10L, 155L, 10L, 155L, 10L, 160L, 12L, 160L, 12L, 165L, 12L, 185L,
                                14L, 210L, 14L,
                            )
                            vibrator.vibrate(VibrationEffect.createWaveform(sparseTimings, -1))
                        }
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(longArrayOf(0L, 12L, 140L, 12L, 180L, 14L, 260L, 16L), -1)
                    }
                }
            } catch (_: Exception) {
                // Ignore vibrator hardware or permission errors
            }
            call.resolve()
        }
        val hostActivity = activity
        if (hostActivity != null) {
            hostActivity.runOnUiThread(runWaveform)
        } else {
            runWaveform()
        }
    }

    @PluginMethod
    fun cancelStartupHaptics(call: PluginCall) {
        val stopVibe = {
            try {
                resolveDefaultVibrator()?.cancel()
            } catch (_: Exception) {
                // Ignore
            }
            call.resolve()
        }
        val hostActivity = activity
        if (hostActivity != null) {
            hostActivity.runOnUiThread(stopVibe)
        } else {
            stopVibe()
        }
    }

    @PluginMethod
    fun saveImageToGallery(call: PluginCall) {
        val dataUrl = call.getString("dataUrl")?.trim().orEmpty()
        val rawFileName = call.getString("fileName")?.trim().orEmpty()
        if (dataUrl.isEmpty()) {
            call.reject("Missing image data")
            return
        }
        val cleanBase64 = dataUrl.substringAfter("base64,", dataUrl)
        val fileName = if (rawFileName.endsWith(".png", ignoreCase = true)) {
            rawFileName
        } else {
            "${rawFileName.ifBlank { "sharkwave-qr" }}.png"
        }

        try {
            val bytes = Base64.decode(cleanBase64, Base64.DEFAULT)
            if (bytes.isEmpty()) {
                call.reject("Decoded image is empty")
                return
            }
            val resolver = context.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Images.Media.DISPLAY_NAME, fileName)
                put(MediaStore.Images.Media.MIME_TYPE, "image/png")
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    put(
                        MediaStore.Images.Media.RELATIVE_PATH,
                        "${Environment.DIRECTORY_PICTURES}/SharkWave",
                    )
                    put(MediaStore.Images.Media.IS_PENDING, 1)
                }
            }

            val collection = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                MediaStore.Images.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY)
            } else {
                MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            }

            val uri = resolver.insert(collection, values)
            if (uri == null) {
                call.reject("无法写入系统相册，请手动截图保存二维码")
                return
            }

            resolver.openOutputStream(uri)?.use { stream ->
                // QQ returns a small monochrome code. Use integer pixels so gallery previews
                // do not blur the boundaries between QR modules.
                val smallQr = if (fileName.startsWith("sharkwave-qq-qr-")) {
                    android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                } else null
                if (smallQr != null && smallQr.width == smallQr.height && smallQr.width in 64..255) {
                    val size = smallQr.width * (768 / smallQr.width)
                    val enlarged = android.graphics.Bitmap.createScaledBitmap(smallQr, size, size, false)
                    try {
                        check(enlarged.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, stream))
                    } finally {
                        enlarged.recycle()
                        smallQr.recycle()
                    }
                } else {
                    smallQr?.recycle()
                    stream.write(bytes)
                }
                stream.flush()
            } ?: run {
                resolver.delete(uri, null, null)
                call.reject("无法打开相册输出流")
                return
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val done = ContentValues().apply {
                    put(MediaStore.Images.Media.IS_PENDING, 0)
                }
                resolver.update(uri, done, null, null)
            }

            val result = JSObject()
            result.put("uri", uri.toString())
            result.put("fileName", fileName)
            call.resolve(result)
        } catch (err: Exception) {
            call.reject(err.localizedMessage ?: "保存二维码到相册失败")
        }
    }

    @PluginMethod
    fun openKuGouVerification(call: PluginCall) {
        val host = activity ?: return call.reject("当前页面不可用")
        val event = call.getString("eventId").orEmpty()
        host.runOnUiThread {
            if (destroyed || host.isFinishing || host.isDestroyed || verificationDialog != null) {
                call.reject("验证页面暂不可用")
                return@runOnUiThread
            }
            try {
                val dialog = KuGouVerificationDialog(host, event) { action ->
                    verificationDialog = null
                    call.resolve(JSObject()
                        .put("retry", !destroyed && action == VerificationAction.RETRY)
                        .put("sms", !destroyed && action == VerificationAction.SMS))
                }
                verificationDialog = dialog
                dialog.show()
            } catch (_: Exception) {
                verificationDialog = null
                call.reject("酷狗验证页面未能打开，请重新同步")
            }
        }
    }

    @PluginMethod
    fun openWebLogin(call: PluginCall) {
        val platform = call.getString("platform")?.trim()?.lowercase().orEmpty()
        if (platform !in setOf("netease", "qq", "kugou")) {
            call.reject("不支持的登录平台: $platform")
            return
        }
        val hostActivity = activity
        if (hostActivity == null) {
            call.reject("当前页面不可用")
            return
        }
        hostActivity.runOnUiThread {
            loginDialog?.dismiss()
            val dlg = PlatformWebLoginDialog(
                activity = hostActivity,
                platform = platform,
                onSuccess = { cookie ->
                    loginDialog = null
                    val result = JSObject()
                    result.put("cookie", cookie)
                    call.resolve(result)
                },
                onCancel = { reason ->
                    loginDialog = null
                    call.reject(reason)
                },
            )
            loginDialog = dlg
            dlg.show()
        }
    }

    @PluginMethod
    fun clearWebLoginSession(call: PluginCall) {
        val platform = call.getString("platform")?.trim()?.lowercase().orEmpty()
        if (platform !in setOf("netease", "qq", "kugou")) {
            call.resolve()
            return
        }
        val runClear = {
            try {
                PlatformWebLoginDialog.clearCookiesForPlatform(CookieManager.getInstance(), platform)
            } catch (_: Exception) {
                // Ignore if WebView CookieManager unavailable
            }
            call.resolve()
        }
        val hostActivity = activity
        if (hostActivity != null) {
            hostActivity.runOnUiThread(runClear)
        } else {
            runClear()
        }
    }

    @PluginMethod
    fun setKeepScreenOn(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        keepScreenOnRequested = enabled
        applyKeepScreenOn(enabled)
        call.resolve(JSObject().put("active", enabled))
    }

    private fun applyKeepScreenOn(enabled: Boolean) {
        val hostActivity = activity ?: return
        hostActivity.runOnUiThread {
            if (hostActivity.isFinishing || hostActivity.isDestroyed) return@runOnUiThread
            val win = hostActivity.window ?: return@runOnUiThread
            if (enabled) {
                win.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            } else {
                win.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    @PluginMethod
    fun setGravitySensor(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) ?: false
        mainHandler.post {
            if (destroyed) {
                call.resolve(JSObject().put("active", false))
                return@post
            }
            gravityRequested = enabled
            if (!enabled) {
                stopGravitySensorInternal()
                call.resolve(JSObject().put("active", false))
                return@post
            }
            val started = startGravitySensorInternal()
            call.resolve(JSObject().put("active", started))
        }
    }

    override fun handleOnPause() {
        NativePlaybackQueueStore.appInForeground = false
        try {
            resolveDefaultVibrator()?.cancel()
        } catch (_: Exception) {
            // Ignore
        }
        mainHandler.post { stopGravitySensorInternal() }
        super.handleOnPause()
    }

    override fun handleOnResume() {
        NativePlaybackQueueStore.appInForeground = true
        super.handleOnResume()
        if (keepScreenOnRequested && !destroyed) {
            applyKeepScreenOn(true)
        }
        mainHandler.post {
            if (gravityRequested && !destroyed) {
                startGravitySensorInternal()
            }
        }
    }

    private fun startGravitySensorInternal(): Boolean {
        stopGravitySensorInternal()
        val mgr = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return false
        val sensor = mgr.getDefaultSensor(Sensor.TYPE_GRAVITY)
            ?: mgr.getDefaultSensor(Sensor.TYPE_ACCELEROMETER)
            ?: return false

        var smoothedTiltDeg = 0.0
        var hasSmoothed = false
        var lastRotation = -1
        var lastSampleMs = 0L
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                if (destroyed || gravityListener !== this || event.values.size < 3) return
                val now = SystemClock.elapsedRealtime()
                if (now - lastGravityEmitMs < 18L) return
                val dtSec = if (lastSampleMs > 0L) {
                    ((now - lastSampleMs) / 1000.0).coerceIn(0.008, 0.25)
                } else {
                    0.02
                }
                lastSampleMs = now
                lastGravityEmitMs = now

                val gx = event.values[0]
                val gy = event.values[1]
                val gz = event.values[2]

                val rotation = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                    activity?.display?.rotation ?: Surface.ROTATION_90
                } else {
                    @Suppress("DEPRECATION")
                    (context.getSystemService(Context.WINDOW_SERVICE) as? WindowManager)
                        ?.defaultDisplay?.rotation ?: Surface.ROTATION_90
                }

                var resetBaseline = false
                if (lastRotation != -1 && lastRotation != rotation) {
                    hasSmoothed = false
                    resetBaseline = true
                }
                lastRotation = rotation

                // TYPE_GRAVITY points upward (+9.8 toward sky):
                // In ROTATION_90 (standard landscape), +Y points left, so tilting right-edge down gives +gy.
                val (lateral, perp) = when (rotation) {
                    Surface.ROTATION_90 -> gy.toDouble() to kotlin.math.hypot(gx.toDouble(), gz.toDouble())
                    Surface.ROTATION_270 -> -gy.toDouble() to kotlin.math.hypot(gx.toDouble(), gz.toDouble())
                    Surface.ROTATION_180 -> gx.toDouble() to kotlin.math.hypot(gy.toDouble(), gz.toDouble())
                    else -> -gx.toDouble() to kotlin.math.hypot(gy.toDouble(), gz.toDouble())
                }
                val rawTiltDeg = Math.toDegrees(atan2(lateral, perp.coerceAtLeast(1.0)))
                val tau = 0.085
                val alpha = dtSec / (tau + dtSec)
                smoothedTiltDeg = if (hasSmoothed) {
                    smoothedTiltDeg + alpha * (rawTiltDeg - smoothedTiltDeg)
                } else {
                    hasSmoothed = true
                    rawTiltDeg
                }
                val payload = JSObject()
                    .put("tiltDeg", smoothedTiltDeg)
                    .put("resetBaseline", resetBaseline)
                notifyListeners("gravityTilt", payload)
            }

            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }
        val registered = mgr.registerListener(listener, sensor, SensorManager.SENSOR_DELAY_GAME)
        if (!registered) {
            return false
        }
        sensorManager = mgr
        gravityListener = listener
        return true
    }

    private fun stopGravitySensorInternal() {
        val listener = gravityListener
        if (listener != null) {
            try {
                sensorManager?.unregisterListener(listener)
            } catch (_: Exception) {
                // ignore
            }
        }
        gravityListener = null
    }

    @PluginMethod
    fun syncPlaybackContext(call: PluginCall) {
        val rawQueue = call.getArray("queue")
        val queueIndex = call.getInt("queueIndex", -1) ?: -1
        val playMode = call.getString("playMode", "sequence") ?: "sequence"
        val quality = call.getString("quality", "high") ?: "high"
        val cookiesObj = call.getObject("cookies")

        val tracks = ArrayList<NativeQueueTrack>()
        if (rawQueue != null) {
            for (i in 0 until rawQueue.length()) {
                val obj = rawQueue.optJSONObject(i) ?: continue
                val id = obj.optString("id", "").trim()
                if (id.isEmpty()) continue
                val headersMap = LinkedHashMap<String, String>()
                val hObj = obj.optJSONObject("headers")
                if (hObj != null) {
                    val keys = hObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        val v = hObj.optString(k, "").trim()
                        if (k.isNotEmpty() && v.isNotEmpty()) headersMap[k] = v
                    }
                }
                tracks.add(
                    NativeQueueTrack(
                        id = id,
                        title = obj.optString("title", "未知曲目"),
                        artist = obj.optString("artist", ""),
                        album = obj.optString("album", ""),
                        artwork = obj.optString("artwork", ""),
                        durationSec = obj.optDouble("duration", 0.0),
                        platform = obj.optString("platform", ""),
                        directUrl = obj.optString("directUrl", ""),
                        songmid = obj.optString("songmid", ""),
                        hash = obj.optString("hash", ""),
                        headers = headersMap,
                        directUrlExpiresAtMs = obj.optDouble("directUrlExpiresAt", 0.0).toLong(),
                        directUrlQuality = obj.optString("directUrlQuality", ""),
                        directUrlSource = obj.optString("directUrlSource", ""),
                        allowPlatformResolve = obj.optBoolean("allowPlatformResolve", true),
                    ),
                )
            }
        }

        val cookiesMap = LinkedHashMap<String, String>()
        if (cookiesObj != null) {
            val keys = cookiesObj.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                val v = cookiesObj.optString(k, "").trim()
                if (k.isNotEmpty() && v.isNotEmpty()) cookiesMap[k] = v
            }
        }

        NativePlaybackQueueStore.updateContext(tracks, queueIndex, playMode, quality, cookiesMap)

        mainHandler.post {
            val ctrl = mediaController
            if (!destroyed && ctrl != null && ctrl.isConnected) {
                ctrl.sendCustomCommand(SessionCommand(VinylMediaService.ACTION_SYNC_CONTEXT, Bundle.EMPTY), Bundle.EMPTY)
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun readSpectrum(call: PluginCall) {
        val frame = PlaybackSpectrum.read(call.getBoolean("animate", true) == true)
        val result = JSObject()
        result.put("sampleRate", PlaybackSpectrum.sampleRate())
        if (frame != null) {
            val bands = JSArray()
            for (level in frame.bands) bands.put(level)
            result.put("bands", bands)
        }
        call.resolve(result)
    }

    @PluginMethod
    fun updateAudioEffects(call: PluginCall) {
        val rawBands = call.getArray("eqBands")
        val bands = IntArray(5) { idx ->
            if (rawBands != null && idx < rawBands.length()) {
                rawBands.optInt(idx, 0).coerceIn(-8, 8)
            } else {
                0
            }
        }
        val cfg = NativeAudioEffectsConfig(
            eqBandsDb = bands,
            spatialAudio = call.getBoolean("spatialAudio", false) ?: false,
            concertHall = call.getBoolean("concertHall", false) ?: false,
            stereoReverb = call.getBoolean("stereoReverb", false) ?: false,
            compressor = call.getBoolean("compressor", false) ?: false,
            volumeNormalize = call.getBoolean("volumeNormalize", false) ?: false,
            crossfadeSec = (call.getDouble("crossfadeSec", 0.0) ?: 0.0).toFloat().coerceIn(0f, 8f),
        )
        NativeAudioEffectsController.latestConfig = cfg
        val args = Bundle().apply {
            putIntArray(VinylMediaService.EXTRA_FX_EQ_BANDS, cfg.eqBandsDb)
            putBoolean(VinylMediaService.EXTRA_FX_SPATIAL, cfg.spatialAudio)
            putBoolean(VinylMediaService.EXTRA_FX_HALL, cfg.concertHall)
            putBoolean(VinylMediaService.EXTRA_FX_REVERB, cfg.stereoReverb)
            putBoolean(VinylMediaService.EXTRA_FX_COMPRESSOR, cfg.compressor)
            putBoolean(VinylMediaService.EXTRA_FX_NORMALIZE, cfg.volumeNormalize)
            putFloat(VinylMediaService.EXTRA_FX_CROSSFADE_SEC, cfg.crossfadeSec)
        }
        mainHandler.post {
            val ctrl = mediaController
            if (!destroyed && ctrl != null && ctrl.isConnected) {
                ctrl.sendCustomCommand(
                    SessionCommand(VinylMediaService.ACTION_UPDATE_AUDIO_FX, Bundle.EMPTY),
                    args,
                )
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun getState(call: PluginCall) {
        withController(call) { ctrl ->
            val snapshot = NativePlaybackQueueStore.getSnapshot()
            val currentTrack = snapshot.tracks.getOrNull(snapshot.currentIndex)
            val result = buildTimeObject(ctrl)
            result.put("isPlaying", ctrl.isPlaying)
            result.put("trackId", currentTrack?.id ?: "")
            result.put("queueIndex", snapshot.currentIndex)
            result.put("playMode", snapshot.playMode)
            result.put("sleepTimerMode", snapshot.sleepTimerMode)
            result.put("sleepTimerEndAt", snapshot.sleepTimerEndAtMs)
            if (currentTrack != null) {
                result.put("activeTrack", trackToJsObject(currentTrack))
            }
            val queueArr = JSArray()
            for (t in snapshot.tracks) {
                queueArr.put(trackToJsObject(t))
            }
            result.put("queue", queueArr)
            call.resolve(result)
        }
    }

    @PluginMethod
    fun setSleepTimer(call: PluginCall) {
        val rawMode = call.getString("mode")?.trim()?.lowercase().orEmpty()
        val rawEndAt = when (val value = call.getData().opt("endAt")) {
            is Number -> value.toDouble()
            is String -> value.toDoubleOrNull() ?: 0.0
            else -> 0.0
        }
        val endAtMs = if (rawEndAt.isFinite() && rawEndAt > 0.0) rawEndAt.toLong() else 0L
        val mode = when (rawMode) {
            "duration" -> if (endAtMs > 0L) "duration" else "off"
            "end-of-album" -> "end-of-album"
            else -> "off"
        }
        val args = Bundle().apply {
            putString(VinylMediaService.EXTRA_SLEEP_TIMER_MODE, mode)
            putLong(
                VinylMediaService.EXTRA_SLEEP_TIMER_END_AT,
                if (mode == "duration") endAtMs else 0L,
            )
        }
        withController(call) { ctrl ->
            val command = SessionCommand(VinylMediaService.ACTION_SET_SLEEP_TIMER, Bundle.EMPTY)
            val resultFuture = ctrl.sendCustomCommand(command, args)
            resultFuture.addListener(
                {
                    try {
                        val result = resultFuture.get()
                        if (result.resultCode == SessionResult.RESULT_SUCCESS) {
                            call.resolve()
                        } else {
                            call.reject("Failed to update sleep timer (code=${result.resultCode})")
                        }
                    } catch (err: Exception) {
                        val message = (err as? ExecutionException)?.cause?.message ?: err.message
                        call.reject(message ?: "Failed to dispatch sleep timer command")
                    }
                },
                ContextCompat.getMainExecutor(context),
            )
        }
    }

    private fun trackToJsObject(track: NativeQueueTrack): JSObject {
        val headersObj = JSObject()
        for ((k, v) in track.headers) {
            headersObj.put(k, v)
        }
        return JSObject()
            .put("id", track.id)
            .put("title", track.title)
            .put("artist", track.artist)
            .put("album", track.album)
            .put("artwork", track.artwork)
            .put("duration", track.durationSec)
            .put("platform", track.platform)
            .put("directUrl", track.directUrl)
            .put("songmid", track.songmid)
            .put("hash", track.hash)
            .put("headers", headersObj)
            .put("directUrlExpiresAt", track.directUrlExpiresAtMs)
            .put("directUrlQuality", track.directUrlQuality)
            .put("directUrlSource", track.directUrlSource)
    }

    override fun handleOnDestroy() {
        destroyed = true
        NativePlaybackQueueStore.removeListener(queueTrackListener)
        stopProgressTicker()
        val teardown = {
            try {
                resolveDefaultVibrator()?.cancel()
            } catch (_: Exception) {
                // Ignore
            }
            keepScreenOnRequested = false
            applyKeepScreenOn(false)
            gravityRequested = false
            stopGravitySensorInternal()
            loginDialog?.dismiss()
            loginDialog = null
            verificationDialog?.dismiss()
            verificationDialog = null
            val queued = ArrayList(pendingActions)
            pendingActions.clear()
            queued.forEach { (pendingCall, _) ->
                pendingCall.reject("VinylAudio plugin destroyed")
            }
            mediaController?.removeListener(playerListener)
            controllerFuture?.let { MediaController.releaseFuture(it) }
            controllerFuture = null
            mediaController = null
        }
        if (Looper.myLooper() == Looper.getMainLooper()) {
            teardown()
        } else {
            mainHandler.post(teardown)
        }
        super.handleOnDestroy()
    }

    private fun withController(call: PluginCall, action: (MediaController) -> Unit) {
        mainHandler.post {
            if (destroyed) {
                call.reject("VinylAudio plugin destroyed")
                return@post
            }

            val existing = mediaController
            if (existing != null && existing.isConnected) {
                action(existing)
                return@post
            }
            if (existing != null) {
                existing.removeListener(playerListener)
                controllerFuture?.let { MediaController.releaseFuture(it) }
                controllerFuture = null
                mediaController = null
            }

            pendingActions.add(call to action)
            if (controllerFuture != null) {
                return@post
            }

            try {
                val token = SessionToken(
                    context,
                    ComponentName(context, VinylMediaService::class.java),
                )
                val future = MediaController.Builder(context, token).buildAsync()
                controllerFuture = future
                future.addListener(
                    {
                        if (destroyed || controllerFuture !== future) {
                            return@addListener
                        }
                        try {
                            val ctrl = future.get()
                            mediaController = ctrl
                            ctrl.addListener(playerListener)
                            val queued = ArrayList(pendingActions)
                            pendingActions.clear()
                            queued.forEach { (_, pendingAction) -> pendingAction(ctrl) }
                        } catch (err: Exception) {
                            controllerFuture = null
                            val queued = ArrayList(pendingActions)
                            pendingActions.clear()
                            val message = (err as? ExecutionException)?.cause?.message
                                ?: err.message
                                ?: "Unable to connect to VinylMediaService"
                            queued.forEach { (pendingCall, _) -> pendingCall.reject(message) }
                        }
                    },
                    ContextCompat.getMainExecutor(context),
                )
            } catch (err: Exception) {
                controllerFuture = null
                val queued = ArrayList(pendingActions)
                pendingActions.clear()
                val message = err.message ?: "Unable to bind VinylMediaService"
                queued.forEach { (pendingCall, _) -> pendingCall.reject(message) }
            }
        }
    }

    private fun startProgressTicker() {
        if (isTickerRunning) {
            return
        }
        isTickerRunning = true
        mainHandler.postDelayed(progressRunnable, PROGRESS_INTERVAL_MS)
    }

    private fun stopProgressTicker() {
        isTickerRunning = false
        mainHandler.removeCallbacks(progressRunnable)
    }

    @PluginMethod
    fun setVolume(call: PluginCall) {
        val raw = call.getDouble("volume") ?: 1.0
        val vol = raw.toFloat().coerceIn(0f, 1f)
        val args = Bundle().apply {
            putFloat(VinylMediaService.EXTRA_VOLUME, vol)
        }
        withController(call) { ctrl ->
            val command = SessionCommand(VinylMediaService.ACTION_SET_VOLUME, Bundle.EMPTY)
            val resultFuture = ctrl.sendCustomCommand(command, args)
            resultFuture.addListener(
                { call.resolve() },
                ContextCompat.getMainExecutor(context),
            )
        }
    }

    @PluginMethod
    fun getAudioCacheStats(call: PluginCall) {
        try {
            val stats = AudioCacheManager.getStats(context)
            call.resolve(
                JSObject()
                    .put("usedBytes", stats.usedBytes)
                    .put("limitBytes", stats.limitBytes)
                    .put("fileCount", stats.fileCount),
            )
        } catch (err: Exception) {
            call.reject(err.message ?: "Failed to read cache stats")
        }
    }

    @PluginMethod
    fun setAudioCacheLimit(call: PluginCall) {
        val limitMb = (call.getInt("limitMb") ?: 1024).toLong()
        val limitBytes = AudioCacheManager.setLimitMb(context, limitMb)
        call.resolve(JSObject().put("limitBytes", limitBytes))
    }

    @PluginMethod
    fun clearAudioCache(call: PluginCall) {
        Thread {
            val cleared = AudioCacheManager.clear(context)
            mainHandler.post {
                call.resolve(JSObject().put("cleared", cleared))
            }
        }.start()
    }

    private fun emitStateChange(isPlaying: Boolean) {
        val payload = JSObject()
        payload.put("isPlaying", isPlaying)
        notifyListeners("stateChange", payload)
    }

    private fun emitTimeUpdate(ctrl: MediaController) {
        notifyListeners("timeUpdate", buildTimeObject(ctrl))
    }

    private fun buildTimeObject(ctrl: MediaController): JSObject {
        val currentSec = ctrl.currentPosition.coerceAtLeast(0L) / 1000.0
        val rawDuration = ctrl.duration
        val durationSec = if (rawDuration != C.TIME_UNSET && rawDuration > 0L) {
            rawDuration / 1000.0
        } else {
            0.0
        }
        return JSObject()
            .put("currentTime", currentSec)
            .put("duration", durationSec)
    }

    companion object {
        private const val PROGRESS_INTERVAL_MS = 250L

        @JvmStatic
        fun dispatchExternalAuthCallback(uri: Uri?): Boolean {
            return PlatformWebLoginDialog.onExternalCallbackUri(uri)
        }
    }
}
