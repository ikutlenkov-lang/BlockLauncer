import { mkdir, readFile, writeFile, copyFile, cp } from 'node:fs/promises';
import { build } from 'esbuild';

await mkdir('www', { recursive: true });
await copyFile('index.html', 'www/index.html');
await copyFile('404.html', 'www/404.html');
await copyFile('sw.js', 'www/sw.js');
await copyFile('block-ai-knowledge.js', 'www/block-ai-knowledge.js');
await copyFile('block-ai-chat-search.js', 'www/block-ai-chat-search.js');
await copyFile('block-notifications.js', 'www/block-notifications.js');
await cp('downloads', 'www/downloads', { recursive: true });

await build({
  entryPoints: ['native-notifications-entry.js'],
  outfile: 'native-notifications.js',
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: ['es2020']
});

await copyFile('native-notifications.js', 'www/native-notifications.js');

const page = await readFile('www/index.html', 'utf8');
const tag = '<script src="./native-notifications.js"></script>';
if (!page.includes(tag)) {
  if (!page.includes('</head>')) throw new Error('В index.html не найден закрывающий тег head');
  await writeFile('www/index.html', page.replace('</head>', tag + '\n</head>'));
}
console.log('BLOCK web assets prepared for GitHub Pages and remote Android WebView.');
