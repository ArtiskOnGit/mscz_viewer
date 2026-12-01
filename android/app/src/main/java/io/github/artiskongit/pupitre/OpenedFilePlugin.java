package io.github.artiskongit.pupitre;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;

/**
 * Reads a file opened with the app ("Open with...", VIEW intent) through the ContentResolver: display name, MIME type
 * and content (base64). MediaStore URIs such as content://media/external/file/1000009384 carry no file name in their
 * path, and the other readers (@capacitor/filesystem, the WebView's local server) did not return the file on a
 * Samsung phone (Android 16, My Files). See src/core/import/openedFile.ts and ADR-024.
 *
 * The read permission granted with the VIEW intent (FLAG_GRANT_READ_URI_PERMISSION) is held by the activity until it
 * finishes, so the web app can ask for the URL after the intent arrived (App.getLaunchUrl / appUrlOpen).
 */
@CapacitorPlugin(name = "OpenedFile")
public class OpenedFilePlugin extends Plugin {

    /** Larger files are refused: no score is that large, and the base64 string must fit in the WebView's memory. */
    private static final long MAX_BYTES = 50L * 1024 * 1024;

    @PluginMethod
    public void read(PluginCall call) {
        String url = call.getString("url");
        if (url == null || url.isEmpty()) {
            call.reject("Missing url", "INVALID_URL");
            return;
        }
        Uri uri = Uri.parse(url);
        String scheme = uri.getScheme();
        if (!"content".equalsIgnoreCase(scheme) && !"file".equalsIgnoreCase(scheme)) {
            call.reject("Unsupported URL scheme: " + scheme, "INVALID_URL");
            return;
        }
        ContentResolver resolver = getContext().getContentResolver();

        String name = null;
        long size = -1;
        if ("content".equalsIgnoreCase(scheme)) {
            Cursor cursor = null;
            try {
                cursor = resolver.query(uri, null, null, null, null);
                if (cursor != null && cursor.moveToFirst()) {
                    int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (nameIndex >= 0 && !cursor.isNull(nameIndex)) name = cursor.getString(nameIndex);
                    int sizeIndex = cursor.getColumnIndex(OpenableColumns.SIZE);
                    if (sizeIndex >= 0 && !cursor.isNull(sizeIndex)) size = cursor.getLong(sizeIndex);
                }
            } catch (Exception e) {
                // The name and size are optional: the content is what matters.
            } finally {
                if (cursor != null) cursor.close();
            }
        }
        if (name == null || name.isEmpty()) name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) name = "score";
        if (size > MAX_BYTES) {
            call.reject("File too large: " + size + " bytes", "FILE_TOO_LARGE");
            return;
        }

        String mimeType = null;
        try {
            mimeType = resolver.getType(uri);
        } catch (Exception e) {
            // Optional.
        }

        byte[] bytes;
        InputStream input = null;
        try {
            input = resolver.openInputStream(uri);
            if (input == null) {
                call.reject("No stream for " + url, "NOT_FOUND");
                return;
            }
            ByteArrayOutputStream output = new ByteArrayOutputStream(size > 0 ? (int) size : 64 * 1024);
            byte[] buffer = new byte[64 * 1024];
            long total = 0;
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_BYTES) {
                    call.reject("File too large: over " + MAX_BYTES + " bytes", "FILE_TOO_LARGE");
                    return;
                }
                output.write(buffer, 0, count);
            }
            bytes = output.toByteArray();
        } catch (FileNotFoundException e) {
            call.reject("File not found: " + e.getMessage(), "NOT_FOUND", e);
            return;
        } catch (SecurityException e) {
            call.reject("Permission denied: " + e.getMessage(), "PERMISSION_DENIED", e);
            return;
        } catch (IOException e) {
            call.reject("Read error: " + e.getMessage(), "READ_FAILED", e);
            return;
        } catch (Exception e) {
            call.reject("Read error: " + e, "READ_FAILED", e);
            return;
        } finally {
            if (input != null) {
                try {
                    input.close();
                } catch (IOException e) {
                    // Ignored.
                }
            }
        }

        JSObject result = new JSObject();
        result.put("name", name);
        if (mimeType != null) result.put("mimeType", mimeType);
        result.put("size", bytes.length);
        result.put("data", Base64.encodeToString(bytes, Base64.NO_WRAP));
        call.resolve(result);
    }
}
