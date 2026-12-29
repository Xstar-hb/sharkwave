package com.sonra.app

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class NativePlaybackQueueStoreTest {

    private fun track(id: String) = NativeQueueTrack(
        id = id,
        title = id,
        artist = "Artist",
        album = "Album",
        artwork = "",
        durationSec = 180.0,
        platform = "demo",
        directUrl = "https://cdn.example.com/$id.mp3",
        songmid = "",
        hash = "",
        headers = emptyMap(),
    )

    private fun tracks(vararg ids: String) = ids.map { track(it) }

    @Before
    fun resetState() {
        NativePlaybackQueueStore.updateContext(emptyList(), -1, "sequence", "high", emptyMap())
        NativePlaybackQueueStore.clearSleepTimer()
    }

    @After
    fun cleanState() {
        NativePlaybackQueueStore.updateContext(emptyList(), -1, "sequence", "high", emptyMap())
        NativePlaybackQueueStore.clearSleepTimer()
    }

    @Test
    fun sequencePlaybackLoopsBackToFirstTrackAtAlbumEndByDefault() {
        NativePlaybackQueueStore.updateContext(
            tracks("a", "b", "c"),
            0,
            "sequence",
            "high",
            emptyMap(),
        )
        assertEquals(
            listOf(1),
            NativePlaybackQueueStore.computeTargetIndices(1, true, maxCandidates = 1),
        )

        NativePlaybackQueueStore.commitActiveTrack(2, null, null)
        assertEquals(
            listOf(0, 1, 2),
            NativePlaybackQueueStore.computeTargetIndices(1, true),
        )
        assertTrue(NativePlaybackQueueStore.isAtQueueEnd())

        // An active duration timer that has not expired must not change baseline looping.
        NativePlaybackQueueStore.setSleepTimer("duration", Long.MAX_VALUE)
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(1, true, maxCandidates = 1),
        )
    }

    @Test
    fun singleTrackSequenceReplaysOnAutoEndedByDefault() {
        NativePlaybackQueueStore.updateContext(
            tracks("only"),
            0,
            "sequence",
            "high",
            emptyMap(),
        )
        assertEquals(listOf(0), NativePlaybackQueueStore.computeTargetIndices(1, true))

        NativePlaybackQueueStore.setSleepTimer("duration", Long.MAX_VALUE)
        assertEquals(listOf(0), NativePlaybackQueueStore.computeTargetIndices(1, true))
    }

    @Test
    fun loopOneAutoEndedReplaysCurrentTrackAndManualNextStillWraps() {
        NativePlaybackQueueStore.updateContext(
            tracks("a", "b"),
            1,
            "loop-one",
            "high",
            emptyMap(),
        )
        assertEquals(listOf(1), NativePlaybackQueueStore.computeTargetIndices(1, true))

        NativePlaybackQueueStore.updateContext(
            tracks("a", "b", "c"),
            2,
            "sequence",
            "high",
            emptyMap(),
        )
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(1, false, maxCandidates = 1),
        )
        assertEquals(
            listOf(0, 1, 2),
            NativePlaybackQueueStore.computeTargetIndices(1, false),
        )
        assertEquals(
            listOf(1),
            NativePlaybackQueueStore.computeTargetIndices(-1, false, maxCandidates = 1),
        )
        assertEquals(
            listOf(1, 0, 2),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )
    }

    @Test
    fun shuffleAutoEndedKeepsBaselineRandomBehavior() {
        NativePlaybackQueueStore.updateContext(
            tracks("a", "b"),
            0,
            "shuffle",
            "high",
            emptyMap(),
        )
        assertEquals(listOf(1), NativePlaybackQueueStore.computeTargetIndices(1, true))
    }

    @Test
    fun loopOneManualCandidatesKeepBaselineWrapOrder() {
        NativePlaybackQueueStore.updateContext(
            tracks("a", "b", "c"),
            1,
            "loop-one",
            "high",
            emptyMap(),
        )
        assertEquals(
            listOf(2, 0, 1),
            NativePlaybackQueueStore.computeTargetIndices(1, false),
        )
        assertEquals(
            listOf(0, 2, 1),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )
        assertEquals(
            listOf(2, 0),
            NativePlaybackQueueStore.computeTargetIndices(1, false, maxCandidates = 2),
        )

        NativePlaybackQueueStore.setSleepTimer("end-of-album", 0L)
        assertEquals(
            listOf(2, 0, 1),
            NativePlaybackQueueStore.computeTargetIndices(1, false),
        )
    }

    @Test
    fun endOfAlbumSleepTimerStopsAtLastTrackAndPreventsAutoEndedWrap() {
        NativePlaybackQueueStore.updateContext(
            tracks("a", "b", "c"),
            1,
            "sequence",
            "high",
            emptyMap(),
        )
        NativePlaybackQueueStore.setSleepTimer("end-of-album", 0L)
        assertEquals(
            listOf(2),
            NativePlaybackQueueStore.computeTargetIndices(1, true),
        )

        NativePlaybackQueueStore.commitActiveTrack(2, null, null)
        assertTrue(NativePlaybackQueueStore.computeTargetIndices(1, true).isEmpty())

        // Single-track album, loop-one, and shuffle at the queue end all stop under end-of-album.
        NativePlaybackQueueStore.updateContext(
            tracks("only"),
            0,
            "sequence",
            "high",
            emptyMap(),
        )
        assertTrue(NativePlaybackQueueStore.computeTargetIndices(1, true).isEmpty())

        NativePlaybackQueueStore.updateContext(
            tracks("a", "b"),
            1,
            "loop-one",
            "high",
            emptyMap(),
        )
        assertTrue(NativePlaybackQueueStore.computeTargetIndices(1, true).isEmpty())

        NativePlaybackQueueStore.updateContext(
            tracks("a", "b"),
            1,
            "shuffle",
            "high",
            emptyMap(),
        )
        assertTrue(NativePlaybackQueueStore.computeTargetIndices(1, true).isEmpty())
    }

    @Test
    fun cancelingEndOfAlbumSleepTimerRestoresBaselineLooping() {
        NativePlaybackQueueStore.updateContext(
            tracks("a", "b", "c"),
            2,
            "sequence",
            "high",
            emptyMap(),
        )
        NativePlaybackQueueStore.setSleepTimer("end-of-album", 0L)
        assertTrue(NativePlaybackQueueStore.computeTargetIndices(1, true).isEmpty())

        NativePlaybackQueueStore.clearSleepTimer()
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(1, true, maxCandidates = 1),
        )

        NativePlaybackQueueStore.setSleepTimer("duration", Long.MAX_VALUE)
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(1, true, maxCandidates = 1),
        )
    }

    @Test
    fun manualTrackSwitchStillWrapsWhenEndOfAlbumTimerIsActive() {
        NativePlaybackQueueStore.updateContext(
            tracks("a", "b", "c"),
            2,
            "sequence",
            "high",
            emptyMap(),
        )
        NativePlaybackQueueStore.setSleepTimer("end-of-album", 0L)
        assertEquals(
            listOf(0),
            NativePlaybackQueueStore.computeTargetIndices(1, false, maxCandidates = 1),
        )
        assertEquals(
            listOf(0, 1, 2),
            NativePlaybackQueueStore.computeTargetIndices(1, false),
        )

        NativePlaybackQueueStore.commitActiveTrack(0, null, null)
        assertEquals(
            listOf(2),
            NativePlaybackQueueStore.computeTargetIndices(-1, false, maxCandidates = 1),
        )
        assertEquals(
            listOf(2, 1, 0),
            NativePlaybackQueueStore.computeTargetIndices(-1, false),
        )
    }

    @Test
    fun sleepTimerStateIsNormalizedAndIncludedInSnapshot() {
        NativePlaybackQueueStore.setSleepTimer("duration", 123456789L)
        assertEquals("duration", NativePlaybackQueueStore.getSleepTimerMode())
        assertEquals(123456789L, NativePlaybackQueueStore.getSleepTimerEndAtMs())
        val snapshot = NativePlaybackQueueStore.getSnapshot()
        assertEquals("duration", snapshot.sleepTimerMode)
        assertEquals(123456789L, snapshot.sleepTimerEndAtMs)

        NativePlaybackQueueStore.setSleepTimer("end-of-album", 999L)
        assertEquals("end-of-album", NativePlaybackQueueStore.getSleepTimerMode())
        assertEquals(0L, NativePlaybackQueueStore.getSleepTimerEndAtMs())

        NativePlaybackQueueStore.setSleepTimer("unexpected", 42L)
        assertEquals("off", NativePlaybackQueueStore.getSleepTimerMode())
        assertEquals(0L, NativePlaybackQueueStore.getSleepTimerEndAtMs())
    }

    @Test
    fun sleepTimerEndedNotifiesRegisteredListeners() {
        val events = mutableListOf<Pair<String, Long>>()
        val listener = object : NativePlaybackQueueStore.Listener {
            override fun onTrackChanged(track: NativeQueueTrack, index: Int) = Unit
            override fun onQueueStalled(message: String) = Unit
            override fun onSleepTimerEnded(mode: String, endAtMs: Long) {
                events.add(mode to endAtMs)
            }
        }
        NativePlaybackQueueStore.addListener(listener)
        try {
            NativePlaybackQueueStore.notifySleepTimerEnded("duration", 42L)
            assertEquals(listOf("duration" to 42L), events)
        } finally {
            NativePlaybackQueueStore.removeListener(listener)
        }
        NativePlaybackQueueStore.notifySleepTimerEnded("end-of-album", 0L)
        assertEquals(1, events.size)
    }
}
