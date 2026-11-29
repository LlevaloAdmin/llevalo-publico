package com.llevalo.app;

import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {
    private static final String OFFLINE_ASSET_URL = "file:///android_asset/public/offline.html";
    private static final String CLAVE_PREFERENCIA_TEMA = "theme_preference";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        aplicarColorBarraNavegacion(modoOscuroPreferido());
        aplicarEscalaDeTexto();
        WebView webView = getBridge().getWebView();
        webView.setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return manejarNavegacion(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, String url) {
                return manejarNavegacion(Uri.parse(url));
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    mostrarPantallaOffline(view, request.getUrl());
                    return;
                }
                super.onReceivedError(view, request, error);
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request.isForMainFrame()) {
                    mostrarPantallaOffline(view, request.getUrl());
                    return;
                }
                super.onReceivedHttpError(view, request, errorResponse);
            }
        });
        if (!hayInternetValidado()) {
            String offlineUrl = crearUrlOffline();
            webView.stopLoading();
            webView.loadUrl(offlineUrl);
        } else {
            abrirAccionNotificacion(getIntent());
            abrirContenidoCompartido(getIntent());
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        abrirAccionNotificacion(intent);
        abrirContenidoCompartido(intent);
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        aplicarColorBarraNavegacion(modoOscuroPreferido());
        aplicarEscalaDeTexto();
    }

    private void aplicarEscalaDeTexto() {
        if (getBridge() != null && getBridge().getWebView() != null) {
            float escalaTexto = getResources().getConfiguration().fontScale;
            getBridge().getWebView().getSettings().setTextZoom(Math.round(escalaTexto * 100));
        }
    }

    private boolean manejarNavegacion(Uri uri) {
        if ("llevalo".equals(uri.getScheme()) && "maps".equals(uri.getHost())) {
            String sharedText = uri.getQueryParameter("text");
            if (sharedText != null && !sharedText.isEmpty()) {
                abrirTextoCompartido(sharedText);
            }
            return true;
        }
        if ("llevalo".equals(uri.getScheme()) && "exit".equals(uri.getHost())) {
            finish();
            return true;
        }
        if ("llevalo".equals(uri.getScheme()) && "location-settings".equals(uri.getHost())) {
            Intent settings = "services".equals(uri.getLastPathSegment())
                ? new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
                : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
                    .setData(Uri.fromParts("package", getPackageName(), null));
            startActivity(settings);
            return true;
        }
        if ("llevalo".equals(uri.getScheme()) && "theme".equals(uri.getHost())) {
            String preference = uri.getLastPathSegment();
            if ("system".equals(preference) || "dark".equals(preference) || "light".equals(preference)) {
                getPreferences(Context.MODE_PRIVATE)
                    .edit()
                    .putString(CLAVE_PREFERENCIA_TEMA, preference)
                    .apply();
                aplicarColorBarraNavegacion(modoOscuroPreferido());
            }
            return true;
        }
        return getBridge().launchIntent(uri);
    }

    private void abrirContenidoCompartido(Intent intent) {
        if (intent == null) return;
        if (Intent.ACTION_SEND.equals(intent.getAction())
            && "text/plain".equals(intent.getType())) {
            CharSequence sharedText = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            if (sharedText != null) abrirTextoCompartido(sharedText.toString());
        }

        Uri data = intent.getData();
        if (data != null && "llevalo".equals(data.getScheme()) && "maps".equals(data.getHost())) {
            String sharedText = data.getQueryParameter("text");
            if (sharedText != null && !sharedText.isEmpty()) abrirTextoCompartido(sharedText);
        }
    }

    private void abrirTextoCompartido(String sharedText) {
        Uri appUrl = Uri.parse("https://llevalo.vercel.app/")
            .buildUpon()
            .appendQueryParameter("shareText", sharedText)
            .build();
        getBridge().getWebView().post(() ->
            getBridge().getWebView().loadUrl(appUrl.toString()));
    }

    private void abrirAccionNotificacion(Intent intent) {
        if (intent == null || !intent.hasExtra("notificationAction")) return;
        String action = intent.getStringExtra("notificationAction");
        int orderId = intent.getIntExtra("orderId", 0);
        if (orderId < 1 || (!"apply".equals(action) && !"open".equals(action) && !"admin-payment".equals(action))) return;

        Uri url = Uri.parse("https://llevalo.vercel.app/")
            .buildUpon()
            .appendQueryParameter("notificationAction", action)
            .appendQueryParameter("orderId", String.valueOf(orderId))
            .build();
        getBridge().getWebView().post(() -> getBridge().getWebView().loadUrl(url.toString()));
        intent.removeExtra("notificationAction");
        intent.removeExtra("orderId");
    }

    private void mostrarPantallaOffline(WebView view, Uri failedUrl) {
        if (failedUrl.toString().startsWith(OFFLINE_ASSET_URL)) return;

        String offlineUrl = crearUrlOffline();
        view.stopLoading();
        view.loadUrl(offlineUrl);
    }

    private String crearUrlOffline() {
        boolean darkMode = modoOscuroPreferido();
        return Uri.parse(OFFLINE_ASSET_URL)
            .buildUpon()
            .appendQueryParameter("theme", darkMode ? "dark" : "light")
            .build()
            .toString();
    }

    private void aplicarColorBarraNavegacion(boolean darkMode) {
        Window window = getWindow();
        int systemBarColor = Color.parseColor(darkMode ? "#17212b" : "#fdfbf7");
        window.setStatusBarColor(systemBarColor);
        window.setNavigationBarColor(systemBarColor);

        View decorView = window.getDecorView();
        int systemUiVisibility = decorView.getSystemUiVisibility();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            if (darkMode) {
                systemUiVisibility &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            } else {
                systemUiVisibility |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (darkMode) {
                systemUiVisibility &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            } else {
                systemUiVisibility |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
        }
        decorView.setSystemUiVisibility(systemUiVisibility);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }
    }

    private boolean modoOscuroPreferido() {
        String preference = getPreferences(Context.MODE_PRIVATE)
            .getString(CLAVE_PREFERENCIA_TEMA, "system");
        if ("dark".equals(preference)) return true;
        if ("light".equals(preference)) return false;
        return modoOscuroDelDispositivo();
    }

    private boolean modoOscuroDelDispositivo() {
        int nightMode = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        return nightMode == Configuration.UI_MODE_NIGHT_YES;
    }

    private boolean hayInternetValidado() {
        ConnectivityManager connectivityManager =
            (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (connectivityManager == null) return false;

        Network network = connectivityManager.getActiveNetwork();
        NetworkCapabilities capabilities = network == null
            ? null
            : connectivityManager.getNetworkCapabilities(network);
        return capabilities != null
            && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
    }
}
