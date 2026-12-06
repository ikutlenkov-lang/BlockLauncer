import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

const root = 'android/app/src/main/java/com/block/messenger';
await mkdir(root, { recursive: true });
await copyFile('android-native/UnifiedPushPlugin.java', join(root, 'UnifiedPushPlugin.java'));
await copyFile('android-native/BlockPushService.java', join(root, 'BlockPushService.java'));

const gradlePath = 'android/app/build.gradle';
let gradle = await readFile(gradlePath, 'utf8');
if (!gradle.includes('org.unifiedpush.android:connector:3.0.10')) {
  const marker = 'dependencies {';
  if (!gradle.includes(marker)) throw new Error('Не найден блок dependencies в app/build.gradle');
  gradle = gradle.replace(marker, marker + "\n    implementation 'org.unifiedpush.android:connector:3.0.10'");
  await writeFile(gradlePath, gradle);
}

const manifestPath = 'android/app/src/main/AndroidManifest.xml';
let manifest = await readFile(manifestPath, 'utf8');
const service = '<service android:name="com.block.messenger.BlockPushService" android:exported="false"><intent-filter><action android:name="org.unifiedpush.android.connector.PUSH_EVENT" /></intent-filter></service>';
if (!manifest.includes('com.block.messenger.BlockPushService')) {
  manifest = manifest.replace('</application>', '    ' + service + '\n    </application>');
}
if (!manifest.includes('android.permission.POST_NOTIFICATIONS')) {
  manifest = manifest.replace('<application', '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <application');
}
await writeFile(manifestPath, manifest);

const mainPath = 'android/app/src/main/java/com/block/messenger/MainActivity.java';
let main = await readFile(mainPath, 'utf8');
if (!main.includes('UnifiedPushPlugin')) {
  main = main.replace(
    'import com.getcapacitor.BridgeActivity;',
    'import com.getcapacitor.BridgeActivity;\nimport com.block.messenger.UnifiedPushPlugin;'
  );

  // Add plugin registration inside an existing onCreate method when present.
  // Avoid declaring a second onCreate(Bundle), which makes javac fail.
  const methodMatch = main.match(/onCreate\s*\(/);
  if (methodMatch) {
    const methodIndex = methodMatch.index;
    const bodyStart = main.indexOf('{', methodIndex);
    if (bodyStart < 0) throw new Error('Не найдено тело MainActivity.onCreate()');
    main = main.slice(0, bodyStart + 1) +
      '\n        registerPlugin(UnifiedPushPlugin.class);' +
      main.slice(bodyStart + 1);
  } else {
    if (!main.includes('import android.os.Bundle;')) {
      main = main.replace(
        'import com.getcapacitor.BridgeActivity;',
        'import com.getcapacitor.BridgeActivity;\nimport android.os.Bundle;'
      );
    }
    const classStart = main.indexOf('public class MainActivity extends BridgeActivity {');
    if (classStart < 0) throw new Error('Не найден класс MainActivity');
    const bodyStart = main.indexOf('{', classStart);
    main = main.slice(0, bodyStart + 1) +
      '\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n' +
      '        registerPlugin(UnifiedPushPlugin.class);\n' +
      '        super.onCreate(savedInstanceState);\n    }' +
      main.slice(bodyStart + 1);
  }
  await writeFile(mainPath, main);
}
console.log('BLOCK UnifiedPush native integration installed.');
