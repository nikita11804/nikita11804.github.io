/**
 * Сборка статической версии для хостинга: копирует только нужные для работы файлы в dist/.
 * Запуск: npm run build
 */
import { cp, mkdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');

const FILES = ['index.html', 'styles.css', 'app.js', 'calc.js', 'sw.js', 'manifest.webmanifest'];
const DIRS = ['fonts', 'icons'];

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });

for (const file of FILES) {
  await cp(path.join(root, file), path.join(dist, file));
}
for (const dir of DIRS) {
  await cp(path.join(root, dir), path.join(dist, dir), { recursive: true });
}

let count = 0;
let bytes = 0;
async function measure(target) {
  const info = await stat(target);
  if (info.isDirectory()) {
    const { readdir } = await import('node:fs/promises');
    for (const entry of await readdir(target)) await measure(path.join(target, entry));
  } else {
    count += 1;
    bytes += info.size;
  }
}
await measure(dist);
console.log(`Готово: dist/ — ${count} файлов, ${(bytes / 1024).toFixed(0)} КБ. Эту папку можно загружать на статический хостинг.`);
