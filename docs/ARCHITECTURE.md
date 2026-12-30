# SharkWave · 技术架构

> v0.9.10 · 前端与 Android 原生队列分别处理随机历史和定时停止。同步结果按账号隔离，备份导入先校验再写入。
>
> [项目状态](PROJECT_STATUS.md) · [版本说明](releases/v0.9.10.md) · [最新公开版](https://github.com/Xstar-hb/sharkwave/releases/latest)

<!-- maintained content -->
## 一次播放经过哪些模块

1. [App.tsx](../src/App.tsx) 协调页面、选曲和播放流程。[组件目录](../src/components) 分为舞台、歌词与唱机、播控栏和抽屉。
2. [Zustand 状态](../src/store) 分开管理播放队列、曲库和账号。排查错曲时同时核对曲目身份、当前索引、随机历史与同步前后的队列。
3. [音频引擎与原生桥](../src/audio) 连接前端与 Android。React 19、TypeScript、Vite 6 负责界面构建，Capacitor 6 同步 Web 资源。
4. [Android 源码](../android/app/src/main/java/com/sonra/app) 中 VinylAudioPlugin 连接原生播放，VinylMediaService 使用 Media3 管理播放服务。NativePlaybackQueueStore 保存队列，NativeTrackResolver 处理曲目解析。应用 ID 为 com.sharkwave.app。

## 按问题查找

| 现象 | 优先核对 |
|---|---|
| 后台切歌后封面与声音不同步 | 原生服务的当前曲目、桥接事件和前端状态恢复顺序 |
| 只有某一音源失败 | [平台适配层](../src/services/platforms)、账号状态和曲目可用性 |
| 导入后设置未刷新 | [备份逻辑](../src/lib/dataBackup.ts)、[本地存储](../src/lib/storage.ts) 和运行中状态 |
| 滑动或封面异常 | [舞台组件](../src/components/stage)、[唱片架物理计算](../src/lib/coverFlowPhysics.ts) 与封面缓存 |

## 构建边界

[Android 工作流](../.github/workflows/android-apk.yml) 使用 Node 22、JDK 21 和 Android SDK 34。前端测试无法证明后台服务、锁屏控制或设备实际帧率正常。正式包须保持包名和签名连续，候选与公开发布使用同一份校验过的 APK。
