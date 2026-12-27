#!/usr/bin/env node
'use strict';
/**
 * advisor-liveness-on-change.js — cuando cambia la prosa de un revisor, se le toma el chequeo de vida
 * de ESE revisor, en el acto.
 *
 * ── POR QUÉ ────────────────────────────────────────────────────────────────────────
 * El chequeo de vida (`advisor-runner.js --liveness`) corre por CALENDARIO: martes y viernes a las 2 de
 * la mañana, toque alguien la prosa de un revisor o no. O sea que el momento en que un revisor se
 * rompe —cuando alguien le edita las instrucciones— y el momento en que nos enteramos están hasta
 * cuatro días separados, y en el medio ese revisor está auditando código de verdad, en silencio.
 *
 * Esto cierra esa distancia: el par canario del revisor tocado corre en el pre-commit del repo
 * donde vive su prosa (`~/.tycon/harness`, `agents/*.md`). Son 2 consultas y ~40 s, en un
 * commit que es raro y consecuente.
 *
 * ── LA DECISIÓN QUE LO HACE CREÍBLE ─────────────────────────────────────────────────────────────
 * 🔴 UN ROJO NO FRENA EL COMMIT POR SÍ SOLO. Con una sola corrida, el chequeo de vida NO distingue
 * un defecto de criterio de una moneda al aire — es una limitación de diseño, medida: los 2 rojos
 * que dio desde que existe fueron los DOS variación entre corridas, ninguno un defecto real. Un
 * gate que frena un commit por una moneda al aire se desactiva en una semana, y con él se va el día
 * que el rojo era de verdad.
 *
 * Entonces, ante un rojo, el propio gate CONFIRMA con 3 corridas de ese caso:
 *   · 3 de 3 en rojo  → es criterio: FRENA el commit (el revisor quedó roto por esta edición).
 *   · mixto           → es el CASO el que está mal diseñado, no el revisor: avisa y deja pasar.
 * Cuesta 3 consultas más, y sólo en el caso raro.
 *
 * ── QUÉ NO HACE, A PROPÓSITO ────────────────────────────────────────────────────────────────────
 * · No frena por plomería. Sin `claude`, sin red, sin sesión, timeout, o el corral escapándose →
 *   avisa fuerte y DEJA PASAR. Frenar un commit porque no había internet es la vía rápida a
 *   `--no-verify`, y ahí se pierde también el caso en que importaba.
 * · Pero un motor que CORRIÓ y no dejó su reporte (salió sin escribirlo, o lo dejó ilegible) no es
 *   «sigue vivo»: es un chequeo sin medir, y FRENA. Tampoco lo es un canario que falta en el reporte. «No pude
 *   correr» sigue dejando pasar: el motor no arrancó o se cortó por tiempo, salió sin reporte diciendo que no
 *   encuentra `claude` o que no tiene sesión, o salteó el caso con su constancia (le falta un servidor).
 * · No corre si el commit toca muchos revisores a la vez (`TOPE_REVISORES`): una edición masiva no
 *   es el caso que esto viene a cazar, y 2 consultas × N vuelve inusable el commit. Lo dice y
 *   sugiere el barrido completo.
 * · No mira revisores sin canario: eso ya lo denuncia `--liveness` al arrancar.
 *
 * Uso:
 *   node advisor-liveness-on-change.js <agents/foo.md> [...]   # lo llama el pre-commit de AgentSkills
 *   node advisor-liveness-on-change.js --selftest              # lógica pura, sin gastar un solo modelo
 *
 * Apagado: TYCON_NO_LIVENESS_PRECOMMIT=1. Con algún revisor que se hubiera mirado, queda una línea
 * `LIVENESS_PRECOMMIT_OFF` en bypass.log con la sesión: la revisión de la noche la cuenta como escape. Con `ci` lo apagan
 * los guiones del arnés que repiten el pre-commit, sin constancia.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const TCG = path.resolve(__dirname, '..', '..');
const CASES_DIR = path.join(TCG, 'scripts', 'controls-bench', 'cases', 'advisors');
const RUNNER = path.join(TCG, 'scripts', 'controls-bench', 'advisor-runner.js');
const TOPE_REVISORES = parseInt(process.env.TYCON_LIVENESS_REVIEWER_CAP || '3', 10);

/** De `agents/tycon-plugin-security-basics.md` al nombre del revisor. */
function advisorDeArchivo(p) {
  const b = path.basename(String(p || ''));
  return b.endsWith('.md') ? b.slice(0, -3) : null;
}

/** Los ids del par canario de un revisor, leídos de su archivo de casos. */
function canariosDe(advisor) {
  const f = path.join(CASES_DIR, `${advisor}.json`);
  let d;
  try { d = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (_) { return null; }
  const ids = (d.cases || []).filter((c) => c.canario === true).map((c) => c.id);
  return ids.length ? ids : null;
}

/**
 * El veredicto del gate a partir de lo que devolvió el motor. PURA a propósito: es la tabla de
 * decisión que hay que poder ejercer sin gastar un modelo (`--selftest`).
 *
 * @param {{code:number, rojos:Array<{key:string,clase:string}>}} primera  la corrida del par
 * @param {{flags:Array<boolean|null>}|null} confirmacion  las 3 corridas del caso rojo, si hubo
 * @returns {{accion:'pass'|'block'|'warn', motivo:string}}
 * (pasa · frena · avisa; la decisión no sale de este archivo)
 */
function decidir(primera, confirmacion) {
  if (primera.infra) return { accion: 'warn', motivo: `no se pudo medir (${primera.infra}) — el commit pasa, pero el revisor NO quedó verificado` };
  if (primera.sinReporte) return { accion: 'block', motivo: `el motor corrió (salió con ${primera.code}) pero no dejó su reporte: el revisor no quedó medido, y un chequeo sin medir no cuenta como vivo` };
  const sinMedir = primera.sinMedir || [];
  const faltan = sinMedir.filter((x) => !x.salteado);
  if (faltan.length) return { accion: 'block', motivo: `el motor corrió pero no midió ${faltan.map((x) => `${x.id} (${x.motivo})`).join(', ')}: un canario sin medir no cuenta como vivo` };
  if (!primera.rojos.length) {
    if (sinMedir.length) return { accion: 'warn', motivo: `no se pudo medir ${sinMedir.map((x) => `${x.id} (${x.motivo})`).join(', ')} — el commit pasa, pero el revisor NO quedó verificado entero` };
    return { accion: 'pass', motivo: 'el par canario salió verde' };
  }

  // Plomería: fuga del corral o corrida caída. No dice nada del criterio del revisor.
  const soloPlomeria = primera.rojos.every((r) => ['fuga', 'error', 'artefactos'].includes(r.clase));
  if (soloPlomeria) return { accion: 'warn', motivo: 'el rojo es de plomería, no de criterio — el commit pasa' };

  if (!confirmacion) return { accion: 'warn', motivo: 'hubo un rojo de criterio pero no se pudo confirmar con 3 ejecuciones — el commit pasa' };
  if (confirmacion.sinReporte) return { accion: 'block', motivo: `hubo un rojo de criterio y la confirmación corrió (salió con ${confirmacion.code}) pero no dejó su reporte: el rojo no quedó descartado` };
  const f = confirmacion.flags.filter((x) => x === true || x === false);
  if (!f.length) return { accion: 'warn', motivo: 'la confirmación no produjo ejecuciones válidas — el commit pasa' };
  const todasMal = confirmacion.todasMal;
  if (todasMal) return { accion: 'block', motivo: 'el revisor falló su caso canario en las 3 ejecuciones — esta edición lo rompió' };
  return { accion: 'warn', motivo: 'la confirmación salió MIXTA: el problema es el caso, no el revisor — el commit pasa' };
}

/** Corre el motor y devuelve {code, salida, infra}. `infra` ≠ null ⇒ el motor no arrancó o se cortó: no se pudo medir. */
function correr(args) {
  const r = spawnSync(process.execPath, [RUNNER, ...args], { windowsHide: true, encoding: 'utf8', timeout: 8 * 60 * 1000 });
  if (r.error) return { code: -1, infra: r.error.message, salida: '' };
  return { code: r.status, salida: `${r.stdout || ''}\n${r.stderr || ''}`, infra: null };
}

/**
 * Corre `fn` con una carpeta propia para los reportes del motor y la borra al terminar, pase lo que pase.
 * `mkdtemp` le da un nombre único dentro de la carpeta temporal del sistema (`os.tmpdir()`: la de cada usuario en Mac,
 * `%TEMP%` en Windows, `/tmp` en Linux), así que dos commits a la vez no se pisan y el borrado toca sólo la suya, por su
 * ruta exacta. Una ruta fija en `/tmp` no existe en Windows y la comparten todas las sesiones de la máquina.
 * Si la carpeta no se puede armar (la temporal no existe, disco lleno, sin permiso) es plomería: avisa, no corre `fn` y
 * el commit pasa, como cuando falta la herramienta.
 */
function conCarpetaPropia(fn) {
  let dir;
  try {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vida-precommit-'));
  } catch (e) {
    console.error(`⚠️  el chequeo de vida no corrió: no pude armar su carpeta temporal en ${os.tmpdir()} (${e.message}). El commit pasa.`);
    return undefined;
  }
  try {
    return fn(dir);
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) {
      console.error(`⚠️  no pude borrar la carpeta temporal del chequeo de vida (${dir}): ${e.message}`);
    }
  }
}

/**
 * Un motor que salió SIN reporte, ¿dijo que no pudo correr? Sólo las frases de la herramienta que falta o no tiene
 * sesión: una palabra suelta (`ENOENT`, `401`) también aparece en una ruta o en la caída por un archivo que falta, y
 * ésa no es plomería. Con `claude` ausente pero el motor entero, el motor sí escribe su reporte (cada caso con su
 * error), y lo lee `leerReporte`.
 */
function noPudoCorrer(salida) {
  return /spawn \S*(claude|codex)\S* ENOENT|(claude|codex): command not found|not authenticated|not logged in|invalid api key|401 unauthorized|authentication_error/i.test(String(salida || ''));
}

/** Lo que dijo el motor, para que el cartel muestre por qué no midió: sin los renglones de la pila (`at …`), los últimos. */
function colaDeSalida(salida, n = 6) {
  return String(salida || '').split('\n').map((l) => l.trimEnd()).filter((l) => l && !/^\s*at /.test(l)).slice(-n).map((l) => `   │ ${l}`);
}

/**
 * Lee el reporte que el motor acaba de escribir. `null` si no está, no se lee o no trae sus resultados: eso no es «sin
 * rojos». Si no, los rojos con su clase y los canarios que no quedaron medidos: `salteado` si el motor lo salteó con su
 * constancia (le falta un servidor en esta máquina), y si no, porque no está o no tiene veredicto.
 */
function leerReporte(archivo, advisor, ids) {
  let d;
  try { d = JSON.parse(fs.readFileSync(archivo, 'utf8')); } catch (_) { return null; }
  if (!d || typeof d.results !== 'object' || d.results === null || Array.isArray(d.results)) return null;
  const rojos = [];
  for (const [key, caso] of Object.entries(d.results)) {
    for (const [tool, v] of Object.entries((caso && caso.tools) || {})) {
      if (v && v.pass === false) rojos.push({ key, tool, clase: v.clase || 'criterio', flags: v.flags || [] });
    }
  }
  const sinMedir = [];
  for (const id of ids) {
    const caso = d.results[`${advisor}::${id}`];
    const v = caso && caso.tools && caso.tools.claude;
    if (v && v.skipped) sinMedir.push({ id, salteado: true, motivo: v.motivo || 'salteado' });
    else if (!v || typeof v.pass !== 'boolean') sinMedir.push({ id, salteado: false, motivo: v ? 'sin veredicto' : 'no está en el reporte' });
  }
  return { rojos, sinMedir };
}

function selftest() {
  const casos = [
    ['par verde → pasa', decidir({ rojos: [] }, null).accion === 'pass'],
    ['no se pudo medir → avisa, NO frena (sin red no se bloquea un commit)',
      decidir({ rojos: [], infra: 'sin sesión' }, null).accion === 'warn'],
    ['🔴 rojo de criterio confirmado 3/3 → FRENA',
      decidir({ rojos: [{ key: 'x', clase: 'criterio' }] }, { flags: [true, true, true], todasMal: true }).accion === 'block'],
    ['🔴 rojo de criterio con confirmación MIXTA → avisa, no frena (es el caso, no el revisor)',
      decidir({ rojos: [{ key: 'x', clase: 'criterio' }] }, { flags: [true, true, false], todasMal: false }).accion === 'warn'],
    ['una fuga del corral no frena un commit',
      decidir({ rojos: [{ key: 'x', clase: 'fuga' }] }, null).accion === 'warn'],
    ['una ejecución caída no frena un commit',
      decidir({ rojos: [{ key: 'x', clase: 'error' }] }, null).accion === 'warn'],
    ['🔴 el motor corrió y no dejó su reporte → FRENA (sin medir no es «sigue vivo»)',
      decidir({ rojos: [], infra: null, sinReporte: true, code: 0 }, null).accion === 'block'],
    ['no pudo correr y tampoco hay reporte → avisa, NO frena (gana «no pude correr»)',
      decidir({ rojos: [], infra: 'la herramienta no pudo correr', sinReporte: true, code: 1 }, null).accion === 'warn'],
    ['🔴 rojo de criterio y la confirmación corrió sin dejar reporte → FRENA',
      decidir({ rojos: [{ key: 'x', clase: 'criterio' }] }, { sinReporte: true, code: 1, flags: [], todasMal: false }).accion === 'block'],
    ['un reporte que no está no cuenta como «sin rojos»', leerReporte(path.join(__dirname, 'no-existe-este-reporte.json'), 'x', ['a']) === null],
    ['🔴 un canario que falta en el reporte → FRENA',
      decidir({ rojos: [], sinMedir: [{ id: 'a', salteado: false, motivo: 'no está en el reporte' }] }, null).accion === 'block'],
    ['un canario salteado con su constancia → avisa, NO frena',
      decidir({ rojos: [], sinMedir: [{ id: 'a', salteado: true, motivo: 'engram no está en el PATH' }] }, null).accion === 'warn'],
    ['«no pude correr» por la herramienta que falta, sí', noPudoCorrer('Error: spawn claude ENOENT')],
    ['«no pude correr» por un 401 en una ruta o un archivo que falta, no',
      !noPudoCorrer('/x/arnes--wt-T401/agents\nError: ENOENT: no such file or directory, open \'agents/x.md\'')],
    ['un rojo de criterio SIN confirmación no frena (no se bloquea sobre una sospecha)',
      decidir({ rojos: [{ key: 'x', clase: 'criterio' }] }, null).accion === 'warn'],
    ['criterio + plomería juntos: sigue siendo criterio y se confirma',
      decidir({ rojos: [{ key: 'x', clase: 'criterio' }, { key: 'y', clase: 'fuga' }] }, { flags: [true, true, true], todasMal: true }).accion === 'block'],
    ['el nombre del revisor sale del archivo', advisorDeArchivo('agents/tycon-plugin-security-basics.md') === 'tycon-plugin-security-basics'],
    ['un archivo que no es .md no da revisor', advisorDeArchivo('agents/README.txt') === null],
    ['un revisor real tiene canarios', Array.isArray(canariosDe('tycon-silent-failure-hunter'))],
    ['un revisor inventado no tiene canarios', canariosDe('no-existe-este-revisor') === null],
  ];
  let bad = 0;
  for (const [n, ok] of casos) { console.log(`${ok ? '✅' : '❌'} vida-on-change: ${n}`); if (!ok) bad++; }
  console.log(bad ? `❌ ${bad} rojos` : `✅ vida-on-change: ${casos.length}/${casos.length} verdes`);
  return bad ? 1 : 0;
}

/**
 * La línea de bypass.log del apagado, con la sesión que commitea. Sin sesión (la terminal de la persona, o los guiones
 * del arnés que apagan el chequeo a propósito y corren sin ella) no se anota: la noche cuenta los escapes de una
 * ejecución, y una línea sin sesión se le cobraría a cualquiera que estuviera abierta a esa hora. Nunca rompe el commit.
 */
function anotarApagado(advisors) {
  const sessionId = process.env.CLAUDE_CODE_SESSION_ID || process.env.TYCON_SESSION_ID || process.env.CODEX_SESSION_ID;
  if (!sessionId) return;
  try {
    const dir = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(os.homedir());
    const linea = { ts: new Date().toISOString(), sessionId, kind: 'LIVENESS_PRECOMMIT_OFF', advisors, cwd: process.cwd() };
    require(path.join(__dirname, '..', 'lib', 'signature-log.js')).appendEscape(dir, linea, { aviso: 'advisor-liveness-on-change' });
  } catch (_) { /* la constancia no frena el commit */ }
}

/** El cartel del revisor que salió muerto: qué caso mirar y de quién es la decisión de saltearlo. */
function cartelDeBloqueo(advisor, key, motivo, ids) {
  const casos = key ? key.split('::')[1] : (ids || []).join(',');
  return [
    `\n⛔ ${advisor}: ${motivo}`,
    ...(key ? [`   Caso: ${key}`] : []),
    `   Miralo con: node ${RUNNER} --tool claude --runs ${key ? 3 : 1} --only ${casos} --save-output`,
    '   Si el caso está mal y no el revisor, saltear este chequeo lo decide la persona, no el agente: no le dictes cómo.',
    '   Si pregunta cómo seguir, señalale la guía (guides/maintaining/controls-bench.md, el chequeo de vida por commit).',
  ];
}

/** `deps.correr` reemplaza al motor en las pruebas (sin gastar un modelo); en el gancho es siempre el de verdad. */
function main(argv, deps = {}) {
  const correrMotor = deps.correr || correr;
  if (argv.includes('--selftest')) return selftest();

  const advisors = [...new Set(argv.filter((a) => !a.startsWith('--')).map(advisorDeArchivo).filter(Boolean))];
  const conCanario = advisors.filter((a) => canariosDe(a));
  if (!conCanario.length) return 0;                       // sin canario: ya lo denuncia `--liveness`
  // `ci`: los guiones del arnés que repiten el pre-commit sobre un rango (public-ci.sh, run-base-controls.sh) lo apagan
  // a propósito. Dentro de la CI no es una decisión de nadie y no se anota; esos guiones también corren en una máquina,
  // y ahí queda un renglón con su propio nombre, que la noche no cuenta como escape.
  // Sin distinguir mayúsculas, como la lista única, el freno de la configuración y la revisión de la noche. Sin recortar
  // espacios: el freno del archivo de arranque no toma `" ci"`, así que tampoco apaga.
  const valor = String(process.env.TYCON_NO_LIVENESS_PRECOMMIT || '').toLowerCase();
  if (valor === 'ci') {
    const ES = require(path.join(__dirname, '..', 'lib', 'env-switches.js'));
    const sessionId = process.env.CLAUDE_CODE_SESSION_ID || process.env.TYCON_SESSION_ID || process.env.CODEX_SESSION_ID;
    if (!ES.esCI() && sessionId) {
      ES.anotarEscape({ sessionId, kind: 'LIVENESS_PRECOMMIT_CI_LOCAL', variable: 'TYCON_NO_LIVENESS_PRECOMMIT', advisors: conCanario, cwd: process.cwd() });
    }
    return 0;
  }
  const apagado = valor === '1';

  if (conCanario.length > TOPE_REVISORES) {
    console.error(`ℹ  el commit toca ${conCanario.length} revisores — el chequeo de vida por-commit no corre (tope ${TOPE_REVISORES}).`);
    console.error(`   Para una edición masiva conviene el barrido completo: node ${path.relative(process.cwd(), RUNNER)} --liveness`);
    return 0;
  }
  // después del tope: con más revisores el chequeo tampoco habría corrido, y apagarlo no saltea nada
  if (apagado) {
    anotarApagado(conCanario);
    return 0;
  }

  let frena = false;
  conCarpetaPropia((dir) => {
    for (const advisor of conCanario) {
      // un reporte por revisor, en una carpeta nueva: el de una ejecución anterior o el del revisor anterior no pasan
      // por el de éste
      const primeraJson = path.join(dir, `${advisor}-primera.json`);
      const confirmaJson = path.join(dir, `${advisor}-confirmacion.json`);
      const ids = canariosDe(advisor);
      console.error(`▸ chequeo de vida de ${advisor} (${ids.length} caso(s), ~40 s)…`);
      const r = correrMotor(['--liveness', '--tool', 'claude', '--runs', '1', '--only', ids.join(','), '--json', primeraJson]);
      const leido = r.infra ? null : leerReporte(primeraJson, advisor, ids);
      // sin reporte, dijo que no encuentra la herramienta o que no tiene sesión: es plomería, como no arrancar
      const infra = r.infra || (!leido && noPudoCorrer(r.salida) ? 'la herramienta no pudo correr' : null);
      const rojos = (leido && leido.rojos) || [];
      const primera = { rojos, infra, sinReporte: !infra && !leido, sinMedir: leido ? leido.sinMedir : [], code: r.code };

      let confirmacion = null;
      const deCriterio = rojos.filter((x) => x.clase === 'criterio');
      if (deCriterio.length) {
        console.error(`▸ salió rojo — confirmando con 3 ejecuciones antes de decidir (un rojo de una ejecución es una SOSPECHA)…`);
        const idRojo = deCriterio[0].key.split('::')[1];
        const c = correrMotor(['--tool', 'claude', '--runs', '3', '--only', idRojo, '--json', confirmaJson]);
        const rc = c.infra ? null : leerReporte(confirmaJson, advisor, [idRojo]);
        if (rc || (!c.infra && !noPudoCorrer(c.salida))) {
          const v = rc && rc.rojos.find((x) => x.key === deCriterio[0].key);
          // sin reporte, o con el caso que no está ni salteado: la confirmación corrió y no midió
          const noMidio = !rc || rc.sinMedir.some((x) => !x.salteado);
          // Rojo en las 3: el motor lo reporta como rojo NO inestable (mixto ⇒ clase 'inestable').
          confirmacion = { flags: (v && v.flags) || [], todasMal: !!v && v.clase !== 'inestable', sinReporte: noMidio, code: c.code, salida: c.salida };
        }
      }

      const { accion, motivo } = decidir(primera, confirmacion);
      if (accion === 'block') {
        for (const l of cartelDeBloqueo(advisor, deCriterio.length ? deCriterio[0].key : null, motivo, ids)) console.error(l);
        // sin reporte, lo que dijo el motor es lo único que explica por qué
        const salidaSinMedir = primera.sinReporte || (primera.sinMedir || []).some((x) => !x.salteado) ? r.salida : (confirmacion && confirmacion.sinReporte ? confirmacion.salida : null);
        if (salidaSinMedir !== null) for (const l of colaDeSalida(salidaSinMedir)) console.error(l);
        frena = true;
      } else if (accion === 'warn') {
        console.error(`⚠️  ${advisor}: ${motivo}`);
      } else {
        console.error(`✅ ${advisor}: sigue vivo`);
      }
    }
  });
  return frena ? 1 : 0;
}

if (require.main === module) {
  try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
  // con los modos de trabajo, una variable de la máquina no apaga este chequeo (mode-switches.js)
  try { require('../../skills/tycon-pipeline/scripts/lib/mode-switches.js').dropMachineSwitches({ repo: process.cwd() }); } catch (e) { process.stderr.write(`⚠️  no pude mirar las variables de la máquina (${e.message})\n`); }
  process.exit(main(process.argv.slice(2)));
}
module.exports = { decidir, advisorDeArchivo, canariosDe, cartelDeBloqueo, conCarpetaPropia, leerReporte, noPudoCorrer, main };
