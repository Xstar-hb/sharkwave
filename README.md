<div align="center">

<br />

<img src="./docs/assets/sharkwave-icon.png" alt="SharkWave Icon" width="112" height="112" />

# SharkWave

**Apple Liquid Glass 风格 · 横屏 3D 黑胶舞台多平台音乐播放器**

*为安卓横屏打造的电影级 3D 唱片架、物理弹簧手感、苹果拨轮震动音效与多平台免扫码聚合听歌体验*

<p>
  <img src="https://img.shields.io/badge/Version-v0.4.1-111115?style=flat-square&logo=github" alt="Version" />
  <img src="https://img.shields.io/badge/Platform-Android%208.0%2B%20%7C%20Web-18181B?style=flat-square&logo=android&logoColor=3DDC84" alt="Platform" />
  <img src="https://img.shields.io/badge/Engine-Media3%20ExoPlayer-18181B?style=flat-square&logo=kotlin&logoColor=7F52FF" alt="Media3" />
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20TypeScript-18181B?style=flat-square&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/Design-Apple%20Liquid%20Glass-18181B?style=flat-square&logo=apple&logoColor=FFFFFF" alt="Apple Liquid Glass" />
</p>

<br />

<img src="./docs/assets/preview-coverflow.png" alt="SharkWave 3D CoverFlow Main Stage" width="100%" />

<sub>主页 3D 唱片舞台 · 17 槽铺满横屏、实时封面取色穹顶背光、黑曜石镜面反光与底部 Apple Liquid Glass 播控栏</sub>

</div>

<br />

---

## 视觉漫游 · Visual Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-lyrics.png" alt="全屏亚克力黑胶与双语歌词" width="100%" />
      <br />
      <strong>全屏透明亚克力黑胶 &amp; 空间双语歌词</strong>
      <br />
      <sub>点底部播控栏展开 · 支持「黑胶 / 纯封面」切换、逐句点击跳转与极光流体背景</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-wall.png" alt="流动专辑墙与悬浮歌词卡" width="100%" />
      <br />
      <strong>电影级流动专辑墙 &amp; 居中悬浮歌词卡</strong>
      <br />
      <sub>4 排无缝交替流动的专辑封面拼接墙，居中悬浮实时双语歌词与迷你播控</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-palette.png" alt="360° 黑胶色盘电台" width="100%" />
      <br />
      <strong>360° 黑胶色盘电台 · 按封面色彩听歌</strong>
      <br />
      <sub>交互式全彩环形色轮，一键「播放全部同色系唱片」与同色系专辑网格</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/preview-explore.png" alt="探索你的声音品味" width="100%" />
      <br />
      <strong>探索你的声音品味 · Bento 推荐中心</strong>
      <br />
      <sub>猜你喜欢、每日推荐 30 首与持久化统计的「近 30 天听得最多的歌曲」</sub>
    </td>
  </tr>
</table>

<div align="center">
  <br />
  <img src="./docs/assets/preview-sources.png" alt="三平台免扫码音源中心" width="84%" />
  <br />
  <sub><b>AUDIO SOURCES 音源与账号中心</b> · 支持 QQ 音乐、网易云音乐、酷狗音乐免扫码直登，以及本地 MediaStore 曲库与 MusicFree 插件扩展</sub>
</div>

<br />

---

## 核心体验亮点 · Highlights

| 维度 | 特性说明 |
| :--- | :--- |
| **物理级 3D 唱片架** | 60fps 欠阻尼苹果弹簧与速度惯性算法：慢拖微调、快甩连切，边界橡胶阻尼、停稳自动播放；左右扩展至 17 槽铺满宽屏，曲库 ≥ 9 张自动环形续接无空边。 |
| **触觉 + 听觉双反馈** | Android 原生线性马达微震（`EFFECT_TICK` / `CLOCK_TICK`）叠加 Web Audio 实时合成的 ~15ms 苹果闹钟级拨轮咔哒声，每经过一张唱片清脆落位（可独立开关）。 |
| **重力倾斜切歌模式** | 原生接入 `Sensor.TYPE_GRAVITY` 横屏倾角传感：左右轻倾手机顺滑翻阅唱片、倾角越大切换越快、放平自动起播，退入后台自动休眠零耗电。 |
| **两段式播放与沉浸全屏** | 轻点居中唱片直接原地起播不打断浏览；点底部 Liquid Glass 播控栏展开全屏亚克力黑胶歌词页；播放静置 5 秒自动隐去顶部与周边辅助按钮，仅留底部播控栏。 |
| **多平台免扫码直登** | 内置 Android 原生 `PlatformWebLoginDialog` 与系统 `CookieManager`（支持读取 `HttpOnly` 凭据）：QQ 音乐支持放行 `wtloginmqq://` 一键拉起手机 QQ 授权；网易云与酷狗应用内直登自动抓凭据并同步歌单。 |
| **原生后台音频服务** | 基于 Jetpack Media3 `ExoPlayer` + `MediaSessionService` 前台服务，支持锁屏/通知栏封面与播控、蓝牙耳机线控、自定义防盗链请求头与本地 `MediaStore` 扫描。 |

---

## 音源接入矩阵 · Audio Sources

| 音源平台 | 免扫码直登 | Cookie / UID 同步 | 直连音频与歌词 | 扩展方式 |
| :--- | :---: | :---: | :---: | :--- |
| **网易云音乐** | 应用内官方页直登 | Cookie / UID 免登 | EAPI + WEAPI + 自动降级 | 单链同步 / 插件 |
| **QQ 音乐** | 一键拉起手机 QQ 授权 | Cookie / QQ号同步 | CgiGetVkey + 官方歌词 | 单链同步 / 插件 |
| **酷狗音乐** | 应用内官方页直登 | Cookie 同步 | 直连播放流 | 单链同步 / 插件 |
| **本地曲库** | Android `MediaStore` 扫描 | 自动提取内嵌封面与同名 `.lrc` | 离线原盘直播 | 桌面多文件导入 |
| **MusicFree 插件** | 支持 JSON 订阅与单文件导入 | 保留独立参数与密钥掩码 | 沙盒执行 + 多源回退 | 兼容常见 JS 插件 |

---

## 系统架构 · Architecture

```mermaid
flowchart LR
    subgraph UI["Frontend Stage · React 19 + TypeScript + Tailwind v4"]
        CF["3D CoverFlow<br/>Spring Physics"]
        AW["Album Wall<br/>Marquee + Lyrics"]
        PR["360° Palette Radio<br/>& Explore Bento"]
        FS["FullScreen Acrylic Vinyl<br/>& Spatial Lyrics"]
        HUD["Apple Liquid Glass Dock<br/>& Auto-Immersive HUD"]
    end

    subgraph CORE["State & Platform Services"]
        ST["Zustand Stores<br/>Library / Player / Accounts"]
        PL["Direct Platform APIs<br/>NetEase EAPI · QQ · KuGou"]
        MF["MusicFree Plugin Sandbox<br/>& Playlist Link Sync"]
        AE["AudioEngine<br/>Switch Guard · Wheel Synth"]
    end

    subgraph NATIVE["Android Native · Capacitor 6 + Kotlin"]
        VA["VinylAudioPlugin<br/>Haptics · Gravity · WebLogin"]
        MS["VinylMediaService<br/>Media3 ExoPlayer + MediaSession"]
        LA["LocalAudioPlugin<br/>MediaStore + Artwork Cache"]
    end

    UI --> ST
    ST --> PL & MF & AE
    AE --> VA & MS
    ST --> LA
```

---

## 本地开发与云端编译 · Development & CI/CD

### 环境要求
- **Node.js** `>= 20`
- **JDK** `21`（仅本地编译 Android 时需要；日常发版已全自动托管于 GitHub Actions）

### 常用命令

```bash
# 安装依赖
npm install

# 启动桌面开发服务器（内置 /api/http-proxy 与 /api/media-proxy）
npm run dev

# 类型检查 & 单元测试（85 项自动化测试）
npm run typecheck
npm test

# 构建生产资源并同步至 Android 工程
npm run build
npx cap sync android
```

### GitHub Actions 自动编译 APK

仓库已配置 [`.github/workflows/android-apk.yml`](./.github/workflows/android-apk.yml)：

1. 推送代码至 `main` 或打语义化版本标签（如 `v0.4.1`）后，CI 自动执行 `typecheck` → `vitest` → `vite build` → `cap sync android` → `./gradlew assembleDebug --no-daemon`；
2. 构建完成后自动上传 `SharkWave-debug-apk` 制品；
3. 当推送 `v*` 标签时，自动将 **`SharkWave-debug.apk`** 挂载至对应的 GitHub Release 供安卓手机直接下载安装。

---

<div align="center">
  <sub>Built with craft for immersive landscape listening · <b>SharkWave</b></sub>
</div>
