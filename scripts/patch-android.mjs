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
  main = main.replace('import com.getcapacitor.BridgeActivity;', 'import com.getcapacitor.BridgeActivity;\nimport android.os.Bundle;\nimport com.block.messenger.UnifiedPushPlugin;');
  main = main.replace('public class MainActivity extends BridgeActivity {', 'public class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        registerPlugin(UnifiedPushPlugin.class);\n        super.onCreate(savedInstanceState);\n    }');
  await writeFile(mainPath, main);
}
console.log('BLOCK UnifiedPush native integration installed.');
