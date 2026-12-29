import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import type { UpdateDownloadProgressEvent } from '../../audio/nativeBridge';
import { APP_BUILD_CODE, APP_VERSION } from '../../lib/appMeta';
import {
  applyBackupSnapshot,
  downloadBackupFile,
} from '../../lib/dataBackup';
import type { ReleaseCheckResult } from '../../services/appUpdater';
import { useSpatialTransition } from '../../lib/useSpatialTransition';

interface BrandMenuModalProps {
  open: boolean;
  currentVersion?: string;
  accountCount: number;
  syncedAlbumCount: number;
  playlistCount: number;
  cacheSummary?: string;
  releaseInfo: ReleaseCheckResult | null;
  checkingUpdate: boolean;
  updateError: string | null;
  downloadState: UpdateDownloadProgressEvent | null;
  autoCheckUpdate: boolean;
  onClose: () => void;
  onCheckUpdate: () => void;
  onStartUpdate: () => void;
  onCancelDownload: () => void;
  onResumeInstall: () => void;
  onToggleAutoCheck: (enabled: boolean) => void;
  onOpenStandby: () => void;
  onStatusMessage: (msg: string) => void;
}

function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function BrandMenuModal({
  open,
  currentVersion = APP_VERSION,
  accountCount,
  syncedAlbumCount,
  playlistCount,
  cacheSummary,
  releaseInfo,
  checkingUpdate,
  updateError,
  downloadState,
  autoCheckUpdate,
  onClose,
  onCheckUpdate,
  onStartUpdate,
  onCancelDownload,
  onResumeInstall,
  onToggleAutoCheck,
  onOpenStandby,
  onStatusMessage,
}: BrandMenuModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const spatial = useSpatialTransition(open, '[data-testid="brand-menu-trigger"]', 'tl');

  if (!spatial.shouldRender) return null;

  const isDownloading =
    downloadState?.stage === 'downloading' || downloadState?.stage === 'verifying';
  const needsPermission = downloadState?.stage === 'permission-required';
  const hasUpdate = Boolean(releaseInfo?.hasUpdate);

  const handleExport = () => {
    setVaultError(null);
    try {
      downloadBackupFile();
      onStatusMessage('已导出数据备份快照（不含账号登录凭据与私密会话）');
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : '导出备份失败');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVaultError(null);
    try {
      const text = await file.text();
      const summary = applyBackupSnapshot(text);
      onStatusMessage(
        `已恢复 ${summary.accountCount} 个账号、${summary.playlistCount} 个歌单、${summary.albumCount} 张专辑（本地登录状态已保留）`,
      );
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : '导入备份失败');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-start justify-start bg-black/45 p-2.5 pt-[max(2.75rem,var(--safe-top))] sm:p-4 sm:pt-12"
      style={spatial.backdropStyle}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="SharkWave 应用菜单与更新"
        data-testid="brand-menu-modal"
        ref={spatial.panelRef as React.RefObject<HTMLDivElement>}
        style={spatial.panelStyle}
        onClick={(e) => e.stopPropagation()}
        className="apple-glass-panel flex max-h-[calc(100dvh-3.4rem)] w-[min(86vw,372px)] flex-col overflow-hidden rounded-[18px] text-[#f5f5f7]"
      >
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-bold tracking-[0.18em] text-white">
                SHARKWAVE
              </h2>
              <span className="rounded-full border border-white/18 bg-white/10 px-2 py-0.5 text-[9.5px] font-medium text-white/84 tabular-nums">
                v{currentVersion}
              </span>
            </div>
            <p className="mt-0.5 text-[9.5px] text-white/50 tabular-nums">
              Build #{APP_BUILD_CODE} · 已连 {accountCount} 平台 · {syncedAlbumCount} 专辑 · {playlistCount} 歌单
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭应用菜单"
            onClick={onClose}
            className="apple-dock-btn h-7 w-7 text-white/65 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="glass-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
          {/* Software Update Section */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[12px] font-semibold text-white/92">
                <Sparkles className="h-3.5 w-3.5 text-amber-300" strokeWidth={1.8} />
                <span>版本与自动更新</span>
              </span>
              <button
                type="button"
                disabled={checkingUpdate || isDownloading}
                onClick={onCheckUpdate}
                className="apple-glass-chip inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[10.5px] text-white/85 disabled:opacity-45"
              >
                <RefreshCw
                  className={['h-3 w-3', checkingUpdate ? 'animate-spin' : ''].join(' ')}
                />
                <span>{checkingUpdate ? '检测中…' : '检查更新'}</span>
              </button>
            </div>

            {updateError && (
              <p role="alert" className="mt-2 rounded-lg border border-rose-400/25 bg-rose-500/12 px-2.5 py-1 text-[10.5px] text-rose-100">
                {updateError}
              </p>
            )}

            {releaseInfo && !updateError && (
              <div className="mt-2 rounded-xl border border-white/10 bg-black/26 p-2.5">
                {hasUpdate ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11.5px] font-semibold text-amber-200">
                        发现新版本 v{releaseInfo.latestVersion}
                      </span>
                      {releaseInfo.apkAsset?.size ? (
                        <span className="text-[10px] text-white/50 tabular-nums">
                          {formatBytesMb(releaseInfo.apkAsset.size)}
                        </span>
                      ) : null}
                    </div>
                    {releaseInfo.notes && (
                      <p className="mt-1 line-clamp-3 whitespace-pre-line text-[10px] leading-relaxed text-white/62">
                        {releaseInfo.notes}
                      </p>
                    )}
                    {isDownloading && downloadState && (
                      <div className="mt-2">
                        <div className="mb-1 flex items-center justify-between text-[10px] text-white/75 tabular-nums">
                          <span>
                            {downloadState.stage === 'verifying'
                              ? '正在校验安装包…'
                              : `下载中 ${downloadState.percent}%`}
                          </span>
                          <span>
                            {formatBytesMb(downloadState.downloadedBytes)}
                            {downloadState.totalBytes > 0
                              ? ` / ${formatBytesMb(downloadState.totalBytes)}`
                              : ''}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/14">
                          <div
                            className="h-full rounded-full bg-amber-300 transition-[width] duration-150"
                            style={{ width: `${Math.max(4, downloadState.percent)}%` }}
                          />
                        </div>
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-1.5">
                      {isDownloading ? (
                        <button
                          type="button"
                          onClick={onCancelDownload}
                          className="apple-glass-pill h-7 flex-1 rounded-full text-[10.5px] font-medium text-white/85"
                        >
                          取消下载
                        </button>
                      ) : needsPermission ? (
                        <button
                          type="button"
                          onClick={onResumeInstall}
                          className="h-7 flex-1 rounded-full bg-amber-300 text-[10.5px] font-semibold text-[#111115]"
                        >
                          授权完成后继续安装
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onStartUpdate}
                          className="inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-full bg-white text-[10.5px] font-semibold text-[#111115] active:scale-96"
                        >
                          <Download className="h-3 w-3" />
                          <span>立即自动更新</span>
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="flex items-center gap-1.5 text-[11px] text-emerald-200/90">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>当前已是最新版本 v{currentVersion}</span>
                  </p>
                )}
              </div>
            )}

            <div className="mt-2 flex items-center justify-between gap-2 text-[10.5px] text-white/62">
              <span className="flex items-center gap-1">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-300/85" />
                <span>v0.9.5 起覆盖升级完整保留登录与曲库</span>
              </span>
            </div>

            <div className="mt-2 flex items-center justify-between border-t border-white/8 pt-2">
              <span className="text-[11px] text-white/76">启动时自动检查更新</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoCheckUpdate}
                aria-label="启动时自动检查更新"
                onClick={() => onToggleAutoCheck(!autoCheckUpdate)}
                className={[
                  'relative inline-flex h-[20px] w-[36px] shrink-0 cursor-pointer items-center rounded-full border transition-colors',
                  autoCheckUpdate
                    ? 'border-amber-200/45 bg-amber-400/70'
                    : 'border-white/14 bg-white/12',
                ].join(' ')}
              >
                <span
                  className={[
                    'block h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-transform',
                    autoCheckUpdate ? 'translate-x-[18px]' : 'translate-x-[2px]',
                  ].join(' ')}
                />
              </button>
            </div>
          </section>

          {/* StandBy Mode Shortcut */}
          <button
            type="button"
            data-testid="open-standby-btn"
            onClick={() => {
              onClose();
              onOpenStandby();
            }}
            className="flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-2.5 py-2 text-left transition-colors hover:border-white/22 hover:bg-white/[0.08]"
          >
            <div className="flex items-center gap-2">
              <span className="flex h-6 w-6 items-center justify-center rounded-lg border border-white/12 bg-white/[0.06] text-sky-200">
                <Clock className="h-3.5 w-3.5" strokeWidth={1.8} />
              </span>
              <div>
                <p className="text-[11.5px] font-medium text-white/92">桌面摆件模式 (StandBy)</p>
                <p className="text-[9.5px] text-white/50">大号数字时钟 · 旋转唱片 · 单行歌词</p>
              </div>
            </div>
            <span className="text-[10px] text-white/45">开启</span>
          </button>

          {/* Data Vault (Export / Import Backup) */}
          <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-[11.5px] font-semibold text-white/92">
                <HardDrive className="h-3.5 w-3.5 text-sky-200" strokeWidth={1.8} />
                <span>数据保险箱</span>
              </span>
              {cacheSummary && (
                <span className="text-[9.5px] text-white/50 tabular-nums">{cacheSummary}</span>
              )}
            </div>
            <p className="mt-0.5 text-[9.5px] leading-snug text-white/52">
              一键导出或恢复三平台账号资料、同步歌单、专辑与音效偏好；导出默认不包含登录凭据与私密会话，安全导入不会清除本地登录状态。
            </p>
            {vaultError && (
              <p role="alert" className="mt-1 rounded-lg border border-rose-400/25 bg-rose-500/12 px-2 py-0.5 text-[9.5px] text-rose-100">
                {vaultError}
              </p>
            )}
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="backup-export-btn"
                onClick={handleExport}
                className="apple-glass-chip inline-flex h-7 items-center justify-center gap-1.5 rounded-full text-[10.5px] font-medium text-white/88"
              >
                <Download className="h-3 w-3" />
                <span>导出备份</span>
              </button>
              <button
                type="button"
                data-testid="backup-import-btn"
                onClick={() => fileInputRef.current?.click()}
                className="apple-glass-chip inline-flex h-7 items-center justify-center gap-1.5 rounded-full text-[10.5px] font-medium text-white/88"
              >
                <Upload className="h-3 w-3" />
                <span>恢复备份</span>
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
          </section>
        </div>
      </div>
    </div>
  );
}
