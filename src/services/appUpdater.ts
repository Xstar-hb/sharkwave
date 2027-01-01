import type { PluginListenerHandle } from '@capacitor/core';
import {
  AppUpdater,
  isNativeAndroid,
  type UpdateDownloadProgressEvent,
} from '../audio/nativeBridge';
import { APP_VERSION, GITHUB_RELEASES_API, GITHUB_RELEASES_PAGE } from '../lib/appMeta';
import { httpRequest, type HttpRequester } from '../plugins/httpBridge';

export interface ReleaseApkAsset {
  name: string;
  downloadUrl: string;
  fallbackUrls: string[];
  size: number;
}

export interface ReleaseCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  notes: string;
  publishedAt: string;
  releaseUrl: string;
  apkAsset?: ReleaseApkAsset;
}

interface GitHubReleaseAsset {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GitHubReleasePayload {
  draft?: boolean;
  prerelease?: boolean;
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GitHubReleaseAsset[];
}

export function normalizeVersion(v: string): string {
  return v.trim().replace(/^v/i, '');
}

/**
 * Compares two semver strings (with optional leading 'v').
 * Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a)
    .split('-')[0]
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const pb = normalizeVersion(b)
    .split('-')[0]
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

export function buildApkFallbackUrls(downloadUrl: string): string[] {
  const clean = downloadUrl.trim();
  if (!clean) return [];
  return [
    `https://gh-proxy.com/${clean}`,
    `https://mirror.ghproxy.com/${clean}`,
  ];
}

function parseReleasePayload(
  payload: GitHubReleasePayload,
  currentVersion: string,
): ReleaseCheckResult {
  const latestRaw = payload.tag_name || payload.name || currentVersion;
  const latestVersion = normalizeVersion(latestRaw);
  const apk = payload.assets?.find(
    (asset) =>
      typeof asset.name === 'string' &&
      asset.name.toLowerCase().endsWith('.apk') &&
      typeof asset.browser_download_url === 'string',
  );
  const apkAsset: ReleaseApkAsset | undefined = apk?.browser_download_url
    ? {
        name: apk.name || 'SharkWave.apk',
        downloadUrl: apk.browser_download_url,
        fallbackUrls: buildApkFallbackUrls(apk.browser_download_url),
        size: typeof apk.size === 'number' ? apk.size : 0,
      }
    : undefined;

  return {
    hasUpdate: compareSemver(latestVersion, currentVersion) > 0,
    currentVersion: normalizeVersion(currentVersion),
    latestVersion,
    releaseName: payload.name || `v${latestVersion}`,
    notes: (payload.body || '').trim(),
    publishedAt: payload.published_at || '',
    releaseUrl: payload.html_url || GITHUB_RELEASES_PAGE,
    apkAsset,
  };
}

export async function getRuntimeAppVersion(): Promise<{ versionName: string; versionCode: number }> {
  if (isNativeAndroid() && typeof AppUpdater.getAppVersion === 'function') {
    try {
      const info = await AppUpdater.getAppVersion();
      if (info?.versionName) {
        return {
          versionName: normalizeVersion(info.versionName),
          versionCode: Number(info.versionCode) || 0,
        };
      }
    } catch {
      // Fall back to compiled bundle version
    }
  }
  return { versionName: APP_VERSION, versionCode: 0 };
}

export async function checkLatestRelease(
  currentVersion = APP_VERSION,
  requester: HttpRequester = httpRequest,
): Promise<ReleaseCheckResult> {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'SharkWave-Updater',
  };

  let lastError: unknown = null;
  const endpoints = [
    GITHUB_RELEASES_API,
    `https://gh-proxy.com/${GITHUB_RELEASES_API}`,
  ];

  for (const url of endpoints) {
    try {
      const res = await requester<GitHubReleasePayload>({
        url,
        method: 'GET',
        headers,
        responseType: 'json',
        timeout: 12_000,
      });
      const data =
        typeof res.data === 'string'
          ? (JSON.parse(res.data) as GitHubReleasePayload)
          : res.data;
      if (res.status === 200 && data && !data.draft && !data.prerelease &&
          /^v?\d+\.\d+\.\d+$/i.test(data.tag_name?.trim() ?? '')) {
        return parseReleasePayload(data, currentVersion);
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('检查更新失败，请确认网络畅通后重试');
}

export async function startAutoUpdate(
  release: ReleaseCheckResult,
  onProgress?: (event: UpdateDownloadProgressEvent) => void,
): Promise<() => void> {
  if (!isNativeAndroid() || typeof AppUpdater.downloadAndInstall !== 'function') {
    const targetUrl = release.apkAsset?.downloadUrl || release.releaseUrl;
    if (typeof window !== 'undefined' && typeof window.open === 'function') {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
    return () => {};
  }

  if (!release.apkAsset?.downloadUrl) {
    throw new Error('该版本暂未附加 APK 安装包，请前往 GitHub Releases 查看');
  }

  let listener: PluginListenerHandle | null = null;
  if (onProgress && typeof AppUpdater.addListener === 'function') {
    listener = await AppUpdater.addListener('downloadProgress', (ev) => {
      onProgress(ev);
    });
  }

  void AppUpdater.downloadAndInstall({
    url: release.apkAsset.downloadUrl,
    fallbackUrls: release.apkAsset.fallbackUrls,
    fileName: release.apkAsset.name,
  }).catch((err: unknown) => {
    onProgress?.({
      percent: 0,
      downloadedBytes: 0,
      totalBytes: release.apkAsset?.size ?? 0,
      stage: 'error',
      message: err instanceof Error ? err.message : '下载更新失败',
    });
  });

  return () => {
    if (listener) {
      void listener.remove();
      listener = null;
    }
  };
}

export async function cancelAutoUpdate(): Promise<void> {
  if (isNativeAndroid() && typeof AppUpdater.cancelDownload === 'function') {
    await AppUpdater.cancelDownload().catch(() => {});
  }
}

export async function resumePendingAutoUpdateInstall(): Promise<{
  launched: boolean;
  needsPermission?: boolean;
}> {
  if (isNativeAndroid() && typeof AppUpdater.resumePendingInstall === 'function') {
    return AppUpdater.resumePendingInstall();
  }
  return { launched: false };
}
