package com.sonra.app

import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.log10
import kotlin.math.sin

/** One non-overlapping Hann window per display sample. Called on the playback thread. */
internal class SpectrumMeter {
    companion object {
        const val BANDS = 16
        private const val SIZE = 1024
        private val edgesHz = intArrayOf(0, 90, 140, 205, 285, 390, 540, 740, 1020,
            1400, 1930, 2660, 3660, 5040, 6940, 9560, 16000)
        private val window = DoubleArray(SIZE) { 0.5 - 0.5 * cos(2 * PI * it / SIZE) }
        private val cosine = DoubleArray(SIZE / 2) { cos(2 * PI * it / SIZE) }
        private val sine = DoubleArray(SIZE / 2) { -sin(2 * PI * it / SIZE) }
    }

    private val real = DoubleArray(SIZE)
    private val imag = DoubleArray(SIZE)
    private var filled = 0

    fun reset() { filled = 0 }

    // Read by absolute index. Never consume or change audio sent to the output sink.
    fun feed(buffer: ByteBuffer, rate: Int, channels: Int): IntArray? {
        if (rate <= 0 || channels !in 1..32) return null
        val pcm = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        val stride = channels * 2
        var pos = pcm.position()
        while (pos + stride <= pcm.limit()) {
            var sum = 0
            for (ch in 0 until channels) sum += pcm.getShort(pos + ch * 2).toInt()
            val index = Integer.reverse(filled) ushr 22
            real[index] = window[filled] * sum / (32768.0 * channels)
            imag[index] = 0.0
            pos += stride
            if (++filled == SIZE) {
                filled = 0
                return analyze(rate)
            }
        }
        return null
    }

    private fun analyze(rate: Int): IntArray {
        var width = 2
        while (width <= SIZE) {
            val half = width / 2
            for (start in 0 until SIZE step width) {
                for (j in 0 until half) {
                    val i = start + j
                    val k = i + half
                    val angle = j * (SIZE / width)
                    val re = real[k] * cosine[angle] - imag[k] * sine[angle]
                    val im = real[k] * sine[angle] + imag[k] * cosine[angle]
                    real[k] = real[i] - re
                    imag[k] = imag[i] - im
                    real[i] += re
                    imag[i] += im
                }
            }
            width *= 2
        }
        var bin = 1 // ignore DC
        return IntArray(BANDS) { band ->
            var power = 0.0
            while (bin < SIZE / 2 && bin * rate < edgesHz[band + 1] * SIZE) {
                power += real[bin] * real[bin] + imag[bin] * imag[bin]
                bin++
            }
            val db = 10 * log10(power / (SIZE * SIZE / 16.0) + 1e-12)
            ((db + 64) * 100 / 64).toInt().coerceIn(0, 100)
        }
    }
}
