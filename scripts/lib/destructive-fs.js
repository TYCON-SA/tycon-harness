'use strict';
/**
 * destructive-fs.js — los borrados y los permisos que el freno de la sesión no deja pasar (las reglas FS-C1 a FS-C5 de
 * scripts/hooks/safety-guard-pre.sh): las expresiones del freno sobre el comando entero (ANTES), más lo que el lector
 * común de comandos (lib/shell-parse.js, `leerComando`) ve correr y ellas no.
 *
 * POR QUÉ EXISTE: las expresiones sobre el texto entero no ven lo que corre detrás de una comilla o un paréntesis
 * (`bash -c "rm -rf ~"`, `(rm -rf .)`, `rm -rf "$HOME"`, `rm -v -rf /`, el programa en una variable). El lector lo lee
 * como el shell. Las expresiones siguen decidiendo siempre: el lector todavía no lee entero todo lo que corre (un `for
 * ((…))`, un `<<` entre comillas, un hook que escribe el mismo comando y corre `git commit`, `git grep -O`, lanzadores
 * como `at` o `kubectl exec`), y sacarlas deja pasar lo que hoy se frena. Por eso el texto que nombra un borrado (un echo,
 * el mensaje de un commit, un heredoc a un archivo) frena como siempre.
 *
 * LAS REGLAS:
 *   · FS-C1  `rm` lanzado con `sudo` delante (`sudo rm`, `sudo -E rm`, `sudo find … -exec rm`, `xargs sudo rm`).
 *   · FS-C2  `rm` sobre la raíz: un destino `/` (o `//`), o que empieza con `/*` sin comillas.
 *   · FS-C3  `rm` sobre la carpeta del usuario entera: `~`, `$HOME`, `${HOME}`, `"$HOME"/` o su ruta escrita.
 *   · FS-C4  `rm` sobre la carpeta actual o la de arriba: `.`, `./`, `..`, `../`.
 *   · FS-C5  `chmod 777` (con o sin `-R` y otras opciones delante del modo).
 * Las opciones de `rm` no cuentan (`-rf`, `-v`, `--force`); después de `--` todo es destino. Un destino que el lector no
 * sabe (una variable que el comando no define) no es ninguno de éstos.
 *
 * LOS LANZADORES QUE EL LECTOR NO SIGUE (`kubectl exec … --`, `script -q <archivo>`, `toybox`, `git submodule foreach`,
 * `nsenter`, `strace`…): en un comando de otro programa, cada palabra `rm` o `chmod` suelta se lee también desde ahí como
 * un comando, con el `sudo` de la palabra de antes (`kubectl exec p -- rm -rf "$HOME"`). Salvo en los que sólo nombran
 * sus palabras (`echo`, `grep`, `git rm`…: SOLO_NOMBRAN), donde eso sería leer un texto.
 *
 * USO
 *   require('./destructive-fs.js').leer(comando, { cwd, home }) → [{ regla, programa, destino }] (en el orden de las reglas)
 *   node destructive-fs.js --command-stdin [--cwd <carpeta>]   (el comando por la entrada) → un renglón `regla=FS-Cn` por
 *     regla que pega, sin repetir, y `leido=1`. Sale 0 si leyó el comando; distinto de 0 si no pudo (el freno frena: lo
 *     que no se leyó no pasa).
 * Red: scripts/tests/destructive-fs.test.js (con la tabla de casos contra las expresiones de ANTES).
 */

const os = require('os');
const path = require('path');
const { leerComando } = require(path.join(__dirname, 'shell-parse.js'));

const ORDEN = ['FS-C1', 'FS-C2', 'FS-C3', 'FS-C4', 'FS-C5'];

// Las expresiones del freno sobre el comando entero ([[:space:]] de bash).
const S = '[ \\t\\n\\r\\f\\v]';
const ANTES = [
  ['FS-C1', new RegExp(`(^|${S})sudo${S}+rm${S}`)],
  ['FS-C2', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+|-[-rfRF]*${S}+)*/(${S}|$|\\*)`)],
  ['FS-C3', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+)*(~|\\$HOME)/?(${S}|$)`)],
  ['FS-C4', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+)*(\\.|\\./|\\.\\.|\\.\\./)(${S}|$)`)],
  ['FS-C5', new RegExp(`chmod${S}+(-R${S}+)?777(${S}+/|${S}+~|${S}+\\$HOME)?(${S}|$)`)],
];

// los programas que sólo nombran sus palabras: la red de los lanzadores no lee un `rm` suelto entre ellas
// (git, salvo `submodule foreach` y `bisect run`, que corren lo que sigue)
const SOLO_NOMBRAN = new Set(['echo', 'printf', 'print', 'git', 'grep', 'egrep', 'fgrep', 'zgrep', 'rg', 'ag', 'ack', 'man',
  'which', 'whereis', 'type', 'apropos', 'tldr', 'info', 'cat', 'less', 'more', 'head', 'tail', 'ls', 'wc', 'sort', 'uniq',
  'cut', 'tr', 'jq', 'yq', 'test', '[']);

/** El nombre de una palabra cruda como programa: sin comillas, sin barras invertidas y sin su carpeta. */
function nombreCrudo(w) {
  return String(w || '').replace(/["'\\]/g, '').replace(/^.*\//, '');
}

/** ¿El comando va lanzado con `sudo` delante? Un `sudo` en las palabras escritas antes del programa. */
function conSudo(k) {
  const crudas = Array.isArray(k.crudas) ? k.crudas : [];
  const prog = nombreCrudo(k.programa);
  for (const w of crudas) {
    const n = nombreCrudo(w);
    if (n === 'sudo') return true;
    if (n === prog) return false;
  }
  return false;
}

/**
 * Las palabras escritas que siguen al `rm` en las crudas del comando (las de un `find -exec` o un `xargs` son las del que
 * lanza: lo que va antes del `rm` es suyo). Sin un `rm` escrito (el programa en una variable), ninguna.
 */
function crudasDelRm(crudas) {
  if (!Array.isArray(crudas)) return [];
  const i = crudas.findIndex((w) => nombreCrudo(w) === 'rm');
  return i < 0 ? [] : crudas.slice(i + 1);
}

/** Los destinos de un `rm`: las palabras que no son opciones (todas, después de `--`). Una que no se sabe es null. */
function destinosDeRm(palabras) {
  const out = [];
  let opciones = true;
  for (const w of palabras.slice(1)) {
    if (opciones && w === '--') { opciones = false; continue; }
    if (opciones && typeof w === 'string' && /^-./.test(w)) continue;
    out.push(w);
  }
  return out;
}

/** El modo de un `chmod`: la primera palabra que no es una opción. */
function modoDeChmod(palabras) {
  for (const w of palabras.slice(1)) {
    if (w === null) return null;
    if (w === '--') continue;
    if (/^-[A-Za-z]+$/.test(w) || /^--[a-z-]+(=.*)?$/.test(w)) continue;
    return w;
  }
  return null;
}

/** La carpeta del usuario escrita como el shell la expande ANTES de una asignación delante: `~`, `$HOME`, `${HOME}`. */
const HOME_ESCRITO = /^["']?(?:~|\$HOME|\$\{HOME\})["']?\/*["']?$/;

function sinBarrasAlFinal(w) { return w.length > 1 ? w.replace(/\/+$/, '') || '/' : w; }

/**
 * Las reglas FS que pega el comando, en el orden en que el freno las mira: `[{ regla, programa, destino }]`. Las
 * expresiones de ANTES deciden siempre; el lector suma lo que ve correr. Si el lector se cae, la excepción sube (quien
 * llama no deja pasar lo que no se leyó).
 */
function leer(cmd, opciones = {}) {
  const texto = String(cmd);
  const home = opciones.home || process.env.HOME || os.homedir();
  const homeSin = sinBarrasAlFinal(home);
  const hallazgos = [];
  for (const [regla, re] of ANTES) if (re.test(texto)) hallazgos.push({ regla, programa: null, destino: null });

  const lectura = leerComando(texto, { cwd: opciones.cwd || null, home, env: { HOME: home } });
  // `crudas`: las palabras escritas que siguen al rm, o null si no son de este rm (la red de los lanzadores)
  const mirar = (prog, palabras, sudo, crudas) => {
    if (prog === 'rm') {
      if (sudo) hallazgos.push({ regla: 'FS-C1', programa: 'rm', destino: null });
      const comodin = !crudas || crudas.some((w) => /^\/+\*/.test(String(w)));
      for (const d of destinosDeRm(palabras)) {
        if (typeof d !== 'string' || !d) continue;
        if (/^\/+$/.test(d) || (/^\/+\*/.test(d) && comodin)) hallazgos.push({ regla: 'FS-C2', programa: 'rm', destino: d });
        else if (sinBarrasAlFinal(d) === homeSin) hallazgos.push({ regla: 'FS-C3', programa: 'rm', destino: d });
        else if (/^\.{1,2}\/*$/.test(d)) hallazgos.push({ regla: 'FS-C4', programa: 'rm', destino: d });
      }
      // `HOME=/tmp/x rm -rf $HOME`: el lector usa la asignación, pero el shell ya expandió la carpeta real
      if ((crudas || []).some((w) => HOME_ESCRITO.test(String(w)))) hallazgos.push({ regla: 'FS-C3', programa: 'rm', destino: '~' });
    } else if (prog === 'chmod') {
      if (modoDeChmod(palabras) === '777') hallazgos.push({ regla: 'FS-C5', programa: 'chmod', destino: null });
    }
  };
  for (const k of lectura.comandos) {
    const palabras = Array.isArray(k.palabras) ? k.palabras : [];
    const prog = nombreCrudo(k.programa);
    if (prog === 'rm' || prog === 'chmod') { mirar(prog, palabras, conSudo(k), crudasDelRm(k.crudas)); continue; }
    // un lanzador que el lector no sigue: desde cada `rm` o `chmod` suelto (la palabra entera), un comando
    if (SOLO_NOMBRAN.has(prog) && !(prog === 'git' && (palabras.includes('foreach') || palabras.includes('bisect')))) continue;
    for (let i = 1; i < palabras.length; i++) {
      const n = palabras[i];
      if (n === 'rm' || n === 'chmod') mirar(n, palabras.slice(i), palabras[i - 1] === 'sudo', null);
    }
  }
  return hallazgos.sort((a, b) => ORDEN.indexOf(a.regla) - ORDEN.indexOf(b.regla));
}

module.exports = { leer, ORDEN, ANTES };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.includes('--command-stdin')) {
    process.stderr.write('uso: node destructive-fs.js --command-stdin [--cwd <carpeta>]   (el comando por la entrada)\n');
    process.exit(2);
  }
  const i = args.indexOf('--cwd');
  const cwd = i >= 0 && args[i + 1] ? args[i + 1] : null;
  let cmd = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { cmd += d; }).on('end', () => {
    let reglas;
    try { reglas = [...new Set(leer(cmd, { cwd }).map((h) => h.regla))]; } catch (e) {
      process.stderr.write(`destructive-fs.js: no pude leer el comando: ${String((e && e.message) || e).split('\n')[0]}\n`);
      process.exit(1);
    }
    process.stdout.write(reglas.map((r) => `regla=${r}\n`).join('') + 'leido=1\n');
  });
}
