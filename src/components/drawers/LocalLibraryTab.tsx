import { useRef, useState } from 'react';
import {
  Compass,
  FolderOpen,
  HardDrive,
  Loader2,
  Smartphone,
} from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import type { Track } from '../../types/music';

interface LocalLibraryTabProps {
  existingLocalTracks: Track[];
  gravitySwitchEnabled?: boolean;
  onSetLocalTracks: (tracks: Track[]) => void;
  onSetGravitySwitchEnabled?: (enabled: boolean) => void;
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
  gravitySwitchEnabled = false,
  onSetLocalTracks,
  onSetGravitySwitchEnabled,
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

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={scanning}
          onClick={() => void handleScanMediaStore()}
          className="flex flex-col items-start gap-1.5 rounded-2xl border border-white/12 bg-white/[0.05] p-3 text-left transition-colors hover:border-white/25 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <span className="flex items-center gap-2 text-[12px] font-medium text-white/92">
            {scanning ? <Loader2 className="h-4 w-4 animate-spin" /> : <Smartphone className="h-4 w-4" strokeWidth={1.7} />}
            <span>扫描手机本地音乐</span>
          </span>
          <span className="text-[10.5px] text-white/50">
            通过 Android MediaStore 读取设备中的无损与 MP3 曲目
          </span>
        </button>

        <button
          type="button"
          disabled={importing}
          onClick={() => fileInputRef.current?.click()}
          className="flex flex-col items-start gap-1.5 rounded-2xl border border-white/12 bg-white/[0.05] p-3 text-left transition-colors hover:border-white/25 hover:bg-white/[0.08] disabled:opacity-50"
        >
          <span className="flex items-center gap-2 text-[12px] font-medium text-white/92">
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderOpen className="h-4 w-4" strokeWidth={1.7} />}
            <span>选择本地音频 / LRC 文件</span>
          </span>
          <span className="text-[10.5px] text-white/50">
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

      <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2">
        <div className="flex items-center gap-2.5">
          <HardDrive className="h-4 w-4 text-amber-200/80" strokeWidth={1.7} />
          <span className="text-[11.5px] text-white/75">
            当前已缓存本地音频曲目
          </span>
        </div>
        <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-medium text-white/88 tabular-nums">
          {existingLocalTracks.length} 首
        </span>
      </div>

      {onSetGravitySwitchEnabled && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
          <div className="flex items-center gap-2.5">
            <Compass className="h-4 w-4 text-white/70" strokeWidth={1.7} />
            <div className="flex flex-col">
              <span className="text-[12px] font-medium text-white/90">
                重力倾斜切歌模式
              </span>
              <span className="text-[10.5px] text-white/48">
                左右倾斜手机即可连续切换唱片，停稳后自动选中并播放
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
    </div>
  );
}
