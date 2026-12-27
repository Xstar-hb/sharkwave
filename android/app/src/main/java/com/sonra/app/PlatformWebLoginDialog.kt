package com.sonra.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

class PlatformWebLoginDialog(
    private val activity: Activity,
    private val platform: String,
    private val onSuccess: (String) -> Unit,
    private val onCancel: (String) -> Unit,
) {
    private val handler = Handler(Looper.getMainLooper())
    private var dialog: Dialog? = null
    private var webView: WebView? = null
    private var finished = false
    private var reachedYqq = false

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (finished) return
            val captured = captureReadyCookie(manual = false)
            if (captured != null) {
                completeWithCookie(captured)
                return
            }
            handler.postDelayed(this, 750L)
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun show() {
        if (activity.isFinishing || activity.isDestroyed) {
            onCancel("当前页面不可用")
            return
        }

        val dlg = Dialog(activity, android.R.style.Theme_Black_NoTitleBar_Fullscreen)
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.parseColor("#0B0C10"))
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT,
            )
        }

        val bar = LinearLayout(activity).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(Color.parseColor("#14151B"))
            val padH = dp(14)
            val padV = dp(8)
            setPadding(padH, padV, padH, padV)
        }

        val cancelBtn = Button(activity).apply {
            text = "取消"
            setTextColor(Color.parseColor("#E5E5EA"))
            setBackgroundColor(Color.TRANSPARENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setOnClickListener {
                cancelWithReason("已取消登录")
            }
        }

        val titleView = TextView(activity).apply {
            text = when (platform) {
                "qq" -> "免扫码登录 · QQ音乐（支持拉起手机QQ）"
                "kugou" -> "免扫码登录 · 酷狗音乐"
                else -> "免扫码登录 · 网易云音乐"
            }
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        val confirmBtn = Button(activity).apply {
            text = "读取登录"
            setTextColor(Color.parseColor("#34D399"))
            setBackgroundColor(Color.TRANSPARENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setOnClickListener {
                val cookie = captureReadyCookie(manual = true)
                if (cookie != null) {
                    completeWithCookie(cookie)
                } else {
                    Toast.makeText(activity, "暂未检测到有效登录凭据，请先完成页面登录", Toast.LENGTH_SHORT).show()
                }
            }
        }

        bar.addView(cancelBtn)
        bar.addView(titleView)
        bar.addView(confirmBtn)
        root.addView(bar)

        val wv = WebView(activity).apply {
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                0,
                1f,
            )
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.databaseEnabled = true
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            settings.userAgentString = MOBILE_UA
            settings.setSupportMultipleWindows(false)
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    return handleCustomUri(uri)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (url != null && url.contains("y.qq.com", ignoreCase = true)) {
                        reachedYqq = true
                    }
                    val captured = captureReadyCookie(manual = false)
                    if (captured != null) {
                        completeWithCookie(captured)
                    }
                }
            }
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(wv, true)

        root.addView(wv)
        dlg.setContentView(root)
        dlg.setOnDismissListener {
            handler.removeCallbacks(pollRunnable)
            webView?.let { active ->
                active.stopLoading()
                (active.parent as? ViewGroup)?.removeView(active)
                active.destroy()
            }
            webView = null
            if (!finished) {
                finished = true
                onCancel("已关闭登录窗口")
            }
        }

        dialog = dlg
        webView = wv
        dlg.show()

        // Clear stale cookies before loading so re-login after logout/expiry never loops on old tokens
        cookieManager.removeAllCookies {
            cookieManager.flush()
            if (!finished && !activity.isFinishing && !activity.isDestroyed) {
                wv.loadUrl(startUrlFor(platform))
                handler.postDelayed(pollRunnable, 1200L)
            }
        }
    }

    fun dismiss() {
        handler.removeCallbacks(pollRunnable)
        val dlg = dialog
        dialog = null
        if (dlg != null && dlg.isShowing && !activity.isFinishing && !activity.isDestroyed) {
            try {
                dlg.dismiss()
            } catch (_: Exception) {
                // Ignore window-detached dismiss races
            }
        }
    }

    private fun handleCustomUri(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme == "http" || scheme == "https" || scheme == "about" || scheme == "javascript") {
            return false
        }
        return try {
            val intent = if (scheme == "intent") {
                Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                    component = null
                    selector = null
                }
            } else {
                Intent(Intent.ACTION_VIEW, uri).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                }
            }
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            activity.startActivity(intent)
            true
        } catch (_: Exception) {
            // App not installed or unsupported scheme; stay in WebView.
            true
        }
    }

    private fun startUrlFor(platform: String): String = when (platform) {
        "qq" -> "https://graph.qq.com/oauth2.0/authorize?response_type=code&client_id=100497308&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D1&display=mobile"
        "kugou" -> "https://m.kugou.com/"
        else -> "https://music.163.com/m/login"
    }

    private fun domainsFor(platform: String): List<String> = when (platform) {
        "qq" -> listOf(
            "https://y.qq.com",
            "https://c.y.qq.com",
            "https://u.y.qq.com",
            "https://qq.com",
        )
        "kugou" -> listOf(
            "https://m.kugou.com",
            "https://www.kugou.com",
            "https://kugou.com",
        )
        else -> listOf(
            "https://music.163.com",
            "https://m.music.163.com",
            "https://interface.music.163.com",
        )
    }

    private fun collectMergedCookieMap(): Map<String, String> {
        val cm = CookieManager.getInstance()
        cm.flush()
        val map = LinkedHashMap<String, String>()
        for (domain in domainsFor(platform)) {
            val raw = cm.getCookie(domain) ?: continue
            for (part in raw.split(";")) {
                val trimmed = part.trim()
                val eq = trimmed.indexOf('=')
                if (eq > 0) {
                    val k = trimmed.substring(0, eq).trim()
                    val v = trimmed.substring(eq + 1).trim()
                    if (k.isNotEmpty() && v.isNotEmpty()) {
                        map[k] = v
                    }
                }
            }
        }
        return map
    }

    private fun captureReadyCookie(manual: Boolean): String? {
        val map = collectMergedCookieMap()
        if (map.isEmpty()) return null
        val ready = when (platform) {
            "netease" -> !map["MUSIC_U"].isNullOrBlank()
            "qq" -> {
                val hasUin = !map["uin"].isNullOrBlank() ||
                    !map["p_uin"].isNullOrBlank() ||
                    !map["wxuin"].isNullOrBlank()
                val hasMusicKey = !map["qqmusic_key"].isNullOrBlank() ||
                    !map["qm_keyst"].isNullOrBlank()
                if (hasUin && hasMusicKey) {
                    true
                } else {
                    // Only allow p_skey fallback on explicit manual confirmation after reaching y.qq.com
                    manual && reachedYqq && hasUin && !map["p_skey"].isNullOrBlank()
                }
            }
            "kugou" -> {
                val hasToken = !map["token"].isNullOrBlank() || !map["t"].isNullOrBlank()
                val hasUid = !map["userid"].isNullOrBlank() || !map["KugooID"].isNullOrBlank()
                hasToken && hasUid
            }
            else -> false
        }
        if (!ready) return null
        return map.entries.joinToString("; ") { "${it.key}=${it.value}" }
    }

    private fun completeWithCookie(cookie: String) {
        if (finished) return
        finished = true
        dismiss()
        onSuccess(cookie)
    }

    private fun cancelWithReason(reason: String) {
        if (finished) return
        finished = true
        dismiss()
        onCancel(reason)
    }

    private fun dp(value: Int): Int {
        return TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value.toFloat(),
            activity.resources.displayMetrics,
        ).toInt()
    }

    companion object {
        private const val MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    }
}
