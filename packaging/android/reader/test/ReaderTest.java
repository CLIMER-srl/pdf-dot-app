package org.pdfreader.tests;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.graphics.Paint;
import android.graphics.pdf.PdfDocument;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.ViewGroup;
import android.webkit.WebView;
import java.io.*;
import java.util.UUID;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;

// Packaged separately. Exercises the installed WebView and the native document bridge.
public final class ReaderTest extends Instrumentation {
    private WebView web;
    @Override public void onCreate(Bundle args) { super.onCreate(args); start(); }

    private String evaluate(String code) throws Exception {
        ArrayBlockingQueue<String> answer = new ArrayBlockingQueue<>(1);
        runOnMainSync(() -> web.evaluateJavascript(code, value -> answer.offer(String.valueOf(value))));
        String value = answer.poll(10, TimeUnit.SECONDS);
        if (value == null) throw new IOException("WebView did not respond");
        return value;
    }
    private void waitFor(String expression) throws Exception {
        long deadline = SystemClock.elapsedRealtime()+45000;
        while (SystemClock.elapsedRealtime()<deadline) {
            if ("true".equals(evaluate("Boolean("+expression+")"))) return;
            SystemClock.sleep(150);
        }
        throw new IOException("Missing " + expression + " " + evaluate(
            "[document.readyState,document.getElementById('message')?.textContent,"+
            "document.querySelectorAll('iframe').length,document.querySelector('iframe')?.contentDocument?.getElementById('errorWrapper')?.innerText]"));
    }
    private Uri sample(String name) throws Exception {
        File dir = new File(getTargetContext().getCacheDir(),"shares");
        if (!dir.isDirectory() && !dir.mkdir()) throw new IOException();
        String id = UUID.randomUUID().toString();
        try (FileOutputStream stream = new FileOutputStream(new File(dir,id))) {
            PdfDocument pdf = new PdfDocument();
            PdfDocument.Page page = pdf.startPage(new PdfDocument.PageInfo.Builder(360,480,1).create());
            page.getCanvas().drawText("PDF Reader offline",40,50,new Paint());
            pdf.finishPage(page);
            pdf.writeTo(stream);
            pdf.close();
        }
        return new Uri.Builder().scheme("content").authority("org.pdfreader.offline.share")
            .appendPath(id).appendPath(name).build();
    }
    private void verify() throws Exception {
        Context target = getTargetContext();
        Uri original = sample("Prova è.pdf");
        Intent open = new Intent(Intent.ACTION_VIEW).setClassName(target,"org.pdfreader.offline.Reader")
            .setDataAndType(original,"application/pdf").addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity activity = startActivitySync(open);
        runOnMainSync(() -> web = (WebView)((ViewGroup)activity.findViewById(android.R.id.content)).getChildAt(0));
        waitFor("document.querySelector('iframe[title=\"Prova è.pdf\"]')?.contentDocument?.querySelector('.page[data-loaded=true] canvas')");
        Intent send = new Intent(Intent.ACTION_SEND).setClassName(target,"org.pdfreader.offline.Reader")
            .setType("application/pdf").putExtra(Intent.EXTRA_STREAM,sample("Ricevuto.pdf"));
        runOnMainSync(() -> activity.startActivity(send));
        waitFor("document.querySelector('iframe[title=\"Ricevuto.pdf\"]')?.contentDocument?.querySelector('.page[data-loaded=true] canvas')");
        AtomicReference<Intent> outgoing = new AtomicReference<>();
        ActivityMonitor monitor = new ActivityMonitor() {
            @Override public ActivityResult onStartActivity(Intent intent) {
                if (!Intent.ACTION_CHOOSER.equals(intent.getAction())) return null;
                outgoing.set(intent.getParcelableExtra(Intent.EXTRA_INTENT));
                return new ActivityResult(Activity.RESULT_CANCELED,null);
            }
        };
        addMonitor(monitor);
        evaluate("document.getElementById('shareDocument').click()");
        long deadline = SystemClock.elapsedRealtime()+20000;
        while (outgoing.get()==null && SystemClock.elapsedRealtime()<deadline) SystemClock.sleep(100);
        removeMonitor(monitor);
        Intent share = outgoing.get();
        if (share==null || !Intent.ACTION_SEND.equals(share.getAction()) || !"application/pdf".equals(share.getType()) ||
            (share.getFlags() & Intent.FLAG_GRANT_READ_URI_PERMISSION)==0 ||
            (share.getFlags() & Intent.FLAG_GRANT_WRITE_URI_PERMISSION)!=0)
            throw new IOException("Invalid share intent "+evaluate("document.getElementById('message').textContent"));
        Uri copy = share.getParcelableExtra(Intent.EXTRA_STREAM);
        if (copy==null || !"Ricevuto.pdf".equals(copy.getLastPathSegment()) || copy.equals(original))
            throw new IOException("Missing share copy");
        try (InputStream input = target.getContentResolver().openInputStream(copy)) {
            if (input==null || input.read()!='%' || input.read()!='P' || input.read()!='D' || input.read()!='F')
                throw new IOException("Shared file was not a PDF");
        }
        runOnMainSync(activity::finish);
    }
    @Override public void onStart() {
        Bundle result = new Bundle();
        try {
            verify();
            result.putString("result","READER_ANDROID_OK");
            finish(Activity.RESULT_OK,result);
        } catch (Throwable failure) {
            result.putString("failure",android.util.Log.getStackTraceString(failure));
            finish(Activity.RESULT_CANCELED,result);
        }
    }
}
