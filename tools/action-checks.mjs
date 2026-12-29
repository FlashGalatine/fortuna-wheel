// Compile each paste separately (all three define CPHInline). The launcher is
// syntax-checked only. Never start an installed sidecar from a test.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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
  if (!csc || !existsSync(csc)) {
    skip(command.length + pushRows.length + 5, 'no .NET Framework csc.exe');
    return;
  }
  const dir = mkdtempSync(resolve(tmpdir(), 'fortuna-verify-cs-'));
  try {
    compile('command', command);
    compile('push', pushRows);
    compile('sidecar-start');
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* AV can hold the exe briefly */ }
  }

  function compile(name, rows) {
    const out = resolve(dir, name + (rows ? '.exe' : '.dll'));
    const build = spawnSync(csc, ['-nologo', '-r:System.dll', '-r:System.Web.Extensions.dll',
      rows ? '-target:exe' : '-target:library', '-out:' + out, fileURLToPath(new URL('action-harness.cs', import.meta.url)),
      fileURLToPath(new URL('../actions/fortuna-' + name + '.cs', import.meta.url))], { encoding: 'utf-8', timeout: 60000 });
    check(name + ': compiles as C# 5', build.status === 0, build.stdout || build.error?.message);
    if (!rows) return;
    if (build.status !== 0) return skip(rows.length + 1, name + ' did not compile');
    const run = spawnSync(out, [], { input: JSON.stringify(rows.map((r) => r.args)), encoding: 'utf-8', timeout: 20000 });
    if (run.error && run.error.code !== 'ETIMEDOUT') return skip(rows.length + 1, run.error.message);
    let results;
    try { if (run.status === 0) results = JSON.parse(run.stdout); } catch { /* reported below */ }
    check(name + ': harness ran every row', results?.length === rows.length, run.error?.message || run.stderr || run.stdout);
    if (results?.length !== rows.length) return skip(rows.length, 'incomplete ' + name + ' run');
    rows.forEach((row, i) => {
      const { broadcasts, returned } = results[i];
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
      check(name + ': ' + row.name, ok, JSON.stringify(results[i]));
    });
  }
}
