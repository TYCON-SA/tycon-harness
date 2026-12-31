'use strict';
/**
 * owner-window-rules.js — las reglas con nombre de la ventana del dueño, sacadas de `decidir` (owner-window.js), y la
 * tabla de las formas de la consola de la herramienta que la ventana sabe leer.
 *
 * Una regla recibe el contexto del pedido (`ctx`) y devuelve una de tres cosas:
 * - `SIGO` (o `sigo(datos)`, con lo que la regla supo y otra regla usa más abajo): el pedido pasa a la regla siguiente;
 * - `niego(texto, { terminal })`: `decidir` niega con ese texto, el mismo de antes de la mudanza;
 * - `NO_HACE_FALTA`: no se pide ninguna firma.
 * Las de la parte de quién firma (`REGLAS_DE_QUIEN_FIRMA`) suman una cuarta, `respondo(respuesta)`: `decidir` devuelve esa
 * respuesta entera.
 * `decidir` no repite la condición de una regla: sólo traduce lo que devuelve. Lo que una regla escribe en disco (el
 * renglón de Windows, el aviso de una consola que no se reconoce) lo hace con una función que le pasa `decidir` en el
 * contexto, así una prueba la corre sin casa de verdad. `REGLAS` las nombra: las pruebas reemplazan una por nombre.
 *
 * La tabla `FORMAS_DE_CONSOLA` tiene una entrada por forma medida de la línea con que la herramienta corre un comando,
 * con la versión en que se midió y un ejemplo real sin el comando de la persona. `reconocerConsola` arma con ella la
 * expresión de cada sistema: una forma que no está en la tabla no se reconoce, y la firma no pasa (NFR4).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const SIGO = Object.freeze({ que: 'sigo' });
const NO_HACE_FALTA = Object.freeze({ que: 'no-hace-falta' });
const sigo = (datos) => (datos ? Object.freeze({ que: 'sigo', datos: Object.freeze({ ...datos }) }) : SIGO);
// `motivo`: el código de la causa, de la lista cerrada del registro (guard-record.js `CAUSAS_SIN_CLICK`); el freno lo
// anota en lugar del motivo de siempre, así el buzón dice en qué caso cae cada máquina
const niego = (texto, { terminal = false, motivo } = {}) => Object.freeze({ que: 'niego', texto: String(texto), terminal: !!terminal, ...(motivo ? { motivo } : {}) });

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const una = (s, n = 300) => { const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
// owner-window.js carga este archivo al arrancar: las reglas que usan sus funciones la cargan en el momento
const OW = () => require('./owner-window.js');

// lo que evita la terminal va primero; la terminal queda como último recurso (decisión 285), y `harness.js doctor` ya
// avisa que falta Git para Windows antes de la primera firma
const SIN_GIT_BASH = 'esta máquina no tiene Git Bash: decile a la persona que instale Git para Windows (winget install Git.Git, y que vuelva a abrir la herramienta), que hace falta para los controles que son guiones de bash y para firmar con un click; hasta entonces, en esta máquina ningún click se puede comprobar';

// --- la tabla de formas de la consola ---------------------------------------------------------------------------------

// el prefijo `\builtin` que la extensión le pone al bloque propio de la consola: lo agrega su entrada de la tabla
const BUILTIN = '(?:\\\\builtin )?';
const UNALIAS = "(?:\\{(?: \\\\builtin (?:unalias|unset -f) -- '[\\w-]+';)+ \\} >/dev/null 2>&1 \\|\\| true && )*";
// el tramo con que una sesión sin foto vuelve a su carpeta de trabajo si el arranque de la consola la cambió, tal cual
const VUELTA_A_LA_CARPETA = '${BASH_VERSINFO+false}${ZSH_VERSION+false} || { \\builtin [ "$PWD" = "${__CLAUDE_CC_RETURN_TO-}" ] || \\builtin [ ! -d "${__CLAUDE_CC_RETURN_TO-}" ] || \\builtin cd -P -- "$__CLAUDE_CC_RETURN_TO" >/dev/null || \\builtin exit 126; \\builtin unset -v __CLAUDE_CC_RETURN_TO; }; ';

// el bloque con que la consola de Linux saca de LD_LIBRARY_PATH las carpetas relativas, tal cual
const LIMPIA_LD_LIBRARY_PATH = "{ 'eval' 'case \":${LD_LIBRARY_PATH:-/}:\" in *[:\\;[:cntrl:]][!/]*) __cc_lib_rest=\"${LD_LIBRARY_PATH}:\"; __cc_lib_kept=; __cc_lib_drop=; while :; do case \"$__cc_lib_rest\" in '\"'\"''\"'\"') break;; esac; __cc_lib_size=${#__cc_lib_rest}; __cc_lib_entry=\"${__cc_lib_rest%%[:;[:cntrl:]]*}\"; __cc_lib_rest=\"${__cc_lib_rest#\"$__cc_lib_entry\"?}\"; case $((${#__cc_lib_rest} < __cc_lib_size)) in 0*) __cc_lib_drop=1; break;; esac; case \"$__cc_lib_entry\" in /*|'\"'\"'$ORIGIN'\"'\"'|'\"'\"'$ORIGIN/'\"'\"'*|'\"'\"'${ORIGIN}'\"'\"'|'\"'\"'${ORIGIN}/'\"'\"'*) __cc_lib_kept=\"${__cc_lib_kept:+${__cc_lib_kept}:}$__cc_lib_entry\";; *) __cc_lib_drop=1;; esac; done; case \"$__cc_lib_drop\" in '\"'\"''\"'\"') ;; *) ( LD_LIBRARY_PATH= ) 2>/dev/null && LD_LIBRARY_PATH=\"${__cc_lib_kept:-/dev/null/none}\";; esac; unset -v __cc_lib_rest __cc_lib_kept __cc_lib_entry __cc_lib_size __cc_lib_drop;; esac' 2>/dev/null || :; } && ";
// el export con que la herramienta achica la memoria de Bun en la nube, tal cual
const BUN_CHICO = '\\builtin export BUN_OPTIONS="--smol${BUN_OPTIONS:+ $BUN_OPTIONS}" && ';

/**
 * Una entrada por forma medida. `lugar` dice dónde va su pieza en la línea:
 * - `arranque`: cómo empieza lo que corre la consola (la foto del ambiente, o `-l` con el bloque propio); si hay más de
 *   uno, la línea empieza con cualquiera;
 * - `prefijo`: una palabra que la forma suma delante del bloque propio de la consola (`b` en `piezas`);
 * - `tras-el-l`: un tramo opcional entre `-l` y el bloque propio, en una sesión sin foto (`vuelta` en `piezas`);
 * - `antes-del-eval`: un bloque opcional justo antes del `eval`;
 * - `opciones-de-bash`: lo que la forma suma detrás de `shopt -u extglob` (`o` en `piezas`);
 * - `tras-la-foto`: un tramo opcional entre la foto del ambiente y el bloque propio (`tras` en `piezas`);
 * - `cierre`: cómo se envuelve el `eval` y se guarda la carpeta final, en lugar de la forma de siempre. Su comando es `otro`.
 * `piezas(ctx)` devuelve la expresión de su lugar (`ctx`: `{ casa, msys, temp, guardia, b, o, tras, vuelta }`), o null si en esta
 * máquina no se puede armar (el bloque de `rm` sin poder leer la carpeta de la herramienta). Una entrada con `medida:
 * false` no suma nada: dice qué no se midió y por qué.
 */
const FORMAS_DE_CONSOLA = Object.freeze([
  {
    id: 'mac-foto', sistema: 'mac', version: '2.1.310', medidaEl: '2026-10-27', lugar: 'arranque',
    que: 'la foto del ambiente (source de shell-snapshots), el bloque propio de la consola y los bloques que borran atajos',
    ejemplo: "/bin/zsh -c source <casa>/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-b725-cwd",
    piezas: ({ casa, b, o = '', tras = '' }) => `source ${escRe(casa)}/\\.claude/shell-snapshots/snapshot-(?:zsh|bash)-[\\w.-]+\\.sh 2>/dev/null \\|\\| true && ${tras}`
      + `(?:${b}setopt(?: [A-Z_]+)+ 2>/dev/null \\|\\| true && )?`
      + `(?:${b}shopt -u extglob${o} 2>/dev/null \\|\\| true && )?`,
  },
  {
    id: 'mac-sin-foto', sistema: 'mac', version: '2.1.312', medidaEl: '2026-11-03', lugar: 'arranque',
    que: 'una sesión que arrancó sin foto del ambiente: `-c -l` y el bloque propio de la consola en su lugar',
    ejemplo: "/bin/zsh -c -l setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-9890-cwd",
    piezas: ({ b, o = '', vuelta = '' }) => `-l ${vuelta}${b}(?<propio>setopt(?: [A-Z_]+)+|shopt -u extglob${o}) 2>/dev/null \\|\\| true && `,
  },
  {
    id: 'mac-sin-foto-vuelta', sistema: 'mac', version: '2.1.354', medidaEl: '2026-12-22', lugar: 'tras-el-l',
    que: 'una sesión sin foto del ambiente: entre `-l` y el bloque propio de la consola, el tramo que vuelve a la carpeta de trabajo si el arranque de la consola la cambió; con foto no va',
    ejemplo: `/bin/zsh -c -l ${VUELTA_A_LA_CARPETA}\\builtin setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL NO_BRACE_CCL NO_MAGIC_EQUAL_SUBST NO_RC_QUOTES NO_EQUALS 2>/dev/null || true && { \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-9890-cwd`,
    piezas: () => escRe(VUELTA_A_LA_CARPETA),
  },
  {
    id: 'mac-builtin', sistema: 'mac', version: '2.1.323', medidaEl: '2026-11-13', lugar: 'prefijo',
    que: 'la extensión del editor pone `\\builtin` delante del bloque propio de la consola',
    ejemplo: "/bin/zsh -c source <casa>/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true && \\builtin setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL NO_BRACE_CCL NO_MAGIC_EQUAL_SUBST 2>/dev/null || true && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-b725-cwd",
    piezas: () => BUILTIN,
  },
  {
    id: 'linux-failglob', sistema: 'mac', version: '2.1.358', medidaEl: '2026-12-29', lugar: 'opciones-de-bash',
    que: 'en bash, el bloque propio apaga también failglob',
    ejemplo: "/bin/bash -c source <casa>/.claude/shell-snapshots/snapshot-bash-hnmxiupztivr.sh 2>/dev/null || true && \\builtin shopt -u extglob failglob 2>/dev/null || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-08df-cwd",
    piezas: () => '(?: failglob)?',
  },
  {
    id: 'linux-nube', sistema: 'mac', version: '2.1.358', medidaEl: '2026-12-29', lugar: 'tras-la-foto',
    que: 'con CLAUDE_CODE_REMOTE=true (la nube), el export que achica la memoria de Bun, detrás de la foto',
    ejemplo: "/bin/bash -c source <casa>/.claude/shell-snapshots/snapshot-bash-hnmxiupztivr.sh 2>/dev/null || true && " + BUN_CHICO + "\\builtin shopt -u extglob failglob 2>/dev/null || true && eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-ddc2-cwd",
    piezas: () => escRe(BUN_CHICO),
  },
  {
    id: 'linux-ld-library-path', sistema: 'mac', version: '2.1.358', medidaEl: '2026-12-29', lugar: 'antes-del-eval',
    que: 'en Linux, el bloque que saca de LD_LIBRARY_PATH las carpetas relativas',
    ejemplo: "/bin/bash -c source <casa>/.claude/shell-snapshots/snapshot-bash-hnmxiupztivr.sh 2>/dev/null || true && \\builtin shopt -u extglob failglob 2>/dev/null || true && " + LIMPIA_LD_LIBRARY_PATH + "eval '<comando>' < /dev/null && pwd -P >| /tmp/claude-08df-cwd",
    piezas: () => escRe(LIMPIA_LD_LIBRARY_PATH),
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
    piezas: ({ msys, temp, b, o = '' }) => `source ${escRe(msys)}/\\.claude/shell-snapshots/snapshot-bash-[\\w.-]+\\.sh 2>/dev/null \\|\\| true && `
      + `export TEMP='${temp}' TMP='${temp}' && `
      + `(?:${b}shopt -u extglob${o} 2>/dev/null \\|\\| true && )?`,
  },
  {
    id: 'windows-builtin', sistema: 'windows', version: '2.1.331', medidaEl: '2026-12-03', lugar: 'prefijo',
    que: 'la herramienta pone `\\builtin` delante del shopt',
    ejemplo: "source <msys>/.claude/shell-snapshots/snapshot-bash-1796320092064-v116zi.sh 2>/dev/null || true && export TEMP='<casa>\\AppData\\Local\\Temp' TMP='<casa>\\AppData\\Local\\Temp' && \\builtin shopt -u extglob 2>/dev/null || true && { \\builtin unalias -- 'which'; \\builtin unset -f -- 'which'; } >/dev/null 2>&1 || true && eval '<comando>' < /dev/null && pwd -P >| <msys>/AppData/Local/Temp/claude-34a0-cwd",
    piezas: () => BUILTIN,
  },
  {
    id: 'windows-failglob', sistema: 'windows', version: '2.1.341', medidaEl: '2026-12-29', lugar: 'opciones-de-bash',
    que: 'el bloque propio apaga también failglob',
    ejemplo: "source <msys>/.claude/shell-snapshots/snapshot-bash-vuhcewologon.sh 2>/dev/null || true && export TEMP='<casa>\\AppData\\Local\\Temp' TMP='<casa>\\AppData\\Local\\Temp' && \\builtin shopt -u extglob failglob 2>/dev/null || true && { eval '<comando>' < /dev/null; } && { case ${PWD-} in /?|/?/*|//*) false;; esac && pwd -PW 2>/dev/null >| <msys>/AppData/Local/Temp/claude-1ffa-cwd || pwd -P >| <msys>/AppData/Local/Temp/claude-1ffa-cwd; }",
    piezas: () => '(?: failglob)?',
  },
  {
    id: 'windows-cierre', sistema: 'windows', version: '2.1.337', medidaEl: '2026-12-29', lugar: 'cierre',
    que: 'el eval entre llaves y la carpeta final con pwd -PW',
    ejemplo: "source <msys>/.claude/shell-snapshots/snapshot-bash-vuhcewologon.sh 2>/dev/null || true && export TEMP='<casa>\\AppData\\Local\\Temp' TMP='<casa>\\AppData\\Local\\Temp' && \\builtin shopt -u extglob failglob 2>/dev/null || true && { eval '<comando>' < /dev/null; } && { case ${PWD-} in /?|/?/*|//*) false;; esac && pwd -PW 2>/dev/null >| <msys>/AppData/Local/Temp/claude-17f7-cwd || pwd -P >| <msys>/AppData/Local/Temp/claude-17f7-cwd; }",
    piezas: ({ msys }) => `\\{ eval '(?<otro>[\\s\\S]*)' < /dev/null; \\} && `
      + `${escRe('{ case ${PWD-} in /?|/?/*|//*) false;; esac && pwd -PW 2>/dev/null >| ')}(?<final>${escRe(msys)}/AppData/Local/Temp/claude-[0-9a-f]+-cwd) \\|\\| pwd -P >\\| \\k<final>; \\}`,
  },
  {
    id: 'windows-2.1.351', sistema: 'windows', version: '2.1.351', medidaEl: '2026-12-29', lugar: 'antes-del-eval',
    que: 'delante del eval, la palabra _cc_keep con la carpeta AppData de la cuenta',
    ejemplo: "source <msys>/.claude/shell-snapshots/snapshot-bash-vuhcewologon.sh 2>/dev/null || true && export TEMP='<casa>\\AppData\\Local\\Temp' TMP='<casa>\\AppData\\Local\\Temp' && \\builtin shopt -u extglob failglob 2>/dev/null || true && _cc_keep=<msys>/AppData && { eval '<comando>' < /dev/null; } && { case ${PWD-} in /?|/?/*|//*) false;; esac && pwd -PW 2>/dev/null >| <msys>/AppData/Local/Temp/claude-6f73-cwd || pwd -P >| <msys>/AppData/Local/Temp/claude-6f73-cwd; }",
    piezas: ({ msys }) => `_cc_keep=${escRe(msys)}/AppData && `,
  },
].map((f) => Object.freeze(f)));

/** Las piezas de un sistema, por lugar, armadas para esta máquina. */
function piezasDe(sistema, ctx, formas) {
  const delSistema = formas.filter((f) => f.sistema === sistema && f.medida !== false && typeof f.piezas === 'function');
  const b = delSistema.some((f) => f.lugar === 'prefijo') ? BUILTIN : '';
  const de = (lugar, con) => delSistema.filter((f) => f.lugar === lugar).map((f) => f.piezas(con)).filter((p) => typeof p === 'string');
  const o = de('opciones-de-bash', ctx).join('');
  const opcional = (l) => (l.length ? `(?:${l.join('|')})?` : '');
  const con = { ...ctx, b, o, tras: opcional(de('tras-la-foto', ctx)), vuelta: opcional(de('tras-el-l', { ...ctx, b })) };
  return { arranques: de('arranque', con), antesDelEval: de('antes-del-eval', con), cierres: de('cierre', con) };
}

/**
 * La expresión de la línea de la consola de un sistema, armada con la tabla, o null si la tabla no trae ninguna forma de
 * arranque para él. `ctx`: `{ casa, guardia }` en la Mac; `{ casa }` en Windows (la casa de Windows, `C:\\Users\\…`).
 */
function expresionDe(sistema, ctx, formas = FORMAS_DE_CONSOLA) {
  if (sistema === 'windows') {
    // la casa como la escribe Git Bash: `C:\Users\x` es `/c/Users/x`
    const { slashPath } = require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js'));
    const msys = slashPath(String(ctx.casa), 'win32').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`);
    const temp = escRe(`${ctx.casa}\\AppData\\Local\\Temp`);
    const { arranques, antesDelEval, cierres } = piezasDe('windows', { ...ctx, msys, temp }, formas);
    if (!arranques.length) return null;
    return new RegExp(`^${arranques.length === 1 ? arranques[0] : `(?:${arranques.join('|')})`}${UNALIAS}`
      + antesDelEval.map((p) => `(?:${p})?`).join('')
      + (cierres.length ? `(?:${cierres.join('|')}|` : '') + `eval '([\\s\\S]*)'(?: < /dev/null)? && pwd -P >\\| ${escRe(msys)}/AppData/Local/Temp/claude-[0-9a-f]+-cwd${cierres.length ? ')' : ''}$`);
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
    // el comando de la forma de siempre, o el de un `cierre` de la tabla
    const { otro } = m.groups || {};
    const comando = sinComillasDelEval(otro === undefined ? m[m.length - 1] : otro);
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
  // la única excepción de la decisión 285: Codex no tiene cuadro, y la terminal es su salida
  return niego('Codex no tiene ventana de permiso: pedirla deja correr el comando. La persona también la puede dar con el mismo comando desde una sesión de Claude Code', { terminal: true });
}

/**
 * En Windows, la consola PowerShell no dice qué comando corre: no se puede comparar con lo aprobado. Se niega antes de
 * mirar las aprobaciones (el click no se gasta), y el renglón de la lista guarda la consola: owner-next no arma un cuadro
 * que no firmaría. `anotar(marca)` escribe ese renglón; `gitBash()` dice si la máquina tiene Git Bash.
 */
function powerShellSinComando({ enWindows, herramienta, gitBash, anotar }) {
  if (!enWindows || herramienta === 'Bash') return SIGO;
  const hay = Boolean(gitBash().path);
  const seguir = hay ? 'repetí el mismo comando, solo y en su forma exacta, por la consola Bash de la herramienta: ahí sale el cuadro y el click se comprueba' : SIN_GIT_BASH;
  anotar({ consola: 'powershell' });
  return niego(`la línea de la consola PowerShell no dice qué comando corre, así que no se puede comparar con lo aprobado: ${seguir}`, { terminal: true, motivo: hay ? 'consola-powershell' : 'sin-git-bash' });
}

/**
 * Sin el árbol de procesos, el click no se puede comprobar. La lectura vence con la máquina muy cargada: lo primero es
 * repetir cuando baje la carga; la terminal, el último recurso.
 */
function arbolIlegible({ arbol }) {
  return arbol ? SIGO : niego('no pude leer los procesos de la máquina, y sin ellos el click no se puede comprobar: repetí el mismo comando en un rato, cuando la máquina esté menos cargada', { terminal: true, motivo: 'procesos-ilegibles' });
}

/** Sin la herramienta en el árbol, el click tampoco se puede comprobar. */
function sinLaHerramienta({ arriba, i }) {
  return i >= 0 ? SIGO : niego(`${OW().sinHerramienta(arriba)}, y sin ella el click no se puede comprobar. Si la sesión corre en Claude Code, es una falla del arnés en esta máquina y queda anotada`,{ terminal: true, motivo: 'sin-herramienta' });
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

// --- la forma del comando ---------------------------------------------------------------------------------------------
// lo que la ventana usa para leer el comando y no ofrece afuera (owner-window.js `AYUDAS_DE_LAS_REGLAS`)
const A = () => OW().AYUDAS_DE_LAS_REGLAS;

/** El lector del comando se cayó y el comando nombra un guion de firma: no se sabe qué pide. */
function comandoIlegible({ ilegible }) {
  return ilegible ? niego('no se pudo leer el comando, y nombra un guion de firma') : SIGO;
}

/** El comando no pide ninguna firma: no hace falta la ventana. */
function sinFirmaPedida({ pedidas }) {
  return pedidas.length ? SIGO : NO_HACE_FALTA;
}

/** Una firma que no es de las que se piden por consola (un guion o un escape del freno). */
function firmaDesconocida({ pedidas }) {
  const { firmaDe } = A();
  const desconocida = pedidas.find((id) => { const s = firmaDe(id); return !s || !['guion', 'freno'].includes(s.kind); });
  return desconocida ? niego(`«${desconocida}» no es una firma que se pida por consola`) : SIGO;
}

/** La cita, el reenvío o el `--ok`: el guion los niega sin mirar la ventana, y pedirla le haría aprobar algo que no firma. */
function citaReenvioOk({ guiones, mirado }) {
  if (!guiones.length || !/(^|\s)--(quote|relayed-by|ok)(\s|=|$)/.test(mirado)) return SIGO;
  return niego('la cita, el reenvío o el --ok ya no firman: el mismo comando sin --quote, --relayed-by ni --ok');
}

// Los recortes de la salida que se sacan de atrás de una firma sin cambiar qué corre: un tubo a tail o head con un
// número, `; echo $?` (también `echo "exit=$?"`), `&& echo ok` y las redirecciones a /dev/null o de los errores a la salida.
const RECORTES = [
  /\s*\|\s*(?:tail|head)\s+(?:-n\s*\d+|-\d+)\s*$/,
  /\s*;\s*echo\s+("?)(?:[A-Za-z_]+=)?\$\?\1\s*$/,
  /\s*&&\s*echo\s+ok\s*$/,
  /\s+(?:2>&1|[12]?>\s*\/dev\/null|&>\s*\/dev\/null)\s*$/,
  // un filtro de la salida, con palabras sueltas: sin otro tubo, separador, redirección ni nada que el shell evalúe
  /\s*\|\s*grep(?:\s+[^\s|&;<>()`$\\]+)*\s*$/,
];

/** El comando sin los recortes de atrás (`limpio`) y lo que se sacó (`recorte`), o null si no termina en uno. */
function sinRecorte(comando) {
  const entero = String(comando || '').trim();
  let resto = entero;
  for (let vueltas = 0, otra = true; otra && vueltas < 6; vueltas++) {
    otra = false;
    // sólo en el final: los recortes son cortos, y buscarlos en un comando largo lleno de espacios tarda segundos
    const desde = Math.max(0, resto.length - 400);
    for (const re of RECORTES) {
      const m = re.exec(resto.slice(desde));
      if (!m || m.index === 0) continue;
      resto = resto.slice(0, desde + m.index).trimEnd();
      otra = true;
      break;
    }
  }
  if (resto === entero) return null;
  const sacado = entero.slice(resto.length);
  // sólo un tubo o los finales de la lista: con `||`, `|&`, `;;`, `&` o un salto de renglón, lo que queda no es el comando
  if (/[|&;]$/.test(resto) || /[\r\n]/.test(sacado)) return null;
  // el recorte tal como lo escribió la sesión
  return { limpio: resto, recorte: sacado.trim() };
}

/**
 * El comando que pidió la sesión sin el recorte de la salida, si sin él es la misma firma en su forma exacta, sola, y
 * nada más; si no, null. No se ofrece para la constancia de un cambio de control ni con `--terminal`: esas tienen su
 * propia negativa con la forma que va. Lo usa sólo el texto: con o sin él, la negativa es la misma.
 */
function comandoLimpio({ comando, guion, guiones }) {
  if (!comando || !guion || guiones.length !== 1 || guion === A().CONTROL) return null;
  const s = sinRecorte(comando);
  // una barra invertida al final cambiaría lo que el shell lee del último argumento
  if (!s || /\\$/.test(s.limpio)) return null;
  let can;
  let firmas;
  try { can = A().canonicaDe(s.limpio); firmas = OW().firmasDelComando(s.limpio); } catch (_) { return null; }
  if (!can || can.id !== guion || firmas.length !== 1 || firmas[0] !== guion) return null;
  if (can.palabras.some((w) => w === '--terminal' || /^--terminal=/.test(w))) return null;
  // largo, no se repite entero: la negativa ya lo muestra
  return { ...s, largo: s.limpio.length > 900 };
}

/**
 * Una firma `guion` va sólo en su forma canónica, y sola. Si la sesión le sumó atrás un recorte de la salida, la
 * negativa empieza por el mismo comando sin él: un comienzo exacto de lo que mandó la sesión, sin nada agregado.
 */
function firmaEnSuFormaExacta({ guiones, guion, can, enWindows, comando }) {
  if (guiones.length <= 1 && !(guion && (!can || can.id !== guion))) return SIGO;
  const s = A().firmaDe(guion);
  const forma = `la firma va en su forma exacta, sola, sin \`cd …&&\`, variables ni envolturas (${(enWindows && s.windowsCommand) || s.command} …)`;
  const sin = comandoLimpio({ comando, guion, guiones });
  if (!sin) return niego(forma);
  if (sin.largo) return niego(`corré el mismo comando, solo, sin «${una(sin.recorte, 80)}» atrás: ${forma}`);
  return niego(`${sin.limpio}\n↑ corré ése, solo y tal cual, sin «${una(sin.recorte, 80)}» atrás: ${forma}`);
}

/** Una firma y un escape en el mismo comando: van por separado. */
function firmaYEscapeJuntos({ guion, escapes }) {
  return guion && escapes.length ? niego('una firma y un escape en el mismo comando: van por separado') : SIGO;
}

/**
 * `--terminal` firma en la terminal de la persona: fuera de Windows, el guion corrido desde una pestaña no la tiene y
 * niega aunque la persona haya dado el click. Se niega antes del cuadro, con la forma de la pestaña. En Windows,
 * `--terminal` abre su ventana nueva y sigue como siempre.
 */
function terminalFueraDeWindows({ guion, enWindows, pedidas, can }) {
  if (!guion || enWindows || A().vaATerminal(pedidas) || !can.palabras.some((w) => w === '--terminal' || /^--terminal=/.test(w))) return SIGO;
  return niego(`--terminal es para la terminal de la persona, y el guion corrido desde esta pestaña no la tiene: el click no serviría. No se pidió ni se gastó ninguna aprobación: corré, solo, el mismo comando sin --terminal: ${una(OW().sinTerminal(can.palabras), 900)}`);
}

/** La entrada de node del guion de los controles es la forma de Windows: en Mac y Linux la firma va con el de bash. */
function entradaDeNodeFueraDeWindows({ enWindows, guion, can, casa }) {
  if (enWindows || !guion || !A().esEntradaDeControl(can.palabras[0])) return SIGO;
  return niego(`la entrada de node del guion de los controles firma sólo en Windows: en esta máquina la firma va con bash. No se pidió ni se gastó ninguna aprobación: corré, solo, ${una(OW().controlEnLaOtraForma(can.palabras, { casa }), 900)}`);
}

/** Un guion sin permiso de ejecución no corre: se niega antes de gastar la aprobación. */
function guionSinPermiso({ guion, comando, plataforma, cwd }) {
  const motivo = guion ? A().sinPermisoDeEjecucion(comando, { plataforma, cwd }) : null;
  return motivo ? niego(motivo) : SIGO;
}

/**
 * En Windows, el cambio de controles escrito con el guion de bash: la misma firma pasa por la pestaña con su entrada de
 * node. Se niega con ese comando, sin gastar la aprobación y sin el renglón de sólo terminal.
 */
function guionDeBashEnWindows({ enWindows, guion, can, casa }) {
  const { DE_CONTROL, GUION_DE_CONTROL, base } = A();
  if (!enWindows || !guion || !DE_CONTROL.has(guion) || base(can.palabras[0]) !== GUION_DE_CONTROL) return SIGO;
  return niego(`${OW().noPasaEnWindows({ palabras: can.palabras })}: en Windows la firma de un cambio de control entra por node. No se pidió ni se gastó ninguna aprobación: corré, solo, ${una(OW().controlEnLaOtraForma(can.palabras, { casa }), 900)}`);
}

/** La firma de control con el guion de una copia: otro freno la niega después de gastar el click. */
function guionDeControlDeCopia({ guion, comando, cwd, casa, plataforma }) {
  const motivo = guion && A().DE_CONTROL.has(guion) ? OW().firmaDeControlConGuionDeCopia(comando, { cwd, casa, plataforma }) : null;
  return motivo ? niego(motivo) : SIGO;
}

/**
 * La constancia de un cambio de control sin su lista (ni --entries, ni --file, ni --range con --expect): el guion la
 * niega antes de firmar, y el click se perdía. Va después de lo que pide otra forma del comando.
 */
function controlSinSuLista({ guion, can }) {
  const motivo = guion === A().CONTROL ? OW().constanciaRecortada(can.palabras) : null;
  return motivo ? niego(`${motivo}. No se pidió ni se gastó ninguna aprobación: pedí el comando entero con \`pending\` y corré ése, solo`) : SIGO;
}

/** Un escape tiene que venir a la vista, en su forma de siempre: armado, con env, export o una envoltura, se niega. */
function escapeEscondido({ escapes, comando }) {
  const a = A();
  for (const id of escapes) {
    const nombre = id.slice('escape:'.length);
    const s = a.firmaDe(id);
    const porVariable = /^[A-Za-z_]\w*=\S+ <comando>$/.test(s.command);
    const aLaVista = id === a.MERGE_BYPASS ? a.mergeALaVista(comando)
      : id === a.PEDIDO_DE_AFUERA ? a.pedidoDeAfueraALaVista(comando)
      : id === a.CAMBIO_DE_ORIGIN ? a.cambioDeOriginALaVista(comando)
      : id === a.CONFIG_GLOBAL ? a.configGlobalALaVista(comando)
      : porVariable ? a.variableALaVista(nombre, s.command.split('=')[1].split(' ')[0], comando) : a.nombreALaVista(comando);
    if (!aLaVista) return niego(`el escape ${nombre} viene escondido (un nombre armado, env, export o una envoltura)`);
  }
  return SIGO;
}

/**
 * En Windows, lo que no pasa por la pestaña (un escape, un guion de consola) va sólo por la terminal. `porQueNoPasa()`
 * da el motivo (la ventana lo calcula con `noPasaEnWindows`, el mismo que usa el texto del freno; null fuera de Windows o
 * si pasa), y `anotar(marca)` deja el renglón de la lista que lo dice, antes de negar: owner-next no arma el cuadro.
 */
function soloPorTerminalEnWindows({ porQueNoPasa, anotar }) {
  const motivo = porQueNoPasa();
  if (!motivo) return SIGO;
  anotar({ windows: 'solo-terminal' });
  // el click tampoco se puede comprobar: la negativa lleva su código de causa, que el freno anota (decisión 285)
  return niego(motivo, { motivo: OW().CAUSA_DE_NO_PASA.get(motivo) });
}

// --- la sesión destino ------------------------------------------------------------------------------------------------

/** La sesión destino va con --for-session, no con una variable de sesión en el comando. */
function sesionPorVariable({ mirado }) {
  return A().VARIABLES_DE_SESION.test(mirado) ? niego('la sesión destino va con --for-session, no con una variable de sesión en el comando') : SIGO;
}

/** Sin la sesión del evento no se sabe para quién es el pedido. */
function eventoSinSesion({ sesion }) {
  return A().SESION.test(sesion) ? SIGO : niego('el evento no dice de qué sesión es el pedido');
}

/**
 * Una ruta escrita con «~» en la firma de los controles: el freno y el cuadro leen el comando tal como está escrito, y
 * ese «~» no es una carpeta. Se niega antes del cuadro, con la ruta absoluta que va cuando es la de la propia cuenta.
 */
function rutaConTilde({ guion, can, casa }) {
  const a = A();
  const tilde = guion && can && Array.isArray(can.palabras) && a.esGuionDeControl(can.palabras[0]) ? a.pathWithTilde(can.palabras) : null;
  if (!tilde) return SIGO;
  const own = /^~(?:[\\/]|$)/.test(tilde.value) ? ` (${una(path.join(casa || os.homedir(), tilde.value.replace(/^~[\\/]?/, '')), 300)})` : '';
  return niego(`${tilde.option} ${una(tilde.value, 200)} empieza con «~», y ni el cuadro ni el guion lo leen como la carpeta de una cuenta: escribí la ruta absoluta${own} y repetí el comando`);
}

/** La sesión destino no tiene forma de sesión: la que nombra el comando, o la de --for-session. */
function destinoIlegible({ destino, guion, can }) {
  const a = A();
  if (a.SESION.test(destino)) return SIGO;
  return niego(a.sesionNombrada(guion, can && can.palabras) !== null ? 'la sesión que nombra el comando no se puede leer' : 'la sesión de --for-session no se puede leer');
}

/** El comando nombra una sesión y --for-session otra: van con la misma. */
function nombreYForSessionDistintos({ destino, pedida, guion, can }) {
  if (A().sesionNombrada(guion, can && can.palabras) === null || pedida === null || pedida === destino) return SIGO;
  return niego(`el comando nombra la sesión ${una(destino, 80)} y --for-session ${una(pedida, 80)}: van con la misma sesión`);
}

/** «_nosession» (con cualquier mayúscula) es «sin sesión», no una sesión a la que pedirle una firma. */
function sinSesionComoDestino({ destino, sesion }) {
  const a = A();
  return destino.toLowerCase() === a.SIN_SESION && destino !== sesion ? niego(a.NO_ES_SESION) : SIGO;
}

/**
 * La propia escrita con otras mayúsculas: en un disco que no las distingue es el mismo marcador, y entraría por el
 * camino de «otra sesión» (la delegación, el cuadro para otra).
 */
function propiaConOtrasMayusculas({ destino, sesion }) {
  if (destino === sesion || destino.toLowerCase() !== String(sesion || '').toLowerCase()) return SIGO;
  return niego(`la sesión que nombra el comando (${una(destino, 80)}) es la tuya (${una(sesion, 80)}) escrita con otras mayúsculas: escribila igual que la tuya y repetí el comando`);
}

/** --for-session con el nombre de una sesión y no su id: el guion guardaría lo firmado a nombre, y el click se perdía. */
function nombreEnVezDelId({ pedida, destino, sesion, casa }) {
  if (pedida === null || destino !== pedida || destino === sesion) return SIGO;
  const ids = OW().idsDelNombre(destino, { casa });
  if (!ids.length) return SIGO;
  return niego(`--for-session ${una(destino, 80)} es el nombre de una sesión, y va su id: ${ids.length === 1 ? `el de ${una(destino, 80)} es ${ids[0]}` : `hay ${ids.length} sesiones con ese nombre (${ids.join(', ')}): elegí la que va`}. No se pidió ni se gastó ninguna aprobación: repetí el comando con el id`);
}

/** Una firma sobre un archivo que pidió otra sesión, repetida sin --for-session: el comando que sirve es el de la dueña. */
function otraSesionSinForSession({ guion, pedida, destino, sesion, can, cwd, casa, lista, ahora }) {
  if (!guion || pedida !== null || destino !== sesion) return SIGO;
  const duena = OW().pedidoDeOtraSesion({ firma: guion, palabras: can && can.palabras, cwd: cwd || null, casa, sesion, lista, ahora });
  return duena ? niego(OW().sinForSessionDeOtra(duena)) : SIGO;
}

/** La coordinadora no escribe en los repos: una firma sobre un archivo a su nombre no le sirve a nadie. */
function coordinadoraSinSesionDestino({ guion, destino, sesion, can, cwd, casa }) {
  if (!guion || destino !== sesion) return SIGO;
  const sinDestino = OW().coordinadoraSinDestino({ firma: guion, palabras: can && can.palabras, cwd: cwd || null, casa, sesion });
  return sinDestino ? niego(OW().sinForSessionDeLaCoordinadora(sinDestino, guion, { casa })) : SIGO;
}

/** Una firma que no se corre desde la pestaña de otra sesión. */
function noSeCorreDesdeOtraSesion({ destino, sesion, guion }) {
  if (destino === sesion || !guion) return SIGO;
  const s = A().firmaDe(guion);
  return s.otherSession !== 'yes' ? niego(`«${s.approves}» no se corre desde la pestaña de otra sesión`) : SIGO;
}

// --- la parte de quién firma ------------------------------------------------------------------------------------------
// Un mapa aparte de `REGLAS` (`REGLAS_DE_QUIEN_FIRMA`): las pruebas de las reglas de forma y de sesión apagan todo
// `REGLAS` y esperan que esta parte siga contestando. Estas reglas suman una cuarta forma, `respondo(respuesta)`: `decidir`
// devuelve esa respuesta entera (dejar pasar, preguntar o negar con su propio texto). Cada una
// recibe el estado del pedido que arma `decidir` (`e`: lo que calcularon los pasos y las reglas de antes) y devuelve lo
// que supo con `sigo(datos)`: `decidir` lo suma al estado para las que siguen. Le preguntan a `quienFirma` (el lugar
// único, who-signs.js) la refirma, el rojo propio, el trámite y la delegación (y, por ella, el desvío); las demás usan
// esa respuesta, porque `quienFirma` no sabe si la persona ya aprobó ni si la pestaña pide permisos.

const respondo = (respuesta) => Object.freeze({ que: 'respondo', respuesta });

/** La refirma tras traer main: no se firma. El guion la reconoce, y la revisión la acepta con la constancia que ya está. */
function refirmaTrasTraerMain(e) {
  const a = A();
  if (!(e.guiones.length === 1 && e.guiones[0] === a.CONTROL && !e.escapes.length)) return SIGO;
  const c0 = a.canonicaDe(e.comando, e.topes, e.donde);
  if (!(c0 && c0.id === a.CONTROL && c0.palabras.includes('--base') && !a.VARIABLES_DE_SESION.test(e.comando))) return SIGO;
  let c = null;
  try { c = e.clasificar(c0.palabras, e.evento.cwd, e.env, e.ahora + (Date.now() - e.arranque)); } catch (_) { c = null; }
  // sin saber si es un cambio de control o una refirma no se le pide nada a nadie: nada se gastó, y se repite
  if (c && c.sinTiempo) return respondo({ decision: 'deny', firmas: e.pedidas, texto: a.SIN_CLASE_A_TIEMPO });
  if (!(c && c.clase === a.REFIRMA && typeof c.refirma_de === 'string')) return SIGO;
  const r = e.quienFirma({ firma: a.REFIRMA, sesion: e.sesion, destino: e.sesion, casa: e.casa, contexto: { refirmaReconocida: true } });
  return r && r.quien === 'nadie' ? NO_HACE_FALTA : SIGO;
}

/**
 * El arreglo del rojo de CI de su propio pedido lo abre la sesión sin firma: sólo en su forma exacta y sola, sin una
 * variable de sesión, --for-session ni --terminal, y si el perfil no lo deja al dueño. Antes de soltarlo escribe la
 * constancia que el guion exige (T-985): si no puede, niega.
 */
function rojoPropioDeLaCI(e) {
  const a = A();
  if (a.VARIABLES_DE_SESION.test(e.mirado) || !a.SESION.test(e.sesion) || e.sesion === a.SIN_SESION
    || !a.rojoPropio({ pedidas: e.pedidas, comando: e.mirado, can: e.canAdhoc, casa: e.casa, env: e.env })) return SIGO;
  const r = e.quienFirma({ firma: a.CI_ROJO, sesion: e.sesion, destino: e.sesion, casa: e.casa, contexto: { rojoPropio: true } });
  if (!r || r.quien !== 'nadie') return SIGO;
  try {
    const casaDelEstado = e.casa === undefined ? a.casaDeLaCuenta(e.userInfo ? { userInfo: e.userInfo } : undefined) : e.casa;
    a.anotarRojoPropio(a.stateDir(casaDelEstado), { sesion: e.sesion, comando: e.comando, palabras: e.canAdhoc.palabras, cwd: e.donde.cwd, ahora: e.ahora });
  } catch (err) { return niego(`no pude anotar la constancia del arreglo del rojo propio (${err.code || err.message})`); }
  return NO_HACE_FALTA;
}

/** La casa de la cuenta: la que se pasa o la del usuario; sin poder resolverla, se niega. */
function casaDeLaCuenta(e) {
  if (e.casa !== undefined) return SIGO;
  try { return sigo({ casa: A().casaDeLaCuenta(e.userInfo ? { userInfo: e.userInfo } : undefined) }); } catch (err) { return niego(`no se pudo resolver la casa de la cuenta (${err.message})`); }
}

/**
 * El mismo pedido sobre el camino corto que la sesión destino ya tiene abierto y firmado (T-1799): no se firma de nuevo.
 * El guion lo reconoce, dice «ya está abierto» y no escribe nada. También el que pasó el tope.
 */
function caminoCortoYaAbierto(e) {
  const a = A();
  if (!((e.guion === 'adhoc-lane' || e.guion === a.SOBRE_CUPO) && e.pedidas.length === 1 && !e.escapes.length)) return SIGO;
  const destino = a.destinoDe(e.can.palabras, e.sesion, e.guion);
  return a.SESION.test(destino) && a.adhocYaAbierto({ palabras: e.can.palabras, destino, casa: e.casa, cwd: e.evento.cwd || null, sesion: e.sesion }) ? NO_HACE_FALTA : SIGO;
}

/**
 * Lo que dice el perfil sobre la firma de trámite, antes del árbol: sólo un guion sin escapes, o un solo escape sin guion
 * (la constancia del freno de seguridad es una por comando). Lo que contesta el perfil (`tramite.ok`), y no a quién le
 * toca, decide si la regla del árbol se mira antes o después: el cuadro de la CI o la huella en contra no la mueven.
 */
function tramiteDelPerfil(e) {
  const unaSola = (e.guion && !e.escapes.length) || (!e.guion && e.escapes.length === 1);
  if (!unaSola) return sigo({ automatica: { ok: false, motivo: null }, saltoElArbol: false });
  const r = e.quienFirma({ firma: e.pendientes[0], sesion: e.sesion, destino: e.sesion, casa: e.casa, tramite: e.tramite, contexto: { solo: 'tramite', ids: e.pendientes } });
  const t = (r && r.tramite) || { ok: false, motivo: null };
  return sigo({ automatica: { ok: t.ok, motivo: t.motivo }, saltoElArbol: t.ok });
}

/**
 * Con la sesión destino ya conocida, el lugar único dice si la firma de trámite sigue: para otra sesión no salen las que
 * se escribirían a nombre de quien pide, y nunca la que la CI pide con el cuadro del dueño.
 */
function tramiteSegunElLugarUnico(e) {
  if (!e.automatica.ok) return SIGO;
  const r = e.quienFirma({ firma: e.pendientes[0], sesion: e.sesion, destino: e.guion ? e.destino : e.sesion, casa: e.casa, tramite: e.tramite,
    contexto: { solo: 'tramite', ids: e.pendientes, perfilDijo: e.automatica } });
  return r && r.quien === 'tramite' ? SIGO : sigo({ automatica: { ok: false, motivo: r ? (r.crudo === undefined ? r.motivo : r.crudo) : null } });
}

/**
 * Un click o un «aprobado» de la persona a ESTE pedido gana a la firma de trámite: la firma es suya y queda con su vía.
 * Acá sólo se mira; se gasta más abajo. El cuadro se arma sólo si hay alguna aprobación anotada sin vencer.
 */
function aprobacionGanaAlTramite(e) {
  const a = A();
  if (!(e.automatica.ok && e.guion && e.pendientes.length === 1 && a.hayAprobacionesAnotadas({ aprobaciones: e.aprobaciones, casa: e.casa, sesion: e.sesion, ahora: e.ahora }))) return SIGO;
  const cuadro = a.cuadroPara({ firma: e.pendientes[0], comando: e.comando, palabras: e.can && e.can.palabras, destino: e.destino, cwd: e.evento.cwd, casa: e.casa, sesion: e.sesion, memo: e.criterios });
  const ap = a.aprobacionExplicita({ pendientes: e.pendientes, sesion: e.sesion, destino: e.destino, casa: e.casa, ahora: e.ahora, cwd: e.evento.cwd, aprobaciones: e.aprobaciones,
    herramienta: { pid: e.tool.pid, inicio: e.tool.inicio }, cuadro: cuadro || {}, arbol: e.arbol });
  return ap.ok ? sigo({ aprobadaAntes: ap, automatica: { ok: false, motivo: null } }) : SIGO;
}

/** El tope del camino corto: un camino corto que no entra en lo que se abre sin persona no sale de trámite. */
function topeDelTramite(e) {
  if (!(e.automatica.ok && e.guion && e.pendientes.length === 1) || e.firmaGuion !== 'adhoc-lane') return SIGO;
  const cupo = A().rutinaSinPermisos({ guion: e.firmaGuion, pendientes: e.pendientes, palabras: e.can && e.can.palabras, destino: e.destino, casa: e.casa, topes: e.topes, cwd: e.evento.cwd || null, sesion: e.sesion });
  return cupo.ok ? SIGO : sigo({ automatica: { ok: false, motivo: cupo.motivo } });
}

/** El chequeo del guion: sin él no se firma sola; va a la ventana y la da el dueño. */
function chequeoDelTramite(e) {
  const a = A();
  if (!(e.automatica.ok && e.guion && e.pendientes.length === 1 && a.CON_PRECHEQUEO.has(e.firmaGuion))) return SIGO;
  let c = null;
  try { c = e.comprobar({ firma: e.firmaGuion, palabras: e.can.palabras, cwd: e.evento.cwd, sesion: e.sesion, casa: e.casa, via: 'automatica', sinPersona: true }); } catch (err) { c = { niega: `no pude correr el chequeo del guion (${err.message})` }; }
  return c && (c.niega || c.sinRespuesta) ? sigo({ automatica: { ok: false, motivo: una(c.niega || c.sinRespuesta, 300) } }) : SIGO;
}

/**
 * La firma de trámite: el registro, con la máquina donde se firmó (la constancia de la refirma la exige, y sin la huella
 * no sale), y la respuesta. Un escape solo no deja registro.
 */
function firmaDeTramite(e) {
  const a = A();
  if (e.automatica.ok && e.guion && e.pendientes.length === 1) {
    let maquina = null;
    try { const fp = (e.huellaDeLaMaquina || a.huellaDeEstaMaquina)(); maquina = fp && !fp.error && fp.huella ? fp.huella : null; } catch (_) { maquina = null; }
    if (!maquina) return sigo({ automatica: { ok: false, motivo: 'no pude leer la huella de esta máquina' } });
    try {
      a.escribirRegistro(e.casa, { firma: e.firmaGuion, sesion: e.sesion, destino: e.destino, tool_use_id: e.evento.tool_use_id == null ? null : String(e.evento.tool_use_id),
        sha256: a.sha256(e.comando), comando: e.comando, herramienta: { pid: e.tool.pid, inicio: e.tool.inicio }, ts: new Date(e.ahora).toISOString(), corrida: a.corridaDe(e.casa, e.destino),
        via: 'automatica', maquina });
    } catch (err) {
      return niego(`no se pudo escribir el registro de la firma de trámite (${err.code || err.message})`);
    }
    return respondo({ decision: 'allow', via: 'automatica', relevo: e.sesion, firmas: e.pendientes, texto: `firma de trámite: la da el arnés, sin persona (${a.firmaDe(e.firmaGuion).approves})` });
  }
  if (e.automatica.ok && !e.guion && e.escapes.length === 1) {
    return respondo({ decision: 'allow', via: 'automatica', relevo: e.sesion, firmas: e.pendientes, texto: `firma de trámite: la da el arnés, sin persona (${e.pendientes.map((id) => a.firmaDe(id).approves).join('; ')})` });
  }
  return e.automatica.ok ? sigo({ automatica: { ok: false, motivo: null } }) : SIGO;
}

/**
 * Un arreglo común, con los modos prendidos, lo abre el click con que la persona elige el modo. La regla suelta el comando
 * con la constancia que el guion exige (la del rojo propio); el guion registra el modo y, sin uno elegido por una persona,
 * no abre. Con el modo sin elegir, sólo donde hay un cuadro que reemplazar en esta pestaña: una sesión cuyas preguntas van
 * a la coordinadora sigue con su firma, y lo de rutina en una pestaña sin permisos, «hecho y avisado».
 */
function caminoCortoPorElModo(e) {
  const a = A();
  // sin --for-session, el arreglo es siempre de la propia sesión
  if (!(e.guion === 'adhoc-lane' && e.pedida === null)) return SIGO;
  const pedido = { palabras: e.can.palabras, cwd: e.evento.cwd || null, casa: e.casa, sesion: e.sesion };
  const preguntaAca = () => (e.enWindows || !a.coordinadoraDeLaSesion({ home: e.casa, sid: e.sesion, ahora: e.ahora, ...(e.lista && e.lista.env ? { env: e.lista.env } : {}) }))
    && !(e.sinVentana && !e.deFondo && a.rutinaSinPermisos({ guion: e.guion, pendientes: e.pendientes, destino: e.destino, topes: e.topes, ...pedido }).ok);
  if (!a.abreConElModo({ ...pedido, preguntaAca })) return SIGO;
  try {
    a.anotarRojoPropio(a.stateDir(e.casa), { firma: e.guion, sesion: e.sesion, comando: e.comando, palabras: e.can.palabras, cwd: e.donde.cwd, ahora: e.ahora });
  } catch (err) { return niego(`no pude anotar la constancia del arreglo que abre el modo (${err.code || err.message})`); }
  return NO_HACE_FALTA;
}

/**
 * La delegación del perfil: cada firma con todas las llaves del perfil corre sin ventana. Pregunta al lugar único por
 * `delegacionDelFreno`, la misma pregunta que le hace owner-next antes de darle una firma a la coordinadora.
 */
function delegacionDelPerfil(e) {
  let dl;
  try {
    dl = A().delegacionDelFreno({ pendientes: e.pendientes, firmaGuion: e.firmaGuion, sesion: e.sesion, destino: e.destino, casa: e.casa, palabras: e.can && e.can.palabras,
      cwd: e.donde.cwd, topes: e.topes, delegacion: e.delegacion, enWindows: e.enWindows, quienFirma: e.quienFirma });
  } catch (err) { return niego(`no se pudo consultar la delegación del perfil (${err.message})`); }
  return sigo({ delegada: dl.delegada, sinDelegar: dl.sinDelegar, soloClick: dl.soloClick, clickDelDueno: dl.clickDelDueno });
}

/** Un cuadro de sólo click no se contesta desde la pestaña de otra sesión: para otra, sólo la delegación del perfil. */
function soloClickParaOtra(e) {
  if (!(e.destino !== e.sesion && e.soloClick && !e.delegada)) return SIGO;
  return niego(`«${A().firmaDe(e.pendientes[0]).approves}» se pide para otra sesión sólo por la delegación del perfil${e.sinDelegar ? ` (${una(e.sinDelegar, 200)})` : ''}: la aprueba la persona con un click en la pestaña de esa sesión`);
}

/**
 * El desvío (delegation-routing.js): lo que la sesión que trabaja pide para sí y la coordinadora puede firmar por
 * delegación no va a la persona. Se niega sin ventana ni cuadro y queda en la lista con el comando que corre ella. Antes
 * gana la aprobación explícita de la persona; lo de rutina en una pestaña sin permisos sigue «hecho y avisado»; y lo que
 * el guion iba a negar se niega con su texto, sin renglón. Se mira sólo si la delegación del perfil no la firmó.
 */
function desvioALaCoordinadora(e) {
  const a = A();
  const { can, destino, sesion, firmaGuion, pendientes, evento } = e;
  const pideParaSi = Boolean(e.guion) && pendientes.length === 1 && pendientes[0] === firmaGuion && !e.escapes.length && destino === sesion
    && a.forSessionDe(can && can.palabras) === null && !e.enWindows && !e.soloClick && !e.clickDelDueno && !e.delegada && !e.pideCuadro;
  if (!pideParaSi) return SIGO;
  const DR = a.WS().delegacion.desvio();
  let d;
  try { d = DR.delegable({ firma: firmaGuion, destino, casa: e.casa, palabras: can.palabras, cwd: evento.cwd || null, delegacion: e.delegacion, plataforma: e.plataforma, ...(e.lista || {}) }); } catch (err) { d = { ok: false, motivo: `no pude consultar el desvío (${err.message})` }; }
  if (d.ok && !/^[\w-]{1,80}$/.test(String(evento.tool_use_id == null ? '' : evento.tool_use_id))) d = { ok: false, motivo: 'el evento no dice qué pedido es: sin eso la coordinadora no lo puede comprobar' };
  if (!d.ok) return sigo({ sinDesvio: d.callar ? null : d.motivo });
  const cuadro = a.cuadroPara({ firma: firmaGuion, comando: e.comando, palabras: can.palabras, destino, cwd: evento.cwd, casa: e.casa, sesion, memo: e.criterios });
  const ap = a.aprobacionExplicita({ pendientes, sesion, destino, casa: e.casa, ahora: e.ahora, cwd: evento.cwd, aprobaciones: e.aprobaciones, herramienta: { pid: e.tool.pid, inicio: e.tool.inicio }, cuadro: cuadro || {}, arbol: e.arbol });
  const rutina = e.sinVentana && !e.deFondo ? a.rutinaSinPermisos({ guion: firmaGuion, pendientes, palabras: can.palabras, destino, casa: e.casa, topes: e.topes, cwd: e.donde.cwd, sesion }) : { ok: false };
  if (ap.ok || rutina.ok) return SIGO;
  // un chequeo que no se pudo correr no desvía: el renglón podría ser algo que el guion niega
  let chequeo = null;
  if (a.CON_PRECHEQUEO.has(firmaGuion)) {
    let c = null;
    // nadie mira una ventana mientras se decide el desvío: el chequeo usa lo que le queda al freno, no los 12 s (T-1905)
    try { c = e.comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa: e.casa, via: null, sinPersona: true }); } catch (err) { chequeo = `no pude correr el chequeo del guion (${err.message})`; }
    if (c && c.niega) return respondo({ decision: 'deny', firmas: pendientes, texto: `No te la desvié a la coordinadora: el comando se iba a negar antes de usar la firma. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` });
    // sin el chequeo no se desvía: la firma va a la ventana y la da el dueño
    if (c && c.sinRespuesta) chequeo = c.sinRespuesta;
  }
  if (chequeo) return sigo({ sinDesvio: chequeo });
  let anotada = null;
  try {
    anotada = a.anotarFirmaEnLaLista({ casa: e.casa, firma: firmaGuion, titulo: a.firmaDe(firmaGuion).approves, sesion, destino, comando: e.comando, palabras: can.palabras, cwd: evento.cwd || null, ahora: e.ahora,
      delegable: { comando: d.comando, coordinadora: d.coordinadora, cwd: d.cwdCoord, tool_use_id: String(evento.tool_use_id), plazo_min: Math.round(DR.plazoMs({ casa: e.casa, ...(e.lista || {}) }) / 60000) } });
  } catch (err) { return sigo({ sinDesvio: `no pude anotar el renglón para la coordinadora (${err.message})` }); }
  if (!anotada) return SIGO;
  a.avisarOficina(destino, e.casa);
  return respondo({ decision: 'deny', via: 'desviada', firmas: pendientes, id: anotada.id,
    texto: `Esta firma la da la coordinadora por delegación: quedó anotada (${anotada.id}). No le pidas nada a la persona ni repitas el comando: esperá su aviso.` });
}

/**
 * La decisión de seguir en autónomo que el dueño ya dio en su terminal (autonomy-decision.js): con un permiso vigente
 * no hay nada que firmar ni que preguntar; el comando lo valida contra la detención y lo gasta.
 */
function seguirEnAutonomo(e) {
  if (!(e.clickDelDueno && e.pendientes[0] === 'autonomy-resume' && e.destino === e.sesion)) return SIGO;
  let permiso = null;
  try { permiso = A().permisoDeAutonomia(e.casa, e.destino); } catch (_) { permiso = null; }
  return permiso ? NO_HACE_FALTA : SIGO;
}

/**
 * Un cambio de control con huellas que no son las de la punta lo niega el guion después del click: se dice antes de
 * armar el cuadro, la ventana o el renglón de la lista, y el dueño no clickea para nada (T-976).
 */
function controlFueraDeLaPunta(e) {
  const a = A();
  if (!(a.esDeControl(e.pendientes) && e.can && e.can.palabras)) return SIGO;
  let fuera = null;
  try { fuera = a.entradasFueraDeLaPunta(e.can.palabras, e.evento.cwd); } catch (_) { fuera = null; }
  if (!fuera) return SIGO;
  return respondo({ decision: 'deny', firmas: e.pendientes, texto: `${fuera}. No hay cuadro que aprobar: el guion la negaría después del click. Traé la rama al día y pedí el comando de nuevo de donde salió: \`run-base-controls.sh pending\` para los archivos de control, o el banco de la base (bench-against-base.js) para la firma de todo el pedido.` });
}

/**
 * Donde la ventana no llega (una pestaña sin permisos, una sesión de fondo, Windows, lo que aprueba sólo un click, la
 * coordinadora viva), vale la aprobación explícita de la persona: su click en el cuadro de opciones o su «aprobado»
 * escrito, uno por firma. Va antes de «hecho y avisado» y de la delegación: si la persona aprobó, la firma es suya. Sin
 * ella, la delegación sigue; lo demás pasa a `negativaSinVentana`.
 */
function aprobacionDeLaPersona(e) {
  const a = A();
  if (!(e.aprobadaAntes || e.delegada || e.sinVentana || e.deFondo || e.enWindows || e.soloClick || e.clickDelDueno || e.haciaLaCoordinadora)) return SIGO;
  const cuadro = e.pendientes.length === 1 ? a.cuadroPara({ firma: e.pendientes[0], comando: e.comando, palabras: e.can && e.can.palabras, destino: e.destino, cwd: e.evento.cwd, casa: e.casa, sesion: e.sesion, memo: e.criterios }) : null;
  // la que ganó a la firma de trámite ya se buscó con este mismo cuadro
  const ap = e.aprobadaAntes || a.aprobacionExplicita({ pendientes: e.pendientes, sesion: e.sesion, destino: e.destino, casa: e.casa, ahora: e.ahora, cwd: e.evento.cwd, aprobaciones: e.aprobaciones,
    herramienta: { pid: e.tool.pid, inicio: e.tool.inicio }, cuadro: cuadro || {}, arbol: e.arbol, ...(e.enSuPestana ? { enLaLista: false } : {}) });
  if (ap.ok) {
    // el click valió: el mismo cuadro pedido otra vez más tarde es un pedido nuevo, no un intento fallido
    if (e.enWindows && cuadro && cuadro.sello) olvidarCuadro(e.casa, { firma: e.pendientes[0], sesion: e.sesion, sello: cuadro.sello });
    return sigo({ aprobada: ap, delegada: null });
  }
  if (e.delegada) return sigo({ sinAprobacion: ap.motivo });
  return sigo({ sinAprobacion: ap.motivo, sinPersona: { aprobacion: ap, cuadro } });
}

/**
 * Sin aprobación de la persona donde la ventana no llega: lo de rutina en una pestaña sin permisos sigue «hecho y
 * avisado»; lo demás se niega y dice cómo aprobarlo, y queda en la lista de la coordinadora. En una sesión de fondo no hay
 * «hecho y avisado»: nadie ve el aviso en la pestaña.
 */
function negativaSinVentana(e) {
  if (!e.sinPersona) return SIGO;
  const a = A();
  const { aprobacion: ap, cuadro } = e.sinPersona;
  const { firmaGuion, pendientes, can, destino, sesion, evento, casa, deFondo, enWindows, soloClick, clickDelDueno, haciaLaCoordinadora } = e;
  const rutina = a.rutinaSinPermisos({ guion: firmaGuion, pendientes, palabras: can && can.palabras, destino, casa, topes: e.topes, cwd: e.donde.cwd, sesion });
  // nombrar o retirar a la coordinadora: lo que el guion negaría se dice antes del cuadro, sin gastar el click
  let chequeoPrevio = null;
  if (a.CHEQUEO_ANTES_DEL_CUADRO.has(firmaGuion)) {
    let c = null;
    // de fondo o hacia la coordinadora nadie espera el cuadro mirando: el chequeo usa lo que le queda al freno (T-1905)
    try { c = e.comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, sinPersona: deFondo || haciaLaCoordinadora }); } catch (_) { c = null; }
    if (c && c.niega) return respondo({ decision: 'deny', firmas: pendientes, texto: `No abrí la ventana ni te doy el cuadro: el comando se iba a negar antes de usar la firma, y el click se perdería. Lo que dijo: ${una(c.niega, 800)}` });
    chequeoPrevio = c;
  }
  if (!(enWindows || deFondo || !rutina.ok || haciaLaCoordinadora)) return SIGO;
  const porQue = soloClick ? (firmaGuion === a.SOBRE_CUPO ? 'pasar el tope del camino corto no se aprueba en la ventana' : 'esto lo firma el dueño con un click en esta pestaña, no la ventana')
    : clickDelDueno ? (a.DELEGADAS_POR_DEFECTO.includes(pendientes[0]) ? 'esto lo firma el click del dueño, o la coordinadora pedida para esta sesión; no la ventana' : 'esto lo firma sólo el click del dueño, no la ventana; la coordinadora, sólo en el modo suspendido') : enWindows ? 'en Windows la ventana de permiso no firma' : deFondo ? 'esta sesión corre de fondo: la ventana de permiso no le llega a nadie seguro'
    : haciaLaCoordinadora ? 'con la coordinadora viva, la firma no se pide en la ventana de esta pestaña: se la pasa ella al dueño'
    : `${e.laPestana}: la ventana se aprobaría sola, sin el Sí del dueño`;
  // lo que el guion iba a negar no se le manda a la coordinadora: el click del dueño se perdería. La que se comprueba
  // antes del cuadro ya se comprobó arriba (T-1829). De fondo se comprueban también las demás, salvo guardar: su
  // chequeo corre los controles del commit de cada repo y casi nunca termina antes que el reloj del freno (T-1832)
  const yaComprobada = a.CHEQUEO_ANTES_DEL_CUADRO.has(firmaGuion);
  if (e.guion && a.CON_PRECHEQUEO.has(firmaGuion) && (haciaLaCoordinadora || yaComprobada || (deFondo && firmaGuion !== 'save'))) {
    let c = chequeoPrevio;
    if (!yaComprobada) {
      // de fondo o hacia la coordinadora nadie mira una ventana: el chequeo usa lo que le queda al freno (T-1905)
      try { c = e.comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: null, sinPersona: deFondo || haciaLaCoordinadora }); } catch (_) { c = null; }
    }
    if (c && c.niega) return respondo({ decision: 'deny', firmas: pendientes, texto: `No anoté el pedido en la lista ni te doy el cuadro: el comando se iba a negar antes de usar la firma, y el click se perdería. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` });
    // sin respuesta, la firma que se comprueba antes del cuadro no va a una lista que nadie mira desde esta sesión:
    // si el guion la negara, el cuadro cambiaría después del click (T-1829)
    const nadieMira = deFondo || haciaLaCoordinadora;
    if (c && c.sinRespuesta && nadieMira && yaComprobada && !a.CHEQUEO_APARTE[firmaGuion]) {
      // sin la terminal (decisión 285): la ejecución espera a que el chequeo conteste
      return respondo({ decision: 'deny', firmas: pendientes, texto: `No anoté el pedido en la lista ni te doy el cuadro: el chequeo de antes de la firma no contestó (${una(c.sinRespuesta, 200)}), y si el comando se negara el click del dueño se perdería. Volvé a correr el mismo comando cuando baje la carga. Si el chequeo vuelve a no contestar, la ejecución espera: repetí el mismo comando más tarde, y la firma no se pide por otro camino` });
    }
    // sin respuesta del chequeo, la que tiene su comando aparte no va a la lista: no se sabe si el click serviría (T-1208)
    if (nadieMira && c && c.sinRespuesta && a.CHEQUEO_APARTE[firmaGuion]) {
      const mirar = (can.palabras || []).map((p) => (p === firmaGuion ? a.CHEQUEO_APARTE[firmaGuion] : p)).join(' ');
      return respondo({ decision: 'deny', firmas: pendientes, texto: `No anoté el pedido en la lista ni te doy el cuadro: el chequeo de antes de la firma no contestó (${una(c.sinRespuesta, 200)}), y si el comando se negara el click del dueño se perdería. Mirá antes si pasaría, sin firmar: ${una(mirar, 600)}. Si dice «pasaría», volvé a pedirla; si no, arreglá lo que diga. Si el chequeo vuelve a no contestar, la ejecución espera: repetí el mismo comando más tarde, y la firma no se pide por otro camino` });
    }
  }
  const anotado = a.anotarNegativa({ casa, sesion, destino, guion: e.guion, pendientes, comando: e.comando, palabras: can && can.palabras, cuadro, cwd: evento.cwd, ahora: e.ahora, deFondo, lista: e.lista, enSuPestana: e.enSuPestana });
  // recién anotada, el motivo se lee con la firma en la lista: una sola vía también en la primera negativa (T-864)
  let motivoDeLaAprobacion = ap.motivo;
  let clickSinLeer = Boolean(ap.noLeida);
  if (anotado && !e.aprobadaAntes) {
    const b = a.aprobacionExplicita({ pendientes, sesion, destino, casa, ahora: e.ahora, cwd: evento.cwd, aprobaciones: e.aprobaciones, herramienta: { pid: e.tool.pid, inicio: e.tool.inicio }, cuadro: cuadro || {}, arbol: e.arbol, enLaLista: true });
    if (b && !b.ok && b.motivo) { motivoDeLaAprobacion = b.motivo; clickSinLeer = clickSinLeer || Boolean(b.noLeida); }
  }
  // la sesión que abrió la coordinadora le manda el cuadro a ella; lo que no se pudo leer lo anota la función, y sin
  // poder cargarla, el texto de siempre
  let coordinadora = haciaLaCoordinadora;
  if (deFondo) {
    try { coordinadora = a.coordinadoraDeLaSesion({ home: casa, sid: sesion, ahora: e.ahora, ...(e.lista && e.lista.env ? { env: e.lista.env } : {}) }); } catch (err) {
      a.anotarEnLosErrores(casa, `[${new Date().toISOString()}] owner-window: no cargué el freno de preguntas (${err.message}): el texto de siempre\n\n`);
    }
  }
  // sin la lista, la negativa dice por qué el pedido no le llega a la coordinadora
  const sinLista = coordinadora && !anotado ? a.porQueSinLista({ casa, pendientes, destino, sesion, cuadro }) : null;
  const noSeDesvio = e.sinDesvio ? `No se desvió a la coordinadora: ${una(e.sinDesvio, 200)}` : null;
  const r = a.negarSinVentana(`${porQue}${rutina.motivo && !enWindows ? `, y ${rutina.motivo}` : ''}; ${motivoDeLaAprobacion}${noSeDesvio ? `. ${noSeDesvio}` : ''}`, pendientes, e.paraTerminal, cuadro, deFondo, anotado, coordinadora, sinLista);
  // en Windows un click que no se pudo comprobar no lleva a la terminal (decisión 285): se vuelve a dar el mismo cuadro,
  // con el motivo. Cada vez que se pide el mismo cuadro cuenta como un click que no llegó (uno que el gancho no anotó, que
  // no valió o que no se pudo leer; con el cuadro en la lista de la coordinadora, el comando repetido después de su
  // aviso). Después de INTENTOS_DEL_CUADRO la ejecución espera: sin cuadro ni terminal, y la firma no pasa a la
  // coordinadora. La falla se anota una sola vez en el registro que sube al buzón, con el código de su causa. La lista que
  // no terminó en su plazo no habla de ningún click: se repite el comando y no cuenta
  const cuenta = Boolean(enWindows && r.cuadro && r.cuadro.sello && !a.listaSinTerminar(cuadro && cuadro.error));
  const dado = cuenta ? cuadroYaDado(casa, { firma: pendientes[0], sesion, sello: r.cuadro.sello, ahora: e.ahora }) : { antes: 0, recienAnotada: false };
  if (dado.antes >= INTENTOS_DEL_CUADRO) {
    const motivo = dado.recienAnotada ? { motivo: causaDelClick(clickSinLeer, motivoDeLaAprobacion) } : {};
    return respondo({ decision: 'deny', firmas: pendientes, texto: esperaSinClick(motivoDeLaAprobacion, dado.recienAnotada, dado.hasta), ...motivo });
  }
  const fallas = cuenta ? Math.max(dado.antes, clickSinLeer ? 1 : 0) : 0;
  // en Windows la negativa es la forma de entregar el cuadro: con el cuadro en esta pestaña se dice que no es un error, y
  // que repetir el comando sin la aprobación no firma; desde el segundo intento, que el click anterior no se pudo
  // comprobar. No va donde no hay cuadro
  const conCuadro = Boolean(enWindows && r.cuadro && /mostrale AskUserQuestion/.test(r.texto));
  const aviso = fallas > 0 ? `${otraVezElCuadro(fallas, conCuadro)} Por qué: ` : conCuadro ? `${NO_ES_UN_ERROR} Por qué: ` : '';
  const texto = `${aviso}${r.texto}`;
  return respondo(texto === r.texto ? r : { ...r, texto });
}

// lo primero que dice la negativa de Windows que trae el cuadro para esta pestaña
const NO_ES_UN_ERROR = 'No es un error: así llega el cuadro de esta firma. Sin la aprobación de la persona, repetir el comando se niega igual.';
// cuántas veces se da el mismo cuadro sin un click comprobado antes de dejar la ejecución esperando (lo decidió la
// coordinadora el 26/12): a la tercera falla no es mala suerte, es la máquina
const INTENTOS_DEL_CUADRO = 3;
// cuánto vale la marca de un cuadro ya dado: pasado ese tiempo, el mismo cuadro cuenta como pedido por primera vez. Cada
// pedido cuenta, aunque nadie haya visto el cuadro: una sesión que insiste sola llega a la espera, y por eso la espera es
// corta: la persona nunca queda más de media hora sin cuadro
const CUADRO_DADO_MS = 30 * 60 * 1000;
// cuánto se recuerda que la falla de un cuadro ya quedó en el registro: las medias horas que siguen no la anotan otra vez
const FALLA_ANOTADA_MS = 12 * 60 * 60 * 1000;

/** El segundo y el tercer intento: el click anterior no se pudo comprobar, y va el mismo cuadro otra vez. */
function otraVezElCuadro(fallas, conCuadro) {
  const intento = `intento ${fallas + 1} de ${INTENTOS_DEL_CUADRO}`;
  return conCuadro ? `El click anterior no se pudo comprobar, así que la firma sigue pendiente. No es un error de la persona: mostrale el mismo cuadro otra vez y decile que un click alcanza (${intento}).`
    : `El click anterior no se pudo comprobar, así que la firma sigue pendiente (${intento}).`;
}

/**
 * La causa de la falla, con un código de la lista cerrada del registro (guard-record.js `CAUSAS_SIN_CLICK`): un click
 * que no se pudo leer, uno que se leyó y no valió, o ninguno anotado (el cuadro no se contestó, o el gancho no lo anotó).
 */
function causaDelClick(clickSinLeer, motivo) {
  if (clickSinLeer) return 'click-sin-leer';
  return /no hay un click (?:del dueño |de la persona )?en el cuadro/.test(String(motivo || '')) ? 'click-sin-anotar' : 'click-que-no-vale';
}

/**
 * La hora `ms` como la lee la persona en su reloj: HH:MM, en la hora de la máquina, redondeada al minuto siguiente si
 * trae segundos: cortada, un pedido hecho a esa hora en punto llega antes de que venza la cuenta y suma un intento.
 */
function horaDeReloj(ms) {
  const d = new Date(Math.ceil(ms / 60000) * 60000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * La negativa después del último intento: la ejecución espera hasta `hasta` (la hora en que vence la marca del cuadro).
 * Ni terminal ni coordinadora, y la persona sabe qué hacer y a qué hora.
 */
function esperaSinClick(motivo, recienAnotada, hasta) {
  const cuando = Number.isFinite(hasta) ? `desde las ${horaDeReloj(hasta)}` : `en ${Math.round(CUADRO_DADO_MS / 60000)} minutos`;
  return `El cuadro de esta firma ya se dio ${INTENTOS_DEL_CUADRO} veces y ningún click se pudo comprobar en esta máquina (${una(motivo, 300)}). `
    + `No es algo que la persona hizo mal: es una falla del arnés en esta máquina, y ${recienAnotada ? 'quedó' : 'ya está'} anotada en el registro que sube al buzón del equipo, así quien mantiene el arnés la ve hoy. `
    + 'Esta ejecución queda esperando la firma: no se firma por la terminal ni la da la coordinadora. No vuelvas a pedir el cuadro antes de esa hora. '
    + 'Decíselo así a la persona, y que mientras tanto puede seguir con otra historia u otra ejecución, revisar el código o escribir la próxima historia. '
    + `El cuadro se puede pedir otra vez ${cuando}: pedí el mismo comando una sola vez, y vuelve a dar el cuadro.`;
}

/** La marca de cuadros dados de una firma y una sesión (`cuadroYaDado`), o null si la sesión no tiene la forma de siempre. */
function marcaDeCuadros(casa, firma, sesion) {
  if (!/^[\w-]+$/.test(String(sesion || ''))) return null;
  try { return path.join(OW().carpeta(casa), 'cuadros-dados', `${String(firma).replace(/[^\w-]/g, '_')}--${sesion}.json`); } catch (_) { return null; }
}

/**
 * El click de este cuadro valió: su sello sale de la marca, así el mismo comando pedido otra vez (un escape repetido, la
 * misma firma en otra vuelta) empieza la cuenta de cero y no llega a la espera con una falla que no hubo. Lo que no se
 * puede leer o escribir queda como está: la marca vence sola a la media hora.
 */
function olvidarCuadro(casa, { firma, sesion, sello }) {
  // sin efectos (owner-window.js `cuadroSinEfectos`) no se toca la marca, igual que en `cuadroYaDado`
  if (A().enModoSinEfectos()) return;
  const marca = marcaDeCuadros(casa, firma, sesion);
  if (!marca) return;
  try {
    const sellos = JSON.parse(fs.readFileSync(marca, 'utf8'));
    if (!sellos || typeof sellos !== 'object' || Array.isArray(sellos) || !(sello in sellos)) return;
    delete sellos[sello];
    const temporal = `${marca}.${process.pid}.tmp`;
    fs.writeFileSync(temporal, `${JSON.stringify(sellos)}\n`);
    fs.renameSync(temporal, marca);
  } catch (_) { /* sin la marca, o ilegible: nada que olvidar */ }
}

/**
 * Cuántas veces se le dio a la sesión este mismo cuadro (su sello: la firma, la sesión y el código) en la última media
 * hora, antes de ahora: `{ antes, recienAnotada, hasta }`; `hasta`, desde la segunda vez, es la hora en que la cuenta
 * vence y el cuadro se puede pedir otra vez. Cada sello guarda en la marca de su firma y sesión la hora de la primera
 * vez y las veces, así que pedir otro en el medio no lo borra. Cada llamada suma una. `recienAnotada` es true una sola
 * vez por sello en FALLA_ANOTADA_MS, aunque la cuenta venza varias veces: en la llamada que llega a INTENTOS_DEL_CUADRO,
 * que es la que anota la falla. Una marca que no se puede leer ni escribir cuenta como la primera vez: se da el cuadro,
 * nunca la terminal.
 */
function cuadroYaDado(casa, { firma, sesion, sello, ahora }) {
  const primera = { antes: 0, recienAnotada: false };
  // sin efectos (owner-window.js `cuadroSinEfectos`) no se anota: la marca cambia el texto de la negativa, no el cuadro
  if (A().enModoSinEfectos()) return primera;
  // una sesión con otra forma no arma la ruta de la marca, y sin la hora no se sabe la edad
  const marca = marcaDeCuadros(casa, firma, sesion);
  if (!marca || !Number.isFinite(ahora)) return primera;
  try {
    // la primera vez se guarda sólo la hora (vale como una vez); desde la segunda, la hora y las veces
    const leer =(v) => (typeof v === 'string' ? { desde: v, veces: 1 } : v && typeof v === 'object' && !Array.isArray(v) ? v : null);
    const vigente = (v) => { const x = leer(v); const edad = x ? ahora - Date.parse(x.desde) : NaN; return edad >= 0 && edad < CUADRO_DADO_MS; };
    // con un temporal y un renombre, una escritura cortada no deja una marca a medias
    const anotar = (sellos, este) => {
      fs.mkdirSync(path.dirname(marca), { recursive: true });
      const temporal = `${marca}.${process.pid}.tmp`;
      fs.writeFileSync(temporal, `${JSON.stringify({ ...sellos, [sello]: este })}\n`);
      fs.renameSync(temporal, marca);
    };
    const nuevo = () => new Date(ahora).toISOString();
    let texto;
    try { texto = fs.readFileSync(marca, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') return primera; }
    if (texto === undefined) { anotar({}, nuevo()); return primera; }
    let antes = null;
    try { antes = JSON.parse(texto); } catch (_) { /* dañada: se trata abajo */ }
    // una marca dañada se anota limpia
    if (!antes || typeof antes !== 'object' || Array.isArray(antes)) { anotar({}, nuevo()); return primera; }
    // la hora en que la falla de este sello quedó en el registro, mientras se recuerde: las medias horas que siguen no la
    // anotan otra vez
    const fallaQueSigue = (v) => { const x = leer(v); const edad = x && x.falla ? ahora - Date.parse(x.falla) : NaN; return edad >= 0 && edad < FALLA_ANOTADA_MS ? x.falla : null; };
    // los sellos vencidos o ilegibles se van, salvo los que recuerdan su falla: la marca no crece
    const quedan = Object.fromEntries(Object.entries(antes).filter(([clave, v]) => clave !== sello && (vigente(v) || fallaQueSigue(v))));
    // una hora de este cuadro que no se lee, vencida o en el futuro: la primera vez otra vez, con la falla que recuerda
    if (!vigente(antes[sello])) {
      const recordada = fallaQueSigue(antes[sello]);
      anotar(quedan, recordada ? { desde: nuevo(), veces: 1, falla: recordada } : nuevo());
      return primera;
    }
    const este = leer(antes[sello]);
    const veces = Number.isInteger(este.veces) && este.veces > 0 ? este.veces : 1;
    // la falla arrastrada de otra media hora vale mientras se recuerde: vencida, la de ahora se anota
    const anotada = fallaQueSigue(antes[sello]);
    const recienAnotada = veces >= INTENTOS_DEL_CUADRO && !anotada;
    const falla = anotada || (recienAnotada ? new Date(ahora).toISOString() : null);
    anotar(quedan, { desde: este.desde, veces: veces + 1, ...(falla ? { falla } : {}) });
    return { antes: veces, recienAnotada, hasta: Date.parse(este.desde) + CUADRO_DADO_MS };
  } catch (_) { return primera; }
}

/**
 * La aprobación del plan en una pestaña que pregunta: vale el click del dueño por la lista (el mismo que vale de fondo);
 * sin él, el renglón queda en su lista además de la ventana. El chequeo del guion va antes del renglón: un comando que
 * se iba a negar no deja renglón.
 */
function aprobacionDelPlan(e) {
  const a = A();
  if (!(e.firmaGuion === 'plan-approval' && !e.delegada && !e.aprobada && !e.sinVentana && !e.deFondo && !e.enWindows && !e.soloClick && !e.clickDelDueno && e.pendientes.length === 1)) return SIGO;
  const cuadro = a.cuadroPara({ firma: e.pendientes[0], comando: e.comando, palabras: e.can && e.can.palabras, destino: e.destino, cwd: e.evento.cwd, casa: e.casa, sesion: e.sesion, memo: e.criterios });
  // en la pestaña del dueño presente, el renglón que deja este mismo plan no le quita su «aprobado» (del pase de T-864)
  const ap = a.aprobacionExplicita({ pendientes: e.pendientes, sesion: e.sesion, destino: e.destino, casa: e.casa, ahora: e.ahora, cwd: e.evento.cwd, aprobaciones: e.aprobaciones,
    herramienta: { pid: e.tool.pid, inicio: e.tool.inicio }, cuadro: cuadro || {}, arbol: e.arbol, ...(e.enSuPestana ? { enLaLista: false } : {}) });
  if (ap.ok) return sigo({ aprobada: ap });
  let c = null;
  try { c = e.comprobar({ firma: e.firmaGuion, palabras: e.can.palabras, cwd: e.evento.cwd, sesion: e.sesion, casa: e.casa, via: null }); } catch (_) { c = null; }
  if (c && c.niega) {
    return respondo({ decision: 'deny', firmas: e.pendientes, texto: `No abrí la ventana: el comando se iba a negar antes de usar la firma, y el «Sí» se perdería. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` });
  }
  a.anotarNegativa({ casa: e.casa, sesion: e.sesion, destino: e.destino, guion: e.guion, pendientes: e.pendientes, comando: e.comando, palabras: e.can && e.can.palabras, cuadro, cwd: e.evento.cwd, ahora: e.ahora, deFondo: false, lista: e.lista });
  return sigo({ comprobado: true });
}

/**
 * Un cambio de control sin cuadro se niega antes del chequeo del guion, que contestaría con su propio texto («--entries
 * no es JSON») sin decir cómo pedir las rutas de nuevo.
 */
function controlSinCuadro(e) {
  const a = A();
  if (!a.esDeControl(e.pendientes)) return SIGO;
  const vistaDeControl = a.cuadroPara({ firma: e.pendientes[0], comando: e.comando, palabras: e.can && e.can.palabras, destino: e.destino, cwd: e.evento.cwd, casa: e.casa, sesion: e.sesion, memo: e.criterios });
  if (vistaDeControl && vistaDeControl.error) return respondo(a.negarSinCuadroDeControl(vistaDeControl.error, e.pendientes));
  return sigo({ vistaDeControl });
}

/**
 * El guion dice antes si se negaría: entonces no hay ventana ni registro (sin respuesta, la ventana se abre como
 * siempre). Con «hecho y avisado», el guion comprueba con esa vía su control previo: si sin persona no sale pero con
 * ella sí, se niega como lo que no es de rutina, con el cuadro para aprobarlo con un click; si se negaría igual, con su
 * texto.
 */
function chequeoDelGuion(e) {
  const a = A();
  if (!(e.guion && !e.delegada && !e.comprobado && a.CON_PRECHEQUEO.has(e.firmaGuion))) return SIGO;
  const { firmaGuion, can, evento, sesion, casa, pendientes } = e;
  let c = null;
  try { c = e.comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: e.aprobada ? e.aprobada.via : e.avisado ? 'avisado' : null }); } catch (_) { c = null; }
  let conPersona = null;
  if (c && c.niega && e.avisado) { try { conPersona = e.comprobar({ firma: firmaGuion, palabras: can.palabras, cwd: evento.cwd, sesion, casa, via: null }); } catch (_) { conPersona = null; } }
  if (c && c.niega && conPersona && conPersona.ok) {
    const cuadro = pendientes.length === 1 ? a.cuadroPara({ firma: pendientes[0], comando: e.comando, palabras: can.palabras, destino: e.destino, cwd: evento.cwd, casa, sesion, memo: e.criterios }) : null;
    const anotado = a.anotarNegativa({ casa, sesion, destino: e.destino, guion: e.guion, pendientes, comando: e.comando, palabras: can.palabras, cuadro, cwd: evento.cwd, ahora: e.ahora, deFondo: e.deFondo, lista: e.lista, enSuPestana: e.enSuPestana });
    return respondo(a.negarSinVentana(`${e.laPestana}, y sin persona el control previo de la firma la niega: ${una(c.niega, 600)}; ${e.sinAprobacion || 'no hay un click'}`, pendientes, e.paraTerminal, cuadro, e.deFondo, anotado));
  }
  if (c && c.niega) {
    return respondo({ decision: 'deny', firmas: pendientes, texto: `No abrí la ventana: el comando se iba a negar antes de usar la firma, y el «Sí» se perdería. Lo que dijo: ${una(c.niega, 800)}. Arreglá eso y volvé a pedirla` });
  }
  return SIGO;
}

/**
 * La pregunta de la ventana: la misma que el cuadro de opciones y la lista de firmas (sin el sello). Si no se pudo
 * armar, se niega con su motivo.
 */
function cuadroIlegible(e) {
  const vista = e.vistaDeControl || (e.pendientes.length === 1 ? A().cuadroPara({ firma: e.pendientes[0], comando: e.comando, palabras: e.can && e.can.palabras, destino: e.destino, cwd: e.evento.cwd, casa: e.casa, sesion: e.sesion, memo: e.criterios }) : null);
  return vista && vista.error ? niego(vista.error) : sigo({ vista });
}

/**
 * La aprobación explícita se gasta recién acá, cuando el comando ya no se va a negar, y antes de escribir el pedido:
 * nunca queda un pedido vigente con una aprobación sin gastar. Al freno le tiene que quedar tiempo para el pedido y la
 * respuesta: si su reloj lo corta después de gastarla, la aprobación queda usada. Sin ese tiempo se niega sin gastarla.
 */
function gastoDeLaAprobacion(e) {
  if (!e.aprobada) return SIGO;
  const a = A();
  a.sinEscribir('gastar la aprobación de la persona');
  const oa = e.aprobaciones || a.aprobacionesDeLaCuenta();
  const queda = a.quedaAlFreno(e.env, e.ahora + (Date.now() - e.arranque));
  if (queda !== null && queda < a.MARGEN_DEL_FRENO_MS) return respondo(a.sinTiempoParaFirmar(queda, e.pendientes, e.env));
  const u = oa.consumir(e.casa, e.aprobada.aprobacion, { ahora: e.ahora, firma: e.pendientes[0], sesion: e.sesion });
  if (!u.ok) return respondo(a.negarSinVentana(u.motivo, e.pendientes, e.paraTerminal));
  return sigo({ oa });
}

/**
 * El registro del pedido de un guion: lo que lee el guion para saber quién la firmó. La delegación que cierra un renglón
 * desviado a la coordinadora lo dice (`routed`). Si no se puede escribir, la aprobación gastada se devuelve.
 */
function registroDelPedido(e) {
  if (!e.guion) return SIGO;
  const a = A();
  const { firmaGuion, destino, can, evento, casa, delegada, aprobada } = e;
  let routed = false;
  if (delegada) {
    try { routed = Boolean(a.WS().delegacion.desvio().renglonDesviado({ casa, key: a.claveEnLaLista(firmaGuion, destino, can.palabras, { cwd: evento.cwd || null, casa }), ahora: e.ahora, ...(e.lista || {}) })); } catch (err) {
      a.anotarEnLosErrores(casa, `[${new Date(e.ahora).toISOString()}] owner-window: no pude saber si la delegación cierra un renglón desviado (${err.message}): queda sin routed\n`);
    }
  }
  try {
    a.escribirRegistro(casa, { firma: firmaGuion, sesion: e.sesion, destino, tool_use_id: evento.tool_use_id == null ? null : String(evento.tool_use_id),
      sha256: a.sha256(e.comando), comando: e.comando, herramienta: { pid: e.tool.pid, inicio: e.tool.inicio }, ts: new Date(e.ahora).toISOString(), corrida: a.corridaDe(casa, destino),
      ...(evento.cwd ? { cwd: String(evento.cwd) } : {}),
      ...(delegada ? { via: 'delegacion', maquina: delegada.maquina, ...(routed ? { routed: true } : {}) } : aprobada ? { via: aprobada.via, aprobacion: aprobada.aprobacion.id, aprobada_en: aprobada.aprobacion.sesion, aprobada_remoto: aprobada.aprobacion.control_remoto, aprobada_ts: aprobada.aprobacion.ts }
        : e.avisado ? { via: 'avisado' } : {}), ...(e.sinAprobacion ? { sin_aprobacion: una(e.sinAprobacion, 300) } : {}) });
  } catch (err) {
    if (aprobada) e.oa.devolver(casa, aprobada.aprobacion);
    return niego(`no se pudo escribir el registro de la ventana (${err.code || err.message})`);
  }
  return SIGO;
}

/** La firma ya dada: por la delegación, por la aprobación de la persona (con el aviso de las del freno) o «hecho y avisado». */
function respuestaFirmada(e) {
  const a = A();
  const { pendientes, sesion } = e;
  if (e.delegada) return respondo({ decision: 'allow', via: 'delegacion', relevo: sesion, firmas: pendientes, texto: 'firmada por la delegación del perfil' });
  if (e.aprobada) {
    const aprobada = e.aprobada;
    const remotoConocido = aprobada.aprobacion.control_remoto;
    const conAviso = e.lanzarAviso ? { lanzarAviso: e.lanzarAviso } : {};
    // las del freno con renglón en la lista quedan en el registro común: así se ve quién las dio, y el renglón se cierra
    if ([a.MERGE_BYPASS, ...Object.keys(a.DEL_COMANDO_A_LA_VISTA)].includes(pendientes[0])) {
      a.anotarMergeBypass({ via: aprobada.via, sesion, destino: e.destino, comando: e.comando, casa: e.casa, ahora: e.ahora, remotoConocido, firma: pendientes[0], ...conAviso });
    } else if ((a.firmaDe(pendientes[0]) || {}).kind === 'freno') {
      // no pasan por `firmar` ni dejan renglón: el aviso es lo único que cuenta que se dieron
      a.avisarFirmaDelFreno({ firma: pendientes[0], via: aprobada.via, sesion, destino: e.destino, casa: e.casa, ahora: e.ahora, remoto: a.controlRemotoDeLaFirma({ via: aprobada.via, sesion, remotoConocido, casa: e.casa }), ...conAviso });
    }
    const como = aprobada.via === 'click' ? 'tu click en el cuadro de opciones' : `tu mensaje «${una(aprobada.aprobacion.texto, 80)}»`;
    return respondo({ decision: 'allow', via: aprobada.via, relevo: sesion, firmas: pendientes, texto: `aprobada por ${como}: ${a.firmaDe(pendientes[0]) ? a.firmaDe(pendientes[0]).approves : pendientes[0]}` });
  }
  if (e.avisado) {
    return respondo({ decision: 'allow', via: 'avisado', relevo: sesion, firmas: pendientes,
      texto: `hecho y avisado: esta pestaña no pide permisos, así que ${a.firmaDe(e.firmaGuion).approves} se hace sin firma, con los controles de la delegación, y queda en el registro de firmas` });
  }
  return SIGO;
}

/**
 * La ventana de permiso: la pregunta, su detalle entero (corre en la máquina, no en el teléfono) y por qué no salió como
 * trámite, por delegación ni por el desvío.
 */
function ventanaDelDueno(e) {
  const a = A();
  const { vista, pendientes } = e;
  const pregunta = vista ? vista.texto
    : `${pendientes.map((id) => a.firmaDe(id).approves).join('; ')}. Story ${a.storyDe(e.casa, e.destino)}, sesión ${e.destino}. El comando: ${una(e.comando)}.`;
  const detalle = vista && Array.isArray(vista.detalle) && vista.detalle.length ? `Lo que no entra en el cuadro: ${vista.detalle.join(' · ')}. ` : '';
  const sinAutomatica = e.automatica && e.automatica.motivo ? `No salió como firma de trámite: ${una(e.automatica.motivo, 200)}` : null;
  const noSeDesvio = e.sinDesvio ? `No se desvió a la coordinadora: ${una(e.sinDesvio, 200)}` : null;
  const texto = `${e.aprobador(e.evento.cwd).label}: ${pregunta} ${detalle}`
    + (sinAutomatica ? `${sinAutomatica}. ` : '')
    + (e.sinDelegar ? `No se firmó por delegación: ${una(e.sinDelegar, 200)}. ` : '')
    + (noSeDesvio ? `${noSeDesvio}. ` : '')
    + (vista && vista.pasaElTope ? ` ${a.renglonDelTope(vista)}` : '');
  return respondo({ decision: 'ask', firmas: pendientes, texto });
}

const REGLAS_DE_QUIEN_FIRMA = Object.freeze({
  refirmaTrasTraerMain, rojoPropioDeLaCI, casaDeLaCuenta, caminoCortoYaAbierto,
  tramiteDelPerfil, tramiteSegunElLugarUnico, aprobacionGanaAlTramite, topeDelTramite, chequeoDelTramite, firmaDeTramite,
  caminoCortoPorElModo, delegacionDelPerfil, soloClickParaOtra, desvioALaCoordinadora, seguirEnAutonomo, controlFueraDeLaPunta,
  aprobacionDeLaPersona, negativaSinVentana, aprobacionDelPlan, controlSinCuadro, chequeoDelGuion, cuadroIlegible,
  gastoDeLaAprobacion, registroDelPedido, respuestaFirmada, ventanaDelDueno,
});

const REGLAS = Object.freeze({
  herramientaQueNoEsConsola, codexSinVentana, powerShellSinComando,
  arbolIlegible, sinLaHerramienta, consolaDeOtraFormaCerca, sesionDeFondo, otraHerramientaArriba,
  comandoIlegible, sinFirmaPedida, firmaDesconocida, citaReenvioOk, firmaEnSuFormaExacta, firmaYEscapeJuntos,
  terminalFueraDeWindows, entradaDeNodeFueraDeWindows, guionSinPermiso, guionDeBashEnWindows, guionDeControlDeCopia,
  controlSinSuLista, escapeEscondido, soloPorTerminalEnWindows,
  sesionPorVariable, eventoSinSesion, rutaConTilde, destinoIlegible, nombreYForSessionDistintos, sinSesionComoDestino,
  propiaConOtrasMayusculas, nombreEnVezDelId, otraSesionSinForSession, coordinadoraSinSesionDestino, noSeCorreDesdeOtraSesion,
});

module.exports = {
  SIGO, NO_HACE_FALTA, sigo, niego, respondo, REGLAS, REGLAS_DE_QUIEN_FIRMA, SIN_GIT_BASH,
  FORMAS_DE_CONSOLA, expresionDe, reconocerConsola, consolaConOtraForma, guardiaDe, cuadroYaDado, causaDelClick,
  ...REGLAS,
};
