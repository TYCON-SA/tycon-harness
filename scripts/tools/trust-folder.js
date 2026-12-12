#!/usr/bin/env node
/**
 * trust-folder.js — aprueba un repo para las sesiones de fondo de Claude Code con el click del dueño, sin consola.
 *
 *   node trust-folder.js check <carpeta>     sólo lee: la clave que mira Claude Code y si está aprobada
 *   node trust-folder.js approve <carpeta>   con el click del dueño en el cuadro de la sesión, la anota como aprobada
 *
 * Por qué. Una sesión de fondo (`claude --bg`, la que abre `coordination.js open`) arranca sólo en una carpeta aprobada, y
 * lo mira en `~/.claude.json`: `projects[<carpeta principal del repo>].hasTrustDialogAccepted`. Una copia del repo (un
 * worktree) usa la aprobación de su carpeta principal; una carpeta de más arriba no cuenta. La aprobación se da en el
 * cuadro de la terminal de Claude Code, y el dueño no usa la terminal. La extensión de VS Code la anota en Windows con
 * la letra de unidad en minúscula (`c:/Users/…`), y la terminal busca `C:/…`: no la encuentra.
 *
 * Qué escribe. Sólo con el click del dueño (owner-approvals.js `buscar`, el mismo camino que las firmas sin terminal), y
 * sólo la carpeta principal de un repo de git con carpeta de trabajo: UNA clave, con la forma que lee la terminal (en
 * Windows, barras normales y la letra de unidad en mayúscula). Deja el resto del archivo como estaba: guarda una copia al
 * lado antes de escribir, relee el archivo justo antes de cambiarlo (Claude Code lo reescribe seguido) y lo reemplaza
 * entero de una vez, con sus permisos.
 *
 * Salidas: 0 = aprobada (ya estaba, o quedó) · 1 = falta el click (imprime el cuadro y cómo seguir) o no está aprobada
 * (check) · 2 = no se puede (no es un repo, no se puede leer o escribir el archivo, no se sabe de qué sesión es).
 */
'use strict';

if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const LIB = path.join(__dirname, '..', 'lib');
const FIRMA = 'trust-folder';
const SESION = /^[\w-]+$/;
const REINTENTOS = 3;

/**
 * La casa de la cuenta, nunca la del ambiente: con HOME cambiado, el click se buscaría en un registro y una transcripción
 * que el agente puede escribir. La misma que usan el gancho que anota el click y session-approval.js.
 */
const casaPorDefecto = () => require(path.join(LIB, 'real-home.js')).casaDeLaCuenta();

/** El archivo de configuración de Claude Code de la casa: `CLAUDE_CONFIG_DIR/.claude.json` o `~/.claude.json`. */
function archivoDeClaude(casa, env = process.env) {
  const dir = env.CLAUDE_CONFIG_DIR && path.isAbsolute(String(env.CLAUDE_CONFIG_DIR)) ? String(env.CLAUDE_CONFIG_DIR) : casa;
  return path.join(dir, '.claude.json');
}

/**
 * La carpeta principal del repo de `dir`: la de su `.git` común, la misma para el repo y todas sus copias.
 * `{ principal }` o `{ problema }`. `git` y `real` se pasan en las pruebas.
 */
function carpetaPrincipal(dir, { git = (args) => spawnSync('git', args, { encoding: 'utf8', windowsHide: true }), real = fs.realpathSync.native } = {}) {
  if (!dir || !fs.existsSync(dir)) return { problema: `${dir || '(sin carpeta)'} no existe` };
  // primero si es un repo y si tiene carpeta de trabajo: sin ella, git no contesta la pregunta de abajo
  const b = git(['-C', dir, 'rev-parse', '--is-bare-repository']);
  if (!b || b.error || b.status !== 0) return { problema: `${dir} no es un repo de git: sólo se aprueba la carpeta principal de un repo` };
  if (String(b.stdout || '').trim() === 'true') return { problema: `${dir} es un repo sin carpeta de trabajo: no hay carpeta que aprobar` };
  // su carpeta de trabajo (si es de un repo más grande) y su `.git` común
  const r = git(['-C', dir, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir']);
  if (!r || r.error || r.status !== 0) return { problema: `${dir}: git no dijo cuál es su carpeta de trabajo` };
  const [arriba, comun] = String(r.stdout || '').split('\n').map((l) => l.trim()).filter(Boolean);
  // el .git de un submódulo vive en el del repo de arriba, en `.git/modules/<nombre>`
  if (comun && /[\\/]\.git[\\/]modules[\\/]/.test(comun)) return { problema: `${dir} es un submódulo: se aprueba el repo de arriba` };
  if (!arriba || !comun) return { problema: `${dir}: git no dijo cuál es su carpeta de trabajo` };
  let propia; let deArriba;
  try { propia = real(dir); deArriba = real(arriba); } catch (e) { return { problema: `no pude resolver la carpeta de ${dir} (${e.code || e.message})` }; }
  // una subcarpeta de un repo (la casa con sus archivos de configuración versionados, por ejemplo) no aprueba el repo entero
  if (propia !== deArriba) return { problema: `${dir} es una subcarpeta del repo ${deArriba}: sólo se aprueba la carpeta de un repo o de una copia suya` };
  if (path.basename(comun) !== '.git') return { problema: `${dir}: su .git común (${comun}) no está en una carpeta de trabajo; no sé qué carpeta aprobar` };
  try { return { principal: real(path.dirname(comun)) }; } catch (e) { return { problema: `no pude resolver la carpeta principal de ${dir} (${e.code || e.message})` }; }
}

/** La clave con que la terminal de Claude Code busca la carpeta: en Windows, barras normales y la unidad en mayúscula. */
function claveDeTerminal(carpeta, platform = process.platform) {
  if (platform !== 'win32') return carpeta;
  return String(carpeta).replace(/\\/g, '/').replace(/^([a-z]):/, (m, l) => `${l.toUpperCase()}:`);
}

/** Lee el archivo: `{ texto, datos }` (sin archivo, vacío) o `{ problema }`. */
function leer(archivo) {
  let texto;
  try { texto = fs.readFileSync(archivo, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return { texto: null, datos: {} };
    return { problema: `no pude leer ${archivo} (${e.code || e.message})` };
  }
  try {
    const datos = JSON.parse(texto);
    if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return { problema: `${archivo} no es un objeto JSON` };
    return { texto, datos };
  } catch (_) { return { problema: `${archivo} no es JSON: no lo toco` }; }
}

/**
 * Qué ve Claude Code de esa carpeta. `{ principal, clave, archivo, aprobada, enLaExtension }` o `{ problema }`.
 * `enLaExtension`: está aprobada con otra forma de la misma ruta (la de la extensión de VS Code en Windows), que la
 * terminal no lee.
 */
function estado({ casa = casaPorDefecto(), env = process.env, carpeta, platform = process.platform, git, real } = {}) {
  const m = carpetaPrincipal(carpeta, { git, real });
  if (m.problema) return { problema: m.problema };
  const clave = claveDeTerminal(m.principal, platform);
  const archivo = archivoDeClaude(casa, env);
  const l = leer(archivo);
  if (l.problema) return { problema: l.problema };
  const proyectos = (l.datos && l.datos.projects && typeof l.datos.projects === 'object') ? l.datos.projects : {};
  const aprobada = Boolean(proyectos[clave] && proyectos[clave].hasTrustDialogAccepted === true);
  const parecida = (k) => k !== clave && platform === 'win32' && k.replace(/\\/g, '/').toLowerCase() === clave.toLowerCase();
  const enLaExtension = !aprobada && Object.keys(proyectos).some((k) => parecida(k) && proyectos[k] && proyectos[k].hasTrustDialogAccepted === true);
  return { principal: m.principal, clave, archivo, aprobada, enLaExtension };
}

/**
 * Anota `clave` como aprobada en `archivo`, sin tocar lo demás: copia al lado, relee justo antes de reemplazar (si
 * cambió entre medio, vuelve a empezar), reemplaza de una vez con los permisos de antes y comprueba lo escrito.
 * `{ ok, copia }` o `{ ok: false, motivo }`.
 */
function anotarAprobada(archivo, clave, { ahora = Date.now() } = {}) {
  // un enlace se sigue: se reemplaza su destino, y el enlace queda como estaba
  try { archivo = fs.realpathSync(archivo); } catch (e) { if (e.code !== 'ENOENT') return { ok: false, motivo: `no pude resolver ${archivo} (${e.code || e.message})` }; }
  for (let i = 0; i < REINTENTOS; i += 1) {
    const l = leer(archivo);
    if (l.problema) return { ok: false, motivo: l.problema };
    const datos = l.datos;
    const proyectos = datos.projects && typeof datos.projects === 'object' && !Array.isArray(datos.projects) ? datos.projects : {};
    datos.projects = { ...proyectos, [clave]: { ...(proyectos[clave] || {}), hasTrustDialogAccepted: true } };
    let modo = 0o600;
    try { modo = fs.statSync(archivo).mode & 0o777; } catch (_) { /* archivo nuevo */ }
    const copia = l.texto === null ? null : `${archivo}.tycon-trust-${new Date(ahora).toISOString().replace(/[:.]/g, '-')}.bak`;
    const tmp = `${archivo}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(datos, null, 2)}\n`, { mode: modo });
      // Claude Code reescribe este archivo seguido: si cambió desde que se leyó, se vuelve a leer y a armar
      const ahoraDice = leer(archivo);
      if (ahoraDice.problema || ahoraDice.texto !== l.texto) { fs.unlinkSync(tmp); continue; }
      // la copia es el texto que se reemplaza ahora, el de este intento
      if (copia) {
        try { fs.writeFileSync(copia, l.texto, { mode: modo }); } catch (e) { fs.unlinkSync(tmp); return { ok: false, motivo: `no pude guardar la copia ${copia} (${e.code || e.message}): no escribí nada` }; }
      }
      fs.renameSync(tmp, archivo);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch (_) { /* ya no está */ }
      return { ok: false, motivo: `no pude escribir ${archivo} (${e.code || e.message}): quedó como estaba` };
    }
    const despues = leer(archivo);
    const p = !despues.problema && despues.datos.projects && despues.datos.projects[clave];
    if (!p || p.hasTrustDialogAccepted !== true) return { ok: false, motivo: `escribí ${archivo} pero al releerlo no está la aprobación (¿lo reescribió Claude Code al mismo tiempo?): volvé a correrlo` };
    return { ok: true, copia };
  }
  return { ok: false, motivo: `${archivo} cambió ${REINTENTOS} veces mientras lo escribía: no lo toqué; volvé a correrlo` };
}

/** El cuadro de la aprobación, armado como el de toda firma (owner-approvals.js `cuadroDe`). */
function cuadroDe({ clave, archivo, sesion }, oa) {
  return oa.cuadroDe({
    firma: FIRMA,
    destino: sesion,
    que: `aprobar el repo ${clave} para las sesiones de fondo de Claude Code (vale para todas sus copias)`,
    queHace: [`anota en ${archivo} que la carpeta ${clave} está aprobada (hasTrustDialogAccepted), sin tocar lo demás`],
    todoQueHace: true,
    siSaleMal: 'Claude Code abre sesiones en ese repo y en sus copias sin volver a preguntar, y lo que trae el repo (sus instrucciones, sus ganchos y sus servidores) corre en ellas',
    huella: crypto.createHash('sha256').update([FIRMA, clave, archivo, sesion].join('\0')).digest('hex').slice(0, 12),
    clickDelDueno: true,
    descripciones: ['el arnés lo anota como aprobado', 'no se escribe nada'],
  });
}

/** El proceso de la herramienta que lanzó el comando (`{ pid, inicio }`), o null si no está entre los padres. */
function herramientaDe(arbol, pid, ow) {
  if (!arbol) return null;
  const tool = ow.padres(arbol, pid).find(ow.esHerramienta);
  return tool ? { pid: tool.pid, inicio: tool.inicio } : null;
}

function pedido(cuadro, motivo) {
  return [
    `Esta carpeta la aprueba el dueño con un click en esta sesión (${motivo}).`,
    'Mostrale AskUserQuestion con una sola pregunta, sin cambiarle una letra:',
    cuadro.pregunta,
    `Las opciones: «${cuadro.opciones[0]}» y «${cuadro.opciones[1]}».`,
    'Con su click, repetí el mismo comando: lo verifica y lo anota. Un «aprobado» escrito no vale.',
  ].join('\n');
}

/**
 * Aprueba. `{ codigo, texto }`. `oa`, `ow`, `arbol`, `git`, `real` y `ahora` se pasan en las pruebas.
 */
function aprobar({ casa = casaPorDefecto(), env = process.env, carpeta, platform = process.platform, sesion = env.CLAUDE_CODE_SESSION_ID, cwd = process.cwd(), pid = process.pid, ahora = Date.now(), arbol, oa, ow, git, real } = {}) {
  const e = estado({ casa, env, carpeta, platform, git, real });
  if (e.problema) return { codigo: 2, texto: e.problema };
  if (e.aprobada) return { codigo: 0, texto: `${e.clave} ya está aprobada para las sesiones de fondo: no cambié nada.` };
  if (!SESION.test(String(sesion || ''))) return { codigo: 2, texto: 'no sé de qué sesión es (falta CLAUDE_CODE_SESSION_ID): se corre desde la sesión donde el dueño contesta el cuadro' };
  oa = oa || require(path.join(LIB, 'owner-approvals.js'));
  ow = ow || require(path.join(LIB, 'owner-window.js'));
  const cuadro = cuadroDe({ clave: e.clave, archivo: e.archivo, sesion }, oa);
  if (arbol === undefined) arbol = ow.arbolDeLaPlataforma(undefined, process.platform, { pid, herramientas: true });
  const herramienta = herramientaDe(arbol, pid, ow);
  if (!herramienta) return { codigo: 2, texto: arbol ? 'no lo lanzó la consola de una sesión de Claude Code: se corre desde la sesión donde el dueño contesta el cuadro' : 'no pude leer los procesos de la máquina, y sin ellos no sé de qué sesión es el click' };
  const r = oa.buscar({ casa, sesion, cuadro, coordinadora: oa.coordinadoraConfirmada(casa), ahora, cwd, herramienta, arbol });
  if (!r.ok) return r.noLeida ? { codigo: 2, texto: r.motivo } : { codigo: 1, texto: pedido(cuadro, r.motivo) };
  const c = oa.consumir(casa, r.aprobacion, { ahora, firma: FIRMA, sesion });
  if (!c.ok) return { codigo: 1, texto: pedido(cuadro, c.motivo) };
  const w = anotarAprobada(e.archivo, e.clave, { ahora });
  if (!w.ok) { oa.devolver(casa, r.aprobacion); return { codigo: 2, texto: w.motivo }; }
  const extra = e.enLaExtension ? ' (estaba aprobada en la extensión de VS Code con otra forma de la ruta, que la terminal no lee)' : '';
  return { codigo: 0, texto: `✓ ${e.clave} quedó aprobada para las sesiones de fondo, con todas sus copias${extra}. Copia de antes: ${w.copia || '(no había archivo)'}. Una sesión de Claude Code abierta puede reescribir el archivo con lo que tenía: si la sesión de fondo no abre, comprobalo con: node "${__filename}" check "${e.principal}"` };
}

function textoDelEstado(e) {
  if (e.problema) return e.problema;
  if (e.aprobada) return `${e.clave}: aprobada para las sesiones de fondo (vale para todas sus copias).`;
  const ext = e.enLaExtension ? ' Está aprobada en la extensión de VS Code con otra forma de la ruta, que la terminal no lee.' : '';
  return `${e.clave}: sin aprobar para las sesiones de fondo.${ext} El dueño la aprueba con un click: node "${__filename}" approve "${e.principal}"`;
}

module.exports = { carpetaPrincipal, claveDeTerminal, estado, anotarAprobada, aprobar, cuadroDe, archivoDeClaude, casaPorDefecto, FIRMA };

if (require.main === module) {
  const [cmd, carpeta, ...resto] = process.argv.slice(2);
  if (!['check', 'approve'].includes(cmd) || !carpeta || resto.length) {
    process.stderr.write('uso: trust-folder.js check <carpeta> | approve <carpeta>\n');
    process.exit(2);
  }
  if (cmd === 'check') {
    const e = estado({ carpeta: path.resolve(carpeta) });
    process.stdout.write(`${textoDelEstado(e)}\n`);
    process.exit(e.problema ? 2 : e.aprobada ? 0 : 1);
  }
  const r = aprobar({ carpeta: path.resolve(carpeta) });
  (r.codigo === 0 ? process.stdout : process.stderr).write(`${r.texto}\n`);
  process.exit(r.codigo);
}
