import {
  Activity,
  AudioLines,
  Building2,
  Gauge,
  HardDrive,
  Headphones,
  Moon,
  SlidersHorizontal,
  Trash2,
  Volume2,
  Waves,
  X,
} from 'lucide-react';
import {
  QUALITY_SEGMENTS,
  formatAudioFxSummary,
} from '../../lib/audioEffects';
import type { SleepTimerMode } from '../../store/usePlayerStore';
import type { AudioEffectsConfig, AudioQuality, EqPresetId } from '../../types/music';
import { AudioEqSection } from './AudioEqSection';
import { useSpatialTransition } from '../../lib/useSpatialTransition';

interface AudioSettingsModalProps {
  open: boolean;
  quality: AudioQuality;
  audioEffects: AudioEffectsConfig;
  sleepTimerMode?: SleepTimerMode;
  sleepTimerRemainLabel?: string | null;
  cacheUsedMb?: number;
  cacheLimitMb?: number;
  onClose: () => void;
  onChangeQuality: (quality: AudioQuality) => void;
  onUpdateEffects: (patch: Partial<AudioEffectsConfig>) => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onSetEqBand: (index: number, db: number) => void;
  onSetSleepTimer?: (mode: SleepTimerMode, minutes?: number) => void;
  onSetCacheLimitMb?: (limitMb: number) => void;
  onClearCache?: () => void;
}

interface EffectToggleSpec {
  key: keyof Pick<
    AudioEffectsConfig,
    'spatialAudio' | 'concertHall' | 'stereoReverb' | 'compressor' | 'volumeNormalize' | 'replayGain'
  >;
  title: string;
  desc: string;
  Icon: typeof Headphones;
}

const DSP_TOGGLES: readonly EffectToggleSpec[] = [
  { key: 'spatialAudio', title: '耳机空间音效', desc: '像用音箱在听', Icon: Headphones },
  { key: 'concertHall', title: '音乐厅空间', desc: '如在厅堂中聆听', Icon: Building2 },
  { key: 'stereoReverb', title: '立体声混响', desc: '增添自然余韵', Icon: Waves },
  { key: 'compressor', title: '压缩器', desc: '轻声处也听得清', Icon: Gauge },
];

const LOUDNESS_TOGGLES: readonly EffectToggleSpec[] = [
  { key: 'volumeNormalize', title: '音量均衡', desc: '每首歌音量相近', Icon: Volume2 },
  {
    key: 'replayGain',
    title: 'ReplayGain 响度标签',
    desc: '按音频响度标签调平（即将支持）',
    Icon: Activity,
  },
];

function AppleSwitch({
  checked,
  label,
  onToggle,
}: {
  checked: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={onToggle}
      className={[
        'relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-200',
        checked
          ? 'border-violet-300/45 bg-violet-500/72'
          : 'border-white/14 bg-white/12',
      ].join(' ')}
    >
      <span
        className={[
          'pointer-events-none block h-[16px] w-[16px] rounded-full bg-white shadow-sm transition-transform duration-200',
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]',
        ].join(' ')}
      />
    </button>
  );
}

export function AudioSettingsModal({
  open,
  quality,
  audioEffects,
  sleepTimerMode = 'off',
  sleepTimerRemainLabel = null,
  cacheUsedMb = 0,
  cacheLimitMb = 1024,
  onClose,
  onChangeQuality,
  onUpdateEffects,
  onSelectEqPreset,
  onSetEqBand,
  onSetSleepTimer,
  onSetCacheLimitMb,
  onClearCache,
}: AudioSettingsModalProps) {
  const spatial = useSpatialTransition(open, '[data-testid="stage-audio-settings-btn"], [data-testid="spectrum-capsule"]', 'bl');
  if (!spatial.shouldRender) return null;

  const activeQualityMeta =
    QUALITY_SEGMENTS.find((q) => q.id === quality) ?? QUALITY_SEGMENTS[2];

  const renderToggleRow = (spec: EffectToggleSpec) => {
    const enabled = audioEffects[spec.key];
    const Icon = spec.Icon;
    return (
      <div
        key={spec.key}
        className="flex items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 transition-colors hover:bg-white/[0.04]"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/[0.06] text-white/78">
            <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
          </span>
          <div className="min-w-0">
            <p className="truncate text-[12px] font-medium text-white/92">{spec.title}</p>
            <p className="truncate text-[10px] text-white/50">{spec.desc}</p>
          </div>
        </div>
        <AppleSwitch
          checked={enabled}
          label={spec.title}
          onToggle={() => onUpdateEffects({ [spec.key]: !enabled })}
        />
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/52 px-3 py-3 sm:px-6"
      style={spatial.backdropStyle}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="播放与音质"
        data-testid="audio-settings-modal"
        ref={spatial.panelRef as React.RefObject<HTMLDivElement>}
        style={spatial.panelStyle}
        onClick={(e) => e.stopPropagation()}
        className="apple-glass-panel flex max-h-[90vh] w-full max-w-[620px] flex-col overflow-hidden rounded-[22px] text-[#f5f5f7]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-4 py-2.5 sm:px-5">
          <div className="flex min-w-0 items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-violet-200" strokeWidth={1.8} />
            <h2 className="truncate text-[14.5px] font-semibold tracking-tight text-white">
              播放与音质
            </h2>
            <span className="hidden truncate rounded-full bg-white/8 px-2 py-0.5 text-[10px] text-white/58 sm:inline-block">
              {formatAudioFxSummary(audioEffects)}
            </span>
          </div>
          <button
            type="button"
            aria-label="关闭音质与音效设置"
            onClick={onClose}
            className="apple-dock-btn h-7 w-7 bg-white/8 text-white/78 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body: 2-column compact landscape layout */}
        <div className="glass-scroll grid min-h-0 flex-1 gap-3 overflow-y-auto p-3.5 sm:grid-cols-[1.08fr_0.92fr] sm:p-4">
          {/* Left Column: Preferred Quality + EQ */}
          <div className="flex min-w-0 flex-col gap-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
              <p className="mb-2 text-[11px] font-medium text-white/62">首选音质</p>
              <div
                role="group"
                aria-label="首选音质选择"
                className="grid grid-cols-4 gap-1 rounded-xl border border-white/10 bg-black/28 p-1"
              >
                {QUALITY_SEGMENTS.map((seg) => {
                  const active = quality === seg.id;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => onChangeQuality(seg.id)}
                      className={[
                        'flex flex-col items-center justify-center rounded-lg px-1 py-1.5 text-center transition-all',
                        active
                          ? 'border border-violet-300/45 bg-violet-400/24 text-white shadow-inner'
                          : 'border border-transparent text-white/64 hover:text-white',
                      ].join(' ')}
                    >
                      <span className="text-[11px] font-semibold leading-tight">
                        {seg.title}
                      </span>
                      <span className="mt-0.5 text-[9.5px] opacity-72">{seg.spec}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px]">
                <div className="flex items-center gap-1.5">
                  <span className="rounded-md border border-violet-300/35 bg-violet-500/18 px-1.5 py-0.5 text-[9.5px] font-semibold text-violet-100">
                    {activeQualityMeta.title}
                  </span>
                  <span className="text-white/82">{activeQualityMeta.summary}</span>
                </div>
                <span className="shrink-0 text-white/46 tabular-nums">
                  {activeQualityMeta.hourlySize}
                </span>
              </div>
              <p className="mt-1.5 text-[9.5px] text-white/42">
                播放源没有这一档时，优先换成低一档里最接近的。
              </p>
            </div>

            <AudioEqSection
              audioEffects={audioEffects}
              onSelectEqPreset={onSelectEqPreset}
              onSetEqBand={onSetEqBand}
            />
          </div>

          {/* Right Column: Sound Effects + Crossfade + Loudness */}
          <div className="flex min-w-0 flex-col gap-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-2">
              <p className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-white/58">音效</p>
              <div className="divide-y divide-white/[0.06]">
                {DSP_TOGGLES.map(renderToggleRow)}
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[12px] font-medium text-white/90">
                  <AudioLines className="h-3.5 w-3.5 text-sky-200" strokeWidth={1.8} />
                  <span>歌曲淡入淡出</span>
                </span>
                <span
                  data-testid="crossfade-readout"
                  className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-medium text-white/85 tabular-nums"
                >
                  {audioEffects.crossfadeSec > 0 ? `${audioEffects.crossfadeSec} 秒` : '关闭'}
                </span>
              </div>
              <input
                type="range"
                aria-label="歌曲淡入淡出时长"
                min={0}
                max={8}
                step={0.5}
                value={audioEffects.crossfadeSec}
                onChange={(e) =>
                  onUpdateEffects({ crossfadeSec: Number(e.target.value) })
                }
                className="apple-glass-range w-full"
              />
              <div className="mt-0.5 flex justify-between text-[9px] text-white/40 tabular-nums">
                <span>关闭</span>
                <span>4s</span>
                <span>8s</span>
              </div>
            </div>

            <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-2">
              <p className="px-2 pt-1 pb-0.5 text-[11px] font-medium text-white/58">
                切歌与音量
              </p>
              <div className="divide-y divide-white/[0.06]">
                {LOUDNESS_TOGGLES.map(renderToggleRow)}
              </div>
            </div>

            {onSetSleepTimer && (
              <div
                data-testid="sleep-timer-section"
                className="rounded-2xl border border-white/10 bg-white/[0.04] p-3"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium text-white/90">
                    <Moon className="h-3.5 w-3.5 text-amber-200" strokeWidth={1.8} />
                    <span>睡眠定时</span>
                  </span>
                  <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium text-amber-100/90 tabular-nums">
                    {sleepTimerMode === 'off'
                      ? '关闭'
                      : sleepTimerMode === 'end-of-album'
                        ? '播完本专'
                        : sleepTimerRemainLabel || '计时中'}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {[
                    { key: 'off', label: '关闭', mode: 'off' as const, mins: undefined },
                    { key: '15', label: '15分', mode: 'duration' as const, mins: 15 },
                    { key: '30', label: '30分', mode: 'duration' as const, mins: 30 },
                    { key: '60', label: '60分', mode: 'duration' as const, mins: 60 },
                    { key: 'album', label: '本专', mode: 'end-of-album' as const, mins: undefined },
                  ].map((opt) => {
                    const active =
                      (opt.mode === 'off' && sleepTimerMode === 'off') ||
                      (opt.mode === 'end-of-album' && sleepTimerMode === 'end-of-album');
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => onSetSleepTimer(opt.mode, opt.mins)}
                        className={[
                          'rounded-lg border py-1 text-[10.5px] font-medium transition-colors',
                          active
                            ? 'border-amber-200/45 bg-amber-400/22 text-amber-100'
                            : 'border-white/10 bg-white/[0.04] text-white/68 hover:text-white',
                        ].join(' ')}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {onSetCacheLimitMb && (
              <div
                data-testid="audio-cache-section"
                className="rounded-2xl border border-white/10 bg-white/[0.04] p-3"
              >
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[12px] font-medium text-white/90">
                    <HardDrive className="h-3.5 w-3.5 text-emerald-200" strokeWidth={1.8} />
                    <span>离线音频缓存</span>
                  </span>
                  <span className="text-[10px] text-white/55 tabular-nums">
                    {cacheUsedMb.toFixed(1)} / {cacheLimitMb} MB
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="grid flex-1 grid-cols-3 gap-1">
                    {[512, 1024, 2048].map((mb) => {
                      const active = cacheLimitMb === mb;
                      return (
                        <button
                          key={mb}
                          type="button"
                          onClick={() => onSetCacheLimitMb(mb)}
                          className={[
                            'rounded-lg border py-1 text-[10px] font-medium tabular-nums transition-colors',
                            active
                              ? 'border-emerald-300/45 bg-emerald-400/20 text-emerald-100'
                              : 'border-white/10 bg-white/[0.04] text-white/66 hover:text-white',
                          ].join(' ')}
                        >
                          {mb === 1024 ? '1 GB' : mb === 2048 ? '2 GB' : '512 MB'}
                        </button>
                      );
                    })}
                  </div>
                  <button
                    type="button"
                    aria-label="清理音频缓存"
                    onClick={() => onClearCache?.()}
                    className="apple-glass-chip inline-flex h-[26px] items-center gap-1 rounded-lg px-2 text-[10px] text-white/75 hover:text-rose-200"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>清理</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
