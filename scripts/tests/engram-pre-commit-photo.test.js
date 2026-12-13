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
const SKIP = process.platform === 'win32' ? { skip: 'los programas de mentira son guiones de sh' } : {};
const ARCHIVOS = 120;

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
}
/** Dónde está un programa de verdad en esta máquina. */
const real = (nombre) => spawnSync('sh', ['-c', `command -v ${nombre}`], { encoding: 'utf8' }).stdout.trim();

/** Un repo con memoria (índice local) y el gancho corrido sobre un `git commit`; `engram` es lo que hace el de mentira. */
function correr(nombre, { engram }) {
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
  programa(bin, 'cksum', `echo x >> '${llamadas}'\nexec '${real('cksum')}' "$@"`);
  programa(bin, 'engram', engram);
  const r = spawnSync('bash', [HOOK], {
    cwd: repo, encoding: 'utf8', timeout: 90000, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git commit -m x' } }),
    env: { ...GIT_ENV, HOME: path.join(dir, 'casa'), PATH: `${bin}${path.delimiter}${process.env.PATH}`, TYCON_ENGRAM: '1', TYCON_ENGRAM_HOOK: '1', ENGRAM_BIN: path.join(bin, 'engram') },
  });
  return {
    ...r,
    procesos: fs.readFileSync(llamadas, 'utf8').split('\n').filter(Boolean).length,
    preparado: git(repo, 'diff', '--cached', '--name-only').split('\n').filter(Boolean).sort(),
  };
}

test('Photo_NotOneProcessPerFile · las dos fotos no lanzan un proceso por archivo', SKIP, () => {
  const r = correr('lote', { engram: 'exit 0' });
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.procesos >= 2, `la foto se toma antes y después: ${r.procesos} procesos`);
  assert.ok(r.procesos <= 10, `${r.procesos} procesos de cksum para dos fotos de ${ARCHIVOS} archivos: van por lote`);
});

test('Photo_SeesTheSame · prepara lo que el sync creó o cambió, y no lo que ya estaba sin preparar', SKIP, () => {
  const r = correr('igual', { engram: 'printf nuevo > .engram/chunks/nuevo.jsonl.gz\nprintf "dos\\n" > ".engram/con espacio.txt"' });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.preparado, ['.engram/chunks/nuevo.jsonl.gz', '.engram/con espacio.txt']);
});
