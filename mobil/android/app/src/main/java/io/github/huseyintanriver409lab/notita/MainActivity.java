package io.github.huseyintanriver409lab.notita;

import android.graphics.Color;
import android.os.Bundle;
import android.os.SystemClock;
import androidx.core.splashscreen.SplashScreen;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        SplashScreen splash = SplashScreen.installSplashScreen(this);
        // Açılış ekranı ilk çizime kadar durur; beklenmedik bir hatada en çok 3 saniye.
        NotitaPlugin.pageReady = false;
        long deadline = SystemClock.uptimeMillis() + 3000;
        splash.setKeepOnScreenCondition(() -> !NotitaPlugin.pageReady && SystemClock.uptimeMillis() < deadline);
        registerPlugin(NotitaPlugin.class);
        super.onCreate(savedInstanceState);
        if (NotitaPlugin.savedDark(this)) getBridge().getWebView().setBackgroundColor(Color.parseColor(NotitaPlugin.DARK));
    }
}
