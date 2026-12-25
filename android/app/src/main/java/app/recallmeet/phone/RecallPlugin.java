package app.recallmeet.phone;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.core.content.ContextCompat;
import androidx.core.content.IntentCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** The three things a page cannot do on Android: the Keystore, recording with the screen off, and "Share to". */
@CapacitorPlugin(name = "Recall")
public class RecallPlugin extends Plugin {

    private static final String KEY = "recallmeet";
    private static final int IV = 12;
    private Intent shared;

    @Override
    public void load() {
        keep(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        if (keep(intent)) notifyListeners("shared", new JSObject());
    }

    private boolean keep(Intent intent) {
        // Opened again from the list of recent apps: the same share is not taken twice.
        // ACTION_VIEW is only our own address, with which the Google sign-in comes back.
        if (intent == null || !(Intent.ACTION_SEND.equals(intent.getAction()) || Intent.ACTION_VIEW.equals(intent.getAction())) || (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return false;
        shared = intent;
        return true;
    }

    private SecretKey key() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey old = (SecretKey) store.getKey(KEY, null);
        if (old != null) return old;
        KeyGenerator make = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        make.init(
            new KeyGenParameterSpec.Builder(KEY, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        return make.generateKey();
    }

    @PluginMethod
    public void lock(PluginCall call) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, key());
            byte[] body = c.doFinal(Base64.decode(call.getString("data", ""), Base64.NO_WRAP));
            byte[] all = new byte[IV + body.length];
            System.arraycopy(c.getIV(), 0, all, 0, IV);
            System.arraycopy(body, 0, all, IV, body.length);
            call.resolve(new JSObject().put("data", Base64.encodeToString(all, Base64.NO_WRAP)));
        } catch (Exception e) {
            call.reject("The phone could not lock the key");
        }
    }

    @PluginMethod
    public void unlock(PluginCall call) {
        try {
            byte[] all = Base64.decode(call.getString("data", ""), Base64.NO_WRAP);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, all, 0, IV));
            call.resolve(new JSObject().put("data", Base64.encodeToString(c.doFinal(all, IV, all.length - IV), Base64.NO_WRAP)));
        } catch (Exception e) {
            call.reject("The phone could not open the key");
        }
    }

    @PluginMethod
    public void startRecording(PluginCall call) {
        try {
            ContextCompat.startForegroundService(getContext(), new Intent(getContext(), RecordingService.class));
            call.resolve();
        } catch (Exception e) {
            call.reject("Android did not allow recording in the background");
        }
    }

    @PluginMethod
    public void stopRecording(PluginCall call) {
        getContext().stopService(new Intent(getContext(), RecordingService.class));
        call.resolve();
    }

    @PluginMethod
    public void takeShared(PluginCall call) {
        Intent intent = shared;
        shared = null;
        JSObject out = new JSObject();
        if (intent == null) {
            call.resolve(out);
            return;
        }
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            out.put("text", intent.getDataString());
            call.resolve(out);
            return;
        }
        Uri from = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
        if (from == null) {
            out.put("text", intent.getStringExtra(Intent.EXTRA_TEXT));
            call.resolve(out);
            return;
        }
        // Another app must not make us read our own private files.
        if (!"content".equals(from.getScheme()) || String.valueOf(from.getAuthority()).startsWith(getContext().getPackageName())) {
            call.reject("This file cannot be read");
            return;
        }
        getBridge().execute(() -> {
            // One copy at a time, in the cache, replaced by the next share.
            File copy = new File(getContext().getCacheDir(), "shared");
            try (InputStream in = getContext().getContentResolver().openInputStream(from); OutputStream to = new FileOutputStream(copy)) {
                byte[] part = new byte[1 << 16];
                for (int n; (n = in.read(part)) > 0; ) to.write(part, 0, n);
                out.put("path", copy.getAbsolutePath());
                out.put("name", name(from));
                out.put("type", intent.getType());
                call.resolve(out);
            } catch (Exception e) {
                call.reject("This file cannot be read");
            }
        });
    }

    private String name(Uri from) {
        try (Cursor c = getContext().getContentResolver().query(from, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst()) return c.getString(0);
        } catch (Exception e) {
            // Falls through.
        }
        return "Shared file";
    }
}
