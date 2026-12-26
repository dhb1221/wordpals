package com.wordpals.app;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.speech.tts.TextToSpeech;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.util.Locale;

/**
 * 词汇豹豹的 WebView 外壳。
 *
 * 页面资源位于 assets/www，入口是 file:///android_asset/www/index.html。
 * 通过 {@code window.AndroidTTS.speak(text)} 向网页暴露英文朗读能力。
 */
public class MainActivity extends Activity {
    private static final String TAG = "WordPals";
    private static final String START_URL = "file:///android_asset/www/index.html";
    private static final int MAX_SPEECH_CHARS = 4000;

    private WebView webView;
    private TextToSpeech tts;
    private volatile boolean ttsReady;
    private boolean ttsUnavailable;
    private String pendingSpeech;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @SuppressWarnings("deprecation")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN,
                WindowManager.LayoutParams.FLAG_FULLSCREEN);
        // 单词游戏通常由用户直接操作，保持屏幕常亮。
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        webView = new WebView(this);
        webView.setBackgroundColor(Color.BLACK);
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        configureWebView(webView);
        webView.setWebViewClient(new GameWebViewClient());
        webView.setWebChromeClient(new WebChromeClient());
        webView.addJavascriptInterface(new TtsBridge(), "AndroidTTS");
        setContentView(webView);
        webView.loadUrl(START_URL);
        hideSystemUi();
    }

    @SuppressWarnings("deprecation")
    private void configureWebView(WebView view) {
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(false);
        // 游戏打包在 assets 里，没有不可信页面；允许 file:// 页面读取本地资源。
        settings.setAllowFileAccessFromFileURLs(true);
        settings.setAllowUniversalAccessFromFileURLs(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setSupportMultipleWindows(false);
        settings.setUseWideViewPort(true);
        settings.setLoadWithOverviewMode(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        // 允许游戏音效/语音在用户未直接点击时播报。
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);

        boolean debuggable = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        if (debuggable) {
            WebView.setWebContentsDebuggingEnabled(true);
        }
    }

    private final class GameWebViewClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (uri == null) {
                return false;
            }
            String scheme = uri.getScheme();
            if (scheme == null) {
                return false;
            }
            switch (scheme) {
                case "file":
                case "about":
                case "blob":
                case "data":
                case "javascript":
                    return false;
                case "http":
                case "https":
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (ActivityNotFoundException e) {
                        Log.w(TAG, "No app can open " + uri, e);
                    }
                    return true;
                default:
                    return true;
            }
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request,
                                    WebResourceError error) {
            if (request != null && request.isForMainFrame()) {
                Log.e(TAG, "WebView load error " + error.getErrorCode()
                        + ": " + error.getDescription());
            }
        }
    }

    /**
     * 暴露给网页的桥：window.AndroidTTS.speak(text) / stop() / isReady()。
     * 所有方法都在 WebView 的 JavaBridge 线程被调用，统一转回主线程处理 TTS。
     */
    private final class TtsBridge {
        @JavascriptInterface
        public void speak(String text) {
            if (text == null) {
                return;
            }
            String cleaned = text.replace('\u0000', ' ').trim();
            if (cleaned.isEmpty()) {
                return;
            }
            final String limited = cleaned.length() > MAX_SPEECH_CHARS
                    ? cleaned.substring(0, MAX_SPEECH_CHARS) : cleaned;
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    speakOnMain(limited);
                }
            });
        }

        @JavascriptInterface
        public void stop() {
            mainHandler.post(new Runnable() {
                @Override
                public void run() {
                    stopSpeechOnMain();
                }
            });
        }

        @JavascriptInterface
        public boolean isReady() {
            return ttsReady;
        }
    }

    private void speakOnMain(String text) {
        if (ttsUnavailable || isFinishing() || isDestroyed()) {
            return;
        }
        if (tts == null) {
            pendingSpeech = text;
            initializeTts();
            return;
        }
        if (ttsReady) {
            speakNow(text);
        } else {
            pendingSpeech = text;
        }
    }

    private void initializeTts() {
        try {
            tts = new TextToSpeech(getApplicationContext(),
                    new TextToSpeech.OnInitListener() {
                        @Override
                        public void onInit(final int status) {
                            mainHandler.post(new Runnable() {
                                @Override
                                public void run() {
                                    onTtsInit(status);
                                }
                            });
                        }
                    });
        } catch (RuntimeException e) {
            ttsUnavailable = true;
            pendingSpeech = null;
            Log.w(TAG, "TextToSpeech 初始化异常", e);
        }
    }

    private void onTtsInit(int status) {
        if (status != TextToSpeech.SUCCESS || tts == null) {
            markTtsUnavailable("TextToSpeech 初始化失败，status=" + status);
            return;
        }
        int result = tts.setLanguage(Locale.US);
        if (result == TextToSpeech.LANG_MISSING_DATA
                || result == TextToSpeech.LANG_NOT_SUPPORTED) {
            int fallback = tts.setLanguage(Locale.ENGLISH);
            if (fallback == TextToSpeech.LANG_MISSING_DATA
                    || fallback == TextToSpeech.LANG_NOT_SUPPORTED) {
                Log.w(TAG, "未找到英语语音包，仍尝试使用系统默认语音");
            }
        }
        ttsReady = true;
        String pending = pendingSpeech;
        pendingSpeech = null;
        if (pending != null) {
            speakNow(pending);
        }
    }

    private void markTtsUnavailable(String reason) {
        ttsUnavailable = true;
        ttsReady = false;
        pendingSpeech = null;
        if (tts != null) {
            try {
                tts.shutdown();
            } catch (RuntimeException ignored) {
                // 初始化失败后释放资源即可，不影响网页继续运行。
            }
            tts = null;
        }
        Log.w(TAG, reason);
    }

    private void speakNow(String text) {
        if (!ttsReady || tts == null) {
            return;
        }
        try {
            // 新的朗读会打断上一次朗读，适合点击单词立即发音的场景。
            tts.speak(text, TextToSpeech.QUEUE_FLUSH, null,
                    "wordpals-" + SystemClock.uptimeMillis());
        } catch (RuntimeException e) {
            Log.w(TAG, "TextToSpeech.speak 异常", e);
        }
    }

    private void stopSpeechOnMain() {
        pendingSpeech = null;
        if (tts != null && ttsReady) {
            try {
                tts.stop();
            } catch (RuntimeException e) {
                Log.w(TAG, "TextToSpeech.stop 异常", e);
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void hideSystemUi() {
        View decorView = getWindow().getDecorView();
        decorView.setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_FULLSCREEN);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
            webView.evaluateJavascript("window.WPAppResume && window.WPAppResume();", null);
        }
        hideSystemUi();
    }

    @Override
    protected void onPause() {
        if (webView != null) {
            webView.evaluateJavascript("window.WPAppPause && window.WPAppPause();", null);
            webView.onPause();
        }
        stopSpeechOnMain();
        super.onPause();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            hideSystemUi();
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        pendingSpeech = null;
        mainHandler.removeCallbacksAndMessages(null);
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (RuntimeException ignored) {
                // 退出时忽略 TTS 释放异常。
            }
            tts = null;
        }
        ttsReady = false;
        ttsUnavailable = true;
        if (webView != null) {
            Object parent = webView.getParent();
            if (parent instanceof ViewGroup) {
                ((ViewGroup) parent).removeView(webView);
            }
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
