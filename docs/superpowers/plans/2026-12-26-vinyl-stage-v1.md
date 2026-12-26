# VinylStage v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build **VinylStage**, an Apple Liquid Glass landscape-first Android 3D CoverFlow music player with multi-platform song/playlist sync (NetEase / QQ / KuGou via MusicFree-compatible JS plugins + local MediaStore), full-screen acrylic vinyl & lyrics stage, and automated GitHub Actions APK builds.

**Architecture:** Vite + React + TypeScript + Tailwind CSS renders a 60fps Apple-styled 3D CoverFlow stage with an independent floor mirror reflection layer and bottom Liquid Glass playback dock. Capacitor packages the app as an Android `sensorLandscape` APK (`minSdk 26`, `targetSdk 34`) with custom Kotlin plugins for `Media3 ExoPlayer` + `MediaSessionService` (custom HTTP headers, HLS/DASH/FLAC, background playback) and `MediaStore` local scanning, compiled automatically via GitHub Actions on push/tag.

**Tech Stack:** Vite, React 19, TypeScript, Tailwind CSS v4, Zustand, Vitest, Lucide React, Capacitor 6 (`@capacitor/android`, `CapacitorHttp`), AndroidX Media3 ExoPlayer (Kotlin), GitHub Actions (`ubuntu-latest`, JDK 21).

**Spec:** `H:\AIwork\vinyl-stage\docs\superpowers\specs\2026-12-26-vinyl-stage-android-design.md` (visual reference: `assets/reference-vinyl-coverflow.jpg`)

## Global Constraints
- Standalone repo at `H:\AIwork\vinyl-stage`, pushed to GitHub repo `Xstar-hb/vinyl-stage`; never modify `h:\work`.
- APK compilation runs exclusively on GitHub Actions (`.github/workflows/android-apk.yml`); local machine runs unit tests, `typecheck`, Vite build, and browser landscape preview.
- Apple HIG aesthetic throughout; bottom-center playback control dock uses authentic Apple Liquid Glass styling (`backdrop-filter: blur + saturate`, specular rim, inner caustic highlight, spring feedback).
- Two-stage playback flow: clicking centered 3D card plays/pauses in place on the card stage; clicking the bottom Liquid Glass playback dock expands the full-screen vinyl + lyrics stage.
- Android baseline: `minSdk = 26`, `compileSdk = 34`, `targetSdk = 34`, default `sensorLandscape`, Edge-to-Edge fullscreen.
- Pure player (no copyrighted audio bundled); multi-platform support via MusicFree-compatible JS plugins + NetEase/QQ/KuGou playlist link/ID sync + local MediaStore + built-in royalty-free demo albums.

## Review Focus
1. Broken/malicious MusicFree plugin throwing synchronously or returning empty/expired `url` -> sandbox catches safely and quality fallback (`super -> high -> standard -> low`) degrades cleanly without crashing UI (Task 3).
2. Noisy Chinese share text around NetEase/QQ/KuGou playlist links (e.g. `分享歌单 https://y.music.163.com/m/playlist?id=123456 (@网易云音乐)`) -> parser extracts clean platform + ID reliably (Task 3).
3. Empty or 1-item library during CoverFlow swipe, index slider drag, or random pick -> index clamping never produces `NaN` or `01 / 00` (Task 2 & Task 5).
4. LRC lyrics with `\r\n`, multi-timestamp lines (`[00:12.00][01:05.50]`), malformed lines, or duplicate-timestamp bilingual translations -> parsed, sorted, merged cleanly (Task 2).
5. Missing or non-ASCII custom `Referer`/`User-Agent` headers in `httpBridge` / Vite proxy -> sanitized cleanly without breaking playback (Task 3 & Task 4).

---

### Task 1: Project Scaffold, Vite Proxy, GitHub Repo & Actions APK Pipeline

**Files:**
- Create: `H:\AIwork\vinyl-stage\package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `capacitor.config.ts`, `index.html`, `src/main.tsx`, `src/App.tsx`
- Create: `H:\AIwork\vinyl-stage\.github\workflows\android-apk.yml`, `.gitignore`, `README.md`
- Test: `H:\AIwork\vinyl-stage\src\__tests__\smoke.test.ts`

**Interfaces:**
- Produces: npm scripts (`dev`, `build`, `typecheck`, `test`), Vite dev proxy endpoints `/api/http-proxy` and `/api/media-proxy`, Capacitor app ID `com.vinylstage.app`, GitHub repo `Xstar-hb/vinyl-stage` with automated Android APK workflow.

- [ ] **Step 1:** Initialize Vite + React + TypeScript + Tailwind v4 + Vitest + Capacitor + Zustand + Lucide dependencies in `H:\AIwork\vinyl-stage`; configure `vite.config.ts` with `/api/http-proxy` and `/api/media-proxy` middleware forwarding custom `Referer`/`User-Agent`/`Cookie` headers safely.
- [ ] **Step 2:** Write smoke test `src/__tests__/smoke.test.ts` asserting Vitest + DOM environment boots and renders root shell; run `npm test && npm run typecheck && npm run build` to verify green baseline.
- [ ] **Step 3:** Create `.github/workflows/android-apk.yml` (`ubuntu-latest`, Node 20, JDK 21, `npm ci`, `npm run typecheck`, `npm test`, `npm run build`, `npx cap sync android`, `./gradlew assembleDebug`, upload APK artifact, attach APK to GitHub Release on `v*` tags).
- [ ] **Step 4:** Initialize Git in `H:\AIwork\vinyl-stage`, create GitHub repo `Xstar-hb/vinyl-stage` via GitHub REST API (memory-only `git credential fill`, Clash proxy fallback), commit scaffold + spec + plan, and push `main`.

---

### Task 2: Core Domain Types, LRC Parser, Color Palette, Demo Library & Persisted Stores

**Files:**
- Create: `src/types/music.ts`, `src/lib/lrcParser.ts`, `src/lib/colorPalette.ts`, `src/lib/storage.ts`, `src/data/demoLibrary.ts`
- Create: `src/store/useLibraryStore.ts`, `src/store/usePlayerStore.ts`
- Test: `src/__tests__/lrcParser.test.ts`, `src/__tests__/colorPalette.test.ts`, `src/__tests__/stores.test.ts`

**Interfaces:**
- Produces:
  - `parseLrc(raw: string): LyricLine[]` and `findActiveLyricIndex(lines: LyricLine[], timeSec: number): number`
  - `classifyColorBucket(hex: string): ColorBucket` and `COLOR_BUCKETS`
  - `DEMO_ALBUMS: AlbumCard[]` (8 curated albums with embedded SVG covers, synchronized bilingual LRC, and offline playable synthesized ambient WAV data-URIs)
  - `useLibraryStore` (`albums`, `playlists`, `sourceScope`, `activeTab`, `activeIndex`, `setActiveIndex` with safe clamping, `addPlaylist`, `bookmarkTrack`, `setLocalTracks`, `getFilteredCards`)
  - `usePlayerStore` (`currentTrack`, `queue`, `isPlaying`, `currentTime`, `duration`, `quality`, `lyricsOpen`, `vinylMode`, `playAlbumInPlace`, `togglePlay`, `next`, `prev`, `seek`, `setLyricsOpen`)

- [ ] **Step 1:** Write failing unit tests for `lrcParser` (CRLF, multi-timestamp lines, duplicate-timestamp bilingual merge, malformed lines, pre-first-line `-1`), `colorPalette` (6 hue buckets + neutral gray), and `stores` (safe index clamping on empty/1-item library, in-place album playback without opening lyrics, opening lyrics via dock action).
- [ ] **Step 2:** Run `npx vitest run src/__tests__/lrcParser.test.ts src/__tests__/colorPalette.test.ts src/__tests__/stores.test.ts` and verify FAIL.
- [ ] **Step 3:** Implement types, `lrcParser.ts`, `colorPalette.ts`, `storage.ts` (IndexedDB/localStorage wrapper), `demoLibrary.ts`, and Zustand stores.
- [ ] **Step 4:** Re-run tests + `npm run typecheck`; verify PASS and commit.

---

### Task 3: MusicFree-Compatible Plugin Sandbox & NetEase/QQ/KuGou Playlist Sync

**Files:**
- Create: `src/plugins/httpBridge.ts`, `src/plugins/pluginSandbox.ts`, `src/plugins/pluginManager.ts`, `src/plugins/playlistSync.ts`
- Test: `src/__tests__/pluginSandbox.test.ts`, `src/__tests__/playlistSync.test.ts`

**Interfaces:**
- Consumes: `Track`, `Playlist`, `PluginMeta`, `AudioQuality` from `src/types/music.ts`.
- Produces:
  - `httpRequest(config)` (uses `CapacitorHttp` on native Android, `/api/http-proxy` in browser dev, sanitizes headers)
  - `loadMusicFreePlugin(code: string, userVars: Record<string, string>): LoadedPlugin`
  - `PluginManager` (`importFromSubscriptionUrl`, `importFromPluginUrl`, `importFromSource`, `searchAll`, `resolveMediaSourceWithFallback`, `getLyric`, `getTopLists`, `getRecommendSheets`, `getAlbumInfo`, `setUserVariables`)
  - `parsePlaylistInput(input: string): { platform: 'netease' | 'qq' | 'kugou' | 'unknown'; id: string } | null`
  - `syncExternalPlaylist(input: string, manager: PluginManager): Promise<Playlist>` (delegates to matching plugin `importMusicSheet` with public read-only metadata fallback & re-sync metadata retention).

- [ ] **Step 1:** Write failing tests covering: (a) sandbox executing a mock MusicFree CommonJS plugin with `require('axios')`, `require('crypto-js')`, `env.getUserVariables()`; (b) synchronous throw & expired/empty `url` falling back cleanly across `super -> high -> standard -> low`; (c) header sanitization; (d) `parsePlaylistInput` extracting NetEase/QQ/KuGou IDs from noisy Chinese share copy & raw numeric IDs.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/pluginSandbox.test.ts src/__tests__/playlistSync.test.ts` and verify FAIL.
- [ ] **Step 3:** Implement `httpBridge.ts`, `pluginSandbox.ts`, `pluginManager.ts`, and `playlistSync.ts` (install lightweight `crypto-js`, `qs`, `he`, `dayjs`, `cheerio` if needed or minimal browser-safe equivalents).
- [ ] **Step 4:** Run tests + `npm run typecheck`; verify PASS and commit.

---

### Task 4: Dual-Mode Audio Engine & Native Android Media3 / MediaStore Capacitor Plugins

**Files:**
- Create: `src/audio/audioEngine.ts`, `src/audio/nativeBridge.ts`
- Create: `android/` via `npx cap add android`
- Create: `android/app/src/main/java/com/vinylstage/app/VinylAudioPlugin.kt`, `VinylMediaService.kt`, `LocalAudioPlugin.kt`
- Modify: `android/app/build.gradle`, `android/variables.gradle`, `android/app/src/main/AndroidManifest.xml`, `android/app/src/main/java/com/vinylstage/app/MainActivity.java`
- Test: `src/__tests__/audioEngine.test.ts`

**Interfaces:**
- Consumes: `Track` from `src/types/music.ts`, `usePlayerStore`.
- Produces:
  - `audioEngine` (`loadAndPlay(track, source)`, `play()`, `pause()`, `seek(sec)`, `onStateChange`, `onTimeUpdate`, `onEnded`)
  - Native Capacitor plugin `VinylAudio` (`play`, `pause`, `resume`, `seek`, `getState` backed by AndroidX Media3 `ExoPlayer` + `DefaultHttpDataSource.Factory` custom headers + HLS/DASH + foreground `MediaSessionService`)
  - Native Capacitor plugin `LocalAudio` (`scanMediaStore()` returning local `Track[]` with artwork data-URI & sidecar `.lrc`, handling `READ_MEDIA_AUDIO` / `READ_EXTERNAL_STORAGE`).

- [ ] **Step 1:** Write failing test `src/__tests__/audioEngine.test.ts` verifying Web `<audio>` playback adapter routes tracks with custom headers through `/api/media-proxy`, updates store progress/state, and delegates to `VinylAudio` when Capacitor native platform is active.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/audioEngine.test.ts` and verify FAIL.
- [ ] **Step 3:** Implement `src/audio/nativeBridge.ts` and `src/audio/audioEngine.ts`; re-run tests to verify PASS.
- [ ] **Step 4:** Add Capacitor Android project (`npx cap add android`), configure `minSdk 26` / `compileSdk 34` / `targetSdk 34` / `sensorLandscape` / Edge-to-Edge / Media3 Gradle dependencies, and implement `VinylAudioPlugin.kt`, `VinylMediaService.kt`, `LocalAudioPlugin.kt`, and plugin registration in `MainActivity`.
- [ ] **Step 5:** Run `npm run typecheck && npm test && npm run build && npx cap sync android`, verify zero errors, and commit.

---

### Task 5: Apple Liquid Glass Design System & Landscape 3D CoverFlow Main Stage

**Files:**
- Create: `src/styles/liquidGlass.css`, `src/components/stage/AmbientBackdrop.tsx`, `src/components/stage/CoverFlowStage.tsx`, `src/components/stage/AlbumWallView.tsx`, `src/components/stage/ColorPaletteBar.tsx`
- Create: `src/components/hud/TopHudBar.tsx`, `src/components/hud/BottomLiquidDock.tsx`
- Modify: `src/index.css`, `src/App.tsx`
- Test: `src/__tests__/coverFlowStage.test.tsx`

**Interfaces:**
- Consumes: `useLibraryStore`, `usePlayerStore`, `audioEngine`, `COLOR_BUCKETS`.
- Produces: Complete Apple HIG landscape 3D CoverFlow stage matching `reference-vinyl-coverflow.jpg` (obsidian ambient halo, 3D perspective album cards with independent mirror floor reflection layer, `专辑`/`歌单`/`色盘`/`探索` + `专辑墙`/`随机选`, and bottom-center Apple Liquid Glass playback dock).

- [ ] **Step 1:** Write failing component tests `src/__tests__/coverFlowStage.test.tsx` asserting: clicking the centered 3D card triggers in-place playback (`lyricsOpen === false`), clicking the bottom Liquid Glass dock opens full-screen lyrics (`lyricsOpen === true`), and empty library shows graceful empty state without `NaN` or `01 / 00`.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/coverFlowStage.test.tsx` and verify FAIL.
- [ ] **Step 3:** Implement `liquidGlass.css` (Apple Liquid Glass layered blur, specular rim border, caustic highlight, spring curves), `AmbientBackdrop`, `CoverFlowStage` (pointer drag + wheel + inertia + independent reflection), `AlbumWallView`, `ColorPaletteBar`, `TopHudBar`, and `BottomLiquidDock`.
- [ ] **Step 4:** Run `npx vitest run src/__tests__/coverFlowStage.test.tsx && npm run typecheck && npm run build`; verify PASS and commit.

---

### Task 6: Full-Screen Lyrics & Acrylic Vinyl Stage + Multi-Platform Sync & Search Drawers

**Files:**
- Create: `src/components/lyrics/FullScreenStage.tsx`, `src/components/lyrics/AcrylicVinylDisc.tsx`, `src/components/lyrics/SpatialLyricsList.tsx`
- Create: `src/components/drawers/PluginSyncModal.tsx`, `src/components/drawers/SearchOverlay.tsx`, `src/components/drawers/QueueDrawer.tsx`
- Modify: `src/App.tsx`
- Test: `src/__tests__/fullScreenStage.test.tsx`

**Interfaces:**
- Consumes: `usePlayerStore`, `useLibraryStore`, `PluginManager`, `syncExternalPlaylist`, `audioEngine`.
- Produces: Full-screen lyrics & transparent acrylic vinyl stage (expandable from bottom Liquid Glass dock), cross-platform search overlay, NetEase/QQ/KuGou playlist import & MusicFree plugin manager modal, and translucent right-side queue/tracklist drawer.

- [ ] **Step 1:** Write failing tests `src/__tests__/fullScreenStage.test.tsx` verifying: lyrics active line highlights and click-to-seek updates `audioEngine.seek`, vinyl/cover mode toggle works, and playlist sync modal accepts a NetEase/QQ/KuGou share link and adds a synced 3D card to the library.
- [ ] **Step 2:** Run `npx vitest run src/__tests__/fullScreenStage.test.tsx` and verify FAIL.
- [ ] **Step 3:** Implement `AcrylicVinylDisc`, `SpatialLyricsList`, `FullScreenStage`, `PluginSyncModal` (including one-click NetEase/QQ/KuGou playlist link import/re-sync, MusicFree subscription & `.js` plugin import, `userVariables` form, and `本地曲库` scan trigger), `SearchOverlay`, and `QueueDrawer`; wire into `App.tsx`.
- [ ] **Step 4:** Run `npm test && npm run typecheck && npm run build`; verify PASS and commit.

---

### Task 7: Visual Verification in Landscape Browser & GitHub Release v0.1.0 APK Build

**Files:**
- Modify (only if visual/CI fixes needed): targeted UI/Gradle/workflow files

- [ ] **Step 1:** Start Vite dev server locally and inspect the rendered UI in landscape phone viewport (`844x390` & `1280x720`) verifying: 3D CoverFlow cards + mirror reflection, Apple Liquid Glass bottom playback dock, in-place card playback, bottom-dock expansion to acrylic vinyl + lyrics stage, and NetEase/QQ/KuGou playlist sync modal.
- [ ] **Step 2:** Run full verification suite (`npm run typecheck`, `npm test`, `npm run build`, `npx cap sync android`).
- [ ] **Step 3:** Push `main` and tag `v0.1.0` to `Xstar-hb/vinyl-stage`; monitor GitHub Actions `android-apk.yml` until the Android `.apk` compiles cleanly on GitHub and attaches to Release `v0.1.0` (fix any Kotlin/Gradle CI issue immediately if triggered and re-verify green!).
