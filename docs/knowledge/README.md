# 版本知识库维护

[项目状态](../PROJECT_STATUS.md) 是公开入口。先对照 [最新正式版](https://github.com/Xstar-hb/sharkwave/releases/latest)，需要细节时再读专题页。main 可能先于公开发布，旧版本查 [发行记录](https://github.com/Xstar-hb/sharkwave/releases)。

## 每次准备正式版本

1. 先比较上一正式标签与本次改动，按真实行为更新功能、架构、设计三页中标记下方的正文。对照 README 和预览图，不把计划或未测试行为写成既成事实。
2. 同步版本和构建号。用当前版本标签命名 docs/releases/v版本号.md，写面向用户的变化、限制和验证范围。正文从三级标题开始。历史记录从 v0.9.10 起保存在仓库。
3. 在本目录新增与标签同名的 JSON，参考 [首版摘要](v0.9.10.json)。FEATURES、ARCHITECTURE、DESIGN 各写一句本次变化。确实无变化时写明核对的范围。不要放入账号、个人路径或凭据。
4. 在根目录运行 `node scripts/knowledge.mjs`，再运行 `node scripts/knowledge.mjs --check`。复核差异后把源文件和生成结果随版本一起提交。PROJECT_STATUS.md 和根目录 CHANGELOG.md 整页生成，三个专题页只替换标记前的内容。
5. GitHub Actions 在构建和发布时检查生成结果。缺失或不一致时在源文件修正后重新生成。自动检查能验证结构与一致性，事实由发布负责人核对。发布后确认公开标签、说明和安装包与通过检查的提交一致。
