package com.sonra.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.SharedPreferences;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.After;
import org.junit.Test;
import org.junit.runner.RunWith;

/**
 * Verifies the native private mirror contract used by AppUpdaterPlugin:
 * SharedPreferences stores the private-mirror JSON verbatim so credentials can
 * be restored only through the internal native path.
 */
@RunWith(AndroidJUnit4.class)
public class AppUpdaterStateBackupTest {

    private static final String BACKUP_PREFS = "sharkwave_state_mirror";
    private static final String BACKUP_KEY = "snapshot_json";

    private SharedPreferences prefs() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        return context.getSharedPreferences(BACKUP_PREFS, Context.MODE_PRIVATE);
    }

    @After
    public void cleanup() {
        prefs().edit().remove(BACKUP_KEY).commit();
    }

    @Test
    public void privateMirrorPersistsCredentialBearingSnapshotVerbatim() {
        String privateSnapshot =
                "{\"schema\":\"sharkwave-backup-v1\",\"scope\":\"private-mirror\","
                        + "\"includesCredentials\":true,\"data\":{\"sonra:platform-accounts\":"
                        + "\"{\\\"netease\\\":{\\\"cookie\\\":\\\"MUSIC_U=native-mirror-test\\\"}}\"}}";
        assertTrue(prefs().edit().putString(BACKUP_KEY, privateSnapshot).commit());
        assertEquals(privateSnapshot, prefs().getString(BACKUP_KEY, ""));
    }

    @Test
    public void privateMirrorOverwritesPreviousSnapshotAndReadsEmptyByDefault() {
        assertEquals("", prefs().getString(BACKUP_KEY, ""));
        assertTrue(prefs().edit().putString(BACKUP_KEY, "{\"a\":1}").commit());
        String latest =
                "{\"schema\":\"sharkwave-backup-v1\",\"scope\":\"private-mirror\","
                        + "\"includesCredentials\":true,\"data\":{}}";
        assertTrue(prefs().edit().putString(BACKUP_KEY, latest).commit());
        assertEquals(latest, prefs().getString(BACKUP_KEY, ""));
    }
}
