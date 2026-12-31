package com.sonra.app

import android.os.SystemClock
import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.audio.TeeAudioProcessor
import java.nio.ByteBuffer

/** Publish only band levels. A short lease stops FFT work when the view disappears. */
@OptIn(UnstableApi::class)
internal object PlaybackSpectrum : TeeAudioProcessor.AudioBufferSink {
    data class Frame(val bands: IntArray, val stamp: Long)
    private val meter = SpectrumMeter()
    @Volatile private var frame: Frame? = null
    @Volatile private var requestedUntil = 0L
    @Volatile private var rate = 0
    private var channels = 0
    private var nextFrame = 0L

    fun sampleRate() = rate

    fun read(animate: Boolean): Frame? {
        val now = SystemClock.elapsedRealtime()
        if (animate) requestedUntil = now + 350
        return frame?.takeIf { now - it.stamp < 240 }
    }

    override fun flush(sampleRateHz: Int, channelCount: Int, encoding: Int) {
        rate = if (encoding == C.ENCODING_PCM_16BIT) sampleRateHz else 0
        channels = channelCount
        nextFrame = 0L
        frame = null
        meter.reset()
    }

    override fun handleBuffer(buffer: ByteBuffer) {
        val now = SystemClock.elapsedRealtime()
        if (rate == 0 || now >= requestedUntil) {
            meter.reset()
            return
        }
        if (now < nextFrame) return
        val levels = meter.feed(buffer, rate, channels) ?: return
        frame = Frame(levels, now)
        nextFrame = now + 32
    }
}
