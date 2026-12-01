package io.github.artiskongit.pupitre;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Local plugins must be registered before the bridge is created (in super.onCreate).
        registerPlugin(OpenedFilePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
