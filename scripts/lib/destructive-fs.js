'use strict';
/**
 * destructive-fs.js — los borrados y los permisos que el freno de la sesión no deja pasar (las reglas FS-C1 a FS-C5 de
 * scripts/hooks/safety-guard-pre.sh), leídos con el lector común de comandos (lib/shell-parse.js, `leerComando`).
 *
 * POR QUÉ EXISTE (12/12, plan de unificación U1c): el freno buscaba estas formas con expresiones sobre el texto entero
 * del comando. Así leía como comando lo que es texto (el mensaje de un commit que dice «nunca rm -rf .», el cuerpo de un
 * heredoc que va a un archivo, lo que imprime un echo) y no veía lo que sí corre (`bash -c "rm -rf ~"`, `(rm -rf .)`,
 * `rm -rf "$HOME"`, `rm -v -rf /`, el programa en una variable). Lo que se decide no cambia: sólo cómo se lee.
 *
 * LAS REGLAS (cada comando `rm` o `chmod` que corre, por cualquier vía que el lector siga):
 *   · FS-C1  `rm` lanzado con `sudo` delante (`sudo rm`, `sudo -E rm`, `sudo find … -exec rm`, `xargs sudo rm`).
 *   · FS-C2  `rm` sobre la raíz: un destino `/` (o `//`) o que empieza con `/*`.
 *   · FS-C3  `rm` sobre la carpeta del usuario entera: `~`, `$HOME`, `${HOME}`, `"$HOME"/` o su ruta escrita.
 *   · FS-C4  `rm` sobre la carpeta actual o la de arriba: `.`, `./`, `..`, `../`.
 *   · FS-C5  `chmod 777` (con o sin `-R` y otras opciones delante del modo).
 * Las opciones de `rm` no cuentan (`-rf`, `-v`, `--force`); después de `--` todo es destino. Un destino que el lector no
 * sabe (una variable que el comando no define) no es ninguno de éstos: hoy tampoco lo era.
 *
 * LOS LANZADORES QUE EL LECTOR NO SIGUE: el lector conoce `sudo`, `env`, `xargs`, `find -exec`, `ssh`, `docker exec` y
 * otros, pero no todos (`kubectl exec … --`, `script -q <archivo>`, `toybox`, `git submodule foreach`, `nsenter`,
 * `strace`…). El freno de antes los veía porque buscaba la palabra `rm` en cualquier lugar. Para no dejar pasar lo que
 * frenaba, un comando de otro programa que trae `rm` (o `chmod`) como palabra suelta se lee también desde ahí como un
 * comando, con el `sudo` de la palabra de antes. Salvo los programas que sólo nombran sus palabras (`echo`, `printf`,
 * `grep`, `man`, `cat`, `ls`… y `git` fuera de `submodule foreach`): `echo rm -rf .` y `grep rm -r .` son texto, y
 * `git rm -r .` saca archivos del repo, que siguen en HEAD (los tres los frenaba el de antes, por leer mal).
 *
 * LO QUE NO VE (como antes): el programa armado con algo que no se sabe (`${X}m` sin X), y el `sudo` de afuera de un
 * `bash -c` (`sudo bash -c "rm x"` no es FS-C1; sí lo es si el destino es uno de los de arriba, por su regla).
 * La forma de PowerShell (Remove-Item y sus alias) sigue en el guion: el lector común lee el shell, no PowerShell.
 *
 * USO
 *   require('./destructive-fs.js').leer(comando, { cwd, home }) → [{ regla, programa, destino }] (en el orden de las reglas)
 *   node destructive-fs.js --command-stdin [--cwd <carpeta>]   (el comando por la entrada) → un renglón `regla=FS-Cn` por
 *     regla que pega, sin repetir. Sale 0 si leyó el comando; distinto de 0 si no pudo (el freno frena: lo que no se
 *     leyó no pasa).
 * Red: scripts/tests/destructive-fs.test.js (con la tabla de lo que leía mal el freno de antes).
 */

const os = require('os');
const path = require('path');
const { leerComando } = require(path.join(__dirname, 'shell-parse.js'));

const ORDEN = ['FS-C1', 'FS-C2', 'FS-C3', 'FS-C4', 'FS-C5'];
// los programas que sólo nombran sus palabras: un `rm` entre ellas no corre (git, salvo `submodule foreach`)
const SOLO_NOMBRAN = new Set(['echo', 'printf', 'print', 'git', 'grep', 'egrep', 'fgrep', 'zgrep', 'rg', 'ag', 'ack', 'man',
  'which', 'whereis', 'type', 'apropos', 'tldr', 'info', 'cat', 'less', 'more', 'head', 'tail', 'ls', 'wc', 'sort', 'uniq',
  'cut', 'tr', 'jq', 'yq', 'test', '[']);

/** El nombre de una palabra cruda como programa: sin comillas, sin barras invertidas y sin su carpeta. */
function nombreCrudo(w) {
  return String(w || '').replace(/["'\\]/g, '').replace(/^.*\//, '');
}

/** ¿El comando va lanzado con `sudo` delante? Un `sudo` antes de la palabra que es el programa (o una que no se sabe). */
function conSudo(k) {
  const crudas = Array.isArray(k.crudas) ? k.crudas : [];
  const prog = nombreCrudo(k.programa);
  for (const w of crudas) {
    const n = nombreCrudo(w);
    if (n === 'sudo') return true;
    if (n === prog || /\$/.test(String(w))) return false;
  }
  return false;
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

/**
 * ¿El `/*` va sin comillas? `rm -rf "/*"` borra un archivo que se llama `*`, no la raíz: el lector da `/*` en los dos
 * casos, así que se mira la palabra escrita. Sin las palabras escritas, se toma como comodín (el lado seguro).
 */
function comodinSinComillas(crudas) {
  if (!Array.isArray(crudas) || !crudas.length) return true;
  return crudas.some((w) => /^\/+\*/.test(String(w)));
}

function sinBarrasAlFinal(w) { return w.length > 1 ? w.replace(/\/+$/, '') || '/' : w; }

/**
 * Las reglas FS que pega el comando, en el orden en que el freno las mira: `[{ regla, programa, destino }]`. Lee con el
 * lector común; si el lector se cae, la excepción sube (quien llama no deja pasar lo que no se leyó).
 */
function leer(cmd, opciones = {}) {
  const home = opciones.home || process.env.HOME || os.homedir();
  const homeSin = sinBarrasAlFinal(home);
  const lectura = leerComando(String(cmd), { cwd: opciones.cwd || null, home, env: { HOME: home } });
  const hallazgos = [];
  const mirar = (prog, palabras, sudo, crudas) => {
    if (prog === 'rm') {
      if (sudo) hallazgos.push({ regla: 'FS-C1', programa: 'rm', destino: null });
      for (const d of destinosDeRm(palabras)) {
        if (typeof d !== 'string' || !d) continue;
        if (/^\/+$/.test(d) || (/^\/+\*/.test(d) && comodinSinComillas(crudas))) hallazgos.push({ regla: 'FS-C2', programa: 'rm', destino: d });
        else if (sinBarrasAlFinal(d) === homeSin) hallazgos.push({ regla: 'FS-C3', programa: 'rm', destino: d });
        else if (/^\.{1,2}\/*$/.test(d)) hallazgos.push({ regla: 'FS-C4', programa: 'rm', destino: d });
      }
    } else if (prog === 'chmod') {
      if (modoDeChmod(palabras) === '777') hallazgos.push({ regla: 'FS-C5', programa: 'chmod', destino: null });
    }
  };
  for (const k of lectura.comandos) {
    const palabras = Array.isArray(k.palabras) ? k.palabras : [];
    const prog = nombreCrudo(k.programa);
    if (prog === 'rm' || prog === 'chmod') { mirar(prog, palabras, conSudo(k), k.crudas); continue; }
    // un lanzador que el lector no sigue: desde cada `rm` o `chmod` suelto, un comando
    if (SOLO_NOMBRAN.has(prog) && !(prog === 'git' && palabras.includes('foreach'))) continue;
    for (let i = 1; i < palabras.length; i++) {
      const n = typeof palabras[i] === 'string' ? nombreCrudo(palabras[i]) : '';
      if (n === 'rm' || n === 'chmod') mirar(n, palabras.slice(i), nombreCrudo(palabras[i - 1]) === 'sudo', k.crudas);
    }
  }
  return hallazgos.sort((a, b) => ORDEN.indexOf(a.regla) - ORDEN.indexOf(b.regla));
}

module.exports = { leer, ORDEN };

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
