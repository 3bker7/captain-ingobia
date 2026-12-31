package com.captainingobia.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Keystore-backed storage for the Android refresh token.
 *
 * The value is encrypted with an AES-256-GCM key that never leaves the
 * Android Keystore; only the ciphertext (IV + payload, Base64) lands in
 * app-private SharedPreferences. This protects the credential at rest
 * (backup/transfer exclusion is separate, in the manifest rules). It is
 * not XSS-proof: get() returns the plaintext to JavaScript, which holds
 * it in state and sends it in the refresh request body, so a script
 * running in the WebView could still read it. The key is also not bound
 * to user authentication / lock screen. Moving the refresh call itself
 * into native code is the recorded follow-up
 * (docs/security-audit-2026-12-31/android.md).
 */
@CapacitorPlugin(name = "SecureSession")
public class SecureSessionPlugin extends Plugin {

    private static final String PREFS = "ingobia_secure_session";
    private static final String KEY_ALIAS = "ingobia_session_key";
    private static final String TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_TAG_BITS = 128;
    private static final int GCM_IV_BYTES = 12;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private SecretKey secretKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        if (keyStore.containsAlias(KEY_ALIAS)) {
            return (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        }
        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(
                KEY_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build());
        return generator.generateKey();
    }

    private String encrypt(String plain) throws Exception {
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, secretKey());
        byte[] iv = cipher.getIV();
        byte[] payload = cipher.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[iv.length + payload.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(payload, 0, combined, iv.length, payload.length);
        return Base64.encodeToString(combined, Base64.NO_WRAP);
    }

    private String decrypt(String encoded) throws Exception {
        byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
        byte[] iv = new byte[GCM_IV_BYTES];
        System.arraycopy(combined, 0, iv, 0, GCM_IV_BYTES);
        Cipher cipher = Cipher.getInstance(TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, secretKey(), new GCMParameterSpec(GCM_TAG_BITS, iv));
        byte[] plain = cipher.doFinal(combined, GCM_IV_BYTES, combined.length - GCM_IV_BYTES);
        return new String(plain, StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void get(PluginCall call) {
        String key = call.getString("key");
        JSObject result = new JSObject();
        String stored = key == null ? null : prefs().getString(key, null);
        if (stored == null) {
            result.put("value", "");
            call.resolve(result);
            return;
        }
        try {
            result.put("value", decrypt(stored));
            call.resolve(result);
        } catch (Exception error) {
            // Corrupt entry or a Keystore key invalidated by a lock-screen
            // change: drop it synchronously and report empty so the app
            // falls back to a fresh sign-in instead of looping on an
            // unreadable token. If even the cleanup cannot be written,
            // reject instead of pretending the entry is gone; the JS side
            // treats a failed get as empty either way.
            if (!prefs().edit().remove(key).commit()) {
                call.reject("secure store cleanup failed");
                return;
            }
            result.put("value", "");
            call.resolve(result);
        }
    }

    @PluginMethod
    public void set(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        if (key == null || value == null) {
            call.reject("key and value are required");
            return;
        }
        try {
            // commit() writes synchronously and reports whether the value
            // actually reached disk. apply() would resolve immediately and
            // could lose a rotated refresh token if the app is killed
            // before the async write lands, leaving the revoked old token
            // in place. Resolve only after the write is confirmed.
            if (!prefs().edit().putString(key, encrypt(value)).commit()) {
                call.reject("secure store write failed");
                return;
            }
            call.resolve();
        } catch (Exception error) {
            call.reject("secure store write failed");
        }
    }

    @PluginMethod
    public void remove(PluginCall call) {
        String key = call.getString("key");
        if (key == null) {
            call.reject("key is required");
            return;
        }
        // Synchronous commit, same as set(): a logout/revocation must not
        // report success while the credential is still on disk.
        if (!prefs().edit().remove(key).commit()) {
            call.reject("secure store remove failed");
            return;
        }
        call.resolve();
    }
}
