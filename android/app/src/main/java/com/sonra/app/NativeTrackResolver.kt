package com.sonra.app

import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.net.HttpURLConnection
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.nio.charset.StandardCharsets
import java.security.MessageDigest
import javax.crypto.Cipher
import javax.crypto.spec.SecretKeySpec

data class ResolvedNativeStream(
    val url: String,
    val headers: Map<String, String> = emptyMap(),
    val expiresAtMs: Long = 0L,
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
    private const val CLOUD_URL_TTL_MS = 15 * 60 * 1000L

    private fun isPastDeadline(deadlineMs: Long): Boolean =
        deadlineMs > 0L && System.currentTimeMillis() > deadlineMs

    private val expiryQuery = Regex("(?:^|&)(?:exp|expires)=(\\d{10}|\\d{13})(?=&|$)", RegexOption.IGNORE_CASE)

    private fun urlExpiry(url: String): Long? {
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        if (uri.scheme?.lowercase() !in listOf("http", "https")) return null
        val query = uri.rawQuery ?: return null
        return expiryQuery.findAll(query).map { match ->
            val value = match.groupValues[1]
            value.toLong() * if (value.length == 10) 1000 else 1
        }.minOrNull()
    }

    private fun JSONObject.isTrialStream(): Boolean =
        !isNull("freeTrialInfo") || optBoolean("isTrial") || optBoolean("isPreview")

    fun resolve(
        track: NativeQueueTrack,
        quality: String,
        deadlineMs: Long = 0L,
        allowDirectUrlFallback: Boolean = true,
    ): ResolvedNativeStream? {
        if (isPastDeadline(deadlineMs)) return null
        val existingUrl = track.directUrl.trim()
        val expiry = listOfNotNull(track.directUrlExpiresAtMs.takeIf { it > 0 }, urlExpiry(existingUrl)).minOrNull()
        val expired = expiry != null && System.currentTimeMillis() >= expiry
        val isCloud = track.platform == "netease" || track.platform == "qq" || track.platform == "kugou"
        val canUseExisting = allowDirectUrlFallback && existingUrl.isNotEmpty() && !expired

        if (!isCloud) {
            // Non-cloud (plugin/local) tracks cannot be re-resolved natively: only use
            // the JS pre-resolved direct URL while it is still valid.
            return if (canUseExisting) {
                ResolvedNativeStream(existingUrl, track.headers, track.directUrlExpiresAtMs)
            } else {
                null
            }
        }

        // A retry must never fall back to the same failed direct URL, so the
        // fallback is disabled when the caller explicitly requests it.
        val fallback = if (canUseExisting) {
            ResolvedNativeStream(existingUrl, track.headers, track.directUrlExpiresAtMs)
        } else {
            null
        }
        if (!track.allowPlatformResolve) return fallback
        if (fallback != null && track.directUrlSource.isNotBlank() && track.directUrlSource != track.platform) return fallback
        return when (track.platform.lowercase()) {
            "netease" -> resolveNetease(track, quality, deadlineMs)?.withCloudTtl() ?: fallback
            "qq" -> resolveQq(track, quality, deadlineMs)?.withCloudTtl() ?: fallback
            "kugou" -> resolveKuGou(track, deadlineMs)?.withCloudTtl() ?: fallback
            else -> fallback
        }
    }

    private fun ResolvedNativeStream.withCloudTtl(): ResolvedNativeStream? {
        val now = System.currentTimeMillis()
        val expiry = listOfNotNull(expiresAtMs.takeIf { it > 0 }, urlExpiry(url), now + CLOUD_URL_TTL_MS).minOrNull()
        return if (expiry != null && expiry > now) copy(expiresAtMs = expiry) else null
    }

    private fun resolveNetease(track: NativeQueueTrack, quality: String, deadlineMs: Long): ResolvedNativeStream? {
        if (isPastDeadline(deadlineMs)) return null
        val cleanId = track.id.removePrefix("netease:").trim()
        if (!cleanId.all { it.isDigit() } || cleanId.isEmpty()) return null

        val levels = when (quality) {
            "super" -> listOf("hires", "lossless", "exhigh", "standard")
            "high" -> listOf("lossless", "exhigh", "higher", "standard")
            "standard" -> listOf("exhigh", "higher", "standard")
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
            if (isPastDeadline(deadlineMs)) return null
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
                val entry = json.optJSONArray("data")?.optJSONObject(0) ?: continue
                if (entry.isTrialStream()) continue
                val url = entry.optString("url", "").trim()
                if (url.startsWith("http")) {
                    return ResolvedNativeStream(toHttps(url), mediaHeaders)
                }
            } catch (_: Exception) {
                // Try next quality tier
            }
        }
        return null
    }

    private fun resolveQq(track: NativeQueueTrack, quality: String, deadlineMs: Long): ResolvedNativeStream? {
        if (isPastDeadline(deadlineMs)) return null
        val mid = track.songmid.ifBlank { track.id.removePrefix("qq:") }.trim()
        if (mid.isEmpty()) return null

        val cookie = NativePlaybackQueueStore.getCookie("qq")?.trim().orEmpty()
        val cookiePairs = parseCookieMap(cookie)
        val uin = extractCookieUin(cookiePairs)
        val musicKey = extractQqMusicKey(cookiePairs)
        val asciiCookie = sanitizeAsciiCookie(cookiePairs)
        val filenames = when (quality) {
            "super" -> listOf("F000$mid.flac", "RS01$mid.flac", "M800$mid.mp3", "M500$mid.mp3", "C400$mid.m4a")
            "high" -> listOf("M800$mid.mp3", "M500$mid.mp3", "C400$mid.m4a")
            "standard" -> listOf("M500$mid.mp3", "C400$mid.m4a")
            else -> listOf("C400$mid.m4a")
        }

        val reqHeaders = LinkedHashMap<String, String>().apply {
            put("Content-Type", "application/json")
            put("Referer", "https://y.qq.com/")
            put("User-Agent", QQ_UA)
            if (asciiCookie.isNotEmpty()) put("Cookie", asciiCookie)
        }

        try {
            val guid = (10_000_000 + (Math.random() * 89_999_999).toInt()).toString()
            val songMidsArr = JSONArray()
            val songTypesArr = JSONArray()
            val filenamesArr = JSONArray()
            for (fn in filenames) {
                songMidsArr.put(mid)
                songTypesArr.put(0)
                filenamesArr.put(fn)
            }
            val body = JSONObject().apply {
                put("comm", JSONObject().apply {
                    put("ct", if (musicKey.isNotEmpty()) 19 else 24)
                    put("cv", 0)
                    put("uin", uin)
                    put("format", "json")
                    if (musicKey.isNotEmpty()) put("authst", musicKey)
                })
                put("req_0", JSONObject().apply {
                    put("module", "vkey.GetVkeyServer")
                    put("method", "CgiGetVkey")
                    put("param", JSONObject().apply {
                        put("guid", guid)
                        put("songmid", songMidsArr)
                        put("songtype", songTypesArr)
                        put("filename", filenamesArr)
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
            )
            if (respText != null) {
                val data = JSONObject(respText).optJSONObject("req_0")?.optJSONObject("data")
                val infos = data?.optJSONArray("midurlinfo")
                var purl = ""
                if (infos != null) {
                    for (i in 0 until infos.length()) {
                        val candidate = infos.optJSONObject(i) ?: continue
                        if (candidate.isTrialStream()) continue
                        val candidatePurl = candidate.optString("purl", "").trim()
                        if (candidatePurl.isNotEmpty()) {
                            purl = candidatePurl
                            break
                        }
                    }
                }
                if (purl.isNotEmpty()) {
                    var host = "https://ws.stream.qqmusic.qq.com/"
                    val sip = data?.optJSONArray("sip")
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
            }
        } catch (_: Exception) {
            // Ignore
        }
        return null
    }

    private fun resolveKuGou(track: NativeQueueTrack, deadlineMs: Long): ResolvedNativeStream? {
        if (isPastDeadline(deadlineMs)) return null
        val hash = track.hash.ifBlank { track.id.removePrefix("kugou:") }.trim()
        if (hash.isEmpty()) return null
        val cookie = NativePlaybackQueueStore.getCookie("kugou")?.trim().orEmpty()

        val pairs = parseCookieMap(cookie)
        val asciiCookie = sanitizeAsciiCookie(pairs)
        try {
            val mobileHeaders = LinkedHashMap<String, String>().apply {
                put("User-Agent", KUGOU_MOBILE_UA)
                if (asciiCookie.isNotEmpty()) put("Cookie", asciiCookie)
            }
            val respText = httpRequest(
                urlStr = "https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${URLEncoder.encode(hash, "UTF-8")}",
                method = "GET",
                headers = mobileHeaders,
            )
            if (respText != null) {
                val json = JSONObject(respText)
                if (json.isTrialStream()) return null
                val rawUrl = json.optString("url", "").ifBlank {
                    json.optJSONArray("backup_url")?.optString(0, "").orEmpty()
                }.trim()
                if (rawUrl.startsWith("http")) {
                    return ResolvedNativeStream(toHttps(rawUrl), mapOf("User-Agent" to QQ_UA, "Referer" to "https://www.kugou.com/"))
                }
            }
        } catch (_: Exception) {
            // Fall through to signed H5 & Android tracker fallback
        }

        val token = pairs["token"].orEmpty().ifBlank { pairs["KG_TOKEN"].orEmpty() }.ifBlank { pairs["Token"].orEmpty() }
        val userid = pairs["userid"].orEmpty().ifBlank { pairs["UserID"].orEmpty() }.ifBlank { pairs["user_id"].orEmpty() }.replace(Regex("\\D"), "")
        val mid = pairs["kg_mid"].orEmpty().ifBlank { pairs["KUGOU_API_MID"].orEmpty() }.ifBlank { "12345678901234567890123456789012" }
        val dfid = pairs["kg_dfid"].orEmpty().ifBlank { pairs["dfid"].orEmpty().ifBlank { "-" } }

        if (token.isNotEmpty() && userid.isNotEmpty()) {
            if (isPastDeadline(deadlineMs)) return null
            try {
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
                val h5Headers = LinkedHashMap<String, String>().apply {
                    put("Referer", "https://www.kugou.com/")
                    put("User-Agent", QQ_UA)
                    if (asciiCookie.isNotEmpty()) put("Cookie", asciiCookie)
                }
                val h5Text = httpRequest(
                    urlStr = "https://wwwapi.kugou.com/play/songinfo?$query",
                    method = "GET",
                    headers = h5Headers,
                )
                if (h5Text != null) {
                    val data = JSONObject(h5Text).optJSONObject("data")
                    if (data?.isTrialStream() == true) return null
                    val rawUrl = data?.optString("play_url", "").orEmpty().ifBlank {
                        data?.optString("play_backup_url", "").orEmpty()
                    }.trim()
                    if (rawUrl.startsWith("http")) {
                        return ResolvedNativeStream(toHttps(rawUrl), mapOf("User-Agent" to QQ_UA, "Referer" to "https://www.kugou.com/"))
                    }
                }
            } catch (_: Exception) {
                // Fall through to tracker cmd=26
            }
        }

        // Mineradio-Kugou tracker.kugou.com cmd=26 fallback
        if (isPastDeadline(deadlineMs)) return null
        try {
            val appid = if (pairs["appid"] == "3116") "3116" else "1005"
            val effectiveUid = userid.ifEmpty { "0" }
            val key = md5Hex("${hash}57ae12eb6890223e355ccfcb74edf70d${appid}${mid}${effectiveUid}")
            val trackerParams = LinkedHashMap<String, String>().apply {
                if (dfid.isNotEmpty() && dfid != "-") put("dfid", dfid)
                put("pid", "2")
                put("mid", mid)
                put("cmd", "26")
                if (token.isNotEmpty()) put("token", token)
                put("hash", hash)
                put("area_code", "1")
                put("behavior", "play")
                put("appid", appid)
                put("vipType", pairs["vip_type"].orEmpty().ifBlank { "0" })
                put("ptype", "1")
                put("userid", effectiveUid)
                put("mtype", "1")
                put("pidversion", "3001")
                put("key", key)
                put("version", "10209")
                put("with_res_tag", "1")
            }
            val qs = trackerParams.entries.joinToString("&") {
                "${it.key}=${URLEncoder.encode(it.value, "UTF-8")}"
            }
            val rawTracker = httpRequest(
                urlStr = "https://gateway.kugou.com/i/v2/?$qs",
                method = "GET",
                headers = mapOf(
                    "x-router" to "tracker.kugou.com",
                    "User-Agent" to "Android511-AndroidPhone-10209-14-0-NetMusic-wifi",
                    "Referer" to "https://www.kugou.com/",
                ),
            )
            if (rawTracker != null) {
                val cleaned = rawTracker
                    .removePrefix("<!--KG_TAG_RES_START-->")
                    .removeSuffix("<!--KG_TAG_RES_END-->")
                    .trim()
                val json = JSONObject(cleaned)
                if (json.isTrialStream()) return null
                val urlArr = json.optJSONArray("url")
                val candidate = (if (urlArr != null && urlArr.length() > 0) urlArr.optString(0, "") else json.optString("url", ""))
                    .ifBlank { json.optString("play_url", "") }
                    .trim()
                if (candidate.startsWith("http")) {
                    return ResolvedNativeStream(toHttps(candidate), mapOf("User-Agent" to QQ_UA, "Referer" to "https://www.kugou.com/"))
                }
            }
        } catch (_: Exception) {
            // ignore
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

    private fun extractCookieUin(pairs: Map<String, String>): String {
        val isWx = pairs["login_type"] == "2"
        val raw = if (isWx) {
            pairs["wxuin"].orEmpty().ifBlank { pairs["uin"].orEmpty() }.ifBlank { pairs["p_uin"].orEmpty() }
        } else {
            pairs["uin"].orEmpty().ifBlank { pairs["qqmusic_uin"].orEmpty() }.ifBlank { pairs["wxuin"].orEmpty() }.ifBlank { pairs["p_uin"].orEmpty() }
        }
        val clean = raw.replace(Regex("^o0*", RegexOption.IGNORE_CASE), "").replace(Regex("\\D"), "").trimStart('0')
        return clean.ifEmpty { "0" }
    }

    private fun extractQqMusicKey(pairs: Map<String, String>): String {
        return pairs["qm_keyst"].orEmpty()
            .ifBlank { pairs["qqmusic_key"].orEmpty() }
            .ifBlank { pairs["music_key"].orEmpty() }
            .ifBlank { pairs["wxskey"].orEmpty() }
            .ifBlank { pairs["p_skey"].orEmpty() }
            .ifBlank { pairs["skey"].orEmpty() }
            .ifBlank { pairs["psrf_qqaccess_token"].orEmpty() }
    }

    private fun sanitizeAsciiCookie(pairs: Map<String, String>): String {
        return pairs.entries
            .filter { it.key.isNotBlank() && it.value.isNotBlank() }
            .joinToString("; ") { (k, v) ->
                val safeV = if (v.all { ch -> ch.code in 0x20..0x7E }) v else URLEncoder.encode(v, "UTF-8")
                "$k=$safeV"
            }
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
