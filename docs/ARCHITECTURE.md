# SharkWave · 技术架构

> v0.9.18 · 处理酷狗多账号登录，按歌单请求识别安全验证类型。
>
> [项目状态](PROJECT_STATUS.md) · [版本说明](releases/v0.9.18.md) · [最新公开版](https://github.com/Xstar-hb/sharkwave/releases/latest)

<!-- maintained content -->
## 一次播放经过哪些模块

1. [App.tsx](../src/App.tsx) 协调页面、选曲和播放流程。[组件目录](../src/components) 分为舞台、歌词与唱机、播控栏和抽屉。
2. [Zustand 状态](../src/store) 分开管理播放队列、曲库和账号。排查错曲时同时核对曲目身份、当前索引、随机历史与同步前后的队列。
3. [音频引擎与原生桥](../src/audio) 连接前端与 Android。React 19、TypeScript、Vite 6 负责界面构建，Capacitor 6 同步 Web 资源。
4. [Android 源码](../android/app/src/main/java/com/sonra/app) 中 VinylAudioPlugin 连接原生播放，VinylMediaService 使用 Media3 管理播放服务。NativePlaybackQueueStore 保存队列，NativeTrackResolver 处理曲目解析。应用 ID 为 com.sharkwave.app。

## 开放曲库与搜索状态

[commonsAudioService.ts](../src/services/commonsAudioService.ts) 通过 Wikimedia Commons 官方 Action API 匿名查询音频元数据。浏览器和 WebView 中使用独立 fetch，以 `origin=*` 获取匿名 CORS，携带 `credentials: 'omit'`、`Api-User-Agent` 与 `AbortSignal`。请求不读取账号或插件设置，也不发送 Cookie 或授权头。响应按字段白名单校验许可，只接受明确 CC0 或公有领域且无冲突的录音。随后校验 `https://upload.wikimedia.org` 音频直链与媒体类型，并移除元数据中的 HTML。开放曲库曲目不写入音质字段，舞台音质按钮只显示当前设置偏好。

[SearchOverlay.tsx](../src/components/drawers/SearchOverlay.tsx) 为开放曲库、三平台与插件分别保存查询词、状态和结果。默认「全部」并行启动。单筛或重试只请求当前来源。本地筛选和 `local scope` 不向外发送关键词。指定平台或插件 `sourceScope` 只查询对应来源。切换搜索筛选会保留同一关键词已完成的来源结果。账号切换、退出登录或全局音源范围变化会清空旧结果并中止在途等待。开放曲库取消时通过 `AbortSignal` 中止底层 fetch。三平台与插件服务没有中止接口，取消或超时只会停止等待并丢弃迟到的响应。平台与插件请求设有 6 秒截止和定时器清理。测试环境未替换 fetch 时可回退共享请求桥接层，生产路径保持浏览器直连。

## 播放解析与队列

前台播放会执行音质回退。预解析受等待预算限制，插件最多预看后续 5 项，同一批最多 2 个并发。切换播放请求后会丢弃失效结果，避免旧请求覆盖当前曲目。

[音源路由](../src/plugins/sourceRoutes.ts) 管理平台和两类内置 LX 开关。[在线换源](../src/services/platforms/crossPlatformRescue.ts) 按录音身份匹配，使用现有平台账号接口在预算内请求完整播放地址。[本地匹配](../src/plugins/localLxSource.ts) 仅读取曲库条目。前端接受备用地址后保留队列身份，并把来源及时效交给原生播放队列。

临时播放地址会记录时效、请求、回退音质与来源，并桥接到原生队列。部分可恢复错误会进行有限次重新解析并尝试续播。原生层只能独立重新解析内置平台，插件仍依赖前端脚本。后台播放地址失效时可能跳过或停止播放。部分旧接口无法真正取消底层网络请求，取消操作只会停止等待。尚未进行 Android 真机息屏和锁屏验证。

网易云直连将试听保留为候选状态，继续校验其他音质与已有网页通道的完整音频。播放器只在所有可用路径都失败后显示本次请求的简短原因。网易云直连没有说明失败原因时，按歌曲 ID 查询公开目录状态，不通过公开信息判断用户会员身份。跨平台匹配只接受平台返回的副标题和单人署名中的艺名，保留时长和版本检查。播放切换或直连超时会取消后续尝试，账号和曲目校验继续拦截过期响应。

[播放器过渡](../src/components/lyrics/usePlayerTransition.ts) 在点击阶段记录入口位置，挂载时测量封面并在同一个唱片架上完成移动、出碟和落针。开屏用视频帧时间触发短震，旧版 WebView 使用视频时间事件，跳过迟到的触感。

## 频谱与播放链路

[频谱胶囊](../src/components/hud/SpectrumCapsule.tsx) 在色盘和探索页可见且正在播放时按需读取数据。Android 在 Media3 的音频输出链上旁路读取 16 位 PCM，用 1024 点 Hann 窗和 FFT 计算 16 个频带，桥接只返回强度与解码采样率。停止请求后 350 毫秒内停止计算，无需录音权限。Web 仅接入已有的 Web Audio 音效图。无数据时显示静态图形。

摆件通过 Portal 独立挂载到页面，展示期间隐藏主界面，进度刷新限制在播放区内。酷狗按登录版本请求个人目录与详情，传递平台返回的设备标识。目录返回 20017 时停止，个别详情失败时通过 syncWarning 合并可读取的歌单，保留本地副本。曲目兼容 info、songs、songlist 等结构，有全局标识的非私密歌单按平台返回的标识分页读取，私密歌单用当前账号的列表编号。目录返回 30227 且无错误详情时，同一账号尝试以零版本号重新获取目录。首次同步仍缺目录时可独立读取「我喜欢」，新版个人列表成功返回空数据时再核对同账号旧版列表。遇到 20028 时停止后续批次，按本次请求的验证事件向酷狗查询一次验证类型，不保存事件或原始响应。手机号登录返回 34175 时仅在当前表单中显示候选昵称和账号尾号，用户选择后携带对应编号完成登录，并核对服务器返回的身份。部分同步的 syncWarning 记录待验证歌单，重启时还原该状态，自动同步跳过该账号，手动同步成功后清除提示。短信响应兼容字符串形式的 JSON，按返回码和明确错误信息分类，不回显平台原始消息。

## 按问题查找

| 现象 | 优先核对 |
|---|---|
| 后台切歌后封面与声音不同步 | 原生服务的当前曲目、桥接事件和前端状态恢复顺序 |
| 只有某一音源失败 | [平台适配层](../src/services/platforms)、账号状态和曲目可用性 |
| 开放曲库无结果或报错 | [commonsAudioService.ts](../src/services/commonsAudioService.ts) 的许可白名单、媒体类型、可信直链与上游状态 |
| 搜索来源串扰或旧结果残留 | [SearchOverlay.tsx](../src/components/drawers/SearchOverlay.tsx) 的筛选保留规则、账号/全局范围清理与请求序号 |
| 切歌后旧结果覆盖或后台续播失败 | [音频引擎与原生桥](../src/audio) 的预解析预算、临时地址同步、原生重解边界与失败处理 |
| 顶部主导航、菜单或播放队列动效异常 | [组件目录](../src/components) 中的动效分支、减少动态和连续慢帧判断 |
| 导入后设置未刷新 | [备份逻辑](../src/lib/dataBackup.ts)、[本地存储](../src/lib/storage.ts) 和运行中状态 |
| 滑动或封面异常 | [舞台组件](../src/components/stage)、[唱片架物理计算](../src/lib/coverFlowPhysics.ts) 与封面缓存 |

背景与底栏频谱共用一个播放频谱订阅。Android 读取 Media3 播放数据，网页读取已有的 Web Audio 分析器。采样间隔约 36 毫秒，16 个频段合成为平滑的低频与中高频强度。失去频谱时保留基础动画。暂停、退至后台、减少动效或最后一个订阅者退出时停止采样。

流光氛围使用图层缩放与透明度，水波纹和柔光绸缎使用 240 × 135 的纹理，流动轻纱使用 320 × 180，液态丝绸使用 192 × 108。两个采样场之间逐帧插值，下一组纹理按行分摊计算。播放时跟随屏幕刷新，暂停后停止请求动画帧。切换时冻结原图层，新图层首帧在布局阶段绘制，淡入后移除旧图层，连续切换最多保留两层。Android 请求当前分辨率下的最高刷新率，实际帧率受系统调度和设备性能影响。

## 构建边界

[Android 工作流](../.github/workflows/android-apk.yml) 使用 Node 22、JDK 21 和 Android SDK 34。前端测试无法证明后台服务、锁屏控制或设备实际帧率正常。正式包须保持包名和签名连续，候选与公开发布使用同一份校验过的 APK。
