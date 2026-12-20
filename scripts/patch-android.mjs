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
console.log('BLOCK native foreground message service installed.');
