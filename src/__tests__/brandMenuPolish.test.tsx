import { fireEvent, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { BrandMenuModal } from '../components/drawers/BrandMenuModal';
import { UpdateNotice } from '../components/drawers/UpdateNotice';
import type { ReleaseCheckResult } from '../services/appUpdater';

const RELEASE: ReleaseCheckResult = {
  hasUpdate: true,
  currentVersion: '0.9.9',
  latestVersion: '0.9.10',
  releaseName: 'v0.9.10',
  notes: '第一行更新说明\n第二行更新说明\n第三行更新说明\n第四行更新说明\n第五行更新说明\n第六行更新说明',
  publishedAt: '',
  releaseUrl: 'https://github.com/Xstar-hb/sharkwave/releases',
  apkAsset: {
    name: 'SharkWave.apk',
    downloadUrl: 'https://example.com/SharkWave.apk',
    fallbackUrls: [],
    size: 12 * 1024 * 1024,
  },
};

function makeMenuProps(
  overrides: Partial<ComponentProps<typeof BrandMenuModal>> = {},
): ComponentProps<typeof BrandMenuModal> {
  return {
    open: true,
    currentVersion: '0.9.9',
    accountCount: 2,
    syncedAlbumCount: 12,
    playlistCount: 5,
    cacheSummary: '缓存 12.3 MB',
    releaseInfo: RELEASE,
    checkingUpdate: false,
    updateError: null,
    downloadState: null,
    autoCheckUpdate: true,
    onClose: vi.fn(),
    onCheckUpdate: vi.fn(),
    onStartUpdate: vi.fn(),
    onCancelDownload: vi.fn(),
    onResumeInstall: vi.fn(),
    onToggleAutoCheck: vi.fn(),
    onOpenStandby: vi.fn(),
    onStatusMessage: vi.fn(),
    ...overrides,
  };
}

describe('BrandMenuModal polish & states', () => {
  it('orders StandBy → backup → update, keeps concise safety hints, stats and scroll/touch hooks', () => {
    const props = makeMenuProps();
    render(<BrandMenuModal {...props} />);

    const sections = Array.from(document.querySelectorAll('[data-menu-section]')).map((el) =>
      el.getAttribute('data-menu-section'),
    );
    expect(sections).toEqual(['standby', 'backup', 'update']);

    const dialog = screen.getByRole('dialog', { name: 'SharkWave 应用菜单与更新' });
    expect(dialog).toHaveTextContent('桌面摆件');
    expect(dialog).toHaveTextContent('备份恢复');
    expect(dialog).toHaveTextContent('版本与更新');
    expect(dialog).toHaveTextContent('导出三平台账号、歌单、专辑与偏好');
    expect(dialog).toHaveTextContent('不含登录凭据与私密会话');
    expect(dialog).toHaveTextContent('恢复保留本地登录');
    // Removed legacy v0.9.5 upgrade note and long StandBy secondary description.
    expect(dialog).not.toHaveTextContent('v0.9.5');
    expect(dialog).not.toHaveTextContent('旋转唱片');
    expect(dialog).not.toHaveTextContent('单行歌词');
    expect(dialog).not.toHaveTextContent('大号数字时钟');
    expect(dialog).toHaveTextContent('缓存 12.3 MB');
    expect(dialog).toHaveTextContent('v0.9.9');

    const stats = screen.getByTestId('brand-menu-stats');
    expect(stats).toHaveTextContent(/Build #\d+/);
    expect(stats).toHaveTextContent('已连 2 平台 · 12 专辑 · 5 歌单');

    expect(dialog.className).toContain('brand-menu-panel');
    expect(document.querySelector('.brand-menu-backdrop')).toBeTruthy();
    expect(document.querySelector('.brand-menu-scroll')).toBeTruthy();
    const notes = screen.getByTestId('brand-menu-release-notes');
    expect(notes).toHaveClass('brand-menu-notes', 'glass-scroll');
    expect(notes).toHaveTextContent('第六行更新说明');

    fireEvent.click(screen.getByTestId('open-standby-btn'));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(props.onOpenStandby).toHaveBeenCalledTimes(1);
  });

  it('preserves update checking, error, download, verifying, authorization and up-to-date states', () => {
    const checking = makeMenuProps({ checkingUpdate: true });
    const checkingView = render(<BrandMenuModal {...checking} />);
    const checkingBtn = screen.getByRole('button', { name: '检测中…' });
    expect(checkingBtn).toBeDisabled();
    expect(checkingBtn.querySelector('.animate-spin')).toBeTruthy();
    fireEvent.click(checkingBtn);
    expect(checking.onCheckUpdate).not.toHaveBeenCalled();
    checkingView.unmount();

    const errored = makeMenuProps({ updateError: '检查更新失败' });
    const errorView = render(<BrandMenuModal {...errored} />);
    expect(screen.getByRole('alert')).toHaveTextContent('检查更新失败');
    expect(screen.queryByText('发现新版本 v0.9.10')).not.toBeInTheDocument();
    errorView.unmount();

    const downloading = makeMenuProps({
      downloadState: {
        stage: 'downloading',
        percent: 42,
        downloadedBytes: 5 * 1024 * 1024,
        totalBytes: 12 * 1024 * 1024,
      },
    });
    const downloadView = render(<BrandMenuModal {...downloading} />);
    expect(screen.getByText('下载中 42%')).toBeInTheDocument();
    expect(screen.getByText('5.0 MB / 12.0 MB')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '检查更新' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: '取消下载' }));
    expect(downloading.onCancelDownload).toHaveBeenCalledTimes(1);
    downloadView.unmount();

    const verifying = makeMenuProps({
      downloadState: {
        stage: 'verifying',
        percent: 100,
        downloadedBytes: 12 * 1024 * 1024,
        totalBytes: 12 * 1024 * 1024,
      },
    });
    const verifyView = render(<BrandMenuModal {...verifying} />);
    expect(screen.getByText('正在校验安装包…')).toBeInTheDocument();
    verifyView.unmount();

    const permission = makeMenuProps({
      downloadState: {
        stage: 'permission-required',
        percent: 100,
        downloadedBytes: 12 * 1024 * 1024,
        totalBytes: 12 * 1024 * 1024,
      },
    });
    const permissionView = render(<BrandMenuModal {...permission} />);
    fireEvent.click(screen.getByRole('button', { name: '授权完成后继续安装' }));
    expect(permission.onResumeInstall).toHaveBeenCalledTimes(1);
    permissionView.unmount();

    const available = makeMenuProps();
    const availableView = render(<BrandMenuModal {...available} />);
    expect(screen.getByText('发现新版本 v0.9.10')).toBeInTheDocument();
    expect(screen.getByText('12.0 MB')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '立即自动更新' }));
    expect(available.onStartUpdate).toHaveBeenCalledTimes(1);
    availableView.unmount();

    const upToDate = makeMenuProps({
      releaseInfo: { ...RELEASE, hasUpdate: false, latestVersion: '0.9.9' },
    });
    render(<BrandMenuModal {...upToDate} />);
    expect(screen.getByText('当前已是最新版本 v0.9.9')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '立即自动更新' })).not.toBeInTheDocument();
  });

  it('keeps the auto-check switch and backup actions reachable', () => {
    const props = makeMenuProps({ autoCheckUpdate: false });
    const view = render(<BrandMenuModal {...props} />);
    const toggle = screen.getByRole('switch', { name: '启动时自动检查更新' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toggle);
    expect(props.onToggleAutoCheck).toHaveBeenCalledWith(true);

    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(screen.getByTestId('backup-export-btn')).toBeInTheDocument();
    expect(screen.getByTestId('backup-import-btn')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '检查更新' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: '检查更新' }));
    expect(props.onCheckUpdate).toHaveBeenCalledTimes(1);
  });
});

it('routes the entire update notice to the expanded section, with outside dismissal and no auto-install', () => {
  const props = makeMenuProps({ showUpdates: true });
  const dismiss = vi.fn();
  const open = vi.fn();
  const notice = render(<UpdateNotice version="0.9.10" onDismiss={dismiss} onOpen={open} />);
  fireEvent.click(screen.getByTestId('update-notice'));
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(open).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('发现新版本 v0.9.10'));
  expect(open).toHaveBeenCalledTimes(1);
  expect(dismiss).toHaveBeenCalledTimes(1);
  notice.unmount();
  render(<BrandMenuModal {...props} />);
  expect(screen.getByRole('button', { name: '版本与更新' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('button', { name: '检查更新' })).toHaveFocus();
  expect(props.onStartUpdate).not.toHaveBeenCalled();
});
