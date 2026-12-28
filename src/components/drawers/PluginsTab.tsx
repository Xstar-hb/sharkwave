import { useState } from 'react';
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
  Trash2,
} from 'lucide-react';
import { sharedPluginManager } from '../../plugins/runtime';
import type { PluginMeta, SourceScope } from '../../types/music';
import { PluginImportPanel } from './PluginImportPanel';
import { getPluginMonogramTheme, mergePlugins } from './pluginHelpers';

export { mergePlugins };

interface PluginsTabProps {
  plugins: PluginMeta[];
  sourceScope: SourceScope;
  onSetSourceScope: (scope: SourceScope) => void;
  onSetPlugins: (plugins: PluginMeta[]) => void;
  onStatusMessage: (msg: string) => void;
}

const SECRET_VAR_PATTERN = /cookie|token|secret|key|auth|password/i;

const CAPABILITY_ITEMS = [
  { key: 'search', label: '搜索', Icon: Search },
  { key: 'play', label: '播放', Icon: Play },
  { key: 'lyric', label: '歌词', Icon: MessageSquareQuote },
  { key: 'top', label: '排行榜', Icon: BarChart3 },
  { key: 'sheet', label: '歌单', Icon: ListMusic },
  { key: 'import', label: '导入', Icon: Link2 },
] as const;

export function PluginsTab({
  plugins,
  sourceScope,
  onSetSourceScope,
  onSetPlugins,
  onStatusMessage,
}: PluginsTabProps) {
  const [importOpen, setImportOpen] = useState(plugins.length === 0);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [draftVars, setDraftVars] = useState<Record<string, Record<string, string>>>({});

  const enabledPlugins = plugins.filter((p) => p.enabled);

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

  const handleUpdatePlugin = async (plugin: PluginMeta) => {
    if (!plugin.sourceUrl) {
      onStatusMessage(`「${plugin.name}」为本地导入插件，无远程更新地址`);
      return;
    }
    setUpdatingId(plugin.id);
    try {
      const updated = await sharedPluginManager.importFromPluginUrl(plugin.sourceUrl);
      onSetPlugins(mergePlugins(plugins, [{ ...updated, id: plugin.id }]));
      onStatusMessage(`已更新「${updated.name}」至 v${updated.version}`);
    } catch (err) {
      onStatusMessage(err instanceof Error ? err.message : `更新「${plugin.name}」失败`);
    } finally {
      setUpdatingId(null);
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

  return (
    <div data-testid="plugins-tab-v2" className="flex flex-col gap-3">
      {/* Fig 7 Summary Hero Card */}
      <div className="rounded-[22px] border border-white/12 bg-gradient-to-b from-white/[0.08] to-white/[0.03] p-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-baseline gap-1.5">
              <span className="text-[26px] leading-none font-bold tracking-tight text-white tabular-nums">
                {enabledPlugins.length}
              </span>
              <span className="text-[12.5px] font-medium text-white/82">个播放源在用</span>
            </div>
            <p className="mt-1 text-[10.5px] text-white/48 tabular-nums">
              共安装 {plugins.length} 个音源插件
            </p>
          </div>
          <button
            type="button"
            onClick={() => setImportOpen((v) => !v)}
            className="apple-glass-pill inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-3.5 text-[11.5px] font-medium text-white/92 hover:text-white"
          >
            <Plus className={`h-3.5 w-3.5 transition-transform ${importOpen ? 'rotate-45' : ''}`} />
            <span>{importOpen ? '收起' : '添加'}</span>
          </button>
        </div>

        {/* 6-capability overview strip */}
        <div className="mt-3 grid grid-cols-6 gap-1 border-t border-white/[0.08] pt-2.5 text-center">
          {CAPABILITY_ITEMS.map(({ key, label, Icon }) => (
            <div key={key} className="flex flex-col items-center gap-1 text-white/68">
              <Icon className="h-3.5 w-3.5" strokeWidth={1.7} />
              <span className="text-[9.5px] whitespace-nowrap">{label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Collapsible import drawer (expanded by default when empty) */}
      {importOpen && (
        <PluginImportPanel
          plugins={plugins}
          onSetPlugins={onSetPlugins}
          onStatusMessage={onStatusMessage}
          onDone={() => setImportOpen(false)}
        />
      )}

      {/* Active source scope filter pills */}
      <div className="flex flex-wrap items-center gap-1.5 px-0.5">
        <span className="mr-0.5 text-[10.5px] text-white/48">当前播放源:</span>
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
                  : 'border-white/10 bg-white/[0.04] text-white/60 hover:text-white',
              ].join(' ')}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Installed sources grouped dark-glass list (Fig 7) */}
      <div className="space-y-1.5">
        <p className="px-1 text-[11px] font-medium text-white/56">
          已安装 {plugins.length} 个
        </p>

        {plugins.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/12 bg-white/[0.03] px-4 py-5 text-center text-[11.5px] text-white/48">
            尚未导入第三方音源插件，可粘贴订阅链接或上传本地 .js 插件
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.07] overflow-hidden rounded-[20px] border border-white/10 bg-white/[0.04]">
            {plugins.map((plugin) => {
              const hasVars = Boolean(plugin.userVariablesSpec?.length);
              const isExpanded = expandedId === plugin.id;
              const currentDraft = draftVars[plugin.id] ?? plugin.userVariables ?? {};
              const theme = getPluginMonogramTheme(plugin.platform, plugin.name);
              const isUpdating = updatingId === plugin.id;

              return (
                <li key={plugin.id} className="px-3 py-2.5 transition-colors hover:bg-white/[0.03]">
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span
                        aria-hidden="true"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-[15px] font-bold shadow-inner"
                        style={{ backgroundColor: theme.bg, color: theme.fg }}
                      >
                        {theme.letter}
                      </span>
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-white/94">
                            {plugin.name}
                          </span>
                          <span className="shrink-0 text-[10px] text-white/44 tabular-nums">
                            v{plugin.version}
                          </span>
                        </div>
                        <p className="truncate text-[10px] text-white/50">
                          搜索 · 歌词 · 排行榜 · 歌单 · {plugin.platform}
                        </p>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      {hasVars && (
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : plugin.id)}
                          className="apple-glass-chip flex h-6 items-center gap-0.5 rounded-full px-2 text-[10px] text-white/76"
                        >
                          <span>参数</span>
                          {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                        </button>
                      )}
                      {plugin.sourceUrl && (
                        <button
                          type="button"
                          disabled={isUpdating}
                          onClick={() => void handleUpdatePlugin(plugin)}
                          className="apple-glass-chip flex h-6 items-center gap-1 rounded-full px-2.5 text-[10px] text-white/80 disabled:opacity-45"
                        >
                          {isUpdating ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <RefreshCw className="h-2.5 w-2.5" />
                          )}
                          <span>更新</span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={plugin.enabled}
                        aria-label={`启用或停用 ${plugin.name}`}
                        onClick={() => toggleEnabled(plugin)}
                        className={[
                          'relative inline-flex h-[22px] w-[38px] shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-200',
                          plugin.enabled
                            ? 'border-white/30 bg-white/88'
                            : 'border-white/14 bg-white/14',
                        ].join(' ')}
                      >
                        <span
                          className={[
                            'pointer-events-none block h-[16px] w-[16px] rounded-full shadow-sm transition-transform duration-200',
                            plugin.enabled
                              ? 'translate-x-[18px] bg-[#111216]'
                              : 'translate-x-[2px] bg-white/88',
                          ].join(' ')}
                        />
                      </button>
                      <button
                        type="button"
                        aria-label={`删除 ${plugin.name}`}
                        onClick={() => removePlugin(plugin.id)}
                        className="apple-dock-btn h-6 w-6 text-white/42 hover:text-rose-200"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.7} />
                      </button>
                    </div>
                  </div>

                  {hasVars && isExpanded && (
                    <div className="mt-2.5 flex flex-col gap-1.5 border-t border-white/10 pt-2">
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
        )}
      </div>
    </div>
  );
}
