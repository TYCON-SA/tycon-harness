'use strict';
/*
 * La foto de `.engram/` que toma engram-pre-commit.sh antes y después de exportar la memoria.
 *
 * Se toma dos veces por commit. Con un proceso por archivo, una memoria de 1900 archivos se lleva decenas de segundos y
 * el freno llega a su tope (50 s) sin haber decidido: el commit no sale. Acá se cuentan los procesos lanzados y no los
 * segundos, así la prueba no depende de la carga de la máquina; y se comprueba que la foto ve lo mismo.
 *
 * Con un engram de mentira, sin red y en una casa y un repo temporales.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { emptyGitConfig } = require('./lib/empty-git-config.js');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'engram-pre-commit.sh');
const ARCHIVOS = 120;
// el reloj del gancho corta lo trabado con pgrep, que el bash de Git no trae: en Windows el gancho sale recién cuando
// termina lo que espera, y las pruebas del corte no miden nada
const SIN_CORTE = process.platform === 'win32' ? { skip: 'el reloj del gancho corta con pgrep, que el bash de Git no trae' } : {};

const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'engram-photo-')));
test.after(() => fs.rmSync(BASE, { recursive: true, force: true }));

// sin la configuración de git de quien la corre: con la firma de commits prendida, el commit de prueba fallaría
const GIT_ENV = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/.test(k))),
  GIT_CONFIG_GLOBAL: emptyGitConfig(), GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
function git(cwd, ...args) {
  const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'core.hooksPath=/dev/null', '-c', 'core.quotePath=false', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args],
    { cwd, encoding: 'utf8', env: GIT_ENV });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}
function programa(dir, nombre, cuerpo) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, nombre), `#!/bin/sh\n${cuerpo}\n`, { mode: 0o755 });
  // en Windows, con su .exe (lib/fake-tool.js): el programa de mentira se lanza como el de verdad
  require('./lib/fake-tool.js').windowsShim(path.join(dir, nombre));
}
/** Dónde está un programa de verdad en esta máquina. */
const real = (nombre) => spawnSync('sh', ['-c', `command -v ${nombre}`], { encoding: 'utf8' }).stdout.trim();

/** Un repo con memoria (índice local) y el gancho corrido sobre un `git commit`; `engram` es lo que hace el de mentira. */
function correr(nombre, { engram, env = {}, fotoTrabadaDespues = false }) {
  const dir = path.join(BASE, nombre);
  const repo = path.join(dir, 'repo');
  const bin = path.join(dir, 'bin');
  const chunks = path.join(repo, '.engram', 'chunks');
  fs.mkdirSync(chunks, { recursive: true });
  fs.mkdirSync(path.join(dir, 'casa'));
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, '.engram-project'), 'photo\n');
  fs.writeFileSync(path.join(repo, '.gitignore'), '.engram/manifest.json\n');
  fs.writeFileSync(path.join(repo, '.engram', 'con espacio.txt'), 'uno\n');
  const trozo = require('zlib').gzipSync(JSON.stringify({ sessions: null, observations: [{ sync_id: 'o1', updated_at: '2026-10-29 10:00:00' }], prompts: null }));
  for (let i = 0; i < ARCHIVOS; i++) fs.writeFileSync(path.join(chunks, `c${i}.jsonl.gz`), trozo);
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  fs.writeFileSync(path.join(chunks, 'de-antes.jsonl.gz'), trozo); // ya estaba, sin preparar: no es del sync
  const llamadas = path.join(dir, 'cksum.log');
  fs.writeFileSync(llamadas, '');
  // con `fotoTrabadaDespues`, la foto de después de exportar se traba: el freno se corta después de la exportación
  const exportada = path.join(dir, 'exportada');
  programa(bin, 'cksum', `echo x >> '${llamadas}'\n${fotoTrabadaDespues ? `[ -e '${exportada}' ] && sleep 40\n` : ''}exec '${real('cksum')}' "$@"`);
  programa(bin, 'engram', `${engram}\ntouch '${exportada}'`);
  // stable-data: lo que se mide es cuánto tardó el gancho en salir; no es una fecha
  const t0 = Date.now();
  const r = spawnSync('bash', [HOOK], {
    cwd: repo, encoding: 'utf8', timeout: 90000, killSignal: 'SIGKILL', windowsHide: true, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }),
    env: { ...GIT_ENV, HOME: path.join(dir, 'casa'), PATH: `${bin}${path.delimiter}${process.env.PATH}`, TYCON_ENGRAM: '1', TYCON_ENGRAM_HOOK: '1', ENGRAM_BIN: path.join(bin, 'engram'), ...env },
  });
  return {
    ...r,
    ms: Date.now() - t0,
    procesos: fs.readFileSync(llamadas, 'utf8').split('\n').filter(Boolean).length,
    preparado: git(repo, 'diff', '--cached', '--name-only').split('\n').filter(Boolean).sort(),
  };
}

test('Photo_NotOneProcessPerFile · las dos fotos no lanzan un proceso por archivo', () => {
  const r = correr('lote', { engram: 'exit 0' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.procesos >= 2, `la foto se toma antes y después: ${r.procesos} procesos`);
  assert.ok(r.procesos <= 10, `${r.procesos} procesos de cksum para dos fotos de ${ARCHIVOS} archivos: van por lote`);
});

test('Photo_SeesTheSame · prepara lo que el sync creó o cambió, y no lo que ya estaba sin preparar', () => {
  const r = correr('igual', { engram: 'printf nuevo > .engram/chunks/nuevo.jsonl.gz\nprintf "dos\\n" > ".engram/con espacio.txt"' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.preparado, ['.engram/chunks/nuevo.jsonl.gz', '.engram/con espacio.txt']);
});

// 🔴 Falla con (T-1128, 14/12): `engram sync` relee todos los trozos de memoria del repo en cada commit; con la máquina
//    muy cargada tardó 56 s, más que el tope entero del freno (50 s), y el commit no salía (2 de 2 intentos). Con un tope
//    más corto, una exportación que lo pasa por 2 s es la misma cuenta. El tope es de todo el gancho y la prórroga sólo
//    llega con la exportación empezada: el de la prueba es el doble de lo que el gancho entero tarda acá con una
//    exportación que no espera, y 5 s como mínimo. Con uno fijo, una máquina lenta lo gasta antes de exportar.
test('Export_SlowerThanTheClock_GetsItsExtension · una exportación lenta termina y su trozo va en el commit', () => {
  const sinEspera = correr('sin-espera', { engram: 'true' });
  assert.equal(sinEspera.status, 0, sinEspera.stderr);
  const tope = Math.min(20, Math.max(5, Math.ceil(sinEspera.ms * 2 / 1000)));
  const r = correr('lenta', { engram: `sleep ${tope + 2}\nprintf nuevo > .engram/chunks/lento.jsonl.gz`, env: { TYCON_ENGRAM_HOOK_TIMEOUT_S: String(tope) } });
  assert.equal(r.status, 0, `la exportación lenta no frena el commit (salió ${r.status} a los ${r.ms} ms, con ${tope} s de tope)\n${r.stderr}`);
  assert.deepEqual(r.preparado, ['.engram/chunks/lento.jsonl.gz']);
});

// 🔴 Falla con: una prórroga sin fin. Una exportación trabada se sigue cortando, con el tope más la prórroga (3 + 9 s),
//    y el aviso dice que lo que no terminó fue la exportación.
test('Export_Stuck_StillCut · una exportación trabada se corta y frena, y lo dice', SIN_CORTE, () => {
  const r = correr('trabada', { engram: 'sleep 40', env: { TYCON_ENGRAM_HOOK_TIMEOUT_S: '3' } });
  assert.equal(r.status, 2, `frena (salió ${r.status} a los ${r.ms} ms)\n${r.stderr}`);
  assert.ok(r.ms < 30000, `se cortó solo, a los ${r.ms} ms`);
  assert.match(r.stderr, /la exportación de la memoria \(engram sync\) no terminó en 12 s/, r.stderr);
});

// 🔴 Falla con (revisión de Fable de T-1128): con la exportación ya terminada, una traba después (la foto, el cruce del
//    índice) se cortaba con el aviso de que no había terminado la exportación. Ahora dice que el freno no contestó.
test('AfterExport_Stuck_DoesNotBlameTheExport · lo que se traba después de exportar no se le atribuye a la exportación', SIN_CORTE, () => {
  const r = correr('despues', { engram: 'true', env: { TYCON_ENGRAM_HOOK_TIMEOUT_S: '3' }, fotoTrabadaDespues: true });
  assert.equal(r.status, 2, `frena (salió ${r.status} a los ${r.ms} ms)\n${r.stderr}`);
  assert.ok(r.ms < 30000, `se cortó solo, a los ${r.ms} ms`);
  assert.match(r.stderr, /no contestó en 12 s/, r.stderr);
  assert.doesNotMatch(r.stderr, /exportación/, r.stderr);
});
