package com.sonra.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.BufferedInputStream
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean

@CapacitorPlugin(name = "AppUpdater")
class AppUpdaterPlugin : Plugin() {

    private val cancelRequested = AtomicBoolean(false)
    @Volatile
    private var downloadThread: Thread? = null
    @Volatile
    private var pendingApkPath: String? = null

    @PluginMethod
    fun getAppVersion(call: PluginCall) {
        try {
            val pkgInfo = context.packageManager.getPackageInfo(context.packageName, 0)
            val versionName = pkgInfo.versionName ?: "0.0.0"
            val versionCode = PackageInfoCompat.getLongVersionCode(pkgInfo)
            call.resolve(
                JSObject()
                    .put("versionName", versionName)
                    .put("versionCode", versionCode),
            )
        } catch (err: Exception) {
            call.reject(err.message ?: "Failed to read app version")
        }
    }

    @PluginMethod
    fun saveStateBackup(call: PluginCall) {
        val json = call.getString("json") ?: ""
        try {
            val prefs = context.getSharedPreferences(BACKUP_PREFS, Context.MODE_PRIVATE)
            prefs.edit().putString(BACKUP_KEY, json).apply()
            call.resolve(JSObject().put("saved", true))
        } catch (err: Exception) {
            call.reject(err.message ?: "Failed to save state mirror")
        }
    }

    @PluginMethod
    fun loadStateBackup(call: PluginCall) {
        try {
            val prefs = context.getSharedPreferences(BACKUP_PREFS, Context.MODE_PRIVATE)
            val json = prefs.getString(BACKUP_KEY, "") ?: ""
            call.resolve(JSObject().put("json", json))
        } catch (err: Exception) {
            call.reject(err.message ?: "Failed to load state mirror")
        }
    }

    @PluginMethod
    fun cancelDownload(call: PluginCall) {
        cancelRequested.set(true)
        downloadThread?.interrupt()
        emitProgress(0, 0L, 0L, "cancelled", "已取消下载")
        call.resolve(JSObject().put("cancelled", true))
    }

    @PluginMethod
    fun resumePendingInstall(call: PluginCall) {
        val path = pendingApkPath
        if (path.isNullOrBlank()) {
            call.resolve(JSObject().put("launched", false))
            return
        }
        val apkFile = File(path)
        if (!apkFile.isFile || !isValidApkFile(apkFile)) {
            pendingApkPath = null
            call.resolve(JSObject().put("launched", false))
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            call.resolve(JSObject().put("launched", false).put("needsPermission", true))
            return
        }
        launchApkInstaller(apkFile)
        pendingApkPath = null
        call.resolve(JSObject().put("launched", true))
    }

    @PluginMethod
    fun downloadAndInstall(call: PluginCall) {
        val primaryUrl = call.getString("url")?.trim().orEmpty()
        if (primaryUrl.isEmpty()) {
            call.reject("Missing APK download url")
            return
        }
        val urls = mutableListOf(primaryUrl)
        val fallbackArr = call.getArray("fallbackUrls")
        if (fallbackArr != null) {
            for (i in 0 until fallbackArr.length()) {
                val u = fallbackArr.optString(i, "").trim()
                if (u.startsWith("https://") || u.startsWith("http://")) {
                    urls.add(u)
                }
            }
        }
        val rawName = call.getString("fileName")?.trim().orEmpty()
        val safeName = if (rawName.endsWith(".apk", ignoreCase = true)) {
            rawName.replace(Regex("[^a-zA-Z0-9._-]"), "_")
        } else {
            "SharkWave-update.apk"
        }

        cancelRequested.set(false)
        downloadThread?.interrupt()
        call.resolve(JSObject().put("started", true).put("stage", "downloading"))

        val worker = Thread {
            val updatesDir = File(context.cacheDir, UPDATES_DIR).apply { mkdirs() }
            val targetFile = File(updatesDir, safeName)
            var lastErr: Exception? = null
            var downloadedOk = false

            for (candidateUrl in urls) {
                if (cancelRequested.get()) return@Thread
                try {
                    emitProgress(0, 0L, 0L, "downloading", "正在连接更新源...")
                    downloadFile(candidateUrl, targetFile)
                    if (cancelRequested.get()) return@Thread
                    downloadedOk = true
                    break
                } catch (err: Exception) {
                    lastErr = err
                    targetFile.delete()
                }
            }

            if (cancelRequested.get()) return@Thread

            if (!downloadedOk) {
                emitProgress(
                    0,
                    0L,
                    0L,
                    "error",
                    lastErr?.message ?: "下载安装包失败，请检查网络或前往 GitHub 下载",
                )
                return@Thread
            }

            emitProgress(100, targetFile.length(), targetFile.length(), "verifying", "正在校验安装包...")
            if (!isValidApkFile(targetFile)) {
                targetFile.delete()
                emitProgress(0, 0L, 0L, "error", "安装包校验未通过，请重试")
                return@Thread
            }

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
                pendingApkPath = targetFile.absolutePath
                emitProgress(
                    100,
                    targetFile.length(),
                    targetFile.length(),
                    "permission-required",
                    "请允许 SharkWave 安装未知应用后继续升级",
                )
                openInstallPermissionSettings()
                return@Thread
            }

            pendingApkPath = null
            emitProgress(100, targetFile.length(), targetFile.length(), "installing", "正在调起系统安装...")
            launchApkInstaller(targetFile)
        }
        downloadThread = worker
        worker.start()
    }

    private fun downloadFile(urlString: String, targetFile: File) {
        val tempFile = File(targetFile.parentFile, "${targetFile.name}.part")
        if (tempFile.exists()) tempFile.delete()
        var currentUrl = urlString
        var conn: HttpURLConnection? = null
        var redirects = 0
        while (redirects < 6) {
            val url = URL(currentUrl)
            conn = (url.openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 20_000
                readTimeout = 60_000
                setRequestProperty("User-Agent", "SharkWave-Updater/1.0 Android")
            }
            val code = conn.responseCode
            if (code in 301..308) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IllegalStateException("Redirect missing Location header")
                currentUrl = if (loc.startsWith("http")) loc else URL(url, loc).toString()
                redirects += 1
                continue
            }
            if (code !in 200..299) {
                conn.disconnect()
                throw IllegalStateException("HTTP $code")
            }
            break
        }
        val activeConn = conn ?: throw IllegalStateException("Unable to open connection")
        try {
            val total = activeConn.contentLengthLong.coerceAtLeast(0L)
            var downloaded = 0L
            var lastEmitMs = 0L
            BufferedInputStream(activeConn.inputStream, 32 * 1024).use { input ->
                FileOutputStream(tempFile).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        if (cancelRequested.get() || Thread.currentThread().isInterrupted) {
                            throw InterruptedException("Cancelled")
                        }
                        val read = input.read(buffer)
                        if (read <= 0) break
                        output.write(buffer, 0, read)
                        downloaded += read
                        val now = System.currentTimeMillis()
                        if (now - lastEmitMs >= 160L) {
                            lastEmitMs = now
                            val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 99) else 0
                            emitProgress(pct, downloaded, total, "downloading", null)
                        }
                    }
                    output.flush()
                }
            }
            if (targetFile.exists()) targetFile.delete()
            if (!tempFile.renameTo(targetFile)) {
                tempFile.copyTo(targetFile, overwrite = true)
                tempFile.delete()
            }
        } finally {
            activeConn.disconnect()
        }
    }

    private fun isValidApkFile(file: File): Boolean {
        if (!file.isFile || file.length() < 100_000L) return false
        return try {
            file.inputStream().use { input ->
                val header = ByteArray(4)
                val read = input.read(header)
                read == 4 &&
                    header[0] == 0x50.toByte() &&
                    header[1] == 0x4B.toByte() &&
                    header[2] == 0x03.toByte() &&
                    header[3] == 0x04.toByte()
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun openInstallPermissionSettings() {
        try {
            val intent = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:${context.packageName}"),
            ).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (_: Exception) {
            // Device ROM may block deep link to permission screen
        }
    }

    private fun launchApkInstaller(apkFile: File) {
        try {
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                apkFile,
            )
            val intent = Intent(Intent.ACTION_VIEW).apply {
                setDataAndType(uri, "application/vnd.android.package-archive")
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
        } catch (err: Exception) {
            emitProgress(0, 0L, 0L, "error", err.message ?: "无法调起系统安装器")
        }
    }

    private fun emitProgress(
        percent: Int,
        downloadedBytes: Long,
        totalBytes: Long,
        stage: String,
        message: String?,
    ) {
        val payload = JSObject()
            .put("percent", percent)
            .put("downloadedBytes", downloadedBytes)
            .put("totalBytes", totalBytes)
            .put("stage", stage)
        if (!message.isNullOrBlank()) {
            payload.put("message", message)
        }
        notifyListeners("downloadProgress", payload)
    }

    companion object {
        private const val UPDATES_DIR = "updates"
        private const val BACKUP_PREFS = "sharkwave_state_mirror"
        private const val BACKUP_KEY = "snapshot_json"
    }
}
