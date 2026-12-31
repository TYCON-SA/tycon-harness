'use strict';

/**
 * bash-gate-git-batch.js — ¿un guion es del árbol de este freno y está como en main? Lee lo versionado, lo cambiado y
 * lo propio de ese árbol con unas pocas llamadas a git por llamada del freno, no dos por archivo. Parte del freno de
 * escrituras: bash-gate-words.js lo vuelve a exportar.
 */

const fs = require('fs');
const path = require('path');
const { spawnGit } = require('./path-resolver.js');

// isInsideReal vive en bash-gate-words.js, que carga este módulo: se pide al usarla, no al cargar
const isInsideReal = (dir, p) => require('./bash-gate-words.js').isInsideReal(dir, p);

/**
 * ¿`real` es un guion del árbol de este freno, y ese árbol es el arnés y no un repo donde se trabaja? Sin git (una
 * versión bajada) es el arnés. En un clon de trabajo, el de quien lo mantiene, cuenta sólo lo versionado, sin cambios
 * y como está en main del servidor: un guion nuevo, cambiado ahí o que sólo trae otra rama no es del arnés. Si git no
 * responde, tampoco.
 *
 * `memo` (de una sola llamada del freno) guarda la respuesta por ruta, la rama principal y si HEAD tiene commits que
 * ella no tiene: sin ninguno, ningún archivo tiene uno propio y no se pregunta archivo por archivo.
 */
function versionadoEnElArbolPropio(real, memo = { porRuta: new Map() }) {
  if (memo.porRuta.has(real)) return memo.porRuta.get(real);
  const r = versionadoSinMemo(real, memo);
  memo.porRuta.set(real, r);
  return r;
}

/**
 * Lo versionado y lo cambiado del árbol del freno, con tres llamadas a git en vez de dos por archivo: cada ruta del
 * índice con sus marcas de `ls-files -v` (una por entrada), y las rutas que `status` muestra cambiadas (las dos de un
 * renombre). Sólo si el árbol es la raíz de su repo, para que las rutas de las dos lecturas sean las mismas. null si no
 * se pudo: entonces se pregunta archivo por archivo, como antes. Queda en `memo` (una llamada del freno).
 */
function loteDelArbol(arbol, git, memo) {
  if (memo.lote && memo.lote.raiz === arbol) return memo.lote.datos;
  let datos = null;
  try {
    const prefijo = git(['rev-parse', '--show-prefix']);
    const indice = prefijo.status === 0 && prefijo.stdout.trim() === '' ? git(['ls-files', '-v', '-z']) : null;
    // sin los no versionados (`-uno`): sólo se pregunta por archivos que el índice ya tiene
    const estado = indice && indice.status === 0 ? git(['status', '--porcelain', '-z', '-uno']) : null;
    if (estado && estado.status === 0) {
      const marcas = new Map();
      for (const e of indice.stdout.split('\0').filter(Boolean)) {
        const i = e.indexOf(' ');
        if (i < 1) throw new Error('una entrada de ls-files sin marca');
        const ruta = e.slice(i + 1);
        if (!marcas.has(ruta)) marcas.set(ruta, []);
        marcas.get(ruta).push(e.slice(0, i));
      }
      const cambiados = new Set();
      const partes = estado.stdout.split('\0');
      for (let k = 0; k < partes.length; k++) {
        const e = partes[k];
        if (!e) continue;
        if (e.length < 4 || e[2] !== ' ') throw new Error('una entrada de status que no se sabe leer');
        cambiados.add(e.slice(3));
        // un renombre o una copia traen la ruta de origen en la entrada siguiente
        if (/[RC]/.test(e.slice(0, 2))) { k += 1; if (partes[k]) cambiados.add(partes[k]); }
      }
      datos = { marcas, cambiados };
    }
  } catch { datos = null; }
  memo.lote = { raiz: arbol, datos };
  return datos;
}

/**
 * Con commits propios (en HEAD y no en main): las rutas que tocan, y el objeto de cada ruta en HEAD y en main. Es lo
 * mismo que preguntar por archivo con `rev-list --full-history HEAD --not <main> -- <ruta>`, que cuenta un merge si su
 * ruta difiere de alguno de sus padres: `log -m` lista el cambio contra cada padre, y se juntan todos. `--root`: un commit
 * propio sin padre cambia todas sus rutas. null si no se pudo: se pregunta por archivo. Queda en `memo`.
 */
function lotePropios(arbol, git, memo, main) {
  if (memo.propios && memo.propios.raiz === arbol && memo.propios.main === main) return memo.propios.datos;
  let datos = null;
  try {
    // con el formato vacío salen sólo las rutas, separadas por NUL: ningún encabezado que se pueda confundir con una
    const log = git(['log', '-m', '--root', '--no-renames', '--name-only', '-z', '--format=', 'HEAD', '--not', main]);
    const head = log.status === 0 ? git(['ls-tree', '-r', '-z', '--full-tree', 'HEAD']) : null;
    const enMain = head && head.status === 0 ? git(['ls-tree', '-r', '-z', '--full-tree', main]) : null;
    if (enMain && enMain.status === 0) {
      const tocados = new Set(log.stdout.split('\0').filter(Boolean));
      const objetos = (salida) => {
        const m = new Map();
        for (const e of salida.split('\0').filter(Boolean)) {
          const tab = e.indexOf('\t');
          if (tab < 0) throw new Error('una entrada de ls-tree que no se sabe leer');
          m.set(e.slice(tab + 1), e.slice(0, tab).split(' ')[2]);
        }
        return m;
      };
      datos = { tocados, enHead: objetos(head.stdout), enMain: objetos(enMain.stdout) };
    }
  } catch { datos = null; }
  memo.propios = { raiz: arbol, main, datos };
  return datos;
}

function versionadoSinMemo(real, memo) {
  const arbol = (() => { try { return fs.realpathSync.native(path.resolve(__dirname, '..', '..', '..', '..')); } catch { return null; } })();
  if (!arbol || !isInsideReal(arbol, real)) return false;
  const conGit = (() => {
    for (let d = arbol; ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, '.git'))) return true;
      if (path.dirname(d) === d) return false;
    }
  })();
  if (!conGit) return true;
  const rel = path.relative(arbol, real);
  // sin el repo de quien llama: un GIT_DIR heredado haría contestar a otro repo; la ruta, literal: `orq-[x].js` no
  // es un patrón que encuentre a `orq-x.js`. Sin los reemplazos de objetos: `refs/replace/<punta de main>` haría pasar
  // otro commit por main
  const env = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_LITERAL_PATHSPECS: '1', GIT_NO_REPLACE_OBJECTS: '1' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete env[k];
  // sin el programa que el clon configure para vigilar archivos: lo correría el freno, y puede mostrar limpio un guion
  // editado. Sin el índice de archivos tocados por commit: si lo reescriben, esconde el commit local que tocó el guion
  const git = (args) => spawnGit(arbol, ['-c', 'core.fsmonitor=false', '-c', 'commitGraph.readChangedPaths=false', ...args], { timeout: 3000, env, maxBuffer: 64 * 1024 * 1024 });
  // lo versionado y lo cambiado del árbol entero, leído una vez por llamada del freno: un guion carga a veces más de cien
  // archivos, y dos git por archivo pasan el tope del freno. Si no se pudo leer así, se pregunta archivo por archivo
  const lote = loteDelArbol(arbol, git, memo);
  if (lote) {
    const relGit = rel.split(path.sep).join('/');
    // una sola entrada en el índice y marcada `H`: la minúscula o la `S` son lo que git dejó de mirar
    // (`--assume-unchanged`, `--skip-worktree`); más de una, un archivo con conflicto
    const marcas = lote.marcas.get(relGit);
    if (!marcas || marcas.length !== 1 || marcas[0] !== 'H') return false;
    if (lote.cambiados.has(relGit)) return false;
  } else {
    // `-v` marca con minúscula o con `S` lo que git dejó de mirar (`--assume-unchanged`, `--skip-worktree`)
    const versionado = git(['ls-files', '-v', '--error-unmatch', '--', rel]);
    if (versionado.status !== 0) return false;
    const lineas = versionado.stdout.split('\n').filter(Boolean);
    if (lineas.length !== 1 || lineas[0] !== `H ${rel.split(path.sep).join('/')}`) return false;
    const cambios = git(['status', '--porcelain', '--', rel]);
    if (cambios.status !== 0 || cambios.stdout.trim() !== '') return false;
  }
  // un commit que no está en main del servidor y toca el guion no cuenta: lo pudo escribir quien llama, y empujarlo a
  // otra rama del servidor no lo hace revisado. Los que tocan otros archivos no cambian este guion. El commit instalado vale siempre
  if (!memo.arbol || memo.arbol.raiz !== arbol) {
    const principal = ['refs/remotes/origin/main', 'refs/remotes/origin/master']
      .find((ref) => git(['rev-parse', '--verify', '-q', `${ref}^{commit}`]).status === 0);
    // sin commits propios en todo HEAD, tampoco los hay para un archivo; si git no contesta, se pregunta por archivo
    const propios = principal ? git(['rev-list', '-n1', 'HEAD', '--not', principal]) : null;
    memo.arbol = { raiz: arbol, main: principal, instalado: require('./story-gate-io.js').installedCommit(arbol) === String(git(['rev-parse', 'HEAD']).stdout).trim(), sinPropios: !!propios && propios.status === 0 && propios.stdout.trim() === '' };
  }
  const main = memo.arbol.main;
  if (!main || memo.arbol.instalado) return memo.arbol.instalado;
  if (memo.arbol.sinPropios) return true;
  // con commits propios: lo que tocan, y cada archivo en HEAD y en main, leído una vez para el árbol entero
  const propios = lote ? lotePropios(arbol, git, memo, main) : null;
  if (propios) {
    const relGit = rel.split(path.sep).join('/');
    if (!propios.tocados.has(relGit)) return true;
    if (/[\n\r]/.test(relGit)) return false;
    const enHead = propios.enHead.get(relGit);
    return !!enHead && enHead === propios.enMain.get(relGit);
  }
  const locales = git(['rev-list', '-n1', '--full-history', 'HEAD', '--not', main, '--', rel]);
  if (locales.status !== 0) return false;
  if (locales.stdout.trim() === '') return true;
  // salvo que lo deje igual a la punta de main. Igual a una versión vieja o a otra rama no cuenta
  const relGit = rel.split(path.sep).join('/');
  if (/[\n\r]/.test(relGit)) return false;
  const propio = git(['rev-parse', '--verify', '-q', `HEAD:${relGit}`]);
  const enMain = git(['rev-parse', '--verify', '-q', `${main}:${relGit}`]);
  return propio.status === 0 && enMain.status === 0 && propio.stdout.trim() === enMain.stdout.trim();
}

/**
 * Los archivos que `git merge-file <actual> <base> <otro>` puede escribir (sus argumentos, sin opciones), o [] si deja el
 * resultado en la salida (`-p`, `--stdout`) o en la base de objetos (`--object-id`). Escribe sobre <actual>, pero cuenta
 * cualquiera de la lista: una opción abreviada con valor (`--marker 9`) corre las posiciones, y ante la duda el freno de
 * constancias frena (T-511).
 */
function archivosDeMergeFile(args) {
  const archivos = [];
  for (let k = 0; k < args.length; k++) {
    const w = args[k];
    if (w === '--') { archivos.push(...args.slice(k + 1)); break; }
    if (w === '-L' || w === '--diff-algorithm' || w === '--marker-size') { k++; continue; }
    if (w === '--stdout' || w === '--object-id' || (/^-[A-Za-z]*p[A-Za-z]*$/.test(w) && !w.startsWith('-L'))) return [];
    if (!w.startsWith('-')) archivos.push(w);
  }
  return archivos;
}

// ── Lo que git escribe en la copia de trabajo (T-848) ─────────────────────────────────────────────────────────────
// Lo que estas funciones toman del resto del freno, que carga este módulo: se pide al usarlo, no al cargar
const partes = () => ({ expandirRuta: require('./command-vars.js').expandirRuta, palabras: require('./bash-gate-words.js').palabras, REDIRECCION: require('./bash-gate-expansions.js').REDIRECCION, TOPE_DE_CARPETAS_DE_CD: require('./bash-gate-expansions.js').TOPE_DE_CARPETAS_DE_CD, nombreDeComando: require('./bash-gate-expansions.js').nombreDeComando, palabraDelShell: require('./bash-gate-expansions.js').palabraDelShell, pelarEnv: require('./bash-gate-expansions.js').pelarEnv, posicionesFueraDeComillas: require('./bash-gate-expansions.js').posicionesFueraDeComillas, resolveTarget: require('./bash-gate-expansions.js').resolveTarget, sinCierreDeGrupo: require('./bash-gate-expansions.js').sinCierreDeGrupo, sinPalabrasDelShell: require('./bash-gate-expansions.js').sinPalabrasDelShell, quitarCuerposDeHeredoc: require('./bash-gate-targets.js').quitarCuerposDeHeredoc, tramos: require('./bash-gate-targets.js').tramos, comandosAnidados: require('./bash-gate-commands.js').comandosAnidados, comandosPorOtroPrograma: require('./bash-gate-commands.js').comandosPorOtroPrograma, cwdDelComando: require('./bash-gate-commands.js').cwdDelComando });
// las órdenes de git que pueden ir antes sin crear una carpeta ni un repo; cualquier otra (`init`, `clone`, `worktree`,
// `submodule`, un alias) puede crearlo. Tampoco las que escriben un archivo donde se les pida (`log`, `show` y `diff`
// con `--output=`, y `stash list`, que acepta lo mismo: pueden escribir un `.git` en la carpeta de partida), ni las que
// corren un programa que se les nombra (`fetch` y `pull` con `--upload-pack`, `merge` con `-s`)
const GIT_QUE_NO_CREA = new Set(['switch', 'checkout', 'restore', 'reset', 'status', 'branch', 'add', 'commit', 'rev-parse']);
// las opciones que, después de la orden, escriben un archivo o corren un programa: con una de ellas, la orden no cuenta
const OPCION_QUE_ESCRIBE_O_CORRE = /^["']?--(?:output|upload-pack|receive-pack|exec)(?:=|$)/;
// las opciones de git antes de la orden que se conocen y no cambian el repo: cualquier otra (`-c`, `--git-dir`,
// `--namespace <valor>`, que se podría leer como la orden) cuenta como que no
const OPCIONES_SIN_EFECTO = new Set(['--no-pager', '-P', '-p', '--paginate', '--no-optional-locks', '--no-replace-objects']);

/**
 * Si lo que va antes de `tramo` en el comando son sólo `cd` y órdenes de git que no crean un repo: nada de eso puede
 * crear la carpeta donde corre el git (`gh repo clone o/r r && cd r && git checkout …`, `./armar.sh && cd r && …` sí
 * pueden). Los segmentos salen del lector común de comandos (shell-parse.js). Cuentan como que no: sin el lector, un
 * tramo que no es un segmento del comando o que aparece más de una vez (no se sabe cuál de los dos es), una sustitución
 * (`$(…)`, comillas invertidas, `<(…)`) o una asignación antes, una redirección que escribe, y un git con una opción
 * que no está en OPCIONES_SIN_EFECTO (salvo `-C <carpeta>`) o con una orden que no está en GIT_QUE_NO_CREA.
 */
function soloCdYGitAntes(cmd, tramo) {
  const sp = require('./bash-gate-expansions.js').partidorComun();
  if (!sp || typeof sp.segmentos !== 'function' || typeof sp.parseSimpleCommand !== 'function') return false;
  const texto = String(cmd);
  const t = String(tramo).trim();
  // lo que el lector puede no partir bien, o que corre código sin decirlo, cuenta como que no: un heredoc o un
  // comentario (se comen renglones), paréntesis o llaves (subcapas, `$(…)`, calificadores de zsh como `(e{…})`),
  // comillas invertidas, y el tramo escrito más de una vez en el comando, también entre comillas (`sh -c '…'`)
  if (!t || /<<|#|[`(){}]/.test(texto) || texto.split(t).length !== 2) return false;
  let segs;
  try { segs = sp.segmentos(texto); } catch (e) { require('./bash-gate-net.js').logHookError(e); return false; }
  const donde = segs.map((s, k) => (String(s.texto).trim() === t ? k : -1)).filter((k) => k >= 0);
  if (donde.length !== 1) return false;
  return segs.slice(0, donde[0]).every((s) => {
    // una sustitución en cualquier lado del tramo, también entre comillas dobles (`cd "$(…)"`), corre otro programa
    if (/[`(]/.test(s.sep) || /\$\(|`|[<>]\(/.test(String(s.texto))) return false;
    const { assignments, words, redirections } = sp.parseSimpleCommand(String(s.texto));
    if (assignments.length || redirections.some((r) => r.write) || !words.length) return false;
    if (['cd', 'pushd', 'popd'].includes(words[0])) return true;
    if (words[0] !== 'git') return false;
    let i = 1;
    while (i < words.length && words[i].startsWith('-')) {
      if (words[i] === '-C' && words[i + 1] !== undefined) { i += 2; continue; }
      if (!OPCIONES_SIN_EFECTO.has(words[i])) return false;
      i += 1;
    }
    return GIT_QUE_NO_CREA.has(words[i]) && !words.slice(i + 1).some((w) => OPCION_QUE_ESCRIBE_O_CORRE.test(w));
  });
}

/**
 * Si el git de `tramo` trae su repo de otro lado: `-c`, `--git-dir`, `--work-tree` o `--config-env` antes de la orden
 * (T-1887). Lo lee el lector común de comandos; un tramo que no se lee, o que no empieza con git, cuenta como que sí.
 */
function repoDeOtroLadoEn(tramo) {
  const sp = require('./bash-gate-expansions.js').partidorComun();
  if (!sp || typeof sp.parseSimpleCommand !== 'function') return true;
  let words;
  try { ({ words } = sp.parseSimpleCommand(String(tramo || ''))); } catch (_) { return true; }
  // el lector deja las comillas en la palabra: se miran sin ellas
  const sin = (w) => String(w).replace(/["'\\]/g, '');
  if (!words.length || path.basename(sin(words[0])).replace(/\.exe$/i, '') !== 'git') return true;
  for (let i = 1; i < words.length && sin(words[i]).startsWith('-'); i += ['-C', '--namespace', '--super-prefix'].includes(sin(words[i])) ? 2 : 1) {
    if (/^(?:-c|--git-dir|--work-tree|--config-env)(?:=|$)/.test(sin(words[i]))) return true;
  }
  return false;
}

/**
 * Si el git de `tramo` que corre en `dir` se puede saltar (T-1752): `dir` no existe o no está en un repo, otra de las
 * carpetas donde puede correr el mismo comando (`otras`) sí es un repo, el repo no llega de otro lado
 * (`repoDeOtroLado`: un `--git-dir`, un `--work-tree`, un `-c` o una variable GIT_*) y lo que va antes en el comando no
 * puede crear la carpeta (soloCdYGitAntes). Un comando se mira en cada carpeta donde puede correr, y en la de partida,
 * sin repo, el git fallaba y el freno frenaba por las dudas. Sin otra carpeta que sea un repo no se salta.
 */
function gitSinRepoEn(dir, otras, cmd, repoDeOtroLado, tramo) {
  if (repoDeOtroLado || /\bGIT_[A-Z_]+=/.test(String(cmd)) || !soloCdYGitAntes(cmd, tramo)) return false;
  // la carpeta real: por un enlace simbólico, una carpeta que no parece estar en un repo puede estar adentro de uno.
  // La que no se puede resolver no se salta
  const real = (d) => { try { return fs.realpathSync(d); } catch (_) { return null; } };
  const esRepo = (d) => { const r = real(d); return r !== null && raizDelRepo(r) !== null; };
  if (fs.existsSync(dir) && real(dir) === null) return false;
  return !esRepo(dir) && otras.some((d) => d !== dir && esRepo(d));
}

/** La raíz del repo de `carpeta` (la primera carpeta hacia arriba con `.git`), o null. */
function raizDelRepo(carpeta) {
  let d = path.resolve(carpeta);
  for (;;) {
    try { if (fs.existsSync(path.join(d, '.git'))) return d; } catch (_) { return null; }
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    d = arriba;
  }
}

/**
 * Las carpetas donde puede correr el `git` que termina en la posición `hasta` del texto sin cuerpos de heredoc (sin
 * `hasta`, cualquiera): la del `cd` del principio, la de cada `cd` o `pushd` (con sus opciones; desde el anterior y desde
 * la sesión; `cd -` vuelve al de antes, y vale adentro de un paréntesis o de llaves), la de un `env -C` y la de
 * GIT_WORK_TREE o GIT_DIR asignadas. Sólo lo que está antes del `git` y a nivel del shell: un `cd` posterior, o adentro
 * de un texto entre comillas (el mensaje de un commit), de un comentario o del cuerpo de un heredoc, no mueve al `git`.
 * `sinResolver`: las que no se pueden saber (una variable o una sustitución); `demasiadas`: más carpetas que el tope,
 * que no se terminan de leer
 */
function carpetasDelGit(texto, sesion, hasta = Infinity) {
  const { expandirRuta, TOPE_DE_CARPETAS_DE_CD, palabraDelShell, pelarEnv, posicionesFueraDeComillas, resolveTarget, quitarCuerposDeHeredoc, tramos, cwdDelComando } = partes();
  const absoluta = (raw) => resolveTarget(raw, sesion, process.platform, { homeVariable: true });
  const leido = quitarCuerposDeHeredoc(String(texto));
  const fuera = posicionesFueraDeComillas(leido);
  // la posición de la palabra que sigue al separador con que empieza la coincidencia
  const palabraEn = (m) => m.index + (/^[\s;&|({]/.test(m[0]) ? 1 : 0);
  const out = [cwdDelComando(texto, sesion)];
  const sinResolver = [];
  const visitadas = [sesion];
  // la carpeta del cd: entre comillas, o una palabra suelta que puede llevar `$(…)` o acentos invertidos
  for (const m of leido.matchAll(/(?:^|[\s;&|({])(?:cd|pushd)(?:[ \t]+(?:-[LPe@]+|--))*[ \t]+(?:'([^']*)'|"([^"]*)"|((?:\$\([^()]*\)|`[^`]*`|[^\s;&|()<>'"`])+))/g)) {
    if (palabraEn(m) >= hasta) break;
    if (!fuera(palabraEn(m))) continue;
    const tok = m[1] ?? m[2] ?? m[3];
    if (tok === '-') { if (visitadas.length > 1) visitadas.pop(); out.push(visitadas[visitadas.length - 1]); continue; }
    if (!tok) continue;
    // un comodín sin comillas lo expande el shell: no se sabe a qué carpeta va
    if (m[3] !== undefined && /[*?[]|\{[^}]*,/.test(tok)) { sinResolver.push(`cd ${tok}`); continue; }
    const ex = expandirRuta(leido.slice(0, m.index + m[0].length), tok);
    if (ex.sinResolver.length) { sinResolver.push(`cd ${tok}`); continue; }
    const encadenada = resolveTarget(ex.valor, visitadas[visitadas.length - 1], process.platform, { homeVariable: true });
    out.push(encadenada, absoluta(ex.valor));
    visitadas.push(encadenada);
    if (new Set(out).size > TOPE_DE_CARPETAS_DE_CD) return { carpetas: [...new Set(out)], sinResolver, demasiadas: true };
  }
  let cursor = 0;
  for (const t of tramos(String(texto))) {
    const p = leido.indexOf(t, cursor);
    if (p < 0) continue;
    if (p >= hasta) break;
    cursor = p + t.length;
    for (const d of pelarEnv(t).carpetas) out.push(absoluta(d));
  }
  for (const m of leido.matchAll(/(?:^|[\s;&|({])(?:(?:export|local|declare|readonly|typeset)\s+(?:-\w+\s+)*)?(GIT_WORK_TREE|GIT_DIR)=((?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s'"\\;&|()])*)/g)) {
    if (palabraEn(m) >= hasta) break;
    if (!fuera(palabraEn(m))) continue;
    const v = palabraDelShell(m[2]);
    if (/[$`]/.test(v)) { sinResolver.push(`${m[1]}=${v}`); continue; }
    const abs = absoluta(v);
    out.push(m[1] === 'GIT_DIR' && path.basename(abs) === '.git' ? path.dirname(abs) : abs);
  }
  return { carpetas: [...new Set(out)], sinResolver, demasiadas: false };
};

/** Dos lecturas de carpetas juntas: la del texto anidado y la del comando que lo lleva. */
const unirCarpetas = (a, b) => (b ? { carpetas: [...new Set([...a.carpetas, ...b.carpetas])], sinResolver: [...a.sinResolver, ...b.sinResolver], demasiadas: a.demasiadas || b.demasiadas } : a);

/**
 * Las rutas que escribe un parche, desde la raíz de su repo: las de `diff --git`, `---`/`+++` (sin `/dev/null`) y
 * `rename to`/`copy to`, con los `strip` primeros nombres quitados como `-p` (las de `rename`/`copy` no llevan prefijo).
 * Con las rutas que git escribe entre comillas y con escapes octales. Sin cabeceras, ninguna. Con `recount`
 * (`git apply --recount`, que no lee los conteos de los bloques) toda línea `---`/`+++` cuenta como cabecera.
 */
function rutasDeParche(texto, strip = 1, { recount = false } = {}) {
  const t = String(texto);
  const quitar = (r) => String(r).split('/').slice(strip).join('/');
  const rutas = new Set();
  // adentro de un bloque de cambios (`@@ -a,b +c,d @@`) un renglón borrado `-- x` se ve como `--- x`: no es una cabecera.
  // Se cuentan los renglones que quedan del bloque, como git. Un bloque se abre sólo después de la cabecera `+++` de su
  // archivo: un `@@` suelto antes (en el mensaje de un `git am`) no esconde la cabecera que sigue
  let viejos = 0;
  let nuevos = 0;
  let conCabecera = false;
  for (const linea of t.split(/\r?\n/)) {
    if (viejos > 0 || nuevos > 0) {
      const c = linea[0];
      if (c === ' ' || linea === '') { viejos--; nuevos--; } else if (c === '-') viejos--; else if (c === '+') nuevos--;
      else if (c !== '\\') { viejos = 0; nuevos = 0; }
      if (viejos > 0 || nuevos > 0 || c === '-' || c === '+' || c === ' ' || c === '\\' || linea === '') continue;
    }
    // cada correo de un mbox (`git am` con varios) empieza de cero: su mensaje no sigue al parche del anterior
    // (git acepta cualquier palabra después de `From `, no sólo un hash)
    if (/^From \S+ /.test(linea)) { conCabecera = false; continue; }
    const bloque = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(linea);
    if (bloque) {
      if (conCabecera && !recount) { viejos = bloque[1] === undefined ? 1 : Number(bloque[1]); nuevos = bloque[2] === undefined ? 1 : Number(bloque[2]); }
      continue;
    }
    const renglon = linea.replace(/\r$/, '');
    if (renglon.startsWith('diff --git ')) {
      conCabecera = false;
      for (const r of rutasDeDiffGit(renglon.slice(11))) if (quitar(r)) rutas.add(quitar(r));
      continue;
    }
    let m = /^(\+\+\+|---)\s+(.*)$/.exec(renglon);
    if (m) {
      conCabecera = m[1] === '+++';
      // entre comillas, con sus escapes; si no, hasta el tabulador de la fecha (git lo pone tras un nombre con espacios)
      const r = m[2].startsWith('"') ? (rutaCitada(m[2]) || {}).ruta : m[2].split('\t')[0];
      if (r && r !== '/dev/null' && quitar(r)) rutas.add(quitar(r));
      continue;
    }
    m = /^(?:rename|copy) (?:from|to) (.+)$/.exec(renglon);
    if (m) { const r = m[1].startsWith('"') ? (rutaCitada(m[1]) || {}).ruta : m[1]; if (r) rutas.add(r); }
  }
  return [...rutas];
}

/**
 * Una ruta como la cita git: entre comillas, con los escapes de C (`\"`, `\\`, `\t`, `\n`…) y los bytes de un nombre que
 * no es ASCII en octal (`"\303\251.txt"` es `é.txt`, en UTF-8). `{ ruta, resto }` (lo que sigue a la comilla que cierra),
 * o null si no cierra.
 */
function rutaCitada(s) {
  const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };
  const bytes = [];
  for (let i = 1; i < s.length; i++) {
    const ch = s[i];
    if (ch === '"') return { ruta: Buffer.from(bytes).toString('utf8'), resto: s.slice(i + 1) };
    if (ch !== '\\') { bytes.push(...Buffer.from(ch, 'utf8')); continue; }
    const sig = s[i + 1];
    if (/^[0-7]{3}$/.test(s.slice(i + 1, i + 4))) { bytes.push(parseInt(s.slice(i + 1, i + 4), 8)); i += 3; continue; }
    if (sig === undefined) return null;
    bytes.push(ESCAPES[sig] !== undefined ? ESCAPES[sig] : sig.charCodeAt(0));
    i++;
  }
  return null;
}

/**
 * Las dos rutas de un renglón `diff --git <a> <b>`. Citadas, se leen con sus escapes. Sin comillas y con espacios en el
 * nombre no se sabe dónde termina la primera: como git, vale el corte que deja el mismo nombre a los dos lados (sin el
 * prefijo, `a/` y `b/`); si no hay uno así, el primer espacio.
 */
function rutasDeDiffGit(resto) {
  if (resto.startsWith('"')) {
    const a = rutaCitada(resto);
    if (!a) return [];
    const otro = a.resto.replace(/^ /, '');
    return [a.ruta, otro.startsWith('"') ? (rutaCitada(otro) || {}).ruta : otro].filter(Boolean);
  }
  const k = resto.lastIndexOf(' "');
  if (resto.endsWith('"') && k > 0) return [resto.slice(0, k), (rutaCitada(resto.slice(k + 1)) || {}).ruta].filter(Boolean);
  const sinPrefijo = (x) => x.slice(x.indexOf('/') + 1);
  for (let i = resto.indexOf(' '); i > 0; i = resto.indexOf(' ', i + 1)) {
    if (sinPrefijo(resto.slice(0, i)) === sinPrefijo(resto.slice(i + 1))) return [resto.slice(0, i), resto.slice(i + 1)];
  }
  const i = resto.indexOf(' ');
  return i > 0 ? [resto.slice(0, i), resto.slice(i + 1)] : [resto];
}

/** La raíz de la copia de trabajo de `dir` según git, o null. */
function raizDeTrabajo(dir) {
  const r = spawnGit(dir, ['rev-parse', '--show-toplevel'], { timeout: 5000 });
  return r.status === 0 && String(r.stdout).trim() ? path.resolve(String(r.stdout).trim()) : null;
}

/**
 * Lo que escribe en la copia de trabajo `dir` un `git checkout|restore` de `rutas` desde `fuente` (sin fuente, el índice):
 * los archivos que cambian, según `git diff --name-only`. Si git no contesta, las rutas escritas, y las que son una
 * carpeta o llevan un comodín no se pueden ver.
 */
function archivosQueRepone(dir, fuente, rutas, tramo, { sinLoQueFalta = false } = {}) {
  const { resolveTarget } = partes();
  const destinos = [];
  const ilegibles = [];
  // una fuente que empieza con `-` la leería git como una opción (`--output=<archivo>` escribe ese archivo): no se le pasa
  if (fuente && String(fuente).startsWith('-')) return { destinos, ilegibles: [`${tramo.trim()} (una fuente que empieza con «-»: ${String(fuente).slice(0, 60)})`] };
  // `-z`: los nombres salen tal cual, sin comillas ni escapes octales (los que llevan acentos)
  const r = spawnGit(dir, ['diff', '--name-only', '-z', '--no-renames', ...(sinLoQueFalta ? ['--diff-filter=a'] : []), '--end-of-options', ...(fuente ? [fuente] : []), '--', ...rutas],
    { timeout: 10000, maxBuffer: 16 * 1024 * 1024 });
  const raiz = r.status === 0 ? raizDeTrabajo(dir) : null;
  if (raiz) {
    for (const p of String(r.stdout).split('\0').filter(Boolean)) destinos.push(path.join(raiz, p));
    return { destinos, ilegibles, aLaBase: vuelvenALaBase(dir, raiz, fuente, rutas, destinos) };
  }
  for (const ruta of rutas) {
    const abs = resolveTarget(ruta, dir, process.platform, { homeVariable: true });
    let carpeta = false;
    try { carpeta = fs.statSync(abs).isDirectory(); } catch (_) { /* no existe: es un archivo que se crea */ }
    if (carpeta || /[*?[]|^:/.test(ruta)) ilegibles.push(`${tramo.trim()} (no pude ver qué archivos repone en ${ruta})`);
    else destinos.push(abs);
  }
  return { destinos, ilegibles };
}

/**
 * De `destinos` (lo que repone un `git checkout|restore` en `dir`), los que quedan como en el último commit: con fuente,
 * si la fuente es el mismo commit que HEAD; sin fuente (el índice), los que no tienen nada preparado. Devolver un archivo a
 * la base no afloja nada: el camino corto lo deja aunque no esté en la lista (T-1294). Ante la duda, ninguno.
 */
function vuelvenALaBase(dir, raiz, fuente, rutas, destinos) {
  if (!destinos.length) return [];
  const git = (args) => spawnGit(dir, args, { timeout: 5000, maxBuffer: 16 * 1024 * 1024 });
  if (fuente) {
    const commit = (ref) => { const r = git(['rev-parse', '--verify', '-q', '--end-of-options', `${ref}^{commit}`]); return r.status === 0 ? String(r.stdout).trim() : null; };
    const h = commit('HEAD');
    return h && h === commit(fuente) ? destinos.slice() : [];
  }
  const r = git(['diff', '--cached', '--name-only', '-z', '--no-renames', 'HEAD', '--', ...rutas]);
  if (r.status !== 0) return [];
  const preparados = new Set(String(r.stdout).split('\0').filter(Boolean).map((p) => path.join(raiz, p)));
  return destinos.filter((d) => !preparados.has(d));
}

/**
 * Los archivos que escribe en la copia donde corre un `git apply`, `git am`, `git checkout [<fuente>] -- <rutas>` o
 * `git restore <rutas>`: `{ destinos, ilegibles }`. La copia es la de `-C`, `--work-tree`, un `cd` o un `env -C`, como
 * en `constanciasSinHuella`; así lo que se escribe en otra copia del mismo repo cuenta contra el carril de esa copia.
 * Un parche se lee entero (de un archivo, de un heredoc o de `< archivo`) y valen sus cabeceras, con `-p` y
 * `--directory`. `ilegibles`: lo que no se puede ver antes de que corra (un parche por la entrada estándar o que no se
 * lee, una carpeta que no se resuelve, `--pathspec-from-file`, `am --continue`). Lo que no escribe la copia de trabajo
 * no cuenta: `apply --check|--stat|--numstat|--summary` sin `--apply`, `apply --cached`, `restore --staged`, cambiar de
 * rama.
 */
function escriturasDeGit(cmd, sesion) {
  const { expandirRuta, resolveTarget } = partes();
  const destinos = new Set();
  // lo que alguna lectura escribe con otro contenido que el del último commit (`aLaBase` es el resto)
  const noBase = new Set();
  const ilegibles = [];
  const ESCRIBEN = new Set(['apply', 'am', 'checkout', 'restore']);
  for (const { texto, tramo, delTramo, w, i, sub, fija, repos, lectura, ...g } of gitCalls(cmd, sesion, ESCRIBEN, splitWithBackground)) {
    if (!ESCRIBEN.has(sub)) continue;
    let { dirs, sinVer } = g;
    let trabajo = null;
    for (const [cual, valor] of repos) {
      if (cual !== 'work-tree') continue;
      const ruta = expandirRuta(texto, valor);
      if (ruta.sinResolver.length) sinVer = `git --work-tree ${valor}`; else trabajo = ruta.valor;
    }
    // el repo que llega de otro lado (`--git-dir`, `--work-tree`, `-c`): no es el de la carpeta
    const repoDeOtroLado = w.slice(1, i).some((x) => /^(?:-c|--git-dir|--work-tree)(?:=|$)/.test(x));
    // lo que se muestra y lo que leen los lectores del parche, con el `\&` como se escribió
    const comoSeEscribio = String(tramo).split(AMPERSAND).join('\\&');
    if (sinVer) { ilegibles.push(`${comoSeEscribio.trim()} (no pude resolver la carpeta de \`${sinVer}\`)`); continue; }
    if (!fija && !trabajo && (lectura.demasiadas || lectura.sinResolver.length)) { ilegibles.push(`${comoSeEscribio.trim()} (no sé en qué carpeta corre)`); continue; }
    if (trabajo) dirs = dirs.map((d) => resolveTarget(trabajo, d, process.platform, { homeVariable: true }));
    // el lector de palabras corta en una comilla que abre en medio de una palabra (`--source='x'`, `:!'a "'`), y bash
    // no: lo que lee ya no es lo que corre git, y una opción puede quedar adentro de una ruta (T-1325)
    // (desde la orden de git: una comilla del prefijo de ambiente o de una opción, `LANG="C"`, `-c k="v"`, no toca las rutas)
    const desdeLaOrden = delTramo.search(new RegExp(`(?:^|\\s)${sub}(?=\\s|$)`));
    if (sub !== 'apply' && sub !== 'am' && comillaEnMedio(desdeLaOrden < 0 ? delTramo : delTramo.slice(desdeLaOrden))) {
      ilegibles.push(`${comoSeEscribio.trim()} (una comilla en medio de una palabra)`);
      continue;
    }
    const args = w.slice(i + 1);
    for (const dir of [...new Set(dirs)]) {
      // checkout, restore y am en una carpeta sin repo no escriben nada ahí, si el comando corre en otra que sí es un
      // repo (T-1752). apply sí: fuera de un repo hace lo mismo que patch
      if (sub !== 'apply' && gitSinRepoEn(dir, dirs, cmd, repoDeOtroLado, tramo)) continue;
      const r = sub === 'apply' || sub === 'am' ? archivosDeParche(sub, args, dir, cmd, comoSeEscribio, lectura.carpetas) : archivosDeReponer(sub, args, dir, comoSeEscribio);
      // con `--work-tree` el contenido del commit va a otra copia: ahí no es volver a su base
      const base = new Set(!trabajo && Array.isArray(r.aLaBase) ? r.aLaBase : []);
      for (const d of r.destinos) { destinos.add(d); if (!base.has(d)) noBase.add(d); }
      ilegibles.push(...r.ilegibles);
    }
  }
  return { destinos: [...destinos], ilegibles: [...new Set(ilegibles)], aLaBase: [...destinos].filter((d) => !noBase.has(d)) };
}

/**
 * Los git que corre un comando, de a uno: el que va a la vista, el partido en renglones con `\` y el anidado (`bash -c`,
 * `$(…)`, un `-exec`, un heredoc a un shell), que corre también en las carpetas del comando que lo lleva, hasta donde
 * aparece. `w` son sus palabras, sin el comentario del final (`git push # x` no empuja `x`), el `env` de delante, las
 * redirecciones ni el `)` que cierra un grupo; la vacía de `-C ""` queda: git la toma como «acá». `w[i]` es el
 * subcomando `sub`, uno de `subs` o uno que no se ve (`git $x`); `dirs`, dónde corre con su `-C` (`fija`, si es una ruta
 * entera; `sinVer`, el que no se resuelve); `repos`, sus `--work-tree` y `--git-dir`. `split(texto, sinHeredocs)` da las
 * lecturas del texto: `[[tramos, el texto donde se buscan]]`.
 */
function* gitCalls(cmd, sesion, subs, split = (texto, leido) => [[partes().tramos(texto), leido]]) {
  const { expandirRuta, palabras, REDIRECCION, nombreDeComando, pelarEnv, posicionesFueraDeComillas, resolveTarget, sinCierreDeGrupo, sinPalabrasDelShell, quitarCuerposDeHeredoc, comandosAnidados, comandosPorOtroPrograma } = partes();
  const plano = String(cmd).replace(/\\\r?\n/g, ' ');
  const externo = quitarCuerposDeHeredoc(String(cmd));
  for (const texto of new Set([String(cmd), plano, ...comandosAnidados(String(cmd)).slice(1), ...comandosPorOtroPrograma(String(cmd), sesion)])) {
    const dondeAparece = texto !== String(cmd) && texto !== plano ? externo.indexOf(String(texto)) : null;
    // cada lectura busca sus tramos en el texto desde el principio
    for (const [lista, leido] of split(texto, quitarCuerposDeHeredoc(String(texto)))) {
      let cursor = 0;
      for (const tramo of lista) {
        const p = leido.indexOf(tramo, cursor);
        const fin = p < 0 ? Infinity : p + tramo.length;
        if (p >= 0) cursor = fin;
        const enTramo = posicionesFueraDeComillas(String(tramo));
        let corte = String(tramo).length;
        if (typeof enTramo.esComentario === 'function') for (let k = 0; k < corte; k++) if (enTramo.esComentario(k)) corte = k;
        const delTramo = String(tramo).slice(0, corte);
        const w = palabras(sinPalabrasDelShell(pelarEnv(delTramo).resto.replace(REDIRECCION, ' '))).map(sinCierreDeGrupo)
          .map((x) => x.split(AMPERSAND).join('&')).filter((x, k, a) => x !== '' || a[k - 1] === '-C');
        if (nombreDeComando(w[0]) !== 'git') continue;
        const conC = [];
        const repos = [];
        let i = 1;
        while (i < w.length && /^-/.test(w[i])) {
          const pegada = /^-C(.+)$/.exec(w[i]);
          if ((w[i] === '-C' && w[i + 1] !== undefined) || pegada) { conC.push(pegada ? pegada[1] : w[i + 1]); i += pegada ? 1 : 2; continue; }
          // (`--git-dir="$X"` llega partido en `--git-dir=` y el valor: el `=` vacío toma la palabra que sigue)
          const repoPor = /^--(work-tree|git-dir)(?:=(.*))?$/.exec(w[i]);
          if (repoPor) {
            const valor = repoPor[2] || w[i + 1];
            if (valor !== undefined) repos.push([repoPor[1], valor]);
            i += repoPor[2] ? 1 : 2; continue;
          }
          // las opciones de git que llevan su valor en la palabra que sigue; `-c user.name="AB"` llega partido en
          // `user.name=` y el valor, que también es de la opción
          if (w[i] === '-c' && /=$/.test(w[i + 1] || '') && w[i + 2] !== undefined && !subs.has(w[i + 2])) { i += 3; continue; }
          i += /^(?:-c|--namespace|--super-prefix|--attr-source|--config-env|--exec-path)$/.test(w[i]) ? 2 : 1;
        }
        const sub = w[i];
        if (!subs.has(sub) && !/^[$`]/.test(sub || '')) continue;
        const lectura = unirCarpetas(carpetasDelGit(texto, sesion, fin), dondeAparece === null ? null : carpetasDelGit(String(cmd), sesion, dondeAparece < 0 ? Infinity : dondeAparece));
        let dirs = lectura.carpetas;
        let fija = false;
        let sinVer = null;
        for (const crudo of conC) {
          const ruta = expandirRuta(texto, crudo);
          if (ruta.sinResolver.length) { sinVer = `git -C ${crudo}`; continue; }
          dirs = dirs.map((d) => resolveTarget(ruta.valor, d, process.platform, { homeVariable: true }));
          fija = fija || path.isAbsolute(String(ruta.valor));
        }
        yield { texto, tramo, delTramo, w, i, sub, dirs, fija, sinVer, repos, lectura };
      }
    }
  }
}

/**
 * Las lecturas de un texto que corta también en un `&` suelto (lo que va de fondo es otro comando, como después de un
 * `;`): el corte en todo `&`, y si da otra cosa, el que deja entero un `&` entre comillas (`"docs/a&b.md"`: el corte en
 * todo `&` recortaba la ruta y el archivo real no se juzgaba). Con las dos, una comilla mal leída (dentro de comillas
 * invertidas, por ejemplo) no puede esconder un comando: el corte de siempre lo sigue viendo. La que respeta comillas lee
 * también el `&` escapado con barra fuera de comillas (`a\&b.md`) como parte de la palabra: se marca con dos letras que
 * no corta nadie, del mismo largo, y vuelve a ser `&` en cada palabra.
 */
function splitWithBackground(texto, leido) {
  const { posicionesFueraDeComillas, tramos } = partes();
  const deFondo = (x) => {
    const fueraDeComillas = posicionesFueraDeComillas(String(x));
    const piezas = [];
    let desde = 0;
    for (const m of String(x).matchAll(/(?<![&>|])&(?![&>])/g)) {
      if (!fueraDeComillas(m.index)) continue;
      piezas.push(x.slice(desde, m.index));
      desde = m.index + 1;
    }
    piezas.push(x.slice(desde));
    return piezas;
  };
  const enTodoAmpersand = tramos(texto).flatMap((x) => x.split(/(?<![&>|])&(?![&>])/));
  const conComillas = tramos(conAmpersandEscapado(texto)).flatMap(deFondo);
  return JSON.stringify(conComillas) === JSON.stringify(enTodoAmpersand) ? [[enTodoAmpersand, leido]]
    : [[enTodoAmpersand, leido], [conComillas, conAmpersandEscapado(leido)]];
}

// lo que reemplaza un `\&` (dos letras: el texto queda del mismo largo) mientras se parten los tramos y las palabras
const AMPERSAND = '\u0002\u0001';

/**
 * El texto con cada `&` escapado con barra fuera de comillas (`a\&b.md`, `a\\\&b`) cambiado por `AMPERSAND`: el shell
 * lo lee como una letra de la palabra, no como un corte. Entre comillas la barra es literal y no se toca; con la barra
 * escapada (`a\\&`) el `&` sí corta.
 */
function conAmpersandEscapado(texto) {
  const s = String(texto);
  if (!s.includes('\\&')) return s;
  const fuera = partes().posicionesFueraDeComillas(s);
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '&' && fuera(i)) { out += AMPERSAND; i++; continue; }
    // una barra fuera de comillas escapa la letra que sigue: se copian las dos (`\\` no deja escapado al `&` de después)
    if (s[i] === '\\' && fuera(i) && i + 1 < s.length) { out += s[i] + s[i + 1]; i++; continue; }
    out += s[i];
  }
  return out;
}

// las de siempre, escritas enteras: lo que se reconoce si el git instalado no dice sus opciones
const CON_VALOR_APARTE = new Set(['--exclude', '--include', '--whitespace', '--build-fake-ancestor', '--patch-format', '--quoted-cr', '--empty']);
// las opciones largas que dice el git instalado, por subcomando (una vez por proceso); null si no las dice
const OPCIONES_DEL_GIT = new Map();

/** Las opciones largas de `git <sub>` según el git instalado (`--git-completion-helper-all`), o null. `am` pide un repo. */
function opcionesDelGit(sub, dir) {
  if (OPCIONES_DEL_GIT.has(sub)) return OPCIONES_DEL_GIT.get(sub);
  let lista = null;
  try {
    const r = spawnGit(dir, [sub, '--git-completion-helper-all'], { timeout: 5000 });
    const dichas = String(r.stdout || '').split(/\s+/).filter((w) => /^--[A-Za-z0-9][\w-]*=?$/.test(w));
    if (r.status === 0 && dichas.length) lista = dichas;
  } catch (_) { /* sin git: queda la lista de siempre */ }
  // sólo se guarda la que contestó: otra carpeta (un repo) puede contestar la de `am`
  if (lista) OPCIONES_DEL_GIT.set(sub, lista);
  return lista;
}

/**
 * ¿La palabra `x` es una opción de `git <sub>` con el valor en la palabra siguiente? Escrita entera o abreviada, como la
 * acepta git: el comienzo de una sola de las opciones que dice el git instalado (que trae las `--no-…`). Una abreviatura
 * ambigua git la rechaza y no corre: no se toma como opción, y su valor se sigue leyendo como un parche. Si el git no dice
 * sus opciones, sólo las de siempre escritas enteras. `dir`: la carpeta donde corre el git.
 */
function llevaValorAparte(sub, x, dir) {
  if (!/^--[^=]+$/.test(x)) return false;
  const todas = opcionesDelGit(sub, dir);
  if (!todas) return CON_VALOR_APARTE.has(x);
  const exacta = todas.find((o) => o.replace(/=$/, '') === x);
  const candidatas = todas.filter((o) => o.startsWith(x));
  const opcion = exacta || (candidatas.length === 1 ? candidatas[0] : null);
  return Boolean(opcion && opcion.endsWith('='));
}

/**
 * Lo que escribe `git apply|am <args>` en la copia `dir` (ver `escriturasDeGit`). `carpetasDelShell`: las carpetas donde
 * corre el comando antes de `-C`, de donde el shell abre un `< parche`.
 */
function archivosDeParche(sub, args, dir, cmd, tramo, carpetasDelShell = []) {
  const { expandirRuta, resolveTarget } = partes();
  const ilegibles = [];
  const tiene = (re) => args.some((x) => re.test(x));
  if (sub === 'apply') {
    if (tiene(/^--cached$/) && !tiene(/^--index$/)) return { destinos: [], ilegibles };
    if (tiene(/^--(?:check|stat|numstat|summary)$/) && !tiene(/^--apply$/)) return { destinos: [], ilegibles };
  } else {
    if (tiene(/^--(?:quit|show-current-patch(?:=.*)?)$/)) return { destinos: [], ilegibles };
    if (tiene(/^(?:--abort|--skip|--continue|--resolved|-r|--retry|--allow-empty)$/)) {
      return { destinos: [], ilegibles: [`${tramo.trim()} (sigue un parche a medias: no sé qué archivos escribe)`] };
    }
  }
  // `--directory` (git acepta cualquier abreviatura única; repetida, vale la última) y `-p`
  const OPCION = /^--d(?:i(?:r(?:e(?:c(?:t(?:o(?:r(?:y)?)?)?)?)?)?)?)?(?:=|$)/;
  let directorio = null;
  let strip = 1;
  const parches = [];
  // las opciones con el valor en la palabra siguiente (`--exclude b.txt`): ese valor no es un parche
  // (también abreviadas, como las acepta git)
  for (let k = 0; k < args.length; k++) {
    const x = args[k];
    if (OPCION.test(x)) { directorio = x.includes('=') ? x.slice(x.indexOf('=') + 1) : (args[++k] || ''); continue; }
    if (x === '-C' || llevaValorAparte(sub, x, dir)) { k++; continue; }
    const p = /^-p(\d*)$/.exec(x);
    if (p) { strip = Number(p[1] || args[++k]) || 0; continue; }
    if (x === '-') { parches.push('-'); continue; }
    if (x.startsWith('-') || x.startsWith('<')) continue;
    parches.push(x);
  }
  const textos = [];
  const heredoc = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/.exec(tramo);
  if (heredoc) {
    const cuerpos = [...String(cmd).matchAll(new RegExp(`<<-?[ \\t]*(['"]?)${heredoc[2]}\\1[^\\n]*\\n([\\s\\S]*?)\\n[ \\t]*${heredoc[2]}[ \\t]*(?=\\n|$)`, 'g'))];
    if (cuerpos.length) textos.push(...cuerpos.map((x) => x[2])); else ilegibles.push(`${tramo.trim()} (no encontré el final del texto del parche)`);
  }
  const entrada = /(?<!<)<(?!<)\s*([^\s<>;&|]+)/.exec(tramo);
  const deArchivo = parches.filter((x) => x !== '' && x !== '-' && !(heredoc && x === heredoc[2]));
  if (entrada) deArchivo.push(entrada[1]);
  if (!heredoc && !entrada && (deArchivo.length === 0 || parches.includes('-'))) {
    ilegibles.push(`${tramo.trim()} (un parche por la entrada estándar no se puede mirar antes)`);
  }
  // el parche de un argumento lo abre git, desde su carpeta (la de `-C`); el de `< archivo` lo abre el shell, desde la suya
  const leer = (p, desde) => {
    const ex = expandirRuta(cmd, p);
    if (ex.sinResolver.length) { ilegibles.push(`${tramo.trim()} (no pude resolver la ruta del parche ${p})`); return; }
    for (const d of desde) {
      try { textos.push(fs.readFileSync(resolveTarget(ex.valor, d, process.platform, { homeVariable: true }), 'utf8')); } catch (e) { ilegibles.push(`${tramo.trim()} (no se pudo leer el parche ${p}: ${e.code || e.message})`); }
    }
  };
  for (const p of deArchivo.filter((x) => !(entrada && x === entrada[1]))) leer(p, [dir]);
  if (entrada) leer(entrada[1], carpetasDelShell.length ? carpetasDelShell : [dir]);
  // la raíz de la copia, aunque git no conteste: si no, las rutas del parche se armarían desde una subcarpeta
  const raiz = raizDeTrabajo(dir) || raizDelRepo(dir) || path.resolve(dir);
  const destinos = [];
  for (const t of textos) {
    // (git acepta la opción abreviada mientras no sea ambigua: `--rec` ya es `--recount`)
    const rutas = rutasDeParche(t, strip, { recount: sub === 'apply' && tiene(/^--rec(?:o(?:u(?:n(?:t)?)?)?)?$/) });
    if (!rutas.length) { ilegibles.push(`${tramo.trim()} (un parche sin cabeceras que digan qué archivos cambia)`); continue; }
    // una ruta absoluta (`apply --unsafe-paths -p0`) es ese archivo, no uno adentro de la copia
    for (const r of rutas) destinos.push(path.isAbsolute(r) ? path.resolve(r) : path.join(raiz, directorio ? path.join(directorio, r) : r));
  }
  return { destinos, ilegibles };
}

/** Lo que escribe `git checkout|restore <args>` en la copia `dir` (ver `escriturasDeGit`). */
function archivosDeReponer(sub, args, dir, tramo) {
  const { resolveTarget } = partes();
  const corte = args.indexOf('--');
  const antes = corte < 0 ? args : args.slice(0, corte);
  const despues = corte < 0 ? [] : args.slice(corte + 1);
  if (antes.some((x) => /^--pathspec-from-file(?:=|$)/.test(x))) return { destinos: [], ilegibles: [`${tramo.trim()} (lee las rutas de un archivo)`] };
  // `git checkout $(git rev-parse HEAD)` sin `--` es cambiar de rama, como lo lee main: la sustitución llega partida en
  // palabras que no son rutas. Una ruta armada así después de `--`, o en un restore, no se puede ver
  const armada = (x) => /\$\(|`/.test(x);
  if (sub === 'checkout' && corte < 0 && antes.some(armada)) return { destinos: [], ilegibles: [] };
  if (despues.some(armada) || (sub === 'restore' && antes.some(armada))) return { destinos: [], ilegibles: [`${tramo.trim()} (una ruta que arma el shell)`] };
  const posicionales = [];
  let fuente = null;
  let staged = false;
  let trabajo = false;
  for (let k = 0; k < antes.length; k++) {
    const x = antes[k];
    if (sub === 'checkout' && /^(?:-b|-B|--orphan|--detach)$/.test(x)) return { destinos: [], ilegibles: [] };
    if (sub === 'restore') {
      const s = /^(?:--source=(.+)|-s(.+))$/.exec(x);
      if (s) { fuente = s[1] || s[2]; continue; }
      if (x === '--source' || x === '-s') { fuente = antes[++k] || null; continue; }
      if (x === '--staged' || x === '-S') { staged = true; continue; }
      if (x === '--worktree' || x === '-W') { trabajo = true; continue; }
      if (/^-[A-Za-z]*S/.test(x) && !x.startsWith('--')) staged = true;
      if (/^-[A-Za-z]*W/.test(x) && !x.startsWith('--')) trabajo = true;
    }
    if (x.startsWith('-')) continue;
    posicionales.push(x);
  }
  if (sub === 'restore') {
    if (staged && !trabajo) return { destinos: [], ilegibles: [] };
    if (staged && trabajo && !fuente) fuente = 'HEAD';
    const rutas = [...posicionales, ...despues];
    return rutas.length ? archivosQueRepone(dir, fuente, rutas, tramo) : { destinos: [], ilegibles: [] };
  }
  // checkout: con `--`, lo de antes es la fuente; sin `--`, la primera palabra es la fuente si no es una ruta que existe
  let rutas = despues;
  if (corte >= 0) fuente = posicionales[0] || null;
  else {
    const existe = (x) => { try { return fs.existsSync(resolveTarget(x, dir, process.platform, { homeVariable: true })); } catch (_) { return false; } };
    // una palabra sola que no existe es una rama si git la conoce como tal; si no, es un archivo borrado que se repone
    // (también la que sólo existe en un remoto: `git checkout feature` crea la local desde `origin/feature`)
    const esRama = (x) => {
      // un comodín es una ruta para git (`git checkout '*.js'` repone lo que casa), y en el patrón de abajo casaría con
      // cualquier rama
      if (/[*?[\\]/.test(x)) return false;
      if (spawnGit(dir, ['rev-parse', '--verify', '-q', '--end-of-options', `${x}^{commit}`], { timeout: 5000 }).status === 0) return true;
      const remota = spawnGit(dir, ['for-each-ref', '--count=1', '--format=%(refname)', `refs/remotes/*/${x}`], { timeout: 5000 });
      return remota.status === 0 && String(remota.stdout).trim() !== '';
    };
    if (!posicionales.length) return { destinos: [], ilegibles: [] };
    if (posicionales.length === 1) {
      if (!existe(posicionales[0]) && esRama(posicionales[0])) return { destinos: [], ilegibles: [] };      // cambiar de rama
      rutas = posicionales;
    } else if (existe(posicionales[0])) rutas = posicionales;
    else { fuente = posicionales[0]; rutas = posicionales.slice(1); }
  }
  // `git checkout <fuente> -- <rutas>` no borra lo que la fuente no tiene (`restore --source` sí): eso no se escribe
  return rutas.length ? archivosQueRepone(dir, fuente, rutas, tramo, { sinLoQueFalta: true }) : { destinos: [], ilegibles: [] };
}

/**
 * Si el texto tiene una comilla que abre pegada a lo anterior de su palabra (`a'b'`, `--source="x"`) o que cierra pegada
 * a lo que sigue (`'src/a'.js`), fuera de otras comillas y sin barra delante. Una palabra entera entre comillas
 * (`'src/a.js'`) no cuenta.
 */
function comillaEnMedio(texto) {
  let modo = '';
  // la comilla que cierra con más palabra detrás: bash junta los pedazos (`'command-vars'.js` es `command-vars.js`)
  const cierraEnMedio = (k) => k + 1 < texto.length && !/[\s;&|()<>]/.test(texto[k + 1]);
  for (let k = 0; k < texto.length; k++) {
    const ch = texto[k];
    if (modo === "'") { if (ch === "'") { if (cierraEnMedio(k)) return true; modo = ''; } continue; }
    if (ch === '\\') { k++; continue; }
    if (modo === '"') { if (ch === '"') { if (cierraEnMedio(k)) return true; modo = ''; } continue; }
    if (ch === "'" || ch === '"') {
      if (k > 0 && !/[\s;&|()<>]/.test(texto[k - 1])) return true;
      modo = ch;
    }
  }
  return false;
}

/** El mensaje del camino corto con lista cuando no se puede ver qué escribe un comando de git. */
function mensajeGitSinVer(ilegibles, via) {
  return [
    '⛔ camino corto — NO PUEDO VER QUÉ ESCRIBE GIT',
    `  (detectado en ${via})`,
    ...ilegibles.slice(0, 5).map((x) => `  · ${String(x).slice(0, 200)}`),
    '  Sin los archivos que escribe no sé si están en la lista de este camino corto, así que frena.',
    '  Para seguir: pasale a git el parche en un archivo, con la carpeta escrita entera y sin variables.',
  ].join('\n') + '\n';
}

/**
 * Para el freno de escrituras de Bash: lo que escriben `git apply|am|checkout|restore` en la copia donde corren
 * (`escriturasDeGit`), sin mirar si el comando no los nombra. Nunca lanza: una falla de la lectura queda en
 * `registrarFalla` y cuenta como ilegible.
 */
function escriturasDeGitParaElFreno(cmd, sesion, registrarFalla) {
  if (!/\bgit\b/.test(cmd) || !/\b(?:apply|am|checkout|restore)\b/.test(cmd)) return { destinos: [], ilegibles: [] };
  try { return escriturasDeGit(cmd, sesion); } catch (e) {
    registrarFalla(e);
    return { destinos: [], ilegibles: [`${String(cmd).slice(0, 120)} (falló la lectura de lo que escribe git: ${e.message})`] };
  }
}

/**
 * Lo que git escribe y no se puede ver antes (un parche por la entrada estándar, una carpeta sin resolver): sin carril
 * se juzga como un destino armado; con lista frena, porque no se sabe si está en ella; con un carril sin lista pasa y no
 * suma al cupo, igual que un destino armado que no se lee. El freno que corresponde (`{ block }`) o null.
 */
function frenoDeGitIlegible({ deGit, io, cwd, sessionId, stateDir, installedRoots, via, conLista, registrarFalla }) {
  if (!deGit.ilegibles.length) return null;
  const r = io.evaluate({ filePath: path.join(cwd, 'destino-armado.js'), sessionId, cwd, stateDir, installedRoots,
    via: `${via} (git escribe archivos que no se pueden ver antes: ${deGit.ilegibles.map((x) => String(x).slice(0, 60)).join(', ')})` });
  if (r.verdict.action === 'block' && (r.verdict.kind === 'no-lane' || r.verdict.kind === 'ejecucion-perdida')) return { block: r.message + '\n' };
  if (!conLista) return null;
  try { io.appendLog(stateDir, 'gates.log', sessionId, { name: 'story-gate', status: 'blocked', kind: 'adhoc-path-unresolved', file: null, via, reason: deGit.ilegibles[0] }); } catch (e) { registrarFalla(e); }
  return { block: mensajeGitSinVer(deGit.ilegibles, via) };
}

// las dos de volver a la base viven acá, con el lector de git que usan (el despachador del freno tiene un tope de letras)
/**
 * ¿`cmd` es sólo `git [-C <carpeta>] restore|checkout` con opciones de una lista cerrada (T-1294)? Lo que el freno lee
 * como fuente tiene que ser la que usa git: una opción abreviada (`--sourc=`, `--so`), pegada (`-WsHEAD~1`), repetida o
 * expandida por el shell (llaves, comodines, `~`) podría darle otra. Ante la duda, no es simple.
 */
function formaSimpleDeReponer(cmd) {
  const texto = String(cmd).trim();
  // sin comillas: una que abre en medio de una palabra la parte distinto que bash
  if (/[;&|$`<>()\\\n{}*?[\]"']/.test(texto)) return false;
  const w = texto.split(/ +/);
  let i = 0;
  if (w[i++] !== 'git') return false;
  if (w[i] === '-C') i += 2;
  const sub = w[i++];
  if (sub !== 'restore' && sub !== 'checkout') return false;
  let fuentes = 0;
  let corte = false;
  for (; i < w.length; i++) {
    const x = w[i];
    // `~` lo expande el shell; `:` abre la magia de rutas de git
    if (!x || x.startsWith('~') || x.startsWith(':')) return false;
    if (corte || !x.startsWith('-')) continue;
    if (x === '--') { corte = true; continue; }
    if (sub === 'restore' && (x === '--staged' || x === '-S' || x === '--worktree' || x === '-W')) continue;
    if (sub === 'restore' && (x === '--source' || x === '-s')) { fuentes++; i++; if (!w[i] || w[i].startsWith('-')) return false; continue; }
    if (sub === 'restore' && /^--source=[^-]/.test(x)) { fuentes++; continue; }
    return false;
  }
  return fuentes <= 1;
}

/**
 * Lo que se le suma al freno de «fuera de la lista» cuando el comando lleva, entre otros, un `git restore|checkout` en
 * la forma simple que, corrido solo desde la carpeta de la sesión, devuelve este archivo a la base en la copia propia
 * (`git restore -- x && git status`): esa salida existe (T-1294) y sin decirlo la sesión cerraba el carril y pedía otra
 * firma (T-1342). El tramo se juzga aislado, con la misma regla y la misma medida que lo dejarían pasar: si el tramo solo
 * frenaría (otra fuente, opciones, otro índice, lo preparado, otra carpeta), no hay pista. Sólo dice: lo que pasa lo
 * sigue decidiendo `formaSimpleDeReponer`. Vacío si no aplica.
 */
function pistaDeReponerSolo({ r, abs, cmd, formaSimple, baseCwd, registrarFalla }) {
  try {
    if (formaSimple || r.verdict.kind !== 'adhoc-out-of-list') return '';
    const propia = raizDeTrabajo(baseCwd);
    if (!propia || raizDeTrabajo(path.dirname(abs)) !== propia) return '';
    const tramos = String(cmd).split(/&&|\|\||[;|\n&]/).map((t) => t.trim());
    // un `cd` del comando cambia desde dónde se lee el tramo: medido desde la sesión, `git restore .` repondría otro alcance
    if (tramos.some((t) => /^(?:cd|pushd|popd)(?:\s|$)/.test(t))) return '';
    const tramo = tramos
      .find((t) => formaSimpleDeReponer(t) && (escriturasDeGitParaElFreno(t, baseCwd, registrarFalla).aLaBase || []).includes(abs));
    if (!tramo) return '';
    return `  Si sólo querés devolverlo al último commit, corré \`${tramo}\` solo, sin otros comandos en la misma línea:\n` +
      '  el camino corto deja volver a la base un archivo de tu copia aunque no esté en la lista, sin otra firma.\n';
  } catch (e) { registrarFalla(e); return ''; }
}

module.exports = { gitSinRepoEn, repoDeOtroLadoEn, formaSimpleDeReponer, pistaDeReponerSolo, raizDeTrabajo, versionadoEnElArbolPropio, versionadoSinMemo, loteDelArbol, lotePropios, archivosDeMergeFile, gitCalls, raizDelRepo, rutasDeParche, llevaValorAparte, escriturasDeGit, escriturasDeGitParaElFreno, frenoDeGitIlegible, mensajeGitSinVer };
