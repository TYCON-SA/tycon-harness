#!/usr/bin/env node
/**
 * harness-audit.js — check-up determinístico del harness TYCON.
 *
 * Score 0-10 sobre 8 categorías + reporte de findings + top 3 acciones.
 *
 * Inspirado en ECC harness-audit. Categorías adaptadas al stack TYCON:
 *   1. Advisor Coverage — cantidad de advisors instalados vs esperado
 *   2. Context Efficiency — overhead del harness vs context window
 *   3. Quality Gates — hooks bloqueantes (DoD, frontmatter, pre-commit)
 *   4. Memory Persistence — engram + recencia de observations
 *   5. Catalog Integrity — usa rules-distill internamente
 *   6. Security Guardrails — safety-guard + signed-scope + las guías de los paquetes instalados
 *   7. Pipeline Wiring — coherencia entre SKILL.md + step-05 + pipeline.js
 *   8. Learning Loop — features de aprendizaje vivos (anti feature-dead:
 *      instinct-mining prendido, capturer con trigger, run-check en uso)
 *
 * Cada categoría tiene checks específicos. Score por categoría se calcula
 * como (passed / total) * 10. Score total = average de las 8 categorías.
 *
 * Uso:
 *   node scripts/lib/harness-audit.js            # reporte text (desde el arnés instalado o un clon)
 *   node scripts/lib/harness-audit.js --json     # output JSON
 *   node scripts/lib/harness-audit.js --verbose  # detalle por check
 */

'use strict';

if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');
// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma que
// resuelve ese módulo (prueba: scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
const os = require('os');
const { execFileSync } = require('child_process');

const HOME = os.homedir();
const JSON_OUT = process.argv.includes('--json');

// ── Paridad de instalación Claude↔Codex ────────────────────────────────────────────
// Una sola herramienta de diagnóstico: el scorecard mide el lado Claude; `--parity` mide que el
// lado Codex de ESTA máquina refleje el canónico (11 superficies fs-only, detalle en
// scripts/lib/harness-parity.js). Se corre acá y no en un doctor aparte a propósito.
if (process.argv.includes('--parity')) {
  process.exit(require('./harness-parity.js').runParity({ json: JSON_OUT }));
}
const VERBOSE = process.argv.includes('--verbose');

// `TYCON_AGENTS_DIR`: la misma variable que lee el cargador de paquetes del pipeline;
// la usan las pruebas para auditar contra una carpeta de agentes de mentira.
const AGENTS_DIR = process.env.TYCON_AGENTS_DIR || path.join(HOME, '.claude/agents');
// las demás rutas de la máquina las dice scripts/setup/harness/tycon-home.js, pedidas en el momento: una copia suelta de
// este archivo carga igual
const tyconHome = () => require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'));
const skillsDir = () => path.join(tyconHome().installedSkillsDir(HOME), 'skills');
const SETTINGS = path.join(HOME, '.claude/settings.json');
const TCG_ROOT = path.resolve(__dirname, '..', '..');   // el clon donde vive este archivo, en scripts/lib/: ninguna carpeta escrita a mano
const TCG_GUIDES = path.join(TCG_ROOT, 'guides');
const TCG_SCRIPTS = path.join(TCG_ROOT, 'scripts');
const CATALOG = path.join(TCG_GUIDES, 'advisor-rules-catalog.md');

// Dónde viven los repos del equipo en ESTA máquina. Hardcodear la carpeta de una máquina haría que los
// chequeos de memoria devolvieran cero repos en cualquier otra máquina — y cero repos se lee
// igual que "está todo bien". Ver scripts/lib/repos-root.js.
// El binario de sqlite3. Configurable porque no siempre está en el PATH ni en el mismo lugar:
// engram NO lo instala (lleva su propio SQLite compilado adentro, modernc.org/sqlite), así que en
// Windows suele faltar o vivir en una ruta propia. También es lo que permite testear el camino
// "no puedo verificar" sin romper el PATH entero del sandbox.
const SQLITE = process.env.TYCON_SQLITE_BIN || 'sqlite3';

// 🔴 `execFileSync` con ARRAY, nunca un string de shell. Un string arma una línea de shell: un binario con
// ESPACIOS en la ruta —`C:\\Program Files\\sqlite3.exe`, que es el caso NORMAL en Windows— pasaría el chequeo de
// existencia y después fallaría al consultar, devolviendo null. Y null, río abajo, se lee como
// "no hay nada raro".
function consultar(db, query, timeout) {
  return execFileSync(SQLITE, ['-readonly', db, query],
    { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: timeout || 15000 });
}

// todas las carpetas de repos de la máquina (puede haber más de una); REPOS_ROOT es la primera
const REPOS_ROOTS = (() => {
  try { return require('./repos-root.js').resolveReposRoot().roots || []; }
  catch (e) {
    // el archivo de la máquina roto: un comando frena — como CLI, con el archivo, la clave y el motivo y exit 2, no con
    // una traza; como módulo, el que lo carga decide. Sin raíz → null y cada chequeo dice «no medido».
    if (e && e.name === 'ConfigError') { if (require.main === module) { console.error(e.message); process.exit(2); } throw e; }
    return [];
  }
})();
const REPOS_ROOT = REPOS_ROOTS[0] || null;
/** Con varias raíces y sin una pedida, la función corre en cada una y junta lo que da. */
const enCadaRaiz = (override, fn, juntar) => (!override && REPOS_ROOTS.length > 1 ? juntar(REPOS_ROOTS.map((r) => fn(r))) : null);
const juntarListas = (xs) => (xs.some((x) => x === null) ? null : [].concat(...xs));

const exists = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };
const safeRead = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };

// ============================================================
// Helpers
// ============================================================

function readSettings() {
  try { return JSON.parse(safeRead(SETTINGS)); } catch { return {}; }
}

// ============================================================
// Categorías de check
// ============================================================

function checkAdvisorCoverage() {
  const checks = [];
  // Sólo el NÚCLEO del pipeline va escrito acá. Los revisores de un producto o de un cliente
  // (convenciones de plugins Bizuit; plugins hermanos; el adaptador de un cliente) viven en los paquetes de revisores
  // y se exigen leyendo los manifiestos instalados, más abajo: sin paquetes, no se exigen.
  const expectedCoreAdvisors = [
    'tycon-plugin-tests-coverage',
    'tycon-plugin-security-basics',
    'tycon-story-validator',
    'tycon-ac-coverage-checker',
    'tycon-deferral-tracker',
    'tycon-spec-first-checker',
  ];
  const expectedConditional = [
    'tycon-e2e-realness-checker',
    'tycon-dod-runtime-checker',
    'tycon-retrospective-capturer',
    'tycon-silent-failure-hunter',
    'llm-cost-reviewer',
  ];

  for (const a of expectedCoreAdvisors) {
    const p = path.join(AGENTS_DIR, `${a}.md`);
    checks.push({
      name: `Core advisor "${a}" instalado`,
      passed: exists(p),
      file: p,
      severity: 'critical',
    });
  }
  let conditionalPresent = 0;
  for (const a of expectedConditional) {
    if (exists(path.join(AGENTS_DIR, `${a}.md`))) conditionalPresent++;
  }
  // los condicionales de un stack viven en sus paquetes y se exigen abajo, leyendo los manifiestos
  checks.push({
    name: `Advisors condicionales del núcleo (${conditionalPresent}/${expectedConditional.length})`,
    passed: conditionalPresent === expectedConditional.length,
    file: AGENTS_DIR,
    severity: 'warning',
  });

  // Los revisores de los paquetes instalados: cada agente que un manifiesto declara
  // tiene que estar; y un manifiesto ilegible es una FALLA, no «sin paquete».
  const { paquetes, errores } = require('./installed-packs.js').leerPaquetes();
  for (const e of errores) {
    checks.push({
      name: `Paquete de revisores ilegible: ${e.archivo} — ${e.motivo}`,
      passed: false,
      file: e.archivo,
      severity: 'critical',
    });
  }
  // los que la organización activa (packs.default): un paquete apagado no enlaza sus revisores, y no se le exigen; uno
  // activado que no está, o una configuración ilegible, es una falla
  let activos = null;
  try {
    const C = require('./tycon-config.js');
    const v = C.valor(C.leer({}), 'packs.default');
    const instalados = paquetes.map((p) => p.nombre);
    if (v === 'all') activos = instalados;
    else if (v === 'none' || v == null) activos = [];
    else {
      activos = v;
      const faltan = v.filter((n) => !instalados.includes(n));
      if (faltan.length) checks.push({ name: `Paquetes de la organización: activa ${faltan.join(', ')} y no está(n) instalado(s)`, passed: false, file: require('./installed-packs.js').leerPaquetes().dir, severity: 'critical' });
    }
  } catch (e) {
    checks.push({ name: `Paquetes de la organización: no pude leer packs.default (${String(e.message).split('\n')[0]})`, passed: false, file: path.join(TCG_ROOT, 'packs'), severity: 'critical' });
  }
  for (const paq of paquetes) {
    if (activos && !activos.includes(paq.nombre)) continue;
    const vistos = new Set();
    for (const r of paq.revisores) {
      if (vistos.has(r.agente)) continue;
      vistos.add(r.agente);
      // instalado = enlazado donde Claude lo carga (~/.claude/agents), venga de la raíz o de la carpeta de su paquete: que
      // el fuente exista en el paquete no prueba que el aplicador lo haya enlazado
      const p = path.join(AGENTS_DIR, `${r.agente}.md`);
      checks.push({
        name: `Revisor "${r.agente}" del paquete ${paq.nombre} instalado`,
        passed: exists(p),
        file: p,
        severity: 'critical',
      });
    }
  }

  return { name: 'Advisor Coverage', checks };
}

function checkContextEfficiency() {
  const checks = [];
  // Reusa heurística de context-budget.js (chars/4 over descriptions + 500/tool MCP)
  let skillsTokens = 0;
  let skillsCount = 0;
  if (exists(skillsDir())) {
    for (const d of fs.readdirSync(skillsDir())) {
      const p = path.join(skillsDir(), d, 'SKILL.md');
      if (!exists(p)) continue;
      const content = safeRead(p).slice(0, 3000);
      const m = /^description:\s*(.+?)(?:\n[a-z_]+:|\n---)/ms.exec(content);
      if (m) {
        skillsTokens += Math.round(m[1].trim().length / 4);
        skillsCount++;
      }
    }
  }
  let agentsTokens = 0;
  if (exists(AGENTS_DIR)) {
    for (const f of fs.readdirSync(AGENTS_DIR)) {
      if (!f.endsWith('.md')) continue;
      const content = safeRead(path.join(AGENTS_DIR, f)).slice(0, 3000);
      const m = /^description:\s*(.+?)(?:\n[a-z_]+:|\n---)/ms.exec(content);
      if (m) {
        agentsTokens += Math.round(m[1].trim().length / 4);
      }
    }
  }
  // MCP tools: heurística hardcoded (mismo set que context-budget)
  const knownMCPTokens = {
    'engram': 6500, 'codegraph-frontend': 4500, 'codegraph-backend': 4500,
    'chrome-devtools': 12500, 'telegram': 2000,
  };
  const s = readSettings();
  const servers = s.mcpServers || (s.mcp && s.mcp.servers) || {};
  // Con las herramientas diferidas (lo dicen las transcripciones), cada herramienta cuesta su nombre, no su esquema:
  // la misma regla que context-budget.js, leída de su misma función.
  let diferidos = false;
  try { diferidos = require('../tools/context-budget.js').mcpsDiferidos({ home: HOME }); } catch { /* sin el medidor al lado: como antes */ }
  const costo = (tokensDelEsquema) => (diferidos ? Math.round(tokensDelEsquema / 500) * 12 : tokensDelEsquema);
  let mcpTokens = 0;
  for (const name of Object.keys(servers)) {
    mcpTokens += costo(knownMCPTokens[name] ?? 4000);
  }
  // Anthropic Connectors inferidos
  // los conectores que nombra el perfil, con la misma función que el medidor (sin el medidor al lado, ninguno)
  let inferredConnectors = [];
  try { inferredConnectors = require('../tools/context-budget.js').conectoresInferidos(); } catch { /* sin el medidor al lado */ }
  const connectorTokens = { 'claude_ai_Gamma': 4000, 'claude_ai_Gmail': 6500, 'claude_ai_Google_Calendar': 4000, 'claude_ai_Google_Drive': 4000, 'claude_ai_Wix': 9500 };
  // 🔴 Lo NO autorizado no carga esquemas: cobrarlo
  // entero inflaría la cuenta, puntuaría 0/10 y empujaría a desconectar conectores por un
  // ahorro que no existe. Claude Code deja la lista en `mcp-needs-auth-cache.json` de su carpeta.
  // Misma regla que context-budget.js (dos copias de la cuenta — ver scripts/tests/context-budget.test.sh).
  let sinAutorizar = new Set();
  try {
    const cache = JSON.parse(safeRead(path.join(tyconHome().claudeDir(HOME), 'mcp-needs-auth-cache.json')));
    sinAutorizar = new Set(Object.keys(cache).filter((k) => k.startsWith('claude.ai ')).map((k) => k.slice('claude.ai '.length)));
  } catch { /* sin cache: se asume todo cargado */ }
  const TOKENS_PER_UNLOADED_TOOL = 12;
  for (const c of inferredConnectors) {
    const nombre = c.replace(/^claude_ai_/, '').replace(/_/g, ' ');
    const t = connectorTokens[c] ?? 4000;
    mcpTokens += sinAutorizar.has(nombre) ? Math.round(t / 500) * TOKENS_PER_UNLOADED_TOOL : costo(t);
  }

  const totalOverhead = skillsTokens + agentsTokens + mcpTokens;
  // Presupuesto que se fija el arnés, no la ventana del modelo (Sonnet 5 / Opus 5 / Fable 5.1 = 1M):
  // ver context-budget.js.
  const windowSize = 200_000;
  const pctOfWindow = (totalOverhead / windowSize) * 100;

  checks.push({
    name: `Overhead total < 25% del presupuesto de 200K (actual: ${pctOfWindow.toFixed(1)}%, ${totalOverhead.toLocaleString()} tok)`,
    passed: pctOfWindow < 25,
    file: '(varios)',
    severity: 'warning',
    detail: { skillsTokens, agentsTokens, mcpTokens, totalOverhead, pctOfWindow: pctOfWindow.toFixed(1) },
  });
  checks.push({
    name: `MCP overhead < 35,000 tokens (actual: ${mcpTokens.toLocaleString()})`,
    passed: mcpTokens < 35_000,
    file: SETTINGS,
    severity: 'warning',
  });
  // ── La cadena del CLAUDE.md, con sus @imports ──────────────────────────────────────────────
  // Una cuenta de sólo skills + agentes + MCP no cuenta el CLAUDE.md: diría «overhead < 25 % de la ventana»
  // con un piso real mucho mayor, porque el README del arnés, importado entero en cada sesión y en cada
  // subagente, no entraría en ninguna cuenta. Sería «verde que significa no miré nada», en la pieza que existe
  // para medir esto.
  //
  // 🔴 La cuenta se IMPORTA de context-budget.js, no se copia: el precio de las herramientas MCP ya
  // vive duplicado acá y el caso C-05 de la suite existe justamente para cazar cuando las dos copias
  // divergen. Una segunda copia del mismo criterio es una segunda cosa que se puede separar sola.
  // Si el módulo no se puede cargar, el chequeo dice que NO pudo medir — nunca un 0 que parece verde.
  let cadena = null, cadenaError = null;
  try { cadena = require('../tools/context-budget.js').inventoryClaudeMd(); }
  catch (e) { cadenaError = e.message; }
  const CADENA_MAX = 30_000;
  checks.push(cadena ? {
    // 🔴 «estimado» en el nombre a propósito: la cuenta es chars/4 y subestima ~30 % (unos 3,05 bytes/token en este
    // contenido). El error va hacia ABAJO, así que un rojo es rojo de
    // verdad, pero el número no se puede citar como medido. El medido sale de `context-budget.js --measured`.
    name: `Cadena del CLAUDE.md con sus @imports < ${CADENA_MAX.toLocaleString('en-US')} tokens (actual: ${cadena.totalTokens.toLocaleString('en-US')} estimado — chars/4 subestima ~30 %)`,
    passed: cadena.totalTokens < CADENA_MAX,
    file: '~/.claude/CLAUDE.md',
    severity: 'warning',
    detail: { totalTokens: cadena.totalTokens, estimacion: 'chars/4 — subestima ~30 % (medido 3,02–3,08 bytes/token); el real: context-budget.js --measured', items: cadena.items.map((i) => ({ path: i.path, tokens: i.tokens, scope: i.scope, missing: !!i.missing })) },
  } : {
    name: `Cadena del CLAUDE.md con sus @imports: NO se pudo medir (${cadenaError})`,
    passed: false,
    file: '~/.claude/CLAUDE.md',
    severity: 'warning',
    detail: { error: cadenaError },
  });

  checks.push({
    name: `Skills count < 100 (actual: ${skillsCount})`,
    passed: skillsCount < 100,
    file: skillsDir(),
    severity: 'info',
  });

  return { name: 'Context Efficiency', checks };
}

function checkQualityGates() {
  const checks = [];
  const s = readSettings();
  const hooks = s.hooks || {};
  const preEdit = JSON.stringify(hooks.PreToolUse || []);
  const preBash = JSON.stringify(hooks.PreToolUse || []);
  const stopHooks = JSON.stringify(hooks.Stop || []);

  checks.push({
    name: 'Hook PreToolUse Edit|Write para DoD frontmatter gate',
    passed: preEdit.includes('hook-pre-edit') || preEdit.includes('on-frontmatter-write'),
    file: SETTINGS,
    severity: 'critical',
  });
  checks.push({
    name: 'Hook PreToolUse Bash para DoD pre-commit gate',
    passed: preBash.includes('on-pre-commit'),
    file: SETTINGS,
    severity: 'critical',
  });
  checks.push({
    name: 'Hook PreToolUse Task|Agent para advisor logging (CF-2)',
    passed: preEdit.includes('on-advisor-run'),
    file: SETTINGS,
    severity: 'warning',
  });
  checks.push({
    name: 'Hook Stop para autonomous DoD gate',
    passed: stopHooks.includes('on-stop-dod-gate'),
    file: SETTINGS,
    severity: 'warning',
  });
  checks.push({
    name: 'Definition of Done guide existe',
    passed: exists(path.join(TCG_GUIDES, 'definition-of-done.md')),
    file: path.join(TCG_GUIDES, 'definition-of-done.md'),
    severity: 'critical',
  });
  return { name: 'Quality Gates', checks };
}

// ── Pinning del project name de engram ───────────────────────────────────────────────────────
// Por qué existe: engram autodetecta el project name desde el basename del cwd cuando el repo no
// lo fija. Eso fragmenta la memoria SIN dar error — `mem_search` con el nombre equivocado devuelve
// "no memories found", que es indistinguible de "este repo todavía no tiene historia". Pasa, por ejemplo, con un
// rename de carpeta, o cuando la guía manda un nombre y `.engram-project` declara otro; las observaciones que
// nunca se exportaron a un chunk existen en UNA sola máquina.
//
// Dos checks, a propósito: el pin PREVIENE (barato, sin tocar la DB) y el conteo por directorio
// DETECTA lo que ya se fragmentó. El segundo es fail-open total: si no hay sqlite3 o no está la DB,
// no inventa un rojo.
function pinDe(dir) {
  let name = '';
  try {
    const cfg = JSON.parse(safeRead(path.join(dir, '.engram', 'config.json')));
    if (cfg && typeof cfg.project_name === 'string') name = cfg.project_name.trim();
  } catch {}
  if (!name) name = safeRead(path.join(dir, '.engram-project')).trim();
  return name || null;
}

// 🔴 Recorre varios niveles, no sólo los hijos directos de la raíz de repos: hay CONTENEDORES —la carpeta de arriba no
// es un repo git— y sus repos de verdad viven un nivel más abajo. Mirando un solo nivel se perderían repos sin pin y
// repos que declaran el nombre sin haber exportado jamás. Un detector que no mira donde pasan las
// cosas es un detector que no detecta.
//
// Distingue TRES estados, no dos: con pin y exportando · con pin pero SIN un solo chunk (declaró y
// nunca sincronizó — el pin engaña, el repo parece cubierto) · sin pin.
/**
 * La carpeta principal del repo si `dir` es una copia de trabajo enlazada (`git worktree add`) y esa carpeta está bajo
 * `raiz` con su `.engram/` (así el recorrido la cuenta a ella); null si no. Se reconoce por el `.git` de la copia, que
 * es un archivo y no una carpeta: `gitdir: <repo>/.git/worktrees/<nombre>`. Un submódulo también tiene un `.git` archivo, pero apunta a `.git/modules/`: ése es
 * un repo propio. No depende del nombre de la carpeta.
 */
function copiaDeOtroRepo(dir, raiz) {
  let texto;
  try {
    if (!fs.lstatSync(path.join(dir, '.git')).isFile()) return null;
    texto = fs.readFileSync(path.join(dir, '.git'), 'utf8');
  } catch { return null; }
  const m = /^gitdir:\s*(.+?)\s*$/m.exec(texto);
  if (!m) return null;
  const gitdir = path.resolve(dir, m[1]);
  if (path.basename(path.dirname(gitdir)) !== 'worktrees') return null;
  const comun = path.dirname(path.dirname(gitdir));
  if (path.basename(comun) !== '.git') return null;   // un repo pelado no tiene carpeta principal con memoria
  const principal = path.dirname(comun);
  const real = (x) => { try { return fs.realpathSync(x); } catch { return path.resolve(x); } };
  const bajoLaRaiz = path.relative(real(raiz), real(principal));
  if (!bajoLaRaiz || bajoLaRaiz.startsWith('..') || path.isAbsolute(bajoLaRaiz)) return null;
  return exists(path.join(principal, '.engram')) ? principal : null;
}

function scanEngramRepos(rootOverride) {
  const varias = enCadaRaiz(rootOverride, scanEngramRepos, (xs) => ({
    pinned: [].concat(...xs.map((x) => x.pinned)), unpinned: [].concat(...xs.map((x) => x.unpinned)),
    nuncaSincronizo: [].concat(...xs.map((x) => x.nuncaSincronizo)),
    error: xs.map((x) => x.error).filter(Boolean).join(' · ') || null, root: REPOS_ROOT, roots: REPOS_ROOTS,
  }));
  if (varias) return varias;
  const root = rootOverride || REPOS_ROOT;
  // 🔴 `error` distingue "miré y no hay nada" de "no pude mirar". Una raíz inexistente o ilegible no puede
  // devolver las MISMAS listas vacías que una raíz sana sin repos — y cero repos se lee igual que "está todo bien".
  // El consumidor tiene que poder notar la diferencia; el hook la convierte en un aviso.
  const out = { pinned: [], unpinned: [], nuncaSincronizo: [], error: null, root };
  if (!root) { out.error = 'sin raíz de repos (TYCON_REPOS_ROOT, o rutas.repos en el archivo de la máquina): no medido'; return out; }
  if (!exists(root)) {
    out.error = `la raíz de repos no existe: ${root}`;
    return out;
  }

  const mirar = (dir, etiqueta) => {
    if (!exists(path.join(dir, '.engram'))) return;
    // Una copia de trabajo de un repo que también está acá trae su `.engram/` por git, pero su memoria es la del repo:
    // contarla repite los chunks de cada copia (medido: 126 copias de ~82 MB, 107 s descomprimiéndolos al arrancar) y la
    // memoria partida una vez por copia. Se cuenta la copia si el repo no está bajo la misma raíz (ella lo representa) o
    // si su rama fija otro nombre de proyecto: ésa es otra memoria.
    const name = pinDe(dir);
    const principal = copiaDeOtroRepo(dir, root);
    if (principal && String(pinDe(principal) || '').toLowerCase() === String(name || '').toLowerCase()) return;
    if (!name) { out.unpinned.push({ repo: etiqueta, project: null, dir }); return; }
    const chunks = path.join(dir, '.engram', 'chunks');
    let n = 0;
    try { n = exists(chunks) ? fs.readdirSync(chunks).filter((f) => f.endsWith('.jsonl.gz')).length : 0; } catch {}
    const fila = { repo: etiqueta, project: name, dir };
    out.pinned.push(fila);
    // Sólo cuenta como "nunca sincronizó" si además es un repo git: una carpeta contenedora sin
    // .git no tiene por qué llevar chunks — los suyos viven en los sub-repos.
    if (n === 0 && exists(path.join(dir, '.git'))) out.nuncaSincronizo.push(fila);
  };

  // 🔴 El recorrido baja hasta 4 niveles: un clon a tres niveles de la raíz (`Proyectos/FRESNO/Codigo/FRESNOProyecto`)
  // quedaría invisible en el aviso diario y el chequeo lo daría por sano.
  //
  // La regla de corte tiene una asimetría deliberada:
  // **los niveles 1 y 2 se recorren siempre**, aunque la carpeta madre sea ella misma un repo. Si
  // se cortara ahí, se perderían repos que se ven: sus contenedores tienen `.engram/` propio y sus repos
  // adentro también. Recién para bajar al 3º y al 4º se corta al entrar en algo que ya es un repo, que es
  // donde aparecen `vendor/` y compañía. Así el recorrido con 4 niveles CONTIENE al de 2 por construcción.
  const EXCLUIDAS = new Set(['node_modules', 'bin', 'obj']);
  const HONDO = 4;
  const esRepo = (dir) => exists(path.join(dir, '.engram')) || exists(path.join(dir, '.engram-project')) || exists(path.join(dir, '.git'));

  const bajar = (dir, etiqueta, nivel) => {
    if (nivel > HONDO) return;
    let subs = [];
    try { subs = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const sub of subs) {
      if (!sub.isDirectory() || sub.name.startsWith('.') || EXCLUIDAS.has(sub.name)) continue;
      const hijo = path.join(dir, sub.name);
      const etiquetaHijo = `${etiqueta}/${sub.name}`;
      mirar(hijo, etiquetaHijo);
      // A partir del nivel 2, no se entra adentro de algo que ya es un repo.
      if (nivel >= 2 && esRepo(hijo)) continue;
      bajar(hijo, etiquetaHijo, nivel + 1);
    }
  };

  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); }
  catch (e) { out.error = `no se pudo leer la raíz de repos (${root}): ${e.message}`; return out; }
  for (const e of entries) {
    if (!e.isDirectory() || EXCLUIDAS.has(e.name)) continue;
    const dir = path.join(root, e.name);
    mirar(dir, e.name);
    bajar(dir, e.name, 2);
  }
  return out;
}

// ── Por qué NO hay un chequeo de "pin que apunta al project equivocado" ───────────────────────────
// La idea es comparar el pin declarado contra el project que las sesiones de ese directorio usan
// de verdad. Da falsos positivos: `Pacara/BackEnd` declara
// `NimboBackEnd` y sus sesiones dicen `backend`; `Totora/FrontEnd` declara `totora` y sus
// sesiones dicen `frontend`. En los dos casos el pin está BIEN y lo que "usan de verdad" es la
// autodetección por basename — o sea que el chequeo acusaría justo a los repos bien configurados.
//
// Un repo que declara el nombre anterior del producto es estructuralmente
// idéntico a esos falsos positivos —pin ≠ basename— y además NO está claro que esté mal: es el
// repo archivo del producto bajo su nombre anterior, con memorias de esa era.
// Sin una señal que separe "archivo legítimo" de "pin equivocado", el chequeo sería ruido. Un
// control que acusa a los repos correctos se apaga, y se lleva puestos los casos donde sí
// importaba. Si aparece esa señal, el lugar es acá.

// Directorios que aparecen en la tabla `sessions` de engram con MÁS DE UN project name.
// Mismo directorio + dos nombres = memoria partida, garantizado. Devuelve null si no se pudo mirar
// (sin sqlite3, sin DB, query rota) — null significa "no sé", nunca "está limpio".
// Los del arnés (`tycon`, el nombre viejo de su lugar y el de su repo de skills) y el proyecto global de la organización,
// que dice su perfil (`engram.global_project`): el núcleo no escribe el de ninguna. Sin configuración legible, sólo los del arnés.
function proyectoGlobalDelPerfil() {
  try {
    const C = require('./tycon-config.js');
    const r = C.leerParaHook();
    const v = r.ok ? C.valor(r.config, 'engram.global_project') : undefined;
    return typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null;
  } catch (_) { return null; }
}
const CROSS_CUTTING_PROJECTS = new Set(['tycon', 'tycon-claude-guides', 'agent-skills', proyectoGlobalDelPerfil()].filter(Boolean));

function engramDirsWithMultipleProjects(dbOverride, scopeOverride) {
  const varias = enCadaRaiz(scopeOverride, (r) => engramDirsWithMultipleProjects(dbOverride, r), (xs) => juntarListas(xs) || 'nulo');
  if (varias) return varias === 'nulo' ? null : varias;
  const db = dbOverride || path.join(HOME, '.engram', 'engram.db');
  if (!scopeOverride && !REPOS_ROOT) return null;   // sin raíz no se puede mirar: null = «no sé»
  const scope = (scopeOverride || REPOS_ROOT) + path.sep;
  if (!exists(db)) return null;
  try {
    // 🔴 Se agrupa en JS y NO en SQL a propósito: engram guarda los project names
    // lowercaseados y filtra case-insensitive, así que `FRESNO` y `fresno` son EL MISMO cajón. Un
    // COUNT(DISTINCT project) crudo los cuenta como dos y el check gritaría por repos que
    // no tienen nada roto. Un control que cría lobos se termina ignorando, y se lleva
    // puestos los casos donde sí importaba — así que la normalización es parte del control, no un
    // detalle cosmético.
    // 🔴 Sólo cuentan los nombres que TODAVÍA tienen observaciones vivas. Tras consolidar, las
    // filas viejas de `sessions` conservan su etiqueta original aunque las observaciones ya se
    // hayan mudado — sin este filtro el chequeo seguiría en rojo para siempre sobre memoria que
    // ya está unificada, y un rojo permanente se aprende a ignorar.
    const q = "SELECT s.directory || ' :: ' || s.project FROM sessions s "
            + "WHERE s.directory IS NOT NULL AND s.directory <> '' AND s.project IS NOT NULL AND s.project <> '' "
            + "AND EXISTS (SELECT 1 FROM observations o WHERE o.project = s.project AND o.deleted_at IS NULL);";
    const raw = consultar(db, q, 10000);
    const porDir = new Map();
    for (const line of raw.split('\n')) {
      const i = line.indexOf(' :: ');
      if (i < 0) continue;
      const dir = line.slice(0, i).trim();
      const proj = line.slice(i + 4).trim();
      if (!dir || !proj) continue;
      // Sólo repos: una sesión suelta desde ~ o Downloads no es un repo que haya que arreglar.
      if (!dir.startsWith(scope)) continue;
      // 🔴 Proyectos TRANSVERSALES: guardar bajo `tycon` desde el cwd de cualquier producto es la
      // convención del equipo, no drift (engram-workflow.md §2: "si el cambio le sirve al equipo en
      // cualquier proyecto, es `tycon`"). Sin esta exclusión el check acusa de memoria partida a
      // todo repo donde alguien tocó el arnés — o sea, a los repos donde MÁS se trabajó. Un control
      // que castiga el comportamiento correcto no sobrevive a la segunda corrida.
      if (CROSS_CUTTING_PROJECTS.has(proj.toLowerCase())) continue;
      if (!porDir.has(dir)) porDir.set(dir, new Map());
      // key normalizada (lo que engram realmente distingue) → primer forma vista, para mostrarla.
      const m = porDir.get(dir);
      if (!m.has(proj.toLowerCase())) m.set(proj.toLowerCase(), proj);
    }
    return [...porDir.entries()]
      .filter(([, m]) => m.size > 1)
      .map(([dir, m]) => ({ dir, count: m.size, names: [...m.values()] }))
      .sort((a, b) => b.count - a.count);
  } catch { return null; }
}

// Observaciones que existen en la DB local pero NO están en ningún chunk de `.engram/chunks/` del
// repo — o sea: memoria que vive en UNA sola máquina y no llegó a nadie más. Es la falla más cara
// de las tres, porque no se recupera: si se pierde el disco, se perdió. Es invisible hasta que alguien
// la busca a mano. Devuelve null si no se pudo mirar (sin sqlite3 / sin DB): "no sé" no es "está limpio".
function engramUnexportedByRepo(rootOverride, dbOverride) {
  const varias = enCadaRaiz(rootOverride, (r) => engramUnexportedByRepo(r, dbOverride), (xs) => juntarListas(xs) || 'nulo');
  if (varias) return varias === 'nulo' ? null : varias;
  const db = dbOverride || path.join(HOME, '.engram', 'engram.db');
  if (!exists(db)) return null;
  const root = rootOverride || REPOS_ROOT;
  if (!root) return null;   // sin raíz: «no sé»
  const { pinned } = scanEngramRepos(rootOverride);
  if (!pinned.length) return [];

  // 🔴 Se agrupa POR PROJECT, no por repo. Varios repos comparten un mismo cajón a propósito — los 3 de Ceibo
  // sincronizan `ceibo`, los 5 de Totora sincronizan `totora` — así que una observación viaja si está en
  // los chunks de CUALQUIERA de ellos. Mirando repo por repo se reportarían como "varadas" observaciones que
  // sí viajaron, sólo que por el `.engram/` de un hermano.
  const porProject = new Map();
  for (const r of pinned) {
    const k = String(r.project).toLowerCase();
    if (!porProject.has(k)) porProject.set(k, { project: r.project, repos: [] });
    porProject.get(k).repos.push(r.repo);
  }

  const leidos = chunksLeidos();
  const out = [];
  for (const [, grupo] of porProject) {
    let vivos;
    try {
      const q = 'SELECT sync_id FROM observations WHERE deleted_at IS NULL AND sync_id IS NOT NULL '
              + `AND lower(project) = lower('${String(grupo.project).replace(/'/g, "''")}');`;
      const raw = consultar(db, q, 15000);
      vivos = new Set(raw.split('\n').map((x) => x.trim()).filter(Boolean));
    } catch { return null; }   // DB ilegible → "no sé" para TODO, nunca un verde parcial
    if (!vivos.size) continue;

    const exportados = new Set();
    for (const repo of grupo.repos) {
      for (const id of leidos.idsDe(path.join(root, repo, '.engram', 'chunks'))) exportados.add(id);
    }

    const varadas = [...vivos].filter((id) => !exportados.has(id)).length;
    if (varadas) out.push({ repo: grupo.repos[0], repos: grupo.repos, project: grupo.project, varadas, total: vivos.size });
  }
  leidos.guardar();
  return out.sort((a, b) => b.varadas - a.varadas);
}

// Lo ya leído de los chunks, por carpeta. Descomprimir todos los chunks de todos los repos tarda de 15 s a más de un
// minuto (decenas de miles de archivos), y casi todos son los mismos de ayer: el nombre de un chunk es la huella de su
// contenido y lo nuevo llega en otro chunk. Pero un chunk sí se puede reescribir con el mismo nombre (sacarle notas
// personales, scripts/lib/engram-chunk-secrets.js): por eso cada archivo leído se anota con su tamaño y su fecha de
// modificación, y la unión de sus sync_id queda por carpeta. La vuelta siguiente lee sólo los archivos nuevos. Si de los
// ya leídos falta uno, o cambió de tamaño o de fecha, esa carpeta se lee entera otra vez: la unión no sabe qué ids eran
// de ese archivo. Una copia nueva del repo trae fechas nuevas y se lee entera una vez. Lo guardado no decide
// nada que no decidiría la lectura entera: es la misma unión, armada en partes.
// Vive en la carpeta del estado (engram-chunks-read.json), escrito de una vez. Si no se lee, se lee todo como antes; si
// no se puede guardar, la próxima vuelta también lee todo. Una carpeta que no se miró en esta vuelta se conserva (con
// varias raíces, cada una mira las suyas), salvo que ya no exista.
const CHUNKS_LEIDOS = 'engram-chunks-read.json';
function chunksLeidos() {
  const zlib = require('zlib');
  const archivo = path.join(stateDirOf(HOME), CHUNKS_LEIDOS);
  let previo = {};
  try {
    const j = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    if (j && j.version === 1 && j.carpetas && typeof j.carpetas === 'object') previo = j.carpetas;
  } catch { /* sin lo guardado: se lee todo */ }
  const ahora = {};
  let cambio = false;
  const leer = (d, f, ids) => {
    let txt;
    try { txt = zlib.gunzipSync(fs.readFileSync(path.join(d, f))).toString('utf8'); } catch { return false; }
    for (const linea of txt.split('\n')) {
      if (!linea.trim()) continue;
      let o; try { o = JSON.parse(linea); } catch { continue; }
      for (const x of (o.observations || [])) if (x && x.sync_id) ids.add(x.sync_id);
    }
    return true;
  };
  function idsDe(d) {
    if (ahora[d]) return ahora[d].ids;
    let nombres;
    try { nombres = fs.readdirSync(d).filter((f) => f.endsWith('.jsonl.gz')); } catch { return []; }
    const tamanos = {};
    for (const f of nombres) {
      try { const st = fs.statSync(path.join(d, f)); tamanos[f] = `${st.size}:${Math.trunc(st.mtimeMs)}`; } catch { /* se fue en el medio */ }
    }
    const p = previo[d];
    const sirve = p && p.archivos && typeof p.archivos === 'object' && Array.isArray(p.ids)
      && Object.entries(p.archivos).every(([f, t]) => tamanos[f] === t);
    const archivos = sirve ? { ...p.archivos } : {};
    const ids = new Set(sirve ? p.ids : []);
    for (const [f, t] of Object.entries(tamanos)) {
      if (f in archivos) continue;
      // un chunk que no se pudo leer no se anota: la vuelta siguiente lo intenta otra vez
      if (leer(d, f, ids)) { archivos[f] = t; cambio = true; }
    }
    if (!sirve && p) cambio = true;
    ahora[d] = { archivos, ids: [...ids] };
    return ahora[d].ids;
  }
  function guardar() {
    const quedan = {};
    for (const [d, v] of Object.entries(previo)) if (!(d in ahora) && exists(d)) quedan[d] = v;
    if (!cambio && Object.keys(quedan).length + Object.keys(ahora).length === Object.keys(previo).length) return;
    const tmp = `${archivo}.${process.pid}.tmp`;
    try {
      fs.mkdirSync(path.dirname(archivo), { recursive: true });
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, carpetas: { ...quedan, ...ahora } }));
      fs.renameSync(tmp, archivo);
    } catch { try { fs.rmSync(tmp, { force: true }); } catch { /* queda el temporal */ } }
  }
  return { idsDe, guardar };
}

// Chunks que están en disco pero NO en el índice (`manifest.json`) — y al revés. El índice NO es
// decorativo: `engram sync --import` lo usa para saber qué levantar, así que un chunk commiteado
// pero sin entrada es memoria que viajó por git y que NADIE puede leer: sus observaciones no están en la DB
// local ni figuran en `sync_chunks`, invisibles para todo el equipo.
//
// 🔴 Por qué hace falta este chequeo aparte: ninguno de los otros tres agarra el caso. No es
// falta de pin (el repo lo tiene), no es memoria partida en dos nombres, y no es "sin exportar" —
// el chunk SÍ se exportó y SÍ se commiteó. El agujero está entre el archivo y el índice, y se abre
// en un commit normal, sin conflicto de por medio. Un archivo presente que el índice no nombra se lee,
// desde afuera, exactamente igual que un archivo que no existe.
// 🔴 El cruce NO se decide acá: lo decide `scripts/lib/manifest-engram.js`,
// que es el mismo criterio que usan el hook del commit y el portón de CI. Escrito en tres lugares, la copia
// que quedara vieja mentiría en silencio, que es justo el modo de falla que esta
// familia de controles persigue. Es la regla de la cabecera de
// `engram-drift-notice.js`: reusar los chequeos, no reimplementarlos.
//
// La FORMA de salida es `{repo, sinIndexar, fantasma}` más los bordes `sinManifest`,
// `manifestIlegible` y `error`, porque la consumen el chequeo 3 del aviso diario y el scorecard.
// El criterio se carga tarde (sólo si hay algún repo que cruzar) para que los casos del banco que
// no tienen repos con nombre fijado sigan sin necesitar el archivo en su fixture.
function engramChunksSinIndexar(rootOverride) {
  const varias = enCadaRaiz(rootOverride, engramChunksSinIndexar, (xs) => [].concat(...xs));
  if (varias) return varias;
  const root = rootOverride || REPOS_ROOT;
  if (!root) return [{ repo: '(sin raíz)', sinIndexar: [], fantasma: [], error: 'sin raíz de repos: no medido (TYCON_REPOS_ROOT, o rutas.repos en el archivo de la máquina)' }];
  const { pinned } = scanEngramRepos(rootOverride);
  const out = [];
  let criterio = null;
  for (const { repo, dir: suDir } of pinned) {
    const dir = suDir || path.join(root, repo);
    const base = path.join(dir, '.engram');
    if (!exists(path.join(base, 'chunks')) && !exists(path.join(base, 'manifest.json'))) continue; // repo sin memoria
    // Si el criterio no está, se DICE y se corta: devolver la lista a medias (o vacía) se leería
    // como «miré y está todo bien», que es exactamente la mentira que no se puede publicar.
    if (!criterio) criterio = require('./manifest-engram.js');
    // git que no contesta si el índice es local no es «versionado»: el repo queda como no medido, con el motivo
    const modo = criterio.modoDelIndice ? criterio.modoDelIndice(dir) : { modo: null, problema: null };
    if (modo.problema) { out.push({ repo, dir, error: modo.problema, sinIndexar: [], fantasma: [] }); continue; }
    // Sin referencia de git: el aviso diario mira el estado del checkout, no lo que rompió un commit.
    const r = criterio.cruzar(dir, { contra: null });
    if (r.estado === 'no-medido') {
      // Los dos bordes que se leerían como «este repo está sano» si salieran por `continue`:
      // chunks SIN índice —o sea que NINGUNO es importable, el peor caso y el que menos ruido hace— e índice SIN
      // carpeta de chunks.
      if (r.codigo === 'sin-manifest') {
        // Sin índice, NINGUNO de sus archivos es importable: se nombran todos (es el peor caso y
        // el que menos ruido hace).
        if (r.archivos) out.push({ repo, dir, sinManifest: true, sinIndexar: r.archivosIds || [], fantasma: [] });
        continue;
      }
      // Índice que declara entradas y carpeta de archivos que no está: TODAS sus entradas apuntan
      // a la nada. Se reporta como fantasmas —la forma de siempre— y no como «no pude medir»: acá
      // sí se sabe qué falta, y nombrarlo es lo único que permite arreglarlo.
      if (r.codigo === 'sin-carpeta-chunks') { out.push({ repo, dir, sinIndexar: [], fantasma: r.declaradosIds || [] }); continue; }
      if (r.codigo === 'chunks-ilegibles' || r.codigo === 'ilegible') { out.push({ repo, dir, error: r.motivo, sinIndexar: [], fantasma: [] }); continue; }
      // Un índice que no parsea es su propio problema (el control del commit lo cubre);
      // acá se declara y se sigue, sin inventar que hay huérfanos.
      out.push({ repo, dir, manifestIlegible: true, sinIndexar: [], fantasma: [] });
      continue;
    }
    if (r.huerfanos.length || r.fantasmas.length) out.push({ repo, dir, sinIndexar: r.huerfanos, fantasma: r.fantasmas });
  }
  // En «índice local» el índice no viaja por git y el arreglo es rehacerlo, no repararlo: la fila lo dice
  // para que el aviso nombre el comando que corresponde.
  for (const fila of out) if (criterio && !fila.error && criterio.indiceLocal(fila.dir)) fila.indiceLocal = true;
  return out;
}

function checkMemoryPersistence() {
  const checks = [];
  // engram: con la integración apagada los chequeos de memoria NO se miden y se dice — nunca «0
  // repos» en verde. Configuración rota → NO MEDIDO con el motivo (una auditoría informa, no frena). Sin lector: se mide como si estuviera prendida.
  try {
    const cfg = require(path.join(__dirname, 'tycon-config.js'));
    // configuración rota: no llega acá — el módulo ya frenó al cargar (REPOS_ROOT), como todo comando
    const e = cfg.integracionParaHook('engram');
    if (!e.prendida) {
      return { name: 'Memory Persistence', checks: [{ name: `Memoria persistente (engram): NO MEDIDO — ${e.apagada}`, passed: true, file: tyconHome().configFile(HOME), severity: 'info', detail: { checked: false } }] };
    }
  } catch (e) {
    // sin la lib al lado: se sigue sin ella. Otro error del lector es un hallazgo, no silencio.
    if (!(e && e.code === 'MODULE_NOT_FOUND')) checks.push({ name: `Memoria persistente (engram): el lector de configuración falló (${e && e.message})`, passed: false, file: 'scripts/lib/tycon-config.js', severity: 'warning' });
  }
  const s = readSettings();
  const servers = s.mcpServers || {};
  const ep = s.enabledPlugins || {};

  checks.push({
    name: 'Engram MCP configurado',
    passed: 'engram' in servers || Object.keys(ep).some(k => k.includes('engram')),
    file: SETTINGS,
    severity: 'critical',
  });
  checks.push({
    name: 'Engram workflow guide existe',
    passed: exists(path.join(TCG_GUIDES, 'integrations', 'engram-workflow.md')),
    file: path.join(TCG_GUIDES, 'integrations', 'engram-workflow.md'),
    severity: 'warning',
  });

  // Recencia de observations: chequear si hay archivos modificados recientes en
  // ~/.claude/projects/-Users-*/memory/ (heurística — proxy de "estás usando engram")
  let recentMemory = false;
  try {
    const projDir = path.join(HOME, '.claude/projects');
    if (exists(projDir)) {
      const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
      const projects = fs.readdirSync(projDir);
      for (const p of projects) {
        const memoryDir = path.join(projDir, p, 'memory');
        if (!exists(memoryDir)) continue;
        const files = fs.readdirSync(memoryDir);
        for (const f of files) {
          const stat = fs.statSync(path.join(memoryDir, f));
          if (stat.mtimeMs > cutoff) { recentMemory = true; break; }
        }
        if (recentMemory) break;
      }
    }
  } catch {}
  checks.push({
    name: 'Memory activity en los últimos 7 días (proxy: archivo en ~/.claude/projects/*/memory/)',
    passed: recentMemory,
    file: '~/.claude/projects/',
    severity: 'info',
  });

  // El pin previene, el conteo detecta.
  const eng = scanEngramRepos();
  if (eng.error) {
    // 🔴 «No pude mirar» no es «está todo bien»: sin raíz de repos (o raíz ilegible) los dos
    // chequeos de abajo saldrían VERDES con «0 repos». Cero repos se lee igual que «todo cubierto» — la frase que
    // este archivo repite en sus comentarios.
    checks.push({
      name: `Memoria de los repos (pin y chunks exportados): NO MEDIDO — ${eng.error}`,
      passed: true,
      file: '<raíz de repos>/*/.engram/',
      severity: 'info',
      detail: { checked: false, error: eng.error },
    });
  } else {
  checks.push({
    name: eng.nuncaSincronizo.length
      ? `Repos que DECLARAN su project name y nunca exportaron un solo chunk: ${eng.nuncaSincronizo.length} (${eng.nuncaSincronizo.map(r => r.repo).join(', ')}) — el pin engaña: parecen cubiertos y su memoria no viaja`
      : 'Todo repo con pin exportó al menos un chunk',
    passed: eng.nuncaSincronizo.length === 0,
    file: '<repo>/.engram/chunks/',
    severity: 'warning',
    detail: eng.nuncaSincronizo,
  });
  checks.push({
    name: eng.unpinned.length
      ? `Repos con .engram/ SIN project name fijado: ${eng.unpinned.length} (${eng.unpinned.map(r => r.repo).join(', ')}) — fijalo en <repo>/.engram/config.json`
      : `Todo repo con .engram/ fija su project name (${eng.pinned.length} repos)`,
    passed: eng.unpinned.length === 0,
    file: '<raíz de repos>/*/.engram/config.json',
    severity: 'warning',
    detail: { pinned: eng.pinned, unpinned: eng.unpinned.map(r => r.repo) },
  });
  }

  const drift = engramDirsWithMultipleProjects();
  if (drift === null) {
    // No se pudo mirar la DB. Se declara como info y NO como verde — "no sé" no es "está limpio".
    checks.push({
      name: 'Drift de project name por directorio: no verificable (falta sqlite3 o ~/.engram/engram.db)',
      passed: true,
      file: '~/.engram/engram.db',
      severity: 'info',
      detail: { checked: false },
    });
  } else {
    checks.push({
      name: drift.length
        ? `Directorios con MÁS de un project name en engram: ${drift.length} — memoria partida (${drift.map(d => path.basename(d.dir)).join(', ')})`
        : 'Ningún directorio usa más de un project name en engram',
      passed: drift.length === 0,
      file: '~/.engram/engram.db',
      severity: 'warning',
      detail: drift.slice(0, 10),
    });
  }

  const desindexados = engramChunksSinIndexar();
  const totSin = desindexados.reduce((a, r) => a + (r.sinIndexar || []).length, 0);
  const totFant = desindexados.reduce((a, r) => a + (r.fantasma || []).length, 0);
  checks.push({
    name: desindexados.length
      ? `Chunks de memoria fuera del índice: ${totSin} en disco sin entrada${totFant ? ` y ${totFant} en el índice sin archivo` : ''} (${desindexados.map(r => r.repo).join(', ')}) — commiteados pero ILEGIBLES para el equipo`
      : 'Todo chunk en disco está en el índice de su repo',
    passed: desindexados.length === 0,
    file: '<repo>/.engram/manifest.json',
    severity: 'warning',
    detail: desindexados,
  });

  const varadas = engramUnexportedByRepo();
  if (varadas === null) {
    checks.push({
      name: 'Memoria sin exportar: no verificable (falta sqlite3 o ~/.engram/engram.db)',
      passed: true, file: '~/.engram/engram.db', severity: 'info', detail: { checked: false },
    });
  } else {
    const tot = varadas.reduce((a, r) => a + r.varadas, 0);
    checks.push({
      name: varadas.length
        ? `Memoria que NUNCA salió de esta máquina: ${tot} obs en ${varadas.length} repo(s) (${varadas.map(r => r.repo + ':' + r.varadas).join(', ')}) — corré \`engram sync --project <nombre>\` y commiteá .engram/`
        : 'Toda la memoria de los repos con pin está exportada a .engram/chunks',
      passed: varadas.length === 0,
      file: '<repo>/.engram/chunks/',
      severity: 'warning',
      detail: varadas,
    });
  }

  return { name: 'Memory Persistence', checks };
}

function checkCatalogIntegrity() {
  const checks = [];
  try {
    const out = execFileSync(process.execPath, [path.join(TCG_SCRIPTS, 'tools', 'rules-distill.js'), '--json'], { windowsHide: true, encoding: 'utf8' });
    const data = JSON.parse(out);
    checks.push({
      name: 'Catalog: 0 BROKEN-REFS',
      passed: data.brokenRefs.length === 0,
      file: CATALOG,
      severity: 'critical',
      detail: { count: data.brokenRefs.length },
    });
    checks.push({
      name: 'Catalog: 0 ORPHANS (regla enforced sin documentar)',
      passed: data.orphans.length === 0,
      file: CATALOG,
      severity: 'critical',
      detail: { count: data.orphans.length },
    });
    checks.push({
      name: 'Catalog: ≤ 5 ZOMBIES (regla doc sin advisor que la cite)',
      passed: data.zombies.length <= 5,
      file: CATALOG,
      severity: 'warning',
      detail: { count: data.zombies.length },
    });
    checks.push({
      name: 'Catalog: 0 OWNER-MISMATCH',
      passed: data.ownerMismatch.length === 0,
      file: CATALOG,
      severity: 'critical',
      detail: { count: data.ownerMismatch.length },
    });
    checks.push({
      name: 'Catalog tiene ≥ 200 rule IDs activos',
      passed: data.summary.catalogIdsCount >= 200,
      file: CATALOG,
      severity: 'info',
      detail: { count: data.summary.catalogIdsCount },
    });
  } catch (e) {
    checks.push({
      name: 'rules-distill.js corre OK',
      passed: false,
      file: path.join(TCG_SCRIPTS, 'tools', 'rules-distill.js'),
      severity: 'critical',
      detail: { error: e.message },
    });
  }
  return { name: 'Catalog Integrity', checks };
}

function checkSecurityGuardrails() {
  const checks = [];
  const s = readSettings();
  const hooks = JSON.stringify(s.hooks || {});

  checks.push({
    name: 'safety-guard hook activo (PreToolUse Bash con safety-guard-pre.sh)',
    passed: hooks.includes('safety-guard-pre.sh'),
    file: SETTINGS,
    severity: 'warning',
  });
  checks.push({
    name: 'safety-guard guide existe',
    passed: exists(path.join(TCG_GUIDES, 'safety-guard.md')),
    file: path.join(TCG_GUIDES, 'safety-guard.md'),
    severity: 'warning',
  });
  // las guías de cada paquete instalado (la de hooks de .NET, anti-mutación de migraciones, vive en el paquete bizuit)
  for (const paq of require('./installed-packs.js').leerPaquetes().paquetes) {
    for (const g of paq.guias) {
      checks.push({
        name: `guía ${g} del paquete ${paq.nombre} existe`,
        passed: exists(path.join(TCG_ROOT, g)),
        file: path.join(TCG_ROOT, g),
        severity: 'warning',
      });
    }
  }
  checks.push({
    name: 'signed-scope-guardrails guide existe',
    passed: exists(path.join(TCG_GUIDES, 'signed-scope-guardrails.md')),
    file: path.join(TCG_GUIDES, 'signed-scope-guardrails.md'),
    severity: 'warning',
  });
  checks.push({
    name: 'git-commit-conventions guide existe (anti --no-verify)',
    passed: exists(path.join(TCG_GUIDES, 'git-commit-conventions.md')),
    file: path.join(TCG_GUIDES, 'git-commit-conventions.md'),
    severity: 'critical',
  });
  return { name: 'Security Guardrails', checks };
}

function checkPipelineWiring() {
  const checks = [];
  const pipelineSkillPath = path.join(skillsDir(), 'tycon-pipeline/SKILL.md');
  const stepFile = path.join(skillsDir(), 'tycon-pipeline/steps/step-07-reviewers.md');
  const pipelineJs = path.join(skillsDir(), 'tycon-pipeline/scripts/pipeline.js');

  checks.push({
    name: 'tycon-pipeline SKILL.md existe',
    passed: exists(pipelineSkillPath),
    file: pipelineSkillPath,
    severity: 'critical',
  });
  checks.push({
    name: 'step-07-reviewers.md existe',
    passed: exists(stepFile),
    file: stepFile,
    severity: 'critical',
  });
  checks.push({
    name: 'pipeline.js existe',
    passed: exists(pipelineJs),
    file: pipelineJs,
    severity: 'critical',
  });

  // Coherencia: el set de advisors se computa mecánicamente
  // (`pipeline.js mech-check` / `advisors`), así que pipeline.js ES la fuente de verdad
  // del wiring — SKILL.md/step-05 solo narran ejemplos y no tienen por qué
  // nombrar cada advisor. El guard anti-drop es test-pipeline-coverage.js:
  // un advisor cableado debe estar en pipeline.js Y en el expected-set del test.
  const coverageTest = path.join(skillsDir(), 'tycon-pipeline/scripts/tests/test-pipeline-coverage.js');
  // (del núcleo: los de un stack viven en su paquete y no se nombran en pipeline.js)
  const probe = ['tycon-e2e-realness-checker', 'tycon-silent-failure-hunter', 'llm-cost-reviewer'];
  // pipeline.js está partido en lib/pipeline-*.js: el texto del guion es el del despachador más sus partes
  const libDir = path.join(skillsDir(), 'tycon-pipeline/scripts/lib');
  let partes = [];
  try { partes = fs.readdirSync(libDir).filter((f) => /^pipeline-.+\.js$/.test(f)).map((f) => path.join(libDir, f)); } catch { /* sin lib/: sólo el despachador */ }
  const textoPipeline = exists(pipelineJs) ? [pipelineJs, ...partes].map((f) => safeRead(f) || '').join('\n') : '';
  for (const a of probe) {
    const inJs = textoPipeline.includes(a);
    const inCoverageTest = exists(coverageTest) && safeRead(coverageTest).includes(a);
    checks.push({
      name: `Advisor "${a}" cableado en pipeline.js + guardado por test-pipeline-coverage.js`,
      passed: inJs && inCoverageTest,
      file: '(varios)',
      severity: 'warning',
      detail: { inJs, inCoverageTest },
    });
  }
  return { name: 'Pipeline Wiring', checks };
}

// ============================================================
// Categoría 8 — Learning Loop ("nadie vigila al vigilante"). Detecta
// features de aprendizaje prendidos que no producen nada (la grabadora de
// instintos sin observations) y retrospective-capturer sin trigger (casi sin corridas).
// Checks condicionados al estado DECLARADO de cada feature: si un feature
// está apagado a propósito, su check se reporta como passed con
// detail 'feature off' — un rojo perpetuo entrenaría a ignorar la categoría.
// ============================================================

function checkLearningLoop() {
  const checks = [];
  const settingsRaw = safeRead(SETTINGS);
  const DAY = 24 * 3600 * 1000;

  // (a) y (b) La grabadora graba sólo con la integración instincts prendida, que decide el perfil del equipo o la máquina:
  // apagada es una decisión, no una pieza muerta. Prendida y registrada (el .js o el .sh que le reenvía), tiene que
  // haber observations recientes (<14d). Sin poder leer la integración, no se mide y se dice.
  const miningRegistered = /instinct-observe\.(js|sh)/.test(settingsRaw);
  let miningOn = false;
  try {
    const r = require(path.join(__dirname, 'tycon-config.js')).integracionParaHook('instincts');
    if (!r.ok) throw new Error('la configuración del arnés está rota');
    miningOn = r.prendida;
  } catch (e) {
    if (miningRegistered) checks.push({ name: `instinct-mining: NO MEDIDO — no pude leer la integración instincts (${e.message})`, passed: true, file: 'scripts/lib/tycon-config.js', severity: 'info' });
  }

  if (miningRegistered && miningOn) {
    // donde graba la grabadora: la variable gana, como en la grabadora; si no, la carpeta de los registros sueltos
    const sueltos = (() => { try { return require('./loose-logs.js').looseLogsDir(HOME); } catch (_) { return null; } })();
    const obsDir = process.env.TYCON_INSTINCT_OBS_DIR || (sueltos ? path.join(sueltos, 'tycon-observations') : '');
    let fresh = false;
    try {
      fresh = fs.readdirSync(obsDir).some((f) => {
        try { return Date.now() - fs.statSync(path.join(obsDir, f)).mtimeMs < 14 * DAY; } catch { return false; }
      });
    } catch { /* dir ausente */ }
    checks.push({
      name: 'instinct-mining: observations con actividad <14 días',
      passed: fresh,
      file: obsDir,
      severity: 'warning',
    });
  }

  // (c) retrospective-capturer: su doc no debe declarar ACTIVO si no hay
  // rastro de corridas recientes (declarar "Status: ACTIVO" con casi ninguna
  // corrida es la mentira que este check caza).
  const capturerDoc = safeRead(path.join(AGENTS_DIR, 'tycon-retrospective-capturer.md'));
  const declaresActive = /Status:\s*ACTIVO/i.test(capturerDoc);
  let capturerEvidence = false;
  try {
    // Trigger wireado en merge-to-main O métricas recientes en algún .dashboard/.
    capturerEvidence = safeRead(path.join(skillsDir(), 'tycon-merge-to-main/SKILL.md')).includes('retrospective-capturer');
  } catch { /* ignore */ }
  checks.push({
    name: 'retrospective-capturer: doc coherente (si declara ACTIVO, tiene trigger real en merge-to-main)',
    passed: !declaresActive || capturerEvidence,
    file: path.join(AGENTS_DIR, 'tycon-retrospective-capturer.md'),
    severity: 'warning',
    detail: { declaresActive, triggerWired: capturerEvidence },
  });

  // (d) gates.log con actividad reciente cuando hubo pipelines (proxy de que
  // run-check / ground-truth se está usando — no bloqueante, info).
  const gatesLog = path.join(stateDirOf(HOME), 'gates.log');
  let gatesFresh = false;
  try { gatesFresh = Date.now() - fs.statSync(gatesLog).mtimeMs < 30 * DAY; } catch { /* nunca corrió */ }
  checks.push({
    name: 'gates.log con actividad <30 días (run-check en uso)',
    passed: gatesFresh,
    file: gatesLog,
    severity: 'info',
  });

  return { name: 'Learning Loop', checks };
}

// ============================================================
// Main audit
// ============================================================

function audit() {
  const categories = [
    checkAdvisorCoverage(),
    checkContextEfficiency(),
    checkQualityGates(),
    checkMemoryPersistence(),
    checkCatalogIntegrity(),
    checkSecurityGuardrails(),
    checkPipelineWiring(),
    checkLearningLoop(),
  ];

  for (const c of categories) {
    const total = c.checks.length;
    const passed = c.checks.filter(x => x.passed).length;
    c.score = total === 0 ? 0 : Math.round((passed / total) * 10);
    c.passed = passed;
    c.total = total;
  }

  const overall = categories.reduce((a, c) => a + c.score, 0);
  const maxOverall = categories.length * 10;

  // Top 3 acciones: failed checks ordenados por severity (critical > warning > info)
  const severityOrder = { critical: 0, warning: 1, info: 2 };
  const failed = categories.flatMap(c =>
    c.checks.filter(x => !x.passed).map(x => ({ ...x, category: c.name }))
  ).sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return {
    rubricVersion: '2026-06-09 (+Learning Loop)',
    overall,
    maxOverall,
    categories,
    topActions: failed.slice(0, 5),
  };
}

// ============================================================
// Render
// ============================================================

function render(result) {
  const lines = [];
  const pct = Math.round((result.overall / result.maxOverall) * 100);

  lines.push('');
  lines.push('═══════════════════════════════════════════════════════════════');
  lines.push('   TYCON Harness Audit Scorecard');
  lines.push('═══════════════════════════════════════════════════════════════');
  lines.push('');
  lines.push(`  Score total: ${result.overall}/${result.maxOverall} (${pct}%)`);
  lines.push(`  Rubric: ${result.rubricVersion}`);
  lines.push('');
  lines.push('───────────────────────────────────────────────────────────────');
  lines.push('  Score por categoría');
  lines.push('───────────────────────────────────────────────────────────────');
  lines.push('');
  for (const c of result.categories) {
    const bar = '█'.repeat(c.score) + '░'.repeat(10 - c.score);
    const flag = c.score >= 8 ? '✓' : c.score >= 5 ? '⚠' : '✗';
    lines.push(`  ${flag} ${c.name.padEnd(26)} ${c.score}/10  ${bar}  (${c.passed}/${c.total} checks)`);
  }
  lines.push('');

  if (VERBOSE) {
    lines.push('───────────────────────────────────────────────────────────────');
    lines.push('  Detalle por check');
    lines.push('───────────────────────────────────────────────────────────────');
    lines.push('');
    for (const c of result.categories) {
      lines.push(`  ${c.name}:`);
      for (const ch of c.checks) {
        const mark = ch.passed ? '✓' : '✗';
        lines.push(`    ${mark} [${ch.severity}] ${ch.name}`);
        if (ch.detail) lines.push(`        ${JSON.stringify(ch.detail)}`);
      }
      lines.push('');
    }
  }

  lines.push('───────────────────────────────────────────────────────────────');
  lines.push(`  Top ${Math.min(5, result.topActions.length)} acciones (failed checks por severity)`);
  lines.push('───────────────────────────────────────────────────────────────');
  lines.push('');
  if (result.topActions.length === 0) {
    lines.push('  ✓ Cero failed checks. Harness en estado óptimo.');
  } else {
    result.topActions.forEach((a, i) => {
      const sevTag = a.severity === 'critical' ? '🔴' : a.severity === 'warning' ? '🟡' : '⚪';
      lines.push(`  ${i + 1}. ${sevTag} [${a.category}] ${a.name}`);
      lines.push(`     Path: ${a.file}`);
      if (a.detail) lines.push(`     Detail: ${JSON.stringify(a.detail)}`);
      lines.push('');
    });
  }

  lines.push('───────────────────────────────────────────────────────────────');
  lines.push('  Notas');
  lines.push('───────────────────────────────────────────────────────────────');
  lines.push('');
  lines.push('  • Score por categoría: passed_checks / total_checks * 10');
  lines.push('  • Cada categoría pesa lo mismo (no hay weighting).');
  lines.push('  • Catalog Integrity invoca rules-distill.js — debe estar funcional.');
  lines.push('  • Context Efficiency usa heurística chars/4 + 500 tok/MCP tool.');
  lines.push('  • Este scorecard mide el lado CLAUDE; la paridad de instalación Claude↔Codex es `--parity`.');
  lines.push('  • Re-correr post-cambios: node scripts/lib/harness-audit.js');
  lines.push('  • Para ver cada check individualmente: --verbose');
  lines.push('');

  return lines.join('\n');
}

// ============================================================
// Main
// ============================================================

// Los helpers del pin del project name se exportan para que su test los ejerza sin correr
// el scorecard entero (que mide la máquina real y por eso no es determinístico). El guard
// `require.main` mantiene intacto el uso como CLI.
module.exports = { scanEngramRepos, pinDe, engramDirsWithMultipleProjects, engramUnexportedByRepo, engramChunksSinIndexar, CROSS_CUTTING_PROJECTS, checkAdvisorCoverage, checkPipelineWiring, checkLearningLoop };

if (require.main === module) {
  const result = audit();
  if (JSON_OUT) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(render(result));
  }
}
