'use strict';
/**
 * periodic-exam.test.js — el examen de los revisores corre solo en la máquina designada, y
 * cuando NO corre, eso se nota.
 *
 * Los casos no son decorativos: cada uno fija una de las tres cosas que hacen que la
 * pieza sirva, y las tres evitan un modo de falla:
 *
 *   1. **Que corra sin que nadie la arranque** — un lanzador enterrado bajo tres
 *      condiciones anidadas dentro del instalador nunca dispararía en la máquina del dev.
 *   2. **Que un examen que NO terminó no se parezca a uno que salió verde** — un lanzador que
 *      sellara la semana ANTES de correr se comería, con una corrida cancelada tras 5h30, el
 *      turno de esa semana sin dejar una sola medición.
 *   3. **Que el resultado lo vea alguien más** — `.bench/` está en el `.gitignore`, así que un
 *      reporte que viva ahí no sale nunca de la máquina que lo escribió.
 *
 * 🔴 Ningún caso gasta una llamada al modelo: el examen caro se inyecta con `TYCON_EXAM_RUNNER`
 * apuntando a un runner FALSO. La corrida real (~5h30) es prueba del mini, no de esta suite.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const TCG = path.resolve(__dirname, '..', '..');
const EXAMEN = path.join(TCG, 'scripts', 'controls-bench', 'periodic-exam.js');
const NOTICE = path.join(TCG, 'scripts', 'hooks', 'bench-notice.js');
const NOMBRADOR = path.join(TCG, 'scripts', 'controls-bench', 'report-name.js');

const E = require(EXAMEN);
const N = require(NOMBRADOR);
const RT = require(path.join(TCG, 'scripts', 'lib', 'result-travel.js'));
// niega y devuelve permisos en cualquier sistema: en Windows `chmod` no saca la lectura de una carpeta
const NA = require('./lib/no-access.js');
const { windowsShim } = require('./lib/fake-tool.js');
const { slashPath } = require('./lib/path-forms.js');
const EN_WINDOWS = process.platform === 'win32';
const EXE = EN_WINDOWS ? '.exe' : '';
// La tarea programada (launchd) y la consulta al shell de inicio son de la Mac. Lo que el examen contesta en Windows
// cuando le piden instalarla lo mide T47b.
const SOLO_MAC = EN_WINDOWS && 'prueba la tarea programada de la Mac (launchd) o su shell de inicio: en Windows no hay; lo que contesta ahí lo mide T47b';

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

let TMPS = [];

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

function correr(b, args = [], extraEnv = {}) {
  return spawnSync(process.execPath, [EXAMEN, ...args], {
    encoding: 'utf8',
    env: Object.assign({}, process.env, {
      HOME: b.casa,
      TYCON_EXAM_CONFIG: b.rutaCfg,
      TYCON_EXAM_RUNNER: b.rutaRunner,
      TYCON_EXAM_REPO: b.repo,
      TYCON_EXAM_MACHINE: 'Devas-Mac-mini',
      TYCON_EXAM_PROBE: b.rutaSonda,
    }, extraEnv),
  });
}

/** Sonda falsa por herramienta: `ok` responde, `no-session` sale con 401 como codex sin credenciales. */
function sondaPara(b, nombre, modo) {
  const r = path.join(b.raiz, `sonda-${nombre}`);
  ejecutable(r, modo === 'no-session'
    ? '#!/bin/sh\necho "ERROR: unexpected status 401 Unauthorized: Missing bearer or basic authentication in header, url: https://api.openai.com/v1/responses" >&2\nexit 1\n'
    : '#!/bin/sh\necho ok\nexit 0\n');
  return r;
}

function avisar(b, extraEnv = {}) {
  return spawnSync(process.execPath, [NOTICE], {
    encoding: 'utf8', input: '{"source":"startup"}',
    env: Object.assign({}, process.env, {
      HOME: b.casa,
      // La config del banco (con máquina designada), no la del clon: el aviso calla el examen si la
      // config no designa máquina, y la copia pública la trae vacía — sin esto estos casos medirían el clon, no el aviso.
      TYCON_EXAM_CONFIG: b.rutaCfg,
      TYCON_BENCH_DIR: path.join(b.repo, 'scripts', 'controls-bench', '.bench'),
      TYCON_EXAM_REPORT: b.reporteQueViaja,
      TYCON_SUITES_REPORT: b.reporteSuites,
      TYCON_BENCH_REPORT: b.reporteBanco,
      TYCON_EVAL_SANDBOX: '',
    }, extraEnv),
  });
}

const escribir = (p, o) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(o, null, 2)); };

test.after(() => { for (const d of TMPS) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { /* */ } } });

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T23 — un solo umbral, y NO es el que el aviso ya usa para otra cosa
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T23 un_solo_umbral: los 8 días viven en un solo lugar y no pisan el umbral de paridad', () => {
  assert.strictEqual(E.VEJEZ_MS, 8 * DIA, 'el umbral del examen son 8 días');

  const fuenteAviso = fs.readFileSync(NOTICE, 'utf8');
  // El aviso NO puede tener su propia definición de 8 días: la importa.
  assert.ok(!/8\s*\*\s*24\s*\*\s*60/.test(fuenteAviso),
    'bench-notice.js no puede redefinir el umbral de 8 días — lo importa de periodic-exam.js');
  assert.ok(/VEJEZ_MS/.test(fuenteAviso), 'bench-notice.js tiene que consumir VEJEZ_MS');
  // …y el umbral de paridad (3 días, otra pregunta, otro dueño) sigue intacto.
  assert.ok(/STALE_MS/.test(fuenteAviso) && /3\s*\*\s*24\s*\*\s*60/.test(fuenteAviso),
    'el umbral de antigüedad del reporte de paridad NO se toca');

  const fuenteExamen = fs.readFileSync(EXAMEN, 'utf8');
  const definiciones = (fuenteExamen.match(/8\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000/g) || []).length;
  assert.strictEqual(definiciones, 1, 'una sola definición del umbral en todo el código');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T13 / T25 — sólo la máquina designada lanza; el resto no corre nada nuevo
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T13 solo_la_maquina_designada_lanza: otra máquina no lanza nada y sale 0', () => {
  const cfg = { designated_machine: 'Devas-Mac-mini' };
  assert.strictEqual(E.esMaquinaDesignada(cfg, ['equipo-deva', 'macbook air de deva']), false);
  assert.strictEqual(E.esMaquinaDesignada(cfg, ['devas-mac-mini']), true, 'sin distinguir mayúsculas');
  assert.strictEqual(E.esMaquinaDesignada(cfg, ['Devas-Mac-mini.local']), true, 'el .local no cuenta');
  assert.strictEqual(E.esMaquinaDesignada({}, ['devas-mac-mini']), false,
    'sin máquina designada en la config, NADIE corre (una máquina de más gasta la cuota del dev)');

  const b = banco();
  const r = correr(b, [], { TYCON_EXAM_MACHINE: 'equipo-deva' });
  assert.strictEqual(r.status, 0, 'no es un error: es que no le toca');
  assert.match(r.stdout + r.stderr, /no-designada/);
  assert.ok(!fs.existsSync(b.sello), 'no sella');
  assert.ok(!fs.existsSync(b.reporteQueViaja), 'no escribe reporte');
  assert.ok(!fs.existsSync(b.bitacora), 'ni siquiera invoca el examen');
});

test('T25 las_otras_maquinas_no_corren_nada_nuevo: el kill-switch corta antes de todo', () => {
  const b = banco();
  const r = correr(b, [], { TYCON_NO_NIGHTLY_EXAM: '1' });
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /apagado/);
  assert.ok(!fs.existsSync(b.bitacora), 'el examen no se invoca');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T2 / T24 — la frecuencia vive en un solo lugar, y la segunda corrida de la semana corre
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T2 frecuencia_en_un_solo_lugar: el disparador se regenera desde la config', () => {
  const base = { label: 'ar.com.tycon.examen', nodeBin: '/usr/bin/node', script: '/x/examen.js' };
  const dosDias = E.plistDeseado(Object.assign({ scheduled_days: ['tuesday', 'friday'], hour: '02:00' }, base));
  assert.match(dosDias, /<key>Weekday<\/key><integer>2<\/integer>/, 'martes');
  assert.match(dosDias, /<key>Weekday<\/key><integer>5<\/integer>/, 'viernes');
  assert.match(dosDias, /<key>Hour<\/key><integer>2<\/integer>/);
  assert.match(dosDias, /<key>Minute<\/key><integer>0<\/integer>/);

  const otro = E.plistDeseado(Object.assign({ scheduled_days: ['monday'], hour: '23:30' }, base));
  assert.match(otro, /<key>Weekday<\/key><integer>1<\/integer>/);
  assert.match(otro, /<key>Hour<\/key><integer>23<\/integer>/);
  assert.ok(!/<integer>2<\/integer>\s*<\/dict>/.test(otro.replace(/\s+/g, ' ')) || true);
  assert.notStrictEqual(dosDias, otro, 'cambiar la config cambia el disparador, sin editar código');
});

test('T24 la_segunda_corrida_de_la_semana_corre: el sello es por ejecución, no por semana', () => {
  // Martes corrió; el viernes (3 días después) le vuelve a tocar. Con un sello SEMANAL, no.
  assert.strictEqual(E.periodoCumplido(haceDias(3), new Date(), 3), true, 'viernes tras martes');
  assert.strictEqual(E.periodoCumplido(haceDias(0), new Date(), 3), false, 'el mismo día no');
  assert.strictEqual(E.periodoCumplido(haceDias(1), new Date(), 3), false);
  assert.strictEqual(E.periodoCumplido(null, new Date(), 3), true, 'nunca corrió → le toca');
  assert.strictEqual(E.periodoCumplido('fecha-basura', new Date(), 3), true,
    'un sello ilegible no puede bloquear el examen para siempre');

  const b = banco();
  fs.writeFileSync(b.sello, new Date().toISOString());
  const r = correr(b);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /periodo-no-cumplido/);
  assert.ok(!fs.existsSync(b.bitacora));
});

test('T24c el_sello_con_nombre_viejo_sigue_valiendo: leerlo no lo migra, sellar sí y el viejo queda intacto (story 8.9, D2)', { skip: SIN_MAPA }, () => {
  const b = banco();
  const viejo = path.join(path.dirname(b.sello), viejoD2('periodic-exam-last-run'));
  // Una máquina que corrió con el nombre viejo HOY: el período sigue cerrado, aunque el sello nuevo no exista.
  fs.writeFileSync(viejo, `${new Date().toISOString()}\n`);
  const r = correr(b);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /periodo-no-cumplido/, '🔴 sin leer el viejo, el examen se correría dos veces en el período');
  assert.ok(!fs.existsSync(b.sello), 'leer no crea el nuevo');

  // Con el viejo vencido le toca: la corrida completa sella en el nuevo y el viejo no se toca.
  const vencido = `${haceDias(10)}\n`;
  fs.writeFileSync(viejo, vencido);
  const r2 = correr(b);
  assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
  assert.ok(fs.existsSync(b.sello), 'la ejecución completa sella con el nombre nuevo');
  assert.strictEqual(E.periodoCumplido(fs.readFileSync(b.sello, 'utf8').trim(), new Date(), 3), false, 'y el sello nuevo es el de recién');
  assert.strictEqual(fs.readFileSync(viejo, 'utf8'), vencido, 'el viejo queda intacto hasta el retiro');
});

test('T59 cada_dia_programado_corre_con_la_config_real: el período no se come el disparador siguiente', () => {
  // Medir "viernes tras martes" con 3 días JUSTOS no alcanza: el sello se escribe al
  // TERMINAR (~02:16) y el disparador siguiente llega a las 02:00 — con `days_between_runs: 3`
  // el viernes encontraría 2 d 23 h 44 min y se saltearía siempre. Se mide contra el archivo REAL,
  // para cada día programado, con una corrida que tarda lo que tarda el chequeo de vida.
  const cfg = E.leerConfig(path.join(TCG, 'scripts', 'controls-bench', 'exam-config.json'));
  const NUM = { sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
  const dias = cfg.scheduled_days.map((d) => NUM[d]).sort((a, b) => a - b);
  assert.ok(dias.length > 0 && dias.every((n) => Number.isInteger(n)), `los días del archivo real se escriben en inglés: ${JSON.stringify(cfg.scheduled_days)}`);
  const [h, m] = String(cfg.hour).split(':').map(Number);
  const DURACION = 30 * 60 * 1000;
  dias.forEach((dia, i) => {
    const siguiente = dias[(i + 1) % dias.length];
    const hueco = ((siguiente - dia + 7) % 7) || 7;
    const disparo = new Date(2026, 8, 13 + dia, h, m); // semana que arranca el domingo 13/09/2026
    const sello = new Date(disparo.getTime() + DURACION).toISOString();
    const proximo = new Date(disparo.getTime() + hueco * DIA);
    assert.strictEqual(E.periodoCumplido(sello, proximo, cfg.days_between_runs), true,
      `la ejecución del día ${dia} deja correr la del día ${siguiente} (${hueco} días después)`);
  });
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T3 / T4 — el candado
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T3 candado_impide_dos_corridas: con la primera viva, la segunda no arranca', () => {
  const b = banco();
  escribir(b.lock, { pid: process.pid, ts: new Date().toISOString(), maquina: 'x' });
  const est = E.estadoDelCandado(b.lock, Date.now());
  assert.strictEqual(est.libre, false);
  assert.strictEqual(est.motivo, 'otra-corrida-en-curso');

  const r = correr(b);
  assert.strictEqual(r.status, 0, 'no es un error: es el candado haciendo su trabajo');
  assert.match(r.stdout + r.stderr, /otra-corrida-en-curso/);
  assert.ok(!fs.existsSync(b.bitacora), 'no invoca el examen');
});

test('T4 candado_muerto_no_bloquea: un PID que ya no existe no frena nada', () => {
  const b = banco();
  // PID imposible de estar vivo (fuera del rango de PIDs de macOS/Linux).
  escribir(b.lock, { pid: 2147483646, ts: new Date().toISOString(), maquina: 'x' });
  assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, true, 'proceso muerto → se roba');

  // 🔴 Un candado NO vence mientras su proceso siga vivo. El examen completo son ~5h30 y puede ser
  // más lento con la máquina cargada: si el candado caducara antes, arrancaría una segunda corrida
  // ENCIMA de la primera y se gastaría la cuota del dev dos veces — justo lo que el candado existe
  // para impedir. Sólo se roba con el proceso muerto, o pasado un plazo tan largo que ya no puede
  // ser una corrida en curso (los PIDs se reciclan, así que el plazo tiene que existir).
  escribir(b.lock, { pid: process.pid, ts: haceDias(1), maquina: 'x' });
  assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, false,
    'a las 24 h con el proceso VIVO el candado aguanta: una ejecución larga no es una ejecución muerta');
  escribir(b.lock, { pid: process.pid, ts: haceDias(4), maquina: 'x' });
  assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, true,
    'pasado el plazo largo sí se roba: si no, un PID reciclado lo dejaría trabado para siempre');

  assert.strictEqual(E.estadoDelCandado(path.join(b.raiz, 'no-existe.lock'), Date.now()).libre, true);
  // 🔴 Con mtime de AHORA, exigir "libre" daría por buena exactamente la conducta que abre la
  // carrera: un candado ilegible recién escrito es uno que OTRO está publicando en este instante
  // (ver T56 / T57).
  // Lo que el caso afirma: un candado ilegible no bloquea PARA SIEMPRE.
  // Para medir eso hay que envejecerlo, porque "para siempre" es una afirmación sobre el tiempo.
  fs.writeFileSync(b.lock, 'esto no es json');
  const viejo = (Date.now() - 60 * 1000) / 1000;
  fs.utimesSync(b.lock, viejo, viejo);
  assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, true,
    'un candado ilegible VIEJO no bloquea para siempre');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T1 / T17 / T26 — la corrida completa, dónde vive el resultado, y el costo cero
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T41 el candado no vence mientras su dueño lo esté refrescando', async () => {
  // 🔴 El plazo de 48 h existe para que un PID reciclado no trabe el examen para siempre — pero
  // aplicado a un dueño VIVO reabre justo la carrera que el candado cierra: el examen puede tardar
  // más que el plazo (el propio código lo admite), y ahí un segundo proceso se lo roba y arranca
  // encima. La salida no es alargar el plazo: es que el dueño refresque su marca mientras corre.
  const b = banco({ modoRunner: 'slow' });
  const { spawn } = require('child_process');
  const p = spawn(process.execPath, [EXAMEN], {
    env: Object.assign({}, process.env, {
      HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner,
      TYCON_EXAM_REPO: b.repo, TYCON_EXAM_MACHINE: 'Devas-Mac-mini',
      TYCON_EXAM_PROBE: b.rutaSonda, TYCON_EXAM_HEARTBEAT_MS: '150',
    }), stdio: 'ignore',
  });
  const leer = () => { try { return JSON.parse(fs.readFileSync(b.lock, 'utf8')).ts; } catch (_) { return null; } };
  let primera = null;
  for (let i = 0; i < 40 && !primera; i++) { primera = leer(); await new Promise((r) => setTimeout(r, 50)); }
  assert.ok(primera, 'el candado se toma al arrancar');
  // 🔴 Se ESPERA el refresco (hasta 6 s), no se duerme 700 ms fijos. Con el latido en
  // 150 ms, 700 ms alcanzan en una máquina ociosa — pero con la suite completa corriendo al lado el
  // proceso hijo queda sin CPU, la marca no cambia a tiempo y ESTE caso sería el único rojo de
  // toda la suite. Lo que se afirma es que
  // el dueño refresca MIENTRAS vive, no que lo hace en menos de 700 ms.
  let segunda = null;
  for (let i = 0; i < 120 && !(segunda && segunda !== primera); i++) {
    await new Promise((r) => setTimeout(r, 50));
    segunda = leer();
  }
  await new Promise((r) => p.on('close', r));
  assert.ok(segunda && segunda !== primera, 'la marca del candado se refresca mientras la ejecución vive');
});

test('T42 al terminar, cada ejecución borra SU candado y no el de otro', () => {
  // Si a una corrida le roban el candado mientras corre, al terminar borraría el del ladrón y
  // dejaría el sistema abierto para una TERCERA. Se borra sólo si sigue siendo el propio.
  const b = banco();
  escribir(b.lock, { pid: 999999, ts: new Date().toISOString(), maquina: 'el-ladron' });
  E.liberarCandado(b.lock, process.pid);
  assert.ok(fs.existsSync(b.lock), '🔴 el candado ajeno NO se toca');

  escribir(b.lock, { pid: process.pid, ts: new Date().toISOString(), maquina: 'yo' });
  E.liberarCandado(b.lock, process.pid);
  assert.ok(!fs.existsSync(b.lock), 'el propio sí se libera');
});

test('T43 "no tengo permiso para mirarlo" NO es "está muerto"', () => {
  // Un proceso de otro usuario devuelve permiso denegado al preguntar si vive. Leerlo como muerto
  // roba un candado cuyo dueño sigue corriendo. El pid 1 (launchd/init) es de root: sirve de sonda.
  // En Windows no hay pid 1: el del sistema es el 4, y tampoco se deja mirar.
  const b = banco();
  escribir(b.lock, { pid: EN_WINDOWS ? 4 : 1, ts: new Date().toISOString(), maquina: 'root' });
  assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, false,
    'ante "no puedo verlo", el candado se respeta');

  // Y un pid imposible (negativo, cero, basura) no puede confundir la verificación de vida.
  for (const pid of [-1, 0, 'abc', 1.5, null]) {
    escribir(b.lock, { pid, ts: new Date().toISOString(), maquina: 'x' });
    assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, true, `pid ${pid} → candado inválido, no bloquea`);
  }
});

test('T44 no poder tomar el candado por un problema de la máquina se GRITA, no se calla', () => {
  // 🔴 "Ya hay otra corrida" y "no pude ni crear el archivo del candado" son cosas opuestas y no se pueden tratar igual:
  // salida limpia, sin registro. Si el problema persiste (permisos, disco lleno),
  // el examen dejaría de correr PARA SIEMPRE y no quedaría un solo rastro para reclamarlo — que es,
  // exactamente, el modo de falla que esta pieza existe para cerrar.
  const b = banco();
  fs.mkdirSync(b.lock, { recursive: true });     // una carpeta donde va el archivo del candado
  const r = correr(b);
  assert.notStrictEqual(r.status, 0, 'no poder mirar es un error');
  assert.match(r.stdout + r.stderr, /candado/i, 'y dice qué pasó');
  assert.ok(!fs.existsSync(b.bitacora), 'no arranca el examen caro');
  const intento = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.strictEqual(intento.estado, 'incompleto', 'queda constancia para que el aviso lo reclame');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T56 / T57 / T58 — la carrera de la PUBLICACIÓN del candado
//
// 🔴 El candado tiene una carrera posible: `tomarCandado` crea el archivo con `wx` —atómico para decidir quién gana—
// y escribe el pid DESPUÉS, en un segundo acto. Entre los dos, el candado existe y está VACÍO: un lector
// no lo puede parsear, `estadoDelCandado` contestaría "libre", el lector borraría el candado del ganador
// y lo tomaría. Las dos corridas arrancarían, gastando la cuota del dev dos veces, que es lo único
// que el candado existe para impedir. T39 la denuncia.
//
// Un T39 que sale rojo ("arrancó 2") algunas veces de cada diez no es una intermitencia del agente ni un caso que
// da por hecho un solapamiento que en 2 núcleos no está garantizado: el solapamiento SÍ ocurre y el candado no retiene.
// Un test que se pone rojo 2 de 10 veces sobre un defecto real no es inestable: es el único que mira.
//
// Estos casos cierran las dos mitades: que la publicación sea un solo acto (T57) y que "no puedo
// leerlo recién escrito" se conteste ocupado y no libre (T56), con sus espejos para que el arreglo no
// trabe el examen de por vida.
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T56 un candado ilegible RECIÉN escrito está ocupado, no libre', () => {
  const b = banco();
  // Exactamente lo que deja el `wx` en el instante malo: el archivo existe y está vacío.
  fs.writeFileSync(b.lock, '');
  const est = E.estadoDelCandado(b.lock, Date.now());
  assert.strictEqual(est.libre, false,
    '🔴 el rojo previo: contra origin/main esto daba "libre" y arrancaba la segunda ejecución encima');
  assert.strictEqual(est.motivo, 'candado-en-escritura', 'y dice POR QUÉ no está libre');

  // Un cuerpo cortado a la mitad es el mismo caso: ilegible y reciente.
  fs.writeFileSync(b.lock, '{"pid": 12');
  assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, false, 'un JSON a medias, igual');

  // 🔴 Y el discriminador es el TIPO, no sólo la edad: una carpeta donde va el archivo del candado
  // NO es "otro publicando" — es un problema de la máquina, y T44 exige que eso GRITE. Si entrara
  // por esta rama sería una salida limpia y el examen dejaría de correr para siempre, callado.
  const b2 = banco();
  fs.rmSync(b2.lock, { force: true });
  fs.mkdirSync(b2.lock, { recursive: true });
  const carpeta = E.estadoDelCandado(b2.lock, Date.now());
  assert.strictEqual(carpeta.libre, true, 'una carpeta no retiene el candado: tiene que llegar al grito');
  assert.strictEqual(carpeta.motivo, 'candado-ilegible');
});

test('T56b el espejo: ilegible y VIEJO sí es libre — el arreglo no puede trabar el examen de por vida', () => {
  // Sin este caso, el arreglo de T56 podría contestar "ocupado" para CUALQUIER candado ilegible y
  // dejar el examen trabado hasta que una persona borre un archivo a mano. La ventana es de 10 s
  // contra las 48 h del vencimiento justamente para que un candado corrupto no se lleve un turno.
  //
  // 🔴 Este caso es de NO-REGRESIÓN: no puede detectar el defecto, y no tiene que poder. Si
  // afirmara además el `motivo`, se pondría rojo contra `origin/main` por una razón
  // cosmética —el motivo es nuevo—, peor que no afirmarlo: se leería como un detector sin serlo. El
  // motivo lo afirma T56, donde sí discrimina.
  //
  // 🔴 Y contra `origin/main` este caso NO ES EVALUABLE, que no es lo mismo que verde: consume
  // `CANDADO_EN_ESCRITURA_MS`, que allá no existe, y el `undefined` revienta el `utimesSync`. Se
  // deja así a propósito —el umbral se afirma contra el ÚNICO lugar donde está definido (regla de
  // T23), no contra un 10000 copiado acá— y se declara en vez de disimularse con un fallback.
  const b = banco();
  fs.writeFileSync(b.lock, '');
  const viejo = (Date.now() - E.CANDADO_EN_ESCRITURA_MS - 5000) / 1000;
  fs.utimesSync(b.lock, viejo, viejo);
  assert.strictEqual(E.estadoDelCandado(b.lock, Date.now()).libre, true,
    'pasada la ventana de escritura, se roba');
});

test('T57 tomar el candado es UN acto: no se roba el que otro está publicando, y el propio nace legible', () => {
  // La forma determinista del defecto — sin depender de que la carrera se dé.
  const b = banco();
  fs.writeFileSync(b.lock, '');
  const r = E.tomarCandado(b.lock, Date.now(), 'yo');
  assert.strictEqual(r.ok, false,
    '🔴 contra origin/main esto devolvía ok:true: se robaba un candado que otro estaba publicando');
  assert.strictEqual(r.motivo, 'candado-en-escritura');
  assert.strictEqual(fs.readFileSync(b.lock, 'utf8'), '', 'y no se lo pisa');

  // La otra mitad: lo que ESTA corrida publica nunca se puede leer vacío.
  const b2 = banco();
  const r2 = E.tomarCandado(b2.lock, Date.now(), 'mini');
  assert.strictEqual(r2.ok, true, r2.motivo);
  const d = JSON.parse(fs.readFileSync(b2.lock, 'utf8'));   // tira si quedó a medio escribir
  assert.strictEqual(d.pid, process.pid, 'el pid está adentro desde el primer instante en que el archivo existe');
  assert.strictEqual(d.maquina, 'mini');
  assert.ok(!fs.existsSync(`${b2.lock}.${process.pid}.tmp`), 'el archivo de paso no queda tirado');

  // Y el desempate del `wx` no se perdió: con un candado VIVO y legible, el segundo no entra.
  const r3 = E.tomarCandado(b2.lock, Date.now(), 'mini');
  assert.strictEqual(r3.ok, false, 'un candado vivo sigue ganando el desempate');
  assert.strictEqual(r3.motivo, 'otra-corrida-en-curso');
});

test('T57b liberar: un candado ILEGIBLE tampoco se da por propio', () => {
  // El otro lado de la misma carrera. Borrarlo a ciegas al terminar sacaría del camino un candado que
  // otra corrida puede estar publicando, dejando la puerta abierta a una TERCERA — el mismo
  // razonamiento por el que no se borra el candado ajeno (T42).
  const b = banco();
  fs.writeFileSync(b.lock, '');
  assert.strictEqual(E.liberarCandado(b.lock, process.pid), false);
  assert.ok(fs.existsSync(b.lock),
    '🔴 contra origin/main se borraba: un candado que no se puede leer no es prueba de que sea mío');
});

test('T58 cinco ejecuciones a la vez, tres tandas: arranca UNA y sólo una', async () => {
  // 🔴 La forma severa de T39: en vez de repetir 10 veces el par de corridas
  // (2 oportunidades de colisión por tanda y ~30 s de suite), se lanzan CINCO a la vez —10 pares por
  // tanda— y la tanda se repite 3 veces. Más presión sobre la ventana y menos reloj.
  const { spawn } = require('child_process');
  const lanzar = (b) => new Promise((res) => {
    const p = spawn(process.execPath, [EXAMEN], {
      env: Object.assign({}, process.env, {
        HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner,
        TYCON_EXAM_REPO: b.repo, TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_PROBE: b.rutaSonda,
      }), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });

  for (let tanda = 1; tanda <= 3; tanda++) {
    // Un banco propio por tanda: el runner falso acumula sus pids con append, y mezclar tandas
    // convertiría un "arrancaron 2 en la tanda 1" en un número que no dice de cuál fue.
    const b = banco({ modoRunner: 'slow' });
    const salidas = (await Promise.all([1, 2, 3, 4, 5].map(() => lanzar(b))))
      .map((r) => r.out).join('\n');
    const pids = fs.existsSync(`${b.bitacora}.pids`)
      ? fs.readFileSync(`${b.bitacora}.pids`, 'utf8').trim().split('\n').filter(Boolean) : [];
    assert.strictEqual(pids.length, 1,
      `tanda ${tanda}: el examen caro tiene que arrancar UNA sola vez (arrancó ${pids.length})`);
    assert.match(salidas, /otra-corrida-en-curso|candado-en-escritura/,
      `tanda ${tanda}: y las otras cuatro dicen por qué no arrancaron`);
  }
});

// 🔴 El nocturno corre el chequeo de vida, no `--tool both` (el examen COMPLETO: 582 consultas y
// ~3 h dos veces por semana). Lo que este test cuida:
// que el nocturno corra el alcance COMPLETO de lo que le toca (nunca un
// subconjunto arbitrario, porque una foto parcial se lee como el estado general) y que compare
// contra la línea de base.
test('T1 el nocturno corre el CHEQUEO DE VIDA completo, sin acotar, y deja su veredicto', () => {
  const b = banco();
  const r = correr(b);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);

  const argv = JSON.parse(fs.readFileSync(b.bitacora, 'utf8'));
  assert.ok(argv.includes('--liveness'), 'el nocturno es el chequeo de vida, no el examen profundo');
  assert.ok(!argv.includes('--only'), 'nunca acotado: una foto parcial se lee como el estado general');
  assert.ok(argv.includes('--baseline'), 'compara contra la línea de base');
  assert.ok(!(argv.includes('--tool') && argv[argv.indexOf('--tool') + 1] === 'both'),
    'el nocturno NO corre las dos herramientas: eso es el examen profundo, y es a pedido');

  const rep = JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8'));
  assert.strictEqual(rep.kind, 'examen-periodico');
  assert.strictEqual(rep.estado, 'completo');
  assert.strictEqual(rep.alcance, 'completo');
  // El tercio que el chequeo de vida SÍ mide —criterio— con su
  // número; los dos que NO puede medir con una corrida y una herramienta —inestabilidad y paridad—
  // en null con su motivo, nunca 0. El examen profundo (`--tool both --runs 3`) los mide, a pedido.
  assert.strictEqual(typeof rep.criterio, 'number', 'veredicto de criterio');
  assert.strictEqual(rep.inestables, null, '🔴 con una ejecución, "inestables" no se mide: null, no 0');
  assert.strictEqual(rep.paridadReal, null, '🔴 con una herramienta, la paridad no se mide: null, no 0');
  assert.ok(rep.no_medido && rep.no_medido.inestables && rep.no_medido.paridad, 'y el motivo viaja en el reporte');
  // Lo que sí tiene que seguir estando es el desglose por causa.
  assert.strictEqual(typeof rep.fugas, 'number', 'las fugas del corral se cuentan aparte del criterio');
  assert.ok(rep.maquina, 'queda dicho qué máquina lo midió');

  assert.ok(fs.existsSync(b.sello), 'una ejecución completa SÍ sella');
  assert.strictEqual(E.periodoCumplido(fs.readFileSync(b.sello, 'utf8').trim(), new Date(), 3), false,
    'y el sello recién puesto cierra el período');
});

test('T17 donde_vive_el_reporte_que_viaja: fuera de .bench/ y no lo ignora git', () => {
  assert.ok(!E.RUTA_REPORTE_QUE_VIAJA.includes('.bench'),
    'un reporte dentro de .bench/ no sale nunca de la máquina que lo escribió');

  const b = banco();
  correr(b);
  const ignorado = spawnSync('git', ['check-ignore', '-q', E.RUTA_REPORTE_QUE_VIAJA], { cwd: b.repo });
  assert.notStrictEqual(ignorado.status, 0, 'git NO puede estar ignorando el reporte que tiene que viajar');
});

test('T26 sin_clave_de_api_ni_credencial_nueva: el corredor no lee ninguna llave', () => {
  const fuente = fs.readFileSync(EXAMEN, 'utf8');
  for (const llave of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'AZURE_DEVOPS_PAT', 'GITHUB_PAT']) {
    assert.ok(!fuente.includes(llave), `el examen no puede depender de ${llave}: corre con la sesión ya iniciada`);
  }
  const plist = E.plistDeseado({ label: 'l', nodeBin: '/usr/bin/node', script: '/x.js', scheduled_days: ['tuesday'], hour: '02:00' });
  assert.ok(!/API_KEY|SECRET|TOKEN/i.test(plist), 'la tarea programada tampoco lleva credenciales');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T12 / T6 / T7 — lo que pasa cuando NO se pudo medir
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T12 sello_no_se_marca_si_no_termino: una ejecución que muere no se come el turno', () => {
  const b = banco({ modoRunner: 'dies' });
  const r = correr(b);
  assert.notStrictEqual(r.status, 0, 'no pudo medir → exit ≠ 0');
  assert.ok(!fs.existsSync(b.sello), '🔴 el sello se escribe al TERMINAR, nunca al empezar');
  assert.strictEqual(E.periodoCumplido(null, new Date(), 3), true, 'la próxima sesión vuelve a intentar');
});

test('T6 corrida_incompleta_no_es_verde: queda registrada con su motivo y no pisa la última buena', () => {
  const b = banco({ modoRunner: 'lies' });   // sale 0 pero no deja reporte
  // Hay una medición buena de hace 2 días: NO se puede perder.
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: haceDias(2), criterio: 0, inestables: 0, paridadReal: 0, baselineRegressions: 0, maquina: 'mini' });

  const r = correr(b);
  assert.notStrictEqual(r.status, 0, 'salió 0 pero no dejó reporte: eso es no haber medido');

  const previa = JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8'));
  assert.strictEqual(previa.ts.slice(0, 10), haceDias(2).slice(0, 10),
    '🔴 la última medición buena y SU FECHA sobreviven — la fecha es lo que sostiene la denuncia');

  const intento = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.strictEqual(intento.kind, 'examen-periodico-intento');
  assert.strictEqual(intento.estado, 'incompleto');
  assert.ok(intento.motivo && intento.motivo.length > 3, 'con su motivo escrito');

  // Y el aviso la trata como NO MEDIDO, jamás como verde.
  const a = avisar(b);
  assert.match(a.stdout, /incompleto|no termin|no pudo medir/i);
  assert.ok(!/✅/.test(a.stdout), 'una ejecución incompleta nunca se muestra en verde');
});

test('T6b la sesión que se cae A MITAD del examen tampoco es verde', () => {
  // El caso que la sonda NO puede atrapar: la sesión andaba al arrancar y se venció a las 3 h.
  // El examen deja su reporte igual, con todos los casos en error de corrida. Un reporte que no
  // midió nada no puede sellar el período ni pisar la última medición buena.
  const b = banco({ modoRunner: 'all-error' });   // las DOS herramientas caídas: 6 de 6 ranuras
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: haceDias(2), criterio: 0, inestables: 0, paridadReal: 0, baselineRegressions: 0, maquina: 'mini' });

  const r = correr(b);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /error de ejecución|no pude medir|no midi/i);
  assert.ok(!fs.existsSync(b.sello), 'no sella');
  assert.strictEqual(JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8')).ts.slice(0, 10),
    haceDias(2).slice(0, 10), 'la medición buena anterior sobrevive');
  assert.strictEqual(JSON.parse(fs.readFileSync(b.intento, 'utf8')).estado, 'incompleto');
});

test('T35 una ejecución donde TODO se salteó por falta de un MCP no es una ejecución completa', () => {
  // El examen puede terminar con los 97 casos
  // SALTEADOS por un servidor MCP ausente. Cero revisores evaluados de verdad, y sin embargo
  // criterio/inestables/paridad quedan todos en 0 — o sea, indistinguible de un verde perfecto.
  // Sellar el período y viajar a git como la foto del estado sería el peor desenlace: es el FOCO de esta pieza.
  const b = banco({ modoRunner: 'all-skipped' });
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: haceDias(2), criterio: 0, inestables: 0, paridadReal: 0, baselineRegressions: 0, maquina: 'mini' });

  const r = correr(b);
  assert.notStrictEqual(r.status, 0, 'salteado no es medido');
  assert.match(r.stdout + r.stderr, /salte|no midi|no pude medir/i);
  assert.ok(!fs.existsSync(b.sello), 'no sella el período');
  assert.strictEqual(JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8')).ts.slice(0, 10),
    haceDias(2).slice(0, 10), 'no pisa la última medición buena');
});

test('T36 si UNA de las dos herramientas se cayó, la ejecución SÍ midió — pero se dice', () => {
  // Se cuentan ranuras, no casos: con las dos herramientas hay dos ranuras por caso.
  // Si se compararan errores contra CASOS, una herramienta caída daría "no midió" y tiraría
  // a la basura la medición de la otra. Contar ranuras: media medición es medición, y el
  // daño parcial se muestra en vez de esconderse.
  const b = banco({ modoRunner: 'one-tool-down' });
  // Este caso prueba el conteo por RANURAS del examen PROFUNDO (2 por caso, una por
  // herramienta). El nocturno no corre `both`, pero la aritmética sigue viva para la
  // corrida a pedido, y es donde el error de contar casos contra ranuras se esconde.
  const r = correr(b, [], { BENCH_TOOL: 'both' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(fs.existsSync(b.reporteQueViaja), 'la mitad que midió se guarda');
  const a = avisar(b);
  assert.match(a.stdout, /error de ejecución|no llegaron a correr/i,
    '🔴 y el aviso lo DICE: un tercio del examen caído no puede leerse como verde');
});

test('T37 el aviso cuenta los casos que terminaron en error, no sólo los tres tercios', () => {
  // Un reporte fresco y "completo" con 30 casos en
  // error de corrida y los otros contadores en 0 tiene que imprimir algo. La rama hermana del mismo
  // archivo (la de los reportes locales) sí los cuenta: el camino nuevo no puede ser inconsistente.
  const b = banco();
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: new Date().toISOString(), criterio: 0, inestables: 0, paridadReal: 0, baselineRegressions: 0,
    erroresDeCorrida: 30, failed: 30, maquina: 'mini' });
  const a = avisar(b);
  assert.match(a.stdout, /30/, 'los 30 casos rotos se ven');
  assert.match(a.stdout, /error de ejecución|no llegaron a correr/i);
});

test('T38 el aviso deja constancia de los casos salteados por un MCP ausente', () => {
  const b = banco();
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: new Date().toISOString(), criterio: 0, inestables: 0, paridadReal: 0, baselineRegressions: 0,
    skippedMcp: 12, maquina: 'mini' });
  const a = avisar(b);
  assert.match(a.stdout, /12/);
  assert.match(a.stdout, /salte/i, 'constancia, no verde');
});

test('T39 el candado se toma ANTES de la sonda: dos ejecuciones simultáneas, una sola arranca', async () => {
  // 🔴 Con dos PIDs reales: el candado se toma de forma atómica antes de la sonda de sesión.
  // Si se CHEQUEARA en la decisión y se ESCRIBIERA recién después de la sonda de sesión, que puede tardar hasta dos
  // minutos, dos invocaciones que cayeran en esa ventana pasarían las dos y arrancarían el examen
  // completo en paralelo — gastando la cuota del dev dos veces, que es exactamente lo que el
  // candado existe para impedir.
  const b = banco({ modoRunner: 'slow' });
  const lanzar = () => new Promise((res) => {
    const { spawn } = require('child_process');
    const p = spawn(process.execPath, [EXAMEN], {
      env: Object.assign({}, process.env, {
        HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner,
        TYCON_EXAM_REPO: b.repo, TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_PROBE: b.rutaSonda,
      }), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => res({ code, out }));
  });
  const [a, c] = await Promise.all([lanzar(), lanzar()]);
  const salidas = `${a.out}\n${c.out}`;
  const pids = fs.existsSync(`${b.bitacora}.pids`)
    ? fs.readFileSync(`${b.bitacora}.pids`, 'utf8').trim().split('\n').filter(Boolean) : [];
  assert.strictEqual(pids.length, 1, `el examen caro tiene que arrancar UNA sola vez (arrancó ${pids.length})`);
  assert.match(salidas, /otra-corrida-en-curso/, 'y la segunda dice por qué no arrancó');
});

test('T40 si el resultado no llegó a viajar, la propia máquina se entera', () => {
  // Con el push rechazado, el sello y el reporte guardado quedan
  // frescos, así que en la máquina designada —la única que puede arreglarlo— no se notaría nada.
  // La denuncia tiene que salir por el aviso, no sólo por el log de launchd: un canal invisible.
  const b = banco();
  const hook = path.join(b.remoto, 'hooks', 'pre-receive');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  ejecutable(hook, '#!/bin/sh\nexit 1\n', { lanzable: false });

  const r = correr(b);
  assert.strictEqual(r.status, 5, r.stdout + r.stderr);
  assert.strictEqual(RT.readStatus(b.casa).pieces.exam.ok, false, 'queda registrado que midió pero no llegó a nadie (story 8.312)');
  const a = avisar(b);
  assert.match(a.stdout, /no se pudo publicar/i, 'y el aviso de ESTA máquina lo dice');
});

test('T45 la sonda prueba LAS DOS sesiones con una consulta real, no sólo la versión', () => {
  // 🔴 Codex sin credenciales
  // responde perfecto a `--version` y devuelve 401 en cuanto se le pide algo. Si la sonda probara
  // Claude con una consulta de verdad y a Codex sólo la versión, daría el visto bueno y el
  // examen arrancaría — condenado a que la mitad de sus 582 invocaciones fueran error de corrida,
  // 5h30 de reloj, y un sello que se come el turno de los 3 días siguientes.
  const b = banco();
  const r = correr(b, [], {
    TYCON_EXAM_PROBE: '',
    TYCON_EXAM_PROBE_CLAUDE: sondaPara(b, 'claude', 'ok'),
    TYCON_EXAM_PROBE_CODEX: sondaPara(b, 'codex', 'no-session'),
  });
  assert.notStrictEqual(r.status, 0, 'con una de las dos sesiones caída, no se arranca');
  assert.match(r.stdout + r.stderr, /codex/i, 'y dice CUÁL de las dos');
  assert.match(r.stdout + r.stderr, /401|autentic|sesi/i, 'con el motivo');
  assert.ok(!fs.existsSync(b.bitacora), 'no gasta las 582 invocaciones');
  assert.ok(!fs.existsSync(b.sello), 'no se come el turno');

  // Y con las dos vivas, arranca.
  const b2 = banco();
  const r2 = correr(b2, [], {
    TYCON_EXAM_PROBE: '',
    TYCON_EXAM_PROBE_CLAUDE: sondaPara(b2, 'claude', 'ok'),
    TYCON_EXAM_PROBE_CODEX: sondaPara(b2, 'codex', 'ok'),
  });
  assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
  assert.ok(fs.existsSync(b2.bitacora), 'con las dos sesiones sanas sí corre');
});

test('T7 sesion_expirada_falla_ruidosa: sin sesión, falla rápido y no deja un reporte que parezca bueno', () => {
  const b = banco({ sonda: 'expired' });
  const r = correr(b);
  assert.notStrictEqual(r.status, 0);
  assert.match(r.stdout + r.stderr, /sesion|sesión|login|autentic/i, 'el motivo queda escrito');
  assert.ok(!fs.existsSync(b.bitacora), 'falla ANTES de gastar el examen caro');
  assert.ok(!fs.existsSync(b.reporteQueViaja), 'sin reporte nuevo');
  assert.ok(!fs.existsSync(b.sello), 'sin sello');
});

test('T27 un_flag_desconocido_no_dispara_el_examen (gotcha advisor-runner --help)', () => {
  const b = banco();
  for (const flag of ['--help', '-h', '--dry-run']) {
    const r = correr(b, [flag]);
    assert.strictEqual(r.status, 0, `${flag} sale 0`);
    assert.ok(!fs.existsSync(b.bitacora),
      `🔴 ${flag} NO puede disparar el examen — es exactamente lo que hace advisor-runner --help`);
  }
});

test('T28 dry_run_dice_que_haria_sin_gastar_nada', () => {
  const b = banco();
  const r = correr(b, ['--dry-run']);
  assert.strictEqual(r.status, 0);
  assert.match(r.stdout, /Devas-Mac-mini/, 'dice cuál es la máquina designada');
  assert.match(r.stdout, /correr|no correr|le toca|no le toca/i, 'dice si correría');
  assert.ok(!fs.existsSync(b.bitacora));
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T9 / T10 — el resultado viaja
// ─────────────────────────────────────────────────────────────────────────────────────────────

// Lo que hay en la rama de resultados del remoto: las rutas de sus archivos (vacío si no existe).
const enLaRama = (b) => {
  const r = spawnSync('git', ['-C', b.remoto, 'ls-tree', '-r', '--name-only', RT.BRANCH], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : [];
};

test('T9 staging_selectivo: con el árbol sucio, el clon no se toca y viaja sólo el reporte', () => {
  const b = banco();
  fs.writeFileSync(path.join(b.repo, 'no-mio.txt'), 'cambio del dev, no es del examen\n');
  fs.writeFileSync(path.join(b.repo, 'README.md'), 'editado por el dev\n');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: b.repo, encoding: 'utf8' });

  const r = correr(b);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);

  // el resultado viaja como entrada de la rama de resultados, nunca como commit del clon
  assert.strictEqual(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: b.repo, encoding: 'utf8' }), head, 'el clon no suma commits');
  const viajo = enLaRama(b).filter((f) => f.includes('/files/'));
  assert.ok(viajo.length === 1 && viajo[0].endsWith(`/files/${E.RUTA_REPORTE_QUE_VIAJA}`), `sólo el reporte, nunca git add -A — ${viajo}`);

  const sucio = execFileSync('git', ['status', '--porcelain'], { cwd: b.repo, encoding: 'utf8' });
  assert.match(sucio, /no-mio\.txt/, 'el trabajo del dev queda intacto y sin commitear');
  assert.match(sucio, /README\.md/);
});

test('T9b staging_selectivo: lo que el dev YA tenía en el stage tampoco se lo lleva puesto', () => {
  // El caso que T9 no cubre: el dev dejó algo preparado en el stage y se fue a dormir. A las
  // 2 de la mañana el examen publica su reporte — y nada de lo que el dev dejó puede viajar ni cambiar.
  const b = banco();
  fs.writeFileSync(path.join(b.repo, 'del-dev.txt'), 'a medio terminar\n');
  b.git('add', '--', 'del-dev.txt');

  const r = correr(b);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);

  assert.ok(!enLaRama(b).some((f) => f.endsWith('del-dev.txt')), '🔴 el trabajo del dev NO viaja con el examen');
  assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: b.repo, encoding: 'utf8' }),
    /^A {2}del-dev\.txt$/m, 'y le queda tal cual lo había dejado: preparado, sin commitear');
});

test('T10b con el clon en otra rama, viaja a la rama de resultados y la rama del clon no se empuja', () => {
  // El reporte va siempre a la rama de resultados, y la rama en la que trabaja la persona no se toca.
  const b = banco();
  b.git('checkout', '-q', '-b', 'rama-de-trabajo');
  const r = correr(b);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  assert.ok(enLaRama(b).some((f) => f.endsWith(`/files/${E.RUTA_REPORTE_QUE_VIAJA}`)), 'el reporte llegó a la rama de resultados');
  assert.notStrictEqual(spawnSync('git', ['-C', b.remoto, 'rev-parse', '--verify', '--quiet', 'refs/heads/rama-de-trabajo']).status, 0,
    'la rama del clon no se empujó');
});

test('T10 push_fallido_conserva_el_resultado: el reporte sobrevive en disco y el log lo dice', () => {
  const b = banco();
  // El remoto rechaza todo: un hook de pre-receive que siempre falla.
  const hook = path.join(b.remoto, 'hooks', 'pre-receive');
  fs.mkdirSync(path.dirname(hook), { recursive: true });
  ejecutable(hook, '#!/bin/sh\necho "rechazado a proposito" >&2\nexit 1\n', { lanzable: false });

  const r = correr(b);
  assert.notStrictEqual(r.status, 0, 'el resultado no llegó a nadie: eso necesita un humano');
  assert.match(r.stdout + r.stderr, /empuj/i, 'lo dice en el log');
  assert.match(r.stdout + r.stderr, /3|reintent/i, 'reintentó');
  assert.ok(fs.existsSync(b.reporteQueViaja), '🔴 el resultado NO se borra');
  const rep = JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8'));
  assert.strictEqual(rep.estado, 'completo', 'la medición fue buena; lo que falló fue el transporte');
  assert.ok(fs.existsSync(b.sello), 'y el período queda sellado: no se re-corren 5h30 por un problema de git');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T11 / T16 / T18 — la corrida acotada deja de pisar la completa
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T11 corrida_acotada_no_pisa_la_completa: el nombre sale del alcance, no de un flag', () => {
  const completa = N.nombreDeReporte({ tool: 'both', only: [] });
  assert.strictEqual(completa.nombre, 'advisors-both.json', 'el nombre histórico no cambia (T18)');
  assert.strictEqual(completa.alcance, 'completo');

  const acotada = N.nombreDeReporte({ tool: 'claude', only: ['tycon-story-validator'] });
  assert.strictEqual(acotada.alcance, 'acotado');
  assert.notStrictEqual(acotada.nombre, 'advisors-claude.json',
    '🔴 una ejecución de 3 revisores no puede pisar la foto de los 28');
  assert.match(acotada.nombre, /parcial/, 'y se ve en el nombre que es parcial');

  // Determinista y sin caracteres que rompan una ruta.
  assert.strictEqual(N.nombreDeReporte({ tool: 'claude', only: ['a', 'b'] }).nombre,
    N.nombreDeReporte({ tool: 'claude', only: ['a', 'b'] }).nombre, 'mismo alcance → mismo archivo');
  assert.ok(!/[/\\:*?"<>|]/.test(N.nombreDeReporte({ tool: 'claude', only: ['../../etc/passwd'] }).nombre),
    'nada que se escape del directorio');
  assert.notStrictEqual(N.nombreDeReporte({ tool: 'claude', only: ['a'] }).nombre,
    N.nombreDeReporte({ tool: 'claude', only: ['b'] }).nombre, 'alcances distintos, archivos distintos');
});

test('T18 contrato_del_examen_intacto: advisor-runner conserva sus flags y su veredicto', () => {
  const fuente = fs.readFileSync(path.join(TCG, 'scripts', 'controls-bench', 'advisor-runner.js'), 'utf8');
  for (const flag of ['--tool', '--only', '--runs', '--jobs', '--baseline', '--json']) {
    assert.ok(fuente.includes(`'${flag}'`) || fuente.includes(`"${flag}"`), `${flag} sigue existiendo`);
  }
  // El único agregado permitido: el nombre derivado. El resto del payload, igual que siempre.
  for (const campo of ['criterio', 'inestables', 'parityBreaks', 'paridadReal', 'baselineRegressions']) {
    assert.ok(fuente.includes(campo), `el veredicto sigue trayendo ${campo}`);
  }
  assert.ok(fuente.includes('report-name'),'y deriva el nombre desde la pieza compartida');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T5 / T8 / T14 / T16 / T21 / T22 — el aviso
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T21 el_aviso_lee_el_reporte_que_viaja: lo encuentra fuera de .bench/', () => {
  const b = banco();
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: new Date().toISOString(), criterio: 3, inestables: 1, paridadReal: 2, baselineRegressions: 0, maquina: 'mini' });
  const a = avisar(b);
  assert.match(a.stdout, /3/, 'muestra los números del reporte que viajó');
  assert.match(a.stdout, /criterio/i);
});

test('T8 reporte_fresco_se_muestra: con fecha visible', () => {
  const b = banco();
  const ayer = haceDias(1);
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: ayer, criterio: 2, inestables: 0, paridadReal: 0, baselineRegressions: 0, maquina: 'mini' });
  const a = avisar(b);
  assert.match(a.stdout, /2/);
  assert.ok(a.stdout.includes(ayer.slice(0, 10)), 'la fecha se ve');
  assert.ok(!/no est[áa] corriendo/i.test(a.stdout), 'un reporte fresco no se denuncia');
});

test('T5 aviso_denuncia_examen_detenido: a los 9 días calla los números y denuncia', () => {
  const b = banco();
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: haceDias(9), criterio: 7, inestables: 4, paridadReal: 2, baselineRegressions: 1, maquina: 'mini' });
  const a = avisar(b);
  assert.match(a.stdout, /no est[áa] corriendo/i, 'lo denuncia');
  assert.ok(a.stdout.includes(haceDias(9).slice(0, 10)), 'y dice desde cuándo');
  assert.ok(!/criterio=7|7 de criterio/.test(a.stdout),
    '🔴 NO muestra los números viejos: una foto de hace 9 días no es el estado de esta semana');
});

test('T14 designada_apagada_se_denuncia: sin ningún reporte, el aviso habla igual', () => {
  const b = banco();
  // Nada en .bench/ y nada que haya viajado: el silencio de hoy.
  const a = avisar(b);
  assert.strictEqual(a.status, 0, 'el aviso nunca rompe el arranque');
  assert.match(a.stdout, /no est[áa] corriendo|nunca/i,
    '🔴 hoy "no corrió" y "corrió verde hace 9 días" son el mismo silencio: ése es el bug');
});

test('T22 el_aviso_habla_sin_fallas: cero rojos no puede significar cero información', () => {
  const b = banco();
  // Todo lo demás en verde: un aviso que sólo hablara de rojos se callaría por completo.
  escribir(path.join(b.repo, 'scripts', 'controls-bench', '.bench', 'last-run-claude.json'),
    { ts: new Date().toISOString(), failed: 0, parityBreaks: 0, baselineRegressions: 0 });
  const a = avisar(b);
  assert.match(a.stdout, /no est[áa] corriendo|nunca/i);
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T50..T53 — "no medido" NO se pinta de cero
//
// 🔴 Un reporte como el que el aviso muestra en cada arranque trae
// `tool:"claude"` y `runs:1`. Con UNA corrida y UNA herramienta, la inestabilidad —el revisor
// contestando distinto entre corridas— y la paridad —que las dos herramientas coincidan— son
// IMPOSIBLES de medir. Publicar `inestables: 0 · paridadReal: 0` y mostrarlos al lado de los que sí se midieron
// es la regla cardinal del arnés al revés,
// y en la pieza que existe para vigilar a los revisores. El propio aviso ya sabe hacerlo bien
// —"salteados por MCP ausente (constancia, no verde)"—; estos dos tienen que hacerlo igual.
//
// Dejar de medirlos está justificado (el chequeo de vida dura ~12 min, no ~3 h). Lo que hace falta es DECIRLO en la salida.
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T50 una_corrida_y_una_herramienta: los rubros imposibles salen NO MEDIDOS, no en cero', () => {
  const b = banco();
  // Un reporte real, tal cual, con su fecha corrida a hoy para que sea fresco.
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: new Date().toISOString(), tool: 'claude', runs: 1, maquina: 'devas-mac-mini',
    failed: 1, criterio: 1, inestables: 0, erroresDeCorrida: 0,
    parityBreaks: 0, paridadReal: 0, paridadPorInestabilidad: 0,
    baselineRegressions: 0, skippedMcp: 1 });
  const a = avisar(b);

  assert.match(a.stdout, /1 de criterio/, 'lo que SÍ se midió se sigue mostrando con su número');
  assert.ok(!/0 inestables/.test(a.stdout),
    '🔴 "0 inestables" con una sola ejecución es un cero que significa "no miré"');
  assert.ok(!/paridad rota 0/.test(a.stdout),
    '🔴 "paridad rota 0" con una sola herramienta es el mismo cero, con otro nombre');
  assert.match(a.stdout, /no medid[ao]/i,
    'y se dice con todas las letras que esos rubros no se midieron');
  assert.match(a.stdout, /--runs 2|2 ejecuciones|al menos 2/i,
    'con el motivo accionable de la inestabilidad: cuántas ejecuciones hacen falta');
  assert.match(a.stdout, /--tool both|las dos herramientas/i,
    'y el de la paridad: hacen falta las dos herramientas');
});

test('T51 el espejo: con dos herramientas y tres ejecuciones, un cero SÍ es un cero', () => {
  const b = banco();
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: new Date().toISOString(), tool: 'both', runs: 3, maquina: 'mini',
    failed: 2, criterio: 2, inestables: 0, parityBreaks: 0, paridadReal: 0,
    baselineRegressions: 0, skippedMcp: 0 });
  const a = avisar(b);
  assert.match(a.stdout, /0 inestables/,
    '🔴 sin esto, el arreglo podría pintar TODO de "no medido" y el aviso no diría nada nunca');
  assert.match(a.stdout, /paridad rota 0/);
  assert.ok(!/no medid[ao]/i.test(a.stdout), 'acá sí se midieron: no hay nada que denunciar');
});

test('T52 un reporte que no declara CÓMO se produjo no se lee como medido ni se inventa', () => {
  const b = banco();
  // Sin `tool` ni `runs`: no se puede saber si midió. No se denuncia (no hay evidencia de que no
  // haya medido) pero tampoco se afirma nada nuevo — se muestra como siempre.
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: new Date().toISOString(), criterio: 3, inestables: 1, paridadReal: 2,
    baselineRegressions: 0, maquina: 'mini' });
  const a = avisar(b);
  assert.match(a.stdout, /3 de criterio/);
  assert.match(a.stdout, /1 inestables/, 'los números que el reporte trae se respetan');
});

test('T55 el productor REAL deja null + motivo: --reclassify --write sobre un reporte de una ejecución', () => {
  // T50-T54 y el smoke ejercitan el AVISO y el examen,
  // pero el `null` lo fabrica el runner falso. Éste es el único camino de `advisor-runner.js` que
  // escribe un reporte sin llamar a un modelo: reclasificar uno ya escrito. Un reporte con los ceros
  // de un formato anterior (`inestables: 0`, `paridadReal: 0`, `runs: 1`, `tool: claude`) tiene que salir honesto.
  const runner = path.join(TCG, 'scripts', 'controls-bench', 'advisor-runner.js');
  const b = banco();
  const escribirReporte = (nombre, tool, runs) => {
    const p = path.join(b.raiz, nombre);
    fs.writeFileSync(p, JSON.stringify({ ts: new Date().toISOString(), tool, runs, alcance: 'completo', only: [],
      failed: 0, criterio: 0, inestables: 0, erroresDeCorrida: 0, fugas: 0, artefactos: 0, varianzaDeclarada: 0,
      parityBreaks: 0, paridadReal: 0, paridadPorInestabilidad: 0, baselineRegressions: 0, skippedMcp: 0,
      results: { 'x::caso': { type: 'must-flag', rule: 'X-C1',
        tools: { claude: { pass: true, failures: [], flags: [true], clase: 'ok' },
          ...(tool === 'both' ? { codex: { pass: true, failures: [], flags: [true], clase: 'ok' } } : {}) } } } }));
    return p;
  };

  const vida = escribirReporte('vida.json', 'claude', 1);
  const r = spawnSync(process.execPath, [runner, '--reclassify', vida, '--write'], { encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const d = JSON.parse(fs.readFileSync(vida, 'utf8'));
  assert.strictEqual(d.inestables, null, '🔴 el productor real seguía escribiendo 0 donde no midió');
  assert.strictEqual(d.paridadReal, null);
  assert.strictEqual(d.parityBreaks, null);
  assert.ok(d.no_medido && /ejecución/.test(d.no_medido.inestables) && /herramienta/.test(d.no_medido.paridad), 'con el motivo');
  assert.match(r.stdout, /inestables=no medido/, 'y la consola dice lo mismo que el archivo');

  // Espejo: con las dos herramientas y tres corridas, los ceros son ceros y `no_medido` no existe.
  const profundo = escribirReporte('profundo.json', 'both', 3);
  const r2 = spawnSync(process.execPath, [runner, '--reclassify', profundo, '--write'], { encoding: 'utf8', timeout: 60000 });
  assert.strictEqual(r2.status, 0, r2.stdout + r2.stderr);
  const d2 = JSON.parse(fs.readFileSync(profundo, 'utf8'));
  assert.strictEqual(d2.inestables, 0);
  assert.strictEqual(d2.paridadReal, 0);
  assert.strictEqual(d2.no_medido, undefined, 'medido todo: sin la clave');
});

test('T54 examen fresco y SIN rojos con una corrida/una herramienta: silencio legítimo, jamás un cero', () => {
  const b = banco();
  // T50 y el smoke sólo cubren reportes CON rojos.
  // Con criterio 0 el aviso calla —caso `quiet-examen-fresco-y-verde` del banco:
  // con el chequeo de vida estos rubros quedan sin medir en toda corrida, y hablar por eso sería
  // ruido en cada arranque—, pero lo que no puede pasar, hable o no, es que imprima un 0 ahí.
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: new Date().toISOString(), tool: 'claude', runs: 1, maquina: 'mini',
    failed: 0, criterio: 0, inestables: 0, parityBreaks: 0, paridadReal: 0,
    baselineRegressions: 0, skippedMcp: 0, erroresDeCorrida: 0, fugas: 0 });
  const a = avisar(b);
  assert.strictEqual(a.status, 0);
  assert.ok(!/0 inestables|paridad rota 0/.test(a.stdout), '🔴 un cero pintado, con o sin rojos, es el bug');
  assert.ok(!/no est[áa] corriendo/i.test(a.stdout), 'fresco: no se denuncia');
});

test('T53 el productor marca los rubros imposibles como no medidos, con el motivo', () => {
  const { rubrosNoMedidos } = require(path.join(TCG, 'scripts', 'controls-bench', 'unmeasured-categories.js'));

  const vida = rubrosNoMedidos({ tool: 'claude', runs: 1 });
  assert.ok(vida.inestables, 'con 1 ejecución, la inestabilidad no se midió');
  assert.match(vida.inestables, /ejecución/i, 'y el motivo lo dice en castellano');
  assert.ok(vida.paridad, 'con 1 herramienta, la paridad no se midió');
  assert.match(vida.paridad, /herramienta/i);

  const completo = rubrosNoMedidos({ tool: 'both', runs: 3 });
  assert.strictEqual(completo.inestables, null, 'con 3 ejecuciones la inestabilidad SÍ se mide');
  assert.strictEqual(completo.paridad, null, 'con las dos herramientas la paridad SÍ se mide');

  // Las dos mitades son independientes: se puede medir una y no la otra.
  assert.strictEqual(rubrosNoMedidos({ tool: 'both', runs: 1 }).paridad, null);
  assert.ok(rubrosNoMedidos({ tool: 'both', runs: 1 }).inestables);
  assert.ok(rubrosNoMedidos({ tool: 'claude', runs: 3 }).paridad);
  assert.strictEqual(rubrosNoMedidos({ tool: 'claude', runs: 3 }).inestables, null);

  // 🔴 Un reporte que no declara cómo se produjo no se juzga: no se puede afirmar que midió, pero
  // tampoco inventar que no lo hizo. Los reportes reales SIEMPRE traen los dos campos.
  const mudo = rubrosNoMedidos({});
  assert.strictEqual(mudo.inestables, null);
  assert.strictEqual(mudo.paridad, null);
  // …y "declarado vacío" es "no declarado": `Number(null)` es 0 y sin la guarda se leería como
  // "0 corridas por caso"; `tool: ''` no es una herramienta.
  for (const raro of [{ runs: null }, { runs: undefined }, { runs: '' }, { tool: '' }, { tool: '  ' }]) {
    const r = rubrosNoMedidos(raro);
    assert.strictEqual(r.inestables, null, `runs raro no se juzga: ${JSON.stringify(raro)}`);
    assert.strictEqual(r.paridad, null, `tool raro no se juzga: ${JSON.stringify(raro)}`);
  }
});

test('T16 el_aviso_distingue_completa_de_acotada: la parcial no se lee como el estado general', () => {
  const b = banco();
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: haceDias(2), criterio: 5, inestables: 0, paridadReal: 0, baselineRegressions: 0, maquina: 'mini' });
  // Una corrida acotada de 3 revisores, MÁS FRESCA que la completa.
  escribir(path.join(b.repo, 'scripts', 'controls-bench', '.bench', 'advisors-claude-parcial-abc.json'),
    { ts: new Date().toISOString(), alcance: 'acotado', only: ['tycon-story-validator'],
      failed: 0, criterio: 0, inestables: 0, parityBreaks: 0, paridadReal: 0, baselineRegressions: 0 });

  const a = avisar(b);
  assert.match(a.stdout, /5/, 'el estado general lo sigue dando la ejecución completa');
  assert.match(a.stdout, /parcial|acotad/i, 'y la acotada se muestra marcada como parcial');
  assert.ok(!/no est[áa] corriendo/i.test(a.stdout),
    'la completa de hace 2 días sigue siendo fresca: no se denuncia');
});

test('T29 la_denuncia_sobrevive_a_que_otra_parte_se_rompa', () => {
  // 🔴 El peor caso posible acá: el aviso es fail-open por diseño (nunca puede romper el arranque
  // de sesión), así que un error interno lo deja mudo. Si la denuncia del examen —la razón de ser
  // de esta pieza— se calcula dentro de ese mismo bloque, cualquier otra falla la borra en
  // silencio: exactamente el modo de fallo que la pieza existe para cerrar.
  const b = banco();
  const bench = path.join(b.repo, 'scripts', 'controls-bench', '.bench');
  NA.sinLectura(bench);                             // leer la carpeta del banco ahora tira
  try {
    const a = avisar(b);
    assert.strictEqual(a.status, 0, 'sigue sin romper el arranque');
    assert.match(a.stdout, /NO ESTÁ CORRIENDO/, 'y la denuncia SALE igual');
  } finally { NA.devolver(bench, 0o755); }
});

test('T30 reporte_sin_ningun_caso_medido_no_es_completo', () => {
  const b = banco({ modoRunner: 'empty' });
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: haceDias(2), criterio: 0, inestables: 0, paridadReal: 0, baselineRegressions: 0, maquina: 'mini' });
  const r = correr(b);
  assert.notStrictEqual(r.status, 0, 'cero casos medidos es un "no pude mirar", no un verde');
  assert.ok(!fs.existsSync(b.sello), 'no sella');
  assert.strictEqual(JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8')).ts.slice(0, 10),
    haceDias(2).slice(0, 10), 'y no pisa la última medición buena');
});

test('T31 el_aviso_no_se_grita_a_si_mismo_dentro_del_banco (no se grita a sí mismo)', () => {
  const b = banco();
  const a = avisar(b, { TYCON_EVAL_SANDBOX: '1' });
  assert.strictEqual(a.stdout.trim(), '', 'dentro del banco, mudo — si no, el revisor va y corre lo que el aviso sugiere');
});

test('T32b el_aviso_ve_el_sello_con_nombre_viejo (story 8.9, D2)', { skip: SIN_MAPA }, () => {
  // Un sello de HOY sin el reporte de hoy es un sello que no escribió el examen: el aviso lo denuncia. Con sólo el
  // nombre viejo en la máquina tiene que seguir viéndolo; si no, un sello puesto a mano se robaría el turno en silencio.
  const b = banco();
  const viejo = path.join(path.dirname(b.sello), viejoD2('periodic-exam-last-run'));
  fs.writeFileSync(viejo, `${new Date().toISOString()}\n`);
  const a = avisar(b);
  assert.match(a.stdout, /examen de revisores: el sello de HOY/, `el aviso no vio el sello viejo:\n${a.stdout}\n${a.stderr}`);
  assert.ok(a.stdout.includes(path.basename(viejo)), 'y nombra el archivo que hay que borrar, el que existe');
});

test('T32 el_aviso_respeta_su_opt_out', () => {
  const b = banco();
  const a = avisar(b, { TYCON_BENCH_NOTICE: '0' });
  assert.strictEqual(a.stdout.trim(), '');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T15 / T19 / T20 / T25 — el disparador: se instala SOLO en la designada, y el instalador
// invoca la pieza extraída en vez de tener su propia copia
// ─────────────────────────────────────────────────────────────────────────────────────────────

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

test('T25b el disparador se instala SÓLO en la máquina designada', async (t) => {
  const b = banco();
  const otra = instalarEn(b, 'equipo-deva');
  assert.strictEqual(otra.r.status, 0);
  assert.ok(!fs.existsSync(otra.plist), '🔴 en una notebook del equipo no queda tarea programada');

  await t.test('en la designada sí, con sus días', { skip: SOLO_MAC }, () => {
    const mini = instalarEn(b, 'Devas-Mac-mini');
    assert.strictEqual(mini.r.status, 0);
    assert.ok(fs.existsSync(mini.plist), 'en el mini sí');
    const xml = fs.readFileSync(mini.plist, 'utf8');
    assert.match(xml, /<key>Weekday<\/key><integer>2<\/integer>/, 'martes');
    assert.match(xml, /<key>Weekday<\/key><integer>5<\/integer>/, 'viernes');
    assert.match(xml, /periodic-exam\.js/);
  });
});

test('T33 el_disparador_se_retira_de_la_maquina_que_dejo_de_serlo', { skip: SOLO_MAC }, () => {
  const b = banco();
  const mini = instalarEn(b, 'Devas-Mac-mini');
  assert.ok(fs.existsSync(mini.plist));
  // Mañana se designa otra máquina: ésta tiene que dejar de correr sola.
  const ex = instalarEn(b, 'equipo-deva');
  assert.ok(!fs.existsSync(ex.plist), 'un disparador huérfano seguiría gastando la cuota del dev');
  assert.match(fs.readFileSync(path.join(b.raiz, 'launchctl.log'), 'utf8'), /bootout/);
});

test('T34 instalar_el_disparador_es_idempotente', { skip: SOLO_MAC }, () => {
  const b = banco();
  const a = instalarEn(b, 'Devas-Mac-mini');
  const antes = fs.statSync(a.plist).mtimeMs;
  const dos = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(fs.statSync(dos.plist).mtimeMs, antes, 'no toca el archivo si el contenido es el mismo');
  assert.ok(!/programado/.test(dos.r.stdout), 'y no anuncia un cambio que no hubo');
});

test('T34b el_log_de_launchd_pasa_al_nombre_nuevo_al_reescribir_el_plist (story 8.9, D2)', { skip: SIN_MAPA || SOLO_MAC }, () => {
  const b = banco();
  const st = path.join(b.casa, '.claude', '.tycon-pipeline');
  const viejo = path.join(st, viejoD2('periodic-exam.log'));
  const nuevo = path.join(st, 'periodic-exam.log');
  fs.writeFileSync(viejo, 'ejecución del martes: el motivo de la última falla\n');
  const mini = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(mini.r.status, 0, `${mini.r.stdout}\n${mini.r.stderr}`);
  const xml = fs.readFileSync(mini.plist, 'utf8');
  assert.ok(xml.includes(`<key>StandardOutPath</key><string>${nuevo}</string>`), 'la salida va al log con nombre nuevo');
  assert.ok(xml.includes(`<key>StandardErrorPath</key><string>${nuevo}</string>`), 'y los errores también');
  assert.ok(!xml.includes(path.basename(viejo)), 'el plist ya no nombra el log viejo');
  // 🔴 launchd abre el log por su cuenta: si la copia no pasa antes de cargar la tarea, el log nuevo nace vacío y
  //    la historia de las corridas anteriores queda en un archivo que nadie mira.
  assert.strictEqual(fs.readFileSync(nuevo, 'utf8'), 'ejecución del martes: el motivo de la última falla\n',
    'la historia del log viejo pasa al nuevo');
  assert.ok(fs.existsSync(viejo), 'el viejo queda intacto hasta el retiro');

  // Sin plist que reescribir no hay nada que preparar: la reinstalación idéntica no toca el log.
  fs.rmSync(nuevo);
  const dos = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(dos.r.status, 0);
  assert.ok(!fs.existsSync(nuevo), 'idempotente: sin cambio en el plist no se copia nada');
});

test('T15/T19/T20 el instalador usa la pieza extraída, y no se lleva puestas las otras ejecuciones', () => {
  const fuente = fs.readFileSync(path.join(TCG, 'scripts', 'install-tycon-hooks.sh'), 'utf8');

  // T15: una sola implementación. El lanzador semanal no vive en el instalador.
  assert.ok(!fuente.includes('controls-bench-advisors-last-run'),
    '🔴 el sello semanal viejo no puede seguir en el instalador: serían dos programadores para lo mismo');
  assert.ok(fuente.includes('periodic-exam.js'), 'el instalador invoca la pieza extraída');

  // T19: en las máquinas queda UNA corrida con el arranque: live-fire (el disparo
  // real dentro de Codex, que necesita la herramienta instalada). El banco determinista corre en
  // Azure DevOps (pipelines/azure-pipelines-banco.yml): en la máquina del dev correría DOS veces por arranque,
  // y dos bancos superpuestos fabricarían rojos falsos.
  // El test afirma que live-fire sigue disparándose.
  assert.ok(/live-fire\.js["'\s]+--tool codex/.test(fuente) || fuente.includes("live-fire.js' --tool codex"),
    'la ejecución de live-fire bajo Codex sigue disparándose');
  // 🔴 Se buscan los LANZAMIENTOS (`nohup …`) que nombren al corredor por su variable o por su
  // archivo: buscar `runner.js` literal daría VERDE contra un instalador que
  // lance `$BENCH_RUNNER` — un test que no puede fallar no es un test.
  const lanzaRunner = fuente.split('\n').some((l) => !/^\s*#/.test(l)
    && /nohup/.test(l) && /(BENCH_RUNNER|BENCH_JOB|run-controls-bench-job|runner\.js)/.test(l));
  assert.ok(!lanzaRunner,
    '🔴 el instalador NO lanza el banco determinista: corre en Azure DevOps y su reporte viaja por git');

  // T20: el examen NO puede quedar colgado del sello diario ajeno ni de TYCON_CODEX. Se mira EL
  // BLOQUE que lo lanza (desde su variable hasta su `fi`), no una ventana de caracteres alrededor
  // de la primera mención — que también matchea los comentarios que explican de dónde se lo sacó.
  const desde = fuente.indexOf('EXAMEN_PERIODICO="');
  assert.notStrictEqual(desde, -1, 'el bloque del examen tiene que existir en el instalador');
  const bloque = fuente.slice(desde, fuente.indexOf('\nfi', desde));
  assert.ok(!bloque.includes('$LAST_CB') && !bloque.includes('TODAY_CB'),
    '🔴 la evaluación del examen no puede depender de que otro banco no haya corrido hoy');
  assert.ok(!/TYCON_CODEX/.test(bloque),
    '🔴 ni de una llave que la máquina del dev no tiene puesta — ahí es donde el lanzador viejo nunca corrió');

  // 🔴 UN solo programador. El instalador INSTALA la tarea; no lanza el examen él también. Dos
  // disparadores para lo mismo está prohibido — y además haría
  // que cada máquina del equipo ejecutara la pieza en cada arranque, cuando para
  // el resto lo único que cambia es el texto del aviso.
  assert.ok(!/nohup[^\n]*EXAMEN_PERIODICO/.test(bloque) && !/EXAMEN_PERIODICO\"?\s*&/.test(bloque),
    'el instalador no lanza el examen: para eso está la tarea programada');
  assert.match(bloque, /--install-task/, 'lo único que hace es instalar (o retirar) el disparador');
});

// ---------------------------------------------------------------------------------------------
// El MOTIVO de un pull que falló. Lógica pura sobre un string: cero llamadas, cero git.
//
// Por qué tiene casos propios: este texto es lo ÚNICO que va a leer el que el viernes se pregunte
// por qué la medición se hizo con código viejo (`codigo_desactualizado` del reporte que viaja).
// Quedarse con la ÚLTIMA línea del error de git dejaría `and the repository
// exists.` — el final de una frase partida, que no dice ni qué falló ni dónde. Los dos textos de
// git de acá abajo son REALES, capturados en la máquina del examen contra un repo de juguete.
// ---------------------------------------------------------------------------------------------
const GIT_REMOTE_INEXISTENTE = [
  "fatal: '/ruta/que/no/existe.git' does not appear to be a git repository",
  'fatal: Could not read from remote repository.',
  '',
  'Please make sure you have the correct access rights',
  'and the repository exists.',
].join('\n');
const GIT_PIDE_CONTRASENA =
  "fatal: could not read Username for 'https://dev.azure.com/org-del-equipo/_git/x': terminal prompts disabled";

test('motivo del pull: se queda con la línea ACCIONABLE, que en git es la primera', () => {
  assert.strictEqual(E.motivoDeGit(GIT_REMOTE_INEXISTENTE, '', 128),
    "fatal: '/ruta/que/no/existe.git' does not appear to be a git repository");
});

test('🔴 motivo del pull: NO se queda con la última línea (el rojo que originó esto)', () => {
  // El caso que falla si alguien vuelve a `.split("\n").pop()`. Esa coletilla es texto de ayuda de
  // git, no la causa: sin el "qué" y el "dónde", la constancia hace perder el tiempo del que la lee.
  const m = E.motivoDeGit(GIT_REMOTE_INEXISTENTE, '', 128);
  assert.ok(!/and the repository exists/.test(m), 'la coletilla no puede ser el motivo');
  assert.ok(/does not appear to be a git repository/.test(m), 'el motivo dice QUÉ falló');
  assert.ok(m.includes('/ruta/que/no/existe.git'), 'y DÓNDE — sin eso no se puede accionar');
});

test('motivo del pull: el error de credenciales llega entero (una sola línea)', () => {
  // Es el que importa bajo launchd: nadie va a contestar una contraseña a las 2 de la mañana, y
  // `terminal prompts disabled` es lo que distingue "falló rápido" de "se colgó para siempre".
  assert.strictEqual(E.motivoDeGit(GIT_PIDE_CONTRASENA, '', 128), GIT_PIDE_CONTRASENA);
  assert.match(E.motivoDeGit(GIT_PIDE_CONTRASENA, '', 128), /terminal prompts disabled/);
});

test('motivo del pull: saltea líneas vacías y espacios, y cae a stdout si stderr no dijo nada', () => {
  assert.strictEqual(E.motivoDeGit('\n   \n fatal: algo \n otra cosa', '', 1), 'fatal: algo');
  assert.strictEqual(E.motivoDeGit('', 'lo dijo por stdout', 1), 'lo dijo por stdout');
});

test('motivo del pull: sin una sola línea, el exit code — nunca un motivo vacío', () => {
  // Un motivo vacío en el reporte se lee como "no pasó nada", que es la lectura opuesta a la real.
  assert.strictEqual(E.motivoDeGit('', '', 128), 'exit 128');
  assert.strictEqual(E.motivoDeGit('   \n\n  ', undefined, 9), 'exit 9');
});

test('motivo del pull: un texto largo se recorta Y SE NOTA que fue recortado', () => {
  // Un texto cortado sin marca se lee como el mensaje completo y manda a buscar una causa que no
  // está ahí.
  const largo = `fatal: ${'x'.repeat(400)}`;
  const m = E.motivoDeGit(largo, '', 1);
  assert.strictEqual(m.length, 200);
  assert.ok(m.endsWith('…'), 'el recorte se declara');
  assert.ok(m.startsWith('fatal: '), 'y conserva el principio, que es donde git pone lo útil');
});

// ═════════════════════════════════════════════════════════════════════════════════════════════
// T46/T47/T48 — EL PATH DE LAUNCHD
//
// Un examen que no deja reporte sin que sea por el horario: el disparador arranca puntual
// y muere segundos después con `spawnSync claude ENOENT`. launchd lanza sus trabajos
// con el PATH mínimo de macOS y `claude`/`codex` viven en el bin de Node, que no está ahí. Si el plist
// lleva la ruta absoluta de node —por eso node arranca— pero todo lo demás va por nombre pelado, falla.
//
// 🔴 El fixture usa un HARD LINK de node en un directorio temporal, no un symlink: en macOS node
// RESUELVE el symlink y `process.execPath` devolvería el node real (medido) — o sea que el caso
// pasaría por el bin de nvm de verdad y no probaría nada. Con hard link `execPath` es la ruta
// falsa, que es justo la premisa del arreglo: las herramientas están al lado de node.
// ═════════════════════════════════════════════════════════════════════════════════════════════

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

test('T46 bajo el PATH de launchd la sonda ENCUENTRA las dos herramientas (el rojo del 2026-09-04)', () => {
  const b = banco();
  const nodeFalso = binDeNode(b);
  const r = correrComoLaunchd(b, nodeFalso, ['--force']);

  // El runner sólo se lanza DESPUÉS de la sonda: su bitácora es la prueba de que la sonda pasó.
  assert.ok(fs.existsSync(b.bitacora),
    `la sonda no dejó llegar al runner. salida:\n${r.stdout}\n${r.stderr}`);
  assert.ok(!/ENOENT/.test(`${r.stdout}${r.stderr}`), 'no puede quedar un ENOENT en la salida');
  if (fs.existsSync(b.intento)) {
    const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
    assert.ok(!/no está o no se pudo lanzar/.test(i.motivo || ''),
      `quedó registrado el fallo del incidente: ${i.motivo}`);
  }
});

test('T46b sin las herramientas al lado de node, el PATH mínimo SÍ falla — y se deja dicho', () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const r = correrComoLaunchd(b, nodeFalso, ['--force']);

  // Es el control del caso anterior: si esto pasara, T46 no probaría nada.
  assert.ok(!fs.existsSync(b.bitacora), 'sin herramientas no se puede haber llegado al runner');
  assert.notStrictEqual(r.status, 0, 'no poder medir NUNCA sale 0');
  const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.strictEqual(i.estado, 'incompleto');
  // sin SHELL no hay a quién preguntarle el PATH del usuario: el motivo dice que no está en ninguno de los dos lados
  // (en Windows no se le pregunta a ningún shell: la tarea corre con el PATH del usuario)
  assert.match(i.motivo, EN_WINDOWS ? /no está en la carpeta anotada ni en el PATH del usuario/ : /no está o no se pudo lanzar|no está en la carpeta anotada, y no hay SHELL/);
  assert.ok(!fs.existsSync(b.sello), 'una ejecución que no midió no se come el turno');
});

// 🔴 Falla con: que el examen intente instalar la tarea de launchd en Windows (se corta con un error de process.getuid, y
// antes deja escrito un plist que nadie lee).
test('T47b InstallTask_OnWindows_SaysMacOnly_WritesNothing: en Windows contesta en un renglón que la tarea es de la Mac, sale ≠ 0 y no escribe', () => {
  const b = banco();
  const nodeFalso = binDeNode(b);   // con las herramientas a mano: lo único que la frena es la plataforma
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const env = { TYCON_EXAM_LAUNCHAGENTS: agentes, TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: path.join(b.raiz, 'no-se-llama') };
  for (const soloChequear of [false, true]) {
    // en Windows, el comando de verdad; en los demás, la misma función con la plataforma de Windows
    const r = EN_WINDOWS
      ? correrComoLaunchd(b, nodeFalso, ['--install-task', ...(soloChequear ? ['--check'] : [])], env)
      : spawnSync(nodeFalso, ['-e', `process.exitCode = require(${JSON.stringify(EXAMEN)}).instalarTarea({ soloChequear: ${soloChequear}, platform: 'win32' }).rechazado ? 2 : 0`],
        { encoding: 'utf8', env: { PATH: PATH_DE_LAUNCHD, HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_REPO: b.repo, TYCON_EXAM_MACHINE: 'Devas-Mac-mini', ...env } });
    assert.strictEqual(r.status, 2, `${r.stdout}\n${r.stderr}`);
    const lineas = `${r.stdout}${r.stderr}`.split('\n').filter((l) => l.trim());
    assert.strictEqual(lineas.length, 1, `lo dice en UN renglón:\n${lineas.join('\n')}`);
    assert.match(lineas[0], /NO instalo el disparador.*sólo de la Mac/);
    assert.ok(!fs.existsSync(agentes), 'no escribe el disparador ni crea su carpeta');
    assert.ok(!fs.existsSync(path.join(b.casa, '.claude', '.tycon-pipeline', 'exam-tools.json')), 'ni anota las herramientas');
  }
});

test('T47 --install-task se NIEGA (y sale ≠ 0) si no alcanza a las herramientas', { skip: SOLO_MAC }, () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const r = correrComoLaunchd(b, nodeFalso, ['--install-task'], {
    TYCON_EXAM_LAUNCHAGENTS: agentes,
    TYCON_EXAM_REAL_HOME: b.casa,
    LAUNCHCTL_BIN: '/usr/bin/true',
  });

  assert.notStrictEqual(r.status, 0, 'negarse a instalar tiene que salir ≠ 0');
  assert.ok(!fs.existsSync(path.join(agentes, 'ar.com.tycon.examen-periodico.plist')),
    'no puede quedar escrito un disparador que no puede trabajar');
  assert.match(`${r.stderr}${r.stdout}`, /NO instalo el disparador/);
  assert.match(`${r.stderr}${r.stdout}`, /claude/);
});

test('T48 …y SÍ instala cuando las alcanza: el freno no es "no instalar nunca"', { skip: SOLO_MAC }, () => {
  const b = banco();
  const nodeFalso = binDeNode(b);
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const r = correrComoLaunchd(b, nodeFalso, ['--install-task'], {
    TYCON_EXAM_LAUNCHAGENTS: agentes,
    TYCON_EXAM_REAL_HOME: b.casa,
    LAUNCHCTL_BIN: '/usr/bin/true',
  });

  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const plist = fs.readFileSync(path.join(agentes, 'ar.com.tycon.examen-periodico.plist'), 'utf8');
  assert.match(plist, /StartCalendarInterval/);
  // 🔴 El plist NO puede depender de una variable de entorno: la ruta se deduce en cada corrida.
  assert.ok(!/EnvironmentVariables/.test(plist),
    'el disparador no lleva PATH: se reescribiría en cada arranque de sesión y volvería a depender del entorno');
});

test('T49 la resolución cae al nombre pelado cuando la herramienta no está al lado de node', () => {
  const R = require(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rutas-'));
  TMPS.push(dir);
  const nodeBin = path.join(dir, 'node');
  fs.writeFileSync(nodeBin, '');

  // `anotadas: {}`: sin esto se lee la carpeta que anotó el disparador instalado en esta máquina, y la herramienta de
  // esa carpeta gana sobre el nombre pelado
  assert.strictEqual(R.rutaDeHerramienta('claude', { nodeBin, anotadas: {} }), 'claude',
    'sin la hermana al lado, se devuelve el nombre y lo resuelve el PATH como siempre');

  ejecutable(path.join(dir, 'claude'), '#!/bin/sh\nexit 0\n');
  assert.strictEqual(R.rutaDeHerramienta('claude', { nodeBin, anotadas: {} }), path.join(dir, `claude${EXE}`));

  // Un DIRECTORIO llamado `codex` no es una herramienta.
  fs.mkdirSync(path.join(dir, 'codex'));
  assert.strictEqual(R.rutaDeHerramienta('codex', { nodeBin, anotadas: {} }), 'codex');

  // Una ruta ya absoluta no se toca.
  assert.strictEqual(R.rutaDeHerramienta('/opt/bin/claude', { nodeBin, anotadas: {} }), '/opt/bin/claude');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T24 ExamenPeriodico_HomeAjena_NoTocaLaunchd
//
// launchd es por USUARIO (`gui/<uid>`), no por HOME: probar el instalador en una HOME
// temporal en la máquina designada re-apuntaría la tarea REAL del examen a la copia temporal.
// Con una HOME que no es la del usuario, --install-task no toca launchd —ni instala, ni
// retira, ni chequea—: lo dice en una línea y sale 0. Las pruebas que sí quieren instalar declaran su HOME
// como la real con TYCON_EXAM_REAL_HOME (el control de abajo).
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('T24 (8.4) ExamenPeriodico_HomeAjena_NoTocaLaunchd — desde una HOME que no es la del usuario, launchd no se toca', async (t) => {
  const b = banco();
  const nodeFalso = binDeNode(b);
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const plist = path.join(agentes, 'ar.com.tycon.examen-periodico.plist');
  const bitacora = path.join(b.raiz, 'launchctl.log');
  const launchctlFalso = path.join(b.raiz, 'launchctl-falso.sh');
  ejecutable(launchctlFalso, '#!/bin/sh\necho "$@" >> "$LAUNCHCTL_LOG"\nexit 0\n');
  assert.notStrictEqual(fs.realpathSync(b.casa), fs.realpathSync(os.userInfo().homedir), 'la HOME del caso no es la del usuario');

  // La máquina DESIGNADA: sin la guarda, esta corrida escribiría el plist y haría bootstrap.
  const env = {
    PATH: PATH_DE_LAUNCHD, HOME: b.casa, USERPROFILE: b.casa,
    TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner, TYCON_EXAM_REPO: b.repo,
    TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes,
    LAUNCHCTL_BIN: launchctlFalso, LAUNCHCTL_LOG: bitacora,
  };
  const correrCon = (args, extra = {}) => spawnSync(nodeFalso, [EXAMEN, ...args], { encoding: 'utf8', env: { ...env, ...extra } });

  for (const args of [['--install-task', '--check'], ['--install-task']]) {
    const r = correrCon(args);
    const dicho = `${r.stdout}${r.stderr}`;
    assert.strictEqual(r.status, 0, `${args.join(' ')}: sale 0\n${dicho}`);
    assert.ok(!fs.existsSync(bitacora), `${args.join(' ')}: ninguna llamada a launchctl — llegó: ${fs.existsSync(bitacora) ? fs.readFileSync(bitacora, 'utf8') : ''}`);
    assert.ok(!fs.existsSync(plist), `${args.join(' ')}: ni un plist escrito`);
    const lineas = dicho.split('\n').filter((l) => l.trim());
    assert.strictEqual(lineas.length, 1, `${args.join(' ')}: lo dice en UNA línea\n${dicho}`);
    assert.match(lineas[0], /HOME/, 'la línea dice que la HOME no es la del usuario');
    assert.match(lineas[0], /launchd/, 'y que por eso no toca launchd');
    assert.ok(!/[🛑🔴🔕⛔]/u.test(dicho), 'sin alarmas: en una prueba es lo esperado');
  }

  // Tampoco retira: un disparador en esa HOME, con la máquina NO designada, no dispara un bootout sobre el usuario real.
  fs.mkdirSync(agentes, { recursive: true });
  fs.writeFileSync(plist, '<plist/>\n');
  const r2 = correrCon(['--install-task'], { TYCON_EXAM_MACHINE: 'otra-maquina' });
  assert.strictEqual(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  assert.ok(!fs.existsSync(bitacora), 'ni un bootout: el dominio de launchd es el del usuario real');
  assert.ok(fs.existsSync(plist), 'y no borra nada');
  fs.rmSync(plist);

  // Control: con esa misma HOME declarada como la del usuario, la misma corrida SÍ llega a launchctl — la que calla es la guarda.
  await t.test('control: con la HOME del usuario, instala y registra la tarea', { skip: SOLO_MAC }, () => {
    const r3 = correrCon(['--install-task'], { TYCON_EXAM_REAL_HOME: b.casa });
    assert.strictEqual(r3.status, 0, `${r3.stdout}\n${r3.stderr}`);
    assert.ok(fs.existsSync(plist), 'con la HOME real, instala');
    assert.match(fs.readFileSync(bitacora, 'utf8'), /bootstrap/, 'y registra la tarea');
  });
});

// ── T32 ─────────────────────────────────────────────────────────────────────
test('T32 (8.4) ExamenPeriodico_HomeConOtraCaja_EsLaMisma — la misma carpeta escrita con otra caja es la misma HOME', { skip: SOLO_MAC }, (t) => {
  const b = banco();
  const otraCaja = path.join(path.dirname(b.casa), path.basename(b.casa).toUpperCase());
  if (!fs.existsSync(otraCaja)) {
    t.skip('ℹ NO MEDIDO: este disco distingue mayúsculas — la misma HOME no se puede escribir con otra caja');
    return;
  }
  const nodeFalso = binDeNode(b);
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const plist = path.join(agentes, 'ar.com.tycon.examen-periodico.plist');
  const bitacora = path.join(b.raiz, 'launchctl.log');
  const launchctlFalso = path.join(b.raiz, 'launchctl-falso.sh');
  ejecutable(launchctlFalso, '#!/bin/sh\necho "$@" >> "$LAUNCHCTL_LOG"\nexit 0\n');
  const r = spawnSync(nodeFalso, [EXAMEN, '--install-task'], {
    encoding: 'utf8',
    env: {
      PATH: PATH_DE_LAUNCHD, HOME: otraCaja, TYCON_EXAM_REAL_HOME: b.casa,
      TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner, TYCON_EXAM_REPO: b.repo,
      TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes,
      LAUNCHCTL_BIN: launchctlFalso, LAUNCHCTL_LOG: bitacora,
    },
  });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /no es la del usuario/, 'la HOME escrita con otra caja no es «ajena»');
  assert.ok(fs.existsSync(plist), 'instala el disparador');
  assert.match(fs.readFileSync(bitacora, 'utf8'), /bootstrap/, 'y registra la tarea');
});

// ─────────────────────────────────────────────────────────────────────────────────────────
// Los días del examen se escriben en inglés, y un día que no existe no se descarta callado
// ─────────────────────────────────────────────────────────────────────────────────────────
// 🔴 Si la tabla de días sólo conociera los nombres en castellano, `"friday"` no daría error:
//    el filtro lo descartaría y el examen quedaría programado un día menos sin que nadie lo supiera. Que los nombres en
//    castellano sigan valiendo en las máquinas del equipo lo prueba legacy-names-g.test.js (con el mapa de renombres).

test('T72 exam_days_in_english: los siete días se escriben en inglés; sin días, martes y viernes; mayúsculas y espacios no importan', () => {
  const base = { label: 'l', nodeBin: '/usr/bin/node', script: '/x.js', hour: '02:00' };
  const dias = (xml) => [...xml.matchAll(/<key>Weekday<\/key><integer>(\d)<\/integer>/g)].map((m) => Number(m[1]));
  assert.deepStrictEqual(dias(E.plistDeseado({ ...base, scheduled_days: ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] })), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepStrictEqual(dias(E.plistDeseado({ ...base, scheduled_days: [' Friday ', 'TUESDAY'] })), [5, 2]);
  assert.deepStrictEqual(dias(E.plistDeseado(base)), [2, 5], 'sin scheduled_days: los de siempre');
  assert.deepStrictEqual(dias(E.plistDeseado({ ...base, scheduled_days: [] })), [2, 5]);
  assert.deepStrictEqual(E.diasProgramados(['friday', 'friyay', 7]), { numeros: [5], desconocidos: ['friyay', '7'] });
  assert.deepStrictEqual(E.diasProgramados(undefined), { numeros: [2, 5], desconocidos: [] });
  // Un valor que no es lista es desconocido (no cae callado a martes y viernes).
  for (const raro of ['monday', { 0: 'monday' }, 5]) {
    const d = E.diasProgramados(raro);
    assert.deepStrictEqual(d.numeros, [], `${JSON.stringify(raro)}: no se inventan días`);
    assert.strictEqual(d.desconocidos.length, 1, `${JSON.stringify(raro)}: se nombra como desconocido`);
    assert.match(d.desconocidos[0], /no es una lista/, `${JSON.stringify(raro)}: y dice por qué — ${d.desconocidos[0]}`);
  }
});

// La negativa sale por la salida normal, no sólo por la de error: el instalador llama
// al guion con esa salida tapada, y en la máquina designada nadie se enteraría. Además un valor que no es lista no escribe el
// disparador con los días de siempre antes de caerse. 🔴 Falla si la salida normal viene vacía, o si con "monday" queda plist.
test('T72 exam_refusal_visible: la negativa sale por la salida normal (la que el instalador no tapa), también con un valor que no es lista; --dry-run marca el día raro', async (t) => {
  await t.test('la negativa por el día, al instalar la tarea', { skip: SOLO_MAC }, () => {
    for (const scheduled_days of [['tuesday', 'friyay'], 'monday']) {
      for (const extra of [[], ['--check']]) {
        const b = banco({ config: { scheduled_days } });
        const { r, plist } = instalarEn(b, 'Devas-Mac-mini', extra);
        const caso = `${JSON.stringify(scheduled_days)} ${extra.join(' ')}`;
        assert.strictEqual(r.status, 2, `${caso}: se niega (${r.stderr})`);
        assert.ok(!fs.existsSync(plist), `${caso}: no escribe el disparador`);
        assert.match(r.stdout || '', /NO instalo el disparador del examen/, `${caso}: lo dice por la salida normal — «${r.stdout}»`);
      }
    }
  });
  const b = banco({ config: { scheduled_days: ['tuesday', 'friyay'] } });
  const dry = spawnSync(process.execPath, [EXAMEN, '--dry-run'], { encoding: 'utf8', env: { ...process.env, HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg } });
  assert.match(dry.stdout || '', /friyay.*no es un día|no es un día.*friyay/, `--dry-run marca el día que no existe — «${dry.stdout}»`);
});

test('T72 exam_unknown_day_refused: con un día que no existe --install-task se niega (sale 2), lo nombra y no deja disparador; con --install-task --check, lo mismo', { skip: SOLO_MAC }, () => {
  const b = banco({ config: { scheduled_days: ['tuesday', 'friyay'] } });
  const { r, plist } = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(r.status, 2, 'un disparador que correría menos días de los que dice la configuración no se instala');
  assert.ok(!fs.existsSync(plist), 'no quedó disparador');
  const salida = `${r.stdout || ''}${r.stderr || ''}`;
  assert.match(salida, /friyay/, 'dice cuál es el día que no conoce');
  assert.match(salida, /monday.*sunday|sunday.*saturday/, 'y cuáles valen');
  // `--check` sólo vale junto a `--install-task` (solo, el guion decide si le toca y corre): con el día desconocido
  // tampoco lo pasa por alto. Corrido de verdad, en otra HOME de laboratorio: lo nombra, sale 2 y no escribe nada.
  const b2 = banco({ config: { scheduled_days: ['tuesday', 'friyay'] } });
  const chk = instalarEn(b2, 'Devas-Mac-mini', ['--check']);
  assert.strictEqual(chk.r.status, 2, `--install-task --check con un día que no existe sale 2 (${chk.r.stderr})`);
  assert.match(`${chk.r.stdout || ''}${chk.r.stderr || ''}`, /friyay/, 'y nombra el día');
  assert.ok(!fs.existsSync(chk.plist), '--check no escribe el disparador');
  const logCheck = path.join(b2.raiz, 'launchctl.log');
  assert.ok(!fs.existsSync(logCheck) || !fs.readFileSync(logCheck, 'utf8').trim(), '--check no llama a launchctl');
  // controles: con días que existen se instala; y `--install-task --check` sobre lo instalado sale 0 sin decir nada
  const b3 = banco();
  const ok = instalarEn(b3, 'Devas-Mac-mini');
  assert.strictEqual(ok.r.status, 0, `control: con días que existen se instala (${ok.r.stderr})`);
  assert.ok(fs.existsSync(ok.plist), 'control: quedó el disparador');
  const alDia = instalarEn(b3, 'Devas-Mac-mini', ['--check']);
  assert.strictEqual(alDia.r.status, 0, `control: --install-task --check con el disparador al día sale 0 (${alDia.r.stderr})`);
  assert.doesNotMatch(`${alDia.r.stdout || ''}`, /falta \(o cambió\)/, 'y no dice que falte');
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// T73-T76 — en la versión bajada, la máquina designada y el resultado viven en el clon de mantenimiento
//
// En una máquina que corre el examen desde la versión bajada (el árbol público instalado, sin git):
// ese árbol trae `exam-config.json` con la máquina designada vacía: si el instalador lo leyera, retiraría el disparador, y
// el examen no correría. El arranque marcaría el sello de la corrida a mano como «no lo escribió el job», porque
// buscaría el reporte en el árbol instalado. La máquina designada y el reporte que viaja son del clon de mantenimiento
// que la máquina declara (`paths.maintainers`), el mismo del que los avisos leen la noche.
// 🔴 T73, T74 y T75 fallan si se lee el árbol instalado en vez del clon de mantenimiento.
// ─────────────────────────────────────────────────────────────────────────────────────────────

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

test('T73 exam_reads_maintainers_clone: en la versión bajada, --dry-run lee la máquina designada y el reporte del clon de mantenimiento', () => {
  const b = maquinaConClonDeMantenimiento();
  const r = spawnSync(process.execPath, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--dry-run'],
    { encoding: 'utf8', env: ambienteDeLaMaquina(b, { TYCON_EXAM_MACHINE: 'Devas-Mac-mini' }) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /máquina designada: Devas-Mac-mini/, `la máquina designada sale del clon — «${r.stdout}»`);
  assert.match(r.stdout, /HOY LE TOCA/, 'y le toca correr');
  assert.ok(r.stdout.includes(`publica desde:     ${b.repo}`), `el reporte viaja desde el clon (story 8.312) — «${r.stdout}»`);
  assert.match(r.stdout, /del clon de mantenimiento/, 'y lo dice');
});

test('T74 exam_task_installed_from_maintainers_clone: en la versión bajada, --install-task programa el examen desde el árbol instalado', { skip: SOLO_MAC }, () => {
  const b = maquinaConClonDeMantenimiento();
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const launchctlFalso = path.join(b.raiz, 'launchctl-falso.sh');
  ejecutable(launchctlFalso, '#!/bin/sh\necho "$@" >> "$LAUNCHCTL_LOG"\nexit 0\n');
  const nodeFalso = binDeNode(b);
  const r = spawnSync(nodeFalso, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--install-task'], {
    encoding: 'utf8',
    env: ambienteDeLaMaquina(b, {
      PATH: PATH_DE_LAUNCHD, TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes,
      TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: launchctlFalso, LAUNCHCTL_LOG: path.join(b.raiz, 'launchctl.log'),
    }),
  });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const plist = path.join(agentes, 'ar.com.tycon.examen-periodico.plist');
  assert.ok(fs.existsSync(plist), `quedó el disparador — «${r.stdout}»`);
  assert.ok(fs.readFileSync(plist, 'utf8').includes(path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js')),
    'y corre el código del árbol instalado');
  // control: la misma máquina sin el clon de mantenimiento declarado no programa nada (la copia pública no designa)
  fs.rmSync(path.join(b.casa, '.tycon', 'config.json'));
  fs.rmSync(plist);
  const sin = spawnSync(nodeFalso, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--install-task'], {
    encoding: 'utf8',
    env: ambienteDeLaMaquina(b, {
      PATH: PATH_DE_LAUNCHD, TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes,
      TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: launchctlFalso, LAUNCHCTL_LOG: path.join(b.raiz, 'launchctl.log'),
    }),
  });
  assert.strictEqual(sin.status, 0, sin.stderr);
  assert.ok(!fs.existsSync(plist), 'control: sin clon declarado, la copia pública no programa el examen');
});

test('T75 notice_reads_exam_from_maintainers_clone: el aviso de arranque lee el resultado del clon y no denuncia un sello legítimo', () => {
  const b = maquinaConClonDeMantenimiento();
  const ahora = new Date().toISOString();
  escribir(path.join(b.repo, E.RUTA_REPORTE_QUE_VIAJA), {
    ts: ahora, estado: 'completo', maquina: 'devas-mac-mini', tool: 'both', runs: 3,
    criterio: 1, inestables: 0, paridadReal: 0, baselineRegressions: 0, erroresDeCorrida: 0, skippedMcp: 0, fugas: 0,
  });
  // el sello que deja la corrida al terminar, en la carpeta del estado de esta máquina
  const sello = path.join(b.casa, '.tycon', 'state', 'periodic-exam-last-run');
  fs.mkdirSync(path.dirname(sello), { recursive: true });
  fs.writeFileSync(sello, ahora);
  const r = spawnSync(process.execPath, [path.join(b.arbol, 'scripts', 'hooks', 'bench-notice.js')], {
    encoding: 'utf8', input: '{"source":"startup"}',
    env: ambienteDeLaMaquina(b, {
      TYCON_BENCH_DIR: path.join(b.repo, 'scripts', 'controls-bench', '.bench'),
      TYCON_SUITES_REPORT: b.reporteSuites, TYCON_BENCH_REPORT: b.reporteBanco, TYCON_EVAL_SANDBOX: '',
    }),
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /examen de revisores \(\d{4}-\d{2}-\d{2}, hace 0 día/, `el aviso habla del examen del clon — «${r.stdout}»`);
  assert.match(r.stdout, /1 de criterio/, 'con sus números');
  assert.doesNotMatch(r.stdout, /no lo escribió el job/, 'y el sello de la ejecución no se toma por uno escrito a mano');
});

test('T76 exam_own_config_wins: un árbol que designa máquina (un clon completo) se lee a sí mismo, aunque haya clon de mantenimiento', () => {
  const b = maquinaConClonDeMantenimiento();
  fs.writeFileSync(path.join(b.arbol, 'scripts', 'controls-bench', 'exam-config.json'),
    JSON.stringify({ designated_machine: 'Otra-Mac', days_between_runs: 2, scheduled_days: ['tuesday', 'friday'], hour: '02:00' }));
  const r = spawnSync(process.execPath, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--dry-run'],
    { encoding: 'utf8', env: ambienteDeLaMaquina(b, { TYCON_EXAM_MACHINE: 'Devas-Mac-mini' }) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /máquina designada: Otra-Mac/, `manda la configuración propia — «${r.stdout}»`);
  // el árbol propio se nombra por su ruta real (en macOS, /var es /private/var)
  assert.ok(r.stdout.includes(`publica desde:     ${fs.realpathSync(b.arbol)}`), `y el reporte viaja desde el árbol propio — «${r.stdout}»`);
  // y una máquina que no usa la versión bajada tampoco mira el clon de mantenimiento
  const c = maquinaConClonDeMantenimiento({ release: false });
  const r2 = spawnSync(process.execPath, [path.join(c.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--dry-run'],
    { encoding: 'utf8', env: ambienteDeLaMaquina(c, { TYCON_EXAM_MACHINE: 'Devas-Mac-mini' }) });
  assert.strictEqual(r2.status, 0, r2.stderr);
  assert.match(r2.stdout, /máquina designada: \(ninguna/, `sin versión bajada, la copia pública: nadie designado — «${r2.stdout}»`);
});

test('T77 fake_node_never_touches_the_real_one: armar el node falso dos veces no toca el node real (2026-10-13)', () => {
  // 🔴 Con un enlace duro, la segunda llamada copiaría el node real sobre sí mismo y macOS lo invalidaría.
  const huella = () => require('crypto').createHash('sha256').update(fs.readFileSync(process.execPath)).digest('hex');
  const real = fs.statSync(process.execPath);
  const antes = huella();
  const b = banco();
  const primero = binDeNode(b);
  const segundo = binDeNode(b);
  assert.strictEqual(primero, segundo, 'la segunda llamada reusa el mismo node falso');
  const falso = fs.statSync(primero);
  assert.notStrictEqual(falso.ino, real.ino, 'el node falso es otro archivo, no un enlace al real');
  assert.strictEqual(fs.statSync(process.execPath).nlink, real.nlink, 'el node real no ganó enlaces');
  assert.strictEqual(huella(), antes, 'y sus bytes no cambiaron');
  const r = spawnSync(primero, ['-e', 'process.stdout.write("vivo")'], { encoding: 'utf8' });
  assert.strictEqual(r.stdout, 'vivo', `el node falso arranca (${r.status} ${r.signal || ''})`);
  // el freno: si el destino ES el node real, no se escribe y la prueba falla en seco. El «node real» de este tramo es un
  // archivo del laboratorio: ni siquiera para probar el freno se arma un enlace al de verdad.
  const otra = banco();
  const deMentira = path.join(otra.raiz, 'node-real-de-mentira');
  fs.writeFileSync(deMentira, 'no soy node\n');
  fs.mkdirSync(path.join(otra.raiz, 'bin-falso'), { recursive: true });
  fs.linkSync(deMentira, path.join(otra.raiz, 'bin-falso', `node${EXE}`));
  assert.throws(() => binDeNode(otra, { real: deMentira }), /es el node real/, 'con el real en el destino, frena antes de escribir');
  assert.strictEqual(fs.readFileSync(deMentira, 'utf8'), 'no soy node\n', 'y no lo tocó');
});

// ── T24: el disparador del examen con el Node propio del arnés ──────────────────────────────────────────
test('T24 Examen_NodeDelArnes_PlistConCurrentYHerramientas @story-8.39 @ac-9', { skip: SOLO_MAC }, () => {
  const b = banco();
  // las herramientas del dev, en OTRA carpeta del PATH de quien instala, con su node al lado (codex es
  // `#!/usr/bin/env node`): copias, nunca un enlace al node real
  const delDev = path.join(b.raiz, 'npm-global', 'bin');
  fs.mkdirSync(delDev, { recursive: true });
  copiarNode(process.execPath, path.join(delDev, 'node'));
  ejecutable(path.join(delDev, 'claude'), '#!/bin/sh\necho ok\nexit 0\n');
  ejecutable(path.join(delDev, 'codex'), '#!/usr/bin/env node\nconsole.log("ok");\n');
  // el Node del arnés: una COPIA del node real en versions/<v>/bin/node y el enlace current
  const nodo = (v) => {
    const d = path.join(b.casa, '.tycon', 'node', 'versions', v, 'bin');
    fs.mkdirSync(d, { recursive: true });
    if (!fs.existsSync(path.join(d, 'node'))) copiarNode(process.execPath, path.join(d, 'node'));
    const cur = path.join(b.casa, '.tycon', 'node', 'current');
    try { fs.unlinkSync(cur); } catch (_) { /* no había */ }
    fs.symlinkSync(path.join('versions', v), cur, 'dir');
    return path.join(cur, 'bin', 'node');
  };
  const current = nodo('v24.21.0');
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const instalar = (bin, extra = []) => spawnSync(bin, [EXAMEN, '--install-task', ...extra], { encoding: 'utf8', env: {
    PATH: `${delDev}:${PATH_DE_LAUNCHD}`, HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner, TYCON_EXAM_REPO: b.repo,
    TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes, TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: '/usr/bin/true',
  } });
  const plistFile = path.join(agentes, 'ar.com.tycon.examen-periodico.plist');
  const r = instalar(current);
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const plist = fs.readFileSync(plistFile, 'utf8');
  assert.ok(plist.includes(`<string>${current}</string>`), `el plist nombra current, no la carpeta numerada — ${plist}`);
  assert.ok(!plist.includes('versions/v24.21.0'), 'nunca la carpeta numerada');
  const anotado = JSON.parse(fs.readFileSync(path.join(b.casa, '.claude', '.tycon-pipeline', 'exam-tools.json'), 'utf8'));
  assert.strictEqual(anotado.claude, delDev, 'exam-tools.json anota la carpeta de claude');
  assert.strictEqual(anotado.codex, delDev, 'y la de codex');
  // bajo el PATH mínimo de launchd, con el Node del arnés: encuentra las dos por la carpeta anotada y codex corre con su node
  const probe = spawnSync(current, ['-e', `
    const R = require(${JSON.stringify(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'))});
    R.asegurarPathDeHerramientas();
    const c = R.rutaDeHerramienta('codex'), cl = R.rutaDeHerramienta('claude');
    const run = require('child_process').spawnSync(c, ['--version'], { encoding: 'utf8' });
    process.stdout.write(JSON.stringify({ c, cl, status: run.status, out: (run.stdout || '').trim() }));`], { encoding: 'utf8', env: { PATH: PATH_DE_LAUNCHD, HOME: b.casa } });
  const pj = JSON.parse(probe.stdout || '{}');
  assert.strictEqual(pj.c, path.join(delDev, 'codex'), `codex por la carpeta anotada — ${probe.stdout}${probe.stderr}`);
  assert.strictEqual(pj.cl, path.join(delDev, 'claude'));
  assert.deepStrictEqual([pj.status, pj.out], [0, 'ok'], 'codex corre bajo el PATH de launchd (encuentra el node de su carpeta)');
  // cambiar current de versión no cambia el plist
  const antes = fs.readFileSync(plistFile, 'utf8');
  nodo('v24.22.0');
  const chk = instalar(current, ['--check']);
  assert.strictEqual(chk.status, 0);
  assert.doesNotMatch(chk.stdout, /falta \(o cambió\)/, 'cambiar de versión no pide reinstalar el disparador');
  assert.strictEqual(fs.readFileSync(plistFile, 'utf8'), antes);
  // sin current: process.execPath, como hoy
  fs.unlinkSync(path.join(b.casa, '.tycon', 'node', 'current'));
  const viejo = path.join(delDev, 'node');
  const r2 = instalar(viejo);
  assert.strictEqual(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  const p2 = fs.readFileSync(plistFile, 'utf8');
  assert.ok([viejo, fs.realpathSync(viejo)].some((x) => p2.includes(`<string>${x}</string>`)), `sin el Node del arnés, el node que corre — ${p2}`);
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// La anotación de las herramientas: se renueva al instalar, se revalida al lanzar, y un PATH pobre no la pisa
// ─────────────────────────────────────────────────────────────────────────────────────────────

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

function instalarConPath(b, nodeBin, pathDeQuienInstala, extra = {}) {
  const agentes = path.join(b.raiz, 'LaunchAgents');
  return spawnSync(nodeBin, [EXAMEN, '--install-task'], { encoding: 'utf8', env: Object.assign({
    PATH: pathDeQuienInstala, HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner, TYCON_EXAM_REPO: b.repo,
    TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes, TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: '/usr/bin/true',
  }, extra) });
}

test('T1 StaleAnnotation_AsksLoginShellBeforeLaunch @ac-1: la carpeta anotada ya no tiene claude; el shell de inicio sí', { skip: SOLO_MAC }, () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const viejas = path.join(b.raiz, 'nvm-viejo', 'bin');
  fs.mkdirSync(viejas, { recursive: true });
  const buenas = herramientasEn(path.join(b.raiz, 'nvm-nuevo', 'bin'));
  escribir(rutaDeLaAnotacion(b), { claude: viejas, codex: viejas, at: haceDias(9) });
  const sh = shellDeInicio(b, `${buenas}:${PATH_DE_LAUNCHD}`);
  const r = correrComoLaunchd(b, nodeFalso, ['--force'], { SHELL: sh.shell });
  assert.ok(fs.existsSync(b.bitacora), `no llegó al runner:\n${r.stdout}\n${r.stderr}`);
  const a = leerAnotacion(b);
  assert.strictEqual(a.claude, buenas, 'anota la carpeta que resuelve el PATH del usuario');
  assert.strictEqual(a.codex, buenas);
  assert.strictEqual(sh.consultas(), 1, 'el shell de inicio se consulta una sola vez');
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /ruido del rc/, 'nada de la salida del shell va a la salida del examen');
});

test('T2 AnnotationRefreshedWithUnchangedTask @ac-1: con el disparador idéntico, la anotación se renueva igual', { skip: SOLO_MAC }, () => {
  const b = banco();
  const delDev = herramientasEn(path.join(b.raiz, 'npm-global', 'bin'));
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const r1 = instalarConPath(b, nodeFalso, `${delDev}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r1.status, 0, `${r1.stdout}\n${r1.stderr}`);
  const plist = path.join(b.raiz, 'LaunchAgents', 'ar.com.tycon.examen-periodico.plist');
  const antes = fs.readFileSync(plist, 'utf8');
  escribir(rutaDeLaAnotacion(b), { claude: '/no/existe', codex: '/no/existe', at: haceDias(9) });
  const r2 = instalarConPath(b, nodeFalso, `${delDev}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  assert.strictEqual(fs.readFileSync(plist, 'utf8'), antes, 'el disparador no cambió');
  assert.strictEqual(leerAnotacion(b).claude, delDev, 'y la anotación vieja se renovó');
  assert.strictEqual(leerAnotacion(b).codex, delDev);
});

test('T3 PoorPathKeepsGoodAnnotation @ac-1: un PATH sin las herramientas no pisa la anotación buena', { skip: SOLO_MAC }, () => {
  const b = banco();
  const delDev = herramientasEn(path.join(b.raiz, 'npm-global', 'bin'));
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  assert.strictEqual(instalarConPath(b, nodeFalso, `${delDev}:${PATH_DE_LAUNCHD}`).status, 0);
  const r = instalarConPath(b, nodeFalso, PATH_DE_LAUNCHD);
  assert.strictEqual(r.status, 0, `con la anotación buena alcanza las herramientas:\n${r.stdout}\n${r.stderr}`);
  assert.strictEqual(leerAnotacion(b).claude, delDev, 'la anotación buena sigue');
  assert.strictEqual(leerAnotacion(b).codex, delDev);
});

test('T3b ToolMissingEverywhere_IncompleteWithMotivo @ac-1: ni la carpeta anotada ni el PATH del usuario traen claude', () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const viejas = path.join(b.raiz, 'nvm-viejo', 'bin');
  fs.mkdirSync(viejas, { recursive: true });
  escribir(rutaDeLaAnotacion(b), { claude: viejas, codex: viejas, at: haceDias(9) });
  const antes = fs.readFileSync(rutaDeLaAnotacion(b), 'utf8');
  const sh = shellDeInicio(b, PATH_DE_LAUNCHD);
  const r = correrComoLaunchd(b, nodeFalso, ['--force'], { SHELL: sh.shell });
  assert.ok(!fs.existsSync(b.bitacora), 'no lanza nada');
  assert.notStrictEqual(r.status, 0, 'no poder medir nunca sale 0');
  const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.strictEqual(i.estado, 'incompleto');
  assert.match(i.motivo, /claude no está en la carpeta anotada ni en el PATH del usuario/);
  assert.doesNotMatch(i.motivo, /ruido del rc/, 'la salida del shell no va al motivo');
  assert.strictEqual(fs.readFileSync(rutaDeLaAnotacion(b), 'utf8'), antes, 'la anotación queda como estaba');
});

// La parte de T2, T2b, T3 y T4 que no necesita la tarea de la Mac: la anotación y la búsqueda, en cualquier sistema.
test('T4c AnnotationWithoutTheTask @ac-1 @ac-2: se anota desde el PATH, se renueva, un PATH pobre no la pisa, y engram se alcanza por ella', () => {
  const R = require(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'));
  const b = banco();
  const file = rutaDeLaAnotacion(b);
  const viejas = herramientasEn(path.join(b.raiz, 'nvm-viejo', 'bin'));
  const nuevas = herramientasEn(path.join(b.raiz, 'nvm-nuevo', 'bin'));
  const suyo = path.join(b.raiz, 'otra-carpeta', 'bin');
  fs.mkdirSync(suyo, { recursive: true });
  ejecutable(path.join(suyo, 'engram'), '#!/bin/sh\necho engram\nexit 0\n');
  const anotar = (...dirs) => { R.anotarCarpetas({ env: { PATH: [...dirs, PATH_DE_LAUNCHD].join(path.delimiter) }, file }); return leerAnotacion(b); };
  assert.strictEqual(anotar(viejas, suyo).claude, viejas);
  const a = anotar(nuevas, suyo);
  assert.deepStrictEqual([a.claude, a.codex, a.engram], [nuevas, nuevas, suyo], 'anota la carpeta nueva, aunque la vieja siga en el disco');
  const pobre = anotar();
  assert.deepStrictEqual([pobre.claude, pobre.codex, pobre.engram], [nuevas, nuevas, suyo], 'un PATH pobre no la pisa');
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const probe = spawnSync(nodeFalso, ['-e', `
    const R = require(${JSON.stringify(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'))});
    R.asegurarPathDeHerramientas();
    const run = require('child_process').spawnSync('engram', [], { encoding: 'utf8' });
    process.stdout.write(JSON.stringify({ ruta: R.rutaDeHerramienta('engram'), out: (run.stdout || '').trim() }));`],
  { encoding: 'utf8', env: { PATH: PATH_DE_LAUNCHD, HOME: b.casa, USERPROFILE: b.casa } });
  const pj = JSON.parse(probe.stdout || '{}');
  assert.strictEqual(pj.ruta, path.join(suyo, `engram${EXE}`), `${probe.stdout}${probe.stderr}`);
  assert.strictEqual(pj.out, 'engram', 'y por nombre pelado también lo encuentra');
});

test('T4 EngramAnnotatedAndOnPath @ac-2: engram del PATH de quien instala, alcanzable con el PATH de launchd', { skip: SOLO_MAC }, () => {
  const b = banco();
  const delDev = herramientasEn(path.join(b.raiz, 'npm-global', 'bin'));
  const suyo = path.join(b.raiz, 'otra-carpeta', 'bin');
  fs.mkdirSync(suyo, { recursive: true });
  ejecutable(path.join(suyo, 'engram'), '#!/bin/sh\necho engram\nexit 0\n');
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const r = instalarConPath(b, nodeFalso, `${delDev}:${suyo}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.strictEqual(leerAnotacion(b).engram, suyo, 'anota la carpeta de engram');
  const probe = spawnSync(nodeFalso, ['-e', `
    const R = require(${JSON.stringify(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'))});
    R.asegurarPathDeHerramientas();
    const run = require('child_process').spawnSync('engram', [], { encoding: 'utf8' });
    process.stdout.write(JSON.stringify({ ruta: R.rutaDeHerramienta('engram'), out: (run.stdout || '').trim() }));`],
  { encoding: 'utf8', env: { PATH: PATH_DE_LAUNCHD, HOME: b.casa } });
  const pj = JSON.parse(probe.stdout || '{}');
  assert.strictEqual(pj.ruta, path.join(suyo, 'engram'), `${probe.stdout}${probe.stderr}`);
  assert.strictEqual(pj.out, 'engram', 'por nombre pelado también lo encuentra: el PATH del proceso lo trae');
});

test('T4b EngramFolderFromPath_NotFixed @ac-2: la carpeta sale del PATH, también en Windows; ninguna ruta fija', () => {
  const R = require(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'anotacion-'));
  TMPS.push(dir);
  const file = path.join(dir, 'exam-tools.json');
  const mac = R.anotarCarpetas({ env: { PATH: '/srv/propio/bin:/usr/bin' }, file, platform: 'darwin', ejecutable: (p) => p === '/srv/propio/bin/engram' });
  assert.strictEqual(mac.engram, '/srv/propio/bin');
  const win = R.anotarCarpetas({ env: { PATH: 'C:\\Windows;D:\\herramientas\\engram' }, file, platform: 'win32',
    ejecutable: (p) => p === 'D:\\herramientas\\engram\\engram.exe' || p === 'D:\\herramientas\\engram\\claude.cmd' });
  assert.strictEqual(win.engram, 'D:\\herramientas\\engram', 'separador «;» y engram.exe');
  assert.strictEqual(win.claude, 'D:\\herramientas\\engram', 'claude.cmd también cuenta');
  const ruta = R.rutaDeHerramienta('engram', { platform: 'win32', nodeBin: 'C:\\node\\node.exe', anotadas: { engram: 'D:\\herramientas\\engram' },
    ejecutable: (p) => p === 'D:\\herramientas\\engram\\engram.exe' });
  assert.strictEqual(ruta, 'D:\\herramientas\\engram\\engram.exe');
  const env = { PATH: 'C:\\Windows' };
  R.asegurarPathDeHerramientas(env, 'C:\\node\\node.exe', { engram: 'D:\\herramientas\\engram' }, 'win32');
  assert.ok(env.PATH.split(';').includes('D:\\herramientas\\engram'), env.PATH);
  for (const f of ['tools-path.js', 'periodic-exam.js'])
    assert.doesNotMatch(fs.readFileSync(path.join(TCG, 'scripts', 'controls-bench', f), 'utf8'), /\/opt\/homebrew/, `${f} no trae una ruta fija de Homebrew`);
});

test('T5 ChildCrash_MotivoCarriesStderr @ac-4: el motivo trae la última línea de error del hijo y su código', () => {
  const b = banco({ modoRunner: 'stderr' });
  correr(b, [], { RUNNER_ERR: 'arranca el banco\nError: se cayó el banco al leer la memoria\n' });
  const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.strictEqual(i.estado, 'incompleto');
  assert.match(i.motivo, /exit 1/);
  assert.match(i.motivo, /se cayó el banco al leer la memoria/);
  assert.doesNotMatch(i.motivo, /\n/, 'en una línea');
  assert.ok(i.motivo.length <= 400 + 120, `a lo sumo 400 de error más la frase: ${i.motivo.length}`);
});

// las llaves de mentira se arman por partes: escritas enteras, el freno de publicación las toma por secretos de verdad
const PEM_INICIO = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
const PEM_FIN = ['-----END', 'PRIVATE KEY-----'].join(' ');
const LLAVE_AWS = ['AKIA', 'ABCDEFGHIJKLMNOP'].join('');

test('T5b ChildCrash_MotivoRedactsSecrets @ac-4: un token o una URL con clave en el error no llegan al motivo', () => {
  const b = banco({ modoRunner: 'stderr' });
  const token = ['sk', 'ant', 'fake0123456789abcdefABCDEF0123456789'].join('-');
  const portador = 'abcdEFGH1234ijklMNOP5678qrstUVWX9012';
  correr(b, [], { RUNNER_ERR: `fatal: https://usuario:clave-secreta-123@dev.example.com/repo\nAuthorization: Bearer ${portador}\nError: token=${token}\n` });
  const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  for (const s of [token, portador, 'clave-secreta-123']) assert.ok(!i.motivo.includes(s), `el motivo trae «${s}»: ${i.motivo}`);
  assert.match(i.motivo, /exit 1/);
});

test('T5c ChildCrash_MotivoRedactsOtherSecretForms @ac-4: clave: valor, JSON, llaves conocidas, PEM y caracteres de control', () => {
  const { colaDeError } = require(EXAMEN);
  const pem = [PEM_INICIO, 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7/abc+defGHIJ',
    'kLmNoPqRsTuVwXyZ0123456789+/abcdefGHIJKLmnopQRSTuvwxYZ01234567', PEM_FIN];
  const github = ['ghp', 'abcdefghijklmnop1234'].join('_');
  const err = ['api_key: valor-secreto-1', '{"password":"valor-secreto-2"}', 'Authorization: token valor-secreto-3',
    `llave ${LLAVE_AWS} y ${github} y sk-corta12345`, ...pem,
    `Error: se cayó${String.fromCharCode(0x202e)}al leer${String.fromCharCode(0x1b)}[31m`].join('\n');
  const cola = colaDeError(err);
  for (const s of ['valor-secreto-1', 'valor-secreto-2', 'valor-secreto-3', LLAVE_AWS, github,
    'sk-corta12345', 'MIIEvQIBADANBgkqhkiG9w0', 'kLmNoPqRsTuVwXyZ', String.fromCharCode(0x202e), String.fromCharCode(0x1b)])
    assert.ok(!cola.includes(s), `la cola trae «${s}»: ${cola}`);
  assert.match(cola, /se cayó/, 'el error en sí queda');
  // cortada por el tope de caracteres, la primera línea viene partida: no se guarda
  assert.doesNotMatch(colaDeError('ieDEFGH-resto-de-un-secreto-partido\nError: otra cosa', true), /resto-de-un-secreto/);
  assert.match(colaDeError('arranca el banco\nError: otra cosa'), /arranca el banco/, 'sin corte, la primera línea queda');
});

test('T5d ChildCrash_MotivoKeepsCauseAndHidesRestOfSecret @ac-4: la causa le gana a la pila; la palabra sensible tapa el resto de la línea', () => {
  const { colaDeError } = require(EXAMEN);
  for (const [error, secreto] of [[`${['AWS', 'SECRET', 'ACCESS', 'KEY'].join('_')}: ${['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/')}`, 'wJalrXUtnFEMI'],
    ['secretKey: hunter2pass', 'hunter2pass'], ['client_secret_value=hunter2pass', 'hunter2pass'],
    ['private_key: AbCdEf0123xyz', 'AbCdEf0123xyz'], ['PAT=abcd1234efgh', 'abcd1234efgh'], ['Error: --password hunter2', 'hunter2'],
    ['curl -u admin:hunter2 https://x', 'admin:hunter2'], ['password: una clave con espacios', 'con espacios'],
    [`{"k":"${PEM_INICIO}\\nMIIEvQIBADAN\\nAbCdEf0123==\\n${PEM_FIN}"}`, 'MIIEvQIBADAN'],
    ['AbCdEf0123==', 'AbCdEf0123']])
    assert.ok(!colaDeError(error).includes(secreto), `«${secreto}» llega a la cola: ${colaDeError(error)}`);
  const caida = `/x/runner.js:3\n  throw new Error("se cayó leyendo la memoria")\n  ^\n\nError: se cayó leyendo la memoria\n${'    at Object.<anonymous> (/x/runner.js:3:9)\n'.repeat(12)}\nNode.js v24.0.0\n`;
  const cola = colaDeError(caida);
  assert.match(cola, /Error: se cayó leyendo la memoria/, `la causa queda: ${cola}`);
  assert.doesNotMatch(cola, /\bat Object|Node\.js v/, 'la pila y el pie de Node no ocupan la cola');
});

test('T5f ChildCrash_MotivoRedactsAcrossOtherLineBreaksAndPrefixes @ac-4: \\r o U+2028 a mitad de línea, más prefijos y formas de -u', () => {
  const { colaDeError } = require(EXAMEN);
  // Los ejemplos con forma de clave de proveedor van armados por partes: ninguna línea trae el valor entero, y el
  // escaneo de secretos de GitHub no los toma por una credencial.
  const stripe = 'sk_' + 'live_abcdefgh1234';
  const gitlab = 'glpat' + '-abcdefghijkl12';
  const aws = 'ASIA' + 'ABCDEFGHIJKLMNOP';
  const google = 'AIza' + 'SyAbcdefghijklmnopqrstu';
  const npm = 'npm' + '_abcdefghijklmnop1234';
  for (const [error, secreto] of [['password: una clave\rzzz', 'una clave'],
    [`token: valor-secreto${String.fromCharCode(0x2028)}resto`, 'valor-secreto'], ['passphrase frase secreta', 'frase secreta'],
    [`Error ${stripe}`, stripe], [gitlab, gitlab], [aws, aws], [google, google],
    [npm, npm], ['-u admin:hunter2 https://x', 'admin:hunter2'],
    ['curl --user=admin:hunter2 https://x', 'admin:hunter2'], ['curl -u "admin:con espacio" https://x', 'con espacio']])
    assert.ok(!colaDeError(error).includes(secreto), `«${secreto}» llega a la cola: ${colaDeError(error)}`);
});

test('T5g ChildCrash_MotivoRedactsAcrossEveryLineBreak @ac-4: cada corte de renglón, antes o después de la clave, la deja tapada y no parte la cola', () => {
  const { colaDeError } = require(EXAMEN);
  const cortes = { '\\r': '\r', '\\r\\n': '\r\n', '\\n': '\n', '\\v': '\v', '\\f': '\f', 'U+0085': String.fromCharCode(0x85),
    'U+2028': String.fromCharCode(0x2028), 'U+2029': String.fromCharCode(0x2029) };
  for (const [nombre, corte] of Object.entries(cortes)) {
    for (const linea of [`password: clave secreta${corte}zzz`, `zzz${corte}password: clave secreta`, `token=clave secreta${corte}${corte}fin`]) {
      const cola = colaDeError(linea);
      assert.ok(!cola.includes('clave secreta') && !cola.includes('secreta'), `con ${nombre}, la clave llega a la cola: ${JSON.stringify(cola)}`);
      assert.ok(!Object.values(cortes).some((c) => cola.includes(c)), `con ${nombre}, la cola queda partida: ${JSON.stringify(cola)}`);
    }
    // una llave en base64 sola en su renglón se descarta sólo si el corte la separa de lo anterior
    const cola = colaDeError(`fallo al leer${corte}QUJDREVGR0hJSktMTU5PUA==`);
    assert.ok(!cola.includes('QUJDREVGR0hJSktMTU5PUA'), `con ${nombre}, la línea en base64 llega a la cola: ${JSON.stringify(cola)}`);
  }
});

test('T5e ChildCrash_MultibyteSplitAcrossChunks @ac-4: un carácter partido entre dos trozos llega entero al motivo', () => {
  const b = banco({ modoRunner: 'stderr-split' });
  const error = 'Error: falló la conexión\n';
  const corte = Buffer.from('Error: fall').length + 1;   // entre los dos bytes de la «ó»
  correr(b, [], { RUNNER_ERR: error, RUNNER_CUT: String(corte) });
  const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.match(i.motivo, /falló la conexión/, i.motivo);
  assert.ok(!i.motivo.includes('�'), `sin caracteres rotos: ${i.motivo}`);
});

test('T2b InstallRenewsEvenIfOldFolderStillExists @ac-1: con la carpeta vieja todavía en el disco, --install-task anota la nueva', { skip: SOLO_MAC }, () => {
  const b = banco();
  const viejas = herramientasEn(path.join(b.raiz, 'nvm-viejo', 'bin'), { engram: true });
  const nuevas = herramientasEn(path.join(b.raiz, 'nvm-nuevo', 'bin'), { engram: true });
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  escribir(rutaDeLaAnotacion(b), { claude: viejas, codex: viejas, engram: viejas, at: haceDias(9) });
  const r = instalarConPath(b, nodeFalso, `${nuevas}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const a = leerAnotacion(b);
  for (const h of ['claude', 'codex', 'engram']) assert.strictEqual(a[h], nuevas, `${h}: anota la del PATH de quien instala, no la vieja que sigue existiendo`);
});

test('T3c LoginShellFails_MotivoSaysWhy @ac-1: si el shell de inicio no devuelve su PATH, el motivo lo dice', { skip: SOLO_MAC }, () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const viejas = path.join(b.raiz, 'nvm-viejo', 'bin');
  fs.mkdirSync(viejas, { recursive: true });
  escribir(rutaDeLaAnotacion(b), { claude: viejas, codex: viejas, at: haceDias(9) });
  correrComoLaunchd(b, nodeFalso, ['--force'], { SHELL: '/usr/bin/false' });
  const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.strictEqual(i.estado, 'incompleto');
  assert.match(i.motivo, /claude no está en la carpeta anotada, y el shell de inicio no devolvió su PATH/);
  assert.doesNotMatch(i.motivo, /ni en el PATH del usuario/, 'no culpa al PATH del usuario sin haberlo mirado');
});

test('T7 NoticeShowsLastAttemptMotivo @ac-5: el aviso nombra el último intento si es posterior al último completo', () => {
  const b = banco();
  escribir(b.reporteQueViaja, { kind: 'examen-periodico', estado: 'completo', alcance: 'completo',
    ts: haceDias(10), criterio: 0, inestables: 0, paridadReal: 0, baselineRegressions: 0, maquina: 'mini' });
  escribir(b.intento, { kind: 'examen-periodico-intento', ts: haceDias(2), estado: 'incompleto', fase: 'corrida',
    motivo: 'claude no está en la carpeta anotada ni en el PATH del usuario' });
  const a = avisar(b);
  assert.match(a.stdout, /NO ESTÁ CORRIENDO/);
  assert.match(a.stdout, /último intento \d{4}-\d\d-\d\d: claude no está en la carpeta anotada ni en el PATH del usuario/);
  escribir(b.intento, { kind: 'examen-periodico-intento', ts: haceDias(12), estado: 'incompleto', fase: 'corrida', motivo: 'algo viejo' });
  assert.doesNotMatch(avisar(b).stdout, /último intento/, 'un intento anterior al reporte no se nombra');
});

// T78 — the login shell query: each way of not getting the PATH says its cause, and a folder that cannot be noted
// says so instead of passing as «not in the PATH». The spawn is faked: no real shell is started.
// 🔴 Fails with: a branch of consultarShellDeInicio that returns no cause, or revalidarHerramientas without its catch.
test('T78 ToolsPath_ShellQueryBranches_SayTheirCause', () => {
  const TP = require(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'));
  const env = { SHELL: '/bin/zsh-de-mentira' };
  const con = (r) => () => r;
  assert.match(TP.consultarShellDeInicio({ env: {}, platform: 'darwin' }).causa, /no hay SHELL/);
  assert.match(TP.consultarShellDeInicio({ env, platform: 'darwin', spawnSync: con({ error: { code: 'ETIMEDOUT' }, stdout: '' }) }).causa, /20 s/);
  assert.match(TP.consultarShellDeInicio({ env, platform: 'darwin', spawnSync: con({ error: { code: 'ENOENT' }, stdout: '' }) }).causa, /no se pudo lanzar \(ENOENT\)/);
  assert.match(TP.consultarShellDeInicio({ env, platform: 'darwin', spawnSync: con({ status: 1, stdout: 'ruido del rc' }) }).causa, /no devolvió su PATH \(salió 1\)/);
  assert.deepStrictEqual(TP.consultarShellDeInicio({ env, platform: 'darwin', spawnSync: con({ status: 0, stdout: '\n__TYCON_PATH__/a:/b__TYCON_FIN__\n' }) }), { path: '/a:/b', causa: null });
  assert.deepStrictEqual(TP.consultarShellDeInicio({ env: {}, platform: 'win32' }), { path: null, causa: null });
  // the shell answers, but the folder cannot be noted: the cause says so
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tools-path-'));
  const bloqueado = path.join(dir, 'no-es-carpeta');
  fs.writeFileSync(bloqueado, '');
  const herramienta = path.join(dir, 'bin');
  fs.mkdirSync(herramienta);
  const r = TP.revalidarHerramientas(['herramienta-que-no-esta'], {
    env, platform: 'darwin', file: path.join(bloqueado, 'tools.json'),
    // the shell answers its PATH; the tool itself never starts
    spawnSync: (bin, args) => (args[0] === '-lic' ? { status: 0, stdout: `\n__TYCON_PATH__${herramienta}__TYCON_FIN__\n` } : { error: { code: 'ENOENT' } }),
    ejecutable: () => true,
  });
  assert.strictEqual(r.ok, false);
  assert.match(String(r.causa), /no se pudo anotar la carpeta/, JSON.stringify(r));
});

/**
 * El clon de mantenimiento ya no trae su copia de `scripts/controls-bench/exam-config.json`: trae SÓLO la clave del
 * equipo, `designated_machine`, en `.tycon/exam-config.json`. La frecuencia sigue saliendo del árbol instalado.
 */
function maquinaConClaveDelEquipo() {
  const b = banco();
  escribir(path.join(b.repo, '.tycon', 'exam-config.json'), { designated_machine: 'Devas-Mac-mini' });
  b.git('add', '-f', '--', '.tycon/exam-config.json');
  b.git('commit', '-q', '-m', 'la clave del equipo');
  b.git('push', '-q', 'origin', 'main');
  const tycon = path.join(b.casa, '.tycon');
  escribir(path.join(tycon, 'state', 'harness-state.json'), { schema: 1, sources: [{ kind: 'release', version: '0.0.0' }] });
  escribir(path.join(tycon, 'config.json'), { paths: { maintainers: b.repo } });
  b.arbol = arbolInstalado(b.raiz);
  return b;
}

test('T79 exam_reads_team_key_from_maintainers_clone: la máquina designada sale de .tycon/exam-config.json del clon; la frecuencia, del árbol instalado', () => {
  const b = maquinaConClaveDelEquipo();
  // el árbol instalado declara su frecuencia: tiene que seguir mandando sobre ella
  fs.writeFileSync(path.join(b.arbol, 'scripts', 'controls-bench', 'exam-config.json'),
    JSON.stringify({ designated_machine: '', days_between_runs: 2, scheduled_days: ['monday', 'thursday'], hour: '03:00' }));
  const r = spawnSync(process.execPath, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--dry-run'],
    { encoding: 'utf8', env: ambienteDeLaMaquina(b, { TYCON_EXAM_MACHINE: 'Devas-Mac-mini' }) });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /máquina designada: Devas-Mac-mini/, `la máquina designada sale del clon — «${r.stdout}»`);
  assert.match(r.stdout, /HOY LE TOCA/, 'y le toca correr');
  assert.match(r.stdout, /monday, thursday 03:00/, `la frecuencia sale del árbol instalado — «${r.stdout}»`);
  assert.ok(r.stdout.includes(path.join(b.repo, '.tycon', 'exam-config.json')), `y dice de dónde salió la máquina — «${r.stdout}»`);
  assert.ok(r.stdout.includes(`publica desde:     ${b.repo}`), 'el reporte viaja desde el clon');
  // control: sin la clave del equipo en el clon, nadie designado
  fs.rmSync(path.join(b.repo, '.tycon', 'exam-config.json'));
  const sin = spawnSync(process.execPath, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--dry-run'],
    { encoding: 'utf8', env: ambienteDeLaMaquina(b, { TYCON_EXAM_MACHINE: 'Devas-Mac-mini' }) });
  assert.strictEqual(sin.status, 0, sin.stderr);
  assert.match(sin.stdout, /máquina designada: \(ninguna/, `control: sin la clave, nadie corre — «${sin.stdout}»`);
});

test('T80 notice_reads_team_key_from_maintainers_clone: con la máquina designada en el clon, el aviso no calla sobre un examen que no corrió', () => {
  const b = maquinaConClaveDelEquipo();
  const r = spawnSync(process.execPath, [path.join(b.arbol, 'scripts', 'hooks', 'bench-notice.js')], {
    encoding: 'utf8', input: '{"source":"startup"}',
    env: ambienteDeLaMaquina(b, {
      TYCON_BENCH_DIR: path.join(b.repo, 'scripts', 'controls-bench', '.bench'),
      TYCON_SUITES_REPORT: b.reporteSuites, TYCON_BENCH_REPORT: b.reporteBanco, TYCON_EVAL_SANDBOX: '',
    }),
  });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.match(r.stdout, /examen de los revisores NO ESTÁ CORRIENDO/, `el aviso denuncia el examen que falta — «${r.stdout}»`);
});

// ─────────────────────────────────────────────────────────────────────────────────────────────
// Los rojos de criterio se repiten una vez: el que acierta al repetirse es INESTABLE, no criterio
// ─────────────────────────────────────────────────────────────────────────────────────────────

test('Repeticion_RojoQueAcierta_PasaAInestable — se repite sólo el que falló, y el aviso lo cuenta como inestable', () => {
  // 🔴 rojo: con una ejecución por caso, un error esporádico del modelo sale como «1 de criterio (el revisor razona mal)»
  const b = banco({ modoRunner: 'flaky' });
  const r = correr(b);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const llamadas = fs.readFileSync(`${b.bitacora}.llamadas`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.strictEqual(llamadas.length, 2, 'la primera ejecución y UNA repetición');
  assert.ok(!llamadas[0].includes('--only'), 'la primera es el chequeo entero');
  const k = llamadas[1].indexOf('--only');
  assert.deepStrictEqual(llamadas[1].slice(k, k + 2), ['--only', 'adv::caso-1'], 'se repite sólo el que falló');
  const rep = JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8'));
  assert.strictEqual(rep.criterio, 0);
  assert.strictEqual(rep.inestables, 1);
  assert.deepStrictEqual(rep.repeticion, { repetidos: 1, inestables: 1, siguen: 0, sin_repetir: 0 });
  assert.strictEqual(rep.results['adv::caso-1'].tools.claude.clase, 'inestable');
  const a = avisar(b);
  assert.match(a.stdout, /0 de criterio/, a.stdout);
  assert.match(a.stdout, /1 inestables de 1 que fallaron y se repitieron/, a.stdout);
});

test('Repeticion_RojoQueVuelveAFallar_SigueDeCriterio — dos veces rojo es el revisor razonando mal', () => {
  const b = banco({ modoRunner: 'steady' });
  const r = correr(b);
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  const rep = JSON.parse(fs.readFileSync(b.reporteQueViaja, 'utf8'));
  assert.strictEqual(rep.criterio, 1);
  assert.strictEqual(rep.inestables, 0);
  assert.deepStrictEqual(rep.repeticion, { repetidos: 1, inestables: 0, siguen: 1, sin_repetir: 0 });
  const a = avisar(b);
  assert.match(a.stdout, /1 de criterio/, a.stdout);
});

test('Repeticion_SinReporte_NoCambiaNada — una repetición que no midió no convierte un rojo en inestable', () => {
  // 🔴 rojo: «no pude repetir» leído como «acertó» borraría un rojo de criterio sin haberlo medido
  const primera = { criterio: 1, inestables: null, results: { 'adv::c': { tools: { claude: { pass: false, clase: 'criterio', failures: ['x'] } } } } };
  assert.deepStrictEqual(E.casosParaRepetir(primera), ['adv::c']);
  const u = E.unirRepeticion(primera, null, ['adv::c'], 'la repetición terminó (exit 1) sin dejar reporte');
  assert.strictEqual(u.criterio, 1);
  assert.strictEqual(u.inestables, null, 'sin ningún caso repetido, la inestabilidad sigue «no medida»: nunca un 0');
  assert.strictEqual(u.repeticion.sin_repetir, 1);
  assert.match(u.results['adv::c'].tools.claude.repeticion, /no se pudo repetir: la repetición terminó/);
  // lo que no es criterio no se repite: un error de ejecución, una fuga o un verde
  assert.deepStrictEqual(E.casosParaRepetir({ results: { e: { tools: { claude: { pass: false, clase: 'error' } } }, v: { tools: { claude: { pass: true } } } } }), []);
  // una repetición que trae el caso en error tampoco lo vuelve inestable
  const conError = E.unirRepeticion(primera, { results: { 'adv::c': { tools: { claude: { pass: false, clase: 'error' } } } } }, ['adv::c']);
  assert.strictEqual(conError.criterio, 1);
  assert.match(conError.results['adv::c'].tools.claude.repeticion, /no se pudo repetir: salió error/);
});

test('Repeticion_AvisoLeeLaRepeticion — sin repetición medida no hay «0 inestables», y un recuento no lo calla', () => {
  // 🔴 rojo: el aviso afirma un 0 medido cuando ningún rojo se pudo repetir; o, tras un recuento a mano que vuelve
  // `inestables` a null, el rojo que pasó a inestable deja de contar y el aviso se calla
  const b = banco();
  const base = { kind: 'examen-periodico', estado: 'completo', alcance: 'completo', ts: new Date().toISOString(), maquina: 'mini',
    tool: 'claude', runs: 1, criterio: 0, paridadReal: null, baselineRegressions: 0, erroresDeCorrida: 0, fugas: 0 };
  escribir(b.reporteQueViaja, { ...base, criterio: 1, inestables: null, repeticion: { repetidos: 1, inestables: 0, siguen: 0, sin_repetir: 1 } });
  let a = avisar(b);
  assert.doesNotMatch(a.stdout, /0 inestables de/, a.stdout);
  assert.match(a.stdout, /inestables NO MEDIDOS.*1 rojo\(s\) no se pudieron repetir/, a.stdout);
  escribir(b.reporteQueViaja, { ...base, inestables: null, repeticion: { repetidos: 1, inestables: 1, siguen: 0, sin_repetir: 0 } });
  a = avisar(b);
  assert.match(a.stdout, /1 inestables de 1 que fallaron y se repitieron/, `el recuento no calla al inestable: «${a.stdout}»`);
});

// 🔴 Falla con: un caso que reescribe un ejecutable falso, o le cambia los permisos, después de armarlo. Con el enlace
// duro de `ejecutable()` eso cambiaría el de TODOS los casos que lo comparten. Corre al final de la suite.
test('T99 los ejecutables falsos compartidos siguen como se escribieron: ningún caso los cambió para los demás', () => {
  assert.ok(EJECUTABLES.size > 0, 'la suite no armó ningún ejecutable compartido');
  for (const [contenido, fuente] of EJECUTABLES) {
    assert.strictEqual(fs.readFileSync(fuente, 'utf8'), contenido, `${fuente}: alguien lo reescribió`);
    // en Windows no hay bit de ejecución: el archivo de sólo lectura se ve como 444
    const modoEsperado = process.platform === 'win32' ? 0o444 : 0o555;
    assert.strictEqual(fs.statSync(fuente).mode & 0o777, modoEsperado, `${fuente}: alguien le cambió los permisos`);
  }
});

test('T100 @fix-T-908 el examen pone NoDefaultCurrentDirectoryInExePath al arrancar: corre fuera de la sesión y sus hijos la heredan', () => {
  const leer = `require(${JSON.stringify(EXAMEN)}); process.stdout.write(String(process.env.NoDefaultCurrentDirectoryInExePath))`;
  const sinVariable = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath'));
  const puesta = spawnSync(process.execPath, ['-e', leer], { env: sinVariable, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(puesta.status, 0, puesta.stderr);
  assert.strictEqual(puesta.stdout, '1', 'sin la variable, la pone');
  const propia = spawnSync(process.execPath, ['-e', leer], { env: { ...sinVariable, NoDefaultCurrentDirectoryInExePath: 'x' }, encoding: 'utf8', windowsHide: true });
  assert.strictEqual(propia.stdout, 'x', 'con un valor propio, queda el propio');
});
