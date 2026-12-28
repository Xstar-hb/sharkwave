import { EQ_BAND_LABELS, EQ_PRESETS } from '../../lib/audioEffects';
import type { AudioEffectsConfig, EqPresetId } from '../../types/music';

interface AudioEqSectionProps {
  audioEffects: AudioEffectsConfig;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onSetEqBand: (index: number, db: number) => void;
}

export function AudioEqSection({
  audioEffects,
  onSelectEqPreset,
  onSetEqBand,
}: AudioEqSectionProps) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[12px] font-medium text-white/90">均衡器（EQ 调音）</span>
        <span className="text-[10px] text-white/48 tabular-nums">
          {audioEffects.eqEnabled && audioEffects.eqPreset !== 'off'
            ? EQ_PRESETS.find((p) => p.id === audioEffects.eqPreset)?.label ?? '自定义'
            : '未开启'}
        </span>
      </div>

      {/* Preset pills */}
      <div className="mb-3 flex flex-wrap gap-1.5">
        {EQ_PRESETS.map((preset) => {
          const active = audioEffects.eqPreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSelectEqPreset(preset.id)}
              className={[
                'rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-all',
                active
                  ? 'border-violet-300/45 bg-violet-500/28 text-white shadow-[0_0_12px_rgba(139,92,246,0.22)]'
                  : 'border-white/12 bg-white/[0.04] text-white/66 hover:text-white',
              ].join(' ')}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* 5-band sliders */}
      <div className="grid grid-cols-5 gap-2">
        {EQ_BAND_LABELS.map((label, idx) => {
          const db = audioEffects.eqBands[idx] ?? 0;
          return (
            <label
              key={label}
              className="flex flex-col items-center gap-1 rounded-xl bg-black/22 px-1 py-1.5 text-center"
            >
              <span className="text-[9.5px] font-medium text-white/75 tabular-nums">
                {db > 0 ? `+${db}` : db}dB
              </span>
              <input
                type="range"
                aria-label={`EQ ${label}`}
                min={-8}
                max={8}
                step={1}
                value={db}
                onChange={(e) => onSetEqBand(idx, Number(e.target.value))}
                className="apple-glass-range w-full"
              />
              <span className="text-[9px] text-white/46">{label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
