#!/usr/bin/env node
'use strict';
/**
 * git-safety-check.js — GIT-C1, GIT-C2 y GIT-C3 del freno de mano, leídos con el lector común de comandos.
 *
 * ── POR QUÉ EXISTE ──────────────────────────────────────────────────────────────────────────────────────────────
 * Las tres reglas buscaban patrones sobre el texto entero del comando. Eso frenaba lo que sólo se nombra (un `echo`, el
 * mensaje de un commit, una redirección a `main.log`) y no seguía lo que sí corre (`bash -c`, `eval`, `xargs`, un
 * heredoc que lee un shell, `$(…)`, un programa en una variable). El plan de unificación (U1c) las pasa al lector común
 * (`leerComando`, scripts/lib/shell-parse.js): cada `git` que corre, con sus palabras como las arma el shell.
 *
 * ── QUÉ FRENA ───────────────────────────────────────────────────────────────────────────────────────────────────
 *   · GIT-C1 — `git push` forzado (`--force`, `--force-with-lease`, `-f` suelta o agrupada como `-uf`, o un refspec con
 *     `+`) que nombra una rama protegida: una palabra que empieza con main, master, dev o release/ (también tras `:`,
 *     tras `+` o tras `refs/heads/`). Empieza con, como el freno de hoy: `devel` o `main-x` también frenan.
 *   · GIT-C2 — los hooks salteados en commit, push, merge o rebase: `--no-verify` (o su abreviatura `--no-veri`,
 *     `--no-verif`, que git acepta); `git commit -n`, suelta o agrupada antes de una letra que lleva valor (`-an`, no
 *     `-mn`), y no el valor de una opción (`-m -n` es el mensaje); `core.hooksPath` apuntado para ese comando
 *     (`-c core.hooksPath=…`, `--config-env=core.hooksPath=…`, o las variables GIT_CONFIG_KEY_<n> / GIT_CONFIG_PARAMETERS
 *     que lo nombran). La clave de git no distingue mayúsculas.
 *   · GIT-C3 — `git clean` con `-x` o `-X` (borra lo ignorado: .env, builds, secretos), agrupada sólo con letras que
 *     borran (`-fdx`, `-qfdX`); con `-n` o `-i` en el mismo grupo es una prueba o pregunta, y pasa.
 *
 * ── LO QUE NO VE (lo mismo que el freno de hoy) ─────────────────────────────────────────────────────────────────
 * `git push -f` sin rama (empuja la actual: no se sabe cuál es sin mirar el repo), una rama o una bandera en una
 * variable que el comando no define (`git push -f origin $B`), un alias de git que esconde el subcomando, y un nombre
 * armado de pedazos (`p=pu; git ${p}sh`).
 *
 * ── CUÁNDO NO DECIDE SOLO ───────────────────────────────────────────────────────────────────────────────────────
 * Si el lector común tiene una duda (una comilla o un heredoc sin cerrar, una variable que no se sabe donde va un
 * programa), lo dice con `duda=`: el freno juzga además lo que lee el de hoy. Una duda es «no sé», nunca «nada».
 * También es duda una palabra de git que no se sabe (`--git-dir="$R/.git"`, `"$SHA":main`), y, hasta que el lector las
 * lea (se van con T-998): el código de un intérprete que corre, un guion escrito con texto que no se sabe y corrido, y
 * git como palabra de un lanzador que el lector no conoce (`xcrun git …`). Y un renglón de texto que arranca con un git
 * que frena, salvo que el comando sea sólo un `cat` o un `tee` que escribe ese heredoc a un archivo.
 *
 * Uso: echo "<comando>" | node git-safety-check.js --cwd <carpeta>
 *   sale 0 con un renglón por regla que frena (`frena=GIT-C1`, `frena=GIT-C2:no-verify`, `frena=GIT-C2:n`,
 *   `frena=GIT-C2:hookspath`, `frena=GIT-C3`) y `duda=<qué>` si el lector dudó. Otra salida: no pudo, y el freno
 *   juzga lo que lee el de hoy.
 * Casos: scripts/tests/git-safety-check.test.js
 */

const path = require('path');
const os = require('os');

const SP = require(path.join(__dirname, 'shell-parse.js'));

// las opciones de git que van antes del subcomando y llevan el valor en la palabra siguiente
const GIT_GLOBAL_CON_VALOR = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--exec-path', '--list-cmds', '--attr-source']);
const CON_HOOKS = new Set(['commit', 'push', 'merge', 'rebase']);
const PROTEGIDA = /^(?:main|master|dev|release\/)/;
const NO_VERIFY = /^--no-veri(?:f|fy)?$/;
const HOOKSPATH = /^core\.hookspath(?:=|$)/i;
// las variables que le dan a git una configuración para un solo comando y nombran core.hooksPath (texto, bash o PowerShell)
const HOOKSPATH_ENV = /git_config_(?:key_[0-9]+|parameters)\s*=[^;&|]*core\.hookspath/i;
// los intérpretes y la opción que les pasa el código en la palabra siguiente o pegada (para la duda de abajo)
const INTERPRETE = /^(?:python[0-9.]*|node|nodejs|bun|deno|perl|ruby|php|pwsh|powershell|osascript|tsx|ts-node)$/;
const CODIGO_EN_ARGUMENTO = /^(?:-[A-Za-z]*[ceE]|--eval|--print|-Command|-EncodedCommand)$/;
const LANZADOR = /^(?:uv|uvx|poetry|pipenv|npx|bunx|pnpx|pnpm|yarn|pdm|hatch|rye|pixi|conda|mamba)$/;
// los programas que sólo imprimen o buscan, y los que el lector común ya sigue (su texto ya se leyó como comando)
const SIGUE_O_IMPRIME = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'bash', 'sh', 'zsh', 'dash', 'ksh',
  'eval', 'xargs', 'sudo', 'env', 'nohup', 'time', 'timeout', 'nice', 'command', 'exec', 'watch', 'ssh', 'su', 'find', 'trap']);
// la opción de `git commit` cuyo valor es el mensaje (o el archivo del mensaje)
const VALOR_DE_MENSAJE = new Set(['-m', '-F', '--message', '--file']);

// `git push`: las opciones que llevan el valor aparte, y las letras cortas sin valor (con `o` el resto es su valor)
const PUSH_CON_VALOR = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
const PUSH_CORTAS = /^-[vqnufd46]+$/;
// `git commit`: las opciones que llevan el valor aparte; las letras cortas que lo llevan (el resto del grupo o la palabra
// siguiente) y las que lo llevan sólo pegado (`-S<clave>`)
const COMMIT_CON_VALOR = new Set(['-m', '-F', '-c', '-C', '-t', '--message', '--file', '--author', '--date', '--template',
  '--reuse-message', '--reedit-message', '--fixup', '--squash', '--cleanup', '--trailer', '--pathspec-from-file']);
const COMMIT_LETRA_CON_VALOR = new Set(['m', 'F', 'c', 'C', 't']);
const COMMIT_LETRA_VALOR_PEGADO = new Set(['S', 'u']);
// `git clean`: `-e` lleva el valor aparte; un grupo sólo de letras que borran, con x o X, borra lo ignorado
const CLEAN_CON_VALOR = new Set(['-e', '--exclude']);
const CLEAN_BORRA_IGNORADO = /^-[fFdDqxX]*[xX][fFdDqxX]*$/;

/** El subcomando de un `git` y lo que viene después: `{ sub, resto, config }` (`config`: los valores de `-c` y `--config-env`). */
function subcomandoDeGit(palabras) {
  const config = [];
  let i = 1;
  while (i < palabras.length) {
    const w = palabras[i];
    if (w === null) return null; // una palabra que no se sabe donde va el subcomando
    if (!w.startsWith('-')) break;
    const igual = w.indexOf('=');
    const nombre = igual > 0 ? w.slice(0, igual) : w;
    if (nombre === '--config-env' && igual > 0) config.push(w.slice(igual + 1));
    if (GIT_GLOBAL_CON_VALOR.has(w)) {
      const v = palabras[i + 1];
      if (w === '-c' || w === '--config-env') config.push(v);
      i += 2;
      continue;
    }
    i += 1;
  }
  if (i >= palabras.length) return null;
  return { sub: String(palabras[i]).toLowerCase(), resto: palabras.slice(i + 1), config };
}

function pushForzadoAProtegida(resto) {
  let forzado = false;
  let protegida = false;
  let opciones = true;
  for (let i = 0; i < resto.length; i++) {
    const w = resto[i];
    if (w === null) continue;
    if (opciones && w === '--') { opciones = false; continue; }
    if (opciones && w.startsWith('-')) {
      if (w === '--force' || w === '--force-with-lease' || w.startsWith('--force-with-lease=') || w === '-f') forzado = true;
      else if (PUSH_CORTAS.test(w) && w.includes('f')) forzado = true;
      else if (/^-[vqnufd46]*o/.test(w)) {
        // `-o` (o agrupada, `-fo x`): las letras de antes cuentan, el resto o la palabra siguiente es su valor
        if (w.slice(1, w.indexOf('o')).includes('f')) forzado = true;
        if (w.endsWith('o')) { const v = resto[i + 1]; if (v && esProtegida(v)) protegida = true; i += 1; }
        continue;
      }
      if (PUSH_CON_VALOR.has(w)) { const v = resto[i + 1]; if (v && esProtegida(v)) protegida = true; i += 1; }
      continue;
    }
    if (w.startsWith('+')) forzado = true;
    if (esProtegida(w)) protegida = true;
  }
  return forzado && protegida;
}

/** Una palabra que nombra una rama protegida: ella misma o un lado del `:`, sin `+` ni `refs/heads/` adelante. */
function esProtegida(w) {
  const sinMas = w.replace(/^\+/, '');
  return [sinMas, ...sinMas.split(':')].some((p) => PROTEGIDA.test(p.replace(/^\+/, '').replace(/^refs\/heads\//, '')));
}

function commitN(resto) {
  for (let i = 0; i < resto.length; i++) {
    const w = resto[i];
    if (w === null) continue;
    if (w === '--') return false;
    if (!w.startsWith('-') || w.startsWith('--')) {
      if (COMMIT_CON_VALOR.has(w)) i += 1;
      continue;
    }
    for (let j = 1; j < w.length; j++) {
      const l = w[j];
      if (l === 'n') return true;
      if (COMMIT_LETRA_CON_VALOR.has(l)) { if (j === w.length - 1) i += 1; break; }
      if (COMMIT_LETRA_VALOR_PEGADO.has(l)) break;
    }
  }
  return false;
}

function cleanBorraIgnorado(resto) {
  for (let i = 0; i < resto.length; i++) {
    const w = resto[i];
    if (w === null) continue;
    if (w === '--') return false;
    if (CLEAN_CON_VALOR.has(w)) { i += 1; continue; }
    if (CLEAN_BORRA_IGNORADO.test(w)) return true;
  }
  return false;
}

/**
 * Lo que frena el comando: `{ frena: ['GIT-C1', 'GIT-C2:no-verify', …], dudas: [...] }`, en el orden de las reglas del
 * freno y sin repetir.
 */
// Un archivo de destino: una palabra sin nada que la shell expanda ni que abra otro comando (`>(…)`, `$(…)`, `|`), y
// que no arranca con `#` (sería un comentario y el texto correría).
const DESTINO = '(?!#)[^\\s|;&<>()`$\'"\\\\]+';
// El comando es sólo un `cat` o un `tee` que escribe un heredoc entre comillas a un archivo, y nada más después.
const HEREDOC_A_UN_ARCHIVO = new RegExp(String.raw`^\s*(?:cat\s+>>?\s*${DESTINO}\s+<<-?\s*(['"])(\w+)\1|cat\s+<<-?\s*(['"])(\w+)\3\s+>>?\s*${DESTINO}|tee\s+(?:-a\s+)?(?!-)${DESTINO}(?:\s+>\s*/dev/null)?\s+<<-?\s*(['"])(\w+)\5)\s*$`);
function esHeredocAUnArchivo(cmd) {
  const renglones = String(cmd).replace(/\n+$/, '').split('\n');
  const m = HEREDOC_A_UN_ARCHIVO.exec(renglones[0]);
  if (!m || renglones.length < 2) return false;
  const delim = m[2] || m[4] || m[6];
  const cierre = renglones.findIndex((r, i) => i > 0 && r.replace(/^\t+/, '') === delim);
  return cierre === renglones.length - 1;
}

function decidir(cmd, { cwd, home } = {}, { enUnTexto = false } = {}) {
  const lectura = SP.leerComando(String(cmd || ''), { cwd: cwd || null, home: home || os.homedir() });
  const gits = [];
  const dudas = [...(lectura.dudas || [])];
  // Un renglón de texto que ARRANCA con un git que frena es duda: el texto puede ir a algo que lo corre y que el lector
  // no ve (un shell detrás de `eval`, de `{ }` o de un lanzador, una sustitución `>(…)`, `parallel`, `make -f -`). Pasa
  // sólo el heredoc que un `cat` o un `tee` escriben a un archivo, que no corre (caso del banco
  // block-heredoc-cuya-linea-arranca-con-un-force-push).
  if (!enUnTexto && !esHeredocAUnArchivo(cmd) && (lectura.textos || []).some((t) => String(t).split('\n')
    .some((r) => /^\s*git\s/.test(r) && decidir(r, { cwd, home }, { enUnTexto: true }).frena.length > 0))) {
    dudas.push('un renglón de texto que arranca con un git que frena, y el texto puede ir a algo que lo corre');
  }
  // Se va con T-998. El lector común no lee el código de un intérprete que corre (un archivo que el comando escribe y
  // corre con node o python, `node -e '…'`, `python3 -c '…'`), y ese código puede lanzar `git` (execSync, os.system).
  // El freno de hoy lo frenaba por el texto; mientras el lector no lo ofrezca, se juzga además lo de hoy (caso del
  // corpus: un guion de node escrito y corrido que hacía un commit con core.hooksPath=/dev/null).
  // También el que lee su código de la entrada: `python3 - <<EOF`, `python3 <<EOF`, `cat x.py | node`.
  // Con opciones adelante (`node --input-type=module <<EOF`, `python3 -u <<EOF`) o detrás de un lanzador (`uv run python -`).
  const correCodigo = (lectura.escritoYCorrido || []).some((e) => e && e.corrido && e.corrido.porShell === false)
    || (lectura.comandos || []).some((c) => {
      const p = c.palabras || [];
      let i = INTERPRETE.test(SP.nombreDePrograma(c.programa)) ? 0 : -1;
      if (i < 0 && LANZADOR.test(SP.nombreDePrograma(c.programa))) i = p.findIndex((w, k) => k > 0 && w !== null && INTERPRETE.test(SP.nombreDePrograma(w)));
      if (i < 0) return false;
      const resto = p.slice(i + 1);
      return c.porTuberia === true || resto.includes('-') || resto.every((w) => w !== null && w.startsWith('-'))
        || resto.some((w) => w !== null && CODIGO_EN_ARGUMENTO.test(w))
        // la red de abajo de las formas que no se enumeran (`python3 -W ignore <<EOF`, `python3 /dev/stdin <<EOF`): un
        // intérprete en el comando y un texto que nombra git
        || (lectura.textos || []).some((t) => /(^|[\s;&|(`'"])git\s/.test(String(t)));
    });
  if (correCodigo) dudas.push('código de un intérprete que corre: el lector común no lo lee (se va con T-998)');
  // Se va con T-998. Un guion que el comando escribe con un texto que no se sabe entero (`echo "… $MSG" > c.sh && bash
  // c.sh`) no se lee y el lector no lo da como duda; el freno de hoy lo frenaba por el texto.
  if ((lectura.escritoYCorrido || []).some((e) => e && e.corrido && e.corrido.porShell !== false && (!e.escritura || e.escritura.texto == null))) {
    dudas.push('un guion escrito con un texto que no se sabe entero, y corrido (se va con T-998)');
  }
  for (const c of lectura.comandos || []) {
    // Se va con T-998. Un lanzador que el lector no conoce (`xcrun git …`, `op run -- git …`) deja a git como palabra:
    // el freno de hoy lo frenaba por el texto
    const prog = SP.nombreDePrograma(c.programa).toLowerCase();
    // (o dentro del texto que le pasa a un shell: `op run -- sh -c 'git commit …'`), salvo en los programas que sólo
    // imprimen o buscan y en los que el lector ya sigue
    const otras = (c.palabras || []).slice(1);
    if (prog !== 'git' && otras.some((w) => w !== null && SP.nombreDePrograma(w).toLowerCase() === 'git')) {
      dudas.push(`git como palabra de ${prog}, un lanzador que el lector común no conoce (se va con T-998)`);
    } else if (prog !== 'git' && !SIGUE_O_IMPRIME.has(prog) && otras.some((w) => w !== null && /(^|[\s;&|(`])git\s/i.test(w))) {
      dudas.push(`un texto con git en una palabra de ${prog}, que el lector común no sigue (se va con T-998)`);
    }
    if (prog !== 'git' || !Array.isArray(c.palabras)) continue;
    // una palabra del git que no se sabe (una variable, `$(…)`) puede ser la rama, la bandera o la carpeta: «no sé». No
    // el mensaje de un commit (`-m "$(cat <<'EOF' … EOF)"`, la forma de siempre): ninguna regla mira el mensaje
    // (también tras un grupo corto que termina en m o F, `-am`, o pegado sin una n adentro: `-am"$M"`, `--message=$M`)
    const crudas = c.crudas && c.crudas.length === c.palabras.length ? c.crudas : [];
    const esMensaje = (k) => VALOR_DE_MENSAJE.has(c.palabras[k - 1]) || /^-[A-Za-z]*[mF]$/.test(String(c.palabras[k - 1] || ''))
      || /^--(?:message|file)=/.test(String(crudas[k] || '')) || /^-[A-Za-mo-z]*[mF]/.test(String(crudas[k] || ''));
    if (c.palabras.some((w, k) => w === null && !esMensaje(k))) {
      dudas.push('una palabra de git que no se sabe (una variable o una sustitución)');
    }
    // `git -C C:\x\ commit …`: bash pega la palabra siguiente a la ruta, PowerShell no. Con las dos lecturas posibles,
    // juzga además lo que lee el de hoy (caso del banco gitopts-c2-dash-c-ruta-windows-con-barra-final)
    if ((c.crudas || []).some((w) => /\\ /.test(String(w)))) dudas.push('una barra invertida antes de un espacio: bash y PowerShell la leen distinto');
    const s = subcomandoDeGit(c.palabras);
    if (s) gits.push({ ...s, asignaciones: c.asignaciones || [] });
  }
  const frena = new Set();
  for (const g of gits) if (g.sub === 'push' && pushForzadoAProtegida(g.resto)) frena.add('GIT-C1');
  for (const g of gits) {
    if (CON_HOOKS.has(g.sub) && g.resto.some((w) => w !== null && NO_VERIFY.test(w) && !g.resto.slice(0, g.resto.indexOf(w)).includes('--'))) frena.add('GIT-C2:no-verify');
  }
  for (const g of gits) if (g.sub === 'commit' && commitN(g.resto)) frena.add('GIT-C2:n');
  const envHooks = HOOKSPATH_ENV.test(String(cmd || ''));
  for (const g of gits) {
    if (!CON_HOOKS.has(g.sub)) continue;
    const porOpcion = g.config.some((v) => v !== null && v !== undefined && HOOKSPATH.test(v));
    const porVariable = envHooks || g.asignaciones.some((a) => /^git_config_(key_[0-9]+|parameters)$/i.test(a.nombre) && /core\.hookspath/i.test(String(a.valor || '')));
    if (porOpcion || porVariable) frena.add('GIT-C2:hookspath');
  }
  for (const g of gits) if (g.sub === 'clean' && cleanBorraIgnorado(g.resto)) frena.add('GIT-C3');
  const orden = ['GIT-C1', 'GIT-C2:no-verify', 'GIT-C2:n', 'GIT-C2:hookspath', 'GIT-C3'];
  return { frena: orden.filter((r) => frena.has(r)), dudas };
}

module.exports = { decidir, subcomandoDeGit };

if (require.main === module) {
  require(path.join(__dirname, 'script-output.js')).salidaEntera();
  const args = process.argv.slice(2);
  const iCwd = args.indexOf('--cwd');
  const cwd = iCwd >= 0 ? args[iCwd + 1] : process.cwd();
  let entrada = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (d) => { entrada += d; });
  process.stdin.on('end', () => {
    const r = decidir(entrada, { cwd });
    const renglones = [...r.frena.map((x) => `frena=${x}`), ...r.dudas.map((d) => `duda=${String(d).replace(/\s+/g, ' ')}`)];
    if (renglones.length) process.stdout.write(`${renglones.join('\n')}\n`);
  });
}
