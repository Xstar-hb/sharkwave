package com.sonra.app

import android.content.ComponentName
import android.content.ContentValues
import android.content.Context
import android.content.pm.ActivityInfo
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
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
import androidx.core.content.ContextCompat
import kotlin.math.atan2
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import androidx.media3.session.SessionToken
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
    private var sensorManager: SensorManager? = null
    private var gravityListener: SensorEventListener? = null
    private var gravityRequested = false
    private var lastGravityEmitMs = 0L
    @Volatile
    private var keepScreenOnRequested = false

    override fun load() {
        super.load()
        destroyed = false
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
                    emitStateChange(false)
                    notifyListeners("ended", JSObject())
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
        val locked = call.getBoolean("locked", false) ?: false
        val hostActivity = activity
        if (hostActivity == null) {
            call.resolve()
            return
        }
        hostActivity.runOnUiThread {
            hostActivity.requestedOrientation = if (locked) {
                ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            } else {
                ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
            }
            call.resolve()
        }
    }

    @PluginMethod
    fun hapticTick(call: PluginCall) {
        val hostActivity = activity
        val runTick = {
            var performed = false
            try {
                val vibrator = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    val manager = context.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
                    manager?.defaultVibrator
                } else {
                    @Suppress("DEPRECATION")
                    context.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
                }
                if (vibrator != null && vibrator.hasVibrator()) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        vibrator.vibrate(VibrationEffect.createPredefined(VibrationEffect.EFFECT_TICK))
                    } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        vibrator.vibrate(VibrationEffect.createOneShot(8L, 120))
                    } else {
                        @Suppress("DEPRECATION")
                        vibrator.vibrate(8L)
                    }
                    performed = true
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
                stream.write(bytes)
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
        mainHandler.post { stopGravitySensorInternal() }
        super.handleOnPause()
    }

    override fun handleOnResume() {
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
        val listener = object : SensorEventListener {
            override fun onSensorChanged(event: SensorEvent) {
                if (destroyed || gravityListener !== this || event.values.size < 3) return
                val now = SystemClock.elapsedRealtime()
                if (now - lastGravityEmitMs < 8L) return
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

                // TYPE_GRAVITY points upward (+9.8 toward sky):
                // In ROTATION_90 (standard landscape), +Y points left, so tilting right-edge down gives +gy.
                val (lateral, perp) = when (rotation) {
                    Surface.ROTATION_90 -> gy.toDouble() to kotlin.math.hypot(gx.toDouble(), gz.toDouble())
                    Surface.ROTATION_270 -> -gy.toDouble() to kotlin.math.hypot(gx.toDouble(), gz.toDouble())
                    Surface.ROTATION_180 -> gx.toDouble() to kotlin.math.hypot(gy.toDouble(), gz.toDouble())
                    else -> -gx.toDouble() to kotlin.math.hypot(gy.toDouble(), gz.toDouble())
                }
                val rawTiltDeg = Math.toDegrees(atan2(lateral, perp.coerceAtLeast(1.0)))
                smoothedTiltDeg = if (hasSmoothed) {
                    smoothedTiltDeg + 0.22 * (rawTiltDeg - smoothedTiltDeg)
                } else {
                    hasSmoothed = true
                    rawTiltDeg
                }
                val payload = JSObject().put("tiltDeg", smoothedTiltDeg)
                notifyListeners("gravityTilt", payload)
            }

            override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
        }
        val registered = mgr.registerListener(listener, sensor, 8_000)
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
    fun getState(call: PluginCall) {
        mainHandler.post {
            val ctrl = mediaController
            if (ctrl == null) {
                val empty = JSObject()
                empty.put("isPlaying", false)
                empty.put("currentTime", 0.0)
                empty.put("duration", 0.0)
                call.resolve(empty)
                return@post
            }
            val result = buildTimeObject(ctrl)
            result.put("isPlaying", ctrl.isPlaying)
            call.resolve(result)
        }
    }

    override fun handleOnDestroy() {
        destroyed = true
        stopProgressTicker()
        val teardown = {
            keepScreenOnRequested = false
            applyKeepScreenOn(false)
            gravityRequested = false
            stopGravitySensorInternal()
            loginDialog?.dismiss()
            loginDialog = null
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
    }
}
