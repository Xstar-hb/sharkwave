package com.sonra.app

import android.content.Context
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import java.io.File

@OptIn(UnstableApi::class)
object AudioCacheManager {
    private const val PREFS_NAME = "sharkwave_cache_prefs"
    private const val KEY_LIMIT_MB = "cache_limit_mb"
    private const val DEFAULT_LIMIT_MB = 1024L
    private const val CACHE_DIR_NAME = "audio_media_cache"
    private const val MB_BYTES = 1024L * 1024L

    @Volatile
    private var simpleCache: SimpleCache? = null
    @Volatile
    private var dbProvider: StandaloneDatabaseProvider? = null
    private val lock = Any()

    data class CacheStats(
        val usedBytes: Long,
        val limitBytes: Long,
        val fileCount: Int,
    )

    fun getLimitMb(context: Context): Long {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return prefs.getLong(KEY_LIMIT_MB, DEFAULT_LIMIT_MB).coerceIn(128L, 4096L)
    }

    fun getCache(context: Context): SimpleCache {
        synchronized(lock) {
            val existing = simpleCache
            if (existing != null) {
                return existing
            }
            val appCtx = context.applicationContext
            val dir = File(appCtx.cacheDir, CACHE_DIR_NAME).apply { mkdirs() }
            val limitBytes = getLimitMb(appCtx) * MB_BYTES
            val provider = dbProvider ?: StandaloneDatabaseProvider(appCtx).also { dbProvider = it }
            val cache = SimpleCache(dir, LeastRecentlyUsedCacheEvictor(limitBytes), provider)
            simpleCache = cache
            return cache
        }
    }

    fun setLimitMb(context: Context, limitMb: Long): Long {
        val clamped = limitMb.coerceIn(128L, 4096L)
        val appCtx = context.applicationContext
        appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putLong(KEY_LIMIT_MB, clamped)
            .apply()
        return clamped * MB_BYTES
    }

    fun getStats(context: Context): CacheStats {
        val appCtx = context.applicationContext
        val dir = File(appCtx.cacheDir, CACHE_DIR_NAME)
        var used = 0L
        var count = 0
        if (dir.isDirectory) {
            dir.walkTopDown().forEach { f ->
                if (f.isFile && !f.name.endsWith(".uid")) {
                    used += f.length()
                    count += 1
                }
            }
        }
        return CacheStats(
            usedBytes = used,
            limitBytes = getLimitMb(appCtx) * MB_BYTES,
            fileCount = count,
        )
    }

    fun clear(context: Context): Boolean {
        synchronized(lock) {
            val appCtx = context.applicationContext
            return try {
                val active = simpleCache
                if (active != null) {
                    val keys = ArrayList(active.keys)
                    for (key in keys) {
                        active.removeResource(key)
                    }
                    true
                } else {
                    val dir = File(appCtx.cacheDir, CACHE_DIR_NAME)
                    if (dir.isDirectory) {
                        dir.deleteRecursively()
                    } else {
                        true
                    }
                }
            } catch (_: Exception) {
                false
            }
        }
    }
}
