package com.sonra.app

import kotlin.random.Random

data class NativeQueueTrack(
    val id: String,
    val title: String,
    val artist: String,
    val album: String,
    val artwork: String,
    val durationSec: Double,
    val platform: String,
    val directUrl: String,
    val songmid: String,
    val hash: String,
    val headers: Map<String, String>,
)

data class NativeQueueSnapshot(
    val tracks: List<NativeQueueTrack>,
    val currentIndex: Int,
    val playMode: String,
    val quality: String,
    val sleepTimerMode: String = "off",
    val sleepTimerEndAtMs: Long = 0L,
)

object NativePlaybackQueueStore {
    const val MAX_PLAY_HISTORY = 50

    interface Listener {
        fun onTrackChanged(track: NativeQueueTrack, index: Int)
        fun onQueueStalled(message: String)
        fun onSleepTimerEnded(mode: String, endAtMs: Long) {}
    }

    private val lock = Any()
    private var tracks: List<NativeQueueTrack> = emptyList()
    private var currentIndex: Int = -1
    private var playMode: String = "sequence"
    private var quality: String = "high"
    private var cookies: Map<String, String> = emptyMap()
    private var sleepTimerMode: String = "off"
    private var sleepTimerEndAtMs: Long = 0L
    private var playHistory: MutableList<Int> = mutableListOf()
    private var historyCursor: Int = -1
    private var pendingBackTargets: List<Pair<Int, Int>> = emptyList()
    private val listeners = LinkedHashSet<Listener>()

    fun addListener(listener: Listener) {
        synchronized(lock) {
            listeners.add(listener)
        }
    }

    fun removeListener(listener: Listener) {
        synchronized(lock) {
            listeners.remove(listener)
        }
    }

    private fun resetHistoryLocked() {
        playHistory.clear()
        historyCursor = -1
        pendingBackTargets = emptyList()
    }

    private fun trimHistoryLocked() {
        while (playHistory.size > MAX_PLAY_HISTORY) {
            playHistory.removeAt(0)
            if (historyCursor >= 0) {
                historyCursor -= 1
            }
        }
    }

    private fun recordPlayLocked(index: Int, previousIndex: Int) {
        if (index !in tracks.indices) return
        if (historyCursor !in playHistory.indices || playHistory[historyCursor] != previousIndex) {
            playHistory.clear()
            historyCursor = -1
            if (previousIndex in tracks.indices && previousIndex != index) {
                playHistory.add(previousIndex)
                historyCursor = 0
            }
        } else {
            while (playHistory.size > historyCursor + 1) {
                playHistory.removeAt(playHistory.lastIndex)
            }
        }
        if (playHistory.isEmpty()) {
            playHistory.add(index)
            historyCursor = 0
        } else if (playHistory[historyCursor] != index) {
            playHistory.add(index)
            historyCursor = playHistory.lastIndex
        }
        trimHistoryLocked()
    }

    fun updateContext(
        newTracks: List<NativeQueueTrack>,
        newIndex: Int,
        newPlayMode: String,
        newQuality: String,
        newCookies: Map<String, String>,
    ) {
        synchronized(lock) {
            val normalizedPlayMode = when (newPlayMode) {
                "loop-one", "shuffle", "sequence" -> newPlayMode
                else -> "sequence"
            }
            val normalizedQuality = when (newQuality) {
                "super", "high", "standard", "low" -> newQuality
                else -> "high"
            }
            val queueChanged = tracks.size != newTracks.size ||
                tracks.indices.any { tracks[it].id != newTracks[it].id }
            val modeChanged = playMode != normalizedPlayMode
            val previousIndex = currentIndex
            val cachedStreams = HashMap<String, Pair<String, Map<String, String>>>()
            for (prev in tracks) {
                if (prev.directUrl.isNotBlank()) {
                    cachedStreams[prev.id] = prev.directUrl to prev.headers
                }
            }
            tracks = newTracks.map { incoming ->
                if (incoming.directUrl.isNotBlank()) {
                    incoming
                } else {
                    val prev = cachedStreams[incoming.id]
                    if (prev != null) {
                        incoming.copy(
                            directUrl = prev.first,
                            headers = if (incoming.headers.isNotEmpty()) incoming.headers else prev.second,
                        )
                    } else {
                        incoming
                    }
                }
            }
            currentIndex = if (tracks.isEmpty()) {
                -1
            } else {
                newIndex.coerceIn(0, tracks.lastIndex)
            }
            playMode = normalizedPlayMode
            quality = normalizedQuality
            cookies = newCookies
            if (queueChanged || modeChanged) {
                resetHistoryLocked()
            } else if (currentIndex != previousIndex && currentIndex in tracks.indices) {
                pendingBackTargets = emptyList()
                recordPlayLocked(currentIndex, previousIndex)
            }
        }
    }

    fun markCurrentPlayingByUrlOrId(trackId: String?, url: String?) {
        synchronized(lock) {
            if (tracks.isEmpty()) return
            if (!trackId.isNullOrBlank() && tracks.getOrNull(currentIndex)?.id == trackId) {
                return
            }
            val previousIndex = currentIndex
            var targetIndex = if (!trackId.isNullOrBlank()) {
                tracks.indexOfFirst { it.id == trackId }
            } else {
                -1
            }
            if (targetIndex < 0 && !url.isNullOrBlank()) {
                targetIndex = tracks.indexOfFirst { it.directUrl == url }
            }
            if (targetIndex >= 0) {
                currentIndex = targetIndex
                if (targetIndex != previousIndex) {
                    pendingBackTargets = emptyList()
                    recordPlayLocked(targetIndex, previousIndex)
                }
            }
        }
    }

    fun getPlayMode(): String = synchronized(lock) { playMode }

    fun getQuality(): String = synchronized(lock) { quality }

    fun getCookie(platform: String): String? = synchronized(lock) { cookies[platform] }

    fun getCurrentIndex(): Int = synchronized(lock) { currentIndex }

    fun getQueueSize(): Int = synchronized(lock) { tracks.size }

    fun hasQueue(): Boolean = synchronized(lock) { tracks.isNotEmpty() }

    fun isAtQueueEnd(): Boolean = synchronized(lock) {
        tracks.isNotEmpty() && currentIndex >= tracks.lastIndex
    }

    fun hasNavigationButtons(): Boolean = synchronized(lock) {
        tracks.size > 1 || (tracks.size == 1 && playMode == "loop-one")
    }

    fun currentTrack(): NativeQueueTrack? = synchronized(lock) {
        if (currentIndex in tracks.indices) tracks[currentIndex] else null
    }

    fun trackAt(index: Int): NativeQueueTrack? = synchronized(lock) {
        if (index in tracks.indices) tracks[index] else null
    }

    fun getSnapshot(): NativeQueueSnapshot = synchronized(lock) {
        NativeQueueSnapshot(
            tracks = tracks,
            currentIndex = currentIndex,
            playMode = playMode,
            quality = quality,
            sleepTimerMode = sleepTimerMode,
            sleepTimerEndAtMs = sleepTimerEndAtMs,
        )
    }

    fun setSleepTimer(mode: String, endAtMs: Long) {
        synchronized(lock) {
            when (mode) {
                "duration" -> {
                    sleepTimerMode = "duration"
                    sleepTimerEndAtMs = endAtMs.coerceAtLeast(0L)
                }
                "end-of-album" -> {
                    sleepTimerMode = "end-of-album"
                    sleepTimerEndAtMs = 0L
                }
                else -> {
                    sleepTimerMode = "off"
                    sleepTimerEndAtMs = 0L
                }
            }
        }
    }

    fun clearSleepTimer() {
        setSleepTimer("off", 0L)
    }

    fun getSleepTimerMode(): String = synchronized(lock) { sleepTimerMode }

    fun getSleepTimerEndAtMs(): Long = synchronized(lock) { sleepTimerEndAtMs }

    fun computeTargetIndices(direction: Int, autoEnded: Boolean, maxCandidates: Int = 3): List<Int> {
        synchronized(lock) {
            pendingBackTargets = emptyList()
            val size = tracks.size
            if (size == 0) return emptyList()
            val cur = if (currentIndex in 0 until size) currentIndex else 0
            val stopAtAlbumEnd =
                autoEnded && direction >= 0 && sleepTimerMode == "end-of-album"

            if (stopAtAlbumEnd && cur >= size - 1) {
                return emptyList()
            }

            if (autoEnded && playMode == "loop-one") {
                return listOf(cur)
            }
            if (size == 1) {
                return listOf(0)
            }

            val limit = maxCandidates.coerceAtLeast(1)
            if (playMode == "shuffle") {
                if (direction >= 0) {
                    val pool = (0 until size).filter { it != cur }.shuffled(Random.Default)
                    return pool.take(limit)
                }
                val out = ArrayList<Int>(limit)
                val targets = ArrayList<Pair<Int, Int>>()
                var pos = historyCursor - 1
                while (pos >= 0 && out.size < limit) {
                    val idx = playHistory.getOrNull(pos)
                    if (idx != null && idx in 0 until size && idx !in out) {
                        out.add(idx)
                        targets.add(idx to pos)
                    }
                    pos -= 1
                }
                if (out.isEmpty()) {
                    return listOf(cur)
                }
                pendingBackTargets = targets
                return out
            }

            val step = if (direction >= 0) 1 else -1
            if (stopAtAlbumEnd) {
                // Only the end-of-album sleep timer restricts natural auto-ended progression to no wrap.
                val out = ArrayList<Int>(minOf(size - 1, limit))
                for (offset in 1..minOf(size - 1, limit)) {
                    val idx = cur + offset
                    if (idx >= size) break
                    out.add(idx)
                }
                return out
            }

            val out = ArrayList<Int>(minOf(size, limit))
            for (offset in 1..minOf(size, limit)) {
                val idx = ((cur + step * offset) % size + size) % size
                out.add(idx)
            }
            return out
        }
    }

    fun commitActiveTrack(index: Int, resolvedUrl: String?, resolvedHeaders: Map<String, String>?) {
        var committedTrack: NativeQueueTrack? = null
        var snapshotListeners: List<Listener> = emptyList()
        synchronized(lock) {
            if (index !in tracks.indices) return
            val previousIndex = currentIndex
            val existing = tracks[index]
            val updated = if (!resolvedUrl.isNullOrBlank()) {
                existing.copy(
                    directUrl = resolvedUrl,
                    headers = if (!resolvedHeaders.isNullOrEmpty()) resolvedHeaders else existing.headers,
                )
            } else {
                existing
            }
            if (updated !== existing) {
                val mutable = tracks.toMutableList()
                mutable[index] = updated
                tracks = mutable
            }
            val backTarget = pendingBackTargets.firstOrNull { it.first == index }
            if (
                backTarget != null &&
                backTarget.second in playHistory.indices &&
                backTarget.second <= historyCursor &&
                playHistory[backTarget.second] == index
            ) {
                historyCursor = backTarget.second
                while (playHistory.size > historyCursor + 1) {
                    playHistory.removeAt(playHistory.lastIndex)
                }
                historyCursor = playHistory.lastIndex
            } else {
                recordPlayLocked(index, previousIndex)
            }
            pendingBackTargets = emptyList()
            currentIndex = index
            committedTrack = updated
            snapshotListeners = listeners.toList()
        }
        val track = committedTrack ?: return
        for (listener in snapshotListeners) {
            listener.onTrackChanged(track, index)
        }
    }

    fun notifyQueueStalled(message: String) {
        val snapshotListeners = synchronized(lock) { listeners.toList() }
        for (listener in snapshotListeners) {
            listener.onQueueStalled(message)
        }
    }

    fun notifySleepTimerEnded(mode: String, endAtMs: Long) {
        val snapshotListeners = synchronized(lock) { listeners.toList() }
        for (listener in snapshotListeners) {
            listener.onSleepTimerEnded(mode, endAtMs)
        }
    }
}
