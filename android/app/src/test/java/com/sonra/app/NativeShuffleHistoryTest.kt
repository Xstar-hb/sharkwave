package com.sonra.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class NativeShuffleHistoryTest {
    private fun track(id: String) = NativeQueueTrack(
        id = id,
        title = "Track $id",
        artist = "Artist",
        album = "Album",
        artwork = "",
        durationSec = 180.0,
        platform = "demo",
        directUrl = "",
        songmid = "",
        hash = "",
        headers = emptyMap(),
    )

    private fun queue(count: Int): List<NativeQueueTrack> =
        (0 until count).map { track("t$it") }

    private fun commit(index: Int) {
        NativePlaybackQueueStore.commitActiveTrack(
            index,
            "https://example.test/$index",
            emptyMap(),
        )
    }

    @Before
    fun setUp() {
        NativePlaybackQueueStore.updateContext(
            newTracks = emptyList(),
            newIndex = -1,
            newPlayMode = "sequence",
            newQuality = "high",
            newCookies = emptyMap(),
        )
    }

    @Test
    fun shufflePreviousWalksSuccessfulPlaybackHistory() {
        val tracks = queue(5)
        NativePlaybackQueueStore.updateContext(tracks, 0, "shuffle", "high", emptyMap())
        commit(3)
        commit(1)
        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())

        val back = NativePlaybackQueueStore.computeTargetIndices(
            direction = -1,
            autoEnded = false,
        )
        assertEquals(listOf(3, 0), back)
        assertEquals(back.size, back.toSet().size)
        assertTrue(1 !in back)
        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())

        commit(3)
        assertEquals(3, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(direction = -1, autoEnded = false),
        )

        commit(0)
        assertEquals(0, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(direction = -1, autoEnded = false),
        )
    }

    @Test
    fun candidateComputationDoesNotConsumeHistory() {
        val tracks = queue(4)
        NativePlaybackQueueStore.updateContext(tracks, 0, "shuffle", "high", emptyMap())
        commit(2)
        commit(3)

        val first = NativePlaybackQueueStore.computeTargetIndices(-1, false, 3)
        val second = NativePlaybackQueueStore.computeTargetIndices(-1, false, 3)
        assertEquals(listOf(2, 0), first)
        assertEquals(first, second)
        assertEquals(3, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            2,
            NativePlaybackQueueStore.computeTargetIndices(-1, false, 1).single(),
        )

        commit(2)
        assertEquals(2, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false, 3),
        )
    }

    @Test
    fun duplicateContextSyncPreservesHistory() {
        val tracks = queue(4)
        NativePlaybackQueueStore.updateContext(tracks, 0, "shuffle", "high", emptyMap())
        commit(3)
        commit(1)

        NativePlaybackQueueStore.updateContext(
            tracks,
            1,
            "shuffle",
            "standard",
            mapOf("platform" to "cookie"),
        )
        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(3, 0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )

        NativePlaybackQueueStore.updateContext(tracks, 2, "shuffle", "high", emptyMap())
        assertEquals(2, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(1, 3, 0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )

        commit(1)
        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(3, 0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )
    }

    @Test
    fun queueOrModeSwitchResetsHistory() {
        val tracks = queue(4)
        NativePlaybackQueueStore.updateContext(tracks, 0, "shuffle", "high", emptyMap())
        commit(3)
        commit(1)

        NativePlaybackQueueStore.updateContext(tracks, 1, "sequence", "high", emptyMap())
        NativePlaybackQueueStore.updateContext(tracks, 1, "shuffle", "high", emptyMap())
        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(1),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )

        commit(3)
        commit(0)
        assertEquals(
            listOf(3, 1),
            NativePlaybackQueueStore.computeTargetIndices(-1, false, 3),
        )

        val replacement = listOf(track("x0"), track("x1"), track("x2"))
        NativePlaybackQueueStore.updateContext(replacement, 2, "shuffle", "high", emptyMap())
        assertEquals(2, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(2),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )
    }

    @Test
    fun markCurrentPlayingRecordsPlaybackHistory() {
        val tracks = queue(4)
        NativePlaybackQueueStore.updateContext(tracks, 0, "shuffle", "high", emptyMap())
        NativePlaybackQueueStore.markCurrentPlayingByUrlOrId("t3", null)
        NativePlaybackQueueStore.markCurrentPlayingByUrlOrId("t3", null)
        NativePlaybackQueueStore.markCurrentPlayingByUrlOrId("t1", null)

        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(3, 0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )

        val withUrls = listOf(
            track("a").copy(directUrl = "https://example.test/a"),
            track("b").copy(directUrl = "https://example.test/b"),
        )
        NativePlaybackQueueStore.updateContext(withUrls, 0, "shuffle", "high", emptyMap())
        NativePlaybackQueueStore.markCurrentPlayingByUrlOrId(null, "https://example.test/b")
        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )
    }

    @Test
    fun shuffleNextKeepsCandidatePoolExclusionAndUniqueness() {
        val tracks = queue(4)
        NativePlaybackQueueStore.updateContext(tracks, 1, "shuffle", "high", emptyMap())
        val allowed = setOf(0, 2, 3)
        repeat(20) {
            val full = NativePlaybackQueueStore.computeTargetIndices(1, false, 3)
            assertEquals(allowed, full.toSet())
            assertEquals(full.size, full.toSet().size)
            assertTrue(full.all { it in 0 until 4 })
            assertTrue(1 !in full)

            val limited = NativePlaybackQueueStore.computeTargetIndices(1, false, 2)
            assertEquals(2, limited.size)
            assertEquals(limited.size, limited.toSet().size)
            assertTrue(limited.all { it in allowed })
            assertTrue(1 !in limited)

            val single = NativePlaybackQueueStore.computeTargetIndices(1, false, 1)
            assertEquals(1, single.size)
            assertTrue(single.single() in allowed)
            assertTrue(1 !in single)
        }
        assertEquals(1, NativePlaybackQueueStore.getCurrentIndex())
    }

    @Test
    fun otherModesKeepPositionalNavigation() {
        val tracks = queue(4)
        NativePlaybackQueueStore.updateContext(tracks, 1, "sequence", "high", emptyMap())
        assertEquals(
            listOf(2, 3, 0),
            NativePlaybackQueueStore.computeTargetIndices(1, false, 3),
        )
        assertEquals(
            listOf(0, 3, 2),
            NativePlaybackQueueStore.computeTargetIndices(-1, false, 3),
        )

        NativePlaybackQueueStore.updateContext(tracks, 1, "loop-one", "high", emptyMap())
        assertEquals(
            listOf(1),
            NativePlaybackQueueStore.computeTargetIndices(1, true, 3),
        )

        NativePlaybackQueueStore.updateContext(
            listOf(track("solo")),
            0,
            "shuffle",
            "high",
            emptyMap(),
        )
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false, 3),
        )
    }

    @Test
    fun historyIsCappedAndRetreatStopsAtOldestEntry() {
        val total = NativePlaybackQueueStore.MAX_PLAY_HISTORY + 10
        val tracks = queue(total)
        NativePlaybackQueueStore.updateContext(tracks, 0, "shuffle", "high", emptyMap())
        for (index in 0 until total) {
            NativePlaybackQueueStore.commitActiveTrack(index, null, null)
        }
        assertEquals(total - 1, NativePlaybackQueueStore.getCurrentIndex())

        var moves = 0
        while (moves < NativePlaybackQueueStore.MAX_PLAY_HISTORY + 5) {
            val target = NativePlaybackQueueStore
                .computeTargetIndices(-1, false, 1)
                .firstOrNull() ?: break
            if (target == NativePlaybackQueueStore.getCurrentIndex()) break
            NativePlaybackQueueStore.commitActiveTrack(target, null, null)
            moves += 1
        }

        assertEquals(NativePlaybackQueueStore.MAX_PLAY_HISTORY - 1, moves)
        assertEquals(
            total - NativePlaybackQueueStore.MAX_PLAY_HISTORY,
            NativePlaybackQueueStore.getCurrentIndex(),
        )
    }
}
