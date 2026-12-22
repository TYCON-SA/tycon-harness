'use strict';
// Las zonas protegidas del estado y del arnés instalado, para el freno de escrituras: los registros del estado que un
// comando borra o mueve, uno por registro (los usa bash-gate-commands.js), y si un destino cae en una zona, tal cual o
// por un comodín (`zonaProtegida`, la usa on-bash-write-gate.js). Viven aparte para que esos archivos queden debajo del
// tope de tamaño. Los otros módulos del freno se piden al llamar, no al cargar: bash-gate-commands.js carga este módulo.
const fs = require('fs');
const path = require('path');
const zonaTocada = (...a) => require('./bash-gate-commands.js').zonaTocada(...a);
const comodinDelShell = (...a) => require('./bash-gate-expansions.js').comodinDelShell(...a);

/**
 * Lo que el comando borra o mueve del registro de las sesiones que abrió la coordinadora (`coordination/launched.json`, de
 * cualquier estado): sacar un renglón deja a esa sesión preguntarle a la persona. Sin interruptor.
 */
function lanzadasTocadas(cmd, cwd, stateDir) {
  const { isLaunchedSessionsRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: path.join('coordination', 'launched.json'), nombres: [path.join('coordination', 'launched.json')], pieza: isLaunchedSessionsRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])coordination[\\/]launched\.json(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve del buzón de la oficina (`office/inbox`, `tomados`, `usados` y el registro, de cualquier
 * estado): borrar lo usado devuelve un mensaje ya gastado, y mover algo al buzón finge uno de la persona. Sin interruptor.
 */
function buzonTocado(cmd, cwd, stateDir) {
  const { isOfficeMailboxRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  const { isInside } = require('./atdd-preedit.js');
  const installedTree = require('./installed-tree.js');
  const oficinas = [...new Set([stateDir, installedTree.realPath(stateDir)].filter(Boolean))].map((b) => path.join(b, 'office'));
  // por la ruta (el estado de cualquier cuenta) o por estar en el buzón de este estado, se llame como se llame su carpeta
  const pieza = (r) => isOfficeMailboxRecord(r) || oficinas.some((o) => r === path.join(o, 'messages.jsonl') || r === path.join(o, 'messages.jsonl.1')
    || ['inbox', 'tomados', 'usados', 'vigilantes'].some((n) => r === path.join(o, n) || isInside(path.join(o, n), r)));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: path.join('office', 'inbox'), nombres: ['office'], pieza,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])office[\\/](?:inbox|tomados|usados|vigilantes|messages\.jsonl(?:\.1)?)(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve del registro de los críticos que reportaron los revisores (`reported-criticals/`, de
 * cualquier estado): borrar un renglón es borrar lo que dijo un revisor. Sin interruptor.
 */
function criticosTocados(cmd, cwd, stateDir) {
  const { isReportedCriticalsRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'reported-criticals', nombres: ['reported-criticals'], pieza: isReportedCriticalsRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])reported-criticals(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve del registro de corridas de los revisores (`advisor-runs/`, de cualquier estado): el
 * cierre lo lee para ver lo que dijo un revisor fuera del registro de críticos, y borrarlo es saltear esa revisión. El
 * subcomando `pipeline.js advisor-runs` no es una ruta y no cuenta. Sin interruptor.
 */
function corridasDeRevisoresTocadas(cmd, cwd, stateDir) {
  const { isAdvisorRunsRecord } = require('./story-gate.js');
  // `pipeline.js advisor-runs` es un subcomando que lee el registro, no una ruta: se saca antes de buscar la palabra
  // (sólo si `pipeline.js` es lo que corre node: `rm pipeline.js advisor-runs` borra la carpeta)
  // (con opciones de node antes del guion, y con la ruta entre comillas si tiene espacios)
  cmd = String(cmd || '').replace(/(\bnode(?:\.exe)?["']?(?:\s+-{1,2}[\w-]+(?:=[^\s;&|]*)?)*\s+(?:"[^"]*pipeline\.js"|'[^']*pipeline\.js'|[^\s;&|'"]*pipeline\.js)\s+)advisor-runs(?![\w.\/-])/gi, '$1(subcomando)');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(cmd);
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'advisor-runs', nombres: ['advisor-runs'], pieza: isAdvisorRunsRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])advisor-runs(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve de las fotos de lo protegido (`write-photos/`, de cualquier estado): sin la foto, lo
 * que escribió el comando no se compara con nada. Lo que se escribe ahí lo frena el freno del estado. Sin interruptor.
 */
function fotosTocadas(cmd, cwd, stateDir) {
  const { isWritePhotosRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'write-photos', nombres: ['write-photos'], pieza: isWritePhotosRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])write-photos(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve de la revisión automática del plan (`plan-review/`, de cualquier estado): el pedido, el
 * resultado del corredor y la constancia con el veredicto. Moverlo o borrarlo deja otra constancia en su lugar. Lo que
 * se escribe ahí lo frena el freno del estado; pasan sólo `marker.js plan-review` y el corredor del pase del arnés
 * (`corredorDelPase`). Sin interruptor.
 */
function revisionDelPlanTocada(cmd, cwd, stateDir) {
  const { isPlanReviewRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'plan-review', nombres: ['plan-review'], pieza: isPlanReviewRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])plan-review[\\/](?![\w.-]*\.md\b)/i.test(t) });
}

/**
 * Los tramos de una ruta absoluta para Windows (`C:\…`, `\\srv\share\…`, `\…`) leyendo como escape de bash cada barra
 * invertida que puede serlo: adentro de un corchete abierto o delante de `*`, `?`, `[`, `]` o `\`. Las demás separan
 * carpetas. Es la lectura de bash de un destino que ya pasó por `resolveTarget`: `~/.c/.tycon-pipelin[e\]]/x` llega como
 * `C:\casa\.c\.tycon-pipelin[e\]]\x`, y el `\]` es un escape, no una carpeta (T-1486). Null si no es absoluta o no
 * tiene barras invertidas: las otras lecturas ya alcanzan.
 */
function tramosConEscapes(p) {
  const s = String(p);
  if (!s.includes('\\')) return null;
  let i = 0;
  let raiz = '';
  const unc = /^\\\\[^\\/]+[\\/][^\\/]+/.exec(s);
  if (unc) { raiz = unc[0]; i = raiz.length; } else if (/^[A-Za-z]:/.test(s)) { raiz = s.slice(0, 2); i = 2; } else if (!/^[\\/]/.test(s)) return null;
  const tramos = [raiz];
  let actual = '';
  let enClase = false;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && (enClase || /[*?[\]\\]/.test(s[i + 1]))) { actual += c + s[++i]; continue; }
    if (c === '\\' || c === '/') { if (actual) tramos.push(actual); actual = ''; enClase = false; continue; }
    if (c === '[' && !enClase) enClase = true;
    else if (c === ']' && enClase) enClase = false;
    actual += c;
  }
  if (actual) tramos.push(actual);
  return tramos;
}

// Las lecturas con escapes de un comodín desde `base`, para `expandirComodin`: en Windows los lectores le pasan el destino
// ya resuelto, y ahí la barra invertida de un escape quedó igual que un separador (T-1486). Ninguna, o la de arriba
function conEscapes(p, base) {
  const t = tramosConEscapes(path.isAbsolute(p) ? p : path.join(base, p));
  return t ? [t] : [];
}

/**
 * Las rutas que un comodín (`specs/*.md`, `specs/story-2.?`) nombra en el disco, desde `base` (hasta 200 en cada
 * tramo). Si se le pasa `aviso`, `aviso.recortado` queda en true cuando algún tramo pasó de 200. `plataforma`: la de la
 * máquina; otra, para las pruebas.
 *
 * Fuera de Windows la barra invertida escapa el carácter que sigue: `[1\]]` es la clase de `1` y `]`, y `/` separa
 * carpetas. En Windows el texto puede ir a PowerShell (Codex llega como `Bash`), donde la barra invertida separa
 * carpetas, o al bash de Git, donde escapa: se juntan las dos lecturas, porque lo que nombra cualquiera puede ser lo que
 * el comando escribe. En la de bash sólo el comodín se lee como bash: la carpeta de partida va tal cual. Con
 * `sinLaDePowerShell`, en Windows sólo las lecturas de bash: quien la pide ya leyó la otra.
 */
function expandirComodin(patron, base, aviso, { ocultos = false, plataforma = process.platform, sinLaDePowerShell = false } = {}) {
  const enWindows = plataforma === 'win32';
  const p = String(patron);
  const partes = (path.isAbsolute(p) ? p : path.join(base, p)).split(enWindows ? /[\\/]+/ : /\/+/);
  if (!enWindows) return tramosDelComodin(partes, aviso, ocultos);
  const lecturas = [...(sinLaDePowerShell ? [] : [partes]), tramosDeBash(p, base), ...conEscapes(p, base)];
  return [...new Set(lecturas.flatMap((t) => tramosDelComodin(t, aviso, ocultos)))];
}

// las barras con que bash separa carpetas: `/`, también escapada (`\/`), salvo la que sigue a una barra invertida escapada
const BARRAS_DE_BASH = /(?:(?<!\\)\\)?\/+/;

/** Los tramos del comodín como los lee el bash de Git: absoluto con `/`, `\/`, `C:` o `/c/`; si no, tras `base`. */
function tramosDeBash(p, base) {
  const tramos = p.split(BARRAS_DE_BASH);
  if (tramos[0] === '' && /^\\?[A-Za-z]$/.test(tramos[1] || '')) return [`${tramos[1].slice(-1).toUpperCase()}:`, ...tramos.slice(2)];
  if (tramos[0] === '' || /^[A-Za-z]:$/.test(tramos[0])) return tramos;
  // la carpeta de partida es una ruta, no un comodín
  const [raiz, ...resto] = String(base).split(/[\\/]+/);
  return [raiz, ...resto.map((t) => t.replace(/[\\*?[]/g, '\\$&')), ...tramos];
}

/** Las rutas que nombran los tramos de un comodín (el primero, la raíz o la unidad), hasta 200 en cada tramo. */
function tramosDelComodin(partes, aviso, ocultos) {
  let actuales = [partes[0] === '' ? path.sep : `${partes[0]}${path.sep}`];
  for (const parte of partes.slice(1)) {
    if (!parte) continue;
    const sig = [];
    const comodin = /[*?[]/.test(parte) ? comodinDelShell(parte) : null;
    for (const dir of actuales) {
      if (!comodin) { sig.push(path.join(dir, parte.replace(/\\(.)/g, '$1'))); continue; }
      let nombres = [];
      try { nombres = fs.readdirSync(dir); } catch { continue; }
      // un `\.` al comienzo pide los ocultos igual que un `.`
      for (const n of nombres) if (comodin.test(n) && (ocultos || !n.startsWith('.') || /^\\?\./.test(parte))) sig.push(path.join(dir, n));
    }
    if (aviso && sig.length > 200) aviso.recortado = true;
    actuales = sig.slice(0, 200);
    if (!actuales.length) break;
  }
  return actuales.filter((p) => fs.existsSync(p));
}

/**
 * Las suites que nombra un comodín de `node --test` desde `base`. Con comodín sólo en el último tramo (`dir/*.test.js`,
 * lo común) se lista la carpeta hasta SUITES_DEL_COMODIN archivos; si no, lo que da `expandirComodin`. Un `null` en la
 * lista dice que quedaron archivos sin mirar.
 *
 * En Windows una barra invertida delante de `*`, `?`, `[`, `]` o otra barra puede ser un escape del bash de Git
 * (`a\[1].test.js`, T-1486) o el separador de PowerShell (`muchas\*.test.js`): valen las dos lecturas. La de PowerShell es
 * la carpeta listada, sin el tope de 200 de cada tramo de `expandirComodin`: con ese tope, 230 suites inocuas en una
 * carpeta quedaban «sin mirar» y el freno frenaba. Las de bash pasan por `expandirComodin`, con su tope.
 */
const SUITES_DEL_COMODIN = 5000;
function suitesDelComodin(patron, base, plataforma = process.platform) {
  const absoluto = path.isAbsolute(patron) ? patron : path.join(base, patron);
  const dir = path.dirname(absoluto);
  const ultimo = path.basename(absoluto);
  const listar = () => {
    let nombres;
    try { nombres = fs.readdirSync(dir); } catch { return []; }
    const re = comodinDelShell(ultimo);
    const out = nombres.filter((n) => re.test(n) && (!n.startsWith('.') || /^\\?\./.test(ultimo))).map((n) => path.join(dir, n));
    return out.length > SUITES_DEL_COMODIN ? [...out.slice(0, SUITES_DEL_COMODIN), null] : out;
  };
  const conBarraAmbigua = plataforma === 'win32' && /\\(?=[*?[\]\\])|\[[^\]]*\\/.test(patron);
  const carpetaSinComodin = !/[*?[]/.test(dir);
  if (carpetaSinComodin && !conBarraAmbigua) return listar();
  const aviso = {};
  const deLaCarpeta = carpetaSinComodin ? listar() : [];
  const out = expandirComodin(patron, base, aviso, { plataforma, sinLaDePowerShell: carpetaSinComodin });
  const todas = [...new Set([...deLaCarpeta.filter((x) => x !== null), ...out])];
  return aviso.recortado || deLaCarpeta.includes(null) ? [...todas, null] : todas;
}

/**
 * Las preguntas sobre la zona protegida (el estado del pipeline, el árbol instalado del arnés y los registros firmados)
 * para un comando que corre en `cwd`. No decide: contesta sobre una ruta, y el freno frena o deja pasar.
 *   protegido(abs)                 la ruta está adentro de una zona (`protegido.zonas()` y `zonas()` las listan)
 *   zonaQueAlcanzaElComodin(abs)   la zona adonde puede llegar un destino con comodines, o null
 *   conLlaves(valor)               las rutas de cada alternativa de `{a,b}`
 *   keep(t)                        si el freno tiene que mirar ese destino
 */
function zonaProtegida({ cmd, cwd, stateDir, stateReal, installedRoots }) {
  const installedTree = require('./installed-tree.js');
  const { isInside } = require('./atdd-preedit.js');
  const { signedRecordKind } = require('./story-gate.js');
  const { expandirRuta } = require('./command-vars.js');
  const { logHookError } = require('./bash-gate-net.js');
  const { expandirLlaves } = require('./bash-gate-words.js');
  const { comodinDelShell, resolveTarget } = require('./bash-gate-expansions.js');
  const protegido = (abs) => {
    const real = installedTree.realPath(abs);
    return isInside(stateDir, abs) || isInside(stateReal, real) || installedTree.inside(installedRoots, real, { real: true })
      || signedRecordKind(abs) !== null || signedRecordKind(real) !== null;
  };
  // La zona protegida (el estado o el árbol instalado) adonde puede llegar un destino con un carácter que el shell expande
  // (`*`, `?`, `[`, `{`, `(` de zsh), o null. Sin contar tramos: cualquiera de esos caracteres a la altura de una zona, de
  // una carpeta que la contiene o adentro de ella llega (llaves de secuencia, `(o)` y `**` de zsh, `~+`…). Un tramo que
  // empieza con `.` y nombra `..` sube hasta la raíz. Lo que el comodín nombra hoy en el disco, ocultos incluidos, se mira
  // por ruta real (un enlace al estado). Frena de más un comodín escrito en la casa o en la carpeta del arnés.
  const zonas = () => [stateDir, stateReal, ...installedRoots, ...installedRoots.map((r) => installedTree.realPath(r))];
  protegido.zonas = zonas;
  const zonaQueAlcanzaElComodin = (abs) => {
    // lo que no se sabe (un `$(…)`, comillas invertidas, una variable sin resolver) puede ser cualquier texto: cuenta como
    // `*`. Un `$(…)` sin cerrar es una palabra que el lector cortó en un blanco (`$(date +%F).log` llega como `$(date`):
    // se juzga con la palabra entera, más abajo
    let texto = String(abs);
    if ((texto.match(/\$\(/g) || []).length > (texto.match(/\)/g) || []).length || (texto.match(/`/g) || []).length % 2) return null;
    // lo desconocido cuenta como `*` sólo si el destino ya tiene un comodín (`est?do$(true)`); sin comodín (`$R/src/x.cs`)
    // es un destino sin resolver, que juzga la opción B
    const DESCONOCIDO = '\u0001';
    for (let v = 0; v < 8 && /\$\(/.test(texto); v++) texto = texto.replace(/\$\([^()]*\)/g, DESCONOCIDO);
    texto = texto.replace(/`[^`]*`/g, DESCONOCIDO).replace(/\$\{[^}]*\}|\$[A-Za-z_][A-Za-z0-9_]*/g, DESCONOCIDO);
    // (en cualquier tramo, si algún tramo trae comodín: `~/.c*/estado$NOSE/x` también llega)
    // un tramo entero desconocido puede quedar vacío (y volver absoluta la ruta: `$NOSE/Users/…`), traer barras o `..`:
    // cuenta como si subiera hasta la raíz
    let desconocidoEntero = false;
    if (/[*?[{(]/.test(texto)) {
      // (también sólo con puntos al lado: `$NOSE.` puede quedar `.` o `..`)
      const ENTERO = /(^|[\\/])(?=[.\u0001]*\u0001)[.\u0001]+(?=[\\/]|$)/g;
      desconocidoEntero = new RegExp(ENTERO.source).test(texto);
      texto = texto.replace(ENTERO, '$1**').split(DESCONOCIDO).join('*');
    }
    // en Windows, también la lectura de bash del destino ya resuelto: una barra invertida puede ser un escape (`[e\]]`)
    // que la resolución volvió separador (T-1486)
    const lecturas = [texto.split(process.platform === 'win32' ? /[\\/]+/ : /\/+/)];
    if (process.platform === 'win32') { const t = tramosConEscapes(texto); if (t) lecturas.push(t); }
    for (const partes of lecturas) {
      const z = zonaDeLosTramos(partes, abs, texto, desconocidoEntero);
      if (z !== null) return z;
    }
    // en el disco, las llaves y los paréntesis de zsh se miran como `*` (nombran de más, nunca de menos)
    let enDisco = texto;
    // de adentro hacia afuera (`{x,l{1..1}}`), con tope: cada vuelta saca un nivel
    for (let v = 0; v < 8 && /[{(]/.test(enDisco); v++) enDisco = enDisco.replace(/\{[^{}]*\}/g, '*').replace(/\([^()]*(?:\)|$)/g, '*');
    enDisco = enDisco.replace(/\*{2,}/g, '*');
    if (!/[*?[]/.test(enDisco)) return null;
    try { for (const m of expandirComodin(enDisco, cwd, {}, { ocultos: true })) if (protegido(m)) return stateDir; } catch (e) { logHookError(e); }
    return null;
  };
  // La zona a la que llegan los tramos de un destino con comodín, o null
  const zonaDeLosTramos = (partes, abs, texto, desconocidoEntero) => {
    const i = partes.findIndex((p) => /[*?[{(]/.test(p));
    if (i < 0) return null;
    // en Windows la ruta ya resuelta perdió la barra del escape (`.oculta/\.*` llega como `.oculta\.*`): un tramo que el
    // comando trae sólo escapado se lee como en los demás, donde `\.*` no empieza con `.`. En PowerShell, donde esa barra
    // separa carpetas, `.*` tampoco nombra `..`
    const sinEscape = (p) => new RegExp(`(?:^|[\\s/'"=])${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(String(cmd));
    // con comillas o llaves en el comando, el tramo puede llegar sin escape por otro camino (`"."*`, `{\.*,.*}`): no cuenta
    const soloEscapado = (p) => process.platform === 'win32' && !/["'{}]/.test(String(cmd)) && String(cmd).includes(`\\${p}`) && !sinEscape(p);
    const nombraPadre = (p) => /^\./.test(p) && /[*?[]/.test(p) && !soloEscapado(p) && (() => { try { return comodinDelShell(p).test('..'); } catch { return true; } })();
    const P = process.platform === 'win32' ? path.win32 : path;
    // un `..` después del comodín sube desde donde el comodín cayó (un enlace: `l?/../x` sube desde el destino del enlace)
    // unas llaves con una barra adentro Y otras llaves anidadas (`{x,l{1..1}/active}`: la expansión de llaves con coma no
    // las abre), o más de cuatro niveles: nombran tramos que no se pueden contar, como si subieran hasta la raíz. Con una
    // barra y sin anidar (`{v1/a.txt,v2/a.txt}`) cada alternativa ya se juzga por su cuenta
    let hondo = 0;
    let llaveRara = false;
    let barraEnGrupo = false;
    let anidado = false;
    for (const ch of String(abs)) {
      if (ch === '{') { hondo++; if (hondo > 1) anidado = true; if (hondo > 4) llaveRara = true; }
      else if (ch === '}') {
        hondo = Math.max(0, hondo - 1);
        if (hondo === 0) { if (barraEnGrupo && anidado) llaveRara = true; barraEnGrupo = false; anidado = false; }
      } else if (hondo > 0 && (ch === '/' || ch === '\\')) barraEnGrupo = true;
    }
    if (hondo > 0 && barraEnGrupo && anidado) llaveRara = true;
    const sube = llaveRara || desconocidoEntero || partes.slice(i).some((p) => nombraPadre(p) || p === '..');
    const fijo = sube ? P.parse(texto).root || P.sep : P.normalize(partes.slice(0, i).join(P.sep) || P.sep);
    const resto = partes.slice(i).filter(Boolean);
    // `**` y `(a|b)` de zsh (o un `(` sin cerrar: el `|` corta la palabra) llegan a cualquier profundidad
    const anda = resto.some((p) => p.includes('**') || /\([^)]*(?:\||$)/.test(p));
    const sinMay = process.platform === 'darwin' || process.platform === 'win32';
    const igual = (a1, b1) => (sinMay ? String(a1).toLowerCase() === String(b1).toLowerCase() : a1 === b1);
    // un tramo del patrón puede nombrar ese tramo de la zona: llaves y paréntesis cuentan como `*` (de más, nunca de menos)
    // las llaves con coma se abren en sus alternativas (`{repo,muchos}` no nombra `estado`); las de secuencia, como `*`
    const puedeNombrar = (seg, comp) => (/\{[^{}]*,[^{}]*\}/.test(seg) ? expandirLlaves(seg) : [seg]).some((alt) => puedeNombrarUno(alt, comp));
    const puedeNombrarUno = (seg, comp) => {
      let patron = seg;
      for (let v = 0; v < 8 && /[{(]/.test(patron); v++) patron = patron.replace(/\{[^{}]*\}/g, '*').replace(/\([^()]*\)?/g, '*');
      patron = patron.replace(/[{}()]/g, '*');
      if (!/[*?[]/.test(patron)) return igual(seg, comp);
      // el comodín del shell compara con los nombres del disco tal cual (`[!E]stado` nombra `estado`); lo que dan las
      // llaves es texto literal, que en Mac y Windows llega igual con otras mayúsculas (`ESTAD{O..O}`)
      try {
        if (comodinDelShell(patron).test(comp)) return true;
        if (!sinMay) return false;
        // en Mac y Windows, además, sin distinguir mayúsculas y de más: una clase negada (`[!E]`) cuenta como cualquier
        // carácter, así ninguna lectura sin mayúsculas nombra de menos
        let re = '';
        for (let k = 0; k < patron.length; k++) {
          const ch = patron[k];
          if (ch === '*') { re += '.*'; continue; }
          if (ch === '?') { re += '.'; continue; }
          if (ch === '\\' && k + 1 < patron.length) { re += patron[++k].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'); continue; }
          if (ch === '[') {
            const cierre = patron.indexOf(']', k + 2);
            if (cierre > 0) {
              const cuerpo = patron.slice(k + 1, cierre);
              k = cierre;
              if (/^[!^]/.test(cuerpo) || cuerpo.includes('[:')) { re += '.'; continue; }
              re += `[${cuerpo.replace(/\\/g, '\\\\').replace(/\]/g, '\\]')}]`;
              continue;
            }
          }
          re += ch.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
        }
        return new RegExp(`^${re}$`, 'i').test(comp);
      } catch { return true; }
    };
    for (const z of zonas()) {
      if (!z) continue;
      if (isInside(z, fijo)) return z;
      if (!isInside(fijo, z)) continue;
      if (sube || anda) return z;
      // la zona queda a `rel` tramos del tramo fijo: el patrón llega si tiene esa cantidad o más y cada tramo puede nombrar
      // el de la zona (`*.log` en la casa no nombra `.tycon`; `est?do` sí nombra `estado`)
      const rel = P.relative(fijo, z).split(P.sep).filter(Boolean);
      if (resto.length >= rel.length && rel.every((comp, k) => puedeNombrar(resto[k], comp))) return z;
    }
    return null;
  };
  // Las rutas de un destino con llaves (`{a,b}`, `{..,x}`, `{<estado>,x}`): cada alternativa, resuelta por su cuenta
  const conLlaves = (valor) => (/\{[^{}]*,[^{}]*\}/.test(String(valor))
    ? expandirLlaves(String(valor)).map((x) => resolveTarget(x, cwd, process.platform, { homeVariable: true })) : []);
  // un `.md` también se mira en un `sed -i`: puede ser una historia en borrador (el freno de historia sin validar)
  // (con las variables del comando expandidas: `sed -i … "$F"` con `F=story.md`)
  const keep = (t) => {
    const { valor, parcial } = expandirRuta(cmd, t, { alternativas: true, parcial: true });
    const abs = resolveTarget(valor, cwd, process.platform, { homeVariable: true });
    return /\.md$/i.test(t) || /\.md$/i.test(String(valor)) || protegido(abs) || zonaQueAlcanzaElComodin(abs) !== null
      || (parcial != null && protegido(resolveTarget(parcial, cwd, process.platform, { homeVariable: true })))
      || conLlaves(valor).some((x) => protegido(x) || zonaQueAlcanzaElComodin(x) !== null);
  };
  return { protegido, zonas, zonaQueAlcanzaElComodin, conLlaves, keep };
}

/**
 * El cartel del primer registro del estado que el comando borra o mueve, en el orden en que el freno los mira (las
 * aprobaciones de la persona, las marcas de las constancias dadas en la terminal, el modo de trabajo, las sesiones que
 * abrió la coordinadora, el buzón de la oficina, los críticos reportados, las corridas de los revisores, las fotos de lo
 * protegido y la revisión del plan), o el de las constancias que toca; null si no toca ninguno. Sin interruptor. El que
 * alcanza uno de los cuatro registros con `directo` sólo por una carpeta de arriba borra el estado entero, con los
 * marcadores: recibe el cartel del estado, que dice cómo se cierra una ejecución (con el freno del carril apagado, el
 * del registro).
 */
function registroProtegidoTocado({ cmd, cwd, stateDir, installedRoots, laneOff, constancias, via }) {
  const sg = require('./story-gate.js');
  if (constancias.length) {
    // el registro del arnés y la carpeta de una ejecución son estado del pipeline; lo demás, su constancia
    const kind = constancias.map((c) => sg.signedRecordKind(String(c).replace(/ \(.*\)$/, ''))).find(Boolean)
      || (constancias.some((c) => /(^|[\\/])gates\.log$|\(no se puede ver qué trae lo que se descomprime\)$/.test(String(c))) ? 'state-dir' : 'control-approvals');
    return sg.blockMessage({ kind }, { filePath: constancias[0], via });
  }
  const C = require('./bash-gate-commands.js');
  const registros = [
    ['owner-approvals', () => C.aprobacionesTocadas(cmd, cwd, stateDir), (a) => /(^|[^\w.-])owner-approvals(?![\w.-])/i.test(a)],
    ['terminal-acknowledgments', () => C.marcasDeTerminalTocadas(cmd, cwd, stateDir), (a) => /(^|[^\w.-])terminal-acknowledgments(?![\w.-])/i.test(a)],
    ['work-mode-choices', () => C.eleccionesDeModoTocadas(cmd, cwd, stateDir), (a) => /(^|[^\w.-])work-mode-choices(?![\w.-])/i.test(a)],
    ['launched-sessions', () => lanzadasTocadas(cmd, cwd, stateDir)],
    ['office-mailbox', () => buzonTocado(cmd, cwd, stateDir), (a) => /(^|[^\w.-])office[\\/](?:inbox|tomados|usados|messages\.jsonl)/i.test(a) || /[\\/]office[\\/]?$/.test(a)],
    ['reported-criticals', () => criticosTocados(cmd, cwd, stateDir)],
    ['advisor-runs', () => corridasDeRevisoresTocadas(cmd, cwd, stateDir)],
    ['write-photos', () => fotosTocadas(cmd, cwd, stateDir)],
    // también con un `--out` que no es el del corredor del pase
    ['plan-review', () => { const ajena = require('./bash-gate-targets.js').salidaAjenaALaRevision(cmd, cwd, stateDir, installedRoots); return ajena ? [ajena] : revisionDelPlanTocada(cmd, cwd, stateDir); }],
  ];
  for (const [kind, tocados, directo] of registros) {
    const lista = tocados();
    if (!lista.length) continue;
    const marcadores = directo && !laneOff && !lista.some((a) => directo(String(a))) ? C.marcadoresTocados(cmd, cwd, stateDir) : [];
    return marcadores.length ? sg.markerDeleteMessage(marcadores, via) : sg.blockMessage({ kind }, { filePath: lista[0], via });
  }
  return null;
}

module.exports = { registroProtegidoTocado, zonaProtegida, tramosConEscapes, conEscapes, expandirComodin, suitesDelComodin, lanzadasTocadas, buzonTocado, criticosTocados, corridasDeRevisoresTocadas, fotosTocadas, revisionDelPlanTocada };
