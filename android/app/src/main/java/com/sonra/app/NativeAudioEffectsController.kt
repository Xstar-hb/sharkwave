package com.sonra.app

import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.PresetReverb
import android.media.audiofx.Virtualizer

data class NativeAudioEffectsConfig(
    val eqBandsDb: IntArray = intArrayOf(0, 0, 0, 0, 0),
    val spatialAudio: Boolean = false,
    val concertHall: Boolean = false,
    val stereoReverb: Boolean = false,
    val compressor: Boolean = false,
    val volumeNormalize: Boolean = false,
    val crossfadeSec: Float = 0f,
) {
    override fun equals(other: Any?): Boolean {
        if (this === other) return true
        if (other !is NativeAudioEffectsConfig) return false
        return eqBandsDb.contentEquals(other.eqBandsDb) &&
            spatialAudio == other.spatialAudio &&
            concertHall == other.concertHall &&
            stereoReverb == other.stereoReverb &&
            compressor == other.compressor &&
            volumeNormalize == other.volumeNormalize &&
            crossfadeSec == other.crossfadeSec
    }

    override fun hashCode(): Int {
        var result = eqBandsDb.contentHashCode()
        result = 31 * result + spatialAudio.hashCode()
        result = 31 * result + concertHall.hashCode()
        result = 31 * result + stereoReverb.hashCode()
        result = 31 * result + compressor.hashCode()
        result = 31 * result + volumeNormalize.hashCode()
        result = 31 * result + crossfadeSec.hashCode()
        return result
    }
}

/**
 * Safely manages Android platform DSP effects bound to ExoPlayer's audioSessionId.
 * Each effect is wrapped in try/catch because OEM ROMs vary in hardware/software support.
 */
class NativeAudioEffectsController {
    private var boundSessionId: Int = 0
    private var equalizer: Equalizer? = null
    private var virtualizer: Virtualizer? = null
    private var presetReverb: PresetReverb? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var lastConfig: NativeAudioEffectsConfig = NativeAudioEffectsConfig()

    fun getCrossfadeSec(): Float = lastConfig.crossfadeSec

    fun getAuxReverbEffectId(): Int = try {
        val rev = presetReverb
        if (rev != null && rev.enabled) rev.id else 0
    } catch (_: Exception) {
        0
    }

    fun getAuxReverbSendLevel(): Float = when {
        lastConfig.concertHall -> 0.55f
        lastConfig.stereoReverb -> 0.35f
        else -> 0f
    }

    fun attachOrUpdate(audioSessionId: Int, config: NativeAudioEffectsConfig) {
        lastConfig = config
        if (audioSessionId <= 0) return
        if (boundSessionId != audioSessionId) {
            releaseEffects()
            boundSessionId = audioSessionId
        }
        applyEqualizer(audioSessionId, config.eqBandsDb)
        applyVirtualizer(audioSessionId, config.spatialAudio)
        applyReverb(config.concertHall, config.stereoReverb)
        applyLoudness(audioSessionId, config.compressor, config.volumeNormalize)
    }

    fun reapplyIfNeeded(audioSessionId: Int) {
        if (audioSessionId > 0 && audioSessionId != boundSessionId) {
            attachOrUpdate(audioSessionId, lastConfig)
        }
    }

    private fun applyEqualizer(sessionId: Int, bandsDb: IntArray) {
        val hasBoost = bandsDb.any { it != 0 }
        try {
            if (equalizer == null && hasBoost) {
                equalizer = Equalizer(0, sessionId)
            }
            val eq = equalizer ?: return
            eq.enabled = hasBoost
            if (!hasBoost) return
            val range = eq.bandLevelRange
            val minMb = range[0].toInt()
            val maxMb = range[1].toInt()
            val numBands = eq.numberOfBands.toInt()
            for (i in 0 until numBands) {
                val mappedIdx = if (bandsDb.size == 1) 0 else (i * (bandsDb.size - 1)) / (numBands - 1).coerceAtLeast(1)
                val gainMb = (bandsDb.getOrElse(mappedIdx) { 0 } * 100).coerceIn(minMb, maxMb)
                eq.setBandLevel(i.toShort(), gainMb.toShort())
            }
        } catch (_: Exception) {
            // Unsupported on device ROM
        }
    }

    @Suppress("DEPRECATION")
    private fun applyVirtualizer(sessionId: Int, enabled: Boolean) {
        try {
            if (virtualizer == null && enabled) {
                virtualizer = Virtualizer(0, sessionId)
            }
            val virt = virtualizer ?: return
            if (enabled && virt.strengthSupported) {
                virt.setStrength(700)
            }
            virt.enabled = enabled
        } catch (_: Exception) {
            // Unsupported on device ROM
        }
    }

    private fun applyReverb(concertHall: Boolean, stereoReverb: Boolean) {
        val enabled = concertHall || stereoReverb
        try {
            // PresetReverb is an auxiliary effect and must be instantiated on session 0,
            // then attached to ExoPlayer via setAuxEffectInfo(AuxEffectInfo(rev.id, sendLevel)).
            if (presetReverb == null && enabled) {
                presetReverb = PresetReverb(0, 0)
            }
            val rev = presetReverb ?: return
            if (enabled) {
                rev.preset = if (concertHall) {
                    PresetReverb.PRESET_LARGEHALL
                } else {
                    PresetReverb.PRESET_PLATE
                }
            }
            rev.enabled = enabled
        } catch (_: Exception) {
            // Unsupported on device ROM
        }
    }

    private fun applyLoudness(sessionId: Int, compressor: Boolean, normalize: Boolean) {
        val enabled = compressor || normalize
        try {
            if (loudnessEnhancer == null && enabled) {
                loudnessEnhancer = LoudnessEnhancer(sessionId)
            }
            val enhancer = loudnessEnhancer ?: return
            val targetMb = when {
                compressor && normalize -> 450
                compressor -> 350
                normalize -> 200
                else -> 0
            }
            enhancer.setTargetGain(targetMb)
            enhancer.enabled = enabled
        } catch (_: Exception) {
            // Unsupported on device ROM
        }
    }

    private fun releaseEffects() {
        try { equalizer?.release() } catch (_: Exception) {}
        try { virtualizer?.release() } catch (_: Exception) {}
        try { presetReverb?.release() } catch (_: Exception) {}
        try { loudnessEnhancer?.release() } catch (_: Exception) {}
        equalizer = null
        virtualizer = null
        presetReverb = null
        loudnessEnhancer = null
    }

    fun release() {
        releaseEffects()
        boundSessionId = 0
    }
}
