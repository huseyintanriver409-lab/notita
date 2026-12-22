package io.github.huseyintanriver409lab.notita;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.IntentSenderRequest;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.identity.AuthorizationClient;
import com.google.android.gms.auth.api.identity.AuthorizationRequest;
import com.google.android.gms.auth.api.identity.AuthorizationResult;
import com.google.android.gms.auth.api.identity.ClearTokenRequest;
import com.google.android.gms.auth.api.identity.Identity;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.common.api.Scope;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/** Notita'nın web tarafında karşılığı olmayan işleri: paylaşım, dosya kaydı, yazdırma, tema ve Google izni. */
@CapacitorPlugin(name = "Notita")
public class NotitaPlugin extends Plugin {

    static final String DARK = "#111413";
    private static final String PAPER = "#EDE3D0";
    private static final String DRIVE = "https://www.googleapis.com/auth/drive.appdata";
    static volatile boolean pageReady;

    private JSObject shared;
    private PluginCall authCall;
    private ActivityResultLauncher<IntentSenderRequest> consent;

    @Override
    public void load() {
        consent = bridge.registerForActivityResult(new ActivityResultContracts.StartIntentSenderForResult(), result -> {
            PluginCall call = authCall;
            authCall = null;
            if (call == null) return;
            if (result.getResultCode() != Activity.RESULT_OK) {
                call.reject("İzin verilmedi", "auth");
                return;
            }
            try {
                finishAuth(call, auth().getAuthorizationResultFromIntent(result.getData()));
            } catch (ApiException error) {
                rejectAuth(call, error);
            }
        });
        // Son kullanılanlardan yeniden açılan uygulama eski paylaşımı ikinci kez almaz.
        Intent intent = getActivity().getIntent();
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0) readShare(intent);
    }

    static boolean savedDark(Context context) {
        return context.getSharedPreferences("notita", Context.MODE_PRIVATE).getBoolean("dark", false);
    }

    // ---- Paylaşım

    private boolean readShare(Intent intent) {
        if (!Intent.ACTION_SEND.equals(intent.getAction())) return false;
        CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String title = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        // Ekran yeniden kurulursa aynı metin bir daha okunmasın.
        getActivity().setIntent(new Intent(Intent.ACTION_MAIN).setClass(getContext(), MainActivity.class));
        if (text == null && title == null) return false;
        shared = new JSObject();
        shared.put("title", title == null ? "" : title);
        shared.put("text", text == null ? "" : text.toString());
        return true;
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (readShare(intent)) notifyListeners("share", new JSObject(), true);
    }

    @PluginMethod
    public void takeShare(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            JSObject value = shared == null ? new JSObject() : shared;
            shared = null;
            call.resolve(value);
        });
    }

    // ---- Dosya, yazdırma, tema

    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name");
        String text = call.getString("text");
        if (name == null || text == null) {
            call.reject("Eksik dosya");
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, name);
        values.put(MediaStore.Downloads.MIME_TYPE, call.getString("type", "application/octet-stream"));
        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri file = null;
        try {
            file = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
            if (file == null) throw new IOException("Dosya açılamadı");
            try (OutputStream out = resolver.openOutputStream(file)) {
                if (out == null) throw new IOException("Dosya açılamadı");
                out.write(text.getBytes(StandardCharsets.UTF_8));
            }
            values.clear();
            values.put(MediaStore.Downloads.IS_PENDING, 0);
            resolver.update(file, values, null, null);
            call.resolve();
        } catch (IOException | RuntimeException error) {
            if (file != null) resolver.delete(file, null, null);
            call.reject("Dosya kaydedilemedi", error);
        }
    }

    @PluginMethod
    public void print(PluginCall call) {
        getBridge().executeOnMainThread(() -> {
            WebView view = getBridge().getWebView();
            PrintManager manager = (PrintManager) getActivity().getSystemService(Context.PRINT_SERVICE);
            manager.print("Notita", view.createPrintDocumentAdapter("Notita"), new PrintAttributes.Builder().build());
            call.resolve();
        });
    }

    @PluginMethod
    public void setTheme(PluginCall call) {
        boolean dark = Boolean.TRUE.equals(call.getBoolean("dark", false));
        getContext().getSharedPreferences("notita", Context.MODE_PRIVATE).edit().putBoolean("dark", dark).apply();
        getBridge().executeOnMainThread(() -> {
            int color = Color.parseColor(dark ? DARK : PAPER);
            getBridge().getWebView().setBackgroundColor(color);
            getActivity().getWindow().getDecorView().setBackgroundColor(color);
            pageReady = true;
            call.resolve();
        });
    }

    // ---- Google Drive izni (yalnız gizli uygulama klasörü)

    private AuthorizationClient auth() {
        return Identity.getAuthorizationClient(getActivity());
    }

    @PluginMethod
    public void authorize(PluginCall call) {
        String stale = call.getString("stale");
        if (stale == null) {
            requestAuth(call);
            return;
        }
        // Süresi dolan anahtar telefonun önbelleğinden de silinir, yoksa aynısı geri gelir.
        auth().clearToken(ClearTokenRequest.builder().setToken(stale).build()).addOnCompleteListener(done -> requestAuth(call));
    }

    private void requestAuth(PluginCall call) {
        boolean interactive = Boolean.TRUE.equals(call.getBoolean("interactive", false));
        AuthorizationRequest request = AuthorizationRequest.builder().setRequestedScopes(List.of(new Scope(DRIVE))).build();
        auth()
            .authorize(request)
            .addOnSuccessListener(result -> {
                if (!result.hasResolution()) {
                    finishAuth(call, result);
                } else if (interactive && authCall == null && result.getPendingIntent() != null) {
                    authCall = call;
                    consent.launch(new IntentSenderRequest.Builder(result.getPendingIntent().getIntentSender()).build());
                } else {
                    call.reject("İzin gerekiyor", "auth");
                }
            })
            .addOnFailureListener(error -> rejectAuth(call, error));
    }

    private void finishAuth(PluginCall call, AuthorizationResult result) {
        if (result.getAccessToken() == null || !result.getGrantedScopes().contains(DRIVE)) {
            call.reject("İzin verilmedi", "auth");
            return;
        }
        JSObject value = new JSObject();
        value.put("token", result.getAccessToken());
        call.resolve(value);
    }

    private void rejectAuth(PluginCall call, Exception error) {
        int status = error instanceof ApiException api ? api.getStatusCode() : 0;
        boolean offline = status == CommonStatusCodes.NETWORK_ERROR;
        call.reject("Google girişi olmadı (" + status + ")", offline ? "offline" : "auth", error);
    }
}
