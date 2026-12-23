'use strict';
/**
 * exam-lab.js — el laboratorio del examen periódico: el banco de juguete, los ejecutables falsos y las formas de correr
 * el examen. Lo comparten periodic-exam.test.js y periodic-exam-mac.test.js (los casos de la tarea programada de la Mac).
 *
 * Quien lo usa llama a `limpiar()` al terminar (`test.after`) y a `revisarEjecutables()` en su último caso.
 */
// stable-data: los reportes de juguete llevan la hora de ahora porque el aviso da por viejo uno de hace días; ningún caso
// compara un sha ni una hora contra un valor fijo.
// reloj: el runner falso se queda ocupado a propósito (modos `slow` y `stderr-split`); acá nada afirma una duración.
// casa-de-prueba: cada banco trae su HOME, y qué hace el examen según la HOME que recibe es lo que los casos prueban.
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');
const { windowsShim } = require('./fake-tool.js');
const { slashPath } = require('./path-forms.js');

const TCG = path.resolve(__dirname, '..', '..', '..');
const EXAMEN = path.join(TCG, 'scripts', 'controls-bench', 'periodic-exam.js');
const NOTICE = path.join(TCG, 'scripts', 'hooks', 'bench-notice.js');
const E = require(EXAMEN);
const RT = require(path.join(TCG, 'scripts', 'lib', 'result-travel.js'));
const EN_WINDOWS = process.platform === 'win32';
const EXE = EN_WINDOWS ? '.exe' : '';

// El estado renombrado a inglés: el nombre viejo sale del mapa (no se escribe literal).
// En la copia pública el mapa no viaja: esos casos se saltean con motivo (sin nombre viejo no hay nada que migrar).
const MAPA = (() => { try { return JSON.parse(fs.readFileSync(path.join(TCG, 'scripts', 'lib', 'renames.json'), 'utf8')); } catch (_) { return null; } })();
const SIN_MAPA = !MAPA && 'copia pública: sin el mapa de renombres no hay nombre viejo';
function viejoD2(nuevo) {
  const e = MAPA.entries.find((x) => x.batch === 'D2' && x.new.endsWith(`/${nuevo}`));
  assert.ok(e, `el mapa no tiene la entrada D2 de ${nuevo}`);
  return path.basename(e.old);
}

const DIA = 24 * 60 * 60 * 1000;
const haceDias = (n) => new Date(Date.now() - n * DIA).toISOString();

// El git del dev (core.hooksPath global, firmas, plantillas) no puede decidir el resultado de un
// caso: cada suite corre con una config global vacía y propia.
const GITCFG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'examen-git-')), 'gitconfig');
fs.writeFileSync(GITCFG, '');
process.env.GIT_CONFIG_GLOBAL = GITCFG;
process.env.GIT_CONFIG_NOSYSTEM = '1';

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Andamio: un banco de trabajo aislado con HOME propio, repo git propio y runner falso.
// ─────────────────────────────────────────────────────────────────────────────────────────────

const TMPS = [path.dirname(GITCFG)];
/** Borra las carpetas temporales del laboratorio y las que un caso sumó a `TMPS`. */
function limpiar() { for (const d of TMPS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* */ } } }

// La plantilla del banco: el repo con sus reportes y su primer commit, y su remoto con main empujado. Se arma UNA vez por
// suite (cada armado son ~8 procesos de git, ~160 ms) y cada banco la copia (~30 ms). Lo que se copia es lo mismo que
// armaba cada banco: los reportes llevan la hora de la plantilla, de minutos antes, que el aviso sigue leyendo como
// «recién» (los da por viejos a los días).
const PLANTILLAS = new Map();
function plantilla(conRemoto) {
  if (PLANTILLAS.has(conRemoto)) return PLANTILLAS.get(conRemoto);
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'examen-plantilla-'));
  TMPS.push(raiz);
  const repo = path.join(raiz, 'repo');
  const remoto = path.join(raiz, 'remoto.git');
  fs.mkdirSync(path.join(repo, 'scripts', 'controls-bench', '.bench'), { recursive: true });
  // 🔴 Los reportes nocturnos (banco y suites) que el aviso lee por default son los del REPO REAL:
  //    viajan por git y cambian cada noche. Sin aislarlos, un caso mide la máquina y no el aviso:
  //    T51 se pondría rojo si el motivo de una suite AJENA en rojo trajera «no medido».
  //    Acá van frescos y limpios, que es cuando el aviso calla sobre ellos.
  const reporteSuites = path.join(repo, 'scripts', 'controls-bench', 'ultimo-suites.json');
  const reporteBanco = path.join(repo, 'scripts', 'controls-bench', 'ultimo-banco.json');
  fs.writeFileSync(reporteSuites, JSON.stringify({ kind: 'bash-tests', ts: new Date().toISOString(), origen: 'banco-falso', corridas: 1, failures: [] }));
  fs.writeFileSync(reporteBanco, JSON.stringify({ ts: new Date().toISOString(), ran: 1, failed: 0, skipped: 0, nomedido: 0, parityBreaks: 0, baselineRegressions: 0 }));

  // Repo git de verdad: el staging selectivo y el push con reintento no se pueden simular.
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' });
  execFileSync('git', ['init', '-q', '-b', 'main', repo], { stdio: 'pipe' });
  git('config', 'user.email', 'b@b');
  git('config', 'user.name', 'banco');
  fs.writeFileSync(path.join(repo, '.gitignore'), 'scripts/controls-bench/.bench/\n');
  fs.writeFileSync(path.join(repo, 'README.md'), 'repo de prueba\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'base');
  if (conRemoto) {
    execFileSync('git', ['init', '-q', '--bare', remoto], { stdio: 'pipe' });
    git('remote', 'add', 'origin', slashPath(remoto));
    git('push', '-q', '-u', 'origin', 'main');
  }

  const p = { repo, remoto: conRemoto ? remoto : null };
  PLANTILLAS.set(conRemoto, p);
  return p;
}

/** Copia la plantilla al banco: el repo (y su remoto, con la dirección del remoto apuntando a la copia). */
function copiarPlantilla(conRemoto, repo, remoto) {
  const p = plantilla(conRemoto);
  fs.cpSync(p.repo, repo, { recursive: true });
  if (!p.remoto) return;
  fs.cpSync(p.remoto, remoto, { recursive: true });
  const cfg = path.join(repo, '.git', 'config');
  const texto = fs.readFileSync(cfg, 'utf8');
  // con `/` en los dos: git guarda escapada una ruta con `\`, y no se encontraría
  const escrito = slashPath(p.remoto);
  assert.ok(texto.includes(escrito), 'la plantilla nombra su remoto en .git/config');
  fs.writeFileSync(cfg, texto.split(escrito).join(slashPath(remoto)));
}

// Los ejecutables falsos. En macOS la PRIMERA ejecución de un archivo recién escrito cuesta ~250 ms (el sistema lo
// revisa; la segunda, 4 ms; una copia vuelve a pagar). Cada contenido se escribe una vez y cada caso recibe un enlace
// duro con su nombre y en su carpeta: el mismo archivo, ya revisado. Ningún caso reescribe uno de estos ni le cambia los
// permisos después de armarlo (lo haría para todos los que lo comparten): por eso nace de sólo lectura, y T99, al final
// de la suite, comprueba que todos siguen como se escribieron. El binario de node NO va por acá (ver binDeNode).
const EJECUTABLES = new Map();
let COMPARTIDOS = null;
function ejecutable(destino, contenido, { lanzable = true } = {}) {
  if (!COMPARTIDOS) { COMPARTIDOS = fs.mkdtempSync(path.join(os.tmpdir(), 'examen-ejecutables-')); TMPS.push(COMPARTIDOS); }
  let fuente = EJECUTABLES.get(contenido);
  if (!fuente) {
    fuente = path.join(COMPARTIDOS, `e${EJECUTABLES.size}`);
    fs.writeFileSync(fuente, contenido);
    // de sólo lectura: un caso que lo reescriba falla en el acto (lo cambiaría para todos); T99 mira el final
    fs.chmodSync(fuente, 0o555);
    EJECUTABLES.set(contenido, fuente);
  }
  fs.rmSync(destino, { force: true });
  fs.linkSync(fuente, destino);
  // Windows no lanza un guion: el examen encuentra el `.exe` que queda al lado (por eso los nombres van sin extensión). Un
  // gancho de git no lo necesita: lo corre git
  if (lanzable) windowsShim(destino);
  return destino;
}
function banco(opts = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'examen-'));
  TMPS.push(raiz);
  const casa = path.join(raiz, 'casa');
  const repo = path.join(raiz, 'repo');
  const remoto = path.join(raiz, 'remoto.git');
  fs.mkdirSync(path.join(casa, '.claude', '.tycon-pipeline'), { recursive: true });
  const reporteSuites = path.join(repo, 'scripts', 'controls-bench', 'ultimo-suites.json');
  const reporteBanco = path.join(repo, 'scripts', 'controls-bench', 'ultimo-banco.json');
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' });
  copiarPlantilla(opts.remoto !== false, repo, remoto);

  const cfg = Object.assign({
    designated_machine: 'Devas-Mac-mini',
    days_between_runs: 3,
    scheduled_days: ['tuesday', 'friday'],
    hour: '02:00',
  }, opts.config || {});
  const rutaCfg = path.join(repo, 'exam-config.json');
  fs.writeFileSync(rutaCfg, JSON.stringify(cfg, null, 2));

  // Runner FALSO. `modo` decide cómo se porta; siempre deja rastro de sus argumentos para que un
  // caso pueda afirmar QUÉ se le pidió (que corrió completo y con las dos herramientas).
  const rutaRunner = path.join(raiz, 'runner-falso.js');
  const bitacora = path.join(raiz, 'argv-del-runner.json');
  fs.writeFileSync(rutaRunner, [
    'const fs=require("fs");',
    `fs.writeFileSync(${JSON.stringify(bitacora)}, JSON.stringify(process.argv.slice(2)));`,
    'const i=process.argv.indexOf("--json");',
    `const modo=${JSON.stringify(opts.modoRunner || 'green')};`,
    'if(modo==="dies"){process.exit(1);}',
    'if(modo==="lies"){process.exit(0);}',   // sale 0 pero NO escribe el reporte
    'if(modo==="stderr"){process.stderr.write(process.env.RUNNER_ERR||"");process.exit(1);}',   // se cae con su error
    // el mismo error en dos escrituras, cortado en el byte RUNNER_CUT (en medio de un carácter de varios bytes)
    'if(modo==="stderr-split"){const b=Buffer.from(process.env.RUNNER_ERR||"");const k=Number(process.env.RUNNER_CUT);fs.writeSync(2,b.subarray(0,k));const t=Date.now();while(Date.now()-t<200);fs.writeSync(2,b.subarray(k));process.exit(1);}',
    // El criterio de "qué no se pudo medir" NO se copia acá: se usa el módulo real.
    `const {rubrosNoMedidos}=require(${JSON.stringify(path.join(TCG, 'scripts', 'controls-bench', 'unmeasured-categories.js'))});`,
    'const noMedido=(tool,runs)=>{const nm=rubrosNoMedidos({tool,runs});const o={};if(nm.inestables)o.inestables=nm.inestables;if(nm.paridad)o.paridad=nm.paridad;return Object.keys(o).length?{no_medido:o}:{};};',
    'if(modo==="empty"){if(i>=0)fs.writeFileSync(process.argv[i+1],JSON.stringify({ts:new Date().toISOString(),tool:"claude",runs:1,failed:0,criterio:0,inestables:null,erroresDeCorrida:0,fugas:0,artefactos:0,parityBreaks:null,paridadReal:null,baselineRegressions:0,results:{},...noMedido("claude",1)}));process.exit(0);}',
    // un rojo de criterio en la primera ejecución; al repetirlo (`--only`), `flaky` acierta y `steady` vuelve a fallar
    'if(modo==="flaky"||modo==="steady"){',
    `  fs.appendFileSync(${JSON.stringify(bitacora)}+".llamadas", JSON.stringify(process.argv.slice(2))+"\\n");`,
    '  const pasa=modo==="flaky"&&process.argv.includes("--only");',
    '  const v=pasa?{pass:true,clase:"ok"}:{pass:false,clase:"criterio",failures:["no marcó la regla"]};',
    '  const res={"adv::caso-1":{type:"must-flag",tools:{claude:v}}};',
    '  if(!process.argv.includes("--only")) res["adv::caso-2"]={type:"must-pass",tools:{claude:{pass:true,clase:"ok"}}};',
    '  const c={ts:new Date().toISOString(),tool:"claude",runs:1,failed:pasa?0:1,criterio:pasa?0:1,inestables:null,erroresDeCorrida:0,fugas:0,artefactos:0,varianzaDeclarada:0,parityBreaks:null,paridadReal:null,paridadPorInestabilidad:null,baselineRegressions:0,skippedMcp:0,alcance:"vida",results:res,...noMedido("claude",1)};',
    '  if(i>=0)fs.writeFileSync(process.argv[i+1],JSON.stringify(c));process.exit(pasa?0:1);',
    '}',
    'const casos={"a|claude":{},"b|claude":{},"c|claude":{}};',
    // 🔴 `--tool both` = DOS ranuras por caso (una por herramienta). Con 3 casos hay 6 ranuras:
    // 3 errores = UNA herramienta entera caída (la otra midió) · 6 = las dos.
    'const N=3, RANURAS=6;',
    'const err = modo==="all-error" ? RANURAS : modo==="one-tool-down" ? N : 0;',
    'const skip = modo==="all-skipped" ? RANURAS : modo==="mcp-partly-missing" ? N : 0;',
    'if(modo==="slow"){const t=Date.now();while(Date.now()-t<2500);}',
    `if(modo==="slow"){fs.appendFileSync(${JSON.stringify(bitacora)}+".pids", process.pid+"\\n");}`,
    'const TOOL = process.env.BENCH_TOOL || "claude";',
    'const RUNS=(TOOL==="both"?3:1); const nm=rubrosNoMedidos({tool:TOOL,runs:RUNS}); const mi=nm.inestables===null, mp=nm.paridad===null;',
    'const cuerpo={ts:new Date().toISOString(),tool:TOOL,runs:RUNS,failed:err,criterio:(err||skip?0:1),inestables:(mi?(err||skip?0:1):null),fugas:0,artefactos:0,',
    '  erroresDeCorrida:err,varianzaDeclarada:0,parityBreaks:(mp?(err||skip?0:1):null),paridadReal:(mp?(err||skip?0:1):null),',
    '  paridadPorInestabilidad:(mp?0:null),baselineRegressions:0,skippedMcp:skip,alcance:"completo",results:casos,...noMedido(TOOL,RUNS)};',
    'if(i>=0)fs.writeFileSync(process.argv[i+1],JSON.stringify(cuerpo));',
    'process.exit(modo==="red"?1:0);',
  ].join('\n'));

  // Sonda FALSA de sesión: `ok` responde, `expired` sale con error de autenticación.
  const rutaSonda = path.join(raiz, 'sonda-falsa');
  ejecutable(rutaSonda, opts.sonda === 'expired'
    ? '#!/bin/sh\necho "Invalid API key · Please run /login" >&2\nexit 1\n'
    : '#!/bin/sh\necho ok\nexit 0\n');

  return { raiz, casa, repo, remoto, rutaCfg, rutaRunner, rutaSonda, bitacora, git, reporteSuites, reporteBanco,
    // el reporte se guarda en la carpeta de estado de la casa y viaja desde ahí: el clon no se toca
    reporteQueViaja: RT.keptPath('exam', E.RUTA_REPORTE_QUE_VIAJA, casa),
    intento: path.join(repo, 'scripts', 'controls-bench', '.bench', 'examen-intento.json'),
    sello: path.join(casa, '.claude', '.tycon-pipeline', 'periodic-exam-last-run'),
    lock: path.join(repo, 'scripts', 'controls-bench', '.bench', 'examen.lock') };
}

const escribir = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2)); };

/** El PATH exacto con el que launchd lanza sus trabajos programados. En Windows, uno igual de pobre: el sistema y git. */
const PATH_DE_LAUNCHD = EN_WINDOWS
  ? [path.join(process.env.SystemRoot, 'System32'), path.dirname(spawnSync('where', ['git'], { encoding: 'utf8' }).stdout.split(/\r?\n/)[0])].join(path.delimiter)
  : '/usr/bin:/bin:/usr/sbin:/sbin';

/**
 * Una copia del node `origen` en `destino` (un clon en APFS). Un node que carga su librería aparte (el de Homebrew:
 * `@rpath/libnode.*.dylib`, buscada en `../lib` junto al binario) no arranca copiado solo: la copia lleva también esa
 * librería, en el mismo lugar relativo.
 */
function copiarNode(origen, destino) {
  fs.copyFileSync(origen, destino, fs.constants.COPYFILE_FICLONE);
  fs.chmodSync(destino, 0o755);
  const libReal = path.join(path.dirname(fs.realpathSync(origen)), '..', 'lib');
  let libs = [];
  try { libs = fs.readdirSync(libReal).filter((n) => /^libnode\..*dylib$/.test(n)); } catch (_) { /* sin librería aparte */ }
  if (!libs.length) return;
  const libCopia = path.join(path.dirname(destino), '..', 'lib');
  fs.mkdirSync(libCopia, { recursive: true });
  for (const n of libs) if (!fs.existsSync(path.join(libCopia, n))) fs.copyFileSync(path.join(libReal, n), path.join(libCopia, n), fs.constants.COPYFILE_FICLONE);
}

/** Un bin/ con node y —según el caso— `claude` y `codex` al lado, como el bin de nvm. */
function binDeNode(b, { conHerramientas = true, real: rutaReal = process.execPath } = {}) {
  const bin = path.join(b.raiz, 'bin-falso');
  fs.mkdirSync(bin, { recursive: true });
  const nodeFalso = path.join(bin, `node${EXE}`);
  // 🔴 UNA COPIA, NUNCA UN ENLACE AL NODE REAL. Con un enlace duro, al llamar esto dos veces sobre el mismo
  // banco el `copyFileSync` de respaldo copiaría el binario real sobre sí mismo: los bytes quedan iguales, pero macOS
  // da por inválida su firma y mata con 137 a todo proceso que lance ese node, en toda la máquina, hasta que se
  // reemplaza el archivo. Es una copia con inodo propio (en APFS, un clon: instantáneo), se reusa si ya está, y
  // antes de escribir se comprueba que el destino no sea el node que corre: si lo es, la prueba falla en seco.
  const real = fs.statSync(rutaReal);
  const esElReal = (p) => { try { const st = fs.statSync(p); return st.ino === real.ino && st.dev === real.dev; } catch (_) { return false; } };
  if (esElReal(nodeFalso)) throw new Error(`binDeNode: ${nodeFalso} es el node real (${rutaReal}); no se escribe sobre él`);
  if (!fs.existsSync(nodeFalso)) copiarNode(rutaReal, nodeFalso);
  if (conHerramientas) {
    // La forma REAL de cada una: `claude` es un binario nativo — acá un sh
    // alcanza —; `codex` es un script `#!/usr/bin/env node`, y ésa es la trampa que el caso tiene
    // que ejercer: bajo el PATH mínimo `env` no encuentra `node` y sale 127 AUNQUE el spawn haya
    // sido por ruta absoluta. Sin la reparación del PATH, este fixture pone rojo a T46.
    ejecutable(path.join(bin, 'claude'), '#!/bin/sh\necho ok\nexit 0\n');
    ejecutable(path.join(bin, 'codex'), '#!/usr/bin/env node\nconsole.log("ok");\n');
  }
  return nodeFalso;
}

/** Corre el examen COMO LO CORRE LAUNCHD: PATH mínimo y sin la sonda inyectada. */
function correrComoLaunchd(b, nodeFalso, args = [], extraEnv = {}) {
  return spawnSync(nodeFalso, [EXAMEN, ...args], {
    encoding: 'utf8',
    env: Object.assign({
      PATH: PATH_DE_LAUNCHD,          // ← el entorno de launchd
      HOME: b.casa,
      USERPROFILE: b.casa,
      TYCON_EXAM_CONFIG: b.rutaCfg,
      TYCON_EXAM_RUNNER: b.rutaRunner,
      TYCON_EXAM_REPO: b.repo,
      TYCON_EXAM_MACHINE: 'Devas-Mac-mini',
      // 🔴 SIN TYCON_EXAM_PROBE*: el caso existe para ejercer la resolución REAL. Inyectar la
      // sonda saltearía justo la línea que falló.
    }, extraEnv),
  });
}

function instalarEn(b, maquina, extra = []) {
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const launchctlFalso = path.join(b.raiz, 'launchctl-falso.sh');
  ejecutable(launchctlFalso, '#!/bin/sh\necho "$@" >> "$LAUNCHCTL_LOG"\nexit 0\n');
  // 🔴 Con las herramientas SIMULADAS al lado de un node falso. --install-task se NIEGA si no alcanza a `claude` y `codex`;
  // con el node REAL, el test pasaría en una máquina con las dos instaladas y fallaría —ENOENT del plist
  // en T25b/T33/T34— en cualquiera sin `codex`. Lo que se prueba acá es
  // el instalador, no la máquina: las herramientas las provee el fixture, como en T48.
  const nodeFalso = fs.existsSync(path.join(b.raiz, 'bin-falso', 'node'))
    ? path.join(b.raiz, 'bin-falso', 'node')
    : binDeNode(b);
  // La HOME del banco se declara la del usuario: sin eso --install-task no toca launchd desde una
  // HOME que no es la real, y estos casos existen justo para probar la instalación.
  const r = correrComoLaunchd(b, nodeFalso, ['--install-task', ...extra], {
    TYCON_EXAM_MACHINE: maquina,
    TYCON_EXAM_LAUNCHAGENTS: agentes,
    TYCON_EXAM_REAL_HOME: b.casa,
    LAUNCHCTL_BIN: launchctlFalso,
    LAUNCHCTL_LOG: path.join(b.raiz, 'launchctl.log'),
  });
  return { r, plist: path.join(agentes, 'ar.com.tycon.examen-periodico.plist'), agentes };
}

/** Un árbol instalado de juguete: el código del examen y del aviso, con la configuración pública (nadie designado). */
function arbolInstalado(raiz) {
  const arbol = path.join(raiz, 'arbol-instalado');
  for (const d of [['scripts', 'lib'], ['scripts', 'setup', 'harness']]) {
    fs.cpSync(path.join(TCG, ...d), path.join(arbol, ...d), { recursive: true });
  }
  const origen = path.join(TCG, 'scripts', 'controls-bench');
  const cb = path.join(arbol, 'scripts', 'controls-bench');
  fs.mkdirSync(cb, { recursive: true });
  for (const f of fs.readdirSync(origen)) if (f.endsWith('.js')) fs.copyFileSync(path.join(origen, f), path.join(cb, f));
  fs.writeFileSync(path.join(cb, 'exam-config.json'), JSON.stringify({ designated_machine: '', days_between_runs: 2, scheduled_days: ['tuesday', 'friday'], hour: '02:00' }));
  fs.mkdirSync(path.join(arbol, 'scripts', 'hooks'), { recursive: true });
  fs.copyFileSync(NOTICE, path.join(arbol, 'scripts', 'hooks', 'bench-notice.js'));
  return arbol;
}

/**
 * Una máquina con versión bajada que declara su clon de mantenimiento. El clon es el repo del banco (con su remoto), y
 * trae la configuración que designa la máquina. `release: false` = la máquina no usa la versión bajada.
 */
function maquinaConClonDeMantenimiento({ release = true } = {}) {
  const b = banco();
  const cfgDelClon = path.join(b.repo, 'scripts', 'controls-bench', 'exam-config.json');
  fs.writeFileSync(cfgDelClon, JSON.stringify({ designated_machine: 'Devas-Mac-mini', days_between_runs: 2, scheduled_days: ['tuesday', 'friday'], hour: '02:00' }));
  b.git('add', '-f', '--', 'scripts/controls-bench/exam-config.json');
  b.git('commit', '-q', '-m', 'la máquina designada');
  b.git('push', '-q', 'origin', 'main');
  const tycon = path.join(b.casa, '.tycon');
  if (release) escribir(path.join(tycon, 'state', 'harness-state.json'), { schema: 1, sources: [{ kind: 'release', version: '0.0.0' }] });
  escribir(path.join(tycon, 'config.json'), { paths: { maintainers: b.repo } });
  b.arbol = arbolInstalado(b.raiz);
  return b;
}

/** El ambiente de la máquina, sin ninguna variable que apunte el examen a un lugar: se alcanza sólo por la configuración. */
function ambienteDeLaMaquina(b, extra = {}) {
  const env = Object.assign({}, process.env, { HOME: b.casa, USERPROFILE: b.casa, TYCON_HOME: path.join(b.casa, '.tycon'), TYCON_NIGHTLY: '1' }, extra);
  for (const k of Object.keys(env)) if (/^TYCON_EXAM_(CONFIG|REPO|REPORT)$/.test(k) || env[k] === undefined) delete env[k];
  return env;
}

/** Una carpeta con `claude`, `codex` (`#!/usr/bin/env node`, con su node al lado) y, si se pide, `engram`. */
function herramientasEn(dir, { engram = false } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(path.join(dir, 'node'))) copiarNode(process.execPath, path.join(dir, 'node'));
  ejecutable(path.join(dir, 'claude'), '#!/bin/sh\necho ok\nexit 0\n');
  ejecutable(path.join(dir, 'codex'), '#!/usr/bin/env node\nconsole.log("ok");\n');
  if (engram) { ejecutable(path.join(dir, 'engram'), '#!/bin/sh\necho engram\nexit 0\n'); }
  return dir;
}

/**
 * Un shell de inicio falso: cuenta cuántas veces lo consultan, imprime ruido como un rc de verdad y corre el comando
 * que le pasan con el PATH dado. Se lo llama como `$SHELL -lic <comando>`.
 */
function shellDeInicio(b, pathDelUsuario) {
  const cuenta = path.join(b.raiz, 'shell-consultas.txt');
  const shell = path.join(b.raiz, 'shell-falso.sh');
  ejecutable(shell, `#!/bin/sh\necho x >> ${JSON.stringify(cuenta)}\necho "bienvenido: ruido del rc"\nPATH=${JSON.stringify(pathDelUsuario)}; export PATH\nshift\nexec /bin/sh -c "$1"\n`);
  return { shell, consultas: () => (fs.existsSync(cuenta) ? fs.readFileSync(cuenta, 'utf8').split('\n').filter(Boolean).length : 0) };
}

const rutaDeLaAnotacion = (b) => path.join(b.casa, '.claude', '.tycon-pipeline', 'exam-tools.json');

const leerAnotacion = (b) => JSON.parse(fs.readFileSync(rutaDeLaAnotacion(b), 'utf8'));

/** Los ejecutables falsos compartidos siguen como se escribieron: ningún caso los cambió para los demás. */
function revisarEjecutables() {
  assert.ok(EJECUTABLES.size > 0, 'la suite no armó ningún ejecutable compartido');
  for (const [contenido, fuente] of EJECUTABLES) {
    assert.strictEqual(fs.readFileSync(fuente, 'utf8'), contenido, `${fuente}: alguien lo reescribió`);
    // en Windows no hay bit de ejecución: el archivo de sólo lectura se ve como 444
    const modoEsperado = process.platform === 'win32' ? 0o444 : 0o555;
    assert.strictEqual(fs.statSync(fuente).mode & 0o777, modoEsperado, `${fuente}: alguien le cambió los permisos`);
  }
}

module.exports = {
  TCG, EXAMEN, NOTICE, E, RT, EN_WINDOWS, EXE, SIN_MAPA, viejoD2, DIA, haceDias, TMPS, limpiar, ejecutable, revisarEjecutables, banco, escribir,
  PATH_DE_LAUNCHD, copiarNode, binDeNode, correrComoLaunchd, instalarEn, arbolInstalado, maquinaConClonDeMantenimiento, ambienteDeLaMaquina,
  herramientasEn, shellDeInicio, rutaDeLaAnotacion, leerAnotacion,
};
