<div align="center">

<br />
<br />

<img src="./docs/assets/sharkwave-icon.png" alt="SharkWave" width="88" height="88" />

<br />
<br />

<sub>SharkWave &middot; Android Landscape Edition</sub>

<h1>好音乐，值得一块横过来的屏幕。</h1>

<p>
  专为安卓横屏设计的 3D 黑胶与 Apple Liquid Glass 音乐播放器。<br />
  高刷物理唱片架、半透彩胶唱机、动态流体光场与多平台曲库，在纯粹秩序中安静呈现。
</p>

<br />

<p>
  <a href="https://github.com/Xstar-hb/sharkwave/releases/latest"><strong>下载最新版 APK</strong></a>
  &nbsp;&nbsp;&middot;&nbsp;&nbsp;
  <a href="#一块屏四个空间">界面预览</a>
  &nbsp;&nbsp;&middot;&nbsp;&nbsp;
  <a href="#设计细节">设计细节</a>
  &nbsp;&nbsp;&middot;&nbsp;&nbsp;
  <a href="#曲库与登录">曲库与登录</a>
  &nbsp;&nbsp;&middot;&nbsp;&nbsp;
  <a href="#技术规格">技术规格</a>
</p>

<br />
<br />

<img src="./docs/assets/preview-coverflow.png" alt="SharkWave CoverFlow 主舞台" width="100%" />

<br />
<sub>CoverFlow 主舞台 &mdash; 17 槽无界横向唱片架、封面穹顶漫反射背光、黑曜石倒影与居中 Liquid Glass 播控岛。</sub>

</div>

<br />
<br />

---

<br />

[项目状态](docs/PROJECT_STATUS.md) · [更新日志](CHANGELOG.md) · [功能清单](docs/FEATURES.md) · [技术架构](docs/ARCHITECTURE.md) · [设计规范](docs/DESIGN.md) · [维护说明](docs/knowledge/README.md)

## 一块屏，四个空间

每一处视图只保留音乐与光线本身，没有多余的卡片边框与信息堆砌。

<table>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./docs/assets/preview-turntable.png" alt="彩胶唱臂播放器" width="100%" />
      <br />
      <br />
      <strong>彩胶唱臂播放器</strong>
      <br />
      <sub>提取封面主色的流体光场背景，搭配半透彩胶与金属唱臂。轻点黑胶即停，轻点封面原地翻出完整专辑曲库。</sub>
      <br />
      <br />
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./docs/assets/preview-album.png" alt="水波纹专辑详情" width="100%" />
      <br />
      <br />
      <strong>水波纹专辑详情</strong>
      <br />
      <sub>由专辑墙与色盘一键直达，动态水波纹背光照亮黑胶封套，并自动联网补全网易云与 QQ 音乐完整专辑曲目。</sub>
      <br />
      <br />
    </td>
  </tr>
  <tr>
    <td width="50%" align="center" valign="top">
      <img src="./docs/assets/preview-wall.png" alt="全屏流动专辑墙" width="100%" />
      <br />
      <br />
      <strong>全屏流动专辑墙</strong>
      <br />
      <sub>整面横向漂浮的唱片封面瀑布流，点击任意一张封面即可浸入对应专辑，底部同步呈现实时歌词与小型唱盘。</sub>
      <br />
      <br />
    </td>
    <td width="50%" align="center" valign="top">
      <img src="./docs/assets/preview-palette.png" alt="360° 色盘电台" width="100%" />
      <br />
      <br />
      <strong>360&deg; 色盘电台</strong>
      <br />
      <sub>收于左上角的可滑动连续色环，随指尖角度切换氛围色调，一键筛选并连续播放同色系唱片。</sub>
      <br />
      <br />
    </td>
  </tr>
</table>

<br />

---

<br />

## 设计细节

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>物理手感的 3D 唱片架</h3>
      <p>原生申请手机最高刷新率模式，配合零离屏 FBO 单叶图像对象池与两段式指数惯性及苹果欠阻尼弹簧回弹。指尖轻扫或疾划，切换速度严格跟随手速，零闪屏、不掉帧。</p>
    </td>
    <td width="50%" valign="top">
      <h3>拨轮马达与声学律动</h3>
      <p>开启即伴随同步 4K 开屏铜金波形的渐进式触觉震动。滑动唱片越过中心刻槽时，Linear Motor 线性微震与 15ms 机械拨轮清脆咔哒声精确同步，还原 iOS 滚轮阻尼感。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>多样本归零重力切歌</h3>
      <p>基于原生 <code>TYPE_GRAVITY</code> 传感器，自动剔除按键瞬间的手部抖动并采样建立任意握持姿态零点。配合滞回死区与静态微漂移补偿，放平或回正即稳停自动起播。</p>
    </td>
    <td width="50%" valign="top">
      <h3>灵动岛沉浸态</h3>
      <p>轻点居中唱片直接原地起播；静置 5 秒后顶部与两侧控件柔和隐退，底部播控栏丝滑收拢为居中的紧凑灵动岛胶囊，播放页面常亮不息屏。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>锁屏与后台队列连续播放</h3>
      <p>在 Kotlin 原生层构建与前端同步的播放队列解析引擎，接入 Media3 <code>ForwardingPlayer</code>。即使息屏或切至后台，依然完整支持顺序、单曲循环、随机连播与锁屏上一曲 / 下一曲控制。</p>
    </td>
    <td width="50%" valign="top">
      <h3>动态流体彩胶光场</h3>
      <p>播放页背景采用双层逆向旋转模糊封面网格与极光色块，动画节奏严格随播放与暂停状态自然流动或定格，与苹果音乐同源的视觉呼吸感。</p>
    </td>
  </tr>
</table>

<br />

界面更新包含按「桌面摆件」「备份恢复」「版本与更新」排序的应用菜单。顶部主导航使用四分类弹簧动效，界面局部使用封面色玻璃效果。播放队列在每个页面会话中，首批非空内容逐行入场一次，并支持减少动态和连续慢帧降级。

应用内可通过「版本与更新」检查 GitHub 正式版。音源面板提供独立的「LX 在线音源」和「LX 本地曲库」开关，分别使用已授权的平台账号和已导入的本地文件。换源时仍保留当前队列中的曲目。

<br />

---

<br />

## 曲库与登录

打开即连，无需额外搭建本地代理服务器。

| 音源平台 | 账号连接与歌单同步 | 音频流与歌词能力 |
| :--- | :--- | :--- |
| **网易云音乐** | 应用内直登 &middot; 扫码备用 &middot; Cookie &middot; UID | EAPI / WEAPI 音质降级直连 &middot; 自动补全完整专辑曲目 |
| **QQ 音乐** | 首击直拉手机 QQ 授权 &middot; 账密登录 &middot; Cookie &middot; UID | <code>CgiGetVkey</code> FLAC / HQ 直连 &middot; 官方同步与双语歌词 |
| **酷狗音乐** | 应用内手机号验证码直登 &middot; 扫码备用 &middot; Cookie | 标准与概念版云歌单同步 &middot; PlayInfo 与 H5 签名双通道直解 |
| **开放曲库** | 匿名检索 Wikimedia Commons 音频元数据 | 仅展示明确 CC0 或公有领域录音，结果不显示音质标记，并校验 <code>upload.wikimedia.org</code> 音频直链 |
| **本地曲库** | Android <code>MediaStore</code> 整机扫描 &middot; 桌面目录导入 | 离线读取内嵌专辑封面与同名 <code>.lrc</code> 歌词 |
| **MusicFree 插件** | JS 音源插件导入 &middot; JSON 远程订阅 | 沙盒隔离执行 &middot; 云端直链失败时自动跨源补救 |

<br />

全局搜索默认优先展示开放曲库，并可按开放曲库、本地、三平台或插件单筛。各来源独立加载，切换搜索筛选会保留同一关键词已完成的来源结果。断网、服务繁忙、请求超时与无结果会分别提示。开放曲库支持轻量重试，取消时会中止请求。三平台与插件搜索取消后只会停止等待并丢弃迟到结果。开放曲库结果不显示音质标记，舞台音质按钮显示当前设置偏好。

<br />

---

<br />

## 技术规格

| 维度 | 规格详情 |
| :--- | :--- |
| **系统要求** | Android 8.0+（API 26+），横屏原生优先体验，自动解锁 90Hz / 120Hz / 144Hz 高刷 |
| **前端舞台** | React 19 &middot; TypeScript &middot; Tailwind CSS v4 &middot; Zustand 5 &middot; Vite 6 |
| **原生音视频** | Capacitor 6 &middot; Kotlin &middot; Jetpack Media3 <code>ExoPlayer 1.4.1</code> &middot; <code>MediaSessionService</code> |
| **安装方式** | 前往 [**GitHub Releases**](https://github.com/Xstar-hb/sharkwave/releases/latest) 下载最新的 <code>SharkWave-release.apk</code> 直接安装 |

<details>
<summary>高刷手机（HyperOS / ColorOS / OriginOS）开启 120Hz 说明</summary>
<br />
SharkWave 已在原生 Activity 中自动申请当前分辨率下的最高刷新率显示模式与触摸升频支持。若系统功耗白名单仍默认限制在 60Hz，请前往系统「设置 &rarr; 显示与亮度 &rarr; 屏幕刷新率 &rarr; 高刷新率应用」中为 <strong>SharkWave</strong> 手动勾选开启。
</details>

<br />

## 从源码构建

本地与云端使用 Node.js 22、Temurin JDK 21、Android SDK 34、Build Tools 34.0.0 和 Gradle Wrapper 8.6。将 `JAVA_HOME` 指向 JDK 根目录，`ANDROID_HOME` 指向 SDK。

```bash
npm ci
npm run dev          # 可选，启动本地开发服务
npm run typecheck
npm test -- --maxWorkers=2 --minWorkers=1
npm run build && npx --no-install cap sync android
cd android
./gradlew --build-cache :app:testDebugUnitTest :app:assembleDebug
```

Windows 下使用 `gradlew.bat`。调试时可重复最后一条命令增量编译。没有签名环境变量时，本地 Debug 使用个人调试证书，不能直接覆盖已发布的安装包。

### GitHub Actions 构建和发布

- [Android APK](./.github/workflows/android-apk.yml) 在推送到 main 或针对 main 提交 PR 时运行。PR 不读取发布密钥。同一分支过时的日常构建自动取消。检查日志、单测报告及 APK 保留 30 天。
- main 和发行构建使用仓库 Secrets 中的 `SHARKWAVE_KEYSTORE_BASE64`、`SHARKWAVE_KEYSTORE_PASSWORD`、`SHARKWAVE_KEY_ALIAS` 和 `SHARKWAVE_KEY_PASSWORD`。密钥缺失或证书与既有版本不符时构建失败。
- 发布前同步 package.json、package-lock.json、src/lib/appMeta.ts 和 android/app/build.gradle 的版本，递增 Android 构建号，写好 `docs/releases/v版本号.md`。
- 在 main 手动选择 `candidate` 或为该提交推送对应的版本标签（例如 `v0.9.10`），二选一。工作流构建并验证签名 Release APK，上传安装包、SHA256SUMS 和说明到草稿。
- 核对候选包后，在同一 main 提交手动选择 `publish`，填入候选 APK 的 SHA-256。工作流会再次检查草稿、提交与校验值，原样发布该文件。若要重做尚未发布的候选版，请先核对原草稿；流程不会自动覆盖已有发行版。

<details>
<summary>系统架构速览</summary>

<br />

```mermaid
flowchart LR
    UI["React 19 横屏舞台<br/>CoverFlow · 彩胶唱机 · 专辑墙 · 色盘"] --> Store["Zustand 状态与多平台服务<br/>网易云 · QQ音乐 · 酷狗短信登录 · 插件沙盒"]
    Store --> Audio["AudioEngine 调度中心<br/>速度惯性 · 拨轮音效 · 重力校准 · 队列上下文同步"]
    Audio --> Native["Android 原生服务 (Kotlin)<br/>Media3 ForwardingPlayer · 后台直链解析 · 线性马达"]
```

</details>

<br />

---

<div align="center">
  <sub>SharkWave &middot; Designed in landscape &middot; <a href="./LICENSE">MIT License</a></sub>
</div>
