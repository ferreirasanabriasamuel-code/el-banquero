package com.elbanquero;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.Build;
import android.view.View;
import android.view.WindowInsets;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;

import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.WebViewClientCompat;

/**
 * El Banquero · versión definitiva.
 *
 * Carga el juego web completo (la raíz del repo: index.html + css/ js/
 * img/ fonts/ sfx/) embebido en los assets del APK a través de
 * WebViewAssetLoader, que sirve los archivos bajo el origen seguro
 * https://appassets.androidplatform.net — así el juego funciona
 * exactamente igual que en un navegador: WebGL2, localStorage, audio,
 * y el modo online por código de sala (Supabase) con internet.
 * Sin trial.js ni límite de rondas impuesto.
 */
public class MainActivity extends Activity {

    private static final String START_URL =
            "https://appassets.androidplatform.net/assets/www/index.html";

    private WebView webView;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        webView.setBackgroundColor(0xFF1A2436); // mismo fondo que el juego
        setContentView(webView);

        // Mantiene inmóvil el tablero (adjustNothing) y comunica a la web
        // la altura real del teclado para que sólo el panel de chat se eleve.
        final View decor = getWindow().getDecorView();
        decor.setOnApplyWindowInsetsListener((view, insets) -> {
            int imeBottom = 0;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                imeBottom = insets.getInsets(WindowInsets.Type.ime()).bottom;
            }
            final float density = getResources().getDisplayMetrics().density;
            final int keyboardHeightDp = Math.round(imeBottom / density);
            if (webView != null) {
                webView.post(() -> webView.evaluateJavascript(
                        "window.Chat && window.Chat.setKeyboardInset(" + keyboardHeightDp + ")",
                        null
                ));
            }
            return insets;
        });
        decor.requestApplyInsets();

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        /* letras a su tamaño real: sin esto el WebView hereda la escala de
           fuente del SISTEMA de Android y el juego se ve con letras enormes */
        s.setTextZoom(100);

        final WebViewAssetLoader loader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClientCompat() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view,
                                                              WebResourceRequest request) {
                return loader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String scheme = url.getScheme() == null ? "" : url.getScheme();
                if ("https".equals(scheme) && "appassets.androidplatform.net".equals(url.getHost())) {
                    return false; // navega dentro del juego
                }
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    // enlaces externos (p. ej. GitHub) abren fuera de la app
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, url));
                    } catch (Exception ignored) {
                    }
                    return true;
                }
                return false;
            }
        });

        // WebChromeClient para alert()/confirm()/prompt() y consola de depuración
        webView.setWebChromeClient(new WebChromeClient());

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(START_URL);
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (webView != null) {
            webView.saveState(outState);
        }
    }

    /* pausar/reanudar el motor de la WebView con la Activity: sin esto los
       timers y el audio de la página seguían corriendo en segundo plano
       (batería) y la app podía volver en un estado raro */
    @Override
    protected void onPause() {
        super.onPause();
        if (webView != null) {
            webView.onPause();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) {
            webView.onResume();
        }
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }
}
