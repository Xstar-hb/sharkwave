# SharkWave 项目状态

Android 横屏音乐播放器 · 仓库版本 **v0.9.22** · Android 构建号 **36**

这里按仓库版本整理。候选版可能尚未公开，已发布版本以 [最新公开版](https://github.com/Xstar-hb/sharkwave/releases/latest) 为准。 若标签不同，请先查阅公开版说明，再讨论尚未发布的变化。

## 本版核对摘要

- [功能清单](FEATURES.md)　修复播放器与专辑详情转场卡屏/闪屏，并将开屏震动恢复为多段渐强律动波形。
- [技术架构](ARCHITECTURE.md)　转场改为纯 GPU 合成 transform/opacity 动画并配备超时兜底，同色底板并入动态背景合成层。
- [界面与交互](DESIGN.md)　补充主页入口封套回退与专辑墙色底占位，优化专辑详情控件淡入时机以减少过渡重叠。

## 本版说明

### 播放与转场

- 修复 WebView 下播放器与专辑详情转场偶发卡屏、闪屏与封套短暂缺失问题：改用纯 GPU 合成的 `transform`/`opacity` 动画，将同色底板并入动态背景合成层，补充主页入口封套回退图，并优化专辑墙首次展开时的卡片色底占位与加载策略。
- 稍微延后专辑详情页曲目与按钮的淡入时机，避免移动封面与文字控件产生视觉重叠。

### 开屏体验

- 将开屏动画震动反馈恢复为 Antigravity 时期随铜色声波渐强展开的多段律动波形（包含支持振幅控制的细腻波形、无振幅控制设备的稀疏波形及旧版 Android 兼容波形）。

已通过前端 360 项单测、Android 单测、构建校验及雷电 Android 14 模拟器界面核对；物理马达震感与不同真机高刷屏幕表现待真机实测确认。

[更新日志](../CHANGELOG.md) · [历次发行](https://github.com/Xstar-hb/sharkwave/releases) · [主分支提交](https://github.com/Xstar-hb/sharkwave/commits/main/) · [维护方式](knowledge/README.md)
