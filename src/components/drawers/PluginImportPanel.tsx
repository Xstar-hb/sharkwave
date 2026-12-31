import { Loader2, ShieldAlert, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { sharedPluginManager } from '../../plugins/runtime';
import type { PluginMeta } from '../../types/music';
import { mergePlugins } from './pluginHelpers';

interface PluginImportPanelProps {
  plugins: PluginMeta[];
  onSetPlugins: (plugins: PluginMeta[]) => void;
  onStatusMessage: (msg: string) => void;
  onDone?: () => void;
}

export function PluginImportPanel({
  plugins,
  onSetPlugins,
  onStatusMessage,
  onDone,
}: PluginImportPanelProps) {
  const [subUrl, setSubUrl] = useState('');
  const [pluginUrl, setPluginUrl] = useState('');
  const [busyAction, setBusyAction] = useState<'sub' | 'url' | 'file' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleImportSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = subUrl.trim();
    if (!trimmed) return;
    setBusyAction('sub');
    setErrorMsg(null);
    try {
      const imported = await sharedPluginManager.importFromSubscriptionUrl(trimmed);
      if (imported.length === 0) {
        setErrorMsg('订阅地址中未解析到有效插件');
      } else {
        onSetPlugins(mergePlugins(plugins, imported));
        setSubUrl('');
        onStatusMessage(`已从订阅导入 ${imported.length} 个音源插件`);
        onDone?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '订阅导入失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportPluginUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = pluginUrl.trim();
    if (!trimmed) return;
    setBusyAction('url');
    setErrorMsg(null);
    try {
      const meta = await sharedPluginManager.importFromPluginUrl(trimmed);
      onSetPlugins(mergePlugins(plugins, [meta]));
      setPluginUrl('');
      onStatusMessage(`已导入插件「${meta.name}」`);
      onDone?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '插件链接导入失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusyAction('file');
    setErrorMsg(null);
    try {
      const code = await file.text();
      const meta = sharedPluginManager.importFromSource(code);
      onSetPlugins(mergePlugins(plugins, [meta]));
      onStatusMessage(`已导入本地插件「${meta.name}」`);
      onDone?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '本地插件解析失败');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-white/12 bg-white/[0.04] p-3">
      <div className="flex items-center gap-2 rounded-xl border border-amber-300/18 bg-amber-500/8 px-2.5 py-1.5 text-[10.5px] text-amber-100/85">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
        <span>仅导入可信且有权使用的脚本。支持 MusicFree 和 LX 的 musicUrl 播放解析。</span>
      </div>

      <div className="grid gap-2 sm:grid-cols-2">
        <form onSubmit={handleImportSubscription} className="flex gap-1.5">
          <input
            type="url"
            value={subUrl}
            onChange={(e) => setSubUrl(e.target.value)}
            placeholder="订阅 JSON 链接 URL"
            className="min-w-0 flex-1 rounded-full border border-white/12 bg-black/28 px-3 py-1.5 text-[11px] text-white placeholder:text-white/36 focus:border-white/32 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busyAction !== null}
            className="apple-glass-chip flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] text-white/90 disabled:opacity-45"
          >
            {busyAction === 'sub' && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>订阅导入</span>
          </button>
        </form>

        <form onSubmit={handleImportPluginUrl} className="flex gap-1.5">
          <input
            type="url"
            value={pluginUrl}
            onChange={(e) => setPluginUrl(e.target.value)}
            placeholder="单个插件 .js 链接 URL"
            className="min-w-0 flex-1 rounded-full border border-white/12 bg-black/28 px-3 py-1.5 text-[11px] text-white placeholder:text-white/36 focus:border-white/32 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busyAction !== null}
            className="apple-glass-chip flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] text-white/90 disabled:opacity-45"
          >
            {busyAction === 'url' && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>导入 JS</span>
          </button>
        </form>
      </div>

      <div className="flex items-center justify-end">
        <input
          ref={fileInputRef}
          type="file"
          accept=".js,.cjs,.txt"
          onChange={(e) => void handleFileChange(e)}
          className="hidden"
        />
        <button
          type="button"
          disabled={busyAction !== null}
          onClick={() => fileInputRef.current?.click()}
          className="apple-glass-chip flex h-7 items-center gap-1.5 rounded-full px-3 text-[10.5px] text-white/86"
        >
          <Upload className="h-3 w-3" strokeWidth={1.8} />
          <span>上传本地 .js 插件</span>
        </button>
      </div>

      {errorMsg && (
        <p
          role="alert"
          className="rounded-xl border border-rose-400/25 bg-rose-500/12 px-3 py-1.5 text-[11px] text-rose-100"
        >
          {errorMsg}
        </p>
      )}
    </div>
  );
}
