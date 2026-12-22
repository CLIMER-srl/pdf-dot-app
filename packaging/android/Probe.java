package org.example.pdfprobe;
import android.app.Activity;
import android.graphics.Bitmap;
import android.os.Bundle;
import android.widget.ImageView;
public final class Probe extends Activity {
    static { System.loadLibrary("render_probe"); }
    private static native int draw(Bitmap destination);
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        Bitmap bitmap = Bitmap.createBitmap(320, 240, Bitmap.Config.ARGB_8888);
        if (draw(bitmap) != 0) throw new IllegalStateException("CPU render failed");
        ImageView page = new ImageView(this);
        page.setContentDescription("Rendered PDF control page");
        page.setImageBitmap(bitmap);
        setContentView(page);
    }
}
