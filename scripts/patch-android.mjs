import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = 'android/app/src/main/java/com/block/messenger';
await mkdir(root, { recursive: true });
await copyFile('android-native/BlockBackgroundPlugin.java', join(root, 'BlockBackgroundPlugin.java'));
await copyFile('android-native/BlockBackgroundService.java', join(root, 'BlockBackgroundService.java'));

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let manifest = await readFile(manifestPath, 'utf8');
const permissions = [
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
  'android.permission.MODIFY_AUDIO_SETTINGS',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC'
];
for (const permission of permissions) {
  if (!manifest.includes(permission)) {
    manifest = manifest.replace('<application', `<uses-permission android:name="${permission}" />\n    <application`);
  }
}
if (!manifest.includes('android.hardware.camera.any')) {
  manifest = manifest.replace(
    '<application',
    '<uses-feature android:name="android.hardware.camera.any" android:required="false" />\n    <application'
  );
}
const service = '<service android:name="com.block.messenger.BlockBackgroundService" android:exported="false" android:foregroundServiceType="dataSync" />';
if (!manifest.includes('com.block.messenger.BlockBackgroundService')) {
  manifest = manifest.replace('</application>', '    ' + service + '\n    </application>');
}
await writeFile(manifestPath, manifest);

const mainPath = 'android/app/src/main/java/com/block/messenger/MainActivity.java';
let main = await readFile(mainPath, 'utf8');
if (!main.includes('BlockBackgroundPlugin')) {
  main = main.replace(
    'import com.getcapacitor.BridgeActivity;',
    'import com.getcapacitor.BridgeActivity;\nimport com.block.messenger.BlockBackgroundPlugin;'
  );
  const methodMatch = main.match(/\bonCreate\s*\(/);
  if (methodMatch) {
    const bodyStart = main.indexOf('{', methodMatch.index);
    if (bodyStart < 0) throw new Error('Не найдено тело MainActivity.onCreate()');
    main = main.slice(0, bodyStart + 1) +
      '\n        registerPlugin(BlockBackgroundPlugin.class);' +
      main.slice(bodyStart + 1);
  } else {
    if (!main.includes('import android.os.Bundle;')) {
      main = main.replace(
        'import com.getcapacitor.BridgeActivity;',
        'import com.getcapacitor.BridgeActivity;\nimport android.os.Bundle;'
      );
    }
    const classMatch = main.match(/public\s+class\s+MainActivity\s+extends\s+BridgeActivity\s*\{/);
    if (!classMatch) throw new Error('Не найден класс MainActivity extends BridgeActivity');
    const bodyStart = classMatch.index + classMatch[0].length - 1;
    main = main.slice(0, bodyStart + 1) +
      '\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n' +
      '        registerPlugin(BlockBackgroundPlugin.class);\n' +
      '        super.onCreate(savedInstanceState);\n    }' +
      main.slice(bodyStart + 1);
  }
  await writeFile(mainPath, main);
}

const resRoot = 'android/app/src/main/res';
await mkdir(join(resRoot, 'drawable'), { recursive: true });
await mkdir(join(resRoot, 'values'), { recursive: true });
await mkdir(join(resRoot, 'mipmap-anydpi-v26'), { recursive: true });

await writeFile(join(resRoot, 'values', 'block_launcher_colors.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="block_launcher_background">#0B1020</color>
</resources>
`);

await writeFile(join(resRoot, 'drawable', 'block_launcher_foreground.xml'), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <path
        android:fillColor="#FFFFFF"
        android:pathData="M30,22 H59 C76,22 85,31 85,44 C85,52 80,57 72,60 C82,63 87,69 87,77 C87,90 77,86 59,86 H30 Z" />
    <path
        android:fillColor="#0B1020"
        android:pathData="M46,34 H58 C67,34 71,38 71,44 C71,50 67,53 58,53 H46 Z" />
    <path
        android:fillColor="#0B1020"
        android:pathData="M46,65 H58 C68,65 73,68 73,75 C73,80 68,82 58,82 H46 Z" />
</vector>
`);

const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/block_launcher_background" />
    <foreground android:drawable="@drawable/block_launcher_foreground" />
</adaptive-icon>
`;
await writeFile(join(resRoot, 'mipmap-anydpi-v26', 'ic_launcher.xml'), adaptiveIcon);
await writeFile(join(resRoot, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'), adaptiveIcon);

console.log('BLOCK native foreground message service installed.');
