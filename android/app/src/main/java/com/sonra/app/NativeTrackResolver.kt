package com.sonra.app

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec

data class ResolvedNativeStream(
    val url: String,
    val headers: Map<String, String> = emptyMap(),
)

object NativeTrackResolver {
    private const val NETEASE_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
    private const val QQ_UA = NETEASE_UA
    private const val KUGOU_MOBILE_UA =
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15"
    private const val KUGOU_H5_SALT = "NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt"
    private const val CONNECT_TIMEOUT_MS = 10_000
    private const val READ_TIMEOUT_MS = 12_000

    fun resolve(track: NativeQueueTrack, quality: String): ResolvedNativeStream? {
        val existingUrl = track.directUrl.trim()
        if (existingUrl.isNotEmpty() && track.platform != "netease" && track.platform != "qq" && track.platform != "kugou") {
            return ResolvedNativeStream(existingUrl, track.headers)
        }
        return when (track.platform.lowercase()) {
            "netease" -> {
                val resolved = resolveNetease(track, quality)
                if (resolved != null) resolved
                else if (existingUrl.isNotEmpty()) ResolvedNativeStream(existingUrl, track.headers)
                else null
            }
            "qq" -> {
                val resolved = resolveQq(track, quality)
                if (resolved != null) resolved
                else if (existingUrl.isNotEmpty()) ResolvedNativeStream(existingUrl, track.headers)
                else null
            }
            "kugou" -> {
                val resolved = resolveKuGou(track)
                if (resolved != null) resolved
                else if (existingUrl.isNotEmpty()) ResolvedNativeStream(existingUrl, track.headers)
                else null
            }
            else -> if (existingUrl.isNotEmpty()) ResolvedNativeStream(existingUrl, track.headers) else null
        }
    }

    private fun resolveNetease(track: NativeQueueTrack, quality: String): ResolvedNativeStream? {
        val cleanId = track.id.removePrefix("netease:").trim()
        if (!cleanId.all { it.isDigit() } || cleanId.isEmpty()) return null

        val levels = when (quality) {
            "hires" -> listOf("hires", "lossless", "exhigh", "standard")
            "super" -> listOf("lossless", "exhigh", "standard")
            "high" -> listOf("exhigh", "standard")
            "standard" -> listOf("higher", "standard")
            else -> listOf("standard")
        }
        val rawCookie = NativePlaybackQueueStore.getCookie("netease")?.trim().orEmpty()
        val cookieHeader = when {
            rawCookie.isEmpty() -> "os=pc; appver=2.9.7"
            rawCookie.contains("os=") -> rawCookie
            else -> "$rawCookie; os=pc; appver=2.9.7"
        }
        val mediaHeaders = mapOf("Referer" to "https://music.163.com", "User-Agent" to NETEASE_UA)

        for (level in levels) {
            try {
                val payload = JSONObject().apply {
                    put("ids", "[${cleanId}]")
                    put("level", level)
                    put("encodeType", if (level == "lossless" || level == "hires") "flac" else "mp3")
                    put("header", """{"os":"pc","appver":"2.9.7"}""")
                }.toString()

                val eapiParams = encryptNeteaseEapi("/api/song/enhance/player/url/v1", payload)
                val body = "params=${URLEncoder.encode(eapiParams, "UTF-8")}"
                val respText = httpRequest(
                    urlStr = "https://interface.music.163.com/eapi/song/enhance/player/url/v1",
                    method = "POST",
                    headers = mapOf(
                        "Content-Type" to "application/x-www-form-urlencoded",
                        "Referer" to "https://music.163.com",
                        "User-Agent" to NETEASE_UA,
                        "X-Real-IP" to "118.88.88.88",
                        "Cookie" to cookieHeader,
                    ),
                    body = body,
                ) ?: continue
                val json = JSONObject(respText)
                val url = json.optJSONArray("data")?.optJSONObject(0)?.optString("url", "")?.trim().orEmpty()
                if (url.startsWith("http")) {
                    return ResolvedNativeStream(toHttps(url), mediaHeaders)
                }
            } catch (_: Exception) {
                // Try next quality tier
            }
        }
        return null
    }

    private fun resolveQq(track: NativeQueueTrack, quality: String): ResolvedNativeStream? {
        val mid = track.songmid.ifBlank { track.id.removePrefix("qq:") }.trim()
        if (mid.isEmpty()) return null

        val cookie = NativePlaybackQueueStore.getCookie("qq")?.trim().orEmpty()
        val uin = extractCookieUin(cookie)
        val filenames = when (quality) {
            "hires" -> listOf("RS01$mid.flac", "F000$mid.flac", "M800$mid.mp3", "M500$mid.mp3", "C400$mid.m4a")
            "super" -> listOf("F000$mid.flac", "M800$mid.mp3", "M500$mid.mp3", "C400$mid.m4a")
            "high" -> listOf("M800$mid.mp3", "M500$mid.mp3", "C400$mid.m4a")
            "standard" -> listOf("M500$mid.mp3", "C400$mid.m4a")
            else -> listOf("C400$mid.m4a")
        }

        val reqHeaders = LinkedHashMap<String, String>().apply {
            put("Content-Type", "application/json")
            put("Referer", "https://y.qq.com/")
            put("User-Agent", QQ_UA)
            if (cookie.isNotEmpty()) put("Cookie", cookie)
        }

        for (filename in filenames) {
            try {
                val body = JSONObject().apply {
                    put("comm", JSONObject().apply {
                        put("ct", 24)
                        put("cv", 0)
                        put("uin", uin)
                        put("format", "json")
                    })
                    put("req_0", JSONObject().apply {
                        put("module", "vkey.GetVkeyServer")
                        put("method", "CgiGetVkey")
                        put("param", JSONObject().apply {
                            put("guid", "10000")
                            put("songmid", JSONArray().put(mid))
                            put("songtype", JSONArray().put(0))
                            put("filename", JSONArray().put(filename))
                            put("uin", uin)
                            put("loginflag", 1)
                            put("platform", "20")
                        })
                    })
                }.toString()

                val respText = httpRequest(
                    urlStr = "https://u.y.qq.com/cgi-bin/musicu.fcg",
                    method = "POST",
                    headers = reqHeaders,
                    body = body,
                ) ?: continue
                val data = JSONObject(respText).optJSONObject("req_0")?.optJSONObject("data") ?: continue
                val purl = data.optJSONArray("midurlinfo")?.optJSONObject(0)?.optString("purl", "")?.trim().orEmpty()
                if (purl.isNotEmpty()) {
                    var host = "https://ws.stream.qqmusic.qq.com/"
                    val sip = data.optJSONArray("sip")
                    if (sip != null) {
                        for (i in 0 until sip.length()) {
                            val candidate = sip.optString(i, "").trim()
                            if (candidate.startsWith("http")) {
                                host = toHttps(candidate)
                                break
                            }
                        }
                    }
                    return ResolvedNativeStream(
                        url = "$host$purl",
                        headers = mapOf("Referer" to "https://y.qq.com/", "User-Agent" to QQ_UA),
                    )
                }
            } catch (_: Exception) {
                // Try next filename tier
            }
        }
        return null
    }

    private fun resolveKuGou(track: NativeQueueTrack): ResolvedNativeStream? {
        val hash = track.hash.ifBlank { track.id.removePrefix("kugou:") }.trim()
        if (hash.isEmpty()) return null
        val cookie = NativePlaybackQueueStore.getCookie("kugou")?.trim().orEmpty()

        try {
            val mobileHeaders = LinkedHashMap<String, String>().apply {
                put("User-Agent", KUGOU_MOBILE_UA)
                if (cookie.isNotEmpty()) put("Cookie", cookie)
            }
            val respText = httpRequest(
                urlStr = "https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${URLEncoder.encode(hash, "UTF-8")}",
                method = "GET",
                headers = mobileHeaders,
            )
            if (respText != null) {
                val json = JSONObject(respText)
                val rawUrl = json.optString("url", "").ifBlank {
                    json.optJSONArray("backup_url")?.optString(0, "").orEmpty()
                }.trim()
                if (rawUrl.startsWith("http")) {
                    return ResolvedNativeStream(toHttps(rawUrl), mapOf("User-Agent" to QQ_UA))
                }
            }
        } catch (_: Exception) {
            // Fall through to signed H5 fallback
        }

        val pairs = parseCookieMap(cookie)
        val token = pairs["token"].orEmpty()
        val userid = pairs["userid"].orEmpty()
        if (token.isNotEmpty() && userid.isNotEmpty()) {
            try {
                val mid = pairs["kg_mid"].orEmpty().ifBlank { "12345678901234567890123456789012" }
                val dfid = pairs["kg_dfid"].orEmpty().ifBlank { pairs["dfid"].orEmpty().ifBlank { "-" } }
                val params = sortedMapOf(
                    "clienttime" to System.currentTimeMillis().toString(),
                    "clientver" to "20000",
                    "dfid" to dfid,
                    "hash" to hash,
                    "mid" to mid,
                    "platid" to "4",
                    "srcappid" to "2919",
                    "token" to token,
                    "userid" to userid,
                    "uuid" to mid,
                )
                val joined = params.entries.joinToString("") { "${it.key}=${it.value}" }
                params["signature"] = md5Hex("$KUGOU_H5_SALT$joined$KUGOU_H5_SALT")
                val query = params.entries.joinToString("&") {
                    "${it.key}=${URLEncoder.encode(it.value, "UTF-8")}"
                }
                val h5Text = httpRequest(
                    urlStr = "https://wwwapi.kugou.com/play/songinfo?$query",
                    method = "GET",
                    headers = mapOf("Referer" to "https://www.kugou.com/", "User-Agent" to QQ_UA, "Cookie" to cookie),
                )
                if (h5Text != null) {
                    val data = JSONObject(h5Text).optJSONObject("data")
                    val rawUrl = data?.optString("play_url", "").orEmpty().ifBlank {
                        data?.optString("play_backup_url", "").orEmpty()
                    }.trim()
                    if (rawUrl.startsWith("http")) {
                        return ResolvedNativeStream(toHttps(rawUrl), mapOf("User-Agent" to QQ_UA))
                    }
                }
            } catch (_: Exception) {
                // ignore
            }
        }
        return null
    }

    private fun encryptNeteaseEapi(urlPath: String, payloadJson: String): String {
        val message = "nobody${urlPath}use${payloadJson}md5forencrypt"
        val digest = md5Hex(message)
        val plain = "$urlPath-36cd479b6b5-$payloadJson-36cd479b6b5-$digest"
        val keySpec = SecretKeySpec("e82ckenh8dichen8".toByteArray(StandardCharsets.US_ASCII), "AES")
        val cipher = Cipher.getInstance("AES/ECB/PKCS5Padding")
        cipher.init(Cipher.ENCRYPT_MODE, keySpec)
        val bytes = cipher.doFinal(plain.toByteArray(StandardCharsets.UTF_8))
        return bytes.joinToString("") { "%02X".format(it) }
    }

    private fun md5Hex(text: String): String {
        val digest = MessageDigest.getInstance("MD5").digest(text.toByteArray(StandardCharsets.UTF_8))
        return digest.joinToString("") { "%02x".format(it) }
    }

    private fun extractCookieUin(cookie: String): String {
        val pairs = parseCookieMap(cookie)
        val raw = pairs["uin"].orEmpty().ifBlank { pairs["p_uin"].orEmpty() }.ifBlank { pairs["wxuin"].orEmpty() }
        val clean = raw.replace(Regex("^o0*", RegexOption.IGNORE_CASE), "").trim()
        return clean.ifEmpty { "0" }
    }

    private fun parseCookieMap(cookie: String): Map<String, String> {
        val map = LinkedHashMap<String, String>()
        for (part in cookie.split(";")) {
            val eq = part.indexOf('=')
            if (eq > 0) {
                val k = part.substring(0, eq).trim()
                val v = part.substring(eq + 1).trim()
                if (k.isNotEmpty() && v.isNotEmpty()) map[k] = v
            }
        }
        return map
    }

    private fun toHttps(url: String): String =
        if (url.startsWith("http://", ignoreCase = true)) "https://${url.substring(7)}" else url

    private fun httpRequest(
        urlStr: String,
        method: String,
        headers: Map<String, String>,
        body: String? = null,
    ): String? {
        val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = CONNECT_TIMEOUT_MS
            readTimeout = READ_TIMEOUT_MS
            instanceFollowRedirects = true
            for ((k, v) in headers) setRequestProperty(k, v)
            if (body != null) {
                doOutput = true
            }
        }
        return try {
            if (body != null) {
                conn.outputStream.use { os ->
                    os.write(body.toByteArray(StandardCharsets.UTF_8))
                }
            }
            if (conn.responseCode in 200..299) {
                BufferedReader(InputStreamReader(conn.inputStream, StandardCharsets.UTF_8)).use { it.readText() }
            } else {
                null
            }
        } finally {
            conn.disconnect()
        }
    }
}
