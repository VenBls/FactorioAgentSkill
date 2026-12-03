import { spawnSync } from 'node:child_process';

export function runHeadlessScenario({ control, fixture, report, ticks, timeoutSeconds = 480 }) {
  const server = process.env.FACTORIO_VALIDATION_SSH || 'venblsserver@192.168.5.110';
  const container = process.env.FACTORIO_VALIDATION_CONTAINER || 'factorio-codex-lab';
  const runtime = process.env.FACTORIO_VALIDATION_RUNTIME || '/runtime';
  if (!/^(?:[a-z0-9_.-]+@)?[a-z0-9][a-z0-9_.-]*$/i.test(server) ||
      !/^[a-z0-9][a-z0-9_.-]*$/i.test(container) || !runtime.startsWith('/') || /[\x00-\x1f]/.test(runtime)) {
    throw new Error('Invalid Headless SSH, container, or runtime setting.');
  }
  if (typeof report !== 'string' || !/^[a-z0-9-]+\.json$/.test(report) ||
      !Number.isSafeInteger(ticks) || ticks <= 0 || !Number.isSafeInteger(timeoutSeconds) || timeoutSeconds <= 0) {
    throw new Error('Invalid scenario report, tick count, or timeout.');
  }

  const json = JSON.stringify(fixture);
  let separator = '';
  while (json.includes(']' + separator + ']')) separator += '=';
  const mods = ['base', 'quality', 'elevated-rails', 'recycler', 'space-age'].map((name) => ({ name, enabled: true }));
  const script = [
    'set -eu',
    'umask 077',
    "runtime='" + runtime.replaceAll("'", "'\\''") + "'",
    'engine="$runtime/bin/x64/factorio"',
    'version=$("$engine" --version)',
    'printf \'%s\\n\' "$version" | head -n 1 | grep -q headless',
    'test -r "$runtime/data/space-age/info.json"',
    'scratch=$(mktemp -d /tmp/factorio-agent-scenario.XXXXXXXXXX)',
    'trap \'rm -rf -- "$scratch"\' EXIT',
    'trap \'exit 143\' HUP INT TERM',
    'cd "$scratch"',
    'mkdir -p scenarios/agent-test mods',
    'printf \'[path]\\nread-data=%s/data\\nwrite-data=%s\\n\' "$runtime" "$scratch" > config.ini',
  ];
  for (const [file, contents] of [
    ['scenarios/agent-test/control.lua', control],
    ['scenarios/agent-test/fixture.lua', `return [${separator}[${json}]${separator}]\n`],
    ['mods/mod-list.json', JSON.stringify({ mods })],
  ]) {
    const base64 = Buffer.from(contents).toString('base64').match(/.{1,76}/g).join('\n');
    script.push(`base64 -d > ${file} <<'FIXTURE_DATA'`, base64, 'FIXTURE_DATA');
  }
  script.push(
    'status=0',
    `timeout -k 4 ${timeoutSeconds} "$engine" --config "$scratch/config.ini" --mod-directory "$scratch/mods" --test-scenario agent-test --test-ticks ${ticks} > engine.log 2>&1 || status=$?`,
    `if ! test -s script-output/${report}; then tail -n 30 engine.log >&2; exit 1; fi`,
    'printf \'%s\\n\' "$version" | head -n 1',
    'printf \'%s\\n\' "$status"',
    `cat script-output/${report}`,
    '',
  );
  const run = spawnSync('ssh', [
    '-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=6', '-o', 'StrictHostKeyChecking=yes',
    '--', server, 'docker', 'exec', '-i', container, '/bin/sh', '-s',
  ], { input: script.join('\n'), encoding: 'utf8', windowsHide: true, timeout: (timeoutSeconds + 25) * 1000,
    maxBuffer: 16 * 1024 * 1024 });
  if (run.error || run.status !== 0) throw run.error ?? new Error(run.stderr.trim() || `Headless SSH exited with ${run.status}`);
  const [engine, status, ...body] = run.stdout.trim().split(/\r?\n/);
  if (!/^Version: .*\bheadless\b/.test(engine) || !/^\d+$/.test(status)) throw new Error('Incomplete Headless report');
  return { ...JSON.parse(body.join('\n')), server, container, engine, scenarioExit: Number(status) };
}
