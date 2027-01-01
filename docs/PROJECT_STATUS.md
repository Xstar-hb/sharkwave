# SharkWave 项目状态

Android 横屏音乐播放器 · 仓库版本 **v0.9.15** · Android 构建号 **29**

这里按仓库版本整理。候选版可能尚未公开，已发布版本以 [最新公开版](https://github.com/Xstar-hb/sharkwave/releases/latest) 为准。 若标签不同，请先查阅公开版说明，再讨论尚未发布的变化。

## 本版核对摘要

- [功能清单](FEATURES.md)　酷狗歌单分开处理目录和详情错误，保留未能同步的本地歌单。
- [技术架构](ARCHITECTURE.md)　按登录版本请求酷狗个人目录和新版曲目详情，保留登录时平台返回的设备信息。
- [界面与交互](DESIGN.md)　酷狗同步结果说明具体失败阶段，沿用现有音源面板。

## 本版说明

### 酷狗歌单同步

- 调整扫码、短信登录与歌单请求之间的设备信息传递，使用对应版本的个人歌单接口。
- 区分目录和曲目详情报错。单个歌单详情返回 20017 时，其他可用歌单仍可同步，原有歌单会保留。
- 同账号重新授权支持扫码、网页和短信。
- 平台仍需允许账号读取歌单。目录访问失败时不会把空结果当作同步成功。

[更新日志](../CHANGELOG.md) · [历次发行](https://github.com/Xstar-hb/sharkwave/releases) · [主分支提交](https://github.com/Xstar-hb/sharkwave/commits/main/) · [维护方式](knowledge/README.md)
