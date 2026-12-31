import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformConnectPane } from '../components/drawers/PlatformConnectPane';
import { PluginManager } from '../plugins/pluginManager';
import { resolveLocalLx } from '../plugins/localLxSource';
import { isFullStream } from '../plugins/streamAvailability';
import { sourceRoutes, toggleSource, availableRoutes, localLxRoute } from '../plugins/sourceRoutes';
import * as platforms from '../services/platforms';
import { fetchKuGouSongUrl, syncKuGouAccount } from '../services/platforms/kugouService';
import { DEMO_ALBUMS } from '../data/demoLibrary';
import type { HttpRequester } from '../plugins/httpBridge';
import { useLibraryStore } from '../store/useLibraryStore';

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('audio source fixes', () => {
  it('resolves only an unambiguous matching imported recording through built-in LX', async () => {
    const target = { ...DEMO_ALBUMS[0].tracks[0], title: 'Low Tide', artist: 'Fixture', duration: 180 };
    const original = { ...target, platform: 'local', localUri: 'content://fixture/original' };
    const candidates = [
      { ...original, artist: 'Another artist', localUri: 'content://fixture/cover' },
      { ...original, title: 'Low Tide (Live)', localUri: 'content://fixture/live' },
      { ...original, duration: 155, localUri: 'content://fixture/edit' },
      { ...original, localUri: 'https://fixture.invalid/file' },
    ];
    expect(await resolveLocalLx(target, candidates, 'high')).toBeNull();
    expect(await resolveLocalLx(target, [...candidates, original, original], 'high')).toEqual({
      url: original.localUri, quality: 'high', source: localLxRoute.id,
    });
    expect(await resolveLocalLx(target, [original, { ...original, localUri: 'file:///other' }], 'high')).toBeNull();
    toggleSource(localLxRoute.id);
    expect(await resolveLocalLx(target, [original], 'high')).toBeNull();
  });

  it('tries other enabled LX handlers and discards an aborted resolution', async () => {
    const manager = new PluginManager();
    const script = (name: string, payload: Record<string, unknown>) => [
      '/*! @name ' + name + ' */',
      'const { on, send, EVENT_NAMES } = globalThis.lx;',
      'send(EVENT_NAMES.inited, { sources: { tx: { actions: ["musicUrl"] } } });',
      'on(EVENT_NAMES.request, async () => (' + JSON.stringify(payload) + '));',
    ].join('\n');
    const track = { ...DEMO_ALBUMS[0].tracks[0], platform: 'qq' };
    const preview = { url: 'https://fixture.invalid/preview', isPreview: true };
    manager.importFromSource(script('Preview fixture', preview));
    manager.importFromSource(script('Expired fixture', { url: 'https://fixture.invalid/file?Expires=1700000000' }));
    expect(isFullStream(preview)).toBe(false);
    expect(isFullStream({ url: 'https://fixture.invalid/file?exp=1700000000' })).toBe(false);
    expect(await manager.resolveMediaSourceWithFallback(track)).toBeNull();
    const complete = { url: 'https://fixture.invalid/full' };
    manager.importFromSource(script('Complete fixture', complete));
    expect(await manager.resolveMediaSourceWithFallback(track)).toMatchObject(complete);
    const controller = new AbortController();
    const pending = manager.resolveMediaSourceWithFallback(track, 'standard', { signal: controller.signal });
    controller.abort();
    expect(await pending).toBeNull();
  });

  it('rejects a KuGou trial URL without probing another endpoint for the same hash', async () => {
    const request = vi.fn(async () => ({
      status: 200, headers: {}, data: { url: 'https://fixture.invalid/trial', freeTrialInfo: { start: 0, end: 30 } },
    }));
    const requester: HttpRequester = async <T,>() => {
      const response = await request();
      return { ...response, data: response.data as T };
    };
    expect(await fetchKuGouSongUrl('abcdef1234567890', undefined, requester)).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('restores the original QQ session and ignores a stale poll after resuming', async () => {
    vi.useFakeTimers();
    vi.spyOn(platforms, 'createPlatformQr').mockResolvedValue({
      platform: 'qq', token: 'test', qrImageDataUrl: 'data:image/png;base64,AA==',
    });
    let completeOld!: (result: platforms.QrPollResult) => void;
    const poll = vi.spyOn(platforms, 'pollPlatformQr')
      .mockImplementationOnce(() => new Promise(resolve => { completeOld = resolve; }))
      .mockResolvedValueOnce({ status: 'waiting', message: '等待' })
      .mockResolvedValueOnce({ status: 'scanned', message: '已扫码，请确认' })
      .mockResolvedValueOnce({ status: 'expired', message: '二维码已过期' });
    const view = render(<PlatformConnectPane platform="qq" isActiveScope={false} account={undefined}
      onAccountConnected={vi.fn()} onAccountLogout={vi.fn()} onAccountSynced={vi.fn()}
      onSelectScope={vi.fn()} onStatusMessage={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: '扫码登录' }));
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(2300); });
    expect(poll).toHaveBeenCalledTimes(1);
    await act(async () => {
      window.dispatchEvent(new Event('sharkwave:resume'));
      window.dispatchEvent(new Event('focus'));
    });
    expect(poll).toHaveBeenCalledTimes(2);
    expect(poll).toHaveBeenLastCalledWith('qq', 'test');
    await act(async () => { completeOld({ status: 'waiting', message: '旧状态' }); });
    expect(screen.getByRole('status')).toHaveTextContent('已检查');
    await act(async () => { await vi.advanceTimersByTimeAsync(2200); });
    expect(screen.getByRole('status')).toHaveTextContent('已扫码，请确认');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(poll).toHaveBeenCalledTimes(4);
    expect(screen.getByRole('status')).toHaveTextContent('二维码已过期');
    view.unmount();
  });

  it('handles text/plain KuGou responses, recovers favorites and preserves previous lists', async () => {
    const account: platforms.PlatformAccount = {
      platform: 'kugou', uid: '23456', loginMethod: 'sms', token: 'test',
      nickname: 'test', connectedAt: 1, visible: true,
    };
    const req: HttpRequester = async config => {
      if (config.url.includes('get_all_list')) throw new Error('offline');
      const data = config.url.includes('get_list_all_file') ?
        { file_list: [{ file_hash: 'abcd1234', song_name: '示例' }] } : { nickname: 'test' };
      return { status: 200, headers: {}, data: JSON.stringify({ status: 1, data }) as never };
    };
    const result = await syncKuGouAccount(account, req);
    expect(result.account.syncWarning).toContain('目录未返回');
    expect(result.playlists[0].title).toBe('我喜欢');
    const store = useLibraryStore.getState();
    try {
      useLibraryStore.setState({ playlists: [{ ...DEMO_ALBUMS[0], platform: 'kugou', id: 'synced:kugou:77' }] });
      store.syncPlatformLibrary('kugou', result.playlists, result.albums, true);
      expect(useLibraryStore.getState().playlists.map(p => p.id)).toEqual(['synced:kugou:2', 'synced:kugou:77']);
    } finally { useLibraryStore.setState(store); }
  });

  it('routes six musicUrl actions only when a compatible script is enabled', async () => {
    const manager = new PluginManager();
    const script = [
      'const { on, send, EVENT_NAMES } = globalThis.lx;',
      'send(EVENT_NAMES.inited, { sources: ' + JSON.stringify(Object.fromEntries(
        sourceRoutes.map(r => [r.code, { actions: ['musicUrl'], qualitys: ['320k'] }]),
      )) + ' });',
      'on(EVENT_NAMES.request, async ({action, source, info}) => {',
      '  if (action !== "musicUrl") throw new Error("action");',
      '  return "https://fixture.invalid/" + source + "/" + info.musicInfo.songmid + "/" + info.type;',
      '});',
    ].join('\n');
    const meta = manager.importFromSource(script);
    expect(availableRoutes([])).toHaveLength(5);
    expect(availableRoutes([meta])).toHaveLength(8);
    for (const route of sourceRoutes) {
      const track = { ...DEMO_ALBUMS[0].tracks[0], platform: route.id, rawPluginItem: { id: '42' } };
      const answer = await manager.resolveMediaSourceWithFallback(track, 'standard');
      expect(answer?.url).toBe('https://fixture.invalid/' + route.code + '/42/320k');
      toggleSource(route.id);
      expect(await manager.resolveMediaSourceWithFallback(track)).toBeNull();
      toggleSource(route.id);
    }
    manager.setPluginEnabled(meta.id, false);
    expect(await manager.resolveMediaSourceWithFallback({ ...DEMO_ALBUMS[0].tracks[0], platform: 'qq' })).toBeNull();
  });
});
