package com.sonra.app

import android.annotation.SuppressLint
import android.app.Activity
import android.app.Dialog
import android.graphics.Color
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/** A user-operated KuGou page, separate from the Capacitor WebView. No
 * JavaScript bridge, script injection, cookie extraction or custom callback.
 * The result is permission to retry once, never proof of verification.
 */
@SuppressLint("SetJavaScriptEnabled")
internal class KuGouVerificationDialog(
    activity: Activity,
    eventId: String,
    onClose: (Boolean) -> Unit,
) : Dialog(activity, android.R.style.Theme_Material_NoActionBar_Fullscreen) {
    private var retry = false

    init {
        require(eventId.matches(Regex("(?i)[a-z0-9]{1,16}_[a-z0-9]{1,16}_event_[a-z0-9_-]{8,128}")))
        val root = LinearLayout(activity).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(19, 20, 28))
        }
        val bar = LinearLayout(activity).apply { gravity = Gravity.CENTER_VERTICAL }
        val title = TextView(activity).apply {
            text = "酷狗安全验证  ·  h5.kugou.com"
            setTextColor(Color.WHITE)
            gravity = Gravity.CENTER
            textSize = 14f
        }
        fun action(label: String, confirm: Boolean) = Button(activity, null, android.R.attr.borderlessButtonStyle).apply {
            text = label
            textSize = 14f
            setTextColor(if (confirm) Color.rgb(153, 205, 255) else Color.WHITE)
            setOnClickListener { retry = confirm; dismiss() }
        }
        bar.addView(action("取消", false))
        bar.addView(title, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        bar.addView(action("已完成，重新同步", true))
        root.addView(bar, MATCH_PARENT, WRAP_CONTENT)
        val page = WebView(activity).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.allowFileAccess = false
            settings.allowContentAccess = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            settings.cacheMode = WebSettings.LOAD_NO_CACHE
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                    val uri = request.url
                    if (uri.scheme != "https") return true
                    return request.isForMainFrame && (uri.host != "h5.kugou.com" ||
                        uri.port !in listOf(-1, 443) || uri.userInfo != null ||
                        uri.path?.startsWith("/apps/verify/") != true)
                }
            }
        }
        root.addView(page, LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f))
        setContentView(root)
        setOnDismissListener {
            page.stopLoading()
            root.removeView(page)
            page.destroy()
            onClose(retry)
        }
        page.loadUrl("https://h5.kugou.com/apps/verify/dist/#/index/$eventId")
    }
}
