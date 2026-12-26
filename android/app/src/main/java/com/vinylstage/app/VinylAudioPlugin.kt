package com.vinylstage.app

import android.content.ComponentName
import android.content.pm.ActivityInfo
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import androidx.core.content.ContextCompat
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
            if (existing != null) {
                action(existing)
                return@post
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
