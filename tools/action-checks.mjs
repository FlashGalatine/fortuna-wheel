// Compile each paste separately (all three define CPHInline). The launcher
// tests run its bundle and Node import checks. They never launch the sidecar.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const sample = '{"type":"fortuna:update","revision":51,"entries":[]}';
const exception = {
  name: 'broadcasts an escaped exception', args: { ___throw: true },
  error: 'stub "failure"\nline two',
};
const pushRows = [
  { name: 'empty sync starts closed', args: {}, empty: true },
  { name: 'trims and stores', args: { fortunaPayload: ' \t' + sample + ' ' }, payload: sample },
  { name: 'sync replays stored state', args: {}, payload: sample },
  { name: 'rejects a missing closing brace', args: { fortunaPayload: '{bad' }, error: 'fortunaPayload is not a JSON object' },
  { name: 'rejects an array', args: { fortunaPayload: '[]' }, error: 'fortunaPayload is not a JSON object' },
  exception,
  { name: 'blank sync still has the good state', args: { fortunaPayload: ' ' }, payload: sample },
];

export function testActions(commandRows, rowMatches, check, skip) {
  const csc = process.env.WINDIR ? resolve(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe') : '';
  const command = [...commandRows, exception];
  const bundles = [
    ['missing', /folder/i],
    ['empty', /fortuna-sidecar\.mjs/],
    ['script', /node_modules.*ws/],
    ['partial', /node_modules.*ws/],
    ['missing ESM wrapper', /node_modules.*ws.*npm ci --omit=dev/i],
    ['missing imported module', /node_modules.*ws.*npm ci --omit=dev/i],
    ['complete', null],
  ];
  if (!csc || !existsSync(csc)) {
    skip(command.length + pushRows.length + bundles.length + 6, 'no .NET Framework csc.exe');
    return;
  }
  const dir = mkdtempSync(resolve(tmpdir(), 'fortuna-verify-cs-'));
  try {
    compile('command', command);
    compile('push', pushRows);
    compile('sidecar-start', bundles.map(([name, problem]) => {
      const folder = resolve(dir, name);
      if (name !== 'missing') mkdirSync(folder);
      if (!['missing', 'empty'].includes(name)) writeFileSync(resolve(folder, 'fortuna-sidecar.mjs'), '');
      const ws = resolve(folder, 'node_modules/ws');
      if (name === 'partial') mkdirSync(ws, { recursive: true });
      if (name === 'complete' || name.startsWith('missing ')) {
        const omit = name === 'missing ESM wrapper' ? 'wrapper.mjs'
          : name === 'missing imported module' ? 'websocket.js' : null;
        // Use the locked package so a passing fixture really imports in Node.
        cpSync(fileURLToPath(new URL('../node_modules/ws', import.meta.url)), ws,
          { recursive: true, filter: (file) => !omit || !file.endsWith(omit) });
      }
      return { name, args: { folder }, problem };
    }));
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* AV can hold the exe briefly */ }
  }

  function compile(name, rows) {
    const launcher = name === 'sidecar-start';
    const out = resolve(dir, name + '.exe');
    const build = spawnSync(csc, ['-nologo', '-r:System.dll', '-r:System.Web.Extensions.dll',
      '-target:exe', ...(launcher ? ['-define:LAUNCHER_PREFLIGHT'] : []),
      '-out:' + out, fileURLToPath(new URL('action-harness.cs', import.meta.url)),
      fileURLToPath(new URL('../actions/fortuna-' + name + '.cs', import.meta.url))], { encoding: 'utf-8', timeout: 60000 });
    check(name + ': compiles as C# 5', build.status === 0, build.stdout || build.error?.message);
    if (build.status !== 0) return skip(rows.length + 1, name + ' did not compile');
    const run = spawnSync(out, [], { input: JSON.stringify(rows.map((r) => r.args)), encoding: 'utf-8', timeout: 20000 });
    if (run.error && run.error.code !== 'ETIMEDOUT') return skip(rows.length + 1, run.error.message);
    let results;
    try { if (run.status === 0) results = JSON.parse(run.stdout); } catch { /* reported below */ }
    check(name + ': harness ran every row', results?.length === rows.length, run.error?.message || run.stderr || run.stdout);
    if (results?.length !== rows.length) return skip(rows.length, 'incomplete ' + name + ' run');
    rows.forEach((row, i) => {
      if (launcher) {
        const { problem } = results[i];
        return check('launcher: ' + row.name + ' bundle', row.problem ? row.problem.test(problem) : problem === null, problem);
      }
      const { broadcasts, returned, info, warnings } = results[i];
      const values = broadcasts.map((b) => JSON.parse(b));
      const [first] = values;
      let ok;
      if (row.error) {
        ok = !returned && values.length === 1 && first.type === 'fortuna:error' && first.message === row.error;
      } else if (row.empty) {
        ok = returned && values.length === 1 && first.type === 'fortuna:update' && first.revision === 0
          && first.entries.length === 0 && first.entryMode.open === false && first.spin === null;
      } else if (row.payload) {
        ok = returned && broadcasts.length === 1 && broadcasts[0] === row.payload;
      } else {
        ok = rowMatches(row, values) && returned === (row.want !== null || row.ignored === true);
      }
      if (name === 'command') {
        const status = /^(__)?status$/i.test(row.want?.command);
        const refused = row.args.commandId && row.want === null && row.args.__source !== 'CommandCooldown';
        ok &&= [...info, ...warnings].every((line) => line.length <= 200 && !/[\r\n\uD800-\uDFFF]/u.test(line));
        if (status) ok &&= info.length === 1 && info[0] === '[Fortuna Command] ' + row.want.command.toLowerCase();
        if (refused) ok &&= warnings.length === 1 && info.length === 0;
        if (row.want && !status) ok &&= info.length === 1 && info[0].includes(row.want.command);
      }
      check(name + ': ' + row.name, ok, JSON.stringify(results[i]));
    });
  }
}
