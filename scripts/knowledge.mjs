import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { deepStrictEqual, ok } from 'node:assert/strict'
import { fileURLToPath } from 'node:url'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const read = path => readFileSync(path, 'utf8').replaceAll('\r\n', '\n')
const check = process.argv.includes('--check')
const version = JSON.parse(read('package.json')).version
const tag = 'v' + version
const pattern = /^v(\d+)\.(\d+)\.(\d+)$/
ok(pattern.test(tag), 'Use a numeric release version')
const meta = read('src/lib/appMeta.ts')
const code = meta.match(/APP_BUILD_CODE\s*=\s*(\d+)/)?.[1]
ok(code && meta.includes("APP_VERSION = '" + version + "'") &&
  read('android/app/build.gradle').match(/versionCode\s+(\d+)/)?.[1] === code,
  'Check app version and Android build number')
const releases = readdirSync('docs/releases').filter(f => f.endsWith('.md') && pattern.test(f.slice(0,-3)))
  .map(f => f.slice(0,-3)).sort((a,b) => b.localeCompare(a,'en',{numeric:true}))
ok(releases[0] === tag && releases.includes('v0.9.10'), 'Check current and previous release notes')
const notes = t => read('docs/releases/' + t + '.md').trim()
const base = 'https://github.com/Xstar-hb/sharkwave/releases'
const latest = '[最新公开版](' + base + '/latest)'
const pages = { FEATURES:'功能清单', ARCHITECTURE:'技术架构', DESIGN:'界面与交互' }
const summary = JSON.parse(read('docs/knowledge/' + tag + '.json'))
deepStrictEqual(Object.keys(summary).sort(), Object.keys(pages).sort())
const out = new Map()
for (const [key,title] of Object.entries(pages)) {
  ok(typeof summary[key] === 'string' && summary[key].trim(), 'Missing review for ' + key)
  const path = 'docs/' + key + '.md'
  const marker = '<!-- maintained content -->'
  const parts = read(path).split(marker)
  ok(parts.length === 2 && parts[1].trim(), 'Missing body in ' + path)
  out.set(path, '# SharkWave · ' + title + '\n\n> ' + tag + ' · ' + summary[key].trim() +
    '\n>\n> [项目状态](PROJECT_STATUS.md) · [版本说明](releases/' + tag + '.md) · ' + latest + '\n\n' + marker + parts[1])
}
const history = releases.map(t => {
  const body = notes(t)
  ok(body, 'Empty notes for ' + t)
  return '## [' + t + '](docs/releases/' + t + '.md)\n\n' + body
})
const warning = '这里按仓库版本整理。候选版可能尚未公开，已发布版本以 ' + latest + ' 为准。'
out.set('CHANGELOG.md', '# SharkWave 更新日志\n\n' + warning + ' 更早版本见 [发行历史](' + base + ')。\n\n' + history.join('\n\n') + '\n')
out.set('docs/PROJECT_STATUS.md', [
  '# SharkWave 项目状态',
  'Android 横屏音乐播放器 · 仓库版本 **' + tag + '** · Android 构建号 **' + code + '**',
  warning + ' 若标签不同，请先查阅公开版说明，再讨论尚未发布的变化。',
  '## 本版核对摘要',
  Object.entries(pages).map(([k,title]) => '- [' + title + '](' + k + '.md)　' + summary[k]).join('\n'),
  '## 本版说明', notes(tag),
  '[更新日志](../CHANGELOG.md) · [历次发行](' + base + ') · [主分支提交](https://github.com/Xstar-hb/sharkwave/commits/main/) · [维护方式](knowledge/README.md)'
].join('\n\n') + '\n')
for (const [path,body] of out) {
  if (check) {
    if (read(path) !== body) {
      console.error('Stale ' + path + '. Run node scripts/knowledge.mjs')
      process.exitCode = 1
    }
  } else writeFileSync(path,body)
}
if (!process.exitCode) console.log(tag, check ? 'verified' : 'generated', out.size, 'knowledge pages')
