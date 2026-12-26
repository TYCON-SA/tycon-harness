#!/usr/bin/env node
/**
 * build/deploy-codex-all.js — el ÚNICO punto de entrada del despliegue del lado Codex.
 *
 * Corre los cinco deployers (generate --deploy · hooks · mcp · skills · reglas) con UNA política de
 * detección de cambios, de silencio y de error, invocado por los DOS instaladores
 * (install-tycon-hooks.sh y .ps1). Una sola entrada evita cuatro llamadas con cuatro políticas
 * distintas, un `--check` ignorado y una corrida entera en cada arranque; y evita que el espejo
 * de Windows quede con otra versión: dos copias del mismo bloque driftean en la primera edición.
 *
 * QUÉ RESUELVE, PUNTO POR PUNTO:
 *   - `--check` NO escribe: reporta si el despliegue está al día o pendiente y sale. El
 *     contrato del instalador ("--check solo reporta") lo exige — y
 *     violarlo acá no es cosmético: el merge de hooks.json cambia hashes y Codex deja de
 *     correr los hooks hasta re-aprobar con /hooks.
 *   - FINGERPRINT contra un stamp: HEAD de los dos repos (en una versión bajada, su version.json y el commit de la capa
 *     del equipo) + estado sucio de adapters/build +
 *     los servidores MCP de ~/.claude.json. Sin cambios y con las salidas presentes → sale
 *     sin spawnear nada. Sin la huella, cada arranque correría 4 procesos node y la caminata
 *     de 170 skills, para concluir "sin cambios".
 *   - SILENCIO en el estado estable: las líneas "sin cambios" de los deployers no llegan al
 *     contexto del SessionStart. Lo único que se imprime es lo accionable: el aviso de TRUST,
 *     el nudge de adapters regenerados sin commitear, y los fallos.
 *   - FALLO CON CAUSA: si un paso falla se imprime el patrón del instalador (qué falló +
 *     "Diagnóstico: <comando>") MÁS la cola de su salida real — el "⚠ falló" sin la causa
 *     obliga a re-correr a mano para ver el error. Un fallo NO escribe el stamp, así que se
 *     reintenta (y se re-anuncia) en el próximo arranque: un despliegue roto que persiste
 *     tiene que seguir sonando hasta que alguien lo arregle.
 *   - CLON INCOMPLETO ≠ deploy roto: si falta alguno de los cuatro scripts (git pull fallado,
 *     clon viejo) se dice ESO, una vez, en vez de cuatro avisos engañosos de "deploy falló".
 *   - El nudge que un throttle ocultaría: cuando generate regenera los .toml del REPO (porque el
 *     canónico cambió y nadie commiteó la regeneración), acá se avisa con el comando — el
 *     "🛑 DESACTUALIZADO" de build/check.js no puede dispararse en máquinas Codex porque este
 *     deploy regenera antes; este aviso lo reemplaza en esas máquinas.
 *
 * Uso:  node build/deploy-codex-all.js [--check] [--force] [--selftest]
 * Exit: 0 ok/al día/nada para hacer · 1 algún deployer falló.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: los
// laboratorios copian carpetas sueltas de scripts/ sin scripts/setup/; ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'scripts', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const { execFileSync } = require('child_process');
const { gitOut } = require(path.join(__dirname, '..', 'scripts', 'lib', 'clean-git-env.js'));

const BUILD = __dirname;
const TCG = path.resolve(BUILD, '..');
// Resolución TOLERANTE de TYCON_SKILLS_DIR: la variable convive con DOS semánticas
// documentadas (raíz del clon en los deployers; carpeta de skills en el lint/backfill, cuyos
// propios mensajes de error la instruyen así) — ver scripts/lib/skills-dir.js.
// Este guion ESCRIBE rutas en la máquina: usa la variante «instalada». Con «el propio
// clon primero», una máquina con dos clones cambiaría ~/.codex/hooks.json apenas el arnés traiga skills/, y Codex
// aprueba cada hook por su texto: habría que re-aprobarlos todos.
const SKILLS_REPO = require(path.join(__dirname, '..', 'scripts', 'lib', 'skills-dir.js')).resolveInstalledSkillsDirs().repo;
const CODEX_HOME = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const STAMP = path.join(stateDirOf(os.homedir()), 'codex-deploy-stamp.json');

// Una versión BAJADA (`~/.tycon/harness`, sin `.git`) no es un repo. Ahí git no se invoca nunca
// —la huella sale del `version.json` publicado— y el árbol no se escribe: los revisores se despliegan tal como vinieron
// (`generate.js --deploy-only`), sin regenerarlos (regenerar un .toml lo dejaría «editado» para `doctor`).
const isRepo = (dir) => fs.existsSync(path.join(dir, '.git'));
const RELEASE_TREE = !isRepo(TCG);
const STEPS = [
  RELEASE_TREE
    ? { name: 'generate.js --deploy-only', script: 'generate.js', args: ['--deploy-only'], que: 'los advisors del lado Codex quedaron viejos' }
    : { name: 'generate.js --deploy', script: 'generate.js', args: ['--deploy'], que: 'los advisors del lado Codex quedaron viejos' },
  { name: 'deploy-codex-hooks.js', script: 'deploy-codex-hooks.js', args: [], que: 'los hooks del lado Codex quedaron viejos' },
  { name: 'deploy-codex-mcp.js', script: 'deploy-codex-mcp.js', args: [], que: 'los servidores MCP del lado Codex quedaron viejos' },
  { name: 'deploy-shared-skills.js', script: 'deploy-shared-skills.js', args: [], que: 'los skills del lado Codex quedaron viejos' },
  { name: 'deploy-codex-rules.js', script: 'deploy-codex-rules.js', args: [], que: 'las reglas que le prohíben a Codex borrar la raíz o la carpeta personal quedaron viejas' },
];

function git(repo, ...args) {
  return gitOut(repo, args, { timeout: 'none', maxBuffer: 1024 * 1024 }) || '';
}

/**
 * La huella de "¿cambió algún insumo del despliegue?". Deliberadamente gruesa:
 *   - HEAD de los dos repos — los canónicos viajan commiteados; main es "producción" del arnés.
 *   - El estado SUCIO de adapters/ y build/ en tcg — quien está iterando la migración quiere
 *     que cada arranque despliegue lo suyo, aún sin commitear. Se usa el hash del diff, no un
 *     booleano, para que un cambio nuevo re-dispare aunque ya estuviera sucio.
 *   - los servidores MCP de ~/.claude.json — lo que deploy-codex-mcp traduce de ese archivo, y nada más de él.
 *   - las integraciones y qué hooks no van por ellas: apagar o
 *     prender una integración cambia lo que se despliega sin tocar ningún repo, y sin este insumo `apply` o el arranque dan
 *     el despliegue por al día — Claude Code saca los hooks y Codex los deja.
 * Editar un canónico de agent-skills SIN commitear NO dispara a propósito: regenerar los .toml
 * del repo desde un canónico a medio editar es exactamente el clobber silencioso;
 * el pre-commit de tcg (build/check.js) cubre ese tramo.
 */
function fingerprint(env = process.env) {
  // El diff se reduce a un hash: su salida cruda contiene '|' (el formato de --stat) y
  // cualquier separador elegible — lo cazó el propio selftest. Un hash corto no colisiona
  // con nada y mantiene la propiedad que importa: cambia si el diff cambia.
  const sha = (text) => require('crypto').createHash('sha256').update(text).digest('hex').slice(0, 12);
  // Del registro de Claude Code de la máquina, sólo lo que el despliegue lee de él: sus servidores MCP
  // (deploy-codex-mcp.js), con las claves ordenadas. Claude Code reescribe ese archivo todo el tiempo por otros motivos:
  // con su fecha y su tamaño la huella cambiaría entre un arranque y el siguiente, y el despliegue nunca estaría «al día».
  // Ausente e ilegible se distinguen, como los distingue el despliegue.
  const claudeJson = path.join(os.homedir(), '.claude.json');
  const sorted = (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x);
  let cj = 'ausente';
  try {
    const raw = fs.readFileSync(claudeJson, 'utf8');
    try { const cfg = JSON.parse(raw); cj = `mcp:${sha(JSON.stringify((cfg && cfg.mcpServers) || {}, sorted))}`; } catch { cj = 'ilegible'; }
  } catch (e) { if (!(e && e.code === 'ENOENT')) cj = 'ilegible'; }
  // un árbol que no es un repo (la versión bajada): su identidad es el `version.json` con que se publicó; nunca git. Con la
  // capa del equipo apilada también el commit de la capa, DENTRO de esta misma parte —la huella
  // sigue teniendo cinco—: un cambio sólo de la capa (el refresco en el lugar) redespliega sus revisores en ese arranque.
  // Sin `.tycon-team.json`, la cadena no lleva ese tramo.
  // (un refresco a medias deja su pendiente: también entra, así el arranque que lo termina vuelve a desplegar)
  const teamId = (dir) => {
    let raw;
    try { raw = fs.readFileSync(path.join(dir, '.tycon-team.json'), 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? '' : ':t:ilegible'; }
    let pending = '';
    try { pending = `:p:${sha(fs.readFileSync(path.join(dir, '.tycon-team.pending.json')))}`; } catch { pending = ''; }
    try { const j = JSON.parse(raw); if (j && /^[0-9a-f]{40}$/.test(String(j.commit))) return `:t:${j.commit}${pending}`; } catch { /* abajo: el contenido */ }
    return `:t:${sha(raw)}${pending}`;
  };
  // …y, si su `version.json` dice que el número lo pone la etiqueta del merge (`numbering: "merge-tag"`), el commit del
  // manifiesto de la bajada (`.tycon-release.json`): ese archivo queda igual entre versiones (dice el piso) y sólo con él
  // la huella no cambiaría nunca. Sin la marca, la cadena no lleva ese tramo
  const releaseCommit = (dir) => {
    try {
      const v = JSON.parse(fs.readFileSync(path.join(dir, 'version.json'), 'utf8'));
      if (!v || v.numbering !== 'merge-tag') return '';
      const m = JSON.parse(fs.readFileSync(path.join(dir, '.tycon-release.json'), 'utf8'));
      return m && /^[0-9a-f]{40}$/.test(String(m.commit)) ? `:c:${m.commit}` : '';
    } catch { return ''; }
  };
  const treeId = (dir) => {
    if (isRepo(dir)) return git(dir, 'rev-parse', 'HEAD') || 'sin-git';
    try { return `v:${sha(fs.readFileSync(path.join(dir, 'version.json')))}${releaseCommit(dir)}${teamId(dir)}`; } catch { return 'sin-version'; }
  };
  const dirty = isRepo(TCG) ? (git(TCG, 'diff', '--stat', 'HEAD', '--', 'adapters', 'build') || 'limpio') : 'limpio';
  // la decisión, leída con la misma función que despliega; si no se pudo tomar, el motivo entra a la huella (cambia si
  // cambia) en vez de una constante que la congelaría
  let integ;
  try {
    const dh = require(path.join(BUILD, 'deploy-codex-hooks.js'));
    const act = dh.activeFragment(JSON.parse(fs.readFileSync(dh.FRAGMENT, 'utf8')), { env });
    // el intérprete de los hooks: cuando aparece el Node del arnés, se rompe o se apaga, Codex se
    // vuelve a desplegar en ese mismo arranque aunque ningún repo haya cambiado. Va DENTRO de esta parte (siguen cinco),
    // y sólo con el Node del arnés: con `node` la cadena no lleva ese tramo y una máquina sin él no redespliega por nada
    // en su propio try: si el intérprete no se pudo decidir, el motivo entra como `n` y el resto de la parte sigue
    // moviendo la huella (un error ahí no tapa integraciones, descartes ni aviso)
    let own = {};
    try {
      const interp = dh.harnessInterpreter ? dh.harnessInterpreter(env) : { prefix: 'node' };
      if (interp.prefix && interp.prefix !== 'node') own = { n: interp.prefix };
    } catch (e) { own = { n: `error:${(e && e.message) || e}` }; }
    // apagar las reglas que prohíben borrar la raíz o la carpeta personal (deploy-codex-rules.js) redespliega, para sacarlas
    if (env.TYCON_NO_DENY_RULES === '1') own.nd = 1;
    // prender o apagar el gancho único de los avisos de arranque (TYCON_STARTUP_DISPATCH, T-714) redespliega: cambia qué
    // queda registrado en el arranque. Sólo prendida entra en la huella: apagada, la de hoy no se mueve
    try { if (require(path.join(TCG, 'scripts', 'setup', 'apply-hooks.js')).startupDispatchOn(env)) own.sd = 1; } catch (_) { /* sin el aplicador, como antes */ }
    integ = JSON.stringify({ i: act.integrations || null, d: act.dropped.map((x) => `${x.event}:${x.spec}`), a: act.aviso || null, ...own });
  } catch (e) { integ = `error:${(e && e.message) || e}`; }
  return [
    treeId(TCG),
    treeId(SKILLS_REPO),
    sha(dirty),
    cj,
    sha(integ),
  ].join('|');
}

/** Las salidas mínimas que prueban que ALGUNA VEZ se desplegó. Si falta una, se fuerza. */
function outputsPresent() {
  try {
    if (!fs.existsSync(path.join(CODEX_HOME, 'hooks.json'))) return false;
    const skills = path.join(CODEX_HOME, 'skills');
    if (!fs.existsSync(skills) || fs.readdirSync(skills).length === 0) return false;
    if (!fs.readdirSync(CODEX_HOME).some((f) => f.endsWith('.config.toml'))) return false;
    // config.toml (los servidores MCP y writable_roots) también es salida: sin él, `apply`/`startup` darían el despliegue
    // por «al día» y nunca lo repondrían
    if (!fs.existsSync(path.join(CODEX_HOME, 'config.toml'))) return false;
    // las reglas que prohíben borrar la raíz o la carpeta personal (deploy-codex-rules.js), salvo apagadas a propósito:
    // apagadas, el archivo falta a propósito y no se redespliega en cada arranque
    const rules = path.join(BUILD, 'deploy-codex-rules.js');
    if (fs.existsSync(rules)) {
      const R = require(rules);
      if (R.wanted(process.env) && !fs.existsSync(R.rulesFile(CODEX_HOME))) return false;
    }
    return true;
  } catch { return false; }
}

function readStamp() {
  try { return JSON.parse(fs.readFileSync(STAMP, 'utf8')).fingerprint || null; } catch { return null; }
}

/**
 * La huella del registro de ganchos de Codex tal como está escrito (`hooks.json`), o 'ausente'. El sello la guarda
 * después de desplegar: si alguien saca o cambia un gancho del arnés ahí, o suma uno propio, el arranque siguiente
 * vuelve a desplegar y lo deja como se declara, sin esperar a que cambie un insumo.
 */
function hooksHash(codexHome = CODEX_HOME) {
  try { return require('crypto').createHash('sha256').update(fs.readFileSync(path.join(codexHome, 'hooks.json'))).digest('hex').slice(0, 12); } catch { return 'ausente'; }
}
/** El sello entero (`{ fingerprint, hooks, at }`), o null si no está o no se lee. */
function readStampRecord() {
  try { const j = JSON.parse(fs.readFileSync(STAMP, 'utf8')); return j && typeof j === 'object' ? j : null; } catch { return null; }
}
/** ¿El registro de ganchos cambió desde el último despliegue? Un sello que no lo anotó (uno de antes) no dice nada. */
function hooksMoved(record, hashNow) {
  return Boolean(record && typeof record.hooks === 'string' && record.hooks !== hashNow);
}
function writeStamp(fp) {
  try {
    fs.mkdirSync(path.dirname(STAMP), { recursive: true });
    fs.writeFileSync(STAMP, JSON.stringify({ fingerprint: fp, hooks: hooksHash(), at: new Date().toISOString() }) + '\n');
  } catch { /* sin stamp se re-corre el próximo arranque: más caro, nunca incorrecto */ }
}

/** Decisión pura, para el selftest: ¿hay que correr los deployers? */
function shouldRun(fpNow, fpStamped, present, force, registryMoved = false) {
  if (force) return { run: true, motivo: 'forzado' };
  if (!present) return { run: true, motivo: 'salidas ausentes en CODEX_HOME (primer deploy o instalación rota)' };
  if (fpNow !== fpStamped) return { run: true, motivo: 'los insumos cambiaron desde el último deploy' };
  if (registryMoved) return { run: true, motivo: 'el registro de ganchos de Codex cambió desde el último deploy' };
  return { run: false, motivo: 'al día' };
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--selftest')) return selftest();
  const CHECK = argv.includes('--check');
  const FORCE = argv.includes('--force');

  // Clon incompleto: UNA línea que dice la verdad, no cuatro que mienten.
  const faltantes = STEPS.filter((s) => !fs.existsSync(path.join(BUILD, s.script)));
  if (faltantes.length) {
    console.log(`⚠ tycon/codex: build/ incompleto en el clon (${faltantes.map((s) => s.script).join(', ')}) — ¿falló el git pull del SessionStart? Deploy salteado.`);
    return 0;
  }

  // Desde una copia temporal no se toca el Codex de la máquina (ver enCarpetaTemporal en
  // deploy-codex-hooks.js): sus hooks apuntarían a una carpeta que se borra sola, y el sello
  // quedaría con la huella de la copia. Se permite si el destino también es temporal (pruebas).
  const { enCarpetaTemporal } = require(path.join(BUILD, 'deploy-codex-hooks.js'));
  if (enCarpetaTemporal(TCG) && !enCarpetaTemporal(CODEX_HOME)) {
    if (!CHECK) console.log(`⚠ tycon/codex: el arnés corre desde una copia temporal (${TCG}) — no se toca la configuración de Codex de la máquina. Deploy salteado.`);
    return 0;
  }

  const fp = fingerprint();
  const decision = shouldRun(fp, readStamp(), outputsPresent(), FORCE, hooksMoved(readStampRecord(), hooksHash()));

  if (CHECK) {
    console.log(decision.run
      ? `tycon/codex --check: deploy PENDIENTE (${decision.motivo}) — se aplica en el próximo arranque sin --check`
      : 'tycon/codex --check: despliegue al día');
    return 0;
  }
  if (!decision.run) return 0; // el estado estable es silencio

  let fallo = false;
  const avisos = [];
  for (const s of STEPS) {
    const cmd = path.join(BUILD, s.script);
    let out = '';
    try {
      out = execFileSync(process.execPath, [cmd, ...s.args], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120000,
      });
    } catch (e) {
      fallo = true;
      const cola = `${e.stdout || ''}\n${e.stderr || ''}`.trim().split('\n').slice(-5).join('\n   ');
      console.log(`⚠ tycon/codex: ${s.name} falló — ${s.que}`);
      console.log(`   Diagnóstico: node ${cmd}${s.args.length ? ' ' + s.args.join(' ') : ''}`);
      if (cola) console.log(`   ${cola}`);
      continue;
    }
    // Del stdout de un paso exitoso solo sobrevive lo ACCIONABLE.
    for (const line of out.split('\n')) {
      if (/TRUST|🛑|⚠/.test(line)) avisos.push(line);
    }
    if (s.script === 'generate.js' && /📝 generado:/.test(out)) {
      avisos.push('📝 tycon/codex: el canónico cambió y los adapters del repo se regeneraron — hay .toml sin commitear en adapters/codex/ (commitealos, o avisale al autor del canónico que los olvidó)');
    }
  }

  for (const a of avisos) console.log(a);
  if (!fallo) {
    console.log('✓ tycon/codex: despliegue actualizado');
    writeStamp(fp);
    return 0;
  }
  // Sin stamp: se reintenta (y se re-anuncia) en el próximo arranque. Un deploy roto que
  // persiste tiene que seguir sonando — callarlo al segundo día es cómo se pierde una máquina.
  return 1;
}

function selftest() {
  const checks = [
    ['sin salidas presentes → corre (self-heal)', shouldRun('a', 'a', false, false).run === true],
    ['fingerprint distinto → corre', shouldRun('a', 'b', true, false).run === true],
    ['todo igual → NO corre (silencio)', shouldRun('a', 'a', true, false).run === false],
    ['el registro de ganchos cambió → corre', shouldRun('a', 'a', true, false, true).run === true],
    ['un sello sin el registro anotado no hace correr', hooksMoved({ fingerprint: 'a' }, 'x') === false && hooksMoved({ hooks: 'x' }, 'x') === false && hooksMoved({ hooks: 'x' }, 'y') === true],
    ['--force → corre aunque esté al día', shouldRun('a', 'a', true, true).run === true],
    ['el fingerprint es estable en el mismo estado', fingerprint() === fingerprint()],
    ['el fingerprint incluye los 5 insumos', fingerprint().split('|').length === 5],
    // apagar una integración sin tocar ningún repo cambia la huella
    ['apagar una integración cambia el fingerprint', fingerprint({ ...process.env, TYCON_NIGHTLY: '1' }) !== fingerprint({ ...process.env, TYCON_NIGHTLY: '0' })],
    ['apagar las reglas de borrado cambia el fingerprint', fingerprint({ ...process.env, TYCON_NO_DENY_RULES: '1' }) !== fingerprint({ ...process.env, TYCON_NO_DENY_RULES: '0' })],
  ];
  let bad = 0;
  for (const [n, ok] of checks) { console.log(`${ok ? '✅' : '❌'} selftest-deploy-all: ${n}`); if (!ok) bad++; }
  console.log(bad ? `❌ ${bad} rojos` : `✅ selftest-deploy-all: ${checks.length}/${checks.length} verdes`);
  return bad ? 1 : 0;
}

module.exports = { fingerprint, shouldRun, outputsPresent, hooksHash, hooksMoved };
if (require.main === module) process.exit(main());
