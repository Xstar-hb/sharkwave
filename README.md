<div align="center">

<br />

<img src="./docs/assets/sharkwave-icon.png" alt="SharkWave" width="84" height="84" />

<h1>SharkWave</h1>

<p>面向安卓横屏的 Apple Liquid Glass 3D 黑胶音乐播放器。</p>

<p>
  <a href="https://github.com/Xstar-hb/sharkwave/releases/latest"><strong>下载 APK</strong></a>
  &nbsp;&middot;&nbsp;
  <a href="#界面预览">界面预览</a>
  &nbsp;&middot;&nbsp;
  <a href="#特性">特性</a>
  &nbsp;&middot;&nbsp;
  <a href="#音源">音源</a>
  &nbsp;&middot;&nbsp;
  <a href="#构建">构建</a>
</p>

<br />

<img src="./docs/assets/preview-coverflow.png" alt="SharkWave CoverFlow 主舞台" width="100%" />

<sub>3D 唱片主舞台 &mdash; 17 槽铺满横屏、实时封面穹顶背光、黑曜石倒影与居中 Liquid Glass 播控栏</sub>

</div>

<br />

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-turntable.png" alt="彩胶唱臂播放器" width="100%" />
      <br />
      <strong>彩胶唱臂播放器</strong>
      <br />
      <sub>水波纹光场 · 封面同色半透彩胶 · 点黑胶暂停、点封面翻出曲库</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-album.png" alt="水波纹专辑详情" width="100%" />
      <br />
      <strong>水波纹专辑详情</strong>
      <br />
      <sub>由专辑墙与色盘直达 · 自动联网补全网易云与 QQ 完整专辑曲目</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-wall.png" alt="全屏流动专辑墙" width="100%" />
      <br />
      <strong>全屏流动专辑墙</strong>
      <br />
      <sub>无边界错落封面瀑布流 · 紧凑居中黑胶卡片与可选同步歌词</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-palette.png" alt="360° 色盘电台" width="100%" />
      <br />
      <strong>360&deg; 色盘电台</strong>
      <br />
      <sub>左上角可滑动环形色轮 · 按封面主色调筛选并连播同色系唱片</sub>
    </td>
  </tr>
</table>

<br />

## 特性

- **120Hz / 144Hz 物理 3D 唱片架** — 原生解锁安卓最高刷新率模式，纯像素 VSync 渲染管线结合两段式速度惯性与欠阻尼苹果弹簧回弹，零闪屏跟手。
- **触觉与拨轮声学反馈** — Android 原生线性马达微震同步 15ms 机械拨轮咔哒声，随切歌节奏逐格落位，支持独立开关。
- **120Hz 无级重力切歌** — 开启时自动归零当前握持角，倾角越大滑行越快，回正自动回弹起播；退入后台自动休眠。
- **两段式播放与灵动岛沉浸态** — 轻点居中唱片原地起播，点底部播控栏进入彩胶唱机；播放静置 5 秒自动隐去外围控件，仅留居中灵动岛胶囊。
- **水波纹专辑页与翻转曲库** — 点击专辑墙封面进入水波纹详情页；在黑胶页轻点封面可原地翻出毛玻璃专辑曲库，轻点空白区展开完整播控。
- **原生后台播放服务** — 基于 Jetpack Media3 `ExoPlayer` 与 `MediaSessionService`，支持锁屏封面、蓝牙线控与本地 `MediaStore` 自动扫描。

<br />

## 音源

| 平台 | 账号与歌单同步 | 音频与歌词 |
| :--- | :--- | :--- |
| **网易云音乐** | 应用内直登 / Cookie / UID / 歌单链接 | EAPI 直连 + 完整专辑补全 |
| **QQ 音乐** | 一键拉起手机 QQ / Cookie / 歌单链接 | CgiGetVkey 直连 + 官方歌词 |
| **酷狗音乐** | 应用内直登 / Cookie / 歌单链接 | 直连播放流 |
| **本地曲库** | Android `MediaStore` 扫描 / 桌面导入 | 离线直读封面与同名 `.lrc` |
| **MusicFree 插件** | JSON 订阅与单文件导入 | 沙盒执行 + 多源自动回退 |

<br />

## 安装

前往 [**Releases**](https://github.com/Xstar-hb/sharkwave/releases/latest) 下载最新的 `SharkWave-debug.apk` 并直接安装（需 `Android 8.0+`）。

<details>
<summary>高刷手机（90Hz / 120Hz / 144Hz）提示</summary>
<br />
SharkWave 已在原生层自动申请设备最高刷新率显示模式。若在 HyperOS、ColorOS、OriginOS 等系统上仍被白名单限制在 60Hz，可在系统「设置 &rarr; 显示与亮度 &rarr; 屏幕刷新率 &rarr; 应用刷新率」中为 SharkWave 手动开启高刷。
</details>

<br />

## 构建

需要 **Node.js &ge; 20**；推送 `v*` 标签后由 [GitHub Actions](./.github/workflows/android-apk.yml) 自动完成测试、打包并发布 APK。

```bash
npm install
npm run dev          # 本地开发（内置 HTTP / 媒体代理）
npm run typecheck    # TypeScript 类型检查
npm test             # 运行自动化测试（93 项）
npm run build && npx cap sync android
```

<details>
<summary>技术栈与项目架构</summary>

<br />

- **前端舞台**：React 19 · TypeScript · Tailwind CSS v4 · Zustand · Vite 6
- **安卓原生**：Capacitor 6 · Kotlin · Jetpack Media3 ExoPlayer · `Sensor.TYPE_GRAVITY` · `PlatformWebLoginDialog`

```mermaid
flowchart LR
    UI["React 19 Stage<br/>CoverFlow · Album Wall · Turntable · Palette"] --> Store["Zustand Stores & Services<br/>NetEase · QQ · KuGou · MusicFree"]
    Store --> Audio["AudioEngine<br/>Physics · Wheel Synth · Switch Guard"]
    Audio --> Native["Android Native (Kotlin)<br/>Media3 ExoPlayer · 120Hz Gravity · Haptics"]
```

</details>

<br />

---

<div align="center">
  <sub>SharkWave &middot; Crafted for immersive landscape listening &middot; <a href="./LICENSE">MIT License</a></sub>
</div>
