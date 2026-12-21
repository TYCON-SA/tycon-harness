'use strict';
/**
 * owner-window-rules.js — las reglas con nombre de la ventana del dueño, sacadas de `decidir` (owner-window.js), y la
 * tabla de las formas de la consola de la herramienta que la ventana sabe leer.
 *
 * Una regla recibe el contexto del pedido (`ctx`) y devuelve una de tres cosas:
 * - `SIGO` (o `sigo(datos)`, con lo que la regla supo y otra regla usa más abajo): el pedido pasa a la regla siguiente;
 * - `niego(texto, { terminal })`: `decidir` niega con ese texto, el mismo de antes de la mudanza;
 * - `NO_HACE_FALTA`: no se pide ninguna firma.
 * `decidir` no repite la condición de una regla: sólo traduce lo que devuelve. Lo que una regla escribe en disco (el
 * renglón de Windows, el aviso de una consola que no se reconoce) lo hace con una función que le pasa `decidir` en el
 * contexto, así una prueba la corre sin casa de verdad. `REGLAS` las nombra: las pruebas reemplazan una por nombre.
 *
 * La tabla `FORMAS_DE_CONSOLA` tiene una entrada por forma medida de la línea con que la herramienta corre un comando,
 * con la versión en que se midió y un ejemplo real sin el comando de la persona. `reconocerConsola` arma con ella la
 * expresión de cada sistema: una forma que no está en la tabla no se reconoce, y la firma no pasa (NFR4).
 */
const path = require('path');

const SIGO = Object.freeze({ que: 'sigo' });
const NO_HACE_FALTA = Object.freeze({ que: 'no-hace-falta' });
const sigo = (datos) => (datos ? Object.freeze({ que: 'sigo', datos: Object.freeze({ ...datos }) }) : SIGO);
const niego = (texto, { terminal = false } = {}) => Object.freeze({ que: 'niego', texto: String(texto), terminal: !!terminal });

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const una = (s, n = 300) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
// owner-window.js carga este archivo al arrancar: las reglas que usan sus funciones la cargan en el momento
const OW = () => require('./owner-window.js');

const SIN_GIT_BASH = 'esta máquina no tiene Git Bash: instalá Git para Windows (winget install Git.Git, y volvé a abrir la herramienta), que hace falta para los controles que son guiones de bash y para firmar con un click; mientras tanto, para firmar queda --terminal, en la ventana nueva de tres palabras';

// --- la tabla de formas de la consola ---------------------------------------------------------------------------------

// el prefijo `\builtin` que la extensión le pone al bloque propio de la consola: lo agrega su entrada de la tabla
const BUILTIN = '(?:\\\\builtin )?';
const UNALIAS = "(?:\\{(?: \\\\builtin (?:unalias|unset -f) -- '[\\w-]+';)+ \\} >/dev/null 2>&1 \\|\\| true && )*";

/**
 * Una entrada por forma medida. `lugar` dice dónde va su pieza en la línea:
 * - `arranque`: cómo empieza lo que corre la consola (la foto del ambiente, o `-l` con el bloque propio); si hay más de
 *   uno, la línea empieza con cualquiera;
 * - `prefijo`: una palabra que la forma suma delante del bloque propio de la consola (`b` en `piezas`);
 * - `antes-del-eval`: un bloque opcional justo antes del `eval`.
 * `piezas(ctx)` devuelve la expresión de su lugar (`ctx`: `{ casa, msys, temp, guardia, b }`), o null si en esta
 * máquina no se puede armar (el bloque de `rm` sin poder leer la carpeta de la herramienta). Una entrada con `medida:
 * false` no suma nada: dice qué no se midió y por qué.
 */
const FORMAS_DE_CONSOLA = Object.freeze([
  {
    id: 'mac-foto', sistema: 'mac', version: '2.1.310', medidaEl: '2026-10-27', lugar: 'arranque',
    que: 'la foto del ambiente (source de shell-snapshots), el bloque propio de la consola y los bloques que borran atajos',
    ejemplo: "/bin/zsh -c source <casa>/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-b725-cwd",
    piezas: ({ casa, b }) => `source ${escRe(casa)}/\\.claude/shell-snapshots/snapshot-(?:zsh|bash)-[\\w.-]+\\.sh 2>/dev/null \\|\\| true && `
      + `(?:${b}setopt(?: [A-Z_]+)+ 2>/dev/null \\|\\| true && )?`
      + `(?:${b}shopt -u extglob 2>/dev/null \\|\\| true && )?`,
  },
  {
    id: 'mac-sin-foto', sistema: 'mac', version: '2.1.312', medidaEl: '2026-11-03', lugar: 'arranque',
    que: 'una sesión que arrancó sin foto del ambiente: `-c -l` y el bloque propio de la consola en su lugar',
    ejemplo: "/bin/zsh -c -l setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-9890-cwd",
    piezas: ({ b }) => `-l ${b}(?<propio>setopt(?: [A-Z_]+)+|shopt -u extglob) 2>/dev/null \\|\\| true && `,
  },
  {
    id: 'mac-builtin', sistema: 'mac', version: '2.1.323', medidaEl: '2026-11-13', lugar: 'prefijo',
    que: 'la extensión del editor pone `\\builtin` delante del bloque propio de la consola',
    ejemplo: "/bin/zsh -c source <casa>/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true && \\builtin setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL NO_BRACE_CCL NO_MAGIC_EQUAL_SUBST 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-b725-cwd",
    piezas: () => BUILTIN,
  },
  {
    id: 'mac-rm-guard', sistema: 'mac', version: '2.1.351', medidaEl: '2026-12-17', lugar: 'antes-del-eval',
    que: 'antes del eval, un bloque que protege rm con la carpeta rm-guard/<hash> de la herramienta en la cuenta',
    ejemplo: "/bin/zsh -c source <casa>/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true && \\builtin setopt NO_EXTENDED_GLOB 2>/dev/null || true && { { \\builtin test -x <casa>/.claude/rm-guard/0123456789abcdef/rm && PATH=\"/bin:${PATH-}\" <casa>/.claude/rm-guard/0123456789abcdef/rm -f >/dev/null && \\builtin test -x /bin/sh && \\builtin export PATH=<casa>/.claude/rm-guard/0123456789abcdef\"${PATH:+:$PATH}\" && \\builtin shopt -s checkhash; } 2>/dev/null || :; } && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-b725-cwd",
    piezas: ({ guardia }) => (guardia === null ? null
      : '\\{ \\{ \\\\builtin test -x ' + guardia + '(?<guardia>[0-9a-f]{8,64})/rm && PATH="/bin:\\$\\{PATH-\\}" ' + guardia + '\\k<guardia>/rm -f >/dev/null'
      + ' && \\\\builtin test -x /bin/sh && \\\\builtin export PATH=' + guardia + '\\k<guardia>"\\$\\{PATH:\\+:\\$PATH\\}" && \\\\builtin shopt -s checkhash; \\} 2>/dev/null \\|\\| :; \\} && '),
  },
  {
    id: 'windows-bash', sistema: 'windows', version: '2.1.317', medidaEl: '2026-11-02', lugar: 'arranque',
    que: 'la consola Bash de Git: la foto del ambiente, el export TEMP, el shopt y los bloques que borran atajos',
    ejemplo: "source <msys>/.claude/shell-snapshots/snapshot-bash-1793640180323-vwupfx.sh 2>/dev/null || true && export TEMP='<casa>\\AppData\\Local\\Temp' TMP='<casa>\\AppData\\Local\\Temp' && shopt -u extglob 2>/dev/null || true && { \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| <msys>/AppData/Local/Temp/claude-e33b-cwd",
    piezas: ({ msys, temp, b }) => `source ${escRe(msys)}/\\.claude/shell-snapshots/snapshot-bash-[\\w.-]+\\.sh 2>/dev/null \\|\\| true && `
      + `export TEMP='${temp}' TMP='${temp}' && `
      + `(?:${b}shopt -u extglob 2>/dev/null \\|\\| true && )?`,
  },
  {
    id: 'windows-builtin', sistema: 'windows', version: '2.1.331', medidaEl: '2026-12-03', lugar: 'prefijo',
    que: 'la herramienta pone `\\builtin` delante del shopt',
    ejemplo: "source <msys>/.claude/shell-snapshots/snapshot-bash-1796320092064-v116zi.sh 2>/dev/null || true && export TEMP='<casa>\\AppData\\Local\\Temp' TMP='<casa>\\AppData\\Local\\Temp' && \\builtin shopt -u extglob 2>/dev/null || true && { \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| <msys>/AppData/Local/Temp/claude-34a0-cwd",
    piezas: () => BUILTIN,
  },
  {
    id: 'windows-2.1.351', sistema: 'windows', version: '2.1.351', medida: false,
    motivo: 'no medida: en la Mac la 2.1.351 sumó el bloque que protege rm, y en Windows no se midió todavía. Se mide en una máquina Windows con esa versión; mientras tanto, una línea con una forma nueva no firma y queda anotada',
  },
].map((f) => Object.freeze(f)));

/** Las piezas de un sistema, por lugar, armadas para esta máquina. */
function piezasDe(sistema, ctx, formas) {
  const delSistema = formas.filter((f) => f.sistema === sistema && f.medida !== false && typeof f.piezas === 'function');
  const b = delSistema.some((f) => f.lugar === 'prefijo') ? BUILTIN : '';
  const con = { ...ctx, b };
  const de = (lugar) => delSistema.filter((f) => f.lugar === lugar).map((f) => f.piezas(con)).filter((p) => typeof p === 'string');
  return { arranques: de('arranque'), antesDelEval: de('antes-del-eval') };
}

/**
 * La expresión de la línea de la consola de un sistema, armada con la tabla, o null si la tabla no trae ninguna forma de
 * arranque para él. `ctx`: `{ casa, guardia }` en la Mac; `{ casa }` en Windows (la casa de Windows, `C:\\Users\\…`).
 */
function expresionDe(sistema, ctx, formas = FORMAS_DE_CONSOLA) {
  if (sistema === 'windows') {
    const msys = String(ctx.casa).replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`).replace(/\\/g, '/');
    const temp = escRe(`${ctx.casa}\\AppData\\Local\\Temp`);
    const { arranques, antesDelEval } = piezasDe('windows', { ...ctx, msys, temp }, formas);
    if (!arranques.length) return null;
    return new RegExp(`^${arranques.length === 1 ? arranques[0] : `(?:${arranques.join('|')})`}${UNALIAS}`
      + antesDelEval.map((p) => `(?:${p})?`).join('')
      + `eval '([\\s\\S]*)'(?: < /dev/null)? && pwd -P >\\| ${escRe(msys)}/AppData/Local/Temp/claude-[0-9a-f]+-cwd$`);
  }
  const { arranques, antesDelEval } = piezasDe('mac', ctx, formas);
  if (!arranques.length) return null;
  return new RegExp('^(?:/[\\w.+-]+)*/(?<consola>zsh|bash) -c '
    + `${arranques.length === 1 ? arranques[0] : `(?:${arranques.join('|')})`}${UNALIAS}`
    + antesDelEval.map((p) => `(?:${p})?`).join('')
    + "eval '(?<comando>[\\s\\S]*)'(?: < /dev/null)? && pwd -P >\\| (?:/private)?/tmp/claude-[0-9a-f]+-cwd$");
}

/** La carpeta `rm-guard/` de la herramienta en la cuenta, escapada para la expresión, o null si no se puede leer. */
function guardiaDe(casa) {
  try {
    const dir = require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).claudeDir(casa);
    return dir ? `${escRe(dir)}/rm-guard/` : null;
  } catch (_) { return null; }
}

/** El comando entre las comillas del `eval`, o null si trae una comilla suelta. */
function sinComillasDelEval(texto) {
  const partes = String(texto).split(`'"'"'`);
  return partes.some((p) => p.includes("'")) ? null : partes.join("'");
}

/**
 * La regla de la consola: qué comando corre una consola de la herramienta, leído con la tabla de formas medidas.
 * `sistema`: `mac` (la línea entera de la consola) o `windows` (el texto de `-c` de la consola Bash de Git). Devuelve
 * `{ comando, consola? }`, o null si la línea no tiene una forma de la tabla.
 */
function reconocerConsola(linea, { casa, sistema = 'mac', formas = FORMAS_DE_CONSOLA, guardia } = {}) {
  const ctx = sistema === 'windows' ? { casa } : { casa, guardia: guardia === undefined ? guardiaDe(casa) : guardia };
  const re = expresionDe(sistema, ctx, formas);
  if (!re) return null;
  const m = re.exec(String(linea || ''));
  if (!m) return null;
  if (sistema === 'windows') {
    const comando = sinComillasDelEval(m[1]);
    return comando === null ? null : { comando };
  }
  const { consola, propio, comando } = m.groups;
  // el bloque propio es el de su consola: `setopt` en zsh, `shopt` en bash
  if (propio !== undefined && propio.startsWith('setopt') !== (consola === 'zsh')) return null;
  const c = sinComillasDelEval(comando);
  return c === null ? null : { comando: c, consola };
}

/**
 * ¿La línea es una consola de la herramienta con una forma que la tabla no tiene? Las marcas que deja toda forma medida:
 * la foto del ambiente o el `pwd -P` al temporal de la herramienta. En la Mac, `linea` es la línea entera (zsh o bash con
 * `-c`); en Windows, el texto de `-c` de la consola Bash de Git (quien llama ya vio que es ese programa).
 */
function consolaConOtraForma(linea, { casa, sistema = 'mac', formas } = {}) {
  const l = String(linea || '');
  if (sistema === 'windows') {
    if (!/\/\.claude\/shell-snapshots\/snapshot-bash-|pwd -P >\| \S*\/AppData\/Local\/Temp\/claude-[0-9a-f]+-cwd/.test(l)) return false;
    return reconocerConsola(l, { casa, sistema, formas }) === null;
  }
  // primero las marcas, que es lo barato: así una línea cualquiera del árbol de procesos no pasa por el resto
  if (!/\/\.claude\/shell-snapshots\/snapshot-|pwd -P >\| (?:\/private)?\/tmp\/claude-[0-9a-f]+-cwd/.test(l)) return false;
  if (!arrancaComoConsolaDeMac(l)) return false;
  return reconocerConsola(l, { casa, formas }) === null;
}

const PROGRAMA_DE_CONSOLA = /^(?:(?:\/[\w.+-]+)*\/)?(?:zsh|bash)$/;
const PROGRAMA_ENV = /^(?:(?:\/[\w.+-]+)*\/)?env$/;
// las opciones de zsh y bash que llevan su valor en la palabra siguiente (`-o errexit`)
const OPCIONES_CON_VALOR = new Set(['-o', '+o', '-O', '+O']);

/**
 * ¿La línea es zsh o bash con `-c`, con cualquier palabra de arranque antes (`-l -c`, `--login -c`, `-o errexit -c`,
 * `-lc`), o lanzada con `env`, con ruta o sin ella y con sus opciones o variables delante (`env -i`, `env FOO=1`)? Se
 * lee palabra por palabra, una sola vez: una línea larga sin `-c` se contesta enseguida. La primera palabra que no es una
 * opción es un guion y sus palabras, no la consola con `-c`.
 */
function arrancaComoConsolaDeMac(linea) {
  const w = linea.split(/ +/);
  let i = 0;
  if (PROGRAMA_ENV.test(w[0])) {
    for (i = 1; i < w.length && !PROGRAMA_DE_CONSOLA.test(w[i]); i++) {
      if (!/^(?:-[-\w]*|[A-Za-z_]\w*=\S*|[\w.+-]+)$/.test(w[i])) return false;
    }
  }
  if (i >= w.length || !PROGRAMA_DE_CONSOLA.test(w[i])) return false;
  // el `-c` (solo o al final de un grupo de letras) tiene que tener un texto después
  for (let j = i + 1; j < w.length - 1; j++) {
    if (/^-[A-Za-z]*c$/.test(w[j])) return true;
    if (OPCIONES_CON_VALOR.has(w[j])) { j++; continue; }
    if (!/^[-+][-\w]+$/.test(w[j])) return false;
  }
  return false;
}

// --- las reglas de la consola y del árbol de procesos -----------------------------------------------------------------
// En el orden en que `decidir` las llama. Una regla nueva va en el lugar de `decidir` donde se mira su condición, no al
// final: el orden decide qué negativa sale primero.

/** El Sí del dueño es de un comando de la consola: otra herramienta que corre la misma envoltura (Monitor) no firma. */
function herramientaQueNoEsConsola({ herramienta }) {
  if (['Bash', 'PowerShell'].includes(herramienta)) return SIGO;
  return niego(`las firmas se piden por la consola de la herramienta, no por ${una(herramienta, 40)}`);
}

/**
 * Codex: sin ventana de permiso, y la aprobación explícita todavía no tiene su lado. El cuadro de Codex
 * (`request_user_input`) en el modo normal pide la bandera `features.default_mode_request_user_input`.
 */
function codexSinVentana({ evento }) {
  if (!(evento && evento.turn_id)) return SIGO;
  return niego('Codex no tiene ventana de permiso: pedirla deja correr el comando', { terminal: true });
}

/**
 * En Windows, la consola PowerShell no dice qué comando corre: no se puede comparar con lo aprobado. Se niega antes de
 * mirar las aprobaciones (el click no se gasta), y el renglón de la lista guarda la consola: owner-next no arma un cuadro
 * que no firmaría. `anotar(marca)` escribe ese renglón; `gitBash()` dice si la máquina tiene Git Bash.
 */
function powerShellSinComando({ enWindows, herramienta, gitBash, anotar }) {
  if (!enWindows || herramienta === 'Bash') return SIGO;
  const seguir = gitBash().path ? 'corré la firma por la consola Bash de la herramienta, o con --terminal' : SIN_GIT_BASH;
  anotar({ consola: 'powershell' });
  return niego(`la línea de la consola PowerShell no dice qué comando corre, así que no se puede comparar con lo aprobado: ${seguir}`, { terminal: true });
}

/** Sin el árbol de procesos, el click no se puede comprobar: ahí la terminal es la única vía. */
function arbolIlegible({ arbol }) {
  return arbol ? SIGO : niego('no pude leer los procesos de la máquina', { terminal: true });
}

/** Sin la herramienta en el árbol, el click tampoco se puede comprobar. */
function sinLaHerramienta({ arriba, i }) {
  return i >= 0 ? SIGO : niego(OW().sinHerramienta(arriba), { terminal: true });
}

/**
 * Una consola de la herramienta que no se reconoce (arriba de la herramienta o hija suya) no cuenta como consola: el
 * freno no la ve, y eso se anota (`avisar`, FAILED OPEN). Sólo fuera de Windows. No niega.
 */
function consolaDeOtraFormaCerca({ enWindows, arbol, arriba, i, tool, casa, avisar }) {
  if (enWindows) return SIGO;
  if (!arbol || !tool) return SIGO;
  const cerca = [...arriba.slice(i + 1), ...arbol.filter((p) => p.ppid === tool.pid)];
  if (cerca.some((p) => consolaConOtraForma(p.comando, { casa }))) avisar();
  return SIGO;
}

/**
 * Una sesión de fondo (`claude --bg`) corre debajo de sus anfitriones (el daemon y la terminal virtual): no son otra
 * herramienta, pero la ventana de permiso no le llega a nadie seguro. Esta regla sólo lo dice (`datos.deFondo`); la
 * negativa sin una aprobación explícita la da la parte de quién firma.
 */
function sesionDeFondo({ arriba, i }) {
  return sigo({ deFondo: arriba.slice(i + 1).some((p) => OW().esHerramienta(p)) });
}

/**
 * Otra herramienta o su consola lanzó a la herramienta, o la sesión no tiene pantalla: el cuadro no le llegaría a una
 * persona. Se mira antes de la firma de trámite, o después si salió de trámite (la que da el arnés no pide persona).
 */
function otraHerramientaArriba({ arriba, i, tool, casa, enWindows }) {
  const motivo = OW().motivoDeArriba({ arriba, i, tool, casa, enWindows });
  return motivo ? niego(motivo, { terminal: true }) : SIGO;
}

const REGLAS = Object.freeze({
  herramientaQueNoEsConsola, codexSinVentana, powerShellSinComando,
  arbolIlegible, sinLaHerramienta, consolaDeOtraFormaCerca, sesionDeFondo, otraHerramientaArriba,
});

module.exports = {
  SIGO, NO_HACE_FALTA, sigo, niego, REGLAS, SIN_GIT_BASH,
  FORMAS_DE_CONSOLA, expresionDe, reconocerConsola, consolaConOtraForma, guardiaDe,
  ...REGLAS,
};
