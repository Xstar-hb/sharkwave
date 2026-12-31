package com.sonra.app

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.sin
import org.junit.Assert.*
import org.junit.Test

class SpectrumMeterTest {
    @Test fun silentStereoAndSplitWindowsDoNotConsumeInput() {
        val meter = SpectrumMeter()
        val pcm = ByteBuffer.allocate(2048).asReadOnlyBuffer()
        assertNull(meter.feed(pcm, 48000, 2))
        val bands = meter.feed(pcm, 48000, 2)!!
        assertEquals(0, pcm.position())
        assertEquals(16, bands.size)
        assertTrue(bands.all { it == 0 })
        assertNull(meter.feed(pcm, 48000, 2))
        meter.reset()
        assertNull(meter.feed(pcm, 48000, 2))
    }

    @Test fun identifiesLowAndHighFrequencies() {
        val meter = SpectrumMeter()
        for ((hz, expected) in listOf(375 to 4, 6000 to 13)) {
            val pcm = ByteBuffer.allocate(2048).order(ByteOrder.LITTLE_ENDIAN)
            repeat(1024) { pcm.putShort((16000 * sin(2 * PI * hz * it / 48000)).toInt().toShort()) }
            pcm.rewind()
            val result = meter.feed(pcm.asReadOnlyBuffer(), 48000, 1)!!
            assertEquals(expected, result.indices.maxBy { result[it] })
            assertTrue(result[expected] > 75)
        }
    }
}
