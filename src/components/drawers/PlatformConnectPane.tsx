import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  KeyRound,
  LogOut,
  QrCode,
  RefreshCw,
  Smartphone,
  UserRound,
} from 'lucide-react';
import { audioEngine } from '../../audio/audioEngine';
import {
  createPlatformQr,
  loginKuGouWithSmsCode,
  loginPlatformWithCookie,
  lookupPlatformByUid,
  pollPlatformQr,
  sendKuGouSmsCode,
  syncPlatformAccount,
  type CloudPlatformId,
  type PlatformAccount,
  type PlatformSyncResult,
  type QrSession,
} from '../../services/platforms';
import { KUGOU_CATALOG_UNAVAILABLE, KUGOU_SYNC_REAUTH, KUGOU_VERIFICATION_REQUIRED, pendingKuGouVerification } from '../../services/platforms/kugouService';
import { KuGouSmsSelectionRequired, type KuGouSmsChoice } from '../../services/platforms/kugouSmsAuth';

type ConnectMode = 'web' | 'sms' | 'cookie' | 'uid' | 'qr';

export interface PlatformVisualMeta {
  id: CloudPlatformId;
  name: string;
  enSubtitle: string;
  emblem: string;
  badgeBg: string;
  glowRgba: string;
  supportsUid: boolean;
  uidPlaceholder: string;
  cookiePlaceholder: string;
}

export const CLOUD_PLATFORMS: Record<CloudPlatformId, PlatformVisualMeta> = {
  qq: {
    id: 'qq',
    name: 'QQ音乐',
    enSubtitle: 'QQ MUSIC',
    emblem: 'Q',
    badgeBg: 'bg-emerald-500 text-white',
    glowRgba: 'rgba(16, 185, 129, 0.24)',
    supportsUid: true,
    uidPlaceholder: '输入 QQ 号码（同步公开歌单）',
    cookiePlaceholder: '粘贴 QQ 音乐 Cookie（含 uin= 与 qqmusic_key= 或 qm_keyst=）',
  },
  netease: {
    id: 'netease',
    name: '网易云',
    enSubtitle: 'CLOUD MUSIC',
    emblem: '云',
    badgeBg: 'bg-rose-600 text-white',
    glowRgba: 'rgba(225, 29, 72, 0.28)',
    supportsUid: true,
    uidPlaceholder: '输入网易云数字 UID（如 645769173）',
    cookiePlaceholder: '粘贴网易云 Cookie（含 MUSIC_U=...）或直接粘贴 MUSIC_U 值',
  },
  kugou: {
    id: 'kugou',
    name: '酷狗',
    enSubtitle: 'KUGOU MUSIC',
    emblem: 'K',
    badgeBg: 'bg-blue-600 text-white',
    glowRgba: 'rgba(37, 99, 235, 0.26)',
    supportsUid: false,
    uidPlaceholder: '',
    cookiePlaceholder: '粘贴酷狗凭据（含 token=...; userid=...）',
  },
};

interface PlatformConnectPaneProps {
  platform: CloudPlatformId;
  account: PlatformAccount | undefined;
  isActiveScope: boolean;
  onAccountConnected: (account: PlatformAccount, syncResult?: PlatformSyncResult) => void;
  onAccountSynced: (result: PlatformSyncResult) => void;
  onAccountLogout: (platform: CloudPlatformId) => void;
  onImportPlaylist?: () => void;
  onSelectScope: (scope: string) => void;
  onStatusMessage: (msg: string) => void;
}

export function PlatformConnectPane({
  platform,
  account,
  isActiveScope,
  onAccountConnected,
  onAccountSynced,
  onAccountLogout,
  onImportPlaylist,
  onSelectScope,
  onStatusMessage,
}: PlatformConnectPaneProps) {
  const meta = CLOUD_PLATFORMS[platform];
  const [mode, setMode] = useState<ConnectMode>(() => (platform === 'kugou' ? 'sms' : 'web'));
  const [qrSession, setQrSession] = useState<QrSession | null>(null);
  const [qrStatus, setQrStatus] = useState('正在生成官方登录二维码...');
  const [qrLoading, setQrLoading] = useState(false);
  const [cookieInput, setCookieInput] = useState('');
  const [uidInput, setUidInput] = useState('');
  const [renewalReason, setRenewalReason] = useState('');
  const [preview, setPreview] = useState<PlatformSyncResult | null>(null);
  const recoveringCatalog = renewalReason.startsWith(KUGOU_CATALOG_UNAVAILABLE);
  const [renewingUid, setRenewingUid] = useState<string | null>(null);
  const renewing = platform === 'kugou' && !!account && renewingUid === account.uid;
  const [smsPhone, setSmsPhone] = useState('');
  const [smsCode, setSmsCode] = useState('');
  const [smsChoices, setSmsChoices] = useState<KuGouSmsChoice[]>([]);
  const smsGeneration = useRef(0);
  const [smsCountdown, setSmsCountdown] = useState(0);
  const [smsSending, setSmsSending] = useState(false);
  const [busy, setBusy] = useState(false);
  const [checkingQr, setCheckingQr] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const qrGeneration = useRef(0);
  const pollInFlightRef = useRef(false);
  const pollFinished = useRef(false);
  const returnCheck = useRef(0);
  const scanApp = platform === 'qq' ? '手机 QQ' : meta.name + ' App';
  const callbacksRef = useRef({
    onAccountConnected,
    onAccountSynced,
    onStatusMessage,
  });

  useEffect(() => {
    callbacksRef.current = {
      onAccountConnected,
      onAccountSynced,
      onStatusMessage,
    };
  }, [onAccountConnected, onAccountSynced, onStatusMessage]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const loadQr = useCallback(async () => {
    stopPolling();
    const generation = ++qrGeneration.current;
    setPreview(null);
    setQrSession(null);
    pollFinished.current = false;
    returnCheck.current = 0;
    pollInFlightRef.current = false;
    setCheckingQr(false);
    setQrLoading(true);
    setErrorMsg(null);
    setQrStatus('正在获取二维码...');
    try {
      const session = await createPlatformQr(platform);
      if (generation !== qrGeneration.current) return;
      setQrSession(session);
      setQrStatus(`请使用 ${scanApp} 扫码登录`);
    } catch (err) {
      if (generation !== qrGeneration.current) return;
      setQrSession(null);
      setErrorMsg(err instanceof Error ? err.message : '二维码获取失败，可切换 Cookie 或 UID 同步');
    } finally {
      if (generation === qrGeneration.current) setQrLoading(false);
    }
  }, [scanApp, platform, stopPolling]);

  const pollOnce = useCallback(
    async (session: QrSession, manual = false) => {
      if (pollFinished.current || pollInFlightRef.current || session.platform !== platform) return;
      const generation = qrGeneration.current;
      pollInFlightRef.current = true;
      if (manual) {
        setQrStatus('正在检查扫码结果…');
        setCheckingQr(true);
        setErrorMsg(null);
      }
      try {
        const res = session.kuGouDeviceId
          ? await pollPlatformQr(platform, session.token, undefined, session.kuGouDeviceId)
          : await pollPlatformQr(platform, session.token);
        if (generation !== qrGeneration.current) return;
        setErrorMsg(null);
        const waitingOnReturn = platform === 'qq' && res.status === 'waiting' && returnCheck.current > 0;
        setQrStatus(waitingOnReturn ? '已检查 · QQ 暂未确认，请用手机 QQ 扫码并完成授权' : res.message);
        if (manual && waitingOnReturn) callbacksRef.current.onStatusMessage('已返回 SharkWave，正在等待 QQ 确认');
        if (res.status === 'expired' || res.status === 'confirmed') pollFinished.current = true;
        if (res.status === 'expired') {
          stopPolling();
        } else if (res.status === 'confirmed' && res.account) {
          stopPolling();
          if (renewingUid && platform === 'kugou') {
            const different = res.account.uid !== renewingUid;
            if (different && !recoveringCatalog) {
              setQrStatus('扫码账号与当前账号不一致');
              setErrorMsg('请使用原酷狗账号扫码。如需切换账号，请先取消并退出原账号。');
              return;
            }
            setBusy(true);
            setQrStatus('正在核对酷狗歌单…');
            try {
              const synced = await syncPlatformAccount(res.account);
              if (generation !== qrGeneration.current) return;
              if (different) {
                // The SMS and app accounts can be different. Keep this read-only
                // result in the modal until the owner explicitly selects it.
                if (synced.account.uid !== res.account.uid || !synced.trackCount) {
                  throw new Error('未能核对扫码账号的歌单，已保留当前账号。');
                }
                setPreview(synced);
                return;
              }
              callbacksRef.current.onAccountConnected(synced.account, synced);
              setRenewingUid(null);
            } catch (err) {
              if (generation === qrGeneration.current) {
                setQrStatus('未能同步，已保留当前账号');
                setErrorMsg(err instanceof Error ? err.message : '歌单同步未完成，已保留原账号和歌单。');
              }
            } finally {
              setBusy(false);
            }
            return;
          }
          callbacksRef.current.onAccountConnected(res.account);
          callbacksRef.current.onStatusMessage(
            `已连接 ${meta.name} · ${res.account.nickname}，正在同步歌单...`,
          );
          try {
            const synced = await syncPlatformAccount(res.account);
            callbacksRef.current.onAccountSynced(synced);
          } catch (syncErr) {
            setErrorMsg(syncErr instanceof Error ? syncErr.message : '请点击“同步数据”重试');
            callbacksRef.current.onStatusMessage(
              syncErr instanceof Error ? syncErr.message : '账号已连接，请点击「同步数据」重试',
            );
          }
        }
      } catch (err) {
        if (generation !== qrGeneration.current) return;
        setQrStatus('暂时无法确认扫码状态，正在重试…');
        setErrorMsg(manual ? '登录检测失败，请检查网络或刷新二维码' : '暂未收到平台确认，请稍后重试');
      } finally {
        if (generation === qrGeneration.current) pollInFlightRef.current = false;
        if (manual && generation === qrGeneration.current) {
          setCheckingQr(false);
        }
      }
    },
    [meta.name, platform, recoveringCatalog, renewingUid, stopPolling],
  );

  const prevPlatformRef = useRef(platform);
  useEffect(() => {
    setErrorMsg(null);
    if (prevPlatformRef.current !== platform) {
      prevPlatformRef.current = platform;
      setPreview(null);
      setRenewingUid(null);
      setSmsPhone('');
      setSmsCode('');
      setQrSession(null);
      setMode(platform === 'kugou' ? 'sms' : 'web');
      return;
    }
    if (!meta.supportsUid && mode === 'uid') {
      setMode(platform === 'kugou' ? 'sms' : 'web');
    }
  }, [meta.supportsUid, mode, platform]);

  useEffect(() => {
    setSmsCode('');
    setSmsChoices([]);
    return () => { smsGeneration.current++; };
  }, [platform, mode, renewingUid]);

  const countdownActive = smsCountdown > 0;
  useEffect(() => {
    if (!countdownActive) return;
    const id = window.setInterval(() => {
      setSmsCountdown((sec) => (sec <= 1 ? 0 : sec - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [countdownActive]);

  useEffect(() => {
    if ((account && !renewing) || mode !== 'qr') {
      stopPolling();
      return;
    }
    void loadQr();
    return () => { qrGeneration.current++; stopPolling(); };
  }, [account, loadQr, mode, renewing, stopPolling]);

  useEffect(() => {
    if ((account && !renewing) || mode !== 'qr' || !qrSession) {
      stopPolling();
      return;
    }
    pollTimerRef.current = window.setInterval(() => {
      void pollOnce(qrSession, false);
    }, 2200);

    const handleResumeCheck = () => {
      if (pollFinished.current || document.visibilityState === 'hidden' ||
          Date.now() - returnCheck.current < 500) return;
      returnCheck.current = Date.now();
      // Android may have suspended an outstanding request while the gallery was open.
      // Ignore its eventual reply so it cannot overwrite a new authorization result.
      if (pollInFlightRef.current) {
        qrGeneration.current++;
        pollInFlightRef.current = false;
      }
      void pollOnce(qrSession, true);
    };
    window.addEventListener('sharkwave:resume', handleResumeCheck);
    window.addEventListener('pageshow', handleResumeCheck);
    window.addEventListener('focus', handleResumeCheck);
    document.addEventListener('visibilitychange', handleResumeCheck);

    return () => {
      stopPolling();
      window.removeEventListener('sharkwave:resume', handleResumeCheck);
      window.removeEventListener('pageshow', handleResumeCheck);
      window.removeEventListener('focus', handleResumeCheck);
      document.removeEventListener('visibilitychange', handleResumeCheck);
    };
  }, [account, mode, pollOnce, qrSession, renewing, stopPolling]);

  const handleSaveQr = async () => {
    if (!qrSession?.qrImageDataUrl) return;
    const generation = qrGeneration.current;
    try {
      await audioEngine.saveImageToGallery(
        qrSession.qrImageDataUrl,
        `sharkwave-${platform}-qr-${Date.now()}.png`,
      );
      if (generation !== qrGeneration.current || pollFinished.current) return;
      const hint = '已保存，请打开' + scanApp + '，从相册扫码并确认，再返回此页';
      setQrStatus(hint);
      callbacksRef.current.onStatusMessage(hint);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存二维码失败，请手动截图后扫码');
    }
  };

  const handleWebOneTapLogin = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const cookie = await audioEngine.openPlatformWebLogin(platform);
      callbacksRef.current.onStatusMessage(`已获取 ${meta.name} 登录凭据，正在同步曲库...`);
      const acc = await loginPlatformWithCookie(platform, cookie);
      if (renewing) {
        if (acc.uid !== account.uid) throw new Error('请使用原酷狗账号登录，已保留原账号和歌单。');
        const synced = await syncPlatformAccount({ ...acc, loginMethod: 'web' });
        callbacksRef.current.onAccountConnected(synced.account, synced);
        setRenewingUid(null);
        return;
      }
      let syncWarning = '';
      const synced = await syncPlatformAccount(acc).catch((syncErr: unknown) => {
        syncWarning = syncErr instanceof Error ? syncErr.message : '';
        return undefined;
      });
      callbacksRef.current.onAccountConnected(
        { ...(synced?.account ?? acc), loginMethod: 'web' },
        synced,
      );
      if (syncWarning) {
        setErrorMsg(syncWarning);
        callbacksRef.current.onStatusMessage(`${meta.name} 已连接：${syncWarning}`);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : '免扫码登录未完成，可切换 Cookie 或扫码登录',
      );
    } finally {
      setBusy(false);
    }
  };

  const startRenewal = (method: 'sms' | 'qr', reason: string) => {
    if (!account) return;
    setMode(method);
    setSmsCode('');
    setErrorMsg(null);
    setRenewalReason(reason);
    setRenewingUid(account.uid);
  };

  const handleSyncNow = async (verify = false) => {
    if (!account || busy) return;
    setBusy(true);
    try {
      if (verify) {
        const eventId = pendingKuGouVerification(account);
        if (!eventId) {
          setErrorMsg(KUGOU_VERIFICATION_REQUIRED + '。验证已过期，请点「同步数据」获取新请求。');
          return;
        }
        // Closing or completing the page alone never grants access. Only a
        // fresh successful response from KuGou can clear the warning.
        const action = await audioEngine.openKuGouVerification(eventId);
        if (action === 'sms') return startRenewal('sms', account.syncWarning || KUGOU_VERIFICATION_REQUIRED);
        if (!action) return;
      }
      setErrorMsg(null);
      const result = await syncPlatformAccount(account);
      onAccountSynced(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : '同步失败，请稍后重试';
      setErrorMsg(message);
      if (platform !== 'kugou') onStatusMessage(message);
    } finally {
      setBusy(false);
    }
  };

  const handleCookieConnect = async () => {
    if (!cookieInput.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const acc = await loginPlatformWithCookie(platform, cookieInput);
      const synced = await syncPlatformAccount(acc).catch((error: unknown) => {
        setErrorMsg(error instanceof Error ? error.message : '歌单同步失败，请重试');
        return undefined;
      });
      onAccountConnected(synced?.account ?? acc, synced);
      setCookieInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Cookie 登录失败');
    } finally {
      setBusy(false);
    }
  };

  const handleUidConnect = async () => {
    if (!uidInput.trim() || busy) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const acc = await lookupPlatformByUid(platform, uidInput);
      const synced = await syncPlatformAccount(acc);
      onAccountConnected(synced.account, synced);
      setUidInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'UID 同步失败');
    } finally {
      setBusy(false);
    }
  };

  const handleSendKuGouSms = async () => {
    if (busy || smsSending || smsCountdown > 0 || !smsPhone.trim()) return;
    setSmsChoices([]);
    setSmsSending(true);
    setSmsCode('');
    setErrorMsg(null);
    try {
      const res = await sendKuGouSmsCode(smsPhone);
      setSmsCountdown(60);
      callbacksRef.current.onStatusMessage(res.message);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '发送验证码失败');
    } finally {
      setSmsSending(false);
    }
  };

  const handleKuGouSmsLogin = async (selected?: KuGouSmsChoice) => {
    const generation = smsGeneration.current;
    if (busy || smsSending || !smsPhone.trim() || !smsCode.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const acc = await loginKuGouWithSmsCode(smsPhone, smsCode, undefined, selected);
      if (generation !== smsGeneration.current) return;
      setSmsCode('');
      setSmsChoices([]);
      const different = renewing && acc.uid !== account.uid;
      if (different && !recoveringCatalog) {
        setErrorMsg('请使用原酷狗账号重新授权，或取消后退出登录再切换账号。');
        return;
      }
      setSmsPhone('');
      callbacksRef.current.onStatusMessage('酷狗登录成功，正在同步歌单...');
      let syncWarning = '';
      const synced = await syncPlatformAccount(acc).catch((syncErr: unknown) => {
        syncWarning = syncErr instanceof Error ? syncErr.message : '歌单同步暂时失败';
        return undefined;
      });
      if (generation !== smsGeneration.current) return;
      if (different && synced) {
        if (synced.account.uid === acc.uid && synced.trackCount) setPreview(synced);
        else setErrorMsg('未能核对所选账号的歌单，已保留当前账号。');
        return;
      }
      if (renewing && !synced) {
        setErrorMsg(syncWarning || '歌单同步未完成，已保留原账号和歌单。');
        return;
      }
      setRenewingUid(null);
      callbacksRef.current.onAccountConnected(synced?.account ?? acc, synced);
      if (syncWarning) {
        setErrorMsg(syncWarning);
        callbacksRef.current.onStatusMessage(`酷狗已登录，但歌单同步未完成：${syncWarning}`);
      }
    } catch (err) {
      if (generation !== smsGeneration.current) return;
      if (err instanceof KuGouSmsSelectionRequired) {
        setSmsChoices(err.choices);
        return;
      }
      setSmsChoices([]);
      setErrorMsg(err instanceof Error ? err.message : '酷狗手机号登录失败');
    } finally {
      setBusy(false);
    }
  };

  const cancelRenewal = () => {
    setPreview(null);
    setRenewingUid(null);
    setSmsCode('');
    setErrorMsg(renewalReason);
  };

  if (renewing && account && preview && (mode === 'qr' || mode === 'sms')) {
    return (
      <div className="space-y-3 rounded-2xl border border-white/12 bg-black/20 p-4 text-white">
        <p className="text-[11px] text-white/65">{mode === 'qr' ? '扫码账号' : '所选账号'}与当前酷狗账号不同</p>
        <div>
          <h3 className="truncate text-[16px] font-semibold">{preview.account.nickname}</h3>
          <p className="text-[12px] text-white/80">
            读到 {preview.playlists.length} 个歌单 · {preview.trackCount} 首
          </p>
        </div>
        {preview.account.syncWarning && <p className="text-[11px] text-amber-200">{preview.account.syncWarning}</p>}
        <p className="text-[11px] text-white/65">
          切换后将退出「{account.nickname}」，替换本机的酷狗同步副本。云端歌单不受影响。
        </p>
        <div className="flex flex-wrap gap-2 text-[12px]">
          <button type="button" className="apple-glass-pill rounded-full px-3 py-2" onClick={cancelRenewal}>
            保留当前账号
          </button>
          <button type="button" className="rounded-full bg-white px-3 py-2 font-semibold text-black"
            onClick={() => {
              onAccountLogout('kugou');
              onAccountConnected(preview.account, preview);
              setPreview(null);
              setRenewingUid(null);
              setErrorMsg(null);
            }}>
            切换并导入
          </button>
        </div>
      </div>
    );
  }

  if (account && !renewing) {
    const reason = errorMsg || account.syncWarning || '';
    const verification = platform === 'kugou' && reason.startsWith(KUGOU_VERIFICATION_REQUIRED);
    const canVerify = verification && !!pendingKuGouVerification(account);
    const incomplete = platform === 'kugou' && reason.startsWith('部分歌曲未同步');
    const catalogUnavailable = platform === 'kugou' && reason.startsWith(KUGOU_CATALOG_UNAVAILABLE);
    const needsGrant = platform === 'kugou' && (reason.startsWith(KUGOU_SYNC_REAUTH) ||
      reason.startsWith('酷狗歌单详情请求失败（20017）'));
    const authStatus = account.authStatus ?? (account.loginMethod === 'uid' ? 'partial' : 'authenticated');
    const statusBadge = (() => {
      if (busy) {
        return {
          cls: 'border-sky-400/30 bg-sky-500/15 text-sky-200',
          dot: 'bg-sky-300 animate-pulse',
          label: '授权同步中...',
        };
      }
      if (needsGrant || catalogUnavailable || verification) {
        return {
          cls: 'border-amber-300/35 bg-amber-500/15 text-amber-200',
          dot: 'bg-amber-300',
          label: verification ? (account.syncedTrackCount ? '已登录 · 部分歌单待验证' : '已登录 · 酷狗要求验证') : catalogUnavailable ? '已登录 · 未读取到歌单目录' : '歌单需要重新授权',
        };
      }
      if (authStatus === 'expired') {
        return {
          cls: 'border-rose-400/35 bg-rose-500/16 text-rose-200',
          dot: 'bg-rose-400',
          label: '授权失效 · 请重新登录',
        };
      }
      if (platform === 'kugou' && (!account.lastSyncedAt || errorMsg || account.syncWarning)) {
        return {
          cls: 'border-amber-300/35 bg-amber-500/15 text-amber-200',
          dot: 'bg-amber-300',
          label: account.syncedTrackCount ? '已同步 ' + account.syncedTrackCount + ' 首 · 部分歌单未返回' : '已登录 · 歌单同步未完成',
        };
      }
      if (authStatus === 'partial') {
        return {
          cls: 'border-amber-300/35 bg-amber-500/15 text-amber-200',
          dot: 'bg-amber-300',
          label: account.loginMethod === 'uid' ? '部分授权 · 公开歌单态' : '部分授权 · 网页态',
        };
      }
      return {
        cls: 'border-emerald-400/28 bg-emerald-500/14 text-emerald-300',
        dot: 'bg-emerald-400',
        label: '登录成功 · 完整曲库授权',
      };
    })();

    return (
      <div className="flex h-full flex-col justify-between gap-3.5">
        <div className="flex flex-col items-center gap-4 py-1.5 sm:flex-row sm:items-center sm:gap-5">
          {/* VinylAUDIO-inspired mini vinyl disc framing user avatar */}
          <div className="relative flex h-24 w-24 shrink-0 items-center justify-center rounded-[20px] border border-white/10 bg-black/35 shadow-xl sm:h-28 sm:w-28">
            <div className="relative flex h-20 w-20 items-center justify-center rounded-full border border-white/10 bg-[radial-gradient(circle,#1e1f26_0%,#0c0d11_64%,#191a20_100%)] shadow-inner sm:h-22 sm:w-22">
              {account.avatarUrl ? (
                <img
                  src={account.avatarUrl}
                  alt={account.nickname}
                  className="h-11 w-11 rounded-full border border-white/20 object-cover sm:h-12 sm:w-12"
                />
              ) : (
                <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/12 text-[14px] font-semibold text-white">
                  {account.nickname.slice(0, 1)}
                </span>
              )}
              <span
                className={`absolute right-0.5 bottom-0.5 flex h-5.5 w-5.5 items-center justify-center rounded-full border-2 border-[#121318] text-[9.5px] font-bold ${meta.badgeBg}`}
              >
                {meta.emblem}
              </span>
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
            <div className="flex flex-wrap items-center justify-center gap-1.5 sm:justify-start">
              <span
                data-testid="account-auth-status-badge"
                data-auth-status={authStatus}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium ${statusBadge.cls}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${statusBadge.dot}`} />
                {statusBadge.label}
              </span>
              {account.vip && (
                <span className="rounded-full border border-amber-300/35 bg-amber-400/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                  VIP
                </span>
              )}
            </div>

            <div>
              <h3 className="truncate text-[17px] font-semibold tracking-tight text-white">
                {account.nickname}
              </h3>
              <p className="mt-0.5 text-[11px] text-white/55">
                {meta.name} · UID {account.uid}
                {account.syncedPlaylistCount
                  ? ` · ${account.syncedPlaylistCount} 歌单 / ${account.syncedPlaylistEntryCount ?? account.syncedTrackCount ?? 0} 首`
                  : ''}
                {account.syncedPlaylistEntryCount != null && account.syncedTrackCount != null &&
                  account.syncedPlaylistEntryCount > account.syncedTrackCount && `（去重后 ${account.syncedTrackCount} 首）`}
              </p>
              {account.statusReason && (
                <p className="mt-1 text-[10.5px] text-amber-200/85">
                  {account.statusReason}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5 sm:justify-start">
              {catalogUnavailable && onImportPlaylist && (
                <button type="button" disabled={busy} onClick={onImportPlaylist}
                  className="apple-glass-pill inline-flex h-8.5 items-center rounded-full px-3.5 text-[11.5px] font-medium text-white">
                  导入歌单链接
                </button>
              )}
              {canVerify && (
                <button type="button" disabled={busy} onClick={() => void handleSyncNow(true)}
                  className="inline-flex h-8.5 items-center rounded-full bg-white px-3.5 text-[11.5px] font-semibold text-[#111115]">
                  去验证
                </button>
              )}
              {needsGrant || catalogUnavailable || verification || incomplete ? (
                <button type="button" disabled={busy}
                  onClick={() => startRenewal(
                    catalogUnavailable || (incomplete && account.loginMethod === 'sms') ? 'qr' : 'sms', reason,
                  )}
                  className={`inline-flex h-8.5 items-center rounded-full px-3.5 text-[11.5px] font-semibold ${canVerify ? 'apple-glass-pill text-white/90' : 'bg-white text-[#111115]'}`}>
                  {verification || catalogUnavailable || incomplete ? '更换登录方式' : '重新授权'}
                </button>
              ) : (authStatus === 'expired' || authStatus === 'partial') && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleWebOneTapLogin()}
                  className="inline-flex h-8.5 items-center gap-1.5 rounded-full bg-white px-3.5 text-[11.5px] font-semibold text-[#111115] shadow-md transition-transform hover:bg-white/92 active:scale-96 disabled:opacity-55"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  {authStatus === 'expired' ? '重新登录' : '补充完整授权'}
                </button>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSyncNow()}
                className={[
                  'inline-flex h-8.5 items-center gap-1.5 rounded-full px-3.5 text-[11.5px] font-semibold transition-transform active:scale-96 disabled:opacity-55',
                  !needsGrant && !verification && !incomplete && authStatus === 'authenticated'
                    ? 'bg-white text-[#111115] shadow-md hover:bg-white/92'
                    : 'apple-glass-pill text-white/90',
                ].join(' ')}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                {busy ? '同步中...' : '同步数据'}
              </button>

              <button
                type="button"
                onClick={() => onSelectScope(isActiveScope ? 'all' : platform)}
                className={`apple-glass-pill inline-flex h-8.5 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium ${
                  isActiveScope ? 'text-white' : 'text-white/75 hover:text-white'
                }`}
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {isActiveScope ? '已设为当前源' : '只看该平台'}
              </button>

              <button
                type="button"
                onClick={() => onAccountLogout(platform)}
                className="apple-glass-pill inline-flex h-8.5 items-center gap-1.5 rounded-full px-3 text-[11px] font-medium text-white/70 hover:text-rose-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                退出登录
              </button>
            </div>
          </div>
        </div>

        {account.syncWarning && !errorMsg && (
          <p role="status" className="text-[11.5px] leading-relaxed text-amber-100">
            {canVerify ? account.syncWarning.replace('完成后点「同步数据」。', '点「去验证」打开酷狗安全验证页。')
              : verification && account.syncWarning.includes('待验证') ? account.syncWarning.replace('完成后点「同步数据」。', '点「同步数据」重新检查。')
              : verification && account.syncedTrackCount && !account.syncWarning.includes('待验证')
              ? '部分歌单需要酷狗验证（20028）。已同步的歌曲可以继续使用。'
              : account.syncWarning}
          </p>
        )}
        {errorMsg && (
          <p role="alert" className="rounded-xl border border-rose-400/28 bg-rose-500/12 px-3 py-2 text-[11.5px] text-rose-200">
            {errorMsg}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Platform-tailored login tabs: SMS first for KuGou, direct one-tap Web/App login for NetEase & QQ */}
      {renewing ? (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="w-full">
            {recoveringCatalog && mode === 'qr'
              ? '请用有歌单的酷狗 App 扫码。若账号不同，核对歌单后再决定是否切换。'
              : recoveringCatalog && mode === 'sms' ? '短信验证后，如绑定多个账号，可选择要同步的账号。'
              : '请使用原酷狗账号验证，成功后自动同步歌单。'}
          </span>
          {(['sms', 'qr', 'web'] as const).map(method => (
            <button type="button" key={method} disabled={busy || smsSending}
              aria-pressed={mode === method}
              className="apple-glass-chip rounded-full px-3 py-1.5"
              onClick={() => { if (mode !== method) { setQrSession(null); setMode(method); } }}>
              {{ sms: '手机号登录', qr: '扫码登录', web: '网页登录' }[method]}
            </button>
          ))}
          <button type="button" disabled={busy || smsSending}
            className="apple-glass-pill shrink-0 rounded-full px-3 py-1.5"
            onClick={cancelRenewal}>取消重新授权</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-1.5">
          {platform === 'kugou' ? (
            <>
              <button
                type="button"
                onClick={() => setMode('sms')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                  mode === 'sms' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                }`}
              >
                <Smartphone className="h-3.5 w-3.5" />
                手机号登录
              </button>
              <button
                type="button"
                onClick={() => setMode('qr')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                  mode === 'qr' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                扫码登录
              </button>
              <button
                type="button"
                onClick={() => setMode('web')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                  mode === 'web' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                }`}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                网页登录
              </button>
              <button
                type="button"
                onClick={() => setMode('cookie')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                  mode === 'cookie' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Cookie
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setMode('web')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                  mode === 'web' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                }`}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                直接登录
              </button>
              <button
                type="button"
                onClick={() => setMode('qr')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                  mode === 'qr' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                }`}
              >
                <QrCode className="h-3.5 w-3.5" />
                扫码登录
              </button>
              <button
                type="button"
                onClick={() => setMode('cookie')}
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                  mode === 'cookie' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                }`}
              >
                <KeyRound className="h-3.5 w-3.5" />
                Cookie
              </button>
              {meta.supportsUid && (
                <button
                  type="button"
                  onClick={() => setMode('uid')}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11.5px] font-medium transition-all ${
                    mode === 'uid' ? 'apple-glass-segment-active text-white' : 'apple-glass-pill text-white/65 hover:text-white'
                  }`}
                >
                  <UserRound className="h-3.5 w-3.5" />
                  UID
                </button>
              )}
            </>
          )}
        </div>
      )}

      {mode === 'sms' && platform === 'kugou' && (
        <div
          data-testid="kugou-sms-login-card"
          className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-4"
        >
          {smsChoices.length > 0 ? (
            <div className="space-y-2" data-testid="kugou-sms-choices">
              <div className="flex items-center justify-between gap-2 text-[12px]">
                <span>{renewing && !recoveringCatalog ? '请选择当前账号继续验证' : '请选择要登录的酷狗账号'}</span>
                <button type="button" disabled={busy} className="shrink-0 text-white/70 underline"
                  onClick={() => { setSmsChoices([]); setSmsCode(''); }}>重新输入</button>
              </div>
              <div className="flex flex-wrap gap-2">
                {smsChoices.map(choice => {
                  const current = choice.uid === renewingUid;
                  return (
                    <button key={choice.uid} type="button"
                      disabled={busy || (renewing && !recoveringCatalog && !current)}
                      onClick={() => void handleKuGouSmsLogin(choice)}
                      className="apple-glass-pill min-w-0 flex-1 basis-28 rounded-2xl px-3 py-2 text-left text-xs text-white disabled:opacity-45">
                      <span className="block truncate font-semibold">{choice.nickname}</span>
                      <span className="block whitespace-nowrap text-[11px] text-white/70">{current ? '当前账号 · ' : '尾号 '}{choice.uid.slice(-4)}</span>
                    </button>
                  );
                })}
              </div>
              {renewing && !recoveringCatalog && !smsChoices.some(choice => choice.uid === renewingUid) &&
                <p className="text-xs text-amber-200">此手机号未列出当前账号，请改用原账号扫码。已有歌单已保留。</p>}
            </div>
          ) : <>
            <div className="flex gap-2">
              <input
                type="tel"
                inputMode="tel"
                aria-label="酷狗手机号"
                value={smsPhone}
                disabled={busy || smsSending}
                autoComplete="tel-national"
                onChange={(e) => { setSmsPhone(e.target.value); setSmsCode(''); }}
                placeholder="输入手机号"
                className="min-w-0 flex-1 rounded-full border border-white/14 bg-black/30 px-3.5 py-2 text-[12.5px] text-white placeholder:text-white/35 focus:border-white/30 focus:outline-none"
              />
              <button
                type="button"
                disabled={busy || smsSending || smsCountdown > 0 || !smsPhone.trim()}
                onClick={() => void handleSendKuGouSms()}
                className="apple-glass-pill inline-flex h-9 shrink-0 items-center rounded-full px-3.5 text-[11.5px] font-medium text-white/90 disabled:opacity-45"
              >
                {smsSending ? '发送中...' : smsCountdown > 0 ? `${smsCountdown}s 后重发` : '获取验证码'}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                aria-label="短信验证码"
                autoComplete="one-time-code"
                disabled={busy || smsSending}
                value={smsCode}
                onChange={(e) => setSmsCode(e.target.value)}
                placeholder="输入短信验证码"
                className="min-w-0 flex-1 rounded-full border border-white/14 bg-black/30 px-3.5 py-2 text-[12.5px] text-white placeholder:text-white/35 focus:border-white/30 focus:outline-none"
              />
              <button
                type="button"
                disabled={busy || smsSending || !smsPhone.trim() || !smsCode.trim()}
                onClick={() => void handleKuGouSmsLogin()}
                className="inline-flex h-9 shrink-0 items-center rounded-full bg-white px-5 text-[12px] font-semibold text-[#111115] shadow-md transition-transform hover:bg-white/92 active:scale-96 disabled:opacity-45"
              >
                {busy ? '登录中...' : '登录酷狗'}
              </button>
            </div>
          </>}
        </div>
      )}

      {mode === 'web' && (
        <div
          data-testid="direct-login-card"
          className="flex flex-col items-center justify-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-5 text-center"
        >
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleWebOneTapLogin()}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-white px-6 text-[13px] font-semibold text-[#111115] shadow-md transition-transform hover:bg-white/92 active:scale-96 disabled:opacity-55"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {busy ? '授权中...' : `直接登录${meta.name}`}
          </button>
          <p className="text-[11px] text-white/45">登录后自动同步歌单与曲库</p>
        </div>
      )}

      {mode === 'qr' && (
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5 sm:flex-row">
          <div className="flex h-32 w-32 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white p-2 shadow-lg">
            {qrSession?.qrImageDataUrl ? (
              <img
                src={qrSession.qrImageDataUrl}
                alt={`${meta.name} 登录二维码`}
                className="h-full w-full object-contain"
              />
            ) : (
              <span className="text-center text-[11px] text-neutral-500">
                {qrLoading ? '加载中...' : '未生成'}
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
            <p role="status" aria-live="polite" className="text-[12.5px] font-medium text-white/90">{qrStatus}</p>
            <p className="text-[11px] leading-relaxed text-white/50">
              同一台手机可先点「保存二维码」，再用 {scanApp} 从相册扫码并确认，返回后自动检查。
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-0.5 sm:justify-start">
              <button
                type="button"
                disabled={!qrSession}
                onClick={() => void handleSaveQr()}
                className="apple-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] text-white/90 disabled:opacity-45"
              >
                <Download className="h-3.5 w-3.5" />
                保存二维码
              </button>
              <button
                type="button"
                disabled={!qrSession || checkingQr}
                onClick={() => qrSession && void pollOnce(qrSession, true)}
                className="apple-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] text-emerald-200/95 disabled:opacity-45"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {checkingQr ? '检测中...' : '我已扫码'}
              </button>
              <button
                type="button"
                disabled={qrLoading}
                onClick={() => void loadQr()}
                className="apple-glass-pill inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[11.5px] text-white/75 hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${qrLoading ? 'animate-spin' : ''}`} />
                刷新二维码
              </button>
            </div>
          </div>
        </div>
      )}

      {mode === 'cookie' && (
        <div className="space-y-2.5 rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <textarea
            rows={2}
            value={cookieInput}
            onChange={(e) => setCookieInput(e.target.value)}
            placeholder={meta.cookiePlaceholder}
            className="w-full resize-none rounded-xl border border-white/12 bg-black/30 px-3 py-2 font-mono text-[11.5px] text-white/90 placeholder:text-white/35 focus:border-white/30 focus:outline-none"
          />
          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy || !cookieInput.trim()}
              onClick={() => void handleCookieConnect()}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-semibold text-[#111115] disabled:opacity-45"
            >
              {busy ? '验证并同步中...' : `连接并同步 ${meta.name}`}
            </button>
          </div>
        </div>
      )}

      {mode === 'uid' && meta.supportsUid && (
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-3.5">
          <div className="flex gap-2">
            <input
              type="text"
              inputMode="numeric"
              value={uidInput}
              onChange={(e) => setUidInput(e.target.value)}
              placeholder={meta.uidPlaceholder}
              className="min-w-0 flex-1 rounded-full border border-white/14 bg-black/30 px-3.5 py-1.5 text-[12.5px] text-white placeholder:text-white/35 focus:border-white/30 focus:outline-none"
            />
            <button
              type="button"
              disabled={busy || !uidInput.trim()}
              onClick={() => void handleUidConnect()}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-[12px] font-semibold text-[#111115] disabled:opacity-45"
            >
              {busy ? '同步中...' : '同步'}
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <p role="alert" className="rounded-xl border border-rose-400/28 bg-rose-500/12 px-3 py-2 text-[11.5px] text-rose-200">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
