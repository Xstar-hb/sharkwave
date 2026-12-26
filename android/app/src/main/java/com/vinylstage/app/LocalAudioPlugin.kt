package com.vinylstage.app

import android.Manifest
import android.content.ContentUris
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import com.getcapacitor.Bridge
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors

@CapacitorPlugin(
    name = "LocalAudio",
    permissions = [
        Permission(
            alias = "mediaAudio",
            strings = [Manifest.permission.READ_MEDIA_AUDIO],
        ),
        Permission(
            alias = "externalStorage",
            strings = [Manifest.permission.READ_EXTERNAL_STORAGE],
        ),
    ],
)
class LocalAudioPlugin : Plugin() {

    private val scanExecutor = Executors.newSingleThreadExecutor()

    @PluginMethod
    fun scanMediaStore(call: PluginCall) {
        val alias = requiredPermissionAlias()
        if (getPermissionState(alias) != PermissionState.GRANTED) {
            requestPermissionForAlias(alias, call, "onAudioPermissionResult")
            return
        }
        runScan(call)
    }

    @PermissionCallback
    private fun onAudioPermissionResult(call: PluginCall) {
        val alias = requiredPermissionAlias()
        if (getPermissionState(alias) != PermissionState.GRANTED) {
            val result = JSObject()
            result.put("tracks", JSArray())
            result.put("granted", false)
            call.resolve(result)
            return
        }
        runScan(call)
    }

    override fun handleOnDestroy() {
        scanExecutor.shutdownNow()
        super.handleOnDestroy()
    }

    private fun requiredPermissionAlias(): String {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            "mediaAudio"
        } else {
            "externalStorage"
        }
    }

    private fun runScan(call: PluginCall) {
        scanExecutor.execute {
            try {
                val tracks = queryAudioTracks()
                val result = JSObject()
                result.put("tracks", tracks)
                result.put("granted", true)
                call.resolve(result)
            } catch (err: Exception) {
                call.reject(err.message ?: "Failed to scan MediaStore audio")
            }
        }
    }

    @Suppress("DEPRECATION")
    private fun queryAudioTracks(): JSArray {
        val tracks = JSArray()
        val resolver = context.contentResolver
        val artworkDir = File(context.cacheDir, ARTWORK_CACHE_DIR).apply {
            if (!exists()) {
                mkdirs()
            }
        }

        val projection = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.DATA,
        )
        val selection = "${MediaStore.Audio.Media.IS_MUSIC} != 0 AND ${MediaStore.Audio.Media.DURATION} >= $MIN_DURATION_MS"
        val sortOrder = "${MediaStore.Audio.Media.TITLE} COLLATE NOCASE ASC"

        resolver.query(
            MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
            projection,
            selection,
            null,
            sortOrder,
        )?.use { cursor ->
            val idIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
            val titleIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
            val artistIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
            val albumIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
            val durationIdx = cursor.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
            val dataIdx = cursor.getColumnIndex(MediaStore.Audio.Media.DATA)

            while (cursor.moveToNext()) {
                val id = cursor.getLong(idIdx)
                val contentUri = ContentUris.withAppendedId(
                    MediaStore.Audio.Media.EXTERNAL_CONTENT_URI,
                    id,
                )
                val filePath = if (dataIdx >= 0) cursor.getString(dataIdx) else null

                var title = cursor.getString(titleIdx).orEmpty().trim()
                var artist = cursor.getString(artistIdx).orEmpty().trim()
                var album = cursor.getString(albumIdx).orEmpty().trim()
                var durationMs = cursor.getLong(durationIdx)

                val retrieverMeta = extractMetadataAndArtwork(contentUri, id, artworkDir, title, artist, album, durationMs)
                title = retrieverMeta.title
                artist = retrieverMeta.artist
                album = retrieverMeta.album
                durationMs = retrieverMeta.durationMs

                val item = JSObject()
                    .put("id", "local-$id")
                    .put("title", title.ifBlank { "未知曲目" })
                    .put("artist", normalizeUnknown(artist, "未知艺人"))
                    .put("album", normalizeUnknown(album, "本地专辑"))
                    .put("artwork", retrieverMeta.artworkUrl)
                    .put("duration", (durationMs.coerceAtLeast(0L)) / 1000.0)
                    .put("platform", "local")
                    .put("url", contentUri.toString())
                    .put("localUri", contentUri.toString())
                    .put("dominantColor", "#3a4654")

                val sidecarLrc = readSidecarLrc(filePath)
                if (!sidecarLrc.isNullOrBlank()) {
                    item.put("rawLrc", sidecarLrc)
                }

                tracks.put(item)
            }
        }

        return tracks
    }

    private data class TrackMetaResult(
        val title: String,
        val artist: String,
        val album: String,
        val durationMs: Long,
        val artworkUrl: String,
    )

    private fun extractMetadataAndArtwork(
        contentUri: Uri,
        id: Long,
        artworkDir: File,
        initialTitle: String,
        initialArtist: String,
        initialAlbum: String,
        initialDurationMs: Long,
    ): TrackMetaResult {
        var title = initialTitle
        var artist = initialArtist
        var album = initialAlbum
        var durationMs = initialDurationMs

        val cachedArtFile = File(artworkDir, "$id.jpg")
        val needsArt = !cachedArtFile.exists()
        val needsTextMeta = title.isBlank() ||
            artist.isBlank() ||
            album.isBlank() ||
            durationMs <= 0L

        if (needsArt || needsTextMeta) {
            val retriever = MediaMetadataRetriever()
            try {
                retriever.setDataSource(context, contentUri)
                if (title.isBlank()) {
                    title = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE).orEmpty().trim()
                }
                if (artist.isBlank()) {
                    artist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST).orEmpty().trim()
                }
                if (album.isBlank()) {
                    album = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM).orEmpty().trim()
                }
                if (durationMs <= 0L) {
                    durationMs = retriever
                        .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                        ?.toLongOrNull()
                        ?: 0L
                }
                if (needsArt) {
                    val embedded = retriever.embeddedPicture
                    if (embedded != null && embedded.isNotEmpty()) {
                        saveThumbnailJpeg(embedded, cachedArtFile)
                    }
                }
            } catch (_: Exception) {
                // Scoped storage or unsupported container; keep MediaStore fallback metadata.
            } finally {
                try {
                    retriever.release()
                } catch (_: Exception) {
                    // Ignore release failure.
                }
            }
        }

        val artworkUrl = if (cachedArtFile.exists() && cachedArtFile.length() > 0L) {
            toCapacitorFileUrl(cachedArtFile)
        } else {
            ""
        }

        return TrackMetaResult(
            title = title,
            artist = artist,
            album = album,
            durationMs = durationMs,
            artworkUrl = artworkUrl,
        )
    }

    private fun saveThumbnailJpeg(rawBytes: ByteArray, dest: File) {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, bounds)
        var sampleSize = 1
        val maxDim = maxOf(bounds.outWidth, bounds.outHeight)
        if (maxDim <= 0) {
            return
        }
        while (maxDim / sampleSize > ARTWORK_MAX_PX * 2) {
            sampleSize *= 2
        }

        val decodeOpts = BitmapFactory.Options().apply { inSampleSize = sampleSize }
        val decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.size, decodeOpts) ?: return
        try {
            val scaled = if (maxOf(decoded.width, decoded.height) > ARTWORK_MAX_PX) {
                val ratio = ARTWORK_MAX_PX.toFloat() / maxOf(decoded.width, decoded.height).toFloat()
                val w = (decoded.width * ratio).toInt().coerceAtLeast(1)
                val h = (decoded.height * ratio).toInt().coerceAtLeast(1)
                Bitmap.createScaledBitmap(decoded, w, h, true)
            } else {
                decoded
            }
            FileOutputStream(dest).use { out ->
                scaled.compress(Bitmap.CompressFormat.JPEG, ARTWORK_JPEG_QUALITY, out)
            }
            if (scaled !== decoded) {
                scaled.recycle()
            }
        } finally {
            decoded.recycle()
        }
    }

    private fun toCapacitorFileUrl(file: File): String {
        val activeBridge = bridge ?: return ""
        return "${activeBridge.scheme}://${activeBridge.host}${Bridge.CAPACITOR_FILE_START}${file.absolutePath}"
    }

    private fun readSidecarLrc(audioPath: String?): String? {
        if (audioPath.isNullOrBlank()) {
            return null
        }
        return try {
            val dotIdx = audioPath.lastIndexOf('.')
            val basePath = if (dotIdx > audioPath.lastIndexOf('/')) {
                audioPath.substring(0, dotIdx)
            } else {
                audioPath
            }
            val lowerFile = File("$basePath.lrc")
            val upperFile = File("$basePath.LRC")
            val target = when {
                lowerFile.exists() && lowerFile.canRead() -> lowerFile
                upperFile.exists() && upperFile.canRead() -> upperFile
                else -> null
            } ?: return null

            if (target.length() in 1L..MAX_LRC_BYTES) {
                target.readText(Charsets.UTF_8)
            } else {
                null
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun normalizeUnknown(raw: String, fallback: String): String {
        return if (raw.isBlank() || raw.equals("<unknown>", ignoreCase = true)) {
            fallback
        } else {
            raw
        }
    }

    companion object {
        private const val ARTWORK_CACHE_DIR = "vinyl_artwork"
        private const val ARTWORK_MAX_PX = 320
        private const val ARTWORK_JPEG_QUALITY = 82
        private const val MIN_DURATION_MS = 5_000L
        private const val MAX_LRC_BYTES = 256L * 1024L
    }
}
