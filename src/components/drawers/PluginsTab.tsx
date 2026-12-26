import { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { sharedPluginManager } from '../../plugins/runtime';
import type { PluginMeta, SourceScope } from '../../types/music';

interface PluginsTabProps {
  plugins: PluginMeta[];
  sourceScope: SourceScope;
  onSetSourceScope: (scope: SourceScope) => void;
  onSetPlugins: (plugins: PluginMeta[]) => void;
  onStatusMessage: (msg: string) => void;
}

const SECRET_VAR_PATTERN = /cookie|token|secret|key|auth|password/i;

export function mergePlugins(existing: PluginMeta[], incoming: PluginMeta[]): PluginMeta[] {
  const map = new Map<string, PluginMeta>();
  for (const item of existing) {
    map.set(item.id, item);
  }
  for (const item of incoming) {
    const prev = map.get(item.id);
    if (prev) {
      const mergedVars =
        prev.userVariables || item.userVariables
          ? { ...(item.userVariables ?? {}), ...(prev.userVariables ?? {}) }
          : undefined;
      map.set(item.id, {
        ...item,
        enabled: prev.enabled,
        ...(mergedVars ? { userVariables: mergedVars } : {}),
      });
    } else {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}

export function PluginsTab({
  plugins,
  sourceScope,
  onSetSourceScope,
  onSetPlugins,
  onStatusMessage,
}: PluginsTabProps) {
  const [subUrl, setSubUrl] = useState('');
  const [pluginUrl, setPluginUrl] = useState('');
  const [busyAction, setBusyAction] = useState<'sub' | 'url' | 'file' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draftVars, setDraftVars] = useState<Record<string, Record<string, string>>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleImportSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = subUrl.trim();
    if (!trimmed) {
      return;
    }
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
    if (!trimmed) {
      return;
    }
    setBusyAction('url');
    setErrorMsg(null);
    try {
      const meta = await sharedPluginManager.importFromPluginUrl(trimmed);
      onSetPlugins(mergePlugins(plugins, [meta]));
      setPluginUrl('');
      onStatusMessage(`已导入插件「${meta.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '插件链接导入失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) {
      return;
    }
    setBusyAction('file');
    setErrorMsg(null);
    try {
      const code = await file.text();
      const meta = sharedPluginManager.importFromSource(code);
      onSetPlugins(mergePlugins(plugins, [meta]));
      onStatusMessage(`已导入本地插件「${meta.name}」`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '本地插件解析失败');
    } finally {
      setBusyAction(null);
    }
  };

  const toggleEnabled = (plugin: PluginMeta) => {
    const nextEnabled = !plugin.enabled;
    sharedPluginManager.setPluginEnabled(plugin.id, nextEnabled);
    onSetPlugins(
      plugins.map((item) =>
        item.id === plugin.id ? { ...item, enabled: nextEnabled } : item,
      ),
    );
  };

  const removePlugin = (id: string) => {
    sharedPluginManager.removePlugin(id);
    onSetPlugins(plugins.filter((item) => item.id !== id));
    if (sourceScope === id) {
      onSetSourceScope('all');
    }
  };

  const saveUserVars = (plugin: PluginMeta) => {
    const nextVars = draftVars[plugin.id] ?? plugin.userVariables ?? {};
    sharedPluginManager.setUserVariables(plugin.id, nextVars);
    onSetPlugins(
      plugins.map((item) =>
        item.id === plugin.id ? { ...item, userVariables: nextVars } : item,
      ),
    );
    onStatusMessage(`已保存「${plugin.name}」插件参数`);
  };

  const enabledPlugins = plugins.filter((p) => p.enabled);

  return (
    <div className="flex flex-col gap-3">
      {/* Subtle trusted-plugin notice */}
      <div className="flex items-center gap-2 rounded-2xl border border-amber-300/20 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-100/88">
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
        <span>仅导入你信任的开源插件源（兼容 MusicFree JS 插件规范）。</span>
      </div>

      {/* Active source scope switcher */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-white/52">当前音源:</span>
        {[
          { id: 'all', label: '聚合音源' },
          { id: 'local', label: '本地曲库' },
          ...enabledPlugins.map((p) => ({ id: p.id, label: p.name })),
        ].map((chip) => {
          const active = sourceScope === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              aria-pressed={active}
              onClick={() => onSetSourceScope(chip.id)}
              className={[
                'rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-all',
                active
                  ? 'border-white/35 bg-white/20 text-white'
                  : 'border-white/10 bg-white/[0.04] text-white/62 hover:text-white',
              ].join(' ')}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Import forms */}
      <div className="grid gap-2 sm:grid-cols-2">
        <form onSubmit={handleImportSubscription} className="flex gap-1.5">
          <input
            type="url"
            value={subUrl}
            onChange={(e) => setSubUrl(e.target.value)}
            placeholder="订阅 JSON 链接 URL"
            className="min-w-0 flex-1 rounded-full border border-white/14 bg-white/[0.06] px-3 py-1.5 text-[11.5px] text-white placeholder:text-white/36 focus:border-white/35 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busyAction !== null}
            className="apple-glass-chip flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] text-white/88 disabled:opacity-45"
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
            className="min-w-0 flex-1 rounded-full border border-white/14 bg-white/[0.06] px-3 py-1.5 text-[11.5px] text-white placeholder:text-white/36 focus:border-white/35 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busyAction !== null}
            className="apple-glass-chip flex h-8 shrink-0 items-center gap-1 rounded-full px-3 text-[11px] text-white/88 disabled:opacity-45"
          >
            {busyAction === 'url' && <Loader2 className="h-3 w-3 animate-spin" />}
            <span>导入 JS</span>
          </button>
        </form>
      </div>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] text-white/52">已安装插件 ({plugins.length})</span>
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
          className="apple-glass-chip flex h-7 items-center gap-1.5 rounded-full px-3 text-[11px] text-white/84"
        >
          <Upload className="h-3 w-3" strokeWidth={1.8} />
          <span>上传本地 .js 插件</span>
        </button>
      </div>

      {errorMsg && (
        <p role="alert" className="rounded-xl border border-rose-400/25 bg-rose-500/12 px-3 py-1.5 text-[11.5px] text-rose-100">
          {errorMsg}
        </p>
      )}

      {/* Installed plugin list */}
      {plugins.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/12 bg-white/[0.03] px-4 py-4 text-center text-[11.5px] text-white/46">
          尚未导入第三方音源插件，可粘贴订阅链接或上传本地 .js 插件
        </div>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {plugins.map((plugin) => {
            const hasVars = Boolean(plugin.userVariablesSpec?.length);
            const isExpanded = expandedId === plugin.id;
            const currentDraft = draftVars[plugin.id] ?? plugin.userVariables ?? {};
            return (
              <li
                key={plugin.id}
                className="rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-white/92">
                        {plugin.name}
                      </span>
                      <span className="rounded-full bg-white/10 px-1.5 py-0 text-[9.5px] text-white/62">
                        v{plugin.version}
                      </span>
                      <span className="rounded-full bg-white/8 px-1.5 py-0 text-[9.5px] text-white/54">
                        {plugin.platform}
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {hasVars && (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : plugin.id)}
                        className="apple-glass-chip flex h-6 items-center gap-0.5 rounded-full px-2 text-[10.5px] text-white/75"
                      >
                        <span>参数</span>
                        {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                    )}
                    <button
                      type="button"
                      aria-pressed={plugin.enabled}
                      onClick={() => toggleEnabled(plugin)}
                      className={[
                        'rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-colors',
                        plugin.enabled
                          ? 'border-emerald-300/30 bg-emerald-500/20 text-emerald-100'
                          : 'border-white/12 bg-white/[0.04] text-white/52',
                      ].join(' ')}
                    >
                      {plugin.enabled ? '已启用' : '已停用'}
                    </button>
                    <button
                      type="button"
                      aria-label={`删除 ${plugin.name}`}
                      onClick={() => removePlugin(plugin.id)}
                      className="apple-dock-btn h-6 w-6 text-white/48 hover:text-rose-200"
                    >
                      <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>
                  </div>
                </div>

                {hasVars && isExpanded && (
                  <div className="mt-2 flex flex-col gap-1.5 border-t border-white/10 pt-2">
                    {plugin.userVariablesSpec!.map((spec) => {
                      const isSecret =
                        SECRET_VAR_PATTERN.test(spec.key) ||
                        SECRET_VAR_PATTERN.test(spec.name || '');
                      return (
                        <label key={spec.key} className="flex flex-col gap-0.5 text-[10.5px] text-white/62">
                          <span>{spec.name || spec.key}</span>
                          <input
                            type={isSecret ? 'password' : 'text'}
                            autoComplete={isSecret ? 'off' : undefined}
                            value={currentDraft[spec.key] ?? ''}
                            placeholder={spec.hint || spec.key}
                            onChange={(e) =>
                              setDraftVars((prev) => ({
                                ...prev,
                                [plugin.id]: {
                                  ...(prev[plugin.id] ?? plugin.userVariables ?? {}),
                                  [spec.key]: e.target.value,
                                },
                              }))
                            }
                            className="rounded-lg border border-white/12 bg-black/25 px-2.5 py-1 text-[11.5px] text-white placeholder:text-white/30 focus:border-white/35 focus:outline-none"
                          />
                        </label>
                      );
                    })}
                    <div className="flex justify-end pt-0.5">
                      <button
                        type="button"
                        onClick={() => saveUserVars(plugin)}
                        className="apple-glass-chip h-7 rounded-full px-3 text-[11px] text-white/88"
                      >
                        保存参数
                      </button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
