package com.sonra.app

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.Process
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.AuxEffectInfo
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionError
import androidx.media3.session.SessionResult
import com.getcapacitor.Bridge
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import java.io.File
import java.lang.reflect.Proxy
import java.util.IdentityHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

/** Fixed terminal stall prefix the foreground recognizes; never echoes a raw URL. */
internal const val CONSECUTIVE_STALL_MESSAGE = "后台播放连续异常，请检查网络或重新登录音源"

internal fun isRecoverableErrorCode(code: Int): Boolean =
    when (code) {
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED,
        PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT,
        PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS,
        PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND,
        PlaybackException.ERROR_CODE_TIMEOUT -> true
        else -> false
    }

/**
 * Whether an in-flight advance may commit on the main thread.
 *
 * - `autoEnded` = true (natural end / error skip): commit only while playback is
 *   still desired; a pause during the async resolve must block the auto skip.
 * - `autoEnded` = false (manual next/prev): commit when the action was started
 *   while already paused (explicit user intent) or while still playing, and block
 *   only when the user newly paused after starting the switch.
 */
internal fun shouldCommitAdvance(
    autoEnded: Boolean,
    wasPlayingAtStart: Boolean,
    nowPlaying: Boolean,
): Boolean =
    if (autoEnded) {
        nowPlaying
    } else {
        !(wasPlayingAtStart && !nowPlaying)
    }

@OptIn(UnstableApi::class)
class VinylMediaService : MediaSessionService() {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val resolverExecutor: ExecutorService = Executors.newSingleThreadExecutor()
    private val transitionEpoch = AtomicLong(0L)
    private val retriedTrackIds = LinkedHashSet<String>()
    @Volatile
    private var serviceDestroyed = false

    private var player: ExoPlayer? = null
    private var forwardingPlayer: VinylForwardingPlayer? = null
    private var mediaSession: MediaSession? = null
    private val audioEffectsController = NativeAudioEffectsController()
    private var pendingFadeInOnReady = false
    private var fadeStartMs = 0L
    private var fadeDurationMs = 0L
    @Volatile
    private var userMasterVolume = 1f

    private val sleepTimerRunnable = object : Runnable {
        override fun run() {
            if (serviceDestroyed) return
            if (NativePlaybackQueueStore.getSleepTimerMode() != "duration") return
            val endAtMs = NativePlaybackQueueStore.getSleepTimerEndAtMs()
            val remainMs = endAtMs - System.currentTimeMillis()
            if (remainMs > 0L) {
                mainHandler.postDelayed(this, remainMs)
                return
            }
            pauseForSleepTimer("duration", endAtMs)
        }
    }

    private val fadeTickRunnable = object : Runnable {
        override fun run() {
            val exo = player ?: return
            if (serviceDestroyed) return
            val dur = fadeDurationMs
            if (dur <= 0L || !exo.isPlaying) {
                exo.volume = userMasterVolume
                fadeDurationMs = 0L
                return
            }
            val now = System.currentTimeMillis()
            val start = fadeStartMs
            if (start > 0L && now - start < dur) {
                val t = ((now - start).toFloat() / dur.toFloat()).coerceIn(0f, 1f)
                exo.volume = (kotlin.math.sin(t * Math.PI * 0.5).toFloat().coerceIn(0.05f, 1f)) * userMasterVolume
                mainHandler.postDelayed(this, FADE_TICK_MS)
                return
            }
            val totalMs = exo.duration
            val posMs = exo.currentPosition
            if (totalMs > dur * 2L && posMs >= 0L) {
                val remain = totalMs - posMs
                if (remain in 1L..dur) {
                    val t = (remain.toFloat() / dur.toFloat()).coerceIn(0f, 1f)
                    exo.volume = (t.coerceIn(0.05f, 1f)) * userMasterVolume
                    mainHandler.postDelayed(this, FADE_TICK_MS)
                    return
                }
            }
            exo.volume = userMasterVolume
            // Schedule a single wake-up right when the tail fade window starts instead of polling every 192ms
            if (totalMs > dur * 2L && posMs >= 0L) {
                val delayMs = (totalMs - posMs - dur).coerceAtLeast(FADE_TICK_MS)
                mainHandler.postDelayed(this, delayMs)
            }
        }
    }

    private fun maybeBeginPendingFadeIn(exo: ExoPlayer) {
        val crossfadeSec = audioEffectsController.getCrossfadeSec()
        if (pendingFadeInOnReady && crossfadeSec > 0f && exo.isPlaying && exo.playbackState == Player.STATE_READY) {
            pendingFadeInOnReady = false
            fadeStartMs = System.currentTimeMillis()
            fadeDurationMs = (crossfadeSec * 1000f).toLong()
            exo.volume = 0.08f * userMasterVolume
        }
    }

    private fun applyLatestEffectsToPlayer(exo: ExoPlayer, sessionId: Int = exo.audioSessionId) {
        audioEffectsController.attachOrUpdate(sessionId, NativeAudioEffectsController.latestConfig)
        try {
            exo.setAuxEffectInfo(
                AuxEffectInfo(
                    audioEffectsController.getAuxReverbEffectId(),
                    audioEffectsController.getAuxReverbSendLevel(),
                ),
            )
        } catch (_: Exception) {
            // Ignore if ROM rejects auxiliary effect routing
        }
    }

    private val internalPlayerListener = object : Player.Listener {
        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            val exo = player ?: return
            if (!serviceDestroyed) {
                applyLatestEffectsToPlayer(exo, audioSessionId)
            }
        }

        override fun onPositionDiscontinuity(
            oldPosition: Player.PositionInfo,
            newPosition: Player.PositionInfo,
            reason: Int,
        ) {
            if (!serviceDestroyed && reason == Player.DISCONTINUITY_REASON_SEEK) {
                fadeStartMs = 0L
                player?.volume = userMasterVolume
                ensureFadeTickerState()
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (isPlaying) {
                player?.let { maybeBeginPendingFadeIn(it) }
                ensureFadeTickerState()
            } else {
                mainHandler.removeCallbacks(fadeTickRunnable)
                fadeStartMs = 0L
                player?.volume = userMasterVolume
            }
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            if (serviceDestroyed) return
            if (playbackState == Player.STATE_READY) {
                player?.let {
                    maybeBeginPendingFadeIn(it)
                    ensureFadeTickerState()
                }
                return
            }
            if (playbackState == Player.STATE_IDLE || playbackState == Player.STATE_ENDED) {
                mainHandler.removeCallbacks(fadeTickRunnable)
                pendingFadeInOnReady = false
                fadeStartMs = 0L
                player?.volume = userMasterVolume
            }
            if (playbackState != Player.STATE_ENDED) return
            val sleepTimerMode = NativePlaybackQueueStore.getSleepTimerMode()
            if (sleepTimerMode == "end-of-album" && NativePlaybackQueueStore.isAtQueueEnd()) {
                pauseForSleepTimer("end-of-album", 0L)
                return
            }
            val mode = NativePlaybackQueueStore.getPlayMode()
            if (mode == "loop-one") {
                player?.let { exo ->
                    exo.seekTo(0L)
                    exo.play()
                }
                return
            }
            if (NativePlaybackQueueStore.hasQueue()) {
                if (!advanceAndPlayNative(direction = 1, autoEnded = true)) {
                    player?.playWhenReady = false
                }
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            mainHandler.removeCallbacks(fadeTickRunnable)
            pendingFadeInOnReady = false
            fadeStartMs = 0L
            player?.volume = userMasterVolume
            if (serviceDestroyed || !NativePlaybackQueueStore.hasQueue()) return

            val current = NativePlaybackQueueStore.currentTrack()
            if (current == null || player?.currentMediaItem?.localConfiguration?.customCacheKey != "sw:${current.id}") return
            val recoverable = isRecoverablePlaybackError(error)
            if (NativePlaybackQueueStore.appInForeground) {
                player?.playWhenReady = false
                NativePlaybackQueueStore.notifyQueueStalled(
                    if (recoverable) "当前曲目播放失败，网络或音源暂不可用"
                    else "当前曲目播放失败，音频格式或解码异常"
                )
                return
            }
            // While the web view is suspended, only the native cloud resolver can refresh a stream.
            if (
                current.allowPlatformResolve &&
                isRecoverablePlaybackError(error) &&
                isNativelyReResolvable(current) &&
                markRetried(current.id)
            ) {
                retryCurrentTrackNative(current)
                return
            }

            player?.playWhenReady = false
            NativePlaybackQueueStore.notifyQueueStalled(CONSECUTIVE_STALL_MESSAGE)
        }
    }

    private inner class VinylForwardingPlayer(exoPlayer: ExoPlayer) : ForwardingPlayer(exoPlayer) {
        private val listenerProxies = IdentityHashMap<Player.Listener, Player.Listener>()

        private fun wrapPlayerListener(delegate: Player.Listener): Player.Listener {
            lateinit var proxy: Player.Listener
            proxy = Proxy.newProxyInstance(
                Player.Listener::class.java.classLoader,
                arrayOf(Player.Listener::class.java),
            ) { _, method, args ->
                when (method.name) {
                    "onAvailableCommandsChanged" -> {
                        delegate.onAvailableCommandsChanged(this@VinylForwardingPlayer.availableCommands)
                        null
                    }
                    "onEvents" -> {
                        val events = args?.getOrNull(1) as? Player.Events
                        if (events != null) {
                            delegate.onEvents(this@VinylForwardingPlayer, events)
                        }
                        null
                    }
                    "equals" -> {
                        val other = args?.getOrNull(0)
                        other === proxy || other === delegate
                    }
                    "hashCode" -> System.identityHashCode(delegate)
                    "toString" -> "VinylQueueListenerProxy($delegate)"
                    else -> {
                        try {
                            if (args == null) method.invoke(delegate) else method.invoke(delegate, *args)
                        } catch (ite: java.lang.reflect.InvocationTargetException) {
                            throw ite.targetException
                        }
                    }
                }
            } as Player.Listener
            return proxy
        }

        override fun addListener(listener: Player.Listener) {
            val proxy = listenerProxies.getOrPut(listener) { wrapPlayerListener(listener) }
            super.addListener(proxy)
        }

        override fun removeListener(listener: Player.Listener) {
            val proxy = listenerProxies.remove(listener) ?: listener
            super.removeListener(proxy)
        }

        fun notifyCommandsChanged() {
            val cmds = availableCommands
            for (listener in ArrayList(listenerProxies.keys)) {
                listener.onAvailableCommandsChanged(cmds)
            }
        }

        override fun getAvailableCommands(): Player.Commands {
            val base = super.getAvailableCommands()
            if (!NativePlaybackQueueStore.hasNavigationButtons()) {
                return base
            }
            return base.buildUpon()
                .add(Player.COMMAND_SEEK_TO_NEXT)
                .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                .build()
        }

        override fun isCommandAvailable(command: Int): Boolean {
            if (NativePlaybackQueueStore.hasNavigationButtons()) {
                when (command) {
                    Player.COMMAND_SEEK_TO_NEXT,
                    Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM,
                    Player.COMMAND_SEEK_TO_PREVIOUS,
                    Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM -> return true
                }
            }
            return super.isCommandAvailable(command)
        }

        override fun hasNextMediaItem(): Boolean =
            NativePlaybackQueueStore.hasNavigationButtons() || super.hasNextMediaItem()

        override fun hasPreviousMediaItem(): Boolean =
            NativePlaybackQueueStore.hasNavigationButtons() || super.hasPreviousMediaItem()

        @Suppress("OVERRIDE_DEPRECATION")
        override fun hasNext(): Boolean = hasNextMediaItem()

        @Suppress("OVERRIDE_DEPRECATION")
        override fun hasNextWindow(): Boolean = hasNextMediaItem()

        @Suppress("OVERRIDE_DEPRECATION")
        override fun hasPrevious(): Boolean = hasPreviousMediaItem()

        @Suppress("OVERRIDE_DEPRECATION")
        override fun hasPreviousWindow(): Boolean = hasPreviousMediaItem()

        override fun seekToNextMediaItem() {
            if (NativePlaybackQueueStore.hasQueue()) {
                advanceAndPlayNative(direction = 1, autoEnded = false)
            } else {
                super.seekToNextMediaItem()
            }
        }

        override fun seekToNext() {
            if (NativePlaybackQueueStore.hasQueue()) {
                advanceAndPlayNative(direction = 1, autoEnded = false)
            } else {
                super.seekToNext()
            }
        }

        @Suppress("OVERRIDE_DEPRECATION")
        override fun next() = seekToNextMediaItem()

        @Suppress("OVERRIDE_DEPRECATION")
        override fun seekToNextWindow() = seekToNextMediaItem()

        override fun seekToPreviousMediaItem() {
            if (NativePlaybackQueueStore.hasQueue()) {
                advanceAndPlayNative(direction = -1, autoEnded = false)
            } else {
                super.seekToPreviousMediaItem()
            }
        }

        override fun seekToPrevious() {
            if (NativePlaybackQueueStore.hasQueue()) {
                if (currentPosition > PREV_RESTART_THRESHOLD_MS) {
                    seekTo(0L)
                } else {
                    advanceAndPlayNative(direction = -1, autoEnded = false)
                }
            } else {
                super.seekToPrevious()
            }
        }

        @Suppress("OVERRIDE_DEPRECATION")
        override fun previous() = seekToPreviousMediaItem()

        @Suppress("OVERRIDE_DEPRECATION")
        override fun seekToPreviousWindow() = seekToPreviousMediaItem()
    }

    override fun onCreate() {
        super.onCreate()
        serviceDestroyed = false

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val renderers = object : DefaultRenderersFactory(this) {
            override fun buildAudioSink(
                context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean
            ): AudioSink = DefaultAudioSink.Builder(context)
                .setEnableFloatOutput(enableFloatOutput)
                .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
                .setAudioProcessors(arrayOf(TeeAudioProcessor(PlaybackSpectrum)))
                .build()
        }
        val exoPlayer = ExoPlayer.Builder(this, renderers)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .setWakeMode(C.WAKE_MODE_NETWORK)
            .build()

        exoPlayer.addListener(internalPlayerListener)
        applyLatestEffectsToPlayer(exoPlayer)
        val wrapped = VinylForwardingPlayer(exoPlayer)

        val sessionActivityIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val sessionActivityPendingIntent = PendingIntent.getActivity(
            this,
            0,
            sessionActivityIntent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        player = exoPlayer
        forwardingPlayer = wrapped
        mediaSession = MediaSession.Builder(this, wrapped)
            .setSessionActivity(sessionActivityPendingIntent)
            .setCallback(VinylSessionCallback())
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        val currentPlayer = player
        if (
            currentPlayer == null ||
            !currentPlayer.playWhenReady ||
            currentPlayer.mediaItemCount == 0 ||
            (currentPlayer.playbackState == Player.STATE_ENDED && !NativePlaybackQueueStore.hasQueue())
        ) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        serviceDestroyed = true
        transitionEpoch.incrementAndGet()
        mainHandler.removeCallbacks(fadeTickRunnable)
        mainHandler.removeCallbacks(sleepTimerRunnable)
        NativePlaybackQueueStore.clearSleepTimer()
        audioEffectsController.releaseAll()
        resolverExecutor.shutdownNow()
        player?.removeListener(internalPlayerListener)
        mediaSession?.run {
            player.release()
            release()
            mediaSession = null
        }
        forwardingPlayer = null
        player = null
        super.onDestroy()
    }

    private fun isTrustedController(controller: MediaSession.ControllerInfo): Boolean {
        return controller.uid == Process.myUid() && controller.packageName == packageName
    }

    private inner class VinylSessionCallback : MediaSession.Callback {
        override fun onConnect(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
        ): MediaSession.ConnectionResult {
            val sessionCommandsBuilder = MediaSession.ConnectionResult.DEFAULT_SESSION_COMMANDS
                .buildUpon()
            if (isTrustedController(controller)) {
                sessionCommandsBuilder.add(SessionCommand(ACTION_PLAY_TRACK, Bundle.EMPTY))
                sessionCommandsBuilder.add(SessionCommand(ACTION_SYNC_CONTEXT, Bundle.EMPTY))
                sessionCommandsBuilder.add(SessionCommand(ACTION_UPDATE_AUDIO_FX, Bundle.EMPTY))
                sessionCommandsBuilder.add(SessionCommand(ACTION_SET_VOLUME, Bundle.EMPTY))
                sessionCommandsBuilder.add(SessionCommand(ACTION_SET_SLEEP_TIMER, Bundle.EMPTY))
            }

            return MediaSession.ConnectionResult.AcceptedResultBuilder(session)
                .setAvailableSessionCommands(sessionCommandsBuilder.build())
                .setAvailablePlayerCommands(MediaSession.ConnectionResult.DEFAULT_PLAYER_COMMANDS)
                .build()
        }

        override fun onCustomCommand(
            session: MediaSession,
            controller: MediaSession.ControllerInfo,
            customCommand: SessionCommand,
            args: Bundle,
        ): ListenableFuture<SessionResult> {
            if (!isTrustedController(controller)) {
                return Futures.immediateFuture(
                    SessionResult(SessionError.ERROR_PERMISSION_DENIED),
                )
            }
            return when (customCommand.customAction) {
                ACTION_PLAY_TRACK -> {
                    val ok = handlePlayTrack(args)
                    Futures.immediateFuture(
                        SessionResult(if (ok) SessionResult.RESULT_SUCCESS else SessionError.ERROR_BAD_VALUE),
                    )
                }
                ACTION_SYNC_CONTEXT -> {
                    syncRepeatMode()
                    forwardingPlayer?.notifyCommandsChanged()
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_UPDATE_AUDIO_FX -> {
                    val bands = args.getIntArray(EXTRA_FX_EQ_BANDS) ?: intArrayOf(0, 0, 0, 0, 0)
                    val cfg = NativeAudioEffectsConfig(
                        eqBandsDb = bands,
                        spatialAudio = args.getBoolean(EXTRA_FX_SPATIAL, false),
                        concertHall = args.getBoolean(EXTRA_FX_HALL, false),
                        stereoReverb = args.getBoolean(EXTRA_FX_REVERB, false),
                        compressor = args.getBoolean(EXTRA_FX_COMPRESSOR, false),
                        volumeNormalize = args.getBoolean(EXTRA_FX_NORMALIZE, false),
                        crossfadeSec = args.getFloat(EXTRA_FX_CROSSFADE_SEC, 0f).coerceIn(0f, 8f),
                    )
                    NativeAudioEffectsController.latestConfig = cfg
                    player?.let { exo ->
                        applyLatestEffectsToPlayer(exo)
                    }
                    ensureFadeTickerState()
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_SET_VOLUME -> {
                    val vol = args.getFloat(EXTRA_VOLUME, 1f).coerceIn(0f, 1f)
                    userMasterVolume = vol
                    player?.volume = vol
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                ACTION_SET_SLEEP_TIMER -> {
                    val rawMode = args.getString(EXTRA_SLEEP_TIMER_MODE) ?: "off"
                    val endAtMs = args.getLong(EXTRA_SLEEP_TIMER_END_AT, 0L)
                    applySleepTimerConfig(rawMode, endAtMs)
                    Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
                }
                else -> super.onCustomCommand(session, controller, customCommand, args)
            }
        }
    }

    private fun applySleepTimerConfig(rawMode: String, endAtMs: Long) {
        val mode = when (rawMode) {
            "duration" -> if (endAtMs > 0L) "duration" else "off"
            "end-of-album" -> "end-of-album"
            else -> "off"
        }
        val previousMode = NativePlaybackQueueStore.getSleepTimerMode()
        val previousEndAtMs = NativePlaybackQueueStore.getSleepTimerEndAtMs()
        val expiredDurationCleared = previousMode == "duration" &&
            previousEndAtMs > 0L &&
            previousEndAtMs <= System.currentTimeMillis() &&
            mode != "duration"
        mainHandler.removeCallbacks(sleepTimerRunnable)
        // Any cancel/reset of a sleep timer must immediately undo the final-15s fade volume.
        if (userMasterVolume != 1f) {
            userMasterVolume = 1f
            player?.volume = 1f
        }
        NativePlaybackQueueStore.setSleepTimer(mode, if (mode == "duration") endAtMs else 0L)
        if (expiredDurationCleared) {
            // Foreground JS timer may clear an expired timer before sleepTimerRunnable runs:
            // still pause and invalidate any in-flight async advance so playback cannot resume.
            transitionEpoch.incrementAndGet()
            player?.pause()
            return
        }
        if (mode != "duration") return
        val remainMs = endAtMs - System.currentTimeMillis()
        if (remainMs <= 0L) {
            mainHandler.post(sleepTimerRunnable)
        } else {
            mainHandler.postDelayed(sleepTimerRunnable, remainMs)
        }
    }

    private fun pauseForSleepTimer(mode: String, endAtMs: Long) {
        if (serviceDestroyed) return
        mainHandler.removeCallbacks(sleepTimerRunnable)
        val currentMode = NativePlaybackQueueStore.getSleepTimerMode()
        if (mode == "duration") {
            if (currentMode != "duration") return
            if (NativePlaybackQueueStore.getSleepTimerEndAtMs() != endAtMs) return
        } else if (mode == "end-of-album") {
            if (currentMode != "end-of-album") return
        } else {
            return
        }
        // Invalidate any in-flight async track resolution so a pending background advance
        // cannot restart playback after the sleep timer has paused the player.
        transitionEpoch.incrementAndGet()
        userMasterVolume = 1f
        pendingFadeInOnReady = false
        fadeStartMs = 0L
        fadeDurationMs = 0L
        mainHandler.removeCallbacks(fadeTickRunnable)
        player?.volume = 1f
        player?.pause()
        NativePlaybackQueueStore.clearSleepTimer()
        NativePlaybackQueueStore.notifySleepTimerEnded(mode, if (mode == "duration") endAtMs else 0L)
    }

    private fun syncRepeatMode() {
        val exo = player ?: return
        val desired = if (NativePlaybackQueueStore.getPlayMode() == "loop-one") {
            Player.REPEAT_MODE_ONE
        } else {
            Player.REPEAT_MODE_OFF
        }
        if (exo.repeatMode != desired) {
            exo.repeatMode = desired
        }
    }

    private fun handlePlayTrack(args: Bundle): Boolean {
        val rawUrl = args.getString(EXTRA_URL)?.trim().orEmpty()
        if (rawUrl.isEmpty()) return false
        transitionEpoch.incrementAndGet()
        // A fresh foreground play resets the one-shot retry budget for all tracks.
        retriedTrackIds.clear()

        val trackId = args.getString(EXTRA_TRACK_ID)?.trim()
        NativePlaybackQueueStore.markCurrentPlayingByUrlOrId(trackId, rawUrl)

        val title = args.getString(EXTRA_TITLE).orEmpty().ifBlank { "未知曲目" }
        val artist = args.getString(EXTRA_ARTIST).orEmpty()
        val album = args.getString(EXTRA_ALBUM).orEmpty()
        val artwork = args.getString(EXTRA_ARTWORK)?.trim().orEmpty()
        val headersMap = sanitizeRequestHeaders(args.getBundle(EXTRA_HEADERS))

        return playResolvedStreamOnMain(title, artist, album, artwork, rawUrl, headersMap, trackId)
    }

    private fun playResolvedStreamOnMain(
        title: String,
        artist: String,
        album: String,
        artwork: String,
        rawUrl: String,
        headersMap: Map<String, String>,
        trackId: String? = null,
    ): Boolean {
        val exoPlayer = player ?: return false
        if (serviceDestroyed || rawUrl.isBlank()) return false

        val userAgent = headersMap.entries
            .firstOrNull { it.key.equals("user-agent", ignoreCase = true) }
            ?.value
            ?: DEFAULT_USER_AGENT
        val extraHeaders = headersMap.filterKeys { !it.equals("user-agent", ignoreCase = true) }

        val httpFactory = DefaultHttpDataSource.Factory()
            .setAllowCrossProtocolRedirects(true)
            .setConnectTimeoutMs(CONNECT_TIMEOUT_MS)
            .setReadTimeoutMs(READ_TIMEOUT_MS)
            .setUserAgent(userAgent)
            .setDefaultRequestProperties(extraHeaders)

        val lowerUrl = rawUrl.lowercase()
        val upstreamFactory = if (lowerUrl.startsWith("http://") || lowerUrl.startsWith("https://")) {
            try {
                CacheDataSource.Factory()
                    .setCache(AudioCacheManager.getCache(this))
                    .setUpstreamDataSourceFactory(httpFactory)
                    .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
            } catch (_: Exception) {
                httpFactory
            }
        } else {
            httpFactory
        }

        val dataSourceFactory = DefaultDataSource.Factory(this, upstreamFactory)

        val metadataBuilder = MediaMetadata.Builder()
            .setTitle(title.ifBlank { "未知曲目" })
            .setArtist(artist)
            .setAlbumTitle(album)

        val localArtworkBytes = loadCapacitorArtworkBytes(artwork)
        if (localArtworkBytes != null) {
            metadataBuilder.setArtworkData(localArtworkBytes, MediaMetadata.PICTURE_TYPE_FRONT_COVER)
        } else if (isSupportedArtworkUri(artwork)) {
            metadataBuilder.setArtworkUri(Uri.parse(artwork))
        }

        val mediaUri = Uri.parse(rawUrl)
        val itemBuilder = MediaItem.Builder()
            .setMediaId(rawUrl)
            .setUri(mediaUri)
            .setMediaMetadata(metadataBuilder.build())

        if (!trackId.isNullOrBlank()) {
            itemBuilder.setCustomCacheKey("sw:$trackId")
        }

        inferStreamingMimeType(mediaUri)?.let { mimeType ->
            itemBuilder.setMimeType(mimeType)
        }

        val mediaItem = itemBuilder.build()
        val mediaSource = DefaultMediaSourceFactory(dataSourceFactory)
            .createMediaSource(mediaItem)

        syncRepeatMode()
        mainHandler.removeCallbacks(fadeTickRunnable)
        // Never leave ExoPlayer muted during buffering; fade begins strictly once STATE_READY + isPlaying
        exoPlayer.volume = userMasterVolume
        val crossfadeSec = audioEffectsController.getCrossfadeSec()
        pendingFadeInOnReady = crossfadeSec > 0f
        fadeStartMs = 0L
        fadeDurationMs = if (crossfadeSec > 0f) (crossfadeSec * 1000f).toLong() else 0L
        exoPlayer.setMediaSource(mediaSource)
        exoPlayer.prepare()
        exoPlayer.play()
        forwardingPlayer?.notifyCommandsChanged()
        return true
    }

    private fun ensureFadeTickerState() {
        mainHandler.removeCallbacks(fadeTickRunnable)
        val crossfadeSec = audioEffectsController.getCrossfadeSec()
        if (crossfadeSec <= 0f) {
            pendingFadeInOnReady = false
            fadeStartMs = 0L
            fadeDurationMs = 0L
            player?.volume = userMasterVolume
            return
        }
        fadeDurationMs = (crossfadeSec * 1000f).toLong()
        if (player?.isPlaying == true) {
            mainHandler.post(fadeTickRunnable)
        }
    }

    private fun isNativelyReResolvable(track: NativeQueueTrack): Boolean =
        track.platform.lowercase() in NATIVE_RESOLVABLE_PLATFORMS

    private fun isRecoverablePlaybackError(error: PlaybackException): Boolean =
        isRecoverableErrorCode(error.errorCode)

    private fun markRetried(trackId: String): Boolean {
        if (!retriedTrackIds.add(trackId)) return false
        while (retriedTrackIds.size > MAX_RETRY_TRACKS) {
            val iterator = retriedTrackIds.iterator()
            if (iterator.hasNext()) {
                iterator.next()
                iterator.remove()
            }
        }
        return true
    }

    private fun acquireBgWakeLock(): PowerManager.WakeLock? = try {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
        pm?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sharkwave:bg-advance")?.apply {
            setReferenceCounted(false)
            acquire(BG_ADVANCE_WAKELOCK_MS)
        }
    } catch (_: Exception) {
        null
    }

    private fun releaseBgWakeLock(wakeLock: PowerManager.WakeLock?) {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock.release()
            }
        } catch (_: Exception) {
            // Ignore wakeLock release errors
        }
    }

    private fun retryCurrentTrackNative(track: NativeQueueTrack) {
        val index = NativePlaybackQueueStore.getCurrentIndex()
        val resumeMs = player?.currentPosition?.coerceAtLeast(0L) ?: 0L
        val epoch = transitionEpoch.incrementAndGet()
        val quality = NativePlaybackQueueStore.getQuality()
        val contextVersion = NativePlaybackQueueStore.getContextVersion()
        val deadlineMs = System.currentTimeMillis() + BG_RESOLVE_BUDGET_MS
        val wakeLock = acquireBgWakeLock()

        resolverExecutor.execute {
            try {
                // Never fall back to the same direct URL that just failed: disable the
                // existing-url fallback so the retry only replays a fresh resolution.
                val resolved = NativeTrackResolver.resolve(
                    track,
                    quality,
                    deadlineMs,
                    allowDirectUrlFallback = false,
                )
                if (serviceDestroyed || transitionEpoch.get() != epoch) return@execute
                if (resolved != null && System.currentTimeMillis() <= deadlineMs) {
                    mainHandler.post {
                        // Guard against user pause, queue/account/quality change, and
                        // sleep-timer expiry while the re-resolution was in flight.
                        if (serviceDestroyed || transitionEpoch.get() != epoch) return@post
                        if (NativePlaybackQueueStore.getContextVersion() != contextVersion) return@post
                        if (NativePlaybackQueueStore.currentTrack()?.id != track.id) return@post
                        if (player?.playWhenReady != true) return@post

                        NativePlaybackQueueStore.commitActiveTrack(
                            index,
                            resolved.url,
                            resolved.headers,
                            resolved.expiresAtMs,
                        )
                        playResolvedStreamOnMain(
                            title = track.title,
                            artist = track.artist,
                            album = track.album,
                            artwork = track.artwork,
                            rawUrl = resolved.url,
                            headersMap = resolved.headers,
                            trackId = track.id,
                        )
                        if (resumeMs > 0L) {
                            player?.seekTo(resumeMs)
                        }
                    }
                } else {
                    mainHandler.post {
                        // Reuse the same validity gates as the success branch so a pause
                        // or context change during the failed re-resolve cannot skip.
                        if (serviceDestroyed || transitionEpoch.get() != epoch) return@post
                        if (NativePlaybackQueueStore.getContextVersion() != contextVersion) return@post
                        if (NativePlaybackQueueStore.currentTrack()?.id != track.id) return@post
                        if (player?.playWhenReady != true) return@post
                        player?.playWhenReady = false
                        NativePlaybackQueueStore.notifyQueueStalled(CONSECUTIVE_STALL_MESSAGE)
                    }
                }
            } finally {
                releaseBgWakeLock(wakeLock)
            }
        }
    }

    private fun advanceAndPlayNative(direction: Int, autoEnded: Boolean): Boolean {
        val epoch = transitionEpoch.incrementAndGet()
        val candidates = NativePlaybackQueueStore.computeTargetIndices(
            direction = direction,
            autoEnded = autoEnded,
            maxCandidates = 1,
        )
        if (candidates.isEmpty()) return false

        val quality = NativePlaybackQueueStore.getQuality()
        // Total time budget across all candidates so a slow source cannot occupy the
        // single-threaded resolver past the background-advance wake lock window.
        val contextVersion = NativePlaybackQueueStore.getContextVersion()
        val deadlineMs = System.currentTimeMillis() + BG_RESOLVE_BUDGET_MS
        val wasPlayingAtStart = player?.playWhenReady == true
        val wakeLock = acquireBgWakeLock()

        resolverExecutor.execute {
            var timedOut = false
            try {
                for (idx in candidates) {
                    if (serviceDestroyed || transitionEpoch.get() != epoch) return@execute
                    if (System.currentTimeMillis() > deadlineMs) {
                        timedOut = true
                        break
                    }
                    val track = NativePlaybackQueueStore.trackAt(idx) ?: continue
                    val resolved = NativeTrackResolver.resolve(track, quality, deadlineMs)
                    // Post-return validation: re-check epoch + deadline after the await.
                    if (serviceDestroyed || transitionEpoch.get() != epoch) return@execute
                    if (System.currentTimeMillis() > deadlineMs) {
                        timedOut = true
                        break
                    }
                    if (resolved == null) continue

                    mainHandler.post {
                        if (serviceDestroyed || transitionEpoch.get() != epoch) return@post
                        if (System.currentTimeMillis() > deadlineMs) {
                            NativePlaybackQueueStore.notifyQueueStalled("后台解析超时，请打开应用或检查网络")
                            return@post
                        }
                        // Re-verify pause, queue context and index before committing so a
                        // user pause or a switch during the async resolution wins. Manual
                        // next/prev initiated while paused must still commit.
                        if (!shouldCommitAdvance(autoEnded, wasPlayingAtStart, player?.playWhenReady == true)) {
                            return@post
                        }
                        if (NativePlaybackQueueStore.getContextVersion() != contextVersion) return@post
                        if (NativePlaybackQueueStore.trackAt(idx)?.id != track.id) return@post

                        NativePlaybackQueueStore.commitActiveTrack(
                            idx,
                            resolved.url,
                            resolved.headers,
                            resolved.expiresAtMs,
                        )
                        playResolvedStreamOnMain(
                            title = track.title,
                            artist = track.artist,
                            album = track.album,
                            artwork = track.artwork,
                            rawUrl = resolved.url,
                            headersMap = resolved.headers,
                            trackId = track.id,
                        )
                    }
                    return@execute
                }
                if (!serviceDestroyed && transitionEpoch.get() == epoch) {
                    mainHandler.post {
                        if (!serviceDestroyed && transitionEpoch.get() == epoch) {
                            NativePlaybackQueueStore.notifyQueueStalled(
                                if (timedOut) "后台解析超时，请打开应用或检查网络"
                                else "后台未能获取到可播放音频流"
                            )
                        }
                    }
                }
            } finally {
                releaseBgWakeLock(wakeLock)
            }
        }
        return true
    }

    private fun sanitizeRequestHeaders(bundle: Bundle?): Map<String, String> {
        if (bundle == null) return emptyMap()
        val cleaned = LinkedHashMap<String, String>()
        for (rawKey in bundle.keySet()) {
            val key = rawKey?.trim().orEmpty()
            if (key.isEmpty() || !ALLOWED_HEADERS.contains(key.lowercase())) {
                continue
            }
            val rawValue = bundle.getString(rawKey) ?: continue
            val value = rawValue
                .replace(CRLF_REGEX, " ")
                .replace(NON_ASCII_REGEX, "")
                .trim()
            if (value.isNotEmpty()) {
                cleaned[key] = value
            }
        }
        return cleaned
    }

    private fun inferStreamingMimeType(uri: Uri): String? {
        val path = uri.path?.lowercase().orEmpty()
        return when {
            path.endsWith(".m3u8") -> MimeTypes.APPLICATION_M3U8
            path.endsWith(".mpd") -> MimeTypes.APPLICATION_MPD
            else -> null
        }
    }

    private fun loadCapacitorArtworkBytes(raw: String): ByteArray? {
        if (raw.isEmpty()) return null
        return try {
            val uri = Uri.parse(raw)
            val path = uri.path ?: return null
            if (!path.startsWith(Bridge.CAPACITOR_FILE_START)) return null
            val filePath = path.removePrefix(Bridge.CAPACITOR_FILE_START)
            if (filePath.isBlank()) return null
            val allowedDir = File(cacheDir, ARTWORK_CACHE_DIR).canonicalFile
            val allowedPrefix = allowedDir.path.let {
                if (it.endsWith(File.separator)) it else it + File.separator
            }
            val targetFile = File(filePath).canonicalFile
            if (!targetFile.path.startsWith(allowedPrefix)) return null
            if (!targetFile.isFile || !targetFile.canRead()) return null
            if (targetFile.length() !in 1L..MAX_ARTWORK_BYTES) return null
            targetFile.readBytes()
        } catch (_: Exception) {
            null
        }
    }

    private fun isSupportedArtworkUri(raw: String): Boolean {
        if (raw.isEmpty()) return false
        val uri = try {
            Uri.parse(raw)
        } catch (_: Exception) {
            return false
        }
        val path = uri.path.orEmpty()
        if (path.startsWith(Bridge.CAPACITOR_FILE_START)) return false
        val lower = raw.lowercase()
        return lower.startsWith("http://") ||
            lower.startsWith("https://") ||
            lower.startsWith("content://")
    }

    companion object {
        const val ACTION_PLAY_TRACK = "com.sonra.app.ACTION_PLAY_TRACK"
        const val ACTION_SYNC_CONTEXT = "com.sonra.app.ACTION_SYNC_CONTEXT"
        const val ACTION_UPDATE_AUDIO_FX = "com.sonra.app.ACTION_UPDATE_AUDIO_FX"
        const val ACTION_SET_VOLUME = "com.sonra.app.ACTION_SET_VOLUME"
        const val ACTION_SET_SLEEP_TIMER = "com.sonra.app.ACTION_SET_SLEEP_TIMER"
        const val EXTRA_VOLUME = "volume"
        const val EXTRA_SLEEP_TIMER_MODE = "mode"
        const val EXTRA_SLEEP_TIMER_END_AT = "endAt"
        const val EXTRA_FX_EQ_BANDS = "eqBands"
        const val EXTRA_FX_SPATIAL = "spatialAudio"
        const val EXTRA_FX_HALL = "concertHall"
        const val EXTRA_FX_REVERB = "stereoReverb"
        const val EXTRA_FX_COMPRESSOR = "compressor"
        const val EXTRA_FX_NORMALIZE = "volumeNormalize"
        const val EXTRA_FX_CROSSFADE_SEC = "crossfadeSec"
        const val EXTRA_TRACK_ID = "trackId"
        const val EXTRA_URL = "url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_ARTIST = "artist"
        const val EXTRA_ALBUM = "album"
        const val EXTRA_ARTWORK = "artwork"
        const val EXTRA_HEADERS = "headers"

        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 20_000
        private const val PREV_RESTART_THRESHOLD_MS = 3_500L
        private const val BG_ADVANCE_WAKELOCK_MS = 20_000L
        private const val BG_RESOLVE_BUDGET_MS = 18_000L
        private const val MAX_RETRY_TRACKS = 64
        private const val FADE_TICK_MS = 64L
        private const val DEFAULT_USER_AGENT = "SharkWave/1.0 Android"
        private const val ARTWORK_CACHE_DIR = "vinyl_artwork"
        private const val MAX_ARTWORK_BYTES = 2L * 1024L * 1024L

        private val NATIVE_RESOLVABLE_PLATFORMS = setOf("netease", "qq", "kugou")

        private val ALLOWED_HEADERS = setOf(
            "referer",
            "user-agent",
            "cookie",
            "origin",
            "authorization",
        )
        private val CRLF_REGEX = Regex("[\\r\\n]+")
        private val NON_ASCII_REGEX = Regex("[^\\x20-\\x7E]")
    }
}
