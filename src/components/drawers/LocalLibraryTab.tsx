import { useRef, useState } from 'react';
import {
  Compass,
  FolderOpen,
  Loader2,
  Smartphone,
  SmartphoneCharging,
  Volume2,
} from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import type { Track } from '../../types/music';

interface LocalLibraryTabProps {
  existingLocalTracks: Track[];
  orientationLocked: boolean;
  gravitySwitchEnabled?: boolean;
  wheelSoundEnabled?: boolean;
  onSetLocalTracks: (tracks: Track[]) => void;
  onSetOrientationLocked: (locked: boolean) => void;
  onSetGravitySwitchEnabled?: (enabled: boolean) => void;
  onSetWheelSoundEnabled?: (enabled: boolean) => void;
  onStatusMessage: (msg: string) => void;
}

function mergeTracks(existing: Track[], incoming: Track[]): Track[] {
  const map = new Map<string, Track>();
  for (const track of existing) {
    map.set(track.id, track);
  }
  for (const track of incoming) {
    map.set(track.id, track);
  }
  return Array.from(map.values());
}

export function LocalLibraryTab({
  existingLocalTracks,
  orientationLocked,
  gravitySwitchEnabled = false,
  wheelSoundEnabled = true,
  onSetLocalTracks,
  onSetOrientationLocked,
  onSetGravitySwitchEnabled,
  onSetWheelSoundEnabled,
  onStatusMessage,
}: LocalLibraryTabProps) {
  const [scanning, setScanning] = useState(false);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleScanMediaStore = async () => {
    setScanning(true);
    try {
      const result = await audioEngine.scanLocalAudio();
      if (!result.granted) {
        onStatusMessage('未获得本地音频读取权限，请在系统设置中开启');
        return;
      }
      if (result.tracks.length === 0) {
        onStatusMessage('未扫描到新的本地音频文件（桌面端可使用下方文件选择）');
        return;
      }
      onSetLocalTracks(mergeTracks(existingLocalTracks, result.tracks));
      onStatusMessage(`已扫描到 ${result.tracks.length} 首本地音频`);
    } catch (err) {
      onStatusMessage(err instanceof Error ? err.message : '扫描本地音乐失败');
    } finally {
      setScanning(false);
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) {
      return;
    }
    setImporting(true);
    try {
      const imported = await audioEngine.importLocalWebFiles(files);
      e.target.value = '';
      if (imported.length === 0) {
        onStatusMessage('所选文件中未找到支持的音频格式');
        return;
      }
      onSetLocalTracks(mergeTracks(existingLocalTracks, imported));
      onStatusMessage(`已导入 ${imported.length} 首本地音频`);
    } catch (err) {
      onStatusMessage(err instanceof Error ? err.message : '导入本地音频失败');
    } finally {
      setImporting(false);
    }
  };

  const handleToggleOrientation = () => {
    const next = !orientationLocked;
    onSetOrientationLocked(next);
    void audioEngine.setOrientationLock(next);
    onStatusMessage(next ? '已锁定横屏方向 (sensorLandscape)' : '已解除横屏方向锁定');
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={scanning}
          onClick={() => void handleScanMediaStore()}
          className="flex flex-col items-start gap-1.5 rounded-2xl border border-white/12 bg-white/[0.05] p-3.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <span className="flex items-center gap-2 text-[12.5px] font-medium text-white/92">
            {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" strokeWidth={1.7} />}
            <span>扫描手机本地音乐</span>
          </span>
          <span className="text-[11px] text-white/50">
            通过 Android MediaStore 读取设备中的无损与 MP3 曲目
          </span>
        </button>

        <button
          type="button"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
          className="flex flex-col items-start gap-1.5 rounded-2xl border border-white/12 bg-white/[0.05] p-3.5 text-left transition-colors hover:border-white/25 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <span className="flex items-center gap-2 text-[12.5px] font-medium text-white/92">
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderOpen className="h-4 w-4" strokeWidth={1.7} />}
            <span>选择本地音频 / LRC 文件</span>
          </span>
          <span className="text-[11px] text-white/50">
            支持多选音频与同名 .lrc 歌词文件配对导入
          </span>
        </button>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="audio/*,.lrc"
          onChange={(e) => void handleFilesSelected(e)}
          className="hidden"
        />
      </div>

      <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
        <div className="flex items-center gap-2.5">
          <SmartphoneCharging className="h-4 w-4 text-white/70" strokeWidth={1.7} />
          <div className="flex flex-col">
            <span className="text-[12.5px] font-medium text-white/90">
              横屏方向锁定 (sensorLandscape)
            </span>
            <span className="text-[10.5px] text-white/48">
              当前已缓存本地曲目 {existingLocalTracks.length} 首
            </span>
          </div>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={orientationLocked}
          aria-label="横屏方向锁定"
          onClick={handleToggleOrientation}
          className={[
            'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors',
            orientationLocked
              ? 'border-emerald-300/40 bg-emerald-500/45'
              : 'border-white/16 bg-white/10',
          ].join(' ')}
        >
          <span
            className={[
              'inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform',
              orientationLocked ? 'translate-x-5' : 'translate-x-0.5',
            ].join(' ')}
          />
        </button>
      </div>

      {onSetGravitySwitchEnabled && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5">
            <Compass className="h-4 w-4 text-white/70" strokeWidth={1.7} />
            <div className="flex flex-col">
              <span className="text-[12.5px] font-medium text-white/90">
                重力倾斜切歌模式
              </span>
              <span className="text-[10.5px] text-white/48">
                横屏左右倾斜手机即可流畅切换唱片，停稳后自动播放
              </span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={gravitySwitchEnabled}
            aria-label="重力倾斜切歌模式"
            onClick={() => {
              const next = !gravitySwitchEnabled;
              onSetGravitySwitchEnabled(next);
              onStatusMessage(next ? '已开启重力倾斜切歌模式' : '已关闭重力倾斜切歌模式');
            }}
            className={[
              'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors',
              gravitySwitchEnabled
                ? 'border-emerald-300/40 bg-emerald-500/45'
                : 'border-white/16 bg-white/10',
            ].join(' ')}
          >
            <span
              className={[
                'inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform',
                gravitySwitchEnabled ? 'translate-x-5' : 'translate-x-0.5',
              ].join(' ')}
            />
          </button>
        </div>
      )}

      {onSetWheelSoundEnabled && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5">
            <Volume2 className="h-4 w-4 text-white/70" strokeWidth={1.7} />
            <div className="flex flex-col">
              <span className="text-[12.5px] font-medium text-white/90">
                拨轮机械微响（类似苹果闹钟）
              </span>
              <span className="text-[10.5px] text-white/48">
                滑动唱片每经过一个刻度配合马达震动发出轻脆咔哒声
              </span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={wheelSoundEnabled}
            aria-label="拨轮机械微响"
            onClick={() => {
              const next = !wheelSoundEnabled;
              onSetWheelSoundEnabled(next);
              onStatusMessage(next ? '已开启拨轮音效' : '已关闭拨轮音效');
            }}
            className={[
              'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors',
              wheelSoundEnabled
                ? 'border-emerald-300/40 bg-emerald-500/45'
                : 'border-white/16 bg-white/10',
            ].join(' ')}
          >
            <span
              className={[
                'inline-block h-4.5 w-4.5 rounded-full bg-white shadow transition-transform',
                wheelSoundEnabled ? 'translate-x-5' : 'translate-x-0.5',
              ].join(' ')}
            />
          </button>
        </div>
      )}
    </div>
  );
}
