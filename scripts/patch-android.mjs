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
    <color name="block_launcher_background">#071126</color>
</resources>
`);

await writeFile(join(resRoot, 'drawable', 'block_launcher_foreground.xml'), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="108dp"
    android:height="108dp"
    android:viewportWidth="108"
    android:viewportHeight="108">
    <group android:scaleX="0.64" android:scaleY="0.64" android:pivotX="54" android:pivotY="54">
    <!-- Floating blue voxel cubes -->
    <path android:fillColor="#164BCE" android:pathData="M15,20 L25,14 L35,20 L25,26 Z"/>
    <path android:fillColor="#237BFF" android:pathData="M15,20 L25,26 L25,38 L15,32 Z"/>
    <path android:fillColor="#10389F" android:pathData="M25,26 L35,20 L35,32 L25,38 Z"/>
    <path android:fillColor="#164BCE" android:pathData="M73,17 L83,11 L93,17 L83,23 Z"/>
    <path android:fillColor="#237BFF" android:pathData="M73,17 L83,23 L83,35 L73,29 Z"/>
    <path android:fillColor="#10389F" android:pathData="M83,23 L93,17 L93,29 L83,35 Z"/>
    <path android:fillColor="#164BCE" android:pathData="M10,65 L17,61 L24,65 L17,69 Z"/>
    <path android:fillColor="#237BFF" android:pathData="M10,65 L17,69 L17,77 L10,73 Z"/>
    <path android:fillColor="#10389F" android:pathData="M17,69 L24,65 L24,73 L17,77 Z"/>
    <path android:fillColor="#164BCE" android:pathData="M84,66 L91,62 L98,66 L91,70 Z"/>
    <path android:fillColor="#237BFF" android:pathData="M84,66 L91,70 L91,78 L84,74 Z"/>
    <path android:fillColor="#10389F" android:pathData="M91,70 L98,66 L98,74 L91,78 Z"/>

    <!-- Grass block pedestal -->
    <path android:fillColor="#72F06A" android:pathData="M23,76 L53,59 L85,76 L54,93 Z"/>
    <path android:fillColor="#24C957" android:pathData="M23,76 L54,93 L54,101 L23,84 Z"/>
    <path android:fillColor="#9A542F" android:pathData="M54,93 L85,76 L85,84 L54,101 Z"/>
    <path android:fillColor="#35DB62" android:pathData="M35,69 L42,65 L49,69 L42,73 Z"/>
    <path android:fillColor="#27B94E" android:pathData="M42,73 L49,69 L49,76 L42,80 Z"/>
    <path android:fillColor="#49E66B" android:pathData="M35,69 L42,73 L42,80 L35,76 Z"/>

    <!-- Main glass BLOCK mark: bright face and blue extruded edge -->
    <path android:fillColor="#1746C8" android:pathData="M29,18 L65,18 C79,18 87,25 87,37 C87,45 83,50 76,53 C85,56 90,62 90,72 C90,85 80,90 65,90 L29,90 Z"/>
    <path android:fillColor="#46BFFF" android:pathData="M25,15 L61,15 C75,15 83,22 83,34 C83,42 79,47 72,50 C81,53 86,59 86,69 C86,82 76,87 61,87 L25,87 Z"/>
    <path android:fillColor="#EAF8FF" android:pathData="M29,19 L60,19 C72,19 78,24 78,34 C78,41 73,45 64,48 C75,50 81,57 81,68 C81,79 73,83 60,83 L29,83 Z"/>
    <path android:fillColor="#A9DFFF" android:pathData="M29,19 L60,19 C72,19 78,24 78,34 C78,41 73,45 64,48 L29,48 Z"/>
    <path android:fillColor="#6C9EFF" android:pathData="M64,48 C75,50 81,57 81,68 C81,79 73,83 60,83 L29,83 L29,48 Z"/>
    <path android:fillColor="#071126" android:pathData="M43,29 L59,29 C65,29 68,31 68,36 C68,40 65,42 59,42 L43,42 Z"/>
    <path android:fillColor="#071126" android:pathData="M43,57 L60,57 C67,57 70,60 70,66 C70,71 67,73 60,73 L43,73 Z"/>
    <path android:fillColor="#FFFFFF" android:pathData="M31,21 L58,21 C67,21 72,24 74,29 C70,26 66,25 59,25 L31,25 Z"/>
    </group>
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

console.log('BLOCK branded adaptive launcher icon installed.');
