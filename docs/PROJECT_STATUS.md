# SharkWave 项目状态

Android 横屏音乐播放器 · 仓库版本 **v0.9.14** · Android 构建号 **28**

这里按仓库版本整理。候选版可能尚未公开，已发布版本以 [最新公开版](https://github.com/Xstar-hb/sharkwave/releases/latest) 为准。 若标签不同，请先查阅公开版说明，再讨论尚未发布的变化。

## 本版核对摘要

- [功能清单](FEATURES.md)　频谱仅展示动效，酷狗歌单遇到 20017 时可用原账号重新授权。
- [技术架构](ARCHITECTURE.md)　摆件展示期间隐藏底层界面，隔离进度刷新，减少 Android 图层开销。
- [界面与交互](DESIGN.md)　色盘与探索右下角移除音效入口和文字，摆件为歌词预留稳定空间。

## 本版说明

### 桌面摆件

- 修正部分 Android 设备上封面、时钟和播放栏缺块或闪烁的问题。切换歌曲、加载歌词时，播放按钮保持原位。

### 色盘与探索

- 右下角只保留随音乐跳动的频谱，移除采样率、音效图标和点击操作。播放与音质设置仍在全屏播放器中。

### 酷狗歌单

- 遇到 20017 时，音源页会提示使用原账号重新授权。验证后自动重试同步，取消或失败会保留原有歌单。
- 该流程通过模拟平台响应测试。实际歌单访问取决于酷狗的授权结果。

[更新日志](../CHANGELOG.md) · [历次发行](https://github.com/Xstar-hb/sharkwave/releases) · [主分支提交](https://github.com/Xstar-hb/sharkwave/commits/main/) · [维护方式](knowledge/README.md)
