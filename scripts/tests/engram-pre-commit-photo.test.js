'use strict';
/*
 * La foto de `.engram/` que toma engram-pre-commit.sh antes y después de exportar la memoria.
 *
 * Se toma dos veces por commit. Con un proceso por archivo, una memoria de 1900 archivos se lleva decenas de segundos y
 * el freno llega a su tope (50 s) sin haber decidido: el commit no sale. Acá se cuentan los procesos lanzados y no los
 * segundos, así la prueba no depende de la carga de la máquina; y se comprueba que la foto ve lo mismo.
 *
 * Y el apagado escrito adelante del commit (`TYCON_ENGRAM_HOOK=0 git commit`): no exporta, no prepara, y saca del commit
 * lo que el propio gancho preparó para otro que no se hizo.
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
//    exportación que no espera, entre 5 y 20 s. Con uno fijo, una máquina lenta lo gasta antes de exportar.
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

/** Un repo con un trozo de memoria ya guardado y un engram de mentira que exporta otro sólo si hay memoria nueva.
 *  `gancho(comando)` corre el gancho y no hace el commit: es lo que queda cuando otro freno lo rechaza. */
function repoConMemoria(nombre, { indice = 'local' } = {}) {
  const dir = path.join(BASE, nombre);
  const repo = path.join(dir, 'repo');
  const bin = path.join(dir, 'bin');
  const en = (...p) => path.join(repo, ...p);
  fs.mkdirSync(en('.engram', 'chunks'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'casa'));
  git(repo, 'init', '-q', '-b', 'main');
  const trozo = require('zlib').gzipSync(JSON.stringify({ sessions: null, observations: [{ sync_id: 'o1', updated_at: '2026-10-29 10:00:00' }], prompts: null }));
  const entrada = (id) => `{"id":"${id}","created_by":"t","created_at":"2026-01-01T00:00:00Z","sessions":0,"memories":1,"prompts":0}`;
  fs.writeFileSync(en('.engram-project'), 'photo\n');
  fs.writeFileSync(en('.gitignore'), indice === 'local' ? '.engram/manifest.json\n' : '\n');
  fs.writeFileSync(en('a.txt'), 'uno\n');
  fs.writeFileSync(en('.engram', 'chunks', 'viejo.jsonl.gz'), trozo);
  const manifiesto = (...ids) => `{"version":1,"chunks":[${ids.map(entrada).join(',')}]}`;
  fs.writeFileSync(en('.engram', 'manifest.json'), manifiesto('viejo'));
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'base');
  // la memoria nueva es un archivo afuera del repo con el nombre del trozo que va a salir; al exportarla, desaparece
  const pendiente = path.join(dir, 'pendiente');
  programa(bin, 'engram', [
    `[ -f '${pendiente}' ] || exit 0`,
    `id=$(cat '${pendiente}'); rm '${pendiente}'`,
    'cp .engram/chunks/viejo.jsonl.gz ".engram/chunks/$id.jsonl.gz"',
    // la entrada va tal cual entre comillas simples; sólo el nombre del trozo sale de ellas
    `sed 's/]}$/,${entrada(`'"$id"'`)}]}/' .engram/manifest.json > '${dir}/indice'`,
    `cat '${dir}/indice' > .engram/manifest.json`,
  ].join('\n'));
  return {
    repo, en, trozo, manifiesto,
    guardarMemoria: (id) => fs.writeFileSync(pendiente, id),
    exportó: () => !fs.existsSync(pendiente),
    preparado: () => git(repo, 'diff', '--cached', '--name-status').split('\n').filter(Boolean).map((l) => l.split('\t').join(' ')).sort(),
    gancho(comando) {
      const r = spawnSync('bash', [HOOK], {
        cwd: repo, encoding: 'utf8', timeout: 90000, killSignal: 'SIGKILL', windowsHide: true, input: JSON.stringify({ tool_name: 'Bash', tool_input: { command: comando } }),
        env: { ...GIT_ENV, HOME: path.join(dir, 'casa'), PATH: `${bin}${path.delimiter}${process.env.PATH}`, TYCON_ENGRAM: '1', TYCON_ENGRAM_HOOK: undefined, ENGRAM_BIN: path.join(bin, 'engram') },
      });
      assert.equal(r.signal, null, r.stderr);
      return r;
    },
  };
}

// 🔴 Falla con (T-2352, 27/12): `TYCON_ENGRAM_HOOK=0 git commit` sólo le llegaba a git. Este gancho corre antes del
//    comando, no lo tenía en su entorno, y exportaba y preparaba la memoria en un commit que pedía no llevarla.
test('SwitchInCommand_ExportsNothing · el apagado escrito adelante del git commit no exporta ni prepara; en un texto no cuenta', () => {
  const m = repoConMemoria('apagado');
  const casos = [
    ['TYCON_ENGRAM_HOOK=0 git commit -m x', false],
    ['git add a.txt && TYCON_ENGRAM_HOOK=0 git commit -m x', false],
    ['git commit -m x', true],
    ['TYCON_ENGRAM_HOOK=1 git commit -m x', true],
    ['git commit -m "TYCON_ENGRAM_HOOK=0"', true],
    ['git commit -m "ver; TYCON_ENGRAM_HOOK=0 git commit"', true],
    ["git commit -m 'ver; TYCON_ENGRAM_HOOK=0 git commit'", true],
  ];
  casos.forEach(([comando, exporta], i) => {
    m.guardarMemoria(`trozo${i}`);
    const r = m.gancho(comando);
    assert.equal(r.status, 0, `${comando}\n${r.stderr}`);
    assert.equal(m.exportó(), exporta, `${comando}: ${exporta ? 'exporta como siempre' : 'no exporta'}`);
    assert.deepEqual(m.preparado(), exporta ? [`A .engram/chunks/trozo${i}.jsonl.gz`] : [], comando);
    git(m.repo, 'reset', '-q', '--hard');
    git(m.repo, 'clean', '-fdq');
  });
});

// 🔴 Falla con: el apagado escrito como salida del freno del índice. Apaga la exportación, no el control: un commit que
//    pierde una entrada se frena igual.
test('SwitchInCommand_KeepsTheIndexGuard · con el apagado escrito, un commit que pierde una entrada del índice se frena', () => {
  const m = repoConMemoria('indice-roto', { indice: 'en-git' });
  fs.writeFileSync(m.en('.engram', 'manifest.json'), m.manifiesto());
  git(m.repo, 'add', '.engram/manifest.json');
  const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stderr, /PERDIÓ entradas/, r.stderr);
});

// 🔴 Falla con (T-2352, 29/12): los frenos de un comando corren todos a la vez. Otro rechazaba el commit cuando este
//    gancho ya había preparado la memoria, y el commit siguiente se la llevaba aunque trajera el apagado escrito.
for (const indice of ['local', 'en-git']) {
  test(`RejectedCommit_ThenSwitch_TakesOutOnlyItsOwn · índice ${indice}: sale lo que preparó el gancho en los commits rechazados, y nada más`, () => {
    const m = repoConMemoria(`rechazado-${indice}`, { indice });
    // lo que la persona preparó a mano (con su entrada, si el índice viaja por git) y lo que borró a propósito
    fs.writeFileSync(m.en('.engram', 'chunks', 'a-mano.jsonl.gz'), m.trozo);
    fs.writeFileSync(m.en('.engram', 'manifest.json'), m.manifiesto('viejo', 'a-mano'));
    git(m.repo, 'add', '.engram');
    git(m.repo, 'rm', '-q', '--cached', '.engram/chunks/viejo.jsonl.gz');
    const aMano = git(m.repo, 'ls-files', '-s', '--', '.engram');
    m.guardarMemoria('uno');
    m.gancho('git commit -m x');
    m.guardarMemoria('dos');
    m.gancho('git commit -m x');
    for (const id of ['uno', 'dos']) assert.ok(m.preparado().includes(`A .engram/chunks/${id}.jsonl.gz`), 'sin el apagado, la memoria viaja en el reintento');
    const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
    assert.equal(git(m.repo, 'ls-files', '-s', '--', '.engram'), aMano, `lo preparado queda como lo dejó la persona\n${r.stderr}`);
    assert.match(r.stderr, /saqué de este commit[^\n]*uno\.jsonl\.gz/, 'lo dice');
    git(m.repo, 'commit', '-q', '-m', 'sin memoria nueva');
    // sin el apagado, lo que quedó afuera viaja aunque no haya nada nuevo que exportar, con su entrada
    m.gancho('git commit -m x');
    assert.deepEqual(m.preparado(), ['A .engram/chunks/dos.jsonl.gz', 'A .engram/chunks/uno.jsonl.gz', ...(indice === 'en-git' ? ['M .engram/manifest.json'] : [])]);
    git(m.repo, 'commit', '-q', '-m', 'con memoria');
    assert.doesNotMatch(m.gancho('TYCON_ENGRAM_HOOK=0 git commit -am x').stderr, /no saqué/, 'ya viajó: no queda nada afuera que avisar');
    m.guardarMemoria('tres');
    m.gancho('git commit -m x');
    m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
    assert.deepEqual(m.preparado(), [], 'lo de un commit que se hizo no estorba al siguiente');
  });
}

// 🔴 Falla con: sacar memoria que ya se guardó. Un commit que sí se hizo deja la anotación del gancho; con esa memoria
//    otra vez en el índice (una mezcla sin guardar de la rama), el apagado la borraba de la mezcla. Y con callarlo: la
//    memoria viaja en un commit que pidió no llevarla, y se dice.
test('CommittedMemory_IsNotTakenOut · lo que otro commit ya tiene no se saca de una mezcla, y se dice', () => {
  const m = repoConMemoria('ya-viajo');
  git(m.repo, 'checkout', '-q', '-b', 'rama');
  m.guardarMemoria('uno');
  m.gancho('git commit -m x');
  git(m.repo, 'commit', '-q', '-m', 'con memoria');
  git(m.repo, 'checkout', '-q', 'main');
  git(m.repo, 'merge', '-q', '--squash', 'rama');
  const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
  assert.deepEqual(m.preparado(), ['A .engram/chunks/uno.jsonl.gz'], r.stderr);
  assert.match(r.stderr, /no saqué de este commit.*otro commit ya la tiene/, r.stderr);
  // y sigue anotada si después se prepara otra: ninguna de las dos se calla
  m.guardarMemoria('dos');
  m.gancho('git commit -m x');
  assert.match(m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x').stderr, /otro commit ya la tiene/);
});

// 🔴 Falla con: un commit -a con el índice en git. El trozo saldría del commit y su entrada volvería a entrar desde el
//    disco: las demás máquinas verían una entrada sin su archivo.
test('CommitAll_WithTheIndexInGit_LeavesItAndSaysSo · con -a y el índice en git no saca nada, y lo dice', () => {
  const m = repoConMemoria('con-a', { indice: 'en-git' });
  m.guardarMemoria('uno');
  m.gancho('git commit -m x');
  const antes = m.preparado();
  const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -am x');
  assert.deepEqual(m.preparado(), antes, r.stderr);
  assert.match(r.stderr, /no saqué de este commit/, r.stderr);
  // sacada en otro commit, el índice del disco la sigue nombrando: con -a también lo dice
  m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
  assert.deepEqual(m.preparado(), []);
  assert.match(m.gancho('TYCON_ENGRAM_HOOK=0 git commit -am x').stderr, /Commiteá sin -a/);
});

test('CommitAll_WithTheLocalIndex_TakesItOut · con -a y el índice local, que no viaja, la memoria sale igual', () => {
  const m = repoConMemoria('con-a-local');
  m.guardarMemoria('uno');
  m.gancho('git commit -m x');
  const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -am x');
  assert.deepEqual(m.preparado(), [], r.stderr);
});

// 🔴 Falla con: pisar lo que la persona cambió después. Ella volvió a preparar el índice de memoria que había preparado
//    el gancho: ni se pisa, ni sale el trozo solo.
test('ChangedSince_TakesNothingAndSaysSo · si la persona cambió el índice de memoria después, no saca nada y lo dice', () => {
  const m = repoConMemoria('cambiado', { indice: 'en-git' });
  m.guardarMemoria('uno');
  m.gancho('git commit -m x');
  fs.writeFileSync(m.en('.engram', 'manifest.json'), m.manifiesto('viejo', 'uno', 'otro'));
  git(m.repo, 'add', '.engram/manifest.json');
  const antes = git(m.repo, 'ls-files', '-s', '--', '.engram');
  const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
  assert.equal(git(m.repo, 'ls-files', '-s', '--', '.engram'), antes, r.stderr);
  assert.match(r.stderr, /manifest\.json cambió desde entonces/, r.stderr);
});

// 🔴 Falla con: el xargs de Linux, que corre el comando aunque no le llegue ninguna ruta. Con sólo el índice anotado, git
//    contestaba el último commit, y el gancho creía que esa memoria ya había viajado: no la sacaba ni lo decía.
test('OnlyTheIndexNoted_IsTakenOut · con sólo el índice de memoria anotado, vuelve a como estaba', () => {
  const m = repoConMemoria('solo-indice', { indice: 'en-git' });
  m.guardarMemoria('uno');
  m.gancho('git commit -m x');
  git(m.repo, 'reset', '-q', '--', '.engram/chunks');
  const nota = path.join(m.repo, '.git', 'tycon-engram-prepared');
  fs.writeFileSync(nota, fs.readFileSync(nota, 'utf8').split('\n').filter((l) => l.endsWith('manifest.json')).join('\n') + '\n');
  assert.deepEqual(m.preparado(), ['M .engram/manifest.json']);
  const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
  assert.deepEqual(m.preparado(), [], r.stderr);
});

// 🔴 Falla con: una anotación que no se puede leer tomada como «no hay nada anotado» (callado) o seguida a medias.
test('UnreadableNote_TakesNothingAndSaysSo · si la anotación no se puede leer, no saca nada y avisa', () => {
  const m = repoConMemoria('ilegible');
  m.guardarMemoria('uno');
  m.gancho('git commit -m x');
  const nota = path.join(m.repo, '.git', 'tycon-engram-prepared');
  const buena = fs.readFileSync(nota, 'utf8');
  for (const mala of ['basura\nbasura\n', `${buena}basura\n`, buena.split('\n')[0] + '\n', null]) {
    fs.rmSync(nota, { recursive: true, force: true });
    if (mala === null) fs.mkdirSync(nota); else fs.writeFileSync(nota, mala);
    const r = m.gancho('TYCON_ENGRAM_HOOK=0 git commit -m x');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(m.preparado(), ['A .engram/chunks/uno.jsonl.gz'], `${JSON.stringify(mala)}\n${r.stderr}`);
    assert.match(r.stderr, /no saqué de este commit/, `${JSON.stringify(mala)}\n${r.stderr}`);
  }
});
