'use strict';
/**
 * Las formas de comando que hacen que Claude Code pida permiso aun en modo sin permisos: su chequeo de borrados
 * peligrosos frena un `rm` cuyo destino no puede resolver antes de correr el comando, y sólo una persona lo aprueba. En
 * una sesión de fondo nadie contesta ese pedido: la sesión queda trabada y no lee mensajes mientras tanto.
 *
 * Medido en sesiones de fondo reales (claude --bg, sin permisos, sin ganchos) y en lo que el chequeo frenó en las
 * transcripciones de la máquina. Frena:
 *   · sustitucion: el destino es la salida de un `$(...)` o de comillas invertidas, o una variable armada con una
 *   · variable-con-comodin: el destino tiene una variable y un comodín (`$S/*.log`)
 *   · bash-c-armado: un `bash -c` (o `sh -c`, `zsh -c`) con un guion que no es literal, en un comando que borra
 *   · comodin-fuera-de-temporal: un comodín en una ruta literal y absoluta que no es una carpeta temporal del sistema
 * Pasan sin pedir y no se tocan: una variable armada con un valor literal (`H=/x; rm -rf $H`), una ruta literal, una
 * relativa, un `for` sobre rutas literales, un comodín dentro del TMPDIR del sistema y un `bash -c` con un guion literal.
 *
 * Cómo lee (U1c, 12/12): el comando entero lo lee el lector común (shell-parse.js, `leerComando`), que sabe qué corre y qué
 * es texto: lo que imprime un echo, el cuerpo de un heredoc que va a un archivo, un mensaje de commit y un comentario no
 * son un `rm`. De cada `rm` y cada `bash -c` que corren se miran sus palabras tal como están escritas, con sus comillas:
 * leídas por el shell se pierde si un destino era una sustitución, una variable o un comodín entre comillas. Lo que se
 * decide con esas palabras no cambió.
 */
const os = require('os');
const path = require('path');
const sp = require('./shell-parse.js');

const COMODIN = /[*?[]/;

const FORMAS = {
  sustitucion: 'el destino de un `rm` sale de un `$(...)` (o de una variable armada con uno): Claude Code no lo puede revisar antes de correrlo',
  'variable-con-comodin': 'el destino de un `rm` tiene una variable y un comodín: Claude Code no sabe qué borra si la variable queda vacía',
  'bash-c-armado': 'un `bash -c` con un guion armado en un comando que borra: Claude Code no puede revisar qué borra el guion',
  'comodin-fuera-de-temporal': 'un `rm` con comodín fuera de una carpeta temporal del sistema',
};

// por dónde llega a correr un `rm` que este freno mira: lo que corre acá y ahora. Escrito en el comando, adentro de una
// sustitución, detrás de `xargs` o de `find -exec`, en el texto de un `bash -c`, `eval`, `su -c` o `watch`, lo que le llega
// a un shell por la entrada (`echo '…' | bash`, `bash <<< '…'`) y lo escrito y corrido por el mismo comando. Negar de
// más le cuesta a la sesión reescribir el comando; dejar pasar la deja trabada. No se miran el texto de un `trap` (corre
// al salir: `trap 'rm -rf "$T"' EXIT` es la forma común de limpiar), el de un `ssh` (borra en otra máquina, donde el
// consejo de usar el TMPDIR no vale) ni el cuerpo de un heredoc (se saca antes de leer, abajo); del `trap` y del `ssh`
// se miran sólo las formas armadas (TEXTO_DE_DESPUES)
const VIAS_DEL_RM = new Set(['directo', 'sustitucion', 'xargs', 'find -exec', 'bash -c', 'eval', 'su -c', 'watch', 'entrada', 'escrito']);
// por dónde llega a correr un shell que este freno mira para la forma `bash-c-armado`: las mismas, menos `xargs` (un
// `sh -c` detrás de las opciones de xargs no cuenta, como antes; el pegado a `xargs` se mira aparte)
const VIAS_DEL_SHELL = new Set([...VIAS_DEL_RM].filter((v) => v !== 'xargs'));
// «un comando que borra», para la forma `bash-c-armado`: un `rm` donde empieza un comando, aunque esté adentro del texto
// de un `bash -c` que el lector no puede leer (`bash -c "cd $D && rm -rf build"`). Es la regla de antes, sin cambios
const INICIO = /(?:^|[;&|\n({]|\b(?:do|then|else|sudo|nice|nohup|command|exec|time|builtin|xargs)\s)\s*/;
const RM = new RegExp(`${INICIO.source}(?:\\\\|/bin/|/usr/bin/)?rm(?=\\s)`);
// el cuerpo de un heredoc es texto que se le pasa a un programa: se saca antes de leer, como siempre, y también su
// operador, así el lector no busca un cuerpo que ya no está. Leer cuerpos largos con `$(…)` es lento, y el freno nunca
// los miró
const HEREDOC = /<<-?[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g;
const sinCuerposDeHeredoc = (t) => t.replace(HEREDOC, (m) => m.slice(0, m.indexOf('\n')).replace(/<<-?[ \t]*(['"]?)[A-Za-z_][A-Za-z0-9_]*\1/, ''));
const SHELLS_C = new Set(['bash', 'sh', 'zsh', 'dash']);
// el cierre de un compuesto seguido de una o más redirecciones (`2>/dev/null`, `>| x`, `&>> x`, `> "$(pwd)/x"`,
// `> >(tee x)`), para leerlo también sin ellas (se va con T-998)
const DESTINO = String.raw`(?:"(?:[^"\\]|\\.)*"|'[^']*'|[<>$]\([^()]*\)|[^\s;&|()"'<>]+)+`;
const REDIRECCION_TRAS_COMPUESTO = new RegExp(String.raw`(\bdone|\bfi|\besac|[})])((?:[ \t]*(?:\d*>[>|]?|&>>?|\d*<|\d*>&)[ \t]*${DESTINO})+)`, 'g');
// los que corren acá un texto como comandos, además de los shells con `-c`: su texto se vuelve a leer como queda escrito
const TEXTO_QUE_CORRE = new Set(['watch', 'eval', 'su']);
// los que corren su texto después (`trap`, al salir) o en otra máquina (`ssh`): de su `rm` se miran sólo las formas
// armadas, las que arman el destino al correr (una sustitución escrita en el texto, o una variable con un comodín),
// vaya o no el `rm` primero. La limpieza común, `trap 'rm -rf "$T"' EXIT`, pasa aunque `T` salga de un `$(mktemp -d)`,
// y un comodín escrito tal cual también: negar la limpieza común trabaría a cada sesión que la usa
const TEXTO_DE_DESPUES = new Set(['trap', 'ssh']);
// las letras de ssh que llevan un valor: pegado (`-lbob`) o aparte (`-p 2222`, y al final de varias juntas: `-tp 2222`)
const SSH_CON_VALOR = /[BbcDEeFIiJLlmOoPpQRSWw]/;
/** Cuántas palabras ocupa una opción de ssh: la primera letra con valor se lleva el resto de la palabra, o la siguiente. */
const saltoSsh = (x) => { const k = x.slice(1).search(SSH_CON_VALOR); return k >= 0 && k + 2 === x.length ? 2 : 1; };

/** El texto que un `trap` o un `ssh` corre después o en otra máquina, como queda escrito, o null. */
function textoDeDespues(w) {
  let i = 1;
  if (nombreEscrito(w[0]) === 'trap') {
    while (i < w.length && w[i] !== null && /^-/.test(w[i])) { if (w[i++] === '--') break; }
    return typeof w[i] === 'string' && !/^-/.test(w[i]) ? [w[i]] : null;
  }
  // ssh acepta opciones antes y después del host
  const opciones = () => { while (i < w.length && w[i] !== null && /^-/.test(w[i])) i += saltoSsh(w[i]); };
  opciones();
  i++;
  opciones();
  const texto = w.slice(i);
  return texto.length && texto.every((x) => typeof x === 'string') ? texto : null;
}

/** El nombre de programa de una palabra escrita: sin comillas, sin barras de escape y sin su carpeta (`\\rm`, `/bin/rm`). */
const nombreEscrito = (w) => (w === null ? null : String(w).replace(/\\(.)/g, '$1').replace(/['"]/g, '').replace(/^.*\//, ''));

/**
 * Dónde está el `-c` de un shell, también pegado a otras opciones (`bash -lc`, `sh -ec`), entre las opciones de adelante;
 * -1 si no lo lleva.
 */
/** El texto de un `-c` en la posición `i`, salteando un `--` (`bash -c -- "…"`). */
const textoDelC = (w, i) => (w[i + 1] === '--' ? w[i + 2] : w[i + 1]);

function indiceDelC(w) {
  for (let i = 1; i < w.length && typeof w[i] === 'string'; i++) {
    const x = w[i];
    // las largas (`--norc`, `--login`), y las dos que llevan un archivo aparte
    if (/^--[a-z-]+$/.test(x)) { if (x === '--rcfile' || x === '--init-file') i++; continue; }
    if (!/^[-+][a-zA-Z]+$/.test(x)) return -1;
    if (x[0] === '-' && x.includes('c')) return i;
    // `-o pipefail`, `-euo pipefail`, `-O extglob`: el nombre va aparte
    if (/[oO]$/.test(x)) i++;
  }
  return -1;
}

/**
 * Las palabras de un comando leído, como están escritas (con comillas), desde su programa: las crudas del lector traen
 * también los envoltorios de adelante (`sudo -u x`, `env A=1`, `nice`). Sin ellas, null: el freno no decide.
 */
function crudasDe(c) {
  if (!Array.isArray(c.crudas)) return null;
  const i = c.crudas.findIndex((w) => nombreEscrito(w) === c.programa);
  return i < 0 ? null : c.crudas.slice(i);
}

/** Una palabra cruda sin comillas, para leer su ruta: `'a b'` → `a b`, `"$X"/y` → `$X/y`. */
const sinComillas = (w) => w.replace(/'([^']*)'/g, '$1').replace(/"((?:[^"\\]|\\.)*)"/g, '$1');

/** Las carpetas temporales del sistema, con y sin `/private` delante (en Mac son la misma). */
function temporales(tmpdir) {
  const base = ['/tmp', '/private/tmp', '/var/folders', '/private/var/folders'];
  if (tmpdir) base.push(path.resolve(tmpdir));
  return base;
}
const dentroDe = (p, dirs) => dirs.some((d) => p === d || p.startsWith(`${d.replace(/\/+$/, '')}/`));

/** La forma de los `rm` leídos que hará pedir permiso, o null. `usaDeSustitucion`: si una palabra usa una variable armada con `$(…)`. */
function formaDeLosRm(rms, usaDeSustitucion, { tmpdir, home }, soloArmadas = false) {
  for (const c of rms) {
    const args = crudasDe(c);
    if (!args) continue;
    let opciones = true;
    for (const crudo of args.slice(1)) {
      if (crudo === null) continue;
      if (opciones && crudo === '--') { opciones = false; continue; }
      if (opciones && crudo.startsWith('-')) continue;
      // lo que va entre comillas simples es literal: ni variables ni sustituciones
      const vivo = crudo.replace(/'[^']*'/g, '');
      if (vivo.includes('$(') || vivo.includes('`') || usaDeSustitucion(vivo)) return { forma: 'sustitucion', que: FORMAS.sustitucion };
      const ruta = sinComillas(crudo);
      // un comodín sólo vale fuera de comillas
      // en el texto de un trap o un ssh, el `?` de `${T:?}` y el `[` de `${a[@]}` son de la variable, no comodines
      const sinLlaves = soloArmadas ? crudo.replace(/\$\{[^}]*\}/g, '$V') : crudo;
      const comodin = COMODIN.test(sinLlaves.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, ''));
      if (vivo.includes('$') && comodin) return { forma: 'variable-con-comodin', que: FORMAS['variable-con-comodin'] };
      if (!soloArmadas && !vivo.includes('$') && comodin && path.isAbsolute(ruta.replace(/^~(?=\/|$)/, home))) {
        if (!dentroDe(path.resolve(ruta.replace(/^~(?=\/|$)/, home)), temporales(tmpdir))) return { forma: 'comodin-fuera-de-temporal', que: FORMAS['comodin-fuera-de-temporal'] };
      }
    }
  }
  return null;
}

/**
 * La forma que hará pedir permiso, o null: `{ forma, que }`. Sólo mira los `rm` del comando y los `bash -c`; un comando
 * que no borra nunca da una forma. Un comando que no se puede leer da null (no se frena lo que no se sabe); sólo lanza si
 * el lector común cambió de forma y ya no entrega las palabras escritas.
 */
function formaQuePidePermiso(cmd, { tmpdir = os.tmpdir(), home = os.homedir() } = {}) {
  try {
    const texto = sinCuerposDeHeredoc(String(cmd || ''));
    if (!/\brm\b/.test(texto)) return null;
    const lectura = sp.leerComando(texto, { cwd: null, home });
    // sin las palabras escritas el freno no puede decidir nada: que se sepa, no que pase todo callado
    if (lectura.comandos.some((c) => c.programa && !Array.isArray(c.crudas))) {
      throw Object.assign(new Error('el lector común (shell-parse.js) no entrega las palabras escritas de cada comando'), { contrato: true });
    }
    // «un comando que borra»: un `rm` que corre acá y ahora, o uno donde empieza un comando adentro de un texto que el
    // lector no leyó
    const hayRm = lectura.comandos.some((c) => c.programa === 'rm' && VIAS_DEL_RM.has(c.via)) || RM.test(texto);
    if (!hayRm && !lectura.comandos.some((c) => TEXTO_QUE_CORRE.has(c.programa) || SHELLS_C.has(c.programa) || TEXTO_DE_DESPUES.has(c.programa))) return null;
    // las variables armadas con una sustitución: su valor no se conoce antes de correr
    const deSustitucion = new Set();
    for (const m of texto.matchAll(/(?:^|[\s;&|\n(])(?:export\s+|local\s+|readonly\s+)?([A-Za-z_][A-Za-z0-9_]*)=["']?[^\s;&|]*?(?:\$\(|`)/g)) deSustitucion.add(m[1]);
    const usaDeSustitucion = (a) => [...a.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].some((x) => deSustitucion.has(x[1]));
    // el texto que corre acá un `eval`, `watch`, `su` o un shell con `-c` y que el lector no pudo leer (una variable entre
    // comillas dobles, un `\;` o un `\&\&` sin comillas) se vuelve a leer como queda escrito: sin las comillas dobles de
    // afuera y sin las barras de escape, como lo leía el freno
    const tal = (x) => (/^"[\s\S]*"$/.test(x) ? x.slice(1, -1) : /^'/.test(x) ? x : x.replace(/\\(.)/g, '$1'));
    const lecturas = [lectura];
    // un compuesto que recibe una tubería con una redirección detrás (`ls | while …; done 2>/dev/null`, `| { …; } >x`,
    // `| ( … ) 2>&1`): el lector común no entrega lo de adentro; se lee también sin la redirección, sólo si el cierre y la
    // redirección están fuera de comillas (se va con T-998)
    const afuera = sp.posicionesFueraDeComillas(texto);
    // una coincidencia adentro de comillas se descarta y se sigue buscando justo después de su cierre: su destino puede
    // tapar el cierre real de afuera
    let sinRedireccion = '';
    let desde = 0;
    REDIRECCION_TRAS_COMPUESTO.lastIndex = 0;
    for (let m; (m = REDIRECCION_TRAS_COMPUESTO.exec(texto));) {
      const [todo, cierre, resto] = m;
      const op = m.index + cierre.length + resto.search(/[\d&<>]/);
      if (afuera(m.index) && afuera(op)) {
        sinRedireccion += texto.slice(desde, m.index) + cierre;
        desde = m.index + todo.length;
      } else REDIRECCION_TRAS_COMPUESTO.lastIndex = m.index + cierre.length;
    }
    sinRedireccion += texto.slice(desde);
    if (sinRedireccion !== texto) lecturas.push(sp.leerComando(sinRedireccion, { cwd: null, home }));
    for (const c of lectura.comandos) {
      if (!VIAS_DEL_RM.has(c.via)) continue;
      const w = crudasDe(c);
      if (!w) continue;
      let adentro = null;
      if (TEXTO_QUE_CORRE.has(c.programa)) adentro = w.slice(1).filter((x) => x !== null).map(tal);
      else if (SHELLS_C.has(c.programa)) {
        const i = indiceDelC(w);
        const t = i > 0 ? textoDelC(w, i) : null;
        if (typeof t === 'string' && /^"[\s\S]*"$/.test(t)) adentro = [tal(t)];
      }
      if (adentro && adentro.length) lecturas.push(sp.leerComando(adentro.join(' '), { cwd: null, home }));
    }
    // el texto entre comillas dobles que un shell recibe por `<<<` (`bash <<< "cd x; rm -rf $S/*"`), lo mismo, si el
    // lector ve un shell que corre acá (en `grep sh <<< "…"` o `ssh h bash <<< "…"` no lo ve)
    const hayShell = lectura.comandos.some((c) => SHELLS_C.has(c.programa) && VIAS_DEL_SHELL.has(c.via));
    if (hayShell) for (const m of texto.matchAll(/(?:^|[\s;&|(/])(?:bash|sh|zsh|dash)(?:\s+-[A-Za-z]+)*\s*<<<\s*"((?:[^"\\]|\\.)*)"/g)) {
      lecturas.push(sp.leerComando(m[1], { cwd: null, home }));
    }
    for (const l of lecturas) {
      const f = formaDeLosRm(l.comandos.filter((x) => x.programa === 'rm' && VIAS_DEL_RM.has(x.via)), usaDeSustitucion, { tmpdir, home });
      if (f) return f;
    }
    // el texto de un `trap` o de un `ssh` que corren acá: sin las comillas de afuera, sólo las formas armadas, y sin
    // contar las variables armadas con una sustitución antes (`T=$(mktemp -d); trap 'rm -rf "$T"' EXIT` pasa)
    const fuera = (x) => (/^(["'])[\s\S]*\1$/.test(x) ? x.slice(1, -1) : x.replace(/\\(.)/g, '$1'));
    for (const l of lecturas) {
      for (const c of l.comandos) {
        if (!TEXTO_DE_DESPUES.has(c.programa) || !VIAS_DEL_RM.has(c.via)) continue;
        const w = crudasDe(c);
        const adentro = w && textoDeDespues(w);
        if (!adentro || !/\brm\b/.test(adentro.join(' '))) continue;
        const dentro = [sp.leerComando(adentro.map(fuera).join(' '), { cwd: null, home })];
        // el `bash -c "…"` de adentro, con el texto entre comillas dobles que el lector no lee
        for (const d of dentro[0].comandos) {
          const wd = SHELLS_C.has(d.programa) && crudasDe(d);
          const k = wd ? indiceDelC(wd) : -1;
          const t = k > 0 ? textoDelC(wd, k) : null;
          if (typeof t === 'string' && /^"[\s\S]*"$/.test(t)) dentro.push(sp.leerComando(tal(t), { cwd: null, home }));
        }
        for (const d of dentro) {
          const f = formaDeLosRm(d.comandos.filter((x) => x.programa === 'rm'), () => false, { tmpdir, home }, true);
          if (f) return f;
        }
      }
    }
    if (!hayRm) return null;
    // los shells que corren acá, y el que va pegado a un `xargs` sin opciones (`xargs sh -c …`): un `sh -c` detrás de las
    // opciones de xargs (`xargs -P 4 -I{} sh -c …`) no cuenta como `bash -c` armado, como antes. Un `rm` detrás de ellas
    // sí se mira (arriba)
    const shells = [];
    for (const l of lecturas) {
      for (const c of l.comandos) {
        if (!VIAS_DEL_SHELL.has(c.via)) continue;
        const w = crudasDe(c);
        if (!w) continue;
        if (SHELLS_C.has(c.programa)) shells.push(w);
        else if (c.programa === 'xargs' && SHELLS_C.has(nombreEscrito(w[1] === undefined ? null : w[1]))) shells.push(w.slice(1));
      }
    }
    for (const w of shells) {
      // `bash -c guion`, con opciones antes del `-c` o pegadas a él (`bash -lc`)
      const i = indiceDelC(w);
      if (i < 0) continue;
      const guion = textoDelC(w, i) || '';
      // un guion entre comillas simples es literal; uno entre dobles o sin comillas, con `$` o comillas invertidas, no
      if (!guion.startsWith('\'') && /[$`]/.test(guion)) return { forma: 'bash-c-armado', que: FORMAS['bash-c-armado'] };
    }
    return null;
  } catch (e) {
    // un lector que cambió de forma se avisa (el gancho lo anota en hook-errors.log); lo demás que no se pudo leer, pasa
    if (e && e.contrato) throw e;
    return null;
  }
}

/** El texto de la negativa: qué lo frenaría y cómo reescribirlo para que pase solo. */
function textoDeLaNegativa(f) {
  return `Esta sesión corre de fondo y este comando haría que Claude Code pida permiso a una persona: ${f.que}. `
    + 'Nadie lo contesta en una sesión de fondo, y mientras espera la sesión no lee mensajes. Reescribilo antes de '
    + 'correrlo: un `rm` por llamada, con la ruta literal y absoluta de lo que borrás (sin `$(...)`, sin variables con '
    + 'comodines y fuera de un `bash -c`), o no borres: lo que dejaste en el TMPDIR del sistema lo limpia la máquina. '
    + 'Las salidas, en el TMPDIR del sistema. El resto del comando, en llamadas aparte.';
}

module.exports = { FORMAS, formaQuePidePermiso, textoDeLaNegativa };
