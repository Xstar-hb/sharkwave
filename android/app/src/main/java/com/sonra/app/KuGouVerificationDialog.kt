package com.sonra.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView

internal enum class VerificationAction { CANCEL, RETRY, SMS }

internal fun isVerificationPage(url: String): Boolean = runCatching {
    val uri = java.net.URI(url).normalize()
    uri.scheme == "https" && uri.host == "h5.kugou.com" && uri.userInfo == null &&
        uri.port in listOf(-1, 443) && uri.rawPath.startsWith("/apps/verify/")
}.getOrDefault(false)

// A completed main document can still be a white shell while the challenge
// scripts load. Sample only the initial, non-interactive view, never user input.
private fun WebView.hasFirstPaint(): Boolean {
    if (width == 0 || height == 0 || contentHeight == 0) return false
    val sample = Bitmap.createBitmap(48, 24, Bitmap.Config.ARGB_8888)
    return try {
        val canvas = Canvas(sample)
        canvas.scale(48f / width, 24f / height)
        draw(canvas)
        val first = sample.getPixel(0, 0)
        (0 until sample.height).any { y ->
            (0 until sample.width).any { x -> sample.getPixel(x, y) != first }
        }
    } finally {
        sample.recycle()
    }
}

/** User-operated provider page. No JS bridge or automatic verification.
 * Only a new sync can establish whether the account has been verified. */
@SuppressLint("SetJavaScriptEnabled")
internal class KuGouVerificationDialog(
    activity: Activity,
    eventId: String,
    onClose: (VerificationAction) -> Unit,
) : Dialog(activity, android.R.style.Theme_Material_NoActionBar_Fullscreen) {
    private var result = VerificationAction.CANCEL
    private var page: WebView? = null

    init {
        require(eventId.matches(Regex("(?i)[a-z0-9]{1,16}_[a-z0-9]{1,16}_event_[a-z0-9_-]{8,128}")))
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(19, 20, 28))
        }
        val bar = LinearLayout(activity).apply { gravity = Gravity.CENTER_VERTICAL }
        fun label(value: String) = TextView(activity).apply {
            text = value
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            textSize = 14f
        }
        fun button(value: String, click: () -> Unit) =
            Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
                text = value
                textSize = 14f
                setTextColor(Color.rgb(153, 205, 255))
                setOnClickListener { click() }
            }
        bar.addView(button("取消") { dismiss() })
        bar.addView(label("酷狗安全验证"), LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        bar.addView(button("短信登录") { result = VerificationAction.SMS; dismiss() })
        bar.addView(button("已完成，重新同步") { result = VerificationAction.RETRY; dismiss() })
        root.addView(bar, MATCH_PARENT, WRAP_CONTENT)
        val body = FrameLayout(activity)
        root.addView(body, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        val panel = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setBackgroundColor(Color.rgb(19, 20, 28))
            isClickable = true
        }
        val message = label("")
        val actions = LinearLayout(activity).apply { gravity = Gravity.CENTER }
        panel.addView(message)
        panel.addView(actions)
        body.addView(panel, MATCH_PARENT, MATCH_PARENT)
        setContentView(root)

        fun disposePage() {
            val old = page ?: return
            page = null
            body.removeView(old)
            old.destroy()
        }
        fun fallback(view: WebView) {
            if (view !== page) return
            message.text = "酷狗未能在此显示验证。可用原账号短信登录，或在酷狗内处理提示后返回同步。"
            actions.visibility = View.VISIBLE
            panel.visibility = View.VISIBLE
            view.post { if (view === page) disposePage() }
        }
        fun load() {
            disposePage()
            message.text = "正在打开酷狗安全验证…"
            actions.visibility = View.GONE
            panel.visibility = View.VISIBLE
            val view = WebView(activity)
            page = view
            body.addView(view, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
            view.settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                allowFileAccess = false
                allowContentAccess = false
                mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                cacheMode = WebSettings.LOAD_NO_CACHE
            }
            view.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    if (!request.isForMainFrame) return request.url.scheme != "https"
                    if (isVerificationPage(request.url.toString())) return false
                    // Some clients are redirected to an app download instead of a challenge.
                    fallback(view)
                    return true
                }
                override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                    if (request.isForMainFrame) fallback(view)
                }
                override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, error: WebResourceResponse) {
                    if (request.isForMainFrame) fallback(view)
                }
                override fun onPageFinished(view: WebView, url: String) {
                    if (!isVerificationPage(url)) return fallback(view)
                    fun reveal() {
                        if (page !== view || panel.visibility != View.VISIBLE || actions.visibility == View.VISIBLE) return
                        if (runCatching { view.hasFirstPaint() }.getOrDefault(false)) panel.visibility = View.GONE
                        else view.postDelayed({ reveal() }, 350)
                    }
                    view.postDelayed({ reveal() }, 300)
                }
            }
            view.postDelayed({ if (panel.visibility == View.VISIBLE) fallback(view) }, 10_000)
            view.loadUrl("https://h5.kugou.com/apps/verify/dist/#/index/$eventId")
        }
        actions.addView(button("重新加载") { load() })
        val launch = activity.packageManager.getLaunchIntentForPackage("com.kugou.android")
        if (launch != null) actions.addView(button("打开酷狗音乐") {
            runCatching { activity.startActivity(launch) }.onFailure {
                message.text = "未能打开酷狗音乐，请用原账号短信登录。"
            }
        })
        setOnDismissListener {
            disposePage()
            onClose(result)
        }
        load()
    }
}
