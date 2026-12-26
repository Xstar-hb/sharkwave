package com.vinylstage.app

import android.app.PendingIntent
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Process
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.DefaultHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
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

@OptIn(UnstableApi::class)
class VinylMediaService : MediaSessionService() {

    private var player: ExoPlayer? = null
    private var mediaSession: MediaSession? = null

    override fun onCreate() {
        super.onCreate()

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        val exoPlayer = ExoPlayer.Builder(this)
            .setAudioAttributes(audioAttributes, true)
            .setHandleAudioBecomingNoisy(true)
            .build()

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
        mediaSession = MediaSession.Builder(this, exoPlayer)
            .setSessionActivity(sessionActivityPendingIntent)
            .setCallback(VinylSessionCallback())
            .build()
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? {
        return mediaSession
    }

    override fun onTaskRemoved(rootIntent: android.content.Intent?) {
        val currentPlayer = player
        if (
            currentPlayer == null ||
            !currentPlayer.playWhenReady ||
            currentPlayer.mediaItemCount == 0 ||
            currentPlayer.playbackState == Player.STATE_ENDED
        ) {
            stopSelf()
        }
    }

    override fun onDestroy() {
        mediaSession?.run {
            player.release()
            release()
            mediaSession = null
        }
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
            if (customCommand.customAction == ACTION_PLAY_TRACK) {
                if (!isTrustedController(controller)) {
                    return Futures.immediateFuture(
                        SessionResult(SessionError.ERROR_PERMISSION_DENIED),
                    )
                }
                val ok = handlePlayTrack(args)
                val code = if (ok) {
                    SessionResult.RESULT_SUCCESS
                } else {
                    SessionError.ERROR_BAD_VALUE
                }
                return Futures.immediateFuture(SessionResult(code))
            }
            return super.onCustomCommand(session, controller, customCommand, args)
        }
    }

    private fun handlePlayTrack(args: Bundle): Boolean {
        val rawUrl = args.getString(EXTRA_URL)?.trim().orEmpty()
        val exoPlayer = player ?: return false
        if (rawUrl.isEmpty()) {
            return false
        }

        val title = args.getString(EXTRA_TITLE).orEmpty().ifBlank { "未知曲目" }
        val artist = args.getString(EXTRA_ARTIST).orEmpty()
        val album = args.getString(EXTRA_ALBUM).orEmpty()
        val artwork = args.getString(EXTRA_ARTWORK)?.trim().orEmpty()
        val headersBundle = args.getBundle(EXTRA_HEADERS)

        val headersMap = sanitizeRequestHeaders(headersBundle)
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

        val dataSourceFactory = DefaultDataSource.Factory(this, httpFactory)

        val metadataBuilder = MediaMetadata.Builder()
            .setTitle(title)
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

        inferStreamingMimeType(mediaUri)?.let { mimeType ->
            itemBuilder.setMimeType(mimeType)
        }

        val mediaItem = itemBuilder.build()
        val mediaSource = DefaultMediaSourceFactory(dataSourceFactory)
            .createMediaSource(mediaItem)

        exoPlayer.setMediaSource(mediaSource)
        exoPlayer.prepare()
        exoPlayer.play()
        return true
    }

    private fun sanitizeRequestHeaders(bundle: Bundle?): Map<String, String> {
        if (bundle == null) {
            return emptyMap()
        }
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
        if (raw.isEmpty()) {
            return null
        }
        return try {
            val uri = Uri.parse(raw)
            val path = uri.path ?: return null
            if (!path.startsWith(Bridge.CAPACITOR_FILE_START)) {
                return null
            }
            val filePath = path.removePrefix(Bridge.CAPACITOR_FILE_START)
            if (filePath.isBlank()) {
                return null
            }
            val allowedDir = File(cacheDir, ARTWORK_CACHE_DIR).canonicalFile
            val allowedPrefix = allowedDir.path.let {
                if (it.endsWith(File.separator)) it else it + File.separator
            }
            val targetFile = File(filePath).canonicalFile
            if (!targetFile.path.startsWith(allowedPrefix)) {
                return null
            }
            if (!targetFile.isFile || !targetFile.canRead()) {
                return null
            }
            if (targetFile.length() !in 1L..MAX_ARTWORK_BYTES) {
                return null
            }
            targetFile.readBytes()
        } catch (_: Exception) {
            null
        }
    }

    private fun isSupportedArtworkUri(raw: String): Boolean {
        if (raw.isEmpty()) {
            return false
        }
        val uri = try {
            Uri.parse(raw)
        } catch (_: Exception) {
            return false
        }
        val path = uri.path.orEmpty()
        if (path.startsWith(Bridge.CAPACITOR_FILE_START)) {
            return false
        }
        val lower = raw.lowercase()
        return lower.startsWith("http://") ||
            lower.startsWith("https://") ||
            lower.startsWith("content://")
    }

    companion object {
        const val ACTION_PLAY_TRACK = "com.vinylstage.app.ACTION_PLAY_TRACK"
        const val EXTRA_URL = "url"
        const val EXTRA_TITLE = "title"
        const val EXTRA_ARTIST = "artist"
        const val EXTRA_ALBUM = "album"
        const val EXTRA_ARTWORK = "artwork"
        const val EXTRA_HEADERS = "headers"

        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 20_000
        private const val DEFAULT_USER_AGENT = "VinylStage/1.0 Android"
        private const val ARTWORK_CACHE_DIR = "vinyl_artwork"
        private const val MAX_ARTWORK_BYTES = 2L * 1024L * 1024L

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
