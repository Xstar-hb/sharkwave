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
import android.os.Message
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
import java.lang.ref.WeakReference

class PlatformWebLoginDialog(
    private val activity: Activity,
    private val platform: String,
    private val onSuccess: (String) -> Unit,
    private val onCancel: (String) -> Unit,
) {
    private val handler = Handler(Looper.getMainLooper())
    private var dialog: Dialog? = null
    private var webView: WebView? = null
    private var pendingPopupWebView: WebView? = null
    private var finished = false
    private var reachedYqq = false
    private var yqqReachedAtMs = 0L
    private var warmupStarted = false
    private var lastQqHintShown = false

    private val pollRunnable = object : Runnable {
        override fun run() {
            if (finished) return
            val captured = captureReadyCookie(manual = false, flushCookies = false)
            if (captured != null) {
                completeWithCookie(captured)
                return
            }
            maybeTriggerQqWarmup()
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
            val padH = dp(12)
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
                "qq" -> "登录 QQ音乐"
                "kugou" -> "登录 酷狗音乐"
                else -> "登录 网易云音乐"
            }
            setTextColor(Color.WHITE)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13.5f)
            typeface = Typeface.DEFAULT_BOLD
            gravity = Gravity.CENTER
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        }

        val pwdBtn = if (platform == "qq") {
            Button(activity).apply {
                text = "账密登录"
                setTextColor(Color.parseColor("#93C5FD"))
                setBackgroundColor(Color.TRANSPARENT)
                setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
                setOnClickListener {
                    switchQqWebViewToPasswordMode(webView)
                }
            }
        } else {
            null
        }

        val confirmBtn = Button(activity).apply {
            text = "读取登录"
            setTextColor(Color.parseColor("#34D399"))
            setBackgroundColor(Color.TRANSPARENT)
            setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
            setOnClickListener {
                val cookie = captureReadyCookie(manual = true, flushCookies = true)
                if (cookie != null) {
                    completeWithCookie(cookie)
                } else {
                    Toast.makeText(activity, "暂未检测到有效登录凭据，请先完成页面登录", Toast.LENGTH_SHORT).show()
                }
            }
        }

        bar.addView(cancelBtn)
        bar.addView(titleView)
        if (pwdBtn != null) {
            bar.addView(pwdBtn)
        }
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
            settings.userAgentString = when (platform) {
                "kugou" -> DESKTOP_UA
                "qq" -> CLEAN_MOBILE_CHROME_UA
                else -> WEBVIEW_MOBILE_UA
            }
            settings.setSupportMultipleWindows(true)
            settings.javaScriptCanOpenWindowsAutomatically = true

            webChromeClient = object : WebChromeClient() {
                override fun onCreateWindow(
                    view: WebView?,
                    isDialog: Boolean,
                    isUserGesture: Boolean,
                    resultMsg: Message?,
                ): Boolean {
                    val parentWebView = view ?: return false
                    val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                    if (finished || activity.isFinishing || activity.isDestroyed) {
                        return false
                    }
                    pendingPopupWebView?.let { prev ->
                        prev.stopLoading()
                        prev.destroy()
                        pendingPopupWebView = null
                    }
                    val tempPopup = WebView(activity)
                    pendingPopupWebView = tempPopup
                    var handled = false
                    val dispatchPopupUri: (Uri?) -> Boolean = { popupUri ->
                        val rawPopup = popupUri?.toString()?.trim().orEmpty()
                        val popupScheme = popupUri?.scheme?.lowercase().orEmpty()
                        if (rawPopup.isEmpty() || popupScheme == "about") {
                            false
                        } else if (handled || popupUri == null) {
                            true
                        } else {
                            handled = true
                            val active = !finished && !activity.isFinishing && !activity.isDestroyed
                            if (active) {
                                if (popupScheme == "http" || popupScheme == "https") {
                                    parentWebView.loadUrl(rawPopup)
                                } else {
                                    handleCustomUri(popupUri)
                                }
                            }
                            if (pendingPopupWebView === tempPopup) {
                                pendingPopupWebView = null
                            }
                            handler.post {
                                try {
                                    tempPopup.stopLoading()
                                    tempPopup.destroy()
                                } catch (_: Exception) {
                                    // Ignore already-destroyed popup WebView
                                }
                            }
                            true
                        }
                    }
                    tempPopup.webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(
                            v: WebView?,
                            request: WebResourceRequest?,
                        ): Boolean = dispatchPopupUri(request?.url)

                        override fun onPageStarted(
                            view: WebView?,
                            url: String?,
                            favicon: android.graphics.Bitmap?,
                        ) {
                            if (url != null) {
                                dispatchPopupUri(Uri.parse(url))
                            }
                        }
                    }
                    transport.webView = tempPopup
                    resultMsg.sendToTarget()
                    return true
                }
            }

            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                    val uri = request?.url ?: return false
                    return handleCustomUri(uri)
                }

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    val host = url?.let { runCatching { Uri.parse(it).host?.lowercase().orEmpty() }.getOrDefault("") }.orEmpty()
                    if (host == "y.qq.com" || host.endsWith(".y.qq.com")) {
                        if (!reachedYqq) {
                            reachedYqq = true
                            yqqReachedAtMs = System.currentTimeMillis()
                        }
                    }
                    if (platform == "qq" && host == "xui.ptlogin2.qq.com") {
                        switchQqWebViewToPasswordMode(view)
                    }
                    val captured = captureReadyCookie(manual = false, flushCookies = true)
                    if (captured != null) {
                        completeWithCookie(captured)
                        return
                    }
                    maybeTriggerQqWarmup()
                }
            }
        }

        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(wv, true)

        root.addView(wv)
        dlg.setContentView(root)
        dlg.setOnDismissListener {
            clearActiveDialogRef(this)
            handler.removeCallbacks(pollRunnable)
            pendingPopupWebView?.let { popup ->
                popup.stopLoading()
                popup.destroy()
            }
            pendingPopupWebView = null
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
        setActiveDialogRef(this)
        dlg.show()

        // Clear only the active platform's stale cookies so other platforms remain connected
        clearPlatformCookies(cookieManager)
        if (!finished && !activity.isFinishing && !activity.isDestroyed) {
            wv.loadUrl(startUrlFor(platform))
            handler.postDelayed(pollRunnable, 1200L)
        }
    }

    fun dismiss() {
        clearActiveDialogRef(this)
        handler.removeCallbacks(pollRunnable)
        val dlg = dialog
        dialog = null
        if (dlg != null && dlg.isShowing && !activity.isDestroyed) {
            try {
                dlg.dismiss()
            } catch (_: Exception) {
                // Ignore window-detached dismiss races
            }
        }
    }

    private fun clearPlatformCookies(cookieManager: CookieManager) {
        val clearDomains = domainsFor(platform)
        for (domain in clearDomains) {
            val raw = cookieManager.getCookie(domain) ?: continue
            val host = Uri.parse(domain).host.orEmpty()
            for (part in raw.split(";")) {
                val eq = part.indexOf('=')
                if (eq > 0) {
                    val key = part.substring(0, eq).trim()
                    if (key.isNotEmpty()) {
                        val secureAttr = if (domain.startsWith("https://", ignoreCase = true)) "; Secure" else ""
                        val expired = "$key=; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/$secureAttr"
                        cookieManager.setCookie(domain, expired)
                        if (host.contains('.')) {
                            val labels = host.split('.').filter { it.isNotEmpty() }
                            val rootDomain = if (labels.size >= 2) {
                                "${labels[labels.size - 2]}.${labels[labels.size - 1]}"
                            } else {
                                host
                            }
                            cookieManager.setCookie(domain, "$expired; Domain=.$rootDomain")
                        }
                    }
                }
            }
        }
        cookieManager.flush()
    }

    private fun switchQqWebViewToPasswordMode(view: WebView?) {
        view?.evaluateJavascript(
            """
            (function(){
              var bodyText = (document.body && document.body.innerText) || '';
              var hasVersionError = bodyText.indexOf('不是最新版') >= 0 || bodyText.indexOf('无法拉起') >= 0;
              function trySwitch(){
                var pl = window.pt && window.pt.plogin;
                if (pl && typeof pl.switchpwd === 'function') {
                  pl.switchpwd();
                  return true;
                }
                var switcher = document.getElementById('switcher_plogin') || document.querySelector('[data-action="password"], .switch_pwd, #go');
                if (switcher && typeof switcher.click === 'function') {
                  switcher.click();
                  return true;
                }
                return false;
              }
              if (hasVersionError || !trySwitch()) {
                setTimeout(trySwitch, 300);
                setTimeout(trySwitch, 800);
              }
            })();
            """.trimIndent(),
            null,
        )
    }

    private fun maybeTriggerQqWarmup() {
        if (platform != "qq" || warmupStarted || finished) return
        val map = collectMergedCookieMap(flushCookies = false)
        val hasUin = !map["uin"].isNullOrBlank() || !map["p_uin"].isNullOrBlank() || !map["wxuin"].isNullOrBlank()
        val hasPskey = !map["p_skey"].isNullOrBlank() || !map["skey"].isNullOrBlank()
        val hasMusicKey = !map["qqmusic_key"].isNullOrBlank() || !map["qm_keyst"].isNullOrBlank()
        if (hasUin && hasPskey && !hasMusicKey && reachedYqq) {
            val currentUrl = webView?.url.orEmpty()
            if (currentUrl.startsWith("https://y.qq.com/n/ryqq/profile", ignoreCase = true)) {
                return
            }
            warmupStarted = true
            handler.postDelayed({
                if (!finished && !activity.isFinishing && !activity.isDestroyed) {
                    webView?.loadUrl("https://y.qq.com/n/ryqq/profile")
                }
            }, 1200L)
        }
    }

    private fun rewriteQqSchemeCallback(uri: Uri): Uri {
        val raw = uri.toString()
        val cleaned = raw
            .replace(Regex("([?&])schemacallback=[^&#]*"), "$1")
            .replace("&&", "&")
            .replace("?&", "?")
            .trimEnd('&', '?')
        val sep = if ('?' in cleaned) '&' else '?'
        return Uri.parse("${cleaned}${sep}schemacallback=${Uri.encode("sharkwaveqq://callback")}")
    }

    private fun handleCustomUri(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase().orEmpty()
        if (scheme == "http" || scheme == "https" || scheme == "about" || scheme == "javascript") {
            return false
        }
        if (scheme == "sharkwaveqq") {
            onExternalCallbackUri(uri)
            return true
        }
        // Keep QQ login strictly inside the in-app WebView so cookies are never lost to external browser
        if (platform == "qq" && (scheme == "wtloginmqq" || scheme == "wtloginmqq3" || scheme == "mqqapi" || scheme == "mqqwpa" || (scheme == "intent" && uri.toString().contains("qq", ignoreCase = true)))) {
            if (!lastQqHintShown) {
                lastQqHintShown = true
                Toast.makeText(activity, "已切换应用内 QQ 登录，完成后自动同步", Toast.LENGTH_SHORT).show()
            }
            switchQqWebViewToPasswordMode(webView)
            return true
        }
        val targetUri = if (scheme == "wtloginmqq" || scheme == "wtloginmqq3") {
            rewriteQqSchemeCallback(uri)
        } else {
            uri
        }
        return try {
            val intent = if (scheme == "intent") {
                Intent.parseUri(targetUri.toString(), Intent.URI_INTENT_SCHEME).apply {
                    addCategory(Intent.CATEGORY_BROWSABLE)
                    component = null
                    selector = null
                }
            } else {
                Intent(Intent.ACTION_VIEW, targetUri).apply {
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
        "qq" -> "https://graph.qq.com/oauth2.0/authorize?response_type=code&client_id=100497308&redirect_uri=https%3A%2F%2Fy.qq.com%2Fportal%2Fwx_redirect.html%3Flogin_type%3D1%26surl%3Dhttps%253A%252F%252Fy.qq.com%252Fn%252Fryqq%252Fprofile&state=sharkwave&display=mobile"
        "kugou" -> "https://www.kugou.com/"
        else -> "https://music.163.com/m/login"
    }

    private fun domainsFor(platform: String): List<String> = when (platform) {
        "qq" -> listOf(
            "https://y.qq.com",
            "https://c.y.qq.com",
            "https://u.y.qq.com",
            "https://qq.com",
            "https://ptlogin2.qq.com",
            "https://xui.ptlogin2.qq.com",
            "https://ssl.ptlogin2.qq.com",
            "https://graph.qq.com",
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

    private fun collectMergedCookieMap(flushCookies: Boolean = false): Map<String, String> {
        val cm = CookieManager.getInstance()
        if (flushCookies) {
            cm.flush()
        }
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

    private fun captureReadyCookie(manual: Boolean, flushCookies: Boolean): String? {
        val map = collectMergedCookieMap(flushCookies = flushCookies)
        if (map.isEmpty()) return null
        val ready = when (platform) {
            "netease" -> !map["MUSIC_U"].isNullOrBlank()
            "qq" -> {
                val hasUin = !map["uin"].isNullOrBlank() ||
                    !map["p_uin"].isNullOrBlank() ||
                    !map["wxuin"].isNullOrBlank()
                val hasPskey = !map["p_skey"].isNullOrBlank() || !map["skey"].isNullOrBlank()
                val hasMusicKey = !map["qqmusic_key"].isNullOrBlank() ||
                    !map["qm_keyst"].isNullOrBlank()
                val warmupSettled = reachedYqq && yqqReachedAtMs > 0L && (System.currentTimeMillis() - yqqReachedAtMs >= 2500L)
                if (hasUin && hasMusicKey) {
                    true
                } else {
                    hasUin && hasPskey && (manual || warmupSettled)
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
        private const val WEBVIEW_MOBILE_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.0.0 Mobile Safari/537.36"
        private const val CLEAN_MOBILE_CHROME_UA =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
        private const val DESKTOP_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"

        @Volatile
        private var activeDialogRef: WeakReference<PlatformWebLoginDialog>? = null

        private fun setActiveDialogRef(dlg: PlatformWebLoginDialog) {
            activeDialogRef = WeakReference(dlg)
        }

        private fun clearActiveDialogRef(dlg: PlatformWebLoginDialog) {
            if (activeDialogRef?.get() === dlg) {
                activeDialogRef = null
            }
        }

        @JvmStatic
        fun onExternalCallbackUri(callbackUri: Uri?): Boolean {
            if (callbackUri == null) return false
            val dlg = activeDialogRef?.get() ?: return false
            if (dlg.platform != "qq" || dlg.finished || dlg.activity.isFinishing || dlg.activity.isDestroyed) {
                return false
            }
            val raw = callbackUri.toString().trim()
            val candidate = if (raw.startsWith("sharkwaveqq://", ignoreCase = true)) {
                val queryParam = callbackUri.getQueryParameter("url")
                    ?: callbackUri.getQueryParameter("jump")
                if (!queryParam.isNullOrBlank()) {
                    queryParam.trim()
                } else {
                    var tail = raw.substring("sharkwaveqq://".length).trim()
                    if (tail.startsWith("callback/", ignoreCase = true)) {
                        tail = tail.substring("callback/".length).trim()
                    } else if (tail.startsWith("callback", ignoreCase = true)) {
                        tail = tail.substring("callback".length).trimStart('/', '?', '&')
                    }
                    val decodedTail = if (
                        tail.startsWith("https%3A", ignoreCase = true) ||
                        tail.startsWith("http%3A", ignoreCase = true)
                    ) {
                        Uri.decode(tail)
                    } else {
                        tail
                    }
                    when {
                        decodedTail.startsWith("https://", ignoreCase = true) -> decodedTail
                        decodedTail.startsWith("ssl.ptlogin2.qq.com", ignoreCase = true) ||
                            decodedTail.startsWith("xui.ptlogin2.qq.com", ignoreCase = true) ||
                            decodedTail.startsWith("ptlogin2.qq.com", ignoreCase = true) ||
                            decodedTail.startsWith("graph.qq.com", ignoreCase = true) ||
                            decodedTail.startsWith("y.qq.com", ignoreCase = true) -> "https://$decodedTail"
                        else -> null
                    }
                }
            } else {
                null
            }?.trim() ?: return false

            val parsedTarget = try {
                Uri.parse(candidate)
            } catch (_: Exception) {
                return false
            }
            val targetHost = parsedTarget.host?.lowercase().orEmpty()
            val hasUnsafeAuthority =
                parsedTarget.userInfo != null || candidate.contains('\\')
            val isAllowedQqHost =
                !hasUnsafeAuthority &&
                parsedTarget.scheme?.equals("https", ignoreCase = true) == true &&
                (targetHost == "qq.com" || targetHost.endsWith(".qq.com"))
            if (!isAllowedQqHost) {
                return false
            }
            dlg.handler.post {
                if (!dlg.finished && !dlg.activity.isFinishing && !dlg.activity.isDestroyed) {
                    dlg.webView?.loadUrl(candidate)
                }
            }
            return true
        }
    }
}
