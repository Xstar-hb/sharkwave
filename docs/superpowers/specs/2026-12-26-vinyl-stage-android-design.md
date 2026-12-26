# VinylStage — 安卓横屏 3D 唱片卡片多平台音乐播放器设计文档

## 1. 设计意图与背景（Why）
主流开源安卓音乐播放器（MusicFree、LX Music、Namida、Gramophone 等）大多以竖屏列表工具形态为主，缺乏桌面端 **VinylAUDIO** 的空间陈列仪式感与 **Mineradio** 的沉浸歌词氛围。

本项目旨在打造一款**专为安卓手机横屏设计的 Apple 风格沉浸式 3D 唱片音乐播放器（VinylStage）**：
- 整体视觉严格对齐 **Apple 设计语言（iOS / visionOS Liquid Glass 美学）**：大面积克制留白、精准排版层级、连续曲率圆角、弹簧物理动效，以及深暗镜面舞台上的 **3D CoverFlow 唱片卡片架**与随居中封面主色呼吸的柔和光晕（视觉基准见同目录 [reference-vinyl-coverflow.jpg](./assets/reference-vinyl-coverflow.jpg)）；
- **底部播放中控采用高保真 Apple Liquid Glass（液态玻璃）质感**：多层磨砂透射、边缘镜面高光折射、柔和内描边与微光进度条；
- **多平台歌曲与歌单同步**：兼容 **MusicFree 开源 JS 音源插件协议**，重点围绕**同步网易云音乐、QQ 音乐、酷狗音乐**等主流平台的歌曲、歌单（链接/ID 一键导入与刷新同步）与本地曲库打造流畅闭环；
- **GitHub 仓库托管 + GitHub Actions 自动编译真机 APK**（用户明确指定）：先在 GitHub 创建独立仓库，后续每完成一版自动推送并由 GitHub Actions 编译发布可直装安卓手机的 `.apk`。

---

## 2. 目标、非目标与反目标

### 核心目标（Goals）
1. **横屏 3D 唱片卡片主舞台（对标 `assets/reference-vinyl-coverflow.jpg`）**：
   - 深黑曜石舞台背景 + 居中封面主色提取的柔和顶部径向氛围光 + 独立渲染的暗镜面地板倒影（规避 Android WebView 中 `preserve-3d` 与 `backdrop-filter` 同层合成裁剪问题）。
   - 60fps 手势驱动 3D CoverFlow 唱片卡片架：触摸滑动、惯性吸附、点击两侧卡片平滑居中、右下角索引滑块快速穿梭。
   - 六区极简 **Apple Liquid Glass（液态玻璃）** 悬浮胶囊（`backdrop-filter: blur + saturate`、边缘镜面高光描边、顶部折射内高光与微弹反馈）：
     - 左上：极简标识 `VINYL •`
     - 顶中：Apple 风格液态玻璃分段胶囊 `专辑 | 歌单 | 色盘 | 探索`，下方轻量副操作胶囊 `专辑墙 | 随机选`
     - 右上：液态玻璃搜索胶囊 `搜索...` + 刷新按钮 + 曲目/项目计数胶囊
     - 左下：多平台/音源切换胶囊（支持切换 `聚合源` / 网易云 / QQ / 酷狗 / 其他导入插件 / `本地曲库`，点击展开插件与歌单同步中心）
     - 底中：**核心 Apple Liquid Glass 液态玻璃播放中控胶囊**（圆角封面、歌名/歌手、上一曲/播放暂停/下一曲、队列按钮、底部极细柔光进度条、光学高光边框与按压微缩动效）
     - 右下：液态玻璃卡片索引滑块胶囊（如 `04 / 30`）
2. **两段式播放交互（用户明确决策）**：
   - **留在卡片架原地即点即播**：点击居中 3D 封面卡片后，直接原地播放/暂停当前专辑或歌单，留在卡片架不强制跳页；需要挑单曲时可点击右侧/底部队列图标拉出半透明玻璃曲目抽屉。
   - **点击底中播控胶囊展开全屏歌词舞台**：平滑向上展开全屏沉浸舞台——左侧为透明亚克力质感旋转黑胶唱盘（带唱臂落针动画，可切「黑胶 / 纯净封面」），右侧为景深分层同步滚动歌词（支持逐行高亮、原文+翻译、点击跳转进度），背景为柔和封面主色流体极光。
3. **多平台歌曲与歌单同步（网易云 / QQ / 酷狗等）+ 本地曲库**：
   - 兼容 **MusicFree 开源插件协议**（支持订阅 URL、单插件 `.js` URL、本地 `.js` 文件导入，以及插件 `userVariables` 表单与多音质自动降级）。
   - **主流平台歌单一键导入与同步中心**：支持粘贴**网易云音乐 / QQ 音乐 / 酷狗音乐**歌单分享链接或歌单 ID，自动识别平台并调用对应已导入插件的 `importMusicSheet`（同时内置基于公开只读接口的歌单元数据解析兜底，并支持点击「重新同步」刷新歌单曲目，同步后的歌单自动以 3D 卡片形态进入 `歌单` 与 `专辑` 舞台）。
   - 完整支持单曲级自定义 HTTP 请求头（`Referer` / `User-Agent` / `Cookie`）与流媒体格式（MP3 / AAC / FLAC / HLS / DASH）。
   - 保留本地音频 `MediaStore` 自动扫描与单文件导入入口，并内置精选离线演示专辑卡片，开箱即用。
4. **GitHub Actions 自动构建真机安卓 APK（用户明确决策）**：
   - 配置 `.github/workflows/android-apk.yml`：在 `ubuntu-latest` 上安装 Node.js 20 + JDK 21 + Android SDK，自动执行 `npm ci && npm run build && npx cap sync android && ./gradlew assembleDebug`（并预留 Release 签名 Secrets 支持），构建产物 `.apk` 自动上传为 Workflow Artifact；推送 `v*` tag 时自动创建 **GitHub Release** 并附带可直装手机的 `.apk`。

### 非目标（Non-Goals）
- **不内置版权音乐文件或硬编码破解密钥**：保持纯净空壳播放器定位，外部平台源由用户自行导入插件或歌单。
- **V1 不做离线下载管理器**（架构默认决策：先保证在线流式播放 + 本地已有歌曲播放极简可靠，下载队列留作 V2）。
- **V1 不做复杂竖屏主布局、云端账号后端、评论区社交、10 段专业 EQ、桌面悬浮歌词覆盖层**。

### 反目标（Anti-Goals）
- 退化成拥挤的列表式界面，破坏参考图的舞台留白与液态玻璃呼吸感。
- 3D 卡片滑动掉帧、倒影被裁切或出现生硬方块边缘。
- 手机锁屏/切后台后播放中断，或无锁屏/耳机线控响应。
- 插件接口因 WebView 跨域（CORS）或缺少自定义 `Referer` 请求头而无法搜歌/出声。

---

## 3. 技术方案对比与选型（Approaches）

| 方案 | 核心架构 | 权衡取舍 | 结论 |
| :--- | :--- | :--- | :--- |
| **方案 A（已选定）** | **Vite + React + TypeScript + Tailwind（CSS 3D / Canvas 视觉引擎）+ Capacitor 原生安卓壳 + GitHub Actions 构建 APK** | 1:1 复刻参考图级 3D CoverFlow 倒影、液态毛玻璃与流体光晕；本地浏览器可毫秒级实时预览调优；通过 `CapacitorHttp` 绕过 CORS 并运行 MusicFree 插件层；GitHub Actions 自动出安卓真机 `.apk`，免除本机复杂构建环境折腾；一套代码同时支持平板/桌面浏览器。 | **用户选定** |
| 方案 B | React Native（借鉴 MusicFree + 重写横屏 3D UI） | 插件原生兼容度高，但安卓 RN 实现高保真毛玻璃与 3D 镜面倒影成本高、原生编译链重。 | 未选用 |
| 方案 C | 纯原生 Kotlin + Jetpack Compose + Media3 + QuickJS | 包体积和纯原生性能最优，但 JS 插件垫片工程量大、视觉调优反馈慢。 | 未选用 |

---

## 4. 关键架构决策（含评审补全项）

> 以下条款中标明 **（默认决策）** 的内容为我们在评审阶段为你定好的务实 V1 方案，如有调整需求可随时修改。

1. **内容模型与音源作用域（默认决策）**：
   - `专辑` / `色盘` / `专辑墙` 统一展示**用户个人书架（Library）**：包含内置演示专辑 + 已扫描本地专辑 + 用户在 `搜索`/`探索` 中收藏的在线专辑与单曲（无专辑归属的零散单曲自动按独立单曲卡片展示）。
   - 音源适配器补齐 `getAlbumInfo`，同时支持 `search`、`getMediaSource`、`getLyric`、`getTopLists`、`getTopListDetail`、`getRecommendSheetTags`、`getRecommendSheetsByTag`、`getMusicSheetInfo`、`importMusicSheet`。
   - 左下角音源胶囊切换全局范围：`聚合源`（默认：书架展示全部，`搜索`/`探索` 聚合已启用插件）、`指定插件`（`搜索`/`探索` 定向该插件）、`本地曲库`（书架仅显示本地，`探索` 显示本地最近添加与随机精选）。
   - V1 **以在线多平台插件 + 歌单导入为主入口**（首次打开呈现内置演示 3D 卡片架 + 插件导入引导，不强制弹窗索要存储权限；用户切到 `本地曲库` 点击扫描时再申请权限）。
2. **本地音频与权限模型（默认决策）**：
   - 安卓真机通过精简自定义 Kotlin Capacitor Plugin 调用系统 `MediaStore` 自动扫描音频（Android 13+ 申请 `READ_MEDIA_AUDIO`，Android 8–12 申请 `READ_EXTERNAL_STORAGE`），读取音频内嵌元数据/封面（`MediaMetadataRetriever`）及同目录同名 `.lrc` 歌词，刷新按钮触发增量重扫。
   - Web 预览态通过标准文件选择器导入本地音频用于调试体验。
3. **在线流媒体、自定义请求头与离线范围（默认决策）**：
   - **V1 为纯在线流式播放 + 本地已有歌曲播放**（不含在线下载管理器，留作 V2）。
   - 安卓真机自定义 Kotlin Capacitor Plugin 封装 **AndroidX Media3 ExoPlayer**（集成 `media3-exoplayer-hls` / `media3-exoplayer-dash` + `DefaultHttpDataSource.Factory`），完整支持单曲级 `Referer` / `User-Agent` / `Cookie` 请求头与 FLAC/HLS/DASH 流，并托管在 `MediaSessionService` 前台服务中，实现熄屏后台保活、锁屏封面切歌与耳机线控。
   - 桌面浏览器预览态在 Vite 开发服务器提供轻量代理中间件 `/api/media-proxy`（透传自定义请求头），确保 B 站、网易云等插件在浏览器调试期也能直接播放出声。
4. **MusicFree 插件沙箱与配置（默认决策）**：
   - 采用与 MusicFree 一致的进程内受控 CommonJS 包装器 `new Function('require', 'module', 'exports', 'env', code)`，白名单映射 `axios`（底层走 `CapacitorHttp` 绕过 CORS，Web 开发态走 Vite 代理）、`cheerio`、`crypto-js`、`dayjs`、`qs`、`he`、`big-integer`。
   - 支持插件 `userVariables`（按插件声明动态渲染设置表单，本地持久化保存并通过 `env.getUserVariables()` 注入）及多音质选择与自动降级（`super` -> `high` -> `standard` -> `low`）。
5. **Android 版本基线与横屏策略（默认决策）**：
   - `minSdk = 26`（Android 8.0+）、`compileSdk = 34`、`targetSdk = 34`；强制开启硬件加速与 Edge-to-Edge 沉浸式全屏。
   - 默认锁定 **`sensorLandscape`**（允许手机正反两个横屏方向自由翻转，不误切竖屏）；若用户在设置中关闭横屏锁定，允许旋转并在窄屏竖屏下自动折叠为极简兜底排布，避免六区悬浮胶囊重叠。
6. **仓库与项目目录**：
   - 本地代码仓库目录：`H:\AIwork\vinyl-stage`（独立 Git 仓库，与 `h:\work` 完全隔离），推送至用户 GitHub 新仓库并启用 GitHub Actions 自动构建 `.apk`。

---

## 5. 留给实现阶段（Builder）自主决定的细节
- 3D CoverFlow 卡片精确透视角度、缩放曲线、阻尼系数、阴影与倒影遮罩参数（在横屏 844×390 / 915×412 与 16:9 视口下实测调优）。
- 封面主色提取与色盘聚类算法细节、IndexedDB 本地数据表结构与封面缓存上限。
- 音频状态管理库（如 Zustand）与歌词解析器（LRC / 逐行双语时间戳匹配）内部实现。
- 内置离线演示专辑的免版权合成/示例音频与矢量/渐变高颜值封面素材制作。
