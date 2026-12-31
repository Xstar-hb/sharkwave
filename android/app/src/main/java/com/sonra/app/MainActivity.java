package com.sonra.app;

import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.Display;
import android.view.Window;
import android.view.WindowManager;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(VinylAudioPlugin.class);
        registerPlugin(LocalAudioPlugin.class);
        registerPlugin(AppUpdaterPlugin.class);
        super.onCreate(savedInstanceState);
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        configureWebViewForMedia();
        applyImmersiveFullscreen();
        applyHighRefreshRate();
        handleAuthCallbackIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleAuthCallbackIntent(intent);
    }

    private void handleAuthCallbackIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        Uri data = intent.getData();
        if (data != null && "sharkwaveqq".equalsIgnoreCase(data.getScheme())) {
            VinylAudioPlugin.dispatchExternalAuthCallback(data);
        }
    }

    private void configureWebViewForMedia() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
                getBridge().getWebView().setBackgroundColor(Color.BLACK);
            }
        } catch (Throwable ignored) {
            // Gracefully ignore if WebView settings are unavailable
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().triggerWindowJSEvent("sharkwave:resume");
        }
        setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE);
        applyHighRefreshRate();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            applyImmersiveFullscreen();
            applyHighRefreshRate();
        }
    }

    private void applyHighRefreshRate() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        try {
            Display display = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? getDisplay()
                : getWindowManager().getDefaultDisplay();
            if (display == null) {
                return;
            }
            Display.Mode currentMode = display.getMode();
            Display.Mode[] modes = display.getSupportedModes();
            Display.Mode bestMode = currentMode;

            for (Display.Mode mode : modes) {
                boolean sameResolution =
                    mode.getPhysicalWidth() == currentMode.getPhysicalWidth() &&
                    mode.getPhysicalHeight() == currentMode.getPhysicalHeight();
                if (sameResolution && mode.getRefreshRate() > bestMode.getRefreshRate()) {
                    bestMode = mode;
                }
            }

            WindowManager.LayoutParams lp = window.getAttributes();
            boolean changed = false;
            if (lp.preferredDisplayModeId != bestMode.getModeId()) {
                lp.preferredDisplayModeId = bestMode.getModeId();
                changed = true;
            }
            if (Math.abs(lp.preferredRefreshRate - bestMode.getRefreshRate()) > 0.5f) {
                lp.preferredRefreshRate = bestMode.getRefreshRate();
                changed = true;
            }
            if (changed) {
                window.setAttributes(lp);
            }

            if (Build.VERSION.SDK_INT >= 35) {
                try {
                    Window.class
                        .getMethod("setFrameRateBoostOnTouchEnabled", boolean.class)
                        .invoke(window, true);
                } catch (Throwable ignored) {
                    // API 35+ optional touch refresh-rate boost
                }
            }
        } catch (Throwable ignored) {
            // Gracefully fall back if a device ROM restricts display mode switching
        }
    }

    private void applyImmersiveFullscreen() {
        Window window = getWindow();
        if (window == null) {
            return;
        }
        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        WindowInsetsControllerCompat controller =
            WindowCompat.getInsetsController(window, window.getDecorView());
        if (controller != null) {
            controller.setSystemBarsBehavior(
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            );
            controller.hide(WindowInsetsCompat.Type.systemBars());
        }
    }
}
