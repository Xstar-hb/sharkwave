import { useLayoutEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ChevronRight,
  Download,
  HardDrive,
  RefreshCw,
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
import '../../styles/glassPolish.css';

interface BrandMenuModalProps {
  open: boolean;
  showUpdates?: boolean;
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
  showUpdates = false,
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
  const [backupOpen, setBackupOpen] = useState(false);
  const [updatesOpen, setUpdatesOpen] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const spatial = useSpatialTransition(open, '[data-testid="brand-menu-trigger"]', 'tl');

  const sectionRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!open || !showUpdates || !spatial.shouldRender) return;
    setUpdatesOpen(true);
    const section = sectionRef.current;
    if (section) {
      section.scrollIntoView?.({ block: 'start', behavior: 'instant' });
      section.querySelector<HTMLButtonElement>('[data-check-update]')?.focus({ preventScroll: true });
    }
  }, [open, showUpdates, spatial.shouldRender]);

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
      className="brand-menu-backdrop fixed inset-0 z-[90] flex items-start justify-start bg-black/15"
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
        className="apple-glass-panel brand-menu-panel flex w-[min(82vw,284px)] flex-col overflow-hidden rounded-[23px] text-[#f5f5f7]"
      >
        {/* Header: version, build and connected library stats */}
        <div className="flex shrink-0 items-start justify-between gap-2 px-3.5 pt-2 pb-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-[15px] font-semibold tracking-[-0.025em] text-white">
                SharkWave
              </h2>
              <span className="rounded-full border border-white/18 bg-white/10 px-2 py-0.5 text-[11px] font-medium text-white/84 tabular-nums">
                v{currentVersion}
              </span>
            </div>
            <p
              data-testid="brand-menu-stats"
              className="mt-0.5 text-[11px] leading-snug text-white/50 tabular-nums"
            >
              <span className="sr-only">Build #{APP_BUILD_CODE} · </span>已连 {accountCount} 平台 · {syncedAlbumCount} 专辑 · {playlistCount} 歌单
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭应用菜单"
            onClick={onClose}
            className="apple-dock-btn brand-menu-icon-btn h-7 w-7 shrink-0 text-white/65 hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {/* Body: ordered StandBy → Backup/Restore → Update, scrollable on long text/short landscape */}
        <div className="glass-scroll brand-menu-scroll flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-2.5">
          {/* 1. StandBy desktop widget shortcut */}
          <button
            type="button"
            data-menu-section="standby"
            data-testid="open-standby-btn"
            onClick={() => {
              onClose();
              onOpenStandby();
            }}
            className="brand-menu-row flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.04] px-2.5 py-2 text-left transition-colors hover:border-white/22 hover:bg-white/[0.08]"
          >
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-white/12 bg-white/[0.06] text-sky-200">
                <Clock className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-medium text-white/92">桌面摆件</p>
              </div>
            </div>
            <ChevronRight className="h-4 w-4 text-white/50" aria-hidden="true" />
          </button>

          {/* 2. Backup & restore */}
          <section
            data-menu-section="backup"
            data-testid="brand-menu-backup-section"
            aria-labelledby="brand-menu-backup-title"
            className="rounded-2xl border border-white/10 bg-white/[0.04] p-2.5"
          >
            <button type="button" className="flex min-h-11 w-full items-center gap-2"
              aria-expanded={backupOpen} onClick={() => setBackupOpen(value => !value)}>
              <span
                id="brand-menu-backup-title"
                className="flex items-center gap-1.5 text-[13px] font-semibold text-white/92"
              >
                <HardDrive className="brand-symbol h-3.5 w-3.5 text-sky-200" strokeWidth={1.8} aria-hidden="true" />
                <span>备份恢复</span>
              </span>
              {cacheSummary && (
                <span className="ml-auto shrink-0 text-[11px] text-white/50 tabular-nums">
                  {cacheSummary}
                </span>
              )}
              <ChevronRight className={backupOpen ? 'h-4 w-4 rotate-90' : 'h-4 w-4'} aria-hidden="true" />
            </button>
            <div hidden={!backupOpen}>
            <p className="mt-1 text-[11px] leading-snug text-white/65">
              <span className="sr-only">导出三平台账号、歌单、专辑与偏好。</span>不含登录凭据与私密会话，恢复保留本地登录。
            </p>
            {vaultError && (
              <p
                role="alert"
                className="mt-1 rounded-lg border border-rose-400/25 bg-rose-500/12 px-2 py-0.5 text-[11px] text-rose-100"
              >
                {vaultError}
              </p>
            )}
            <div className="mt-1.5 grid grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="backup-export-btn"
                onClick={handleExport}
                className="apple-glass-chip brand-menu-action inline-flex h-7 items-center justify-center gap-1.5 rounded-full text-[12px] font-medium text-white/88"
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                <span>导出备份</span>
              </button>
              <button
                type="button"
                data-testid="backup-import-btn"
                onClick={() => fileInputRef.current?.click()}
                className="apple-glass-chip brand-menu-action inline-flex h-7 items-center justify-center gap-1.5 rounded-full text-[12px] font-medium text-white/88"
              >
                <Upload className="h-3 w-3" aria-hidden="true" />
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
            </div>
          </section>

          {/* 3. Version & update */}
          <section
            ref={sectionRef}
            data-menu-section="update"
            data-testid="brand-menu-update-section"
            aria-labelledby="brand-menu-update-title"
            className="rounded-2xl border border-white/10 bg-white/[0.04] p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <button type="button" aria-expanded={updatesOpen} onClick={() => setUpdatesOpen(v => !v)}
                id="brand-menu-update-title"
                className="flex items-center gap-1.5 text-[13px] font-semibold text-white/92"
              >
                <Sparkles className="brand-symbol h-3.5 w-3.5 text-amber-300" strokeWidth={1.8} aria-hidden="true" />
                <span>版本与更新</span>
                <ChevronRight className={updatesOpen ? 'h-3 w-3 rotate-90' : 'h-3 w-3'} aria-hidden="true" />
              </button>
              <button
                type="button"
                data-check-update=""
                disabled={checkingUpdate || isDownloading}
                onClick={() => { setUpdatesOpen(true); onCheckUpdate(); }}
                className="apple-glass-chip brand-menu-action inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] text-white/85 disabled:opacity-45"
              >
                <RefreshCw
                  className={['h-3 w-3', checkingUpdate ? 'animate-spin' : ''].join(' ')}
                  aria-hidden="true"
                />
                <span>{checkingUpdate ? '检测中…' : '检查更新'}</span>
              </button>
            </div>

            <div hidden={!updatesOpen && !hasUpdate && !updateError && !downloadState && !checkingUpdate}>
            {updateError && (
              <p
                role="alert"
                className="mt-2 rounded-lg border border-rose-400/25 bg-rose-500/12 px-2.5 py-1 text-[12px] text-rose-100"
              >
                {updateError}
              </p>
            )}

            {releaseInfo && !updateError && (
              <div className="mt-2 rounded-xl border border-white/10 bg-black/26 p-2.5">
                {hasUpdate ? (
                  <>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-amber-200">
                        发现新版本 v{releaseInfo.latestVersion}
                      </span>
                      {releaseInfo.apkAsset?.size ? (
                        <span className="shrink-0 text-[10px] text-white/50 tabular-nums">
                          {formatBytesMb(releaseInfo.apkAsset.size)}
                        </span>
                      ) : null}
                    </div>
                    {releaseInfo.notes && (
                      <p
                        data-testid="brand-menu-release-notes"
                        className="brand-menu-notes glass-scroll mt-1 whitespace-pre-line text-[10px] leading-relaxed text-white/62"
                      >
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
                          className="apple-glass-pill brand-menu-action h-7 flex-1 rounded-full text-[12px] font-medium text-white/85"
                        >
                          取消下载
                        </button>
                      ) : needsPermission ? (
                        <button
                          type="button"
                          onClick={onResumeInstall}
                          className="brand-menu-action h-7 flex-1 rounded-full bg-amber-300 text-[12px] font-semibold text-[#111115]"
                        >
                          授权完成后继续安装
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={onStartUpdate}
                          className="brand-menu-action inline-flex h-7 flex-1 items-center justify-center gap-1 rounded-full bg-white text-[12px] font-semibold text-[#111115] active:scale-96"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                          <span>立即自动更新</span>
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="flex items-center gap-1.5 text-[11px] text-emerald-200/90">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>当前已是最新版本 v{currentVersion}</span>
                  </p>
                )}
              </div>
            )}

            <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/8 pt-2">
              <span className="text-[12px] text-white/80">启动时自动检查更新</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoCheckUpdate}
                aria-label="启动时自动检查更新"
                onClick={() => onToggleAutoCheck(!autoCheckUpdate)}
                className={[
                  'brand-menu-switch relative inline-flex h-[20px] w-[36px] shrink-0 cursor-pointer items-center rounded-full border transition-colors',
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
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
