#!/usr/bin/env node
/**
 * engram-upgrade.js — cambia engram de versión en esta máquina sin perder memoria, y vuelve atrás si hace falta.
 *
 * Qué hace, en este orden (para en el primer problema, antes de tocar nada que no se pueda volver):
 *   1. Mira que se pueda: engram y `sqlite3` instalados, la base en su lugar, ningún proceso de engram andando (una
 *      sesión de Claude Code o de Codex abierta tiene el suyo; con `--stop-server` los cierra).
 *   2. Cuenta la memoria: observaciones vivas, sesiones y proyectos.
 *   3. Dice qué parte ya está a salvo en los `.engram/` de los repos y qué parte vive sólo en esta máquina.
 *   4. Respalda en `<carpeta del estado>/engram-backups/<fecha>-<versión>/`, donde ninguna actualización de engram,
 *      de Homebrew ni de Claude Code escribe: la base (con `.backup` de sqlite3, la forma segura aunque haya diario),
 *      el ejecutable, el plugin de Claude Code y la sección de Codex. Comprueba la copia: si no da los mismos números o
 *      no pasa el chequeo de integridad, no instala.
 *   5. Instala EL NÚMERO EXACTO, según cómo está instalado hoy: Homebrew, `go install` o el archivo publicado (con su
 *      huella de `checksums.txt`). A Homebrew se le pregunta antes qué número trae su fórmula: si no es el pedido, o pide
 *      `brew trust`, no se fuerza y se pasa al archivo publicado en `~/.local/bin` (que tiene que ganar en el PATH).
 *   6. Abre la base con la versión nueva (ahí se migra) y vuelve a contar. Si cualquiera de los tres números baja,
 *      lo dice en rojo, sale 3 y muestra cómo volver.
 *
 * Por qué. La memoria que no está en ningún repo vive sólo en la base de cada máquina: si una actualización la rompe,
 * no hay de dónde sacarla. La regla del equipo es que no se pierde nada en ninguna máquina, y que nadie dependa de
 * acordarse del respaldo: lo hace este guion. El chequeo del arranque (check-engram-version.sh y .ps1) no actualiza por
 * su cuenta: da este comando, porque al arrancar una sesión su servidor de engram está levantando y no se migra la base
 * con alguien escribiéndola.
 *
 * Uso (corre igual en Mac, Linux y Windows):
 *   node scripts/setup/engram-upgrade.js --to 3.7.0            actualiza (sin --to: el número de `engram-version`)
 *   node scripts/setup/engram-upgrade.js --status              sólo mira: cuenta, qué está a salvo, qué haría
 *   node scripts/setup/engram-upgrade.js --restore [carpeta]   vuelve al respaldo. Sin carpeta, el último, y sólo si es el de la
 *                                                              actualización que dejó la versión instalada y la base no
 *                                                              tiene memoria que él no tenga (si no, se niega y da la carpeta)
 *   node scripts/setup/engram-upgrade.js --acknowledge                 da por revisada la alarma de una actualización que
 *                                                              perdió memoria (ver abajo)
 *   --stop-server   cierra los procesos de engram que encuentre (las sesiones que los usan pierden la memoria hasta
 *                   reiniciarlas)
 * La alarma. Si la memoria contada baja, o la versión nueva no puede abrir la base, queda `engram-upgrade-alarm.json`
 * en la carpeta del estado: el chequeo del arranque (check-engram-version) la muestra en CADA sesión hasta que se vuelve
 * con --restore o una persona la da por revisada con --acknowledge.
 * Salida: 0 bien · 1 no se pudo (no se perdió nada; dice dónde quedó) · 2 opción mal escrita o configuración rota ·
 *         3 la memoria contada después es MENOS que antes (o la vuelta atrás no da los números del respaldo).
 *
 * Variables: ENGRAM_DATA_DIR (la carpeta de la base, como la lee engram) · TYCON_ENGRAM_RELEASES_URL (de dónde se bajan
 * los archivos publicados; para un espejo o para las pruebas: la huella se lee del mismo lugar, así que sólo se acepta
 * https, o http a esta misma máquina).
 */

'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOME = os.homedir();
const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';
const DATA_DIR = (process.env.ENGRAM_DATA_DIR || '').trim() || path.join(HOME, '.engram');
const DB = path.join(DATA_DIR, 'engram.db');
// Dónde vive engram: el paquete de Go que declara check-engram-version.sh (`GOPKG="<host>/<dueño>/engram/cmd/engram"`),
// que es el lugar donde el arnés lo nombra. De ahí salen el paquete para `go install` y la página de las versiones
// publicadas: la dirección no se escribe dos veces. Sin esa línea, el guion no sabe de dónde bajar y lo dice.
const GO_REPO = (() => {
  try {
    const m = /^GOPKG="([^"]+)\/cmd\/engram"$/m.exec(fs.readFileSync(path.join(__dirname, 'check-engram-version.sh'), 'utf8'));
    return m ? m[1] : null;
  } catch (_) { return null; }
})();
const RELEASES = (process.env.TYCON_ENGRAM_RELEASES_URL || (GO_REPO ? `https://${GO_REPO}/releases/download` : '')).replace(/\/+$/, '');
const BREW_FORMULA = 'gentleman-programming/tap/engram';

// la carpeta del estado la sabe tycon-home.js; copiado suelto, sin ella, la casa propia del arnés
const STATE = (() => {
  const lib = path.join(__dirname, 'harness', 'tycon-home.js');
  return fs.existsSync(lib) ? require(lib).stateDir(HOME) : path.join(HOME, '.tycon', 'state');
})();
const BACKUPS = path.join(STATE, 'engram-backups');
const ALARM = path.join(STATE, 'engram-upgrade-alarm.json');

class Stop extends Error { constructor(msg, code) { super(msg); this.code = code || 1; } }
const say = (s) => console.log(s);

// ── opciones ──────────────────────────────────────────────────────────────────────────────────
function parseArgs(argv) {
  const o = { to: null, status: false, restore: false, restoreDir: null, stopServer: false, ack: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--to') {
      const v = argv[++i];
      if (!v || !/^\d+\.\d+\.\d+$/.test(v)) throw new Stop(`--to necesita un número como 3.7.0 (vino: ${v || 'nada'})`, 2);
      o.to = v;
    } else if (a === '--status' || a === '--dry-run') o.status = true;
    else if (a === '--restore') {
      o.restore = true;
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) o.restoreDir = argv[++i];
    } else if (a === '--stop-server') o.stopServer = true;
    else if (a === '--acknowledge') o.ack = true;
    else throw new Stop(`opción que no conozco: ${a} (ver la cabecera de este guion)`, 2);
  }
  if (o.restore && (o.status || o.to)) throw new Stop('--restore no va con --status ni con --to', 2);
  if (o.ack && (o.restore || o.status || o.to)) throw new Stop('--acknowledge va solo', 2);
  return o;
}

// ── utilidades ────────────────────────────────────────────────────────────────────────────────
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: opts.timeout || 120000, env: opts.env || process.env, cwd: opts.cwd });
  return { status: r.error ? -1 : r.status, stdout: r.stdout || '', stderr: r.stderr || '', error: r.error };
}
function which(name) {
  const exts = IS_WIN ? (process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').concat(['']) : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, name + ext.toLowerCase());
      try { if (fs.statSync(p).isFile()) return p; } catch (_) { /* no está acá */ }
    }
  }
  return null;
}
const semver = (t) => { const m = /(\d+)\.(\d+)\.(\d+)/.exec(t || ''); return m ? m.slice(1).map(Number) : null; };
const cmpVer = (a, b) => { for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };
const fmt = (v) => v.join('.');
function engramVersion(bin) {
  // stdout trae `engram X.Y.Z`; el aviso de versión nueva va por stderr y trae otro número
  const r = run(bin, ['version'], { timeout: 20000 });
  return semver(r.stdout);
}
function pinVersion() {
  try {
    for (const line of fs.readFileSync(path.join(ROOT, 'engram-version'), 'utf8').split('\n')) {
      const l = line.split('#')[0].trim();
      if (l) return semver(l);
    }
  } catch (_) { /* sin archivo */ }
  return null;
}
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace(/-\d{3}Z$/, 'Z');

// ── la base ───────────────────────────────────────────────────────────────────────────────────
// Leer sin escribir. engram deja su base en modo WAL (el diario aparte, `-wal` y `-shm`): una copia hecha con `.backup`
// hereda el modo y nace sin esos archivos, y el sqlite3 de macOS no la abre con `-readonly`. Sin `-wal` al lado (una
// copia, o la base con engram cerrado) se abre como inmutable, que no necesita el diario ni deja archivos; con `-wal`,
// nunca: no leería lo que está en el diario.
function readTarget(db) {
  if (fs.existsSync(`${db}-wal`)) return db;
  let p = path.resolve(db).split(path.sep).join('/');
  if (/^[A-Za-z]:/.test(p)) p = `/${p}`;
  return `file:${p.replace(/%/g, '%25').replace(/\?/g, '%3f').replace(/#/g, '%23')}?immutable=1`;
}
function sqlite(db, sql, { readonly = true } = {}) {
  const r = run('sqlite3', readonly ? ['-readonly', readTarget(db), sql] : [db, sql], { timeout: 300000 });
  if (r.status !== 0) throw new Stop(`sqlite3 no pudo leer ${db}: ${(r.stderr || r.stdout).trim().split('\n')[0]}`);
  return r.stdout;
}
// La misma consulta en la versión vieja y en la nueva: las columnas existen igual en las dos (1.20 y 3.7).
function counts(db) {
  const out = sqlite(db, "SELECT (SELECT count(*) FROM observations WHERE deleted_at IS NULL) || '|' || (SELECT count(*) FROM sessions) || '|' || (SELECT count(DISTINCT project) FROM observations WHERE deleted_at IS NULL) || '|' || (SELECT count(*) FROM user_prompts);").trim();
  const [obs, sesiones, proyectos, pedidos] = out.split('|').map(Number);
  if (![obs, sesiones, proyectos, pedidos].every(Number.isFinite)) throw new Stop(`no entendí lo que contó sqlite3: «${out}»`);
  return { observaciones: obs, sesiones, proyectos, pedidos };
}
const showCounts = (c) => `${c.observaciones} memorias vivas, ${c.sesiones} sesiones, ${c.proyectos} proyectos, ${c.pedidos} pedidos guardados`;
// Los totales pueden coincidir con memoria perdida (se suman filas por un lado y se pierden por otro): además se exige
// que cada huella viva de antes siga viva después.
function liveSyncIds(db) {
  return new Set(sqlite(db, 'SELECT sync_id FROM observations WHERE deleted_at IS NULL AND sync_id IS NOT NULL;').split('\n').map((l) => l.trim()).filter(Boolean));
}
function missingIds(beforeDb, afterDb) {
  const despues = liveSyncIds(afterDb);
  return [...liveSyncIds(beforeDb)].filter((id) => !despues.has(id));
}
function dropped(before, after) {
  return Object.keys(before).filter((k) => after[k] < before[k]).map((k) => `${k}: ${before[k]} → ${after[k]}`);
}

// Qué está a salvo: las memorias cuya huella (sync_id) aparece en un paquete de `.engram/chunks/` de algún repo. Lo
// demás vive sólo en esta base. Los repos los encuentra la auditoría del arnés; sin ella o sin raíz, «no medido».
function safety(db) {
  let audit = null;
  try { audit = require(path.join(ROOT, 'scripts', 'lib', 'harness-audit.js')); } catch (_) { /* copia suelta */ }
  if (!audit || typeof audit.scanEngramRepos !== 'function') return { error: 'sin la auditoría del arnés al lado: no medido' };
  const scan = audit.scanEngramRepos();
  if (scan.error && !scan.pinned.length && !scan.unpinned.length) return { error: scan.error };
  const enRepos = new Set();
  const vistos = new Set();
  let paquetes = 0;
  for (const fila of scan.pinned.concat(scan.unpinned)) {
    const d = path.join(fila.dir, '.engram', 'chunks');
    let real; try { real = fs.realpathSync(d); } catch (_) { continue; }
    if (vistos.has(real)) continue;
    vistos.add(real);
    for (const f of fs.readdirSync(real)) {
      if (!f.endsWith('.jsonl.gz')) continue;
      let txt; try { txt = zlib.gunzipSync(fs.readFileSync(path.join(real, f))).toString('utf8'); } catch (_) { continue; }
      paquetes++;
      for (const linea of txt.split('\n')) {
        if (!linea.trim()) continue;
        let o; try { o = JSON.parse(linea); } catch (_) { continue; }
        for (const x of (o.observations || [])) if (x && x.sync_id) enRepos.add(x.sync_id);
      }
    }
  }
  const filas = sqlite(db, "SELECT ifnull(sync_id,'') || '|' || ifnull(project,'') FROM observations WHERE deleted_at IS NULL;").split('\n').filter(Boolean);
  let aSalvo = 0; const soloAca = new Map();
  for (const l of filas) {
    const i = l.indexOf('|'); const sid = l.slice(0, i); const proyecto = l.slice(i + 1) || '(sin proyecto)';
    if (sid && enRepos.has(sid)) aSalvo++;
    else soloAca.set(proyecto, (soloAca.get(proyecto) || 0) + 1);
  }
  const total = filas.length;
  return { total, aSalvo, soloAca: total - aSalvo, porProyecto: [...soloAca.entries()].sort((a, b) => b[1] - a[1]), repos: vistos.size, paquetes, aviso: scan.error || null };
}
function showSafety(s) {
  if (s.error) { say(`   qué está a salvo: NO MEDIDO (${s.error}). El respaldo local cubre todo igual.`); return; }
  say(`   a salvo en los .engram/ de ${s.repos} repo(s): ${s.aSalvo} de ${s.total} (viajan cuando se commitea y se empuja)`);
  say(`   sólo en esta máquina: ${s.soloAca} — esto lo protege únicamente el respaldo`);
  for (const [p, n] of s.porProyecto.slice(0, 5)) say(`      · ${p}: ${n}`);
  if (s.porProyecto.length > 5) say(`      · y ${s.porProyecto.length - 5} proyecto(s) más`);
  if (s.aviso) say(`   (${s.aviso})`);
}

// ── procesos ──────────────────────────────────────────────────────────────────────────────────
// Sólo el número de proceso y el nombre del ejecutable: nunca la línea de comando, que puede traer credenciales.
function engramProcesses() {
  if (IS_WIN) {
    const r = run('tasklist', ['/FI', 'IMAGENAME eq engram.exe', '/FO', 'CSV', '/NH']);
    if (r.status !== 0) return null;
    return r.stdout.split('\n').map((l) => /^"engram\.exe","(\d+)"/i.exec(l.trim())).filter(Boolean).map((m) => Number(m[1]));
  }
  const r = run('ps', ['-A', '-o', 'pid=', '-o', 'comm=']);
  if (r.status !== 0) return null;
  return r.stdout.split('\n').map((l) => /^\s*(\d+)\s+(.+?)\s*$/.exec(l)).filter((m) => m && path.basename(m[2]) === 'engram')
    .map((m) => Number(m[1])).filter((pid) => pid !== process.pid);
}
function stopProcesses(pids) {
  for (const pid of pids) {
    if (IS_WIN) run('taskkill', ['/PID', String(pid), '/F']);
    else { try { process.kill(pid, 'SIGTERM'); } catch (_) { /* ya no está */ } }
  }
  const hasta = Date.now() + 8000;
  while (Date.now() < hasta) {
    const vivos = engramProcesses();
    if (vivos && vivos.length === 0) return;
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},200)'], { windowsHide: true });
  }
  if (!IS_WIN) for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch (_) { /* ya no está */ } }
}
function ensureNoProcesses(opts) {
  const pids = engramProcesses();
  if (pids === null) throw new Stop('no pude ver qué procesos andan (ps / tasklist): sin eso no sé si alguien está escribiendo en la base. No toqué nada.');
  if (!pids.length) return;
  if (!opts.stopServer) {
    throw new Stop(`hay ${pids.length} proceso(s) de engram andando (las sesiones de Claude Code o de Codex abiertas tienen el suyo). `
      + 'Cerrá las sesiones y volvé a correrlo, o agregá --stop-server para que los cierre este guion. No toqué nada.');
  }
  say(`   cerrando ${pids.length} proceso(s) de engram…`);
  stopProcesses(pids);
  const quedan = engramProcesses();
  if (quedan && quedan.length) throw new Stop(`quedaron ${quedan.length} proceso(s) de engram que no pude cerrar. No toqué nada.`);
}

// ── cómo está instalado ───────────────────────────────────────────────────────────────────────
function detectMethod(bin) {
  let real = bin; try { real = fs.realpathSync(bin); } catch (_) { /* queda la ruta */ }
  const brew = which('brew');
  if (brew) {
    const pre = run(brew, ['--prefix'], { timeout: 30000 }).stdout.trim();
    if (pre && real.startsWith(path.join(pre, 'Cellar') + path.sep)) return { method: 'brew', real, brew };
  }
  const go = which('go');
  if (go) {
    const gp = run(go, ['env', 'GOPATH'], { timeout: 30000 }).stdout.trim();
    const igual = (a, b) => (IS_WIN ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase() : path.resolve(a) === path.resolve(b));
    if (gp && igual(real, path.join(gp, 'bin', 'engram' + EXE))) return { method: 'go', real, go };
  }
  return { method: 'archivo', real };
}
function assetName(version) {
  const sys = { darwin: 'darwin', linux: 'linux', win32: 'windows' }[process.platform];
  const arch = { x64: 'amd64', arm64: 'arm64' }[process.arch];
  if (!sys || !arch) throw new Stop(`engram no publica un archivo para ${process.platform}/${process.arch}`);
  return `engram_${version}_${sys}_${arch}.${IS_WIN ? 'zip' : 'tar.gz'}`;
}

async function fetchBuffer(url) {
  if (!/^https:\/\//.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)) {
    throw new Stop(`no bajo nada de ${url}: sólo https (o http a esta misma máquina, para las pruebas)`);
  }
  let r;
  try { r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180000) }); } catch (e) { throw new Stop(`no pude bajar ${url}: ${e.message}`); }
  if (!r.ok) throw new Stop(`no pude bajar ${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
}
// Baja el archivo publicado del número exacto, comprueba su huella y deja el ejecutable en `destDir`.
async function installFromArchive(version, destDir) {
  if (!RELEASES) throw new Stop('no sé de dónde bajar engram: falta la línea GOPKG de check-engram-version.sh al lado de este guion');
  const name = assetName(version);
  const base = `${RELEASES}/v${version}`;
  const sums = (await fetchBuffer(`${base}/checksums.txt`)).toString('utf8');
  const linea = sums.split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === name || p[1] === `*${name}`);
  if (!linea || !/^[0-9a-f]{64}$/i.test(linea[0])) throw new Stop(`checksums.txt de la ${version} no trae la huella de ${name}: no instalo algo que no puedo comprobar`);
  const buf = await fetchBuffer(`${base}/${name}`);
  const huella = crypto.createHash('sha256').update(buf).digest('hex');
  if (huella.toLowerCase() !== linea[0].toLowerCase()) throw new Stop(`la huella de ${name} no coincide con checksums.txt: no lo instalo (bajado: ${huella})`);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'engram-upgrade-'));
  try {
    const arch = path.join(tmp, name);
    fs.writeFileSync(arch, buf);
    const x = run('tar', [IS_WIN ? '-xf' : '-xzf', arch, '-C', tmp]);
    if (x.status !== 0) throw new Stop(`no pude abrir ${name}: ${(x.stderr || '').trim()}`);
    const nuevo = path.join(tmp, 'engram' + EXE);
    if (!fs.existsSync(nuevo)) throw new Stop(`${name} no trae el ejecutable engram${EXE}`);
    fs.mkdirSync(destDir, { recursive: true });
    const dest = path.join(destDir, 'engram' + EXE);
    replaceFile(nuevo, dest);
    return dest;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
async function install(version, how) {
  const v = semver(version);
  if (how.method === 'go') {
    if (!GO_REPO) throw new Stop('no sé qué paquete de Go instalar: falta la línea GOPKG de check-engram-version.sh al lado de este guion');
    const mod = v[0] >= 2 ? `${GO_REPO}/v${v[0]}` : GO_REPO;   // con versión mayor 2 o más, el paquete lleva /v2, /v3…
    say(`   go install ${mod}/cmd/engram@v${version}`);
    const r = run(how.go, ['install', `${mod}/cmd/engram@v${version}`], { timeout: 600000 });
    if (r.status !== 0) throw new Stop(`go install falló: ${(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ')}`);
    return how.real;
  }
  if (how.method === 'brew') {
    // Homebrew pone siempre la última de su fórmula, que casi nunca es la del equipo: se mira qué número trae ANTES de
    // `brew upgrade`, y sólo se actualiza por Homebrew si es el pedido. Si no, ni se toca: va el archivo publicado.
    say('   brew update (tarda un par de minutos)…');
    run(how.brew, ['update'], { timeout: 600000 });
    const trae = brewStable(how.brew);
    let motivo;
    if (trae === version) {
      say('   brew upgrade…');
      const r = run(how.brew, ['upgrade', BREW_FORMULA], { timeout: 600000 });
      const texto = `${r.stdout}\n${r.stderr}`;
      const viaBrew = which('engram');
      const quedo = viaBrew ? engramVersion(viaBrew) : null;
      // vale el número que quedó, no el código de salida: brew puede fallar en un paso posterior a instalar
      if (quedo && fmt(quedo) === version) return viaBrew;
      if (quedo && fmt(quedo) !== how.from) {
        throw new Stop(`brew upgrade dejó la ${fmt(quedo)} y no la ${version}: no sigo. La base no se abrió con otra versión.`);
      }
      motivo = /untrusted|brew trust/i.test(texto) ? 'Homebrew pide `brew trust` (no se autoriza)' : `brew upgrade falló: ${texto.trim().split('\n').slice(-1)[0]}`;
    } else motivo = trae ? `Homebrew trae la ${trae}, no la ${version}` : 'Homebrew no dice qué versión trae su fórmula';
    const local = path.join(HOME, '.local', 'bin');
    // el plugin y las sesiones llaman a `engram` por el PATH: si ~/.local/bin no gana, sacar el de Homebrew las deja sin
    // engram, y dejarlo las deja con otra versión sobre la base migrada. Se frena antes de instalar nada.
    if (!localWins(local)) {
      throw new Stop(`${motivo}, y para usar el archivo publicado ${local} tiene que estar en el PATH antes que Homebrew. `
        + 'Agregá  export PATH="$HOME/.local/bin:$PATH"  al final de tu ~/.zshrc (o ~/.bashrc), abrí otra terminal y volvé a correrlo. '
        + 'No se instaló nada y la base no se abrió con otra versión.');
    }
    say(`   ${motivo}: paso al archivo publicado en ${local}`);
    // primero el nuevo y comprobado; recién después se saca el de Homebrew: si algo falla en el medio, la máquina
    // nunca queda sin engram
    const dest = await installFromArchive(version, local);
    const v2 = engramVersion(dest);
    if (!v2 || fmt(v2) !== version) throw new Stop(`el archivo publicado quedó en ${dest} pero dice ${v2 ? fmt(v2) : 'nada'}: no saco el de Homebrew`);
    run(how.brew, ['uninstall', BREW_FORMULA], { timeout: 300000 });
    return dest;
  }
  return installFromArchive(version, path.dirname(how.real));
}

// La versión estable que trae la fórmula de Homebrew (sin instalar nada), o null si no se puede saber.
function brewStable(brew) {
  const r = run(brew, ['info', '--json=v2', BREW_FORMULA], { timeout: 120000 });
  if (r.status !== 0) return null;
  try { const v = JSON.parse(r.stdout).formulae[0].versions.stable; return /^\d+\.\d+\.\d+$/.test(v) ? v : null; } catch (_) { return null; }
}
// ¿`dir` gana en el PATH sobre el engram que se encuentra hoy (el de Homebrew)?
function localWins(dir) {
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map((d) => path.resolve(d));
  const iLocal = dirs.indexOf(path.resolve(dir));
  const otro = which('engram');
  const iOtro = otro && path.resolve(path.dirname(otro)) !== path.resolve(dir) ? dirs.indexOf(path.resolve(path.dirname(otro))) : -1;
  return iLocal >= 0 && (iOtro < 0 || iLocal < iOtro);
}

// Pone `src` en `dest` de un solo paso: se copia al lado y se renombra encima (en Windows, rename reemplaza si nadie lo
// tiene abierto, y ya se comprobó que no hay procesos de engram). Nunca hay un momento sin ejecutable en `dest`.
function replaceFile(src, dest) {
  const tmp = `${dest}.nuevo-${process.pid}`;
  fs.copyFileSync(src, tmp);
  if (!IS_WIN) fs.chmodSync(tmp, 0o755);
  try { fs.renameSync(tmp, dest); } catch (e) { fs.rmSync(tmp, { force: true }); throw new Stop(`no pude poner ${dest} (${e.code || e.message}): quedó el que estaba`); }
}

// ── el respaldo ───────────────────────────────────────────────────────────────────────────────
function backup(from, how, before) {
  const dir = path.join(BACKUPS, `${stamp()}-${fmt(from)}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const meta = { creado: new Date().toISOString(), desde: fmt(from), metodo: how.method, ejecutable: how.real, base: DB, conteo_antes: before, plugin: false, codex: false };
  if (before) {
    // entre comillas simples el shell de sqlite3 toma la ruta tal cual; entre dobles leería «\\» como escape y una ruta de
    // Windows (C:\\Users\\…) caería en otro lado
    if (dir.includes("'")) throw new Stop(`la ruta del respaldo (${dir}) trae un apóstrofo: sqlite3 no la toma. No toqué nada.`);
    const copia = path.join(dir, 'engram.db');
    sqlite(DB, `.backup '${copia}'`, { readonly: false });
    if (!fs.existsSync(copia)) throw new Stop(`sqlite3 dijo que respaldó, pero ${copia} no está. No instalé nada.`);
    const integ = sqlite(copia, 'PRAGMA integrity_check;').trim();
    if (integ !== 'ok') throw new Stop(`la copia de la base no pasa el chequeo de integridad (${integ.split('\n')[0]}). No instalé nada; la copia quedó en ${dir}`);
    const enCopia = counts(copia);
    if (dropped(before, enCopia).length || dropped(enCopia, before).length) throw new Stop(`la copia no da los mismos números que la base (${showCounts(enCopia)} contra ${showCounts(before)}). No instalé nada.`);
  }
  fs.copyFileSync(how.real, path.join(dir, 'engram' + EXE));
  if (!IS_WIN) fs.chmodSync(path.join(dir, 'engram' + EXE), 0o755);
  const cache = path.join(HOME, '.claude', 'plugins', 'cache', 'engram');
  const instalados = path.join(HOME, '.claude', 'plugins', 'installed_plugins.json');
  if (fs.existsSync(cache)) { fs.cpSync(cache, path.join(dir, 'claude-plugin', 'cache-engram'), { recursive: true }); meta.plugin = true; }
  if (fs.existsSync(instalados)) { fs.mkdirSync(path.join(dir, 'claude-plugin'), { recursive: true }); fs.copyFileSync(instalados, path.join(dir, 'claude-plugin', 'installed_plugins.json')); meta.plugin = true; }
  // el registro de los servidores MCP de Claude Code: `engram setup claude-code` le suma uno, y la vuelta atrás tiene que
  // saber si estaba antes
  const claudeJson = path.join(HOME, '.claude.json');
  if (fs.existsSync(claudeJson)) { fs.copyFileSync(claudeJson, path.join(dir, 'claude.json')); fs.chmodSync(path.join(dir, 'claude.json'), 0o600); }
  const codex = path.join(process.env.CODEX_HOME || path.join(HOME, '.codex'), 'config.toml');
  if (fs.existsSync(codex)) { fs.copyFileSync(codex, path.join(dir, 'codex-config.toml')); fs.chmodSync(path.join(dir, 'codex-config.toml'), 0o600); meta.codex = true; }
  writeMeta(dir, meta);
  return { dir, meta };
}
function writeMeta(dir, meta) { fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify(meta, null, 2) + '\n', { mode: 0o600 }); }

// ── los tres comandos ─────────────────────────────────────────────────────────────────────────
function preconditions() {
  const bin = which('engram');
  if (!bin) throw new Stop('engram no está instalado (o no está en el PATH): no hay nada que actualizar.');
  if (!which('sqlite3')) throw new Stop('falta sqlite3: sin él no puedo respaldar la base ni contar la memoria, y sin contar no sé si se perdió algo. No toqué nada. Mac: viene con el sistema · Linux: sudo apt install -y sqlite3 · Windows: scripts/setup/ensure-sqlite3.ps1');
  const from = engramVersion(bin);
  if (!from) throw new Stop(`no pude leer la versión de ${bin}`);
  return { bin, from, hayBase: fs.existsSync(DB) };
}

async function upgrade(opts) {
  const { bin, from, hayBase } = preconditions();
  const target = opts.to ? semver(opts.to) : pinVersion();
  if (!target) throw new Stop('no sé a qué versión ir: pasá --to X.Y.Z o poné el número en engram-version', 2);
  say(`engram ${fmt(from)} → ${fmt(target)}  (${bin})`);
  const how = detectMethod(bin);
  say(`   instalado con: ${how.method}`);
  // se cuenta con los procesos cerrados: con uno andando, la cuenta de antes podría no ser la que se respalda
  if (!opts.status && cmpVer(from, target) < 0) ensureNoProcesses(opts);
  const before = hayBase ? counts(DB) : null;
  say(before ? `   antes: ${showCounts(before)}` : `   sin base en ${DB}: no hay memoria que perder`);
  if (before) { let sf; try { sf = safety(DB); } catch (e) { sf = { error: e.message }; } showSafety(sf); }
  if (cmpVer(from, target) === 0) { say(`✓ ya está en la ${fmt(target)}: no hay nada que hacer`); return 0; }
  if (cmpVer(from, target) > 0) throw new Stop(`la versión instalada (${fmt(from)}) es más nueva que la pedida: para bajar se usa --restore con su respaldo, no una instalación`);
  if (opts.status) { say(`   haría: respaldo en ${BACKUPS}/, instalar la ${fmt(target)} con ${how.method}, contar de nuevo`); return 0; }

  how.from = fmt(from);
  const { dir, meta } = backup(from, how, before);
  say(`   respaldo: ${dir}`);
  let nuevo;
  try { nuevo = await install(fmt(target), how); } catch (e) {
    throw new Stop(`${e.message}\n   La base no se abrió con otra versión. El respaldo está en ${dir}; si el ejecutable quedó cambiado: node "${__filename}" --restore "${dir}"`, e.code || 1);
  }
  const quedo = engramVersion(nuevo);
  if (!quedo || cmpVer(quedo, target) !== 0) throw new Stop(`después de instalar, ${nuevo} dice ${quedo ? fmt(quedo) : 'nada'} y no la ${fmt(target)}. Para volver: node "${__filename}" --restore "${dir}"`);
  const enPath = which('engram');
  if (!enPath || path.resolve(enPath) !== path.resolve(nuevo)) say(`   ⚠ el engram que encuentra el PATH (${enPath || 'ninguno'}) no es el instalado (${nuevo}): poné ${path.dirname(nuevo)} primero en el PATH`);
  meta.hasta = fmt(target); meta.instalado = nuevo;
  if (before) {
    // la versión nueva abre la base (ahí la migra) y se cuenta con la misma consulta de antes
    const abre = run(nuevo, ['stats'], { timeout: 300000 });
    if (abre.status !== 0) {
      meta.error_al_abrir = (abre.stderr || abre.stdout).trim().split('\n').slice(-3).join(' ');
      writeMeta(dir, meta);
      return alarm(dir, `la versión nueva no pudo abrir la base: ${meta.error_al_abrir}`);
    }
    let after, faltan;
    try { after = counts(DB); faltan = missingIds(path.join(dir, 'engram.db'), DB); } catch (e) {
      meta.error_al_contar = e.message;
      writeMeta(dir, meta);
      return alarm(dir, `no se pudo contar después de migrar (${e.message.split('\n')[0]})`);
    }
    meta.conteo_despues = after;
    meta.huellas_que_faltan = faltan.length;
    writeMeta(dir, meta);
    say(`   después: ${showCounts(after)}`);
    const bajo = dropped(before, after);
    if (faltan.length) bajo.push(`${faltan.length} memoria(s) del respaldo ya no están vivas (${faltan.slice(0, 3).join(', ')}${faltan.length > 3 ? '…' : ''})`);
    if (bajo.length) return alarm(dir, `BAJÓ LA MEMORIA CONTADA (${bajo.join(' · ')})`);
  } else writeMeta(dir, meta);
  const doc = run(nuevo, ['doctor'], { timeout: 120000 });
  if (doc.stdout.trim()) say('   engram doctor:\n' + doc.stdout.trim().split('\n').slice(-6).map((l) => '     ' + l).join('\n'));
  say(`✓ engram ${fmt(target)} instalado, con la memoria contada completa. Respaldo: ${dir}`);
  if (which('claude')) {
    say('   Falta, en una terminal (hace preguntas): engram setup claude-code — y reiniciar las sesiones.');
    const faltan = ['jq', 'curl'].filter((t) => !which(t));
    if (faltan.length) say(`   ⚠ el plugin de Claude Code necesita ${faltan.join(' y ')} en el PATH antes de ese paso`);
  } else say('   Reiniciá las sesiones de Codex para que tomen la versión nueva.');
  return 0;
}

// Deja la alarma que el arranque muestra en cada sesión, y el aviso de ahora.
function alarm(dir, motivo) {
  const volver = `node "${__filename}" --restore "${dir}"`;
  try {
    fs.mkdirSync(STATE, { recursive: true });
    fs.writeFileSync(ALARM, JSON.stringify({ fecha: new Date().toISOString(), respaldo: dir, motivo, volver }, null, 2) + '\n');
  } catch (_) { /* la alarma no frena el aviso de ahora */ }
  say(`🛑 ${motivo}. Esta máquina NO está terminada: no la uses con engram hasta revisarlo.`);
  say(`   Para volver: ${volver}`);
  return 3;
}

// Un candado: dos corridas a la vez podrían respaldar una base que la otra ya migró.
function lock() {
  fs.mkdirSync(BACKUPS, { recursive: true });
  const f = path.join(BACKUPS, '.lock');
  for (let intento = 0; intento < 2; intento++) {
    try { fs.writeFileSync(f, String(process.pid), { flag: 'wx' }); return () => fs.rmSync(f, { force: true }); } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const pid = Number(fs.readFileSync(f, 'utf8'));
      let vivo = false; try { process.kill(pid, 0); vivo = true; } catch (_) { /* ya no está */ }
      if (vivo) throw new Stop(`este guion ya se está ejecutando en otra terminal (proceso ${pid}). No toqué nada.`);
      fs.rmSync(f, { force: true });
    }
  }
  throw new Stop('no pude tomar el candado de los respaldos. No toqué nada.');
}

// Mueve sin depender de que origen y destino estén en el mismo disco (renombrar entre discos falla con EXDEV).
function moveAside(src, dest) {
  try { fs.renameSync(src, dest); return; } catch (e) { if (e.code !== 'EXDEV') throw e; }
  fs.cpSync(src, dest, { recursive: true });
  fs.rmSync(src, { recursive: true, force: true });
}

function latestBackup() {
  let dirs = [];
  try { dirs = fs.readdirSync(BACKUPS).filter((d) => fs.existsSync(path.join(BACKUPS, d, 'backup.json'))).sort(); } catch (_) { /* sin respaldos */ }
  return dirs.length ? path.join(BACKUPS, dirs[dirs.length - 1]) : null;
}

function restore(opts) {
  const dir = opts.restoreDir ? path.resolve(opts.restoreDir) : latestBackup();
  if (!dir || !fs.existsSync(path.join(dir, 'backup.json'))) throw new Stop(`no encontré un respaldo${opts.restoreDir ? ` en ${opts.restoreDir}` : ` en ${BACKUPS}`}`);
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'backup.json'), 'utf8'));
  const conCarpeta = `node "${__filename}" --restore "${dir}"`;
  // un respaldo de otra base (otro ENGRAM_DATA_DIR) no se pone en ésta: mezclaría la memoria de otra carpeta
  if (meta.base && path.resolve(meta.base) !== path.resolve(DB)) throw new Stop(`el respaldo ${dir} es de otra base (${meta.base}), no de ${DB}: no lo pongo acá. No toqué nada.`, 2);
  if (!which('sqlite3')) throw new Stop('falta sqlite3: sin él no puedo comprobar que la base vuelta atrás tenga la memoria. No toqué nada.');
  // sin carpeta, el último respaldo sólo si es el de la actualización que dejó la versión instalada y si la base no tiene
  // memoria que el respaldo no tiene: si no, volver atrás perdería algo de vista, y eso se pide a conciencia
  if (!opts.restoreDir) {
    const bin = which('engram');
    const instalada = bin ? engramVersion(bin) : null;
    if (!meta.hasta || !instalada || fmt(instalada) !== meta.hasta) {
      throw new Stop(`el último respaldo (${dir}) no es de la versión instalada (${instalada ? fmt(instalada) : 'ninguna'}; el respaldo llevó a la ${meta.hasta || 'ninguna'}). No toqué nada. Si es el que querés: ${conCarpeta}`, 2);
    }
    if (meta.conteo_antes && fs.existsSync(DB)) {
      let nuevas = [];
      try { nuevas = missingIds(DB, path.join(dir, 'engram.db')); } catch (_) { /* sin poder contar, se sigue con la regla de siempre */ }
      if (nuevas.length) throw new Stop(`la base de ahora tiene ${nuevas.length} memoria(s) que el respaldo no tiene: volver atrás las dejaría aparte. No toqué nada. Si igual querés volver: ${conCarpeta}`, 2);
    }
  }
  // de Homebrew, el viejo vuelve a ~/.local/bin: si ahí no gana en el PATH, la base no se toca (quedaría la versión de
  // Homebrew sobre la base del respaldo, o la máquina sin engram)
  if (meta.metodo === 'brew' && !localWins(path.join(HOME, '.local', 'bin'))) {
    throw new Stop(`${path.join(HOME, '.local', 'bin')} no está en el PATH antes que Homebrew, y ahí vuelve el engram del respaldo. No toqué nada. `
      + 'Agregá  export PATH="$HOME/.local/bin:$PATH"  al final de tu ~/.zshrc (o ~/.bashrc), abrí otra terminal y corré de nuevo: '
      + conCarpeta);
  }
  say(`volviendo al respaldo ${dir} (engram ${meta.desde})`);
  ensureNoProcesses(opts);
  const aparte = path.join(dir, `replaced-${stamp()}`);

  // la base primero: si algo falla después, queda la versión nueva con la base vieja (que vuelve a migrar), nunca la
  // vieja con la base migrada. La actual queda aparte y nunca se borra. La del respaldo se copia y se comprueba al lado
  // ANTES de apartar la activa: si no sirve, la activa sigue en su lugar.
  let rc = 0;
  if (meta.conteo_antes) {
    const guardada = path.join(dir, 'engram.db');
    if (!fs.existsSync(guardada)) throw new Stop(`el respaldo ${dir} no trae la base (engram.db): no toqué nada.`);
    fs.mkdirSync(path.dirname(DB), { recursive: true });
    const lista = `${DB}.restore-${process.pid}`;
    try {
      fs.copyFileSync(guardada, lista);
      const integ = sqlite(lista, 'PRAGMA integrity_check;').trim();
      if (integ !== 'ok') throw new Error(`no pasa el chequeo de integridad (${integ.split('\n')[0]})`);
    } catch (e) { fs.rmSync(lista, { force: true }); throw new Stop(`la base del respaldo no sirve: ${e.message}. No toqué nada.`); }
    fs.mkdirSync(aparte, { recursive: true });
    const apartados = [];
    try {
      for (const suf of ['', '-wal', '-shm']) if (fs.existsSync(DB + suf)) { moveAside(DB + suf, path.join(aparte, 'engram.db' + suf)); apartados.push(suf); }
      fs.renameSync(lista, DB);
    } catch (e) {
      for (const suf of apartados) { try { moveAside(path.join(aparte, 'engram.db' + suf), DB + suf); } catch (_) { /* queda en ${aparte} */ } }
      fs.rmSync(lista, { force: true });
      throw new Stop(`no pude poner la base del respaldo (${e.code || e.message}): la de antes volvió a su lugar.`);
    }
    const ahora = counts(DB);
    const dif = dropped(meta.conteo_antes, ahora).concat(dropped(ahora, meta.conteo_antes));
    say(`   base: ${showCounts(ahora)} (en el respaldo: ${showCounts(meta.conteo_antes)})`);
    if (dif.length) { say('🛑 la base vuelta atrás no da los números del respaldo'); rc = 3; }
    const apartada = path.join(aparte, 'engram.db');
    if (fs.existsSync(apartada)) {
      try {
        const nuevas = missingIds(apartada, DB);
        if (nuevas.length) say(`   ⚠ la base apartada tiene ${nuevas.length} memoria(s) que el respaldo no tiene (las guardadas después de actualizar). Si ya se exportaron, vuelven con engram sync --import en su repo; si no, están en ${apartada}`);
      } catch (e) { say(`   ⚠ no pude contar lo nuevo de la base apartada (${e.message}): está en ${apartada}`); }
    }
  }

  fs.mkdirSync(aparte, { recursive: true });
  // el ejecutable: a su lugar, salvo que viviera en Homebrew (que ya lo borró): ahí, a ~/.local/bin
  let destino = meta.ejecutable;
  if (meta.metodo === 'brew') destino = path.join(HOME, '.local', 'bin', 'engram' + EXE);
  fs.mkdirSync(path.dirname(destino), { recursive: true });
  if (fs.existsSync(destino)) fs.copyFileSync(destino, path.join(aparte, 'engram' + EXE));
  replaceFile(path.join(dir, 'engram' + EXE), destino);
  const v = engramVersion(destino);
  if (!v || fmt(v) !== meta.desde) throw new Stop(`el ejecutable del respaldo, puesto en ${destino}, dice ${v ? fmt(v) : 'nada'} y no la ${meta.desde}. La base ya es la del respaldo.`);
  say(`   ejecutable: ${destino} (${fmt(v)})`);
  // el de Homebrew (la versión nueva) se saca recién con el viejo ya en su lugar y respondiendo
  // y sólo si ~/.local/bin gana en el PATH: si no, sacarlo deja a las sesiones sin engram
  if (meta.metodo === 'brew') {
    if (!localWins(path.dirname(destino))) {
      say(`⛔ ${path.dirname(destino)} no está en el PATH antes que Homebrew: no saco el engram de Homebrew (las sesiones quedarían sin engram). `
        + 'Agregá  export PATH="$HOME/.local/bin:$PATH"  al final de tu ~/.zshrc (o ~/.bashrc), abrí otra terminal y corré de nuevo: '
        + `brew uninstall ${BREW_FORMULA}`);
      rc = rc || 1;
    } else {
      const brew = which('brew');
      if (brew && run(brew, ['list', '--formula', 'engram']).status === 0) run(brew, ['uninstall', BREW_FORMULA], { timeout: 300000 });
    }
  }

  // el plugin de Claude Code, y el servidor MCP `engram` sólo si lo sumó la versión nueva
  if (meta.plugin) {
    const claude = which('claude');
    let estaba = false;
    try { estaba = Boolean((JSON.parse(fs.readFileSync(path.join(dir, 'claude.json'), 'utf8')).mcpServers || {}).engram); } catch (_) { /* sin copia: no estaba registrado por nadie que sepamos */ }
    if (claude && !estaba) run(claude, ['mcp', 'remove', 'engram', '-s', 'user'], { timeout: 60000 });
    const cache = path.join(HOME, '.claude', 'plugins', 'cache', 'engram');
    const guardado = path.join(dir, 'claude-plugin', 'cache-engram');
    if (fs.existsSync(guardado)) {
      if (fs.existsSync(cache)) moveAside(cache, path.join(aparte, 'cache-engram'));
      fs.cpSync(guardado, cache, { recursive: true });
    }
    const inst = path.join(dir, 'claude-plugin', 'installed_plugins.json');
    const dest = path.join(HOME, '.claude', 'plugins', 'installed_plugins.json');
    if (fs.existsSync(inst)) { if (fs.existsSync(dest)) fs.copyFileSync(dest, path.join(aparte, 'installed_plugins.json')); fs.copyFileSync(inst, dest); }
    say('   plugin de Claude Code: vuelto al del respaldo');
  }
  if (meta.codex) say(`   Codex: esta actualización no cambia su configuración; la copia de antes está en ${path.join(dir, 'codex-config.toml')}`);
  say(`   lo reemplazado quedó en ${aparte} (no se borró nada)`);
  if (rc === 0) {
    fs.rmSync(ALARM, { force: true });
    say(`✓ vuelto a engram ${meta.desde}. Reiniciá las sesiones.`);
  }
  return rc;
}

function integrationOff() {
  const cfg = path.join(ROOT, 'scripts', 'lib', 'tycon-config.js');
  if (!fs.existsSync(cfg)) return false;
  const r = run(process.execPath, [cfg, 'key', 'engram']);
  if (r.status === 2) throw new Stop((r.stderr || r.stdout).trim(), 2);
  return r.status === 3;
}

async function main(argv) {
  try {
    const opts = parseArgs(argv);
    if (integrationOff()) { say('engram apagado en esta máquina: no hay nada que actualizar (prender: integrations.engram=true o TYCON_ENGRAM=1)'); return 0; }
    if (opts.ack) {
      if (!fs.existsSync(ALARM)) { say('no hay ninguna alarma de engram en esta máquina'); return 0; }
      const a = JSON.parse(fs.readFileSync(ALARM, 'utf8'));
      fs.rmSync(ALARM, { force: true });
      say(`alarma dada por revisada: ${a.motivo} (respaldo: ${a.respaldo}, que queda donde está)`);
      return 0;
    }
    if (opts.status) return await upgrade(opts);
    const soltar = lock();
    try { return opts.restore ? restore(opts) : await upgrade(opts); } finally { soltar(); }
  } catch (e) {
    if (e instanceof Stop) { console.error(`⛔ ${e.message}`); return e.code; }
    console.error(`⛔ se cortó: ${e && e.stack || e}`);
    return 1;
  }
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c));
module.exports = { parseArgs, assetName, counts, dropped, safety, main, GO_REPO, RELEASES };
