package app.lifelog.reminderprobe;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.View;
import android.widget.*;

public class MainActivity extends Activity {
    private TextView status;
    @Override public void onCreate(Bundle state) {
        super.onCreate(state); Probe.channel(this);
        LinearLayout body = new LinearLayout(this); body.setOrientation(LinearLayout.VERTICAL); body.setPadding(32, 32, 32, 32);
        ScrollView scroll = new ScrollView(this); scroll.setFillViewport(true); scroll.addView(body); setContentView(scroll);
        body.setOnApplyWindowInsetsListener((v, insets) -> {
            body.setPadding(32, 32 + insets.getSystemWindowInsetTop(), 32, 32 + insets.getSystemWindowInsetBottom()); return insets;
        });
        TextView title = new TextView(this); title.setText(R.string.app_name); title.setTextSize(26); body.addView(title);
        TextView intro = new TextView(this); intro.setText(R.string.intro); intro.setTextSize(17); body.addView(intro);
        status = new TextView(this); status.setTextSize(16); body.addView(status);
        button(body, R.string.permissions, () -> { if (Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 1); });
        button(body, R.string.exact, () -> { if (Build.VERSION.SDK_INT >= 31) startActivity(new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + getPackageName()))); });
        button(body, R.string.settings, () -> startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())));
        button(body, R.string.schedule, () -> Probe.schedule(this, 15_000));
        button(body, R.string.clear, () -> Probe.clear(this));
        button(body, R.string.refresh, this::refresh);
    }
    private void button(LinearLayout body, int label, Runnable action) {
        Button b = new Button(this); b.setText(label); body.addView(b);
        b.setOnClickListener(v -> { try { action.run(); refresh(); } catch (RuntimeException e) { status.setText(getString(R.string.error, e.getMessage())); } });
    }
    private void refresh() { if (status != null) status.setText(getString(R.string.status, Boolean.toString(Probe.allowed(this)), Boolean.toString(Probe.exact(this)), Probe.read(this).phase)); }
    @Override protected void onResume() { super.onResume(); refresh(); }
}
