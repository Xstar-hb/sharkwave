# VinylStage

Apple 风格横屏 3D 唱片卡片多平台音乐播放器（Android / Web）。

- 设计文档：[docs/superpowers/specs/2026-12-26-vinyl-stage-android-design.md](./docs/superpowers/specs/2026-12-26-vinyl-stage-android-design.md)
- V1 实现计划：[docs/superpowers/plans/2026-12-26-vinyl-stage-v1.md](./docs/superpowers/plans/2026-12-26-vinyl-stage-v1.md)

## 本地开发命令

```bash
npm install
npm run dev        # 启动 Vite 开发服务器（含 /api/http-proxy 与 /api/media-proxy）
npm run typecheck  # TypeScript 类型检查
npm test           # 运行 Vitest 单元测试
npm run build      # 构建 dist/
```

## Vite 代理端点（桌面预览态）

- `POST /api/http-proxy`：接收 `{ url, method?, headers?, body? }`，清理 hop-by-hop 与非 ASCII 请求头后在服务端发起请求，返回 `{ status, headers, data }`。
- `GET /api/media-proxy?url=<encoded>&headers=<optional_base64_json>`：透传 `Range` 及白名单自定义请求头（`Referer` / `User-Agent` / `Cookie` / `Origin` / `Authorization`），支持 `<audio>` 流式拖动进度。

## Android 与 GitHub Actions

- Capacitor 应用 ID：`com.vinylstage.app`（`CapacitorHttp` 已启用）。
- APK 编译仅在 GitHub Actions（`.github/workflows/android-apk.yml`）执行：`push` 至 `main`、`v*` tag 或手动触发均可运行；`android/` 目录生成后将自动同步并构建 `release/VinylStage-debug.apk`，推送 `v*` tag 时自动附加到 GitHub Release。
