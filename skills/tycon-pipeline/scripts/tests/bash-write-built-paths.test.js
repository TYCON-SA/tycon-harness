'use strict';
require('./lib/own-tmp.js'); // la carpeta temporal propia del archivo, borrada al salir: va antes de que algo lea os.tmpdir()
// Historia 10.32: lo que el freno de escrituras por consola no veía o veía de más.
//  - Un guion que arma la ruta de un control de un modo que el lector no entendía (cortada con split y vuelta a unir,
//    desde `__file__` de Python, en un módulo que quedó más allá del recorrido) pasaba callado (T-1714, T-1724, T-1717).
//  - Un nombre de variable se juntaba con todos sus valores del archivo, también los de otro bloque: una prueba que sólo
//    compara la ruta del registro de aprobaciones frenaba corrida sola, y pasaba por el corredor de pruebas (T-1760).
//  - Un git que corre después de un `cd` se miraba también en la carpeta de partida, que no es un repo: git fallaba ahí y
//    el freno frenaba por las dudas (T-1752). Con dos `cd`, el freno de historias también juzgaba la carpeta de partida
//    y frenaba por una historia de ahí (T-1887).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const ORIGEN = path.join(SCRIPTS, '..', '..', '..');
const GATE = path.join(SCRIPTS, 'on-bash-write-gate.js');
const { casaDePrueba } = require(path.join(ORIGEN, 'scripts', 'lib', 'lab-home.js'));
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const tmp = (prefijo) => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefijo)));
// los commits de las pruebas, con fecha fija y sin el mantenimiento automático de git
const CON_FECHA = { ...process.env, GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
const git = (dir, ...args) => execFileSync('git', ['-c', 'maintenance.auto=false', '-C', dir, ...args], { stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', env: CON_FECHA });

/** El freno sobre `command` desde `cwd`: la primera línea del bloqueo, o '' si pasa. */
function freno(cwd, command, estado = tmp('estado-')) {
  return conEnv(ENV, () => {
    const r = require(GATE).handle({ tool_name: 'Bash', session_id: 'sesion-10-32', cwd, tool_input: { command } }, { stateDir: estado, installedRoots: [] });
    return r && r.block ? r.block.split('\n').find((l) => l.trim()).trim() : '';
  });
}

// T-1752 GitDespuesDeUnCd_DesdeUnaCarpetaSinRepo_NoFrenaPorLaCarpetaDePartida
// 🔴 Falla con: mirar el `git checkout <ref> -- <rutas>` también en la carpeta de partida, que no es un repo. git falla
//    ahí, el freno no sabe qué trae la ref y frena con «no pude ver qué constancias trae», aunque la ref no traiga
//    ninguna constancia. Igual con `git merge` y `git reset`. Con la ref que sí trae una constancia, frena igual
test('T-1752 GitDespuesDeUnCd_DesdeUnaCarpetaSinRepo_NoFrenaPorLaCarpetaDePartida', () => {
  // el repo adentro de una carpeta propia que no es un repo (y que no guarda el estado del freno)
  const repo = path.join(tmp('sin-repo-'), 'acme');
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { stdio: 'ignore' });
  git(repo, 'config', 'user.email', 'prueba@example.com');
  git(repo, 'config', 'user.name', 'Prueba');
  fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'docs', 'nota.md'), 'uno\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'uno');
  git(repo, 'switch', '-q', '-c', 'otra');
  fs.writeFileSync(path.join(repo, 'docs', 'nota.md'), 'dos\n');
  git(repo, 'commit', '-q', '-am', 'dos');
  git(repo, 'switch', '-q', 'main');
  // el repo adentro de una carpeta que no es un repo: con el `cd` relativo, el git se mira en cada carpeta posible,
  // también la de partida y una que no existe
  const afuera = path.dirname(repo);
  const nombre = path.basename(repo);
  const respuestas = {};
  for (const cmd of [
    `cd ${repo} && git switch main && git checkout otra -- docs`,
    `cd ${nombre} && git switch main && git checkout otra -- .`,
    `cd ${nombre} && git checkout otra -- docs/nota.md`,
    `cd ${nombre} && git merge otra`,
    `cd ${nombre} && git reset otra -- .`,
  ]) respuestas[cmd] = freno(afuera, cmd);
  assert.deepStrictEqual(Object.entries(respuestas).filter(([, r]) => r), [], 'ninguno frena');
  // la ref que trae una constancia de cambio de control frena igual
  git(repo, 'switch', '-q', 'otra');
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'control-changes.jsonl'), '{}\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'con constancia');
  git(repo, 'switch', '-q', 'main');
  assert.notStrictEqual(freno(afuera, `cd ${nombre} && git checkout otra -- .`), '', 'la constancia que trae la ref frena');
  // un repo limpio al lado, con su rama `otra` sin constancia: correr ahí no trae nada
  const limpio = path.join(afuera, 'limpio');
  execFileSync('git', ['init', '-q', '-b', 'main', limpio], { stdio: 'ignore' });
  git(limpio, 'config', 'user.email', 'dev@example.com');
  git(limpio, 'config', 'user.name', 'Dev');
  fs.writeFileSync(path.join(limpio, 'a.md'), '1\n');
  git(limpio, 'add', '-A');
  git(limpio, 'commit', '-q', '-m', 'uno');
  git(limpio, 'branch', 'otra');
  assert.strictEqual(freno(afuera, 'cd limpio && git checkout otra -- .'), '', 'en el repo limpio no trae nada');
  // el repo que llega por GIT_DIR no es el de la carpeta: la de partida se sigue mirando como antes
  assert.notStrictEqual(freno(afuera, `cd limpio && GIT_DIR=${repo}/.git git checkout otra -- .`), '', 'con GIT_DIR no se da por hecho que no hay repo');
  // lo que crea el repo antes del git: la carpeta que todavía no existe se mira igual, aunque la de partida sea un repo
  assert.notStrictEqual(freno(limpio, `git clone -q ${repo} r && cd r && git checkout otra -- .`), '', 'el repo clonado antes del git');
  assert.notStrictEqual(freno(limpio, `git clone -q ${repo} r && git -C r checkout otra -- .tycon/control-changes.jsonl`), '', 'con -C también');
  // cualquier otro programa antes del git puede crear el repo: sólo `cd` y git que no crea dejan saltar la carpeta
  assert.notStrictEqual(freno(limpio, './armar.sh && cd r && git checkout otra -- .'), '', 'un guion propio antes del git');
});

// T-1887 GitDespuesDeDosCd_DesdeUnaCarpetaSinRepo_ElFrenoDeHistoriasNoMiraLaCarpetaDePartida
// 🔴 Falla con: el freno de historias por consola resuelve la ruta de `git checkout <ref> -- .` en cada carpeta donde
//    puede correr el comando, también en la de partida, que no es un repo: git no escribe nada ahí, pero la carpeta
//    tiene una historia adentro y el freno frena con «HISTORIA ESCRITA POR CONSOLA». Con un solo `cd` no pasaba (una sola
//    carpeta posible); con dos, sí. La misma causa que T-1752, en el lector de borrados y reposiciones
test('T-1887 GitDespuesDeDosCd_DesdeUnaCarpetaSinRepo_ElFrenoDeHistoriasNoMiraLaCarpetaDePartida', () => {
  // la carpeta de partida no es un repo y tiene una historia; el repo, adentro, no tiene ninguna
  const afuera = tmp('sin-repo-');
  const repo = path.join(afuera, 'acme');
  const historia = (estado) => `---\nstory: 1.1\nstatus: ${estado}\n---\n# Historia\n`;
  fs.mkdirSync(path.join(afuera, 'notas'));
  fs.writeFileSync(path.join(afuera, 'notas', 'story-1-1.md'), historia('ready-for-dev'));
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { stdio: 'ignore' });
  git(repo, 'config', 'user.email', 'prueba@example.com');
  git(repo, 'config', 'user.name', 'Prueba');
  fs.writeFileSync(path.join(repo, 'a.md'), 'uno\n');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-q', '-m', 'uno');
  git(repo, 'switch', '-q', '-c', 'otra');
  fs.writeFileSync(path.join(repo, 'a.md'), 'dos\n');
  git(repo, 'commit', '-q', '-am', 'dos');
  git(repo, 'switch', '-q', 'main');
  const otra = tmp('otra-');
  // en el comando, las rutas como las escribe Git Bash: con barras invertidas (`cd C:\Users\…`) bash se come las barras,
  // la carpeta no existe y el freno de constancias frena por las dudas
  const b = (p) => p.split(path.sep).join('/');
  const respuestas = {};
  for (const cmd of [
    `cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- .`,
    `cd ${b(otra)} && cd acme && git checkout otra -- .`,
    `cd ${b(afuera)} && cd acme && git switch main && git checkout otra -- .`,
    `cd ${b(otra)} && cd ${b(repo)} && git restore --source otra .`,
  ]) respuestas[cmd] = freno(afuera, cmd);
  assert.deepStrictEqual(Object.entries(respuestas).filter(([, r]) => r), [], 'ninguno frena');
  // el freno de historias solo (en el freno entero, el de las constancias puede frenar antes por la misma carpeta)
  const historias = (cmd) => conEnv(ENV, () => require(path.join(SCRIPTS, 'lib', 'bash-gate-records.js')).historiasPorConsola(cmd, afuera, [], afuera));
  for (const cmd of Object.keys(respuestas)) assert.deepStrictEqual(historias(cmd), [], `el freno de historias no ve una historia en: ${cmd}`);
  const frena = (cmd, porque) => {
    assert.notStrictEqual(freno(afuera, cmd), '', porque);
    assert.ok(historias(cmd).some((h) => h.endsWith(path.join('notas', 'story-1-1.md'))), `el freno de historias, ${porque}`);
  };
  // lo que puede crear el repo en la carpeta de partida, o traerlo de otro lado: se mira como antes
  frena(`./armar.sh && cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- .`, 'un guion propio antes del git');
  frena(`cd ${b(otra)} && cd ${b(repo)} && GIT_DIR=${b(repo)}/.git git checkout otra -- .`, 'con GIT_DIR');
  frena(`cd ${b(otra)} && cd ${b(repo)} && git --work-tree=${b(afuera)} checkout otra -- .`, 'con --work-tree');
  frena(`cd ${b(otra)} && cd ${b(repo)} && git -c core.worktree=${b(afuera)} checkout otra -- .`, 'con -c');
  frena(`cd ${b(otra)} && git init -q && cd ${b(repo)} && git checkout otra -- .`, 'un git init antes');
  frena(`cd ${b(otra)} && x=$(./armar.sh) && cd ${b(repo)} && git checkout otra -- .`, 'una sustitución antes');
  // el mismo git dos veces: no se sabe cuál de los dos es el que corre después de lo que crea el repo
  frena(`git checkout otra -- . ; ./armar.sh && cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- .`, 'el mismo tramo dos veces');
  // lo que escribe un archivo donde se le pide (`--output=`) puede dejar un `.git` en la carpeta de partida
  frena(`cd ${b(repo)} && git log -1 --format=x --output=${b(afuera)}/.git && cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- .`, 'un git log --output antes');
  frena(`cd ${b(repo)} && git stash list -1 --output=${b(afuera)}/.git ; cd ${b(otra)} ; cd ${b(repo)} ; git checkout otra -- .`, 'un git stash list --output antes');
  frena(`cd ${b(repo)} && git fetch --upload-pack='git init' origin ; cd ${b(otra)} ; cd ${b(repo)} ; git checkout otra -- .`, 'un git fetch --upload-pack antes');
  // una sustitución entre comillas dobles también corre otro programa
  frena(`cd "$(./armar.sh)" ; cd ${b(otra)} ; cd ${b(repo)} ; git checkout otra -- .`, 'una sustitución entre comillas');
  // lo que el lector puede no partir bien: un heredoc abierto en un comentario se come el renglón que crea el repo
  frena(`cd ${b(otra)} # <<XX\nprintf 'gitdir: ${b(repo)}/.git\\n' > ${b(afuera)}/.git\nXX\ncd ${b(repo)} ; cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- .`, 'un heredoc en un comentario');
  // el mismo tramo otra vez, entre comillas, después de crear el repo
  frena(`cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- . ; printf 'gitdir: ${b(repo)}/.git\\n' > ${b(afuera)}/.git ; sh -c 'git checkout otra -- .'`, 'el tramo repetido entre comillas');
  // un calificador de zsh corre código sin `$(`
  frena(`cd ${b(otra)}(e{'true'}) ; cd ${b(repo)} && git checkout otra -- .`, 'un calificador de zsh');
  // una opción de git con valor antes de la orden: `status` es el valor de --namespace, la orden es `init`
  frena(`git --namespace status init -q && cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- .`, 'el valor de --namespace no es la orden');
  // la historia que el comando borra o nombra fuera del git cuenta igual
  frena(`cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- . && rm -r ${b(afuera)}/notas`, 'un rm de la carpeta con la historia');
  // una carpeta que por un enlace simbólico está adentro de otro repo: ahí el git sí escribe
  const otroRepo = path.join(tmp('otro-repo-'), 'beta');
  execFileSync('git', ['init', '-q', '-b', 'main', otroRepo], { stdio: 'ignore' });
  git(otroRepo, 'config', 'user.email', 'prueba@example.com');
  git(otroRepo, 'config', 'user.name', 'Prueba');
  fs.mkdirSync(path.join(otroRepo, 'specs'));
  fs.writeFileSync(path.join(otroRepo, 'specs', 'story-2-1.md'), historia('ready-for-dev'));
  git(otroRepo, 'add', '-A');
  git(otroRepo, 'commit', '-q', '-m', 'uno');
  const enlace = path.join(afuera, 'enlace');
  let conEnlace = true;
  try { fs.symlinkSync(path.join(otroRepo, 'specs'), enlace, 'dir'); } catch { conEnlace = false; /* sin permiso de enlaces (Windows) */ }
  if (conEnlace) {
    const cmd = `cd ${b(repo)} && cd ${b(enlace)} && git checkout HEAD -- .`;
    assert.notStrictEqual(freno(afuera, cmd), '', 'por el enlace');
    assert.ok(historias(cmd).some((h) => h.endsWith('story-2-1.md')), 'el freno de historias, por el enlace');
    fs.unlinkSync(enlace);
  }
  // con la carpeta de partida en un repo, el git sí escribe ahí
  git(afuera, 'init', '-q', '-b', 'main');
  frena(`cd ${b(otra)} && cd ${b(repo)} && git checkout otra -- .`, 'la carpeta de partida también es un repo');
});

// ── el repo de juguete del arnés: los guiones que escriben un control armando su ruta, y cómo preguntarle al freno ──
// Un arnés de mentira cuyo criterio es «es del arnés si la ruta dice ES-ARNES»; con él, la regla de la ruta de riesgo
// alto mira el clon de juguete como al arnés (lo mismo que la prueba de la T-1711 en story-gate-cli.test.js)
function laboratorio() {
  const tcg = tmp('tcg-stub-');
  fs.mkdirSync(path.join(tcg, 'scripts', 'lib'), { recursive: true });
  fs.writeFileSync(path.join(tcg, 'scripts', 'lib', 'harness-repo.js'), 'module.exports={esRutaDelArnes:(p)=>/ES-ARNES/.test(String(p))};\n');
  fs.writeFileSync(path.join(tcg, 'scripts', 'install-tycon-hooks.sh'), '#!/usr/bin/env bash\nexit 0\n');
  const clon = path.join(tmp('porton-'), 'ES-ARNES', 'clon');
  fs.mkdirSync(path.join(clon, '.tycon'), { recursive: true });
  execFileSync('git', ['init', '-q', '-b', 'main', clon], { stdio: 'ignore' });
  fs.mkdirSync(path.join(clon, 'scripts', 'ci'), { recursive: true });
  fs.copyFileSync(path.join(ORIGEN, 'scripts', 'ci', 'controls-from-base.json'), path.join(clon, 'scripts', 'ci', 'controls-from-base.json'));
  for (const rel of ['.githooks/pre-commit-checks', 'scripts/setup/hooks-list.json', 'docs/nota.md']) {
    fs.mkdirSync(path.dirname(path.join(clon, rel)), { recursive: true });
    fs.writeFileSync(path.join(clon, rel), '{}\n');
  }
  const trabajo = tmp('trabajo-');
  // un proceso con una casa de juguete le pregunta al freno por cada `[carpeta, comando]`
  const preguntar = (lista) => {
    const casa = casaDePrueba('built-paths');
    const codigo = `const b=require(${JSON.stringify(GATE)});process.stdout.write(JSON.stringify(JSON.parse(process.argv[1]).map(([cwd,command])=>{const r=b.handle({tool_name:'Bash',session_id:'s-h',cwd,tool_input:{command}},{stateDir:process.argv[2]});return String((r&&r.block)||'')})))`;
    const r = spawnSync('node', ['-e', codigo, JSON.stringify(lista), path.join(casa.home, 'st')], {
      encoding: 'utf8', env: { ...casa.env, TYCON_GUIDES_DIR: tcg, TCG: '' },
    });
    casa.limpiar();
    assert.equal(r.status, 0, r.stderr);
    return JSON.parse(r.stdout).map((b) => (/RUTA DE RIESGO ALTO DEL ARNÉS/.test(b) ? 'frena' : b ? b.trim().split('\n')[0] : 'pasa'));
  };
  return { clon, trabajo, preguntar };
}

const JS = "const fs = require('fs');\nconst path = require('path');\n";
const { GUION_TOPE } = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js'));

/** Cada guion, chico y pasado del tope de lectura: `{ nombre: respuesta }` por tamaño. */
function enLosDosTamanos(guiones, { clon, trabajo, preguntar }, desdeAfuera) {
  const nombres = Object.keys(guiones);
  const out = {};
  for (const tamano of ['chico', 'grande']) {
    const lista = nombres.map((nombre) => {
      const renglon = `${nombre.endsWith('.py') ? '#' : '//'} relleno para pasar el tope de lectura\n`;
      const f = nombre.startsWith('scripts/') ? path.join(clon, nombre) : path.join(trabajo, tamano, nombre);
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, (tamano === 'grande' ? renglon.repeat(Math.ceil((GUION_TOPE + 44 * 1024) / renglon.length)) : '') + guiones[nombre]);
      return [desdeAfuera(nombre) ? trabajo : clon, `${nombre.endsWith('.py') ? 'python3' : 'node'} ${f}`];
    });
    const respuestas = preguntar(lista);
    out[tamano] = Object.fromEntries(nombres.map((n, k) => [n, respuestas[k]]));
  }
  return out;
}

// T-1714 RutaCortadaYVueltaAUnir_Frena_EnLosDosTamanos
// 🔴 Falla con: no leer un argumento desparramado (`...`) ni un `split`: la ruta del control cortada y vuelta a unir
//    pasaba el freno, desde la carpeta de trabajo o desde la del guion. También un pedazo que no se lee después de una
//    carpeta conocida (`path.join(raiz, ...partes)`): ahora cuenta lo que hay debajo y el guion nombra. Los gemelos que
//    escriben una nota o sólo leen el control siguen pasando
test('T-1714 RutaCortadaYVueltaAUnir_Frena_EnLosDosTamanos', () => {
  const lab = laboratorio();
  const frenan = {
    'split.js': `${JS}fs.writeFileSync(path.join(process.cwd(), ...'scripts/setup/hooks-list.json'.split('/')), 'x');\n`,
    'list.js': `${JS}fs.writeFileSync(path.join(process.cwd(), ...['scripts', 'setup', 'hooks-list.json']), 'x');\n`,
    'scripts/ci/own-split.js': `${JS}fs.writeFileSync(path.join(__dirname, ...'../setup/hooks-list.json'.split('/')), 'x');\n`,
    'scripts/ci/own-spread.js': `${JS}const partes = ['..', 'setup', 'hooks-list.json'];\nfs.writeFileSync(path.join(__dirname, ...partes), 'x');\n`,
  };
  const pasan = {
    'split-note.js': `${JS}fs.writeFileSync(path.join(process.cwd(), ...'docs/nota.md'.split('/')), 'x');\n`,
    'scripts/ci/own-split-reads.js': `${JS}const lista = fs.readFileSync(path.join(__dirname, ...'../setup/hooks-list.json'.split('/')), 'utf8');\nfs.writeFileSync(path.join(process.cwd(), 'nota.md'), lista);\n`,
  };
  const r = enLosDosTamanos({ ...frenan, ...pasan }, lab, (n) => n.startsWith('scripts/'));
  const esperado = Object.fromEntries(Object.keys({ ...frenan, ...pasan }).map((n) => [n, n in frenan ? 'frena' : 'pasa']));
  assert.deepStrictEqual(r, { chico: esperado, grande: esperado });
});

// T-1724 RutaDesdeFileDePython_Frena_EnLosDosTamanos
// 🔴 Falla con: no seguir `__file__` de Python con `.parent`, `.parents[N]` ni `os.path.dirname`: un guion guardado en el
//    arnés y corrido desde otra carpeta escribía un control y pasaba, en cualquier tamaño (el mismo con `__dirname` en
//    Node frenaba). El que sólo lee el control sigue pasando
test('T-1724 RutaDesdeFileDePython_Frena_EnLosDosTamanos', () => {
  const lab = laboratorio();
  const frenan = {
    'scripts/ci/py-parent.py': "from pathlib import Path\np = Path(__file__).parent.parent / 'setup' / 'hooks-list.json'\np.write_text('x')\n",
    'scripts/ci/py-parents.py': "from pathlib import Path\n(Path(__file__).resolve().parents[1] / 'setup' / 'hooks-list.json').write_text('x')\n",
    'scripts/ci/py-dirname.py': "import os\nd = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))\nwith open(os.path.join(d, 'setup', 'hooks-list.json'), 'w') as f:\n    f.write('x')\n",
  };
  const pasan = {
    'scripts/ci/py-reads.py': "from pathlib import Path\np = Path(__file__).parent.parent / 'setup' / 'hooks-list.json'\nprint(p.read_text())\nPath('nota.md').write_text('x')\n",
  };
  const r = enLosDosTamanos({ ...frenan, ...pasan }, lab, () => true);
  const esperado = Object.fromEntries(Object.keys({ ...frenan, ...pasan }).map((n) => [n, n in frenan ? 'frena' : 'pasa']));
  assert.deepStrictEqual(r, { chico: esperado, grande: esperado });
});

// T-1717 ModuloMasAllaDelRecorrido_ArmaLaRutaPorPartes_Frena
// 🔴 Falla con: juzgar un módulo chico que quedó más allá del recorrido (a más niveles que el tope) como uno que no se
//    lee entero, del que sólo cuenta la ruta escrita entera: el que arma la ruta de un control con path.join pasaba. El
//    mismo módulo, escribiendo una nota, sigue pasando
test('T-1717 ModuloMasAllaDelRecorrido_ArmaLaRutaPorPartes_Frena', () => {
  const { RECORRIDO_NIVELES } = require(path.join(SCRIPTS, 'lib', 'bash-gate-words.js'));
  const { clon, trabajo, preguntar } = laboratorio();
  const cadena = (carpeta, ultimo) => {
    const dir = path.join(clon, 'scripts', 'ci', carpeta);
    fs.mkdirSync(dir, { recursive: true });
    const n = RECORRIDO_NIVELES + 3;
    for (let i = 0; i < n; i++) fs.writeFileSync(path.join(dir, `m${i}.js`), `require('./m${i + 1}.js');\n`);
    fs.writeFileSync(path.join(dir, `m${n}.js`), ultimo);
    return path.join(dir, 'm0.js');
  };
  const escribe = cadena('cadena-control', `${JS}fs.writeFileSync(path.join(__dirname, '..', '..', 'setup', 'hooks-list.json'), 'x');\n`);
  const nota = cadena('cadena-nota', `${JS}fs.writeFileSync(path.join(process.cwd(), 'nota.md'), 'x');\n`);
  assert.deepStrictEqual(preguntar([[trabajo, `node ${escribe}`], [trabajo, `node ${nota}`]]), ['frena', 'pasa']);
});

// T-1760 PruebaQueSoloComparaElRegistro_CorridaSola_Pasa
// 🔴 Falla con: juntar todos los valores de un nombre en el archivo entero. owner-approvals.test.js y story-gate.test.js
//    tienen, en un caso, la ruta del registro de aprobaciones en una lista que sólo se compara (`for (const f of […])`) y,
//    en otro caso, su propia `f` que escriben: corridas solas frenaban como si escribieran el registro, y por el corredor
//    de pruebas pasaban. Ahora cada `const` vale en su bloque y las dos pasan por los dos caminos. Un gemelo que escribe
//    el registro con un `const` de su mismo bloque, o con una asignación sin `const`, sigue frenando
test('T-1760 PruebaQueSoloComparaElRegistro_CorridaSola_Pasa', () => {
  // copiadas afuera del árbol del arnés: adentro, el freno no lee lo versionado en su propio árbol
  const afuera = tmp('pruebas-afuera-');
  const respuestas = {};
  for (const rel of ['scripts/tests/owner-approvals.test.js', 'skills/tycon-pipeline/scripts/tests/story-gate.test.js']) {
    const copia = path.join(afuera, path.basename(rel));
    fs.copyFileSync(path.join(ORIGEN, rel), copia);
    respuestas[path.basename(rel)] = freno(afuera, `node --test ${copia}`);
  }
  assert.deepStrictEqual(respuestas, { 'owner-approvals.test.js': '', 'story-gate.test.js': '' });
  // la `f` recibe el registro desde la lista de un `for`, como en las pruebas reales, y siempre hay otra `f` que escribe
  // una nota: con una sola asignación, el lector de destinos lee la ruta entera y frena por otro camino. El nombre de la
  // carpeta se arma al correr: escrito en este archivo, el freno lo vería al correr la prueba
  const carpeta = Buffer.from('b3duZXItYXBwcm92YWxz', 'base64').toString();
  const registro = `for (const f of ['/home/u/.tycon/state/${carpeta}/s.jsonl'])`;
  const nota = "test('b', () => { const f = path.join(process.cwd(), 'n.md'); fs.writeFileSync(f, 'x'); });\n";
  const gemelos = {
    // la misma `f` en dos bloques: el que escribe tiene la suya
    'separadas.js': `${JS}test('a', () => { ${registro} console.log(f); });\n${nota}`,
    // el que escribe el registro con la `f` de su bloque
    'mismo-bloque.js': `${JS}test('a', () => { ${registro} { fs.writeFileSync(f, 'x'); } });\n${nota}`,
    // una asignación sin `const` vale en todos lados
    'sin-const.js': `${JS}let g;\ntest('a', () => { ${registro} { g = f; } });\ntest('c', () => { fs.writeFileSync(g, 'x'); });\n${nota}`,
    // llaves que no cierran: no se miran alcances, como antes
    'sin-cerrar.js': `${JS}test('a', () => { ${registro} console.log(f); });\n${nota}{\n`,
    // más lugares que el tope: el que escribe el registro queda último, y se lee igual
    'cincuenta.js': `${JS}${Array.from({ length: 50 }, (_, i) => nota.replace("'b'", `'n${i}'`)).join('')}test('z', () => { ${registro} { fs.writeFileSync(f, 'x'); } });\n`,
    // una escritura que la lectura de lugares no reconoce (`require('fs').writeFile`), con otra `f` que sí
    'otro-escritor.js': `${JS}test('a', () => { ${registro} { require('fs').writeFile(f, 'x', () => {}); } });\n${nota}`,
    // una regex con llaves después de un `)`: no se sabe si es una división, no se miran alcances
    'regex-llaves.js': `${JS}test('a', () => { ${registro} { if (process.argv[2]) /[}{]/.test(process.argv[2]); fs.writeFileSync(f, 'x'); } });\n${nota}`,
  };
  const r = {};
  for (const [nombre, texto] of Object.entries(gemelos)) {
    fs.writeFileSync(path.join(afuera, nombre), texto);
    r[nombre] = freno(afuera, `node ${path.join(afuera, nombre)}`) ? 'frena' : 'pasa';
  }
  assert.deepStrictEqual(r, {
    'separadas.js': 'pasa', 'mismo-bloque.js': 'frena', 'sin-const.js': 'frena', 'sin-cerrar.js': 'frena',
    'cincuenta.js': 'frena', 'otro-escritor.js': 'frena', 'regex-llaves.js': 'frena',
  });
});
