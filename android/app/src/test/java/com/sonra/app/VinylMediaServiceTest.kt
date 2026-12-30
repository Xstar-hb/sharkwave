package com.sonra.app

import androidx.media3.common.PlaybackException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VinylMediaServiceTest {

    @Test
    fun recoverableIoAndTimeoutCodesAreRecoverable() {
        assertTrue(isRecoverableErrorCode(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_FAILED))
        assertTrue(isRecoverableErrorCode(PlaybackException.ERROR_CODE_IO_NETWORK_CONNECTION_TIMEOUT))
        assertTrue(isRecoverableErrorCode(PlaybackException.ERROR_CODE_IO_BAD_HTTP_STATUS))
        assertTrue(isRecoverableErrorCode(PlaybackException.ERROR_CODE_IO_FILE_NOT_FOUND))
        assertTrue(isRecoverableErrorCode(PlaybackException.ERROR_CODE_TIMEOUT))
    }

    @Test
    fun decodeFormatAndUnspecifiedCodesAreNotRecoverable() {
        assertFalse(isRecoverableErrorCode(PlaybackException.ERROR_CODE_DECODING_FAILED))
        assertFalse(isRecoverableErrorCode(PlaybackException.ERROR_CODE_DECODER_INIT_FAILED))
        assertFalse(isRecoverableErrorCode(PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED))
        assertFalse(isRecoverableErrorCode(PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED))
        assertFalse(isRecoverableErrorCode(PlaybackException.ERROR_CODE_IO_UNSPECIFIED))
        assertFalse(isRecoverableErrorCode(0))
    }

    @Test
    fun consecutiveStallMessageHasRecognizedPrefixAndNeverLeaksUrl() {
        assertTrue(CONSECUTIVE_STALL_MESSAGE.startsWith("后台播放连续异常"))
        assertFalse(CONSECUTIVE_STALL_MESSAGE.contains("http"))
        assertFalse(CONSECUTIVE_STALL_MESSAGE.contains("://"))
        assertEquals("后台播放连续异常，请检查网络或重新登录音源", CONSECUTIVE_STALL_MESSAGE)
    }

    @Test
    fun manualNextPrevInitiatedWhilePausedIsAllowed() {
        // Started paused -> manual next/prev is an explicit intent and must commit.
        assertTrue(shouldCommitAdvance(autoEnded = false, wasPlayingAtStart = false, nowPlaying = false))
        assertTrue(shouldCommitAdvance(autoEnded = false, wasPlayingAtStart = false, nowPlaying = true))
    }

    @Test
    fun autoAdvanceIsBlockedWhenPaused() {
        assertFalse(shouldCommitAdvance(autoEnded = true, wasPlayingAtStart = true, nowPlaying = false))
        assertFalse(shouldCommitAdvance(autoEnded = true, wasPlayingAtStart = false, nowPlaying = false))
    }

    @Test
    fun manualSwitchPausedDuringResolutionIsBlocked() {
        // Started playing, then the user paused mid-resolution: block the stale switch.
        assertFalse(shouldCommitAdvance(autoEnded = false, wasPlayingAtStart = true, nowPlaying = false))
    }

    @Test
    fun playingAdvanceIsAllowed() {
        assertTrue(shouldCommitAdvance(autoEnded = true, wasPlayingAtStart = true, nowPlaying = true))
        assertTrue(shouldCommitAdvance(autoEnded = false, wasPlayingAtStart = true, nowPlaying = true))
    }
}
