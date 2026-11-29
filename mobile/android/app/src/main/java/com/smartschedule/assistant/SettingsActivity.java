package com.smartschedule.assistant;

import android.app.Activity;
import android.os.Bundle;
import android.text.InputType;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

/** Lets the user point the app at their own deployment without rebuilding. */
public class SettingsActivity extends Activity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        int pad = 48;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad, pad, pad);

        TextView label = new TextView(this);
        label.setText("服务器地址");
        label.setTextSize(13);

        final EditText input = new EditText(this);
        input.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        input.setText(App.get().serverUrl());
        input.setHint("http://192.168.66.130/");
        input.setSingleLine(true);

        TextView hint = new TextView(this);
        hint.setText("修改后返回即可重新加载。支持 http:// 或 https://。");
        hint.setTextSize(12);
        hint.setPadding(0, 16, 0, 24);

        Button save = new Button(this);
        save.setText("保存并重新加载");
        save.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String value = input.getText().toString().trim();
                if (value.isEmpty()) {
                    Toast.makeText(SettingsActivity.this, "请输入服务器地址", Toast.LENGTH_SHORT).show();
                    return;
                }
                App.get().setServerUrl(value);
                Toast.makeText(SettingsActivity.this, "已保存：" + App.get().serverUrl(), Toast.LENGTH_SHORT).show();
                finish();
            }
        });

        Button reset = new Button(this);
        reset.setText("恢复默认地址");
        reset.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                App.get().setServerUrl(App.DEFAULT_SERVER);
                input.setText(App.get().serverUrl());
            }
        });

        TextView version = new TextView(this);
        version.setText("当前版本 " + App.get().versionName() + "（" + App.get().versionCode() + "）");
        version.setTextSize(12);
        version.setPadding(0, 32, 0, 8);

        TextView repoLabel = new TextView(this);
        repoLabel.setText("更新源（GitHub 仓库）");
        repoLabel.setTextSize(13);

        final EditText repoInput = new EditText(this);
        repoInput.setInputType(InputType.TYPE_TEXT_VARIATION_URI);
        repoInput.setHint("owner/repo，留空则只用应用服务器");
        repoInput.setText(App.get().updateRepo());
        repoInput.setSingleLine(true);

        TextView repoHint = new TextView(this);
        repoHint.setText("更新只从该仓库的 Releases 获取：Release 需上传 .apk 附件，标签形如 v1.2.0。");
        repoHint.setTextSize(12);
        repoHint.setPadding(0, 8, 0, 12);

        Button saveRepo = new Button(this);
        saveRepo.setText("保存更新源");
        saveRepo.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                App.get().setUpdateRepo(repoInput.getText().toString());
                Toast.makeText(SettingsActivity.this, "更新源已保存", Toast.LENGTH_SHORT).show();
            }
        });

        Button update = new Button(this);
        update.setText("检查更新");
        update.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                MainActivity main = MainActivity.instance;
                if (main != null) {
                    main.checkForUpdate(true);
                } else {
                    Toast.makeText(SettingsActivity.this, "请返回主界面后重试", Toast.LENGTH_SHORT).show();
                }
            }
        });

        box.addView(label);
        box.addView(input, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.addView(hint);
        box.addView(save);
        box.addView(reset);
        box.addView(version);
        box.addView(update);
        box.addView(repoLabel);
        box.addView(repoInput, new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.addView(repoHint);
        box.addView(saveRepo);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(box);
        setContentView(scroll);
    }
}
