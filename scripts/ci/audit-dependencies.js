#!/usr/bin/env node
'use strict';
/**
 * audit-dependencies.js — EL criterio del análisis de dependencias, en un solo lugar.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────
 * El análisis de dependencias está escrito COPIADO adentro de los 10 pipelines del equipo (5
 * formularios con `npm audit`, 5 backends con `dotnet list package --vulnerable`), y nada las
 * mantiene iguales. Divergen, y no de forma inofensiva: un paso que NO restaura las dependencias
 * antes de escanear no mira nada, el fallo se pierde en el `| tee` y el paso termina en VERDE,
 * aunque el repo tenga vulnerabilidades altas reales y su pipeline diga que está limpio.
 *
 * Y hay una segunda razón, que es la que trajo esta pieza: **el veredicto de este análisis puede
 * cambiar sin que cambie una línea de código**. Es el único de los tres controles de seguridad que
 * pregunta AFUERA (la base pública de avisos de GitHub); los otros dos —secretos y código— miran
 * sólo el repo, así que el mismo código da siempre el mismo resultado. Ejemplo: un pipeline de
 * formularios pasa en verde y, horas después, se publica un CVE sobre `browserslist`. Mismo
 * código, veredicto opuesto, y nadie se entera hasta el próximo PR.
 *
 * ── QUÉ HACE, Y QUÉ NO ──────────────────────────────────────────────────────────────────────────
 * Mide y REPORTA. **No decide si eso frena**: eso lo decide quien lo llama, que es lo que separa
 * al control del pull request (frena) del nocturno (avisa). Un mismo criterio, dos consecuencias.
 *
 * 🔴 **"No pude medir" NUNCA sale 0.** Un escaneo que no corrió no es un escaneo limpio — es
 * exactamente el agujero que dejó pasar vulnerabilidades en un producto. Sale 2 y lo dice, con el motivo.
 *
 * ── DEUDA DECLARADA ─────────────────────────────────────────────────────────────────────────────
 * Un repo puede declarar vulnerabilidades preexistentes en un `pending-vulnerabilities.json`
 * (el formato que ya usan los repos de formularios; también con su nombre de antes, ver legacy-files.js). Lo declarado no despierta a nadie; **lo que
 * NO está declarado cuenta igual**, y una declaración VENCIDA vuelve a contar todo como nuevo. La
 * declaración registra lo que ya estaba, con nombre y fecha, para que no se vuelva permanente en
 * silencio — no apaga el control.
 *
 * ── USO ─────────────────────────────────────────────────────────────────────────────────────────
 * pip: `pip-audit` sobre el archivo de requisitos fijado, sin instalar nada; pip-audit
 * no da la gravedad y cada vulnerabilidad cuenta como alta (ver `auditarPip`).
 * npm y nuget: una gravedad vacía o desconocida también cuenta como alta, con la misma marca (ver `gravedad`).
 *
 *   node audit-dependencies.js --repo <dir> --type npm|nuget|pip|vendored [--project <rel>]
 *                                [--declared <rel>] [--json] [--block]
 *   node audit-dependencies.js --help
 *
 * Exit: 0 = midió (haya o no hallazgos) · 1 = midió y hay altas/críticas no declaradas, SÓLO con
 *       `--block` · 2 = NO PUDO MEDIR (falta el lockfile, el restore falló, la salida es ilegible)
 *
 * Inyección para pruebas: TYCON_DEP_CMD (ruta a un comando que reemplaza a npm/dotnet/pip-audit).
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { resolveDebtFile, LegacyFilesError } = require('./legacy-files.js');
// Las variables renombradas a inglés: el nombre viejo sigue valiendo hasta el retiro. Sin la biblioteca al
// lado (una copia suelta de este archivo, como la semilla de las pruebas de la noche), paso directo con el nombre nuevo.
const { readEnv } = (() => {
  try { return require('../lib/legacy-names.js'); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') process.stderr.write(`⚠️  legacy-names.js no cargó (${e && e.message}): las variables viejas no se leen\n`); return { readEnv: (n) => process.env[n] }; }
})();
// Las opciones renombradas a inglés: los pipelines de los productos siguen pasando las viejas
// hasta el retiro. El traductor vive al lado (viaja en el artefacto arnes-ci); una copia suelta de este archivo sin él
// sólo entiende las nuevas.
const { aliasLegacyOptions, LegacyOptionsError } = (() => {
  try { return require('./legacy-options.js'); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') process.stderr.write(`⚠️  legacy-options.js no cargó (${e && e.message}): los nombres viejos de este guion no se traducen\n`); return { aliasLegacyOptions: (argv) => argv, LegacyOptionsError: Error }; }
})();

const WHERE = 'scripts/ci/audit-dependencies.js';
const SEVERIDADES_GRAVES = ['high', 'critical'];
const GESTOR = { npm: 'npm', nuget: 'nuget', pip: 'pip-audit', vendored: 'npm' };
const SEVERIDADES_CONOCIDAS = ['critical', 'high', 'moderate', 'low', 'info'];

/**
 * La gravedad de una vulnerabilidad de npm o nuget. Una vacía o que no es de las conocidas cuenta como ALTA, con la marca
 * `gravedad_sin_dato` y lo que vino en `gravedad_informada`, igual que pip: bajarla o descartarla sería callar lo que no
 * se sabe, y el repo saldría limpio sin aviso.
 */
function gravedad(sev) {
  const s = String(sev == null ? '' : sev).trim().toLowerCase();
  if (SEVERIDADES_CONOCIDAS.includes(s)) return { severidad: s };
  return { severidad: 'high', gravedad_sin_dato: true, gravedad_informada: sev == null ? '' : String(sev) };
}

// ── Interpretación de argumentos ───────────────────────────────────────────────────────────────

function parseArgs(argv0) {
  const a = { repo: null, tipo: null, proyecto: null, declaradas: null, json: false, frenar: false, help: false };
  let argv;
  try {
    argv = [...argv0.slice(0, 2), ...aliasLegacyOptions(argv0.slice(2), 'tipo:type proyecto:project declaradas:declared frenar:block', WHERE)];
  } catch (e) {
    if (e instanceof LegacyOptionsError) { a.error = e.message; return a; }
    throw e;
  }
  for (let i = 2; i < argv.length; i++) {
    const v = argv[i];
    if (v === '--repo') a.repo = argv[++i];
    else if (v === '--type') a.tipo = argv[++i];
    else if (v === '--project') a.proyecto = argv[++i];
    else if (v === '--declared') a.declaradas = argv[++i];
    else if (v === '--json') a.json = true;
    else if (v === '--block') a.frenar = true;
    else if (v === '--help' || v === '-h') a.help = true;
    else if (v.startsWith('--')) { a.error = `opción desconocida: ${v}`; }
  }
  return a;
}

const AYUDA = `audit-dependencies.js — el criterio del análisis de dependencias, en un solo lugar.

  --repo <dir>          raíz del repo a analizar (obligatorio)
  --type npm|nuget|pip|vendored
                        qué gestor de paquetes (obligatorio); vendored: las librerías copiadas en
                        el repo (vendor/<nombre>/VERSION.json), auditadas por su versión exacta
  --project <rel>       nuget: el .sln/.csproj a analizar (por defecto, el .sln de la raíz);
                        pip: el archivo de requisitos fijado (por defecto, requirements.txt)
  --declared <rel>      archivo de deuda declarada (por defecto pending-vulnerabilities.json)
  --json                emite el informe completo en JSON por stdout
  --block               sale 1 si hay altas/críticas NO declaradas (el modo del pull request)

Exit: 0 midió · 1 midió y frena · 2 NO PUDO MEDIR (nunca se confunde con "limpio")`;

// ── Deuda declarada ────────────────────────────────────────────────────────────────────────────

/**
 * Lee la declaración de deuda. Devuelve siempre un objeto con forma conocida.
 * 🔴 Un archivo presente pero ILEGIBLE no se trata como "sin declaración": se reporta como
 * ilegible y NO ampara a nadie. Dato malo es peor que dato ausente. Con el nombre nuevo y el de
 * antes de contenido distinto, `conflicto`: el informe sale «no pude medir».
 */
function leerDeclaracion(repo, rel, hoy) {
  // con el nombre nuevo o el de antes, también el que llega con --declared (el de los formularios, `../<archivo>`)
  const pedido = rel || 'pending-vulnerabilities.json';
  let nombre;
  let p;
  try {
    const r = resolveDebtFile(repo, pedido, 'scripts/ci/audit-dependencies.js');
    nombre = r.name;
    p = r.abs;
  } catch (e) {
    if (!(e instanceof LegacyFilesError)) throw e;
    return { existe: true, archivo: pedido, paquetes: {}, vence: null, vencida: true, ilegible: true, conflicto: true, error: e.message };
  }
  if (!fs.existsSync(p)) return { existe: false, archivo: nombre, paquetes: {}, vence: null, vencida: false, ilegible: false };
  let j;
  try { j = JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch (e) { return { existe: true, archivo: nombre, paquetes: {}, vence: null, vencida: true, ilegible: true, error: e.message }; }
  const vence = typeof j.revision === 'string' ? j.revision : null;
  // Sin fecha de vencimiento la declaración no vale: una deuda sin plazo es una deuda permanente.
  const vencida = !vence || vence < hoy;
  const paquetes = {};
  for (const item of Array.isArray(j.paquetes) ? j.paquetes : []) {
    if (item && typeof item.paquete === 'string') paquetes[item.paquete.toLowerCase()] = item;
  }
  return { existe: true, archivo: nombre, paquetes, vence, vencida, ilegible: false, motivo: j.motivo_general || null };
}

// ── Ejecución de la herramienta externa ────────────────────────────────────────────────────────

/** Espera bloqueante, sin dependencias: el guion es sincrónico de punta a punta. */
function esperar(ms) {
  if (!(ms > 0)) return;
  spawnSync(process.execPath, ['-e', `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms})`]);
}

/**
 * npm en Windows (@story-8.319, D4): `npm.cmd` no se corre sin `shell: true` (Node 18.20 y 20.12 en adelante salen con
 * EINVAL, el arreglo del CVE-2024-27980), y con `shell: true` los argumentos pasan por cmd. Se corre el `npm-cli.js`
 * que está al lado del primer `npm.cmd` del PATH, con el mismo Node: `{ cli }`, o `{ motivo }` si no está. Supuesto: la
 * instalación oficial de Node pone `npm.cmd` y `node_modules/npm` en la misma carpeta; con un atajo de otro gestor
 * (Volta, Scoop, nvm-windows) puede no estar, y entonces no mide y lo dice.
 */
function npmDeWindows({ env = process.env, existe = fs.existsSync, separador = ';' } = {}) {
  const ruta = env.PATH || env.Path || '';
  for (const dir of String(ruta).split(separador).map((d) => d.trim().replace(/^"|"$/g, '')).filter(Boolean)) {
    if (!existe(path.join(dir, 'npm.cmd'))) continue;
    const cli = path.join(dir, 'node_modules', 'npm', 'bin', 'npm-cli.js');
    return existe(cli) ? { cli } : { motivo: `hay npm.cmd en ${dir} pero no su npm-cli.js al lado (${cli}): puede ser el atajo de otro gestor de Node` };
  }
  return { motivo: 'no hay npm.cmd en el PATH' };
}

function correr(cmd, args, cwd, timeoutMs, { plataforma = process.platform, separador } = {}) {
  let real = process.env.TYCON_DEP_CMD || cmd;
  let argumentos = args;
  const opts = { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, TYCON_DEP_REAL: cmd } };
  if (timeoutMs > 0) opts.timeout = timeoutMs;
  if (cmd === 'npm' && !process.env.TYCON_DEP_CMD && plataforma === 'win32') {
    const n = npmDeWindows({ ...(separador ? { separador } : {}) });
    if (!n.cli) return { ok: false, motivo: `no se pudo ejecutar npm: ${n.motivo}`, salida: '' };
    real = process.execPath;
    argumentos = [n.cli, ...args];
  }
  const r = spawnSync(real, argumentos, opts);
  // 🔴 Un registro que NO CONTESTA se corta por tiempo. Si el registro de avisos se degrada, UNA
  // llamada puede tardar cientos de segundos. Sin tiempo de espera, el paso por formulario de un
  // producto del equipo (33 llamadas) se come 40 minutos contra un techo de 60 por trabajo, y el
  // trabajo muere sin veredicto.
  // Lo normal es ~1 segundo por formulario; el corte va treinta veces más arriba. Y lo que sale de
  // acá es "no pude medir" con su motivo — nunca un verde.
  if (r.error && (r.error.code === 'ETIMEDOUT' || r.signal)) {
    return { ok: false, motivo: `${cmd} no contestó en ${Math.round(timeoutMs / 1000)}s (el registro de avisos está lento o caído)` };
  }
  if (r.error) return { ok: false, motivo: `no se pudo ejecutar ${cmd}: ${r.error.message}`, salida: '' };
  return { ok: true, code: r.status, salida: (r.stdout || '') + (r.stderr || '') , stdout: r.stdout || '' };
}

// ── npm ────────────────────────────────────────────────────────────────────────────────────────

/**
 * `npm audit --json` contra el lockfile. No hace falta instalar nada: npm resuelve el árbol desde
 * `package-lock.json`. Sin lockfile NO se puede medir — y eso se dice, no se calla.
 *
 * 🔴 El exit code de `npm audit` es 1 cuando ENCUENTRA algo, no cuando falla. Usarlo como señal de
 * error es el error clásico: convierte "hay vulnerabilidades" en "el escaneo se rompió", o al revés.
 * Lo único que decide acá es si el JSON se pudo leer.
 */
function auditarNpm(repo) {
  if (!fs.existsSync(path.join(repo, 'package-lock.json'))) {
    return { medido: false, motivo: 'no hay package-lock.json: npm audit no puede resolver el árbol de dependencias' };
  }
  // 🔴 SE REINTENTA ANTE UN TROPIEZO DEL REGISTRO. Este análisis es el único de los tres controles
  // de seguridad que pregunta AFUERA, y afuera se cae. Sin reintento, un tropiezo de red rechaza un
  // pull request sano con "npm audit reportó un error" mientras otro repo pasa un minuto después
  // con el mismo guion. El resto del arnés ya reintenta ante lo transitorio —las imágenes de
  // análisis, el ingreso al host—.
  //
  // 🔴 El reintento acorta la ventana del tropiezo; NO convierte un "no pude medir" en un verde:
  // si tras los intentos sigue sin contestar, se devuelve no-medido igual que antes.
  // 🔴 EL REINTENTO TIENE PRESUPUESTO. Este guion se llama UNA vez por la raíz pero 33 veces en el
  // bucle por formulario de un repo de formularios: con el registro caído, 3 intentos con esperas por cada uno
  // convierten un paso de 36 segundos en media hora, contra un techo de 60 minutos por trabajo.
  // Un reintento tiene que ayudar con un tropiezo,
  // no amplificar una caída: pasado el presupuesto se deja de insistir y se dice no-medido.
  const INTENTOS = Number(readEnv('TYCON_DEP_ATTEMPTS', { where: WHERE }) || 3);
  const PRESUPUESTO = Number(readEnv('TYCON_DEP_BUDGET_MS', { where: WHERE }) || 20000);
  const arranque = Date.now();
  let j = null, ultimo = null;
  for (let i = 1; i <= INTENTOS; i++) {
    if (i > 1 && Date.now() - arranque > PRESUPUESTO) {
      ultimo = `${ultimo} — se dejó de insistir a los ${Math.round((Date.now() - arranque) / 1000)}s (presupuesto ${Math.round(PRESUPUESTO / 1000)}s)`;
      break;
    }
    const r = correr('npm', ['audit', '--json'], repo, Number(process.env.TYCON_DEP_TIMEOUT_MS || 30000));
    if (!r.ok) { ultimo = r.motivo; }
    else {
      let parsed = null;
      try { parsed = JSON.parse(r.stdout); }
      catch (e) { ultimo = `la salida de npm audit no es JSON legible (${e.message})`; }
      if (parsed) {
        if (!parsed.error) { j = parsed; break; }
        ultimo = `npm audit reportó un error: ${parsed.error.summary || parsed.error.code || 'sin detalle'}`;
      }
    }
    if (i < INTENTOS) {
      const espera = Math.min(Number(readEnv('TYCON_DEP_WAIT_MS', { where: WHERE }) || 3000) * i,
                              Math.max(0, PRESUPUESTO - (Date.now() - arranque)));
      esperar(espera);
      console.error(`[auditar] el registro de avisos no contestó (intento ${i}/${INTENTOS}): ${ultimo}`);
    }
  }
  if (!j) return { medido: false, motivo: `${ultimo} — tras ${INTENTOS} intento(s)` };

  const hallazgos = [];
  let sinDato = 0;
  for (const [nombre, v] of Object.entries(j.vulnerabilities || {})) {
    const g = gravedad(v.severity);
    if (g.gravedad_sin_dato) sinDato++;
    const advisories = [];
    for (const via of Array.isArray(v.via) ? v.via : []) {
      if (via && typeof via === 'object' && via.url) advisories.push(String(via.url));
    }
    hallazgos.push({ paquete: nombre, ...g, advisories: [...new Set(advisories)].sort(), directa: !!v.isDirect });
  }
  const m = (j.metadata && j.metadata.vulnerabilities) || {};
  return {
    medido: true,
    hallazgos: hallazgos.sort((a, b) => a.paquete.localeCompare(b.paquete)),
    // las de gravedad sin dato no están en el resumen de npm: se suman a las altas, que es como cuentan
    resumen: { critical: m.critical || 0, high: (m.high || 0) + sinDato, moderate: m.moderate || 0, low: m.low || 0 },
  };
}

// `--project` viene de la configuración: una ruta absoluta o con `..` que sale del repo no se mide.
function dentroDelRepo(repo, rel) {
  const r = path.relative(path.resolve(repo), path.resolve(repo, rel));
  return r !== '' && !r.startsWith('..') && !path.isAbsolute(r);
}

// ── NuGet ──────────────────────────────────────────────────────────────────────────────────────

function proyectoNuget(repo, explicito) {
  if (explicito) return explicito;
  const sln = fs.readdirSync(repo).filter((f) => f.endsWith('.sln')).sort();
  return sln.length ? sln[0] : null;
}

// Las carpetas que no son código del repo: lo restaurado, lo compilado y la historia de git.
// `packages` sólo es la carpeta de lo restaurado al lado de un .sln: más adentro puede ser un proyecto.
// Las carpetas de las herramientas de los asistentes (skills, enlaces a la máquina de alguien) nunca son un proyecto: la
// de Claude Code (su nombre lo da tycon-home.js), `.codex` y `.cursor`.
const NO_SON_PROYECTO = new Set(['.git', 'node_modules', 'bin', 'obj', '.codex', '.cursor']);
try { NO_SON_PROYECTO.add(path.basename(require('../setup/harness/tycon-home.js').claudeDir(path.sep))); } catch (_) { /* una copia suelta sin el arnés al lado */ }

/**
 * Los `packages.config` del repo (rutas relativas, ordenadas) y lo que no se pudo mirar: una carpeta ilegible o un
 * enlace que sale del repo. Un proyecto que declara sus paquetes así (el formato de .NET Framework) no aparece en
 * `dotnet list package --vulnerable`: la lista sale vacía, y vacía no es limpia. Por eso lo que no se miró tampoco
 * cuenta como «no hay».
 */
function packagesConfigDe(repo) {
  const raiz = fs.realpathSync(repo);
  const viejos = [];
  const sinMirar = [];
  const pendientes = [''];
  while (pendientes.length) {
    const rel = pendientes.pop();
    let es;
    try { es = fs.readdirSync(path.join(repo, rel), { withFileTypes: true }); } catch (e) { sinMirar.push(`${rel || '.'} (${e.code || 'ilegible'})`); continue; }
    const conSln = es.some((e) => e.name.toLowerCase().endsWith('.sln'));
    for (const e of es) {
      // con `/` en cualquier sistema: el motivo nombra los archivos como los nombra git
      const ruta = path.posix.join(rel, e.name);
      const nombre = e.name.toLowerCase();
      let dir = e.isDirectory(), archivo = e.isFile();
      if (e.isSymbolicLink()) {
        // un enlace adentro del repo apunta a algo que el recorrido ya mira; uno que sale, no se mira
        let real = null;
        try { real = fs.realpathSync(path.join(repo, ruta)); } catch (_) { real = null; }
        if (real === null) { sinMirar.push(`${ruta} (enlace roto)`); continue; }
        const r = path.relative(raiz, real);
        if (r === '..' || r.startsWith(`..${path.sep}`) || path.isAbsolute(r)) { sinMirar.push(`${ruta} (enlace fuera del repo)`); continue; }
        dir = false;
        try { archivo = fs.statSync(real).isFile(); } catch (_) { archivo = false; }
      }
      if (dir && !NO_SON_PROYECTO.has(nombre) && !(conSln && nombre === 'packages')) pendientes.push(ruta);
      else if (archivo && nombre === 'packages.config') viejos.push(ruta);
    }
  }
  return { viejos: viejos.sort(), sinMirar: sinMirar.sort() };
}

/**
 * `dotnet restore` y DESPUÉS `dotnet list package --vulnerable`.
 *
 * 🔴 El restore no es opcional ni un detalle de rendimiento: sin el assets file, `dotnet list
 * --vulnerable` sale 1 con "No assets file was found" y NO MIRA NADA. Ése es literalmente el
 * agujero de un paso que escanea sin restaurar: el 1 se pierde en un `| tee` y el paso sale verde.
 * Acá el restore es un paso propio y su fallo es "no pude medir", nunca "limpio".
 */
function auditarNuget(repo, proyectoRel) {
  const proy = proyectoNuget(repo, proyectoRel);
  if (!proy) return { medido: false, motivo: 'no se encontró un .sln en la raíz y no se indicó --project' };
  if (!dentroDelRepo(repo, proy)) return { medido: false, motivo: `--project ${proy} sale de la carpeta del repo: sólo se mide un proyecto del repo` };
  if (!fs.existsSync(path.join(repo, proy))) return { medido: false, motivo: `no existe el proyecto ${proy}` };
  const { viejos, sinMirar } = packagesConfigDe(repo);
  // los nombres de carpeta son datos del repo: un carácter de control no llega al informe
  const muestra = (l) => l.slice(0, 3).map((r) => r.replace(/[\u0000-\u001f\u007f]/g, '?')).join(', ') + (l.length > 3 ? ` y ${l.length - 3} más` : '');
  if (viejos.length) return { medido: false, motivo: `packages.config: ${viejos.length} proyecto(s) declaran sus paquetes con packages.config (${muestra(viejos)}), y dotnet list package --vulnerable no los ve` };
  if (sinMirar.length) return { medido: false, motivo: `no pude mirar si hay packages.config en ${muestra(sinMirar)}: dotnet list package --vulnerable no vería esos proyectos` };

  const rest = correr('dotnet', ['restore', proy, '--nologo'], repo);
  if (!rest.ok) return { medido: false, motivo: rest.motivo };
  if (rest.code !== 0) {
    const pista = (rest.salida || '').split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300);
    return { medido: false, motivo: `el restore falló (exit ${rest.code}) — sin él el análisis no ve nada: ${pista}` };
  }

  const r = correr('dotnet', ['list', proy, 'package', '--vulnerable', '--include-transitive', '--format', 'json'], repo);
  if (!r.ok) return { medido: false, motivo: r.motivo };
  if (r.code !== 0) {
    const pista = (r.salida || '').split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300);
    return { medido: false, motivo: `dotnet list package --vulnerable falló (exit ${r.code}): ${pista}` };
  }
  let j;
  try { j = JSON.parse(r.stdout); }
  catch (e) { return { medido: false, motivo: `la salida de dotnet list no es JSON legible (${e.message})` }; }

  // Un paquete puede aparecer en varios proyectos y marcos: se agrupa por paquete, quedándose con
  // la severidad más grave. Contarlo tres veces sería inflar el ruido con el mismo hecho.
  const porPaquete = new Map();
  const orden = { critical: 4, high: 3, moderate: 2, low: 1 };
  for (const proyecto of j.projects || []) {
    for (const fw of proyecto.frameworks || []) {
      for (const grupo of ['topLevelPackages', 'transitivePackages']) {
        for (const pkg of fw[grupo] || []) {
          for (const vul of pkg.vulnerabilities || []) {
            const g = gravedad(vul.severity);
            const sev = g.severidad;
            const clave = pkg.id;
            const prev = porPaquete.get(clave);
            const adv = vul.advisoryurl ? [String(vul.advisoryurl)] : [];
            if (!prev) {
              porPaquete.set(clave, { paquete: clave, ...g, advisories: adv, directa: grupo === 'topLevelPackages' });
            } else {
              // la más grave gana; con empate, una informada gana a la de gravedad sin dato
              if ((orden[sev] || 0) > (orden[prev.severidad] || 0) || ((orden[sev] || 0) === (orden[prev.severidad] || 0) && prev.gravedad_sin_dato && !g.gravedad_sin_dato)) {
                prev.severidad = sev;
                delete prev.gravedad_sin_dato; delete prev.gravedad_informada;
                if (g.gravedad_sin_dato) Object.assign(prev, g);
              }
              prev.advisories = [...new Set([...prev.advisories, ...adv])].sort();
              prev.directa = prev.directa || grupo === 'topLevelPackages';
            }
          }
        }
      }
    }
  }
  const hallazgos = [...porPaquete.values()].sort((a, b) => a.paquete.localeCompare(b.paquete));
  const resumen = { critical: 0, high: 0, moderate: 0, low: 0 };
  for (const h of hallazgos) if (resumen[h.severidad] !== undefined) resumen[h.severidad]++;
  return { medido: true, hallazgos, resumen, proyecto: proy };
}

// ── pip ────────────────────────────────────────────────────────────────────────────────────────

/**
 * `pip-audit -r <archivo> --no-deps --disable-pip --format json` contra el archivo de requisitos
 * fijado (`requirements.txt`, o el de `--project`). Como `npm audit` contra el lockfile: no instala
 * nada ni resuelve dependencias. Un requisito sin fijar pip-audit lo rechaza, y eso es «no medido».
 *
 * 🔴 Igual que npm, el exit code no decide: pip-audit sale 1 tanto si encuentra algo como si falla.
 * Decide si el JSON se pudo leer y trae la lista de dependencias.
 *
 * 🔴 pip-audit no informa la gravedad. Cada vulnerabilidad cuenta como ALTA y el hallazgo lo dice
 * (`gravedad_sin_dato`): bajarla a moderada sería callar lo que no se sabe. Si el ruido molesta, la
 * gravedad se le puede pedir a OSV por aviso.
 */
function auditarPip(repo, archivoRel) {
  const archivo = archivoRel || 'requirements.txt';
  if (!dentroDelRepo(repo, archivo)) return { medido: false, motivo: `--project ${archivo} sale de la carpeta del repo: sólo se mide un archivo del repo` };
  if (!fs.existsSync(path.join(repo, archivo))) {
    return { medido: false, motivo: `no hay ${archivo}: pip-audit mide el archivo de requisitos fijado (declaralo con --project si tiene otro nombre)` };
  }
  const r = correr('pip-audit', ['-r', archivo, '--no-deps', '--disable-pip', '--format', 'json'], repo, Number(process.env.TYCON_DEP_TIMEOUT_MS || 30000));
  if (!r.ok) return { medido: false, motivo: r.motivo };
  let j;
  try { j = JSON.parse(r.stdout); } catch (e) {
    const pista = (r.salida || '').split('\n').filter(Boolean).slice(-3).join(' | ').slice(0, 300);
    return { medido: false, motivo: `pip-audit no devolvió un JSON legible (exit ${r.code}): ${pista || e.message}` };
  }
  if (!j || !Array.isArray(j.dependencies)) return { medido: false, motivo: 'la salida de pip-audit no trae la lista de dependencias' };
  // Un paquete que pip-audit no pudo revisar viene con `skip_reason` y sin vulnerabilidades: contarlo como limpio sería
  // dar por medido lo que no se miró.
  const salteados = j.dependencies.filter((d) => d && d.skip_reason);
  if (salteados.length) {
    return { medido: false, motivo: `pip-audit no pudo revisar ${salteados.length} paquete(s): ${salteados.slice(0, 5).map((d) => `${d.name} (${String(d.skip_reason).slice(0, 120)})`).join('; ')}` };
  }
  // Una entrada con otra forma (sin nombre, o sin la lista de vulnerabilidades) tampoco se da por limpia.
  // Y una vulnerabilidad sin identificador quedaría «sin aviso propio», amparada por el nombre del paquete.
  const raras = j.dependencies.filter((d) => !d || typeof d.name !== 'string' || !d.name || !Array.isArray(d.vulns)
    || d.vulns.some((v) => !v || typeof v.id !== 'string' || !v.id.trim()));
  if (raras.length) return { medido: false, motivo: `la salida de pip-audit trae ${raras.length} entrada(s) sin nombre, sin la lista de vulnerabilidades o con una vulnerabilidad sin identificador` };
  // Un archivo sin paquetes (`dependencies: []`) sí está medido: no hay nada que revisar.
  const hallazgos = [];
  for (const dep of j.dependencies) {
    const vulns = dep.vulns;
    if (!vulns.length) continue;
    const advisories = [...new Set(vulns.map((v) => String((v && v.id) || '')).filter(Boolean))].sort();
    hallazgos.push({ paquete: String(dep.name), severidad: 'high', gravedad_sin_dato: true, advisories, directa: false });
  }
  hallazgos.sort((a, b) => a.paquete.localeCompare(b.paquete));
  return { medido: true, hallazgos, resumen: { critical: 0, high: hallazgos.length, moderate: 0, low: 0 }, proyecto: archivo };
}

// La ruta de una copia desde la raíz del repo, con `/` en cualquier sistema: así la nombra git, y así la dice el motivo.
const enElRepo = (repo, p) => path.relative(repo, p).split(path.sep).join('/');

// Las copias de librerías que un repo trae adentro (el arnés copia `ws` en scripts/tools/office/vendor/): cada una con
// su `VERSION.json` (nombre y versión exacta). No tienen package-lock: se arma uno en una carpeta temporal con esas
// versiones exactas y se le corre el mismo `npm audit` de siempre. Sin copias, o sin poder resolverlas en el registro,
// no se midió: nunca «limpio».
// Cada carpeta de una carpeta `vendor/` es una copia: `archivos`, sus VERSION.json; `sinVersion`, las que no lo traen
// (una copia sin nombre ni versión no se puede auditar, y no se saltea callada); `enlaces`, una copia o una carpeta
// `vendor/` que es un enlace (no se sigue: puede apuntar fuera del repo, y tampoco se saltea callada).
function copiasDe(repo) {
  const archivos = [];
  const sinVersion = [];
  const enlaces = [];
  const recorrer = (dir) => {
    let entradas;
    try { entradas = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
    for (const e of entradas) {
      // las copias de juguete de las pruebas no viajan como código del repo
      if (e.name === '.git' || e.name === 'node_modules' || e.name === 'fixtures') continue;
      const p = path.join(dir, e.name);
      if (e.name === 'vendor' && e.isSymbolicLink()) { enlaces.push(enElRepo(repo, p)); continue; }
      if (!e.isDirectory()) continue;
      if (e.name !== 'vendor') { recorrer(p); continue; }
      for (const c of fs.readdirSync(p, { withFileTypes: true })) {
        if (c.isSymbolicLink()) { enlaces.push(enElRepo(repo, path.join(p, c.name))); continue; }
        if (!c.isDirectory()) continue;
        const v = path.join(p, c.name, 'VERSION.json');
        if (fs.existsSync(v)) archivos.push(v); else sinVersion.push(enElRepo(repo, path.join(p, c.name)));
      }
    }
  };
  recorrer(repo);
  return { archivos: archivos.sort(), sinVersion: sinVersion.sort(), enlaces: enlaces.sort() };
}

// una versión exacta, como la publica npm: sin rangos, sin espacios ni otra cosa después
const VERSION_EXACTA = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

function auditarCopias(repo) {
  const { archivos, sinVersion, enlaces } = copiasDe(repo);
  if (enlaces.length) return { medido: false, motivo: `copias que son un enlace, no se siguen: ${enlaces.join(', ')}` };
  if (sinVersion.length) return { medido: false, motivo: `copias sin VERSION.json (nombre y versión exacta): ${sinVersion.join(', ')}` };
  if (!archivos.length) return { medido: false, motivo: 'no hay copias de librerías (vendor/<nombre>/VERSION.json) en el repo' };
  // sin prototipo: un nombre como `constructor` no choca con lo que trae un objeto
  const versiones = Object.create(null);
  const noAplica = [];
  for (const a of archivos) {
    const rel = enElRepo(repo, a);
    let v;
    try { v = JSON.parse(fs.readFileSync(a, 'utf8')); } catch (e) { return { medido: false, motivo: `${rel} no se lee (${e.message})` }; }
    // una copia que no es código de npm (un esquema, un dato) lo declara con su motivo: se nombra, no se audita
    if (v && v.audit && v.audit.applies === false) {
      if (typeof v.audit.reason !== 'string' || !v.audit.reason.trim()) return { medido: false, motivo: `${rel} dice que la auditoría no aplica sin decir por qué` };
      noAplica.push(`${v.name || rel}: ${v.audit.reason}`);
      continue;
    }
    if (!v || typeof v.name !== 'string' || !v.name || typeof v.version !== 'string' || !VERSION_EXACTA.test(v.version)) {
      return { medido: false, motivo: `${rel} no trae nombre y versión exacta` };
    }
    if (versiones[v.name] && versiones[v.name] !== v.version) return { medido: false, motivo: `dos copias de ${v.name} con versiones distintas (${versiones[v.name]} y ${v.version})` };
    versiones[v.name] = v.version;
  }
  if (!Object.keys(versiones).length) return { medido: false, motivo: `ninguna copia es de npm: ${noAplica.join(' · ')}` };
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'copias-'));
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'copias', private: true, dependencies: versiones }, null, 2));
    const r = correr('npm', ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund'], dir, Number(process.env.TYCON_DEP_TIMEOUT_MS || 30000));
    if (!r.ok) return { medido: false, motivo: `no pude resolver las copias en el registro de npm: ${r.motivo}` };
    if (r.code !== 0 || !fs.existsSync(path.join(dir, 'package-lock.json'))) {
      return { medido: false, motivo: `no pude resolver las copias en el registro de npm (npm install salió ${r.code}): ${String(r.salida || '').trim().split('\n').pop()}` };
    }
    const bruto = auditarNpm(dir);
    if (!bruto.medido) return bruto;
    return { ...bruto, copias: Object.entries(versiones).map(([nombre, version]) => `${nombre}@${version}`), ...(noAplica.length ? { copias_sin_auditar: noAplica } : {}) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ── El informe ─────────────────────────────────────────────────────────────────────────────────

function auditar({ repo, tipo, proyecto, declaradas, hoy }) {
  const base = { repo, tipo, medido: false, motivo_no_medido: null, hallazgos: [], no_declaradas: [], resumen: { critical: 0, high: 0, moderate: 0, low: 0 } };
  if (!fs.existsSync(repo)) return { ...base, motivo_no_medido: `no existe el repo ${repo}` };

  const bruto = tipo === 'npm' ? auditarNpm(repo) : tipo === 'vendored' ? auditarCopias(repo) : tipo === 'pip' ? auditarPip(repo, proyecto) : auditarNuget(repo, proyecto);
  if (!bruto.medido) return { ...base, motivo_no_medido: bruto.motivo };

  const decl = leerDeclaracion(repo, declaradas, hoy);
  if (decl.conflicto) return { ...base, motivo_no_medido: decl.error };
  const hallazgos = bruto.hallazgos.map((h) => {
    const d = decl.paquetes[h.paquete.toLowerCase()];
    // Una declaración vencida (o ilegible, o sin fecha) NO ampara: vuelve a contar como nuevo.
    //
    // 🔴 LA AMNISTÍA ES POR (PAQUETE, AVISO), NO POR NOMBRE DE PAQUETE.
    //
    // Amparar por el nombre ampararía el paquete entero, en todo el repo y para todo aviso futuro:
    // un formulario nuevo que agregara un paquete ya declarado pasaría el control sin que nadie lo
    // mirara; un aviso NUEVO sobre un paquete declarado no despertaría a nadie hasta la fecha de
    // revisión; y un paquete declarado como alto que pasara a crítico seguiría amparado. Eso
    // contradice lo que la revisión nocturna promete: "lo declarado no despierta y lo vencido
    // vuelve a contar".
    //
    // Por eso la entrada tiene que nombrar los avisos concretos que ampara (campo `advisories`), y
    // sólo ampara al hallazgo si TODOS sus avisos están entre ellos. Un aviso nuevo cae afuera y
    // frena, que es exactamente lo que se quiere.
    //
    // Una entrada SIN `advisories` no ampara nada. Es a propósito: una entrada sin avisos es una
    // declaración a medias, y una declaración a medias es la puerta por la que volvería el problema.
    // 🔴 Los dos lados se comparan NORMALIZADOS. El análisis informa la dirección completa del
    // aviso (https://github.com/advisories/GHSA-…) y la declaración anota sólo el identificador:
    // comparados en crudo NO coinciden nunca, y el resultado sería "nada está amparado" — un rojo
    // masivo que se leería como "el control se volvió loco". Se compara por el identificador.
    const idAviso = (x) => String(x).trim().replace(/\/+$/, '').split('/').pop().toLowerCase();
    const avisosDeclarados = d && Array.isArray(d.advisories)
      ? new Set(d.advisories.map(idAviso).filter(Boolean))
      : null;
    const avisosDelHallazgo = Array.isArray(h.advisories) ? h.advisories.map(idAviso).filter(Boolean) : [];
    // 🔴 SI EL ANÁLISIS NO DA UN AVISO, NO SE LE PUEDE EXIGIR UNO. Un paquete vulnerable *a través
    // de otro* no tiene aviso propio: npm lo reporta sin identificador. Exigirle uno lo volvería
    // IMPOSIBLE de declarar — quedaría en rojo para siempre, y un control que no se puede satisfacer
    // se apaga. En ese caso, y sólo en ese, la declaración ampara por nombre y el informe lo dice.
    // Donde SÍ hay aviso —la enorme mayoría— rige la regla apretada.
    const sinAvisoPropio = avisosDelHallazgo.length === 0;
    const todosAmparados = !!avisosDeclarados
      && (sinAvisoPropio || avisosDelHallazgo.every((x) => avisosDeclarados.has(x)));
    const amparada = !!d && !decl.vencida && todosAmparados;
    const porQueNo = !d ? null
      : decl.vencida ? 'la declaración venció'
      : !avisosDeclarados ? 'la declaración no dice QUÉ avisos ampara (campo advisories)'
      : todosAmparados ? null
      : `hay aviso(s) que la declaración no ampara: ${avisosDelHallazgo.filter((x) => !avisosDeclarados.has(x)).join(', ')}`;
    return { ...h, declarada: amparada, no_amparada_porque: amparada ? null : porQueNo, declaracion: amparada ? { motivo: d.origen || d.motivo || null, viaja_al_navegador: d.viaja_al_navegador, advisories: [...avisosDeclarados], amparada_por_nombre: sinAvisoPropio || undefined } : null };
  });
  const no_declaradas = hallazgos.filter((h) => SEVERIDADES_GRAVES.includes(h.severidad) && !h.declarada).map((h) => h.paquete);

  return {
    ...base,
    medido: true,
    proyecto: bruto.proyecto || null,
    ...(bruto.copias ? { copias: bruto.copias } : {}),
    ...(bruto.copias_sin_auditar ? { copias_sin_auditar: bruto.copias_sin_auditar } : {}),
    hallazgos,
    resumen: bruto.resumen,
    no_declaradas,
    declaracion: { existe: decl.existe, archivo: decl.archivo, vence: decl.vence, vencida: decl.vencida, ilegible: decl.ilegible, paquetes: Object.keys(decl.paquetes).length },
  };
}

// ── Presentación ───────────────────────────────────────────────────────────────────────────────

function imprimirHumano(inf) {
  if (!inf.medido) {
    console.log(`🚧 NO MEDIDO — ${inf.repo} (${inf.tipo}): ${inf.motivo_no_medido}`);
    console.log('   No medido y limpio son cosas distintas. Esto no es un veredicto.');
    return;
  }
  const r = inf.resumen;
  console.log(`${inf.repo} (${inf.tipo}) — crít ${r.critical} · alta ${r.high} · mod ${r.moderate} · baja ${r.low}`);
  if (inf.copias) console.log(`   copias auditadas: ${inf.copias.join(', ')}`);
  for (const c of inf.copias_sin_auditar || []) console.log(`   sin auditar, a propósito: ${c}`);
  if (inf.declaracion.ilegible) console.log(`   ⚠️ ${inf.declaracion.archivo} está presente pero ILEGIBLE: no ampara a nadie.`);
  else if (inf.declaracion.existe && inf.declaracion.vencida) console.log(`   ⚠️ la deuda declarada venció el ${inf.declaracion.vence || '<sin fecha>'}: todo vuelve a contar como nuevo.`);
  else if (inf.declaracion.existe) console.log(`   ${inf.declaracion.paquetes} declarada(s) como deuda hasta el ${inf.declaracion.vence}.`);
  for (const h of inf.hallazgos.filter((x) => SEVERIDADES_GRAVES.includes(x.severidad))) {
    console.log(`   ${h.declarada ? '·' : '🔴'} ${h.paquete} [${h.severidad}${h.gravedad_sin_dato ? `, gravedad sin dato: ${GESTOR[inf.tipo] || inf.tipo} no la informa` : ''}]${h.declarada ? ' (declarada)' : ''} ${h.advisories[0] || ''}`);
  }
  if (inf.no_declaradas.length) console.log(`   NO declaradas: ${inf.no_declaradas.join(', ')}`);
}

function main() {
  const a = parseArgs(process.argv);
  if (a.help) { console.log(AYUDA); return 0; }
  if (a.error) { console.error(`error: ${a.error}\n\n${AYUDA}`); return 2; }
  if (!a.repo || !a.tipo) { console.error(`error: faltan --repo y/o --type\n\n${AYUDA}`); return 2; }
  if (!['npm', 'nuget', 'pip', 'vendored'].includes(a.tipo)) { console.error(`error: --type tiene que ser npm, nuget, pip o vendored\n\n${AYUDA}`); return 2; }

  const hoy = readEnv('TYCON_DEP_TODAY', { where: WHERE }) || new Date().toISOString().slice(0, 10);
  const inf = auditar({ repo: path.resolve(a.repo), tipo: a.tipo, proyecto: a.proyecto, declaradas: a.declaradas, hoy });

  if (a.json) console.log(JSON.stringify(inf, null, 2));
  else imprimirHumano(inf);

  if (!inf.medido) return 2;                                   // no pude medir ≠ limpio
  if (a.frenar && inf.no_declaradas.length) return 1;          // el modo del pull request
  return 0;
}

// 🔴 `process.exitCode`, NO `process.exit()`. Cuando la salida va a una tubería
// —y ahí va siempre: el nocturno invoca este guión con spawnSync y le parsea el JSON— las
// escrituras de Node son ASINCRÓNICAS, y `process.exit()` mata el proceso con parte del
// informe todavía sin escribir: un informe de más de 8 KB llega CORTADO, el JSON no parsea y
// el repo sale «no devolvió JSON legible (exit 0)», o sea NO MEDIDO, con un motivo que no
// nombra la causa real. Con `exitCode` el proceso termina solo cuando terminó de escribir.
if (require.main === module) process.exitCode = main();
module.exports = { auditar, leerDeclaracion, parseArgs, SEVERIDADES_GRAVES, correr, npmDeWindows, packagesConfigDe };
