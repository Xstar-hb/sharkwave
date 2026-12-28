package com.sonra.app

import android.media.audiofx.Equalizer
import android.media.audiofx.LoudnessEnhancer
import android.media.audiofx.PresetReverb
import android.media.audiofx.Virtualizer

import kotlin.math.roundToInt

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
 * Safely manages Android AudioFX attached to ExoPlayer's audio session.
 * Note: PresetReverb is strictly created on auxiliary session 0 and routed via
 * exoPlayer.setAuxEffectInfo(...) so ExoPlayer sends wet signal properly on Android.
 */
class NativeAudioEffectsController {
    private var attachedSessionId: Int = -1
    private var equalizer: Equalizer? = null
    private var virtualizer: Virtualizer? = null
    private var presetReverb: PresetReverb? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var currentConfig: NativeAudioEffectsConfig = NativeAudioEffectsConfig()

    fun getCrossfadeSec(): Float = currentConfig.crossfadeSec.coerceIn(0f, 8f)

    fun getAuxReverbEffectId(): Int {
        val wantsReverb = currentConfig.concertHall || currentConfig.stereoReverb
        if (!wantsReverb) return 0
        return presetReverb?.id ?: 0
    }

    fun getAuxReverbSendLevel(): Float {
        return when {
            currentConfig.concertHall -> 0.55f
            currentConfig.stereoReverb -> 0.34f
            else -> 0f
        }
    }

    fun attachOrUpdate(audioSessionId: Int, cfg: NativeAudioEffectsConfig) {
        currentConfig = cfg
        latestConfig = cfg
        // Aux PresetReverb lives on session 0 and can be configured even before media session ID is ready
        applyPresetReverb(cfg.concertHall, cfg.stereoReverb)
        if (audioSessionId <= 0) return

        if (attachedSessionId != audioSessionId) {
            releaseSessionEffects()
            attachedSessionId = audioSessionId
        }

        val hasEq = cfg.eqBandsDb.any { it != 0 }
        applyEqualizer(audioSessionId, hasEq, cfg.eqBandsDb)
        applyVirtualizer(audioSessionId, cfg.spatialAudio)
        applyLoudnessEnhancer(audioSessionId, cfg.compressor, cfg.volumeNormalize)
    }

    private fun applyEqualizer(sessionId: Int, enabled: Boolean, targetBandsDb: IntArray) {
        try {
            if (!enabled && equalizer == null) return
            val eq = equalizer ?: Equalizer(0, sessionId).also { equalizer = it }
            eq.enabled = enabled
            if (!enabled) return
            val numBands = eq.numberOfBands.toInt()
            val range = eq.bandLevelRange
            val minLevel = range[0].toInt()
            val maxLevel = range[1].toInt()
            for (b in 0 until numBands) {
                val srcIdx = if (numBands <= 1) {
                    0
                } else {
                    ((b.toFloat() / (numBands - 1)) * (targetBandsDb.size - 1)).roundToInt()
                }
                val db = targetBandsDb.getOrElse(srcIdx) { 0 }.coerceIn(-8, 8)
                val mb = (db * 100).coerceIn(minLevel, maxLevel).toShort()
                eq.setBandLevel(b.toShort(), mb)
            }
        } catch (_: Exception) {
            // Some OEM ROMs reject Equalizer creation for certain sessions
        }
    }

    private fun applyVirtualizer(sessionId: Int, enabled: Boolean) {
        try {
            if (!enabled && virtualizer == null) return
            val virt = virtualizer ?: Virtualizer(0, sessionId).also { virtualizer = it }
            virt.enabled = enabled
            if (enabled && virt.strengthSupported) {
                virt.setStrength(650.toShort())
            }
        } catch (_: Exception) {
            // Ignore unsupported hardware Virtualizer
        }
    }

    private fun applyPresetReverb(concertHall: Boolean, stereoReverb: Boolean) {
        val enabled = concertHall || stereoReverb
        try {
            if (!enabled && presetReverb == null) return
            val rev = presetReverb ?: PresetReverb(0, 0).also { presetReverb = it }
            if (enabled) {
                rev.preset = if (concertHall) {
                    PresetReverb.PRESET_LARGEHALL
                } else {
                    PresetReverb.PRESET_MEDIUMROOM
                }
            }
            rev.enabled = enabled
        } catch (_: Exception) {
            // Ignore unsupported auxiliary reverb
        }
    }

    private fun applyLoudnessEnhancer(
        sessionId: Int,
        compressor: Boolean,
        volumeNormalize: Boolean,
    ) {
        val enabled = compressor || volumeNormalize
        try {
            if (!enabled && loudnessEnhancer == null) return
            val enh = loudnessEnhancer ?: LoudnessEnhancer(sessionId).also { loudnessEnhancer = it }
            enh.enabled = enabled
            if (enabled) {
                val gainMb = when {
                    compressor && volumeNormalize -> 420
                    compressor -> 300
                    else -> 180
                }
                enh.setTargetGain(gainMb)
            }
        } catch (_: Exception) {
            // Ignore unsupported LoudnessEnhancer
        }
    }

    private fun releaseSessionEffects() {
        try {
            equalizer?.release()
        } catch (_: Exception) {
        }
        equalizer = null
        try {
            virtualizer?.release()
        } catch (_: Exception) {
        }
        virtualizer = null
        try {
            loudnessEnhancer?.release()
        } catch (_: Exception) {
        }
        loudnessEnhancer = null
    }

    fun releaseAll() {
        releaseSessionEffects()
        try {
            presetReverb?.release()
        } catch (_: Exception) {
        }
        presetReverb = null
        attachedSessionId = -1
    }

    companion object {
        @Volatile
        var latestConfig: NativeAudioEffectsConfig = NativeAudioEffectsConfig()
    }
}
