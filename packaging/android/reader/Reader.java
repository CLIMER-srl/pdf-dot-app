package org.pdfreader.offline;

import android.app.Activity;
import android.content.ClipData;
import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.*;
import java.io.*;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.*;
import org.json.JSONObject;

public final class Reader extends Activity {
    private static final String ORIGIN = "https://appassets.androidplatform.net";
    private static final int OPEN = 1, SAVE = 2;
    private static final int LIMIT = 128 * 1024 * 1024;
    private static final String SHARES = "org.pdfreader.offline.share";
    private static final long LIFETIME = TimeUnit.HOURS.toMillis(24);
    private final ExecutorService reads = Executors.newSingleThreadExecutor();
    private final ExecutorService writes = Executors.newSingleThreadExecutor();
    private final Semaphore connected = new Semaphore(0), ack = new Semaphore(0);
    private WebView web;
    private WebMessagePort port;
    private ValueCallback<Uri[]> chooser;
    private File copy;
    private String filename;
    private FileOutputStream output;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        writes.execute(this::prune);
        web = new WebView(this);
        setContentView(web);
        web.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                            insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets;
        });
        WebSettings settings = web.getSettings();
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setBlockNetworkLoads(true);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> result,
                                                     FileChooserParams params) {
                if (chooser != null) return false;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                boolean image = false;
                for (String type : params.getAcceptTypes()) if (type.startsWith("image/")) image = true;
                picker.setType(image ? "image/*" : "application/pdf");
                picker.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try {
                    startActivityForResult(picker, OPEN);
                    chooser = result;
                    return true;
                } catch (RuntimeException e) { return false; }
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest request) {
                return request.isForMainFrame() || !local(request.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView w, WebResourceRequest request) {
                Uri url = request.getUrl();
                String path = url.getPath();
                if (local(url) && path != null && !path.contains("..") && !path.contains("\\")) {
                    try {
                        return new WebResourceResponse(mime(path), null,
                            getAssets().open("reader" + path));
                    } catch (IOException ignored) {}
                }
                return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null, null);
            }
            @Override public void onPageFinished(WebView w, String url) {
                if (port != null || !url.equals(ORIGIN + "/index.html")) return;
                WebMessagePort[] pair = w.createWebMessageChannel();
                port = pair[0];
                port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
                    @Override public void onMessage(WebMessagePort channel, WebMessage message) {
                        String data = message.getData();
                        if ("ready".equals(data)) connected.release();
                        else if ("ack".equals(data)) ack.release();
                        else writes.execute(() -> export(data));
                    }
                });
                w.postWebMessage(new WebMessage("reader", new WebMessagePort[]{pair[1]}), Uri.parse(ORIGIN));
            }
        });
        web.loadUrl(ORIGIN + "/index.html");
        if (state == null) accept(getIntent());
    }

    private static boolean local(Uri uri) {
        return "https".equals(uri.getScheme()) && "appassets.androidplatform.net".equals(uri.getAuthority());
    }

    private static String mime(String path) {
        String ext = path.substring(path.lastIndexOf('.') + 1);
        switch (ext) {
            case "js": case "mjs": return "text/javascript";
            case "wasm": return "application/wasm";
            case "woff2": return "font/woff2";
            case "ftl": return "text/plain";
            case "zip": return "application/zip";
            default:
                String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                return type != null ? type : "application/octet-stream";
        }
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        accept(intent);
    }

    private void accept(Intent intent) {
        String action = intent.getAction();
        if (Intent.ACTION_VIEW.equals(action)) enqueue(intent.getData());
        else if (Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ClipData items = intent.getClipData();
            if (items != null) {
                for (int i = 0; i < items.getItemCount(); i++) enqueue(items.getItemAt(i).getUri());
            } else if (Intent.ACTION_SEND.equals(action)) {
                Object value = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (value instanceof Uri) enqueue((Uri)value);
            } else {
                ArrayList<?> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) for (Object value : list) if (value instanceof Uri) enqueue((Uri)value);
            }
        }
    }

    private static boolean content(Uri uri) {
        return uri != null && "content".equals(uri.getScheme());
    }

    private void post(String message) {
        runOnUiThread(() -> { if (port != null) port.postMessage(new WebMessage(message)); });
    }

    private void status(String type) { post("{\"type\":\"" + type + "\"}"); }

    private void enqueue(Uri uri) {
        if (!content(uri)) return;
        reads.execute(() -> {
            try {
                connected.acquire();
                connected.release();
                String name = "Documento.pdf";
                try (Cursor cursor = getContentResolver().query(uri,
                        new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) name = cursor.getString(0);
                }
                try (InputStream input = getContentResolver().openInputStream(uri)) {
                    if (input == null) throw new IOException();
                    post(new JSONObject().put("type", "start").put("name", name).toString());
                    byte[] buffer = new byte[48 * 1024];
                    int count, total = 0;
                    while ((count = input.read(buffer)) != -1) {
                        total += count;
                        if (total > LIMIT) throw new IOException();
                        String data = Base64.encodeToString(buffer, 0, count, Base64.NO_WRAP);
                        post("{\"type\":\"chunk\",\"data\":\"" + data + "\"}");
                        ack.acquire();
                    }
                    if (total == 0) throw new IOException();
                    status("end");
                }
            } catch (Exception e) { status("error"); }
        });
    }

    // Serialize writes independently so a large import cannot block an export.
    private void export(String data) {
        try {
            JSONObject message = new JSONObject(data);
            switch (message.getString("type")) {
                case "start":
                    if (copy != null) { reply(false); return; }
                    filename = new File(message.getString("name")).getName();
                    copy = File.createTempFile("reader", ".tmp", getCacheDir());
                    output = new FileOutputStream(copy);
                    break;
                case "chunk":
                    output.write(Base64.decode(message.getString("data"), Base64.NO_WRAP));
                    break;
                case "share":
                    output.close();
                    output = null;
                    share();
                    break;
                case "end":
                    output.close();
                    output = null;
                    runOnUiThread(() -> {
                        try {
                            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT)
                                .addCategory(Intent.CATEGORY_OPENABLE).setType(mime(filename))
                                .putExtra(Intent.EXTRA_TITLE, filename), SAVE);
                        } catch (RuntimeException e) {
                            writes.execute(() -> { discard(); status("failed"); });
                        }
                    });
                    break;
                case "abort": discard(); break;
                default: throw new IOException();
            }
            reply(true);
        } catch (Exception e) { discard(); reply(false); }
    }

    // The chosen app may read the stream after our activity has stopped.
    // Grant read permission for just this copy, never the source document.
    private void share() throws IOException {
        prune();
        File directory = new File(getCacheDir(), "shares");
        if (!directory.isDirectory() && !directory.mkdir()) throw new IOException();
        String id = UUID.randomUUID().toString();
        File file = new File(directory, id);
        if (!copy.renameTo(file)) throw new IOException();
        copy = null;
        String label = filename.replaceAll("[\\\\\\p{Cntrl}]", "_");
        if (!label.toLowerCase(java.util.Locale.ROOT).endsWith(".pdf")) label += ".pdf";
        Uri uri = new Uri.Builder().scheme("content").authority(SHARES)
                .appendPath(id).appendPath(label).build();
        Intent send = new Intent(Intent.ACTION_SEND).setType("application/pdf")
                .putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri(label, uri));
        runOnUiThread(() -> {
            try { startActivity(Intent.createChooser(send, null)); }
            catch (RuntimeException e) { file.delete(); status("shareFailed"); }
        });
    }

    private void prune() {
        File[] files = new File(getCacheDir(), "shares").listFiles();
        if (files == null) return;
        long cutoff = System.currentTimeMillis() - LIFETIME;
        for (File file : files) if (file.lastModified() < cutoff) file.delete();
    }

    public static final class SharedPDF extends ContentProvider {
        @Override public boolean onCreate() { return true; }
        private File resolve(Uri uri) {
            if (!SHARES.equals(uri.getAuthority()) || uri.getPathSegments().size() != 2) return null;
            String id = uri.getPathSegments().get(0);
            if (!id.matches("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")) return null;
            File file = new File(new File(getContext().getCacheDir(), "shares"), id);
            return file.isFile() && file.lastModified() >= System.currentTimeMillis() - LIFETIME ? file : null;
        }
        @Override public String getType(Uri uri) { return "application/pdf"; }
        @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
            File file = resolve(uri);
            if (file == null || !"r".equals(mode)) throw new FileNotFoundException();
            return ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
        }
        @Override public Cursor query(Uri uri, String[] fields, String selection, String[] args, String order) {
            File file = resolve(uri);
            if (file == null) return null;
            if (fields == null) fields = new String[]{OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE};
            MatrixCursor result = new MatrixCursor(fields);
            MatrixCursor.RowBuilder row = result.newRow();
            for (String field : fields) {
                if (OpenableColumns.DISPLAY_NAME.equals(field)) row.add(uri.getLastPathSegment());
                else if (OpenableColumns.SIZE.equals(field)) row.add(file.length());
                else row.add(null);
            }
            return result;
        }
        @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
        @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
        @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
    }

    private void reply(boolean ok) { post("{\"type\":\"reply\",\"ok\":" + ok + "}"); }
    private void discard() {
        try { if (output != null) output.close(); } catch (IOException ignored) {}
        output = null;
        if (copy != null) copy.delete();
        copy = null;
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        Uri uri = result == RESULT_OK && data != null ? data.getData() : null;
        if (request == OPEN && chooser != null) {
            ArrayList<Uri> files = new ArrayList<>();
            if (content(uri)) files.add(uri);
            else if (result == RESULT_OK && data != null && data.getClipData() != null) {
                ClipData items = data.getClipData();
                for (int i = 0; i < items.getItemCount(); i++) {
                    Uri item = items.getItemAt(i).getUri();
                    if (content(item)) files.add(item);
                }
            }
            chooser.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
            chooser = null;
        } else if (request == SAVE) {
            writes.execute(() -> {
                try {
                    if (!content(uri)) { status("cancelled"); return; }
                    try (InputStream in = new FileInputStream(copy);
                         OutputStream out = getContentResolver().openOutputStream(uri, "wt")) {
                        if (out == null) throw new IOException();
                        byte[] bytes = new byte[65536];
                        int count;
                        while ((count = in.read(bytes)) != -1) out.write(bytes, 0, count);
                    }
                    status("saved");
                } catch (Exception e) { status("failed"); }
                finally { discard(); }
            });
        }
    }

    @Override protected void onDestroy() {
        if (chooser != null) chooser.onReceiveValue(null);
        if (port != null) port.close();
        port = null;
        reads.shutdownNow();
        writes.execute(this::discard);
        writes.shutdown();
        web.destroy();
        super.onDestroy();
    }
}
