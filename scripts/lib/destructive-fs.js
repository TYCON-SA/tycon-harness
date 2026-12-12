'use strict';
/**
 * destructive-fs.js — los borrados y los permisos que el freno de la sesión no deja pasar (las reglas FS-C1 a FS-C5 de
 * scripts/hooks/safety-guard-pre.sh), leídos con el lector común de comandos (lib/shell-parse.js, `leerComando`).
 *
 * POR QUÉ EXISTE: buscar estas formas con expresiones sobre el texto entero del comando lee como comando lo que es texto
 * (el mensaje de un commit que dice «nunca rm -rf .», el cuerpo de un heredoc que va a un archivo, lo que imprime un echo)
 * y no ve lo que sí corre (`bash -c "rm -rf ~"`, `(rm -rf .)`, `rm -rf "$HOME"`, `rm -v -rf /`, el programa en una
 * variable). El lector común lee el comando como el shell.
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
 * DONDE EL LECTOR NO DA FE, DECIDEN TAMBIÉN LAS EXPRESIONES (ANTES): el lector deja pasar un comando que ellas frenan
 * sólo si está hecho entero de programas que no corren sus palabras ni su entrada (`echo`, `cat`, `grep`, `ls`, `cp`,
 * `git commit`, `git rm`…: CONFIABLES) y no le queda ninguna duda. Con cualquier otro programa (`bash`, `sh`, `ssh`, `at`,
 * `python3`, `kubectl`, `xargs`, `sudo`, uno en una variable), con una duda (un `-c` con una variable que no se sabe) o
 * con la herramienta de PowerShell, ANTES también decide. Sin esto, un texto que corre en un programa que el lector no
 * sigue (`echo rm -rf / | at now`, `python3 -c "os.system('chmod 777 x')"`) pasaría. Lo único que ANTES frena y acá
 * pasa es el texto de los CONFIABLES: el mensaje de un commit, un echo, un heredoc a un archivo, un grep, `git rm -r .` (saca
 * archivos del repo, que siguen en HEAD).
 *
 * LOS LANZADORES QUE EL LECTOR NO SIGUE (`kubectl exec … --`, `script -q <archivo>`, `toybox`, `git submodule foreach`,
 * `nsenter`, `strace`…): en un comando de un programa que no es CONFIABLE, cada `rm` o `chmod` suelto se lee también
 * desde ahí como un comando, con el `sudo` de la palabra de antes. Así se ve su destino aunque ANTES no lo vea
 * (`kubectl exec p -- rm -rf "$HOME"`).
 *
 * LO QUE NO VE: el programa armado con algo que no se sabe (`${X}m` sin X), y el `sudo` de afuera de un
 * `bash -c` (`sudo bash -c "rm x"` no es FS-C1; sí lo es si el destino es uno de los de arriba, por su regla).
 * La forma de PowerShell (Remove-Item y sus alias) sigue en el guion: el lector común lee el shell, no PowerShell.
 *
 * USO
 *   require('./destructive-fs.js').leer(comando, { cwd, home }) → [{ regla, programa, destino }] (en el orden de las reglas)
 *   node destructive-fs.js --command-stdin [--cwd <carpeta>] [--windows-shell]   (el comando por la entrada; `--windows-shell`:
 *     lo escribió la herramienta de PowerShell) → un renglón `regla=FS-Cn` por
 *     regla que pega, sin repetir. Sale 0 si leyó el comando; distinto de 0 si no pudo (el freno frena: lo que no se
 *     leyó no pasa).
 * Red: scripts/tests/destructive-fs.test.js (con la tabla de casos contra las expresiones de ANTES).
 */

const os = require('os');
const path = require('path');
const { leerComando } = require(path.join(__dirname, 'shell-parse.js'));

const ORDEN = ['FS-C1', 'FS-C2', 'FS-C3', 'FS-C4', 'FS-C5'];
// los programas que no corren sus palabras ni su entrada como comandos, ni tienen una opción que lo haga (`man -P`,
// `rg --pre`, `sort --compress-program`, `less` con LESSOPEN no están): un `rm` entre sus palabras es texto. `git` sólo
// con uno de los subcomandos de GIT_CONFIABLES (`git grep -O`, `git bisect run`, `git submodule foreach`, `git clone
// --upload-pack` o un alias sí corren lo que siguen) y sin `-c` ni `--config-env`, que pueden poner un comando.
const CONFIABLES = new Set(['echo', 'printf', 'print', 'cat', 'ls', 'cd', 'pwd', 'true', 'false', ':', 'mkdir', 'touch',
  'cp', 'mv', 'ln', 'rm', 'chmod', 'chown', 'wc', 'head', 'tail', 'cut', 'tr', 'uniq', 'basename', 'dirname', 'date',
  'sleep', 'test', '[', 'grep', 'egrep', 'fgrep', 'jq', 'tee', 'git']);
const GIT_CONFIABLES = new Set(['rm', 'commit', 'add', 'status', 'log', 'show', 'diff', 'mv', 'tag', 'notes', 'branch',
  'checkout', 'switch', 'restore', 'reset', 'stash', 'rev-parse', 'ls-files', 'blame', 'describe', 'shortlog', 'reflog',
  'rev-list']);
// las opciones de git que llevan su valor aparte, antes del subcomando
const GIT_OPCION_CON_VALOR = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env']);

// El freno de antes: las cinco expresiones de safety-guard-pre.sh sobre el comando entero ([[:space:]] de bash).
const S = '[ \\t\\n\\r\\f\\v]';
const ANTES = [
  ['FS-C1', new RegExp(`(^|${S})sudo${S}+rm${S}`)],
  ['FS-C2', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+|-[-rfRF]*${S}+)*/(${S}|$|\\*)`)],
  ['FS-C3', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+)*(~|\\$HOME)/?(${S}|$)`)],
  ['FS-C4', new RegExp(`(^|${S})rm${S}+(-[rRfF]+${S}+)*(\\.|\\./|\\.\\.|\\.\\./)(${S}|$)`)],
  ['FS-C5', new RegExp(`chmod${S}+(-R${S}+)?777(${S}+/|${S}+~|${S}+\\$HOME)?(${S}|$)`)],
];

/** El subcomando de un `git` (la primera palabra que no es una opción ni su valor), o null. */
function subcomandoDeGit(palabras) {
  for (let i = 1; i < palabras.length; i++) {
    const w = palabras[i];
    if (typeof w !== 'string') return null;
    if (GIT_OPCION_CON_VALOR.has(w)) { i++; continue; }
    if (w.startsWith('-')) continue;
    return w;
  }
  return null;
}

/**
 * ¿El lector puede dar fe de este comando? Un programa que no corre sus palabras ni su entrada, sin asignaciones delante
 * (`PAGER=…`, `GIT_EDITOR=…`, `LESSOPEN=…` ponen un comando que el programa corre).
 */
function confiable(k) {
  const prog = typeof k.programa === 'string' ? k.programa.replace(/^.*\//, '') : null;
  if (!prog || !CONFIABLES.has(prog)) return false;
  if (Array.isArray(k.asignaciones) && k.asignaciones.length) return false;
  if (prog === 'git') {
    const palabras = Array.isArray(k.palabras) ? k.palabras : [];
    const sub = subcomandoDeGit(palabras);
    const iSub = palabras.indexOf(sub);
    // antes del subcomando: ni `-c`, ni `--config-env`, ni una palabra que no se sabe
    if (iSub < 0 || palabras.slice(1, iSub).some((w) => typeof w !== 'string' || /^(-c|--config-env)/.test(w))) return false;
    // `git grep -O<programa>` abre lo encontrado con ese programa
    if (sub === 'grep') return !palabras.slice(iSub + 1).some((w) => typeof w !== 'string' || /^(-O|--open-files-in-pager)/.test(w));
    return GIT_CONFIABLES.has(sub);
  }
  return true;
}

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
    if (n === prog) return false;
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

/** La carpeta del usuario escrita como el shell la expande ANTES de una asignación delante: `~`, `$HOME`, `${HOME}`. */
const HOME_ESCRITO = /^["']?(?:~|\$HOME|\$\{HOME\})["']?\/*["']?$/;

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
      // `HOME=/tmp/x rm -rf $HOME`: el lector usa la asignación, pero el shell ya expandió la carpeta real
      if ((crudas || []).slice(1).some((w) => HOME_ESCRITO.test(String(w)))) hallazgos.push({ regla: 'FS-C3', programa: 'rm', destino: '~' });
    } else if (prog === 'chmod') {
      if (modoDeChmod(palabras) === '777') hallazgos.push({ regla: 'FS-C5', programa: 'chmod', destino: null });
    }
  };
  for (const k of lectura.comandos) {
    const palabras = Array.isArray(k.palabras) ? k.palabras : [];
    const prog = nombreCrudo(k.programa);
    if (prog === 'rm' || prog === 'chmod') { mirar(prog, palabras, conSudo(k), k.crudas); continue; }
    // un lanzador que el lector no sigue: desde cada `rm` o `chmod` suelto (la palabra entera), un comando
    if (confiable(k)) continue;
    for (let i = 1; i < palabras.length; i++) {
      const n = palabras[i];
      if (n === 'rm' || n === 'chmod') mirar(n, palabras.slice(i), palabras[i - 1] === 'sudo', null);
    }
  }
  // lo que el lector no entiende entero: deciden también las expresiones de antes
  const dePalabras = lectura.dudas.length === 0 && lectura.comandos.every(confiable);
  if (opciones.powershell || !dePalabras) {
    for (const [regla, re] of ANTES) if (re.test(String(cmd))) hallazgos.push({ regla, programa: null, destino: null });
  }
  return hallazgos.sort((a, b) => ORDEN.indexOf(a.regla) - ORDEN.indexOf(b.regla));
}

module.exports = { leer, ORDEN, ANTES };

if (require.main === module) {
  const args = process.argv.slice(2);
  if (!args.includes('--command-stdin')) {
    process.stderr.write('uso: node destructive-fs.js --command-stdin [--cwd <carpeta>] [--windows-shell]   (el comando por la entrada)\n');
    process.exit(2);
  }
  const i = args.indexOf('--cwd');
  const cwd = i >= 0 && args[i + 1] ? args[i + 1] : null;
  let cmd = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { cmd += d; }).on('end', () => {
    let reglas;
    try { reglas = [...new Set(leer(cmd, { cwd, powershell: args.includes('--windows-shell') }).map((h) => h.regla))]; } catch (e) {
      process.stderr.write(`destructive-fs.js: no pude leer el comando: ${String((e && e.message) || e).split('\n')[0]}\n`);
      process.exit(1);
    }
    process.stdout.write(reglas.map((r) => `regla=${r}\n`).join('') + 'leido=1\n');
  });
}
