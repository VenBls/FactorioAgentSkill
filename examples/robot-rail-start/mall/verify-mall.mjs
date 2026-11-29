import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { buildRobotMallBlueprint } from './build.mjs';

const scenario = 'factorio-agent-robot-mall';
const scenarioPrefix = `${scenario}-`;
const { values } = parseArgs({ options: {
  factorio: { type: 'string' }, minutes: { type: 'string', default: '120' },
  robots: { type: 'string', default: '360' }, report: { type: 'string' },
} });
const minutes = Number(values.minutes);
if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 180) throw new RangeError('--minutes must be an integer from 1 through 180');
const startupLogisticRobots = Number(values.robots);
if (!Number.isSafeInteger(startupLogisticRobots) || startupLogisticRobots < 1 || startupLogisticRobots > 600) {
  throw new RangeError('--robots must be an integer from 1 through 600');
}
const executable = resolve(values.factorio ?? process.env.FACTORIO_EXE ?? 'D:/Steam/steamapps/common/Factorio/bin/x64/factorio.exe');
const dataDirectory = resolve(dirname(executable), '..', '..', 'data');
if (!existsSync(executable) || !existsSync(dataDirectory)) throw new Error('Set FACTORIO_EXE to the Factorio executable');
const { blueprint, manifest } = buildRobotMallBlueprint();
const { plan, pipes, ...fixture } = manifest;
const config = { ...fixture, researched: plan.researched, testTicks: 3600 * minutes, startupLogisticRobots };
const quoteLua = (value) => {
  let equals = '=';
  while (value.includes(`]${equals}]`)) equals += '=';
  return `[${equals}[${value}]${equals}]`;
};
const root = realpathSync(tmpdir());
const scratch = mkdtempSync(join(root, scenarioPrefix));
try {
  const scenarioDir = join(scratch, 'scenarios', scenario);
  const modsDir = join(scratch, 'mods');
  mkdirSync(scenarioDir, { recursive: true });
  mkdirSync(modsDir, { recursive: true });
  const factorioConfig = join(scratch, 'config.ini');
  const asConfigPath = (path) => path.replaceAll('\\', '/');
  writeFileSync(factorioConfig, `[path]\nread-data=${asConfigPath(dataDirectory)}\nwrite-data=${asConfigPath(scratch)}\n`);
  const mods = ['base', 'elevated-rails', 'quality', 'recycler', 'space-age'].map((name) => ({ name, enabled: true }));
  writeFileSync(join(modsDir, 'mod-list.json'), JSON.stringify({ mods }));
  copyFileSync(new URL('./verify-mall.lua', import.meta.url), join(scenarioDir, 'control.lua'));
  writeFileSync(join(scenarioDir, 'fixture.lua'), `return { blueprint=${quoteLua(blueprint)}, config=${quoteLua(JSON.stringify(config))} }\n`);
  const result = spawnSync(executable, ['--config', factorioConfig, '--mod-directory', modsDir, '--test-scenario', scenario,
    '--test-ticks', String(config.testTicks + 120)], { cwd: scratch, encoding: 'utf8', timeout: 600_000, windowsHide: true });
  if (result.error) throw result.error;
  const reportPath = join(scratch, 'script-output', 'robot-mall-result.json');
  if (!existsSync(reportPath)) {
    const logFile = join(scratch, 'factorio-current.log');
    const log = existsSync(logFile) ? readFileSync(logFile, 'utf8') : result.stdout + result.stderr;
    throw new Error(`Factorio produced no report (exit code ${result.status})\n${log.trim().split(/\r?\n/).slice(-25).join('\n')}`);
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8'));
  const text = `${JSON.stringify(report, null, 2)}\n`;
  if (values.report) {
    const target = resolve(values.report);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  process.stdout.write(text);
  if (!report.pass || result.status !== 0) process.exitCode = 1;
} finally {
  const resultPath = realpathSync(scratch);
  if (dirname(resultPath) !== root || !basename(resultPath).startsWith(scenarioPrefix)) throw new Error('Unexpected temporary scenario path');
  rmSync(resultPath, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
}
