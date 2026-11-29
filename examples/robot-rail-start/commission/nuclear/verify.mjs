import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const defaultFolder = fileURLToPath(new URL('../../../../out/robot-rail-start/commission-test/nuclear/', import.meta.url));
const { values, positionals } = parseArgs({ allowPositionals: true, options: { variant: { type: 'string', default: 'single' } } });
const variants = {
  single: { stem: '40MW-nuclear', report: 'nuclear-throughput', layout: '2x2 two-axis repeat' },
  wide: { stem: 'nuclear-wide', report: 'nuclear-wide-throughput', layout: 'Two east-west modules on one electrical network' },
  tall: { stem: 'nuclear-tall', report: 'nuclear-tall-throughput', layout: 'Two north-south modules on one electrical network' },
};
if (positionals.length > 1 || !Object.hasOwn(variants, values.variant)) throw new Error('Choose one output folder and --variant single|wide|tall.');
const { stem, report: reportName, layout } = variants[values.variant];
const folder = resolve(positionals[0] ?? defaultFolder);
const executable = resolve(process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const dataFolder = resolve(dirname(executable), '..', '..', 'data');
const bytes = readFileSync(join(folder, `${stem}.txt`));
const data = readFileSync(join(folder, `${stem}.json`), 'utf8');
if (JSON.parse(data).sha256 !== createHash('sha256').update(bytes).digest('hex')) throw new Error('Nuclear blueprint digest changed.');
const parent = realpathSync(tmpdir());
const prefix = 'factorio-nuclear-readback-';
const scratch = mkdtempSync(join(parent, prefix));

try {
  const mods = join(scratch, 'mods');
  const scenario = join(scratch, 'scenarios', 'nuclear');
  mkdirSync(mods);
  mkdirSync(scenario, { recursive: true });
  const config = join(scratch, 'config.ini');
  writeFileSync(config, `[path]\nread-data=${dataFolder.replaceAll('\\', '/')}\nwrite-data=${scratch.replaceAll('\\', '/')}\n`);
  writeFileSync(join(mods, 'mod-list.json'), JSON.stringify({ mods: ['base', 'quality', 'elevated-rails', 'recycler', 'space-age']
    .map((name) => ({ name, enabled: true })) }));
  copyFileSync(fileURLToPath(new URL('./verify.lua', import.meta.url)), join(scenario, 'control.lua'));
  writeFileSync(join(scenario, 'fixture.lua'), `return {exchange=[==[${bytes.toString('utf8').trim()}]==],design=[==[${data}]==],layout=[==[${layout}]==]}`);
  const result = spawnSync(executable, ['--config', config, '--mod-directory', mods, '--test-scenario', 'nuclear', '--test-ticks', '68520'],
    { cwd: scratch, windowsHide: true, encoding: 'utf8', timeout: 60000 });
  if (result.error) throw result.error;
  const file = join(scratch, 'script-output', 'nuclear-throughput.json');
  if (!existsSync(file)) throw new Error(result.stdout.split(/\r?\n/).slice(-18).join('\n') + result.stderr);
  const report = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(join(folder, `${reportName}.json`), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  if (!report.pass || result.status !== 0) process.exitCode = 1;
} finally {
  const verified = realpathSync(scratch);
  if (dirname(verified) !== parent || !basename(verified).startsWith(prefix)) throw new Error('Unexpected scratch path.');
  rmSync(verified, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
