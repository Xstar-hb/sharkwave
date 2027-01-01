package com.sonra.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KuGouVerificationTest {
    @Test fun keepsOnlyTheProviderChallengeInTheDialog() {
        assertTrue(isVerificationPage("https://h5.kugou.com/apps/verify/dist/#/index/example"))
        assertTrue(isVerificationPage("https://h5.kugou.com:443/apps/verify/dist/index.html"))
        assertFalse(isVerificationPage("https://a.app.qq.com/o/simple.jsp"))
        assertFalse(isVerificationPage("https://h5.kugou.com/apps/verify/../download/"))
        assertFalse(isVerificationPage("https://h5.kugou.com/apps/verify-pkg/"))
        assertFalse(isVerificationPage("http://h5.kugou.com/apps/verify/"))
        assertFalse(isVerificationPage("invalid url"))
    }
}
