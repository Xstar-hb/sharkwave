import type { PluginMeta } from '../../types/music';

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

export function getPluginMonogramTheme(platform: string, name: string): {
  letter: string;
  bg: string;
  fg: string;
} {
  const key = `${platform} ${name}`.toLowerCase();
  if (key.includes('netease') || key.includes('wyy') || key.includes('网易') || key.includes('163')) {
    return { letter: 'W', bg: 'rgba(20, 96, 108, 0.56)', fg: '#67E8F9' };
  }
  if (key.includes('qq') || key.includes('yqq')) {
    return { letter: 'Q', bg: 'rgba(88, 66, 134, 0.56)', fg: '#DDD6FE' };
  }
  if (key.includes('kuwo') || key.includes('kw') || key.includes('酷我')) {
    return { letter: 'K', bg: 'rgba(116, 98, 42, 0.58)', fg: '#FDE68A' };
  }
  if (key.includes('kugou') || key.includes('kg') || key.includes('酷狗')) {
    return { letter: 'K', bg: 'rgba(104, 86, 52, 0.58)', fg: '#FED7AA' };
  }
  if (key.includes('migu') || key.includes('mg') || key.includes('咪咕')) {
    return { letter: 'M', bg: 'rgba(122, 62, 62, 0.58)', fg: '#FECACA' };
  }
  if (key.includes('qishui') || key.includes('qs') || key.includes('汽水')) {
    return { letter: 'Q', bg: 'rgba(112, 82, 46, 0.58)', fg: '#FDE68A' };
  }
  const letter = (name.trim()[0] || platform.trim()[0] || 'P').toUpperCase();
  return { letter, bg: 'rgba(71, 85, 105, 0.56)', fg: '#E2E8F0' };
}
