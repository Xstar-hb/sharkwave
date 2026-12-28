import { useRef, useState } from 'react';
import {
  BarChart3,
  ChevronDown,
  ChevronUp,
  Link2,
  ListMusic,
  Loader2,
  MessageSquareQuote,
  Play,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type { PluginCapability } from '../../plugins/pluginManager';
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

const CAPABILITY_META: Array<{
  id: PluginCapability;
  label: string;
  icon: typeof Search;
}> = [
  { id: 'search', label: '搜索', icon: Search },
  { id: 'play', label: '播放', icon: Play },
  { id: 'lyric', label: '歌词', icon: MessageSquareQuote },
  { id: 'toplist', label: '排行榜', icon: BarChart3 },
  { id: 'sheet', label: '歌单', icon: ListMusic },
  { id: 'import', label: '导入', icon: Link2 },
];

const BADGE_PALETTES = [
  'bg-teal-600/80 text-teal-50',
  'bg-indigo-600/80 text-indigo-50',
  'bg-amber-600/80 text-amber-50',
  'bg-rose-600/80 text-rose-50',
  'bg-sky-600/80 text-sky-50',
  'bg-emerald-600/80 text-emerald-50',
];

function getPluginBadgeClass(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i += 1) {
    sum += name.charCodeAt(i);
  }
  return BADGE_PALETTES[sum % BADGE_PALETTES.length];
}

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
  const [showAddForm, setShowAddForm] = useState(plugins.length === 0);
  const [subUrl, setSubUrl] = useState('');
  const [pluginUrl, setPluginUrl] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draftVars, setDraftVars] = useState<Record<string, Record<string, string>>>({});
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
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '本地插件解析失败');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRefreshPlugin = async (plugin: PluginMeta) => {
    setBusyAction(`refresh:${plugin.id}`);
    setErrorMsg(null);
    try {
      const updated = await sharedPluginManager.refreshPlugin(plugin.id);
      onSetPlugins(plugins.map((item) => (item.id === plugin.id ? updated : item)));
      onStatusMessage(`已更新「${updated.name}」至 v${updated.version}`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '插件更新失败');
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
  const activeCaps = new Set<PluginCapability>();
  for (const p of enabledPlugins) {
    sharedPluginManager.getPluginCapabilities(p.id).forEach((c) => activeCaps.add(c));
  }

  return (
    <div className="flex flex-col gap-3">
      {/* Fig-7 sleek summary hero card */}
      <div className="rounded-[22px] border border-white/12 bg-white/[0.05] p-3.5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[28px] leading-none font-bold text-white tabular-nums">
                {enabledPlugins.length}
              </span>
              <span className="text-[12.5px] font-medium text-white/85">个播放源在用</span>
            </div>
            <p className="mt-1 text-[11px] text-white/48 tabular-nums">
              共安装 {plugins.length} 个 · 兼容 MusicFree 插件规范
            </p>
          </div>
          <button
            type="button"
            aria-expanded={showAddForm}
            onClick={() => setShowAddForm((v) => !v)}
            className="apple-glass-pill inline-flex h-8 items-center gap-1 rounded-full px-3 text-[11.5px] font-medium text-white/92 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加</span>
          </button>
        </div>

        {/* 6 capability indicators */}
        <div className="mt-3 grid grid-cols-6 gap-1 border-t border-white/8 pt-2.5 text-center">
          {CAPABILITY_META.map(({ id, label, icon: Icon }) => {
            const supported = activeCaps.has(id);
            return (
              <div
                key={id}
                className={[
                  'flex flex-col items-center gap-1',
                  supported ? 'text-white/90' : 'text-white/32',
                ].join(' ')}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.8} />
                <span className="text-[10px]">{label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Collapsible import controls */}
      {showAddForm && (
        <div className="space-y-2 rounded-[20px] border border-white/10 bg-black/24 p-3">
          <div className="flex items-center gap-2 rounded-xl border border-amber-300/18 bg-amber-500/8 px-2.5 py-1.5 text-[10.5px] text-amber-100/85">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={1.8} />
            <span>仅导入你信任的开源插件源。</span>
          </div>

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

          <div className="flex justify-end">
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
        </div>
      )}

      {/* Active source scope switcher */}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-[11px] text-white/50">当前音源:</span>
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
                'rounded-full border px-2.5 py-0.5 text-[10.5px] font-medium transition-all',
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

      {errorMsg && (
        <p role="alert" className="rounded-xl border border-rose-400/25 bg-rose-500/12 px-3 py-1.5 text-[11.5px] text-rose-100">
          {errorMsg}
        </p>
      )}

      {/* Fig-7 clean grouped installed plugins list */}
      {plugins.length === 0 ? (
        <div className="rounded-[20px] border border-dashed border-white/12 bg-white/[0.03] px-4 py-5 text-center text-[11.5px] text-white/46">
          尚未导入第三方音源插件，可点击右上角「添加」导入订阅或本地 .js 插件
        </div>
      ) : (
        <div className="space-y-1.5">
          <p className="px-1 text-[11px] text-white/50 tabular-nums">已安装 {plugins.length} 个</p>
          <ul className="divide-y divide-white/8 overflow-hidden rounded-[22px] border border-white/12 bg-white/[0.05]">
            {plugins.map((plugin) => {
              const hasVars = Boolean(plugin.userVariablesSpec?.length);
              const isExpanded = expandedId === plugin.id;
              const currentDraft = draftVars[plugin.id] ?? plugin.userVariables ?? {};
              const caps = sharedPluginManager.getPluginCapabilities(plugin.id);
              const capText =
                caps.length > 0
                  ? caps
                      .map((c) => CAPABILITY_META.find((m) => m.id === c)?.label)
                      .filter(Boolean)
                      .join(' · ')
                  : plugin.platform;
              const monogram = (plugin.name || plugin.platform || 'S').slice(0, 1).toUpperCase();
              const isRefreshing = busyAction === `refresh:${plugin.id}`;

              return (
                <li key={plugin.id} className="px-3.5 py-2.5">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-[14px] font-bold shadow-sm ${getPluginBadgeClass(plugin.name)}`}
                      >
                        {monogram}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-white/94">
                            {plugin.name}
                          </span>
                          <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0 text-[9.5px] text-white/58 tabular-nums">
                            v{plugin.version}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[10.5px] text-white/50">
                          {capText}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {hasVars && (
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : plugin.id)}
                          className="apple-glass-chip flex h-7 items-center gap-0.5 rounded-full px-2 text-[10.5px] text-white/75"
                        >
                          <span>参数</span>
                          {isExpanded ? (
                            <ChevronUp className="h-3 w-3" />
                          ) : (
                            <ChevronDown className="h-3 w-3" />
                          )}
                        </button>
                      )}
                      {plugin.sourceUrl && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleRefreshPlugin(plugin)}
                          aria-label={`更新 ${plugin.name}`}
                          className="apple-glass-chip flex h-7 items-center gap-1 rounded-full px-2.5 text-[10.5px] text-white/82 disabled:opacity-45"
                        >
                          <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`} />
                          <span>更新</span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={plugin.enabled}
                        aria-label={`${plugin.enabled ? '停用' : '启用'} ${plugin.name}`}
                        onClick={() => toggleEnabled(plugin)}
                        className={[
                          'relative inline-flex h-[24px] w-[42px] shrink-0 items-center rounded-full border p-[2px] transition-colors',
                          plugin.enabled
                            ? 'border-white/30 bg-white/90'
                            : 'border-white/14 bg-white/[0.12]',
                        ].join(' ')}
                      >
                        <span
                          className={[
                            'h-[18px] w-[18px] rounded-full shadow transition-transform duration-200',
                            plugin.enabled
                              ? 'translate-x-[18px] bg-[#111116]'
                              : 'translate-x-0 bg-white/70',
                          ].join(' ')}
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除 ${plugin.name}`}
                        onClick={() => removePlugin(plugin.id)}
                        className="apple-dock-btn h-7 w-7 text-white/44 hover:text-rose-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  </div>

                  {hasVars && isExpanded && (
                    <div className="mt-2.5 flex flex-col gap-1.5 border-t border-white/10 pt-2.5">
                      {plugin.userVariablesSpec!.map((spec) => {
                        const isSecret =
                          SECRET_VAR_PATTERN.test(spec.key) ||
                          SECRET_VAR_PATTERN.test(spec.name || '');
                        return (
                          <label
                            key={spec.key}
                            className="flex flex-col gap-0.5 text-[10.5px] text-white/62"
                          >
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
        </div>
      )}
    </div>
  );
}
