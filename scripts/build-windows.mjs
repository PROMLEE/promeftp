import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { downloadArtifact } from '@electron/get';
import { NtExecutable, NtExecutableResource } from 'pe-library';
import { Data, Resource } from 'resedit';
import { createHash } from 'node:crypto';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
const { version, devDependencies } = JSON.parse(fs.readFileSync('package.json'));
const win = process.platform === 'win32';
const out = path.resolve('dist', 'windows-' + version);
const name = 'PromeFTP-' + version + '-windows-x64';
const root = path.join(out, 'PromeFTP');
const app = path.join(root, 'resources/app');
const run = (command, args, cwd = out, env = process.env) => execFileSync(command, args, { cwd, env, stdio: 'inherit' });
const zip = await downloadArtifact({ version: devDependencies.electron, artifactName: 'electron', arch: 'x64', platform: 'win32' });
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(root, { recursive: true });
if (win) run('tar.exe', ['-xf', zip, '-C', root]);
else run('unzip', ['-q', zip, '-d', root]);
const electron = path.join(root, 'electron.exe');
const exe = NtExecutable.from(fs.readFileSync(electron), { ignoreCert: true });
const res = NtExecutableResource.from(exe);
const icon = Data.IconFile.from(fs.readFileSync('native/PromeFTP.ico'));
const group = Resource.IconGroupEntry.fromEntries(res.entries)[0];
Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icon.icons.map(i => i.data));
const info = Resource.VersionInfo.fromEntries(res.entries)[0];
info.setFileVersion(version);
info.setProductVersion(version);
for (const lang of info.getAllLanguagesForStringValues()) info.setStringValues(lang, {
  ProductName: 'PromeFTP', FileDescription: 'PromeFTP', CompanyName: 'Promlee', OriginalFilename: 'PromeFTP.exe', InternalName: 'PromeFTP',
});
info.outputToResourceEntries(res.entries);
res.outputResource(exe);
fs.writeFileSync(path.join(root, 'PromeFTP.exe'), Buffer.from(exe.generate()));
fs.unlinkSync(electron);
fs.rmSync(path.join(root, 'resources/default_app.asar'), { force: true });
fs.mkdirSync(app);
const copy = (file, target = file) => fs.cpSync(file, path.join(app, target), { recursive: true });
for (const file of fs.readdirSync('.')) {
  if (/\.(?:cjs|js|html|css|svg)$/.test(file)) copy(file);
}
for (const file of ['LICENSE', 'THIRD-PARTY-NOTICES.md', 'package.json', 'package-lock.json', 'updates/public-key.txt', 'skills/promeftp/SKILL.md']) copy(file);
copy('native/application-icon.png', 'application-icon.png');
run(process.execPath, [process.env.npm_execpath, 'ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund'], app);
const native = path.join(app, 'node_modules/node-pty/prebuilds');
for (const folder of fs.readdirSync(native)) if (folder !== 'win32-x64') fs.rmSync(path.join(native, folder), { recursive: true });
for (const file of fs.readdirSync(path.join(native, 'win32-x64'))) if (file.endsWith('.pdb')) fs.unlinkSync(path.join(native, 'win32-x64', file));
fs.mkdirSync(path.join(root, 'bin'));
run('go', ['build', '-trimpath', '-ldflags=-s -w', '-o', path.join(root, 'bin/promeftp.exe'), 'native/agent_windows.go'], process.cwd(),
  { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' });
fs.rmSync(path.join(out, name + '.zip'), { force: true });
if (win) run('tar.exe', ['-a', '-cf', name + '.zip', 'PromeFTP']);
else run('zip', ['-qr', name + '.zip', 'PromeFTP']);
const flag = win ? '/' : '-';
run('makensis', [flag + 'V2', flag + 'DVERSION=' + version, flag + 'DOUT=' + out, path.resolve('scripts/windows.nsi')]);
for (const suffix of ['.zip', '-setup.exe']) {
  const file = path.join(out, name + suffix);
  const sha = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(file + '.sha256', sha + '  ' + path.basename(file) + '\n');
  console.log(sha, file);
}
