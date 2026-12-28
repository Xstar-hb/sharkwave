import { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Headphones,
  Landmark,
  Minimize2,
  SlidersHorizontal,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import {
  CROSSFADE_PRESETS,
  EQ_BAND_LABELS,
  EQ_PRESETS,
  getEqPresetLabel,
} from '../../lib/audioEffects';
import { getQualityMeta, QUALITY_OPTIONS } from '../../lib/platformMeta';
import type { AudioEffectsConfig, AudioQuality, EqPresetId } from '../../types/music';

interface AudioSettingsModalProps {
  open: boolean;
  quality: AudioQuality;
  audioEffects: AudioEffectsConfig;
  onClose: () => void;
  onChangeQuality: (q: AudioQuality) => void;
  onUpdateEffects: (patch: Partial<AudioEffectsConfig>) => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onSetEqBand: (bandIdx: number, db: number) => void;
}

function GlassSwitch({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-label={label}
      aria-checked={checked}
      onClick={onToggle}
      className={[
        'relative inline-flex h-[26px] w-[46px] shrink-0 items-center rounded-full border p-[2px] transition-colors duration-250',
        checked
          ? 'border-violet-300/45 bg-violet-500/75'
          : 'border-white/14 bg-white/[0.12]',
      ].join(' ')}
    >
      <span
        className={[
          'h-[20px] w-[20px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.45)] transition-transform duration-250 ease-[cubic-bezier(0.22,1,0.36,1)]',
          checked ? 'translate-x-[20px]' : 'translate-x-0',
        ].join(' ')}
      />
    </button>
  );
}

export function AudioSettingsModal({
  open,
  quality,
  audioEffects,
  onClose,
  onChangeQuality,
  onUpdateEffects,
  onSelectEqPreset,
  onSetEqBand,
}: AudioSettingsModalProps) {
  const [eqExpanded, setEqExpanded] = useState(false);

  if (!open) return null;

  const activeQualityMeta = getQualityMeta(quality);
  const eqSummary =
    audioEffects.eqPreset === 'off'
      ? '均衡器 · 未开启'
      : `均衡器 · ${getEqPresetLabel(audioEffects.eqPreset)}`;

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/62 p-3 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="播放与音质"
        data-testid="audio-settings-modal"
        onClick={(e) => e.stopPropagation()}
        className="apple-glass-panel modal-pop-in flex max-h-[calc(100dvh-1.5rem)] w-[min(94vw,520px)] flex-col overflow-hidden rounded-[26px] text-[#f5f5f7]"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-white/10 px-5 py-3.5">
          <h2 className="text-[15px] font-semibold tracking-tight text-white">
            播放与音质
          </h2>
          <button
            type="button"
            aria-label="关闭播放与音质"
            onClick={onClose}
            className="apple-dock-btn h-8 w-8 text-white/68 hover:text-white"
          >
            <X className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </header>

        <div className="glass-scroll min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {/* Preferred Audio Quality */}
          <section className="space-y-2">
            <p className="text-[11.5px] font-medium text-white/58">首选音质</p>
            <div className="rounded-[20px] border border-white/12 bg-white/[0.05] p-2">
              <div className="grid grid-cols-4 gap-1.5">
                {QUALITY_OPTIONS.map((opt) => {
                  const selected =
                    quality === opt.id || (quality === 'low' && opt.id === 'standard');
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onChangeQuality(opt.id)}
                      className={[
                        'flex flex-col items-center justify-center rounded-[14px] border px-2 py-2.5 text-center transition-all',
                        selected
                          ? 'border-violet-300/55 bg-violet-400/28 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.28)]'
                          : 'border-transparent bg-transparent text-white/72 hover:bg-white/[0.06] hover:text-white',
                      ].join(' ')}
                    >
                      <span className="text-[12px] font-semibold leading-tight">
                        {opt.shortTitle}
                      </span>
                      <span className="mt-0.5 text-[10px] text-white/58 tabular-nums">
                        {opt.spec}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/8 px-2 pt-2.5 text-[11.5px]">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="shrink-0 rounded-full border border-violet-300/40 bg-violet-400/24 px-2 py-0.5 text-[10px] font-semibold text-violet-100">
                    {activeQualityMeta.badge}
                  </span>
                  <span className="truncate font-medium text-white/90">
                    {activeQualityMeta.desc}
                  </span>
                </div>
                <span className="shrink-0 text-[10.5px] text-white/55 tabular-nums">
                  {activeQualityMeta.hourlyData}
                </span>
              </div>
            </div>
            <p className="px-1 text-[10.5px] text-white/44">
              播放源没有这一档时，优先换成低一档里最接近的。
            </p>
          </section>

          {/* Audio DSP Effects */}
          <section className="space-y-2">
            <p className="text-[11.5px] font-medium text-white/58">音效</p>
            <div className="divide-y divide-white/8 overflow-hidden rounded-[20px] border border-white/12 bg-white/[0.05]">
              {/* Equalizer row */}
              <div>
                <button
                  type="button"
                  aria-expanded={eqExpanded}
                  onClick={() => setEqExpanded((v) => !v)}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <div className="flex items-center gap-3">
                    <SlidersHorizontal className="h-4 w-4 text-white/78" strokeWidth={1.7} />
                    <div>
                      <p className="text-[13px] font-medium text-white/94">调音</p>
                      <p className="text-[11px] text-white/52">{eqSummary}</p>
                    </div>
                  </div>
                  {eqExpanded ? (
                    <ChevronDown className="h-4 w-4 text-white/48" />
                  ) : (
                    <ChevronRight className="h-4 w-4 text-white/48" />
                  )}
                </button>

                {eqExpanded && (
                  <div className="space-y-3 border-t border-white/8 bg-black/22 px-4 py-3">
                    <div className="flex flex-wrap gap-1.5">
                      {EQ_PRESETS.map((preset) => {
                        const active = audioEffects.eqPreset === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => onSelectEqPreset(preset.id)}
                            className={[
                              'rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-colors',
                              active
                                ? 'border-violet-300/50 bg-violet-500/35 text-white'
                                : 'border-white/12 bg-white/[0.05] text-white/68 hover:text-white',
                            ].join(' ')}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>

                    <div className="space-y-2">
                      {EQ_BAND_LABELS.map((freq, idx) => {
                        const db = audioEffects.eqBands[idx] ?? 0;
                        return (
                          <label key={freq} className="flex items-center gap-3 text-[11px]">
                            <span className="w-11 shrink-0 text-white/62 tabular-nums">
                              {freq}
                            </span>
                            <input
                              type="range"
                              aria-label={`${freq} 均衡增益`}
                              min={-12}
                              max={12}
                              step={1}
                              value={db}
                              onChange={(e) => onSetEqBand(idx, Number(e.target.value))}
                              className="apple-glass-range flex-1"
                            />
                            <span className="w-11 shrink-0 text-right text-white/78 tabular-nums">
                              {db > 0 ? `+${db}` : db} dB
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex items-center gap-3">
                  <Headphones className="h-4 w-4 text-white/78" strokeWidth={1.7} />
                  <div>
                    <p className="text-[13px] font-medium text-white/94">耳机空间音效</p>
                    <p className="text-[11px] text-white/52">像用音箱在听</p>
                  </div>
                </div>
                <GlassSwitch
                  label="耳机空间音效"
                  checked={audioEffects.spatialAudio}
                  onToggle={() =>
                    onUpdateEffects({ spatialAudio: !audioEffects.spatialAudio })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex items-center gap-3">
                  <Landmark className="h-4 w-4 text-white/78" strokeWidth={1.7} />
                  <div>
                    <p className="text-[13px] font-medium text-white/94">音乐厅空间</p>
                    <p className="text-[11px] text-white/52">如在厅堂中聆听</p>
                  </div>
                </div>
                <GlassSwitch
                  label="音乐厅空间"
                  checked={audioEffects.concertHall}
                  onToggle={() =>
                    onUpdateEffects({ concertHall: !audioEffects.concertHall })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex items-center gap-3">
                  <Waves className="h-4 w-4 text-white/78" strokeWidth={1.7} />
                  <div>
                    <p className="text-[13px] font-medium text-white/94">立体声混响</p>
                    <p className="text-[11px] text-white/52">增添自然余韵</p>
                  </div>
                </div>
                <GlassSwitch
                  label="立体声混响"
                  checked={audioEffects.stereoReverb}
                  onToggle={() =>
                    onUpdateEffects({ stereoReverb: !audioEffects.stereoReverb })
                  }
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex items-center gap-3">
                  <Minimize2 className="h-4 w-4 text-white/78" strokeWidth={1.7} />
                  <div>
                    <p className="text-[13px] font-medium text-white/94">压缩器</p>
                    <p className="text-[11px] text-white/52">轻声处也听得清</p>
                  </div>
                </div>
                <GlassSwitch
                  label="压缩器"
                  checked={audioEffects.compressor}
                  onToggle={() =>
                    onUpdateEffects({ compressor: !audioEffects.compressor })
                  }
                />
              </div>
            </div>
          </section>

          {/* Transition Crossfade & Volume */}
          <section className="space-y-2">
            <p className="text-[11.5px] font-medium text-white/58">切歌与音量</p>
            <div className="divide-y divide-white/8 overflow-hidden rounded-[20px] border border-white/12 bg-white/[0.05]">
              <div className="space-y-2.5 px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-medium text-white/94">歌曲淡入淡出</p>
                    <p className="text-[11px] text-white/52">切歌时柔和过渡音量</p>
                  </div>
                  <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/88 tabular-nums">
                    {audioEffects.crossfadeSec <= 0 ? '关闭' : `${audioEffects.crossfadeSec} 秒`}
                  </span>
                </div>

                <input
                  type="range"
                  aria-label="歌曲淡入淡出时间"
                  min={0}
                  max={8}
                  step={0.5}
                  value={audioEffects.crossfadeSec}
                  onChange={(e) =>
                    onUpdateEffects({ crossfadeSec: Number(e.target.value) })
                  }
                  className="apple-glass-range w-full"
                />

                <div className="flex flex-wrap gap-1.5">
                  {CROSSFADE_PRESETS.map((sec) => {
                    const active = Math.abs(audioEffects.crossfadeSec - sec) < 0.01;
                    return (
                      <button
                        key={sec}
                        type="button"
                        aria-pressed={active}
                        onClick={() => onUpdateEffects({ crossfadeSec: sec })}
                        className={[
                          'rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium tabular-nums transition-colors',
                          active
                            ? 'border-violet-300/50 bg-violet-500/35 text-white'
                            : 'border-white/12 bg-white/[0.05] text-white/68 hover:text-white',
                        ].join(' ')}
                      >
                        {sec === 0 ? '关闭' : `${sec}s`}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                <div className="flex items-center gap-3">
                  <Volume2 className="h-4 w-4 text-white/78" strokeWidth={1.7} />
                  <div>
                    <p className="text-[13px] font-medium text-white/94">音量均衡</p>
                    <p className="text-[11px] text-white/52">每首歌响度更相近</p>
                  </div>
                </div>
                <GlassSwitch
                  label="音量均衡"
                  checked={audioEffects.volumeNormalize}
                  onToggle={() =>
                    onUpdateEffects({ volumeNormalize: !audioEffects.volumeNormalize })
                  }
                />
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
