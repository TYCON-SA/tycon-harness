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

// por dónde llega a correr un `rm` que este freno mira: escrito en el comando, adentro de una sustitución o detrás de
// `xargs`, como el freno lo miraba antes de pasar al lector común. Lo que corre un shell por su texto (`bash -c`, `eval`,
// un heredoc, la entrada, un guion escrito y corrido) no se mira como un `rm`: para eso está la forma `bash-c-armado`
const VIAS_DEL_RM = new Set(['directo', 'sustitucion', 'xargs']);
const SHELLS_C = new Set(['bash', 'sh', 'zsh', 'dash']);

/** El nombre de programa de una palabra escrita: sin comillas, sin barras de escape y sin su carpeta (`\\rm`, `/bin/rm`). */
const nombreEscrito = (w) => (w === null ? null : String(w).replace(/\\(.)/g, '$1').replace(/['"]/g, '').replace(/^.*\//, ''));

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

/**
 * La forma que hará pedir permiso, o null: `{ forma, que }`. Sólo mira los `rm` del comando y los `bash -c`; un comando
 * que no borra nunca da una forma. Nunca lanza: un comando que no se puede leer da null (no se frena lo que no se sabe).
 */
function formaQuePidePermiso(cmd, { tmpdir = os.tmpdir(), home = os.homedir() } = {}) {
  try {
    const texto = String(cmd || '');
    if (!/\brm\b/.test(texto)) return null;
    const lectura = sp.leerComando(texto, { cwd: null, home });
    const rms = lectura.comandos.filter((c) => c.programa === 'rm');
    if (!rms.length) return null;
    // las variables armadas con una sustitución: su valor no se conoce antes de correr (el cuerpo de un heredoc es texto)
    const deSustitucion = new Set();
    for (const m of sp.sinHeredocs(texto).matchAll(/(?:^|[\s;&|\n(])(?:export\s+|local\s+|readonly\s+)?([A-Za-z_][A-Za-z0-9_]*)=["']?[^\s;&|]*?(?:\$\(|`)/g)) deSustitucion.add(m[1]);
    const usaDeSustitucion = (a) => [...a.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].some((x) => deSustitucion.has(x[1]));
    for (const c of rms) {
      if (!VIAS_DEL_RM.has(c.via)) continue;
      const args = crudasDe(c);
      if (!args) return null;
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
        const comodin = COMODIN.test(crudo.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, ''));
        if (vivo.includes('$') && comodin) return { forma: 'variable-con-comodin', que: FORMAS['variable-con-comodin'] };
        if (!vivo.includes('$') && comodin && path.isAbsolute(ruta.replace(/^~(?=\/|$)/, home))) {
          if (!dentroDe(path.resolve(ruta.replace(/^~(?=\/|$)/, home)), temporales(tmpdir))) return { forma: 'comodin-fuera-de-temporal', que: FORMAS['comodin-fuera-de-temporal'] };
        }
      }
    }
    // los shells escritos en el comando, y el que va pegado a un `xargs` sin opciones (`xargs sh -c …`): detrás de las
    // opciones de xargs (`xargs -P 4 -I{} sh -c …`) el chequeo no lo lee como un `bash -c`
    const shells = [];
    for (const c of lectura.comandos) {
      if (c.via !== 'directo' && c.via !== 'sustitucion') continue;
      const w = crudasDe(c);
      if (!w) return null;
      if (SHELLS_C.has(c.programa)) shells.push(w);
      else if (c.programa === 'xargs' && SHELLS_C.has(nombreEscrito(w[1] === undefined ? null : w[1]))) shells.push(w.slice(1));
    }
    for (const w of shells) {
      // `bash -c guion`, con opciones sueltas antes del `-c`
      let i = 1;
      while (i < w.length && w[i] !== null && /^-[a-zA-Z]+$/.test(w[i]) && w[i] !== '-c') i++;
      if (w[i] !== '-c') continue;
      const guion = w[i + 1] || '';
      // un guion entre comillas simples es literal; uno entre dobles o sin comillas, con `$` o comillas invertidas, no
      if (!guion.startsWith('\'') && /[$`]/.test(guion)) return { forma: 'bash-c-armado', que: FORMAS['bash-c-armado'] };
    }
    return null;
  } catch (_) {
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
