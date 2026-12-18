// Nyare npm-versioner blockerar ibland Electrons eget installationsskript.
// Det här skriptet ser till att Electron-programfilen ändå laddas ned.
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const electronDir = resolve(root, 'node_modules/electron');
if (existsSync(electronDir) && !existsSync(resolve(electronDir, 'path.txt'))) {
  console.log('Laddar ned Electron…');
  const r = spawnSync(process.execPath, [resolve(electronDir, 'install.js')], { stdio: 'inherit' });
  if (r.status !== 0) console.warn('Kunde inte ladda ned Electron automatiskt – kör: node node_modules/electron/install.js');
}
