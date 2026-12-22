'use strict';
// La prueba de shell revisada (T-728, T-730): correr `bash scripts/tests/x.test.sh` con los mismos bytes que main no
// es escribir lo que sus renglones nombran. Vive aparte para que bash-gate-records.js quede debajo del tope de tamaño.
// Sus renglones no se miran como comandos porque escriben en la casa que la prueba arma (`HOME=$(mktemp -d)`) o
// nombran como texto lo que prueban. Vale sólo si el comando no hace otra cosa que correrla y leer su salida
// (`pruebasQueSoloCorre`). Los guiones que ella corre se siguen mirando. Límite conocido: lo que la prueba lee de otro
// archivo de la copia cambiado antes (un parche de ejemplo que aplica) no se compara con main. Una prueba cambiada se
// lee igual, y un guion de main que no es una prueba también: la firma de una copia (`run-base-controls.sh`) escribe
// una constancia y la escribe sólo el instalado.
// También: los guiones de shell del disco que corre un comando y sus renglones que lanzan otro guion, para el freno de
// historias (T-940), que deja afuera la prueba revisada por la misma regla.
const fs = require('fs');
const path = require('path');
const { igualAMainDelArbolPropio, palabras } = require('./bash-gate-words.js');
const { comandosAnidados, guionesDeShellEnDisco, tuberiasDelRenglon } = require('./bash-gate-commands.js');
const { tramos } = require('./bash-gate-targets.js');
const { citarParaElShell, resolveTarget } = require('./bash-gate-expansions.js');

// una prueba de shell, por su nombre (`x.test.sh`): la que tiene los bytes de main no se lee renglón por renglón
const PRUEBA_DE_SHELL = /\.test\.sh$/i;
// lo que puede acompañar a la prueba en el mismo comando: leer su salida, nada que cambie archivos
const LEEN_LA_SALIDA = new Set(['echo', 'printf', 'tail', 'head', 'cat', 'wc', 'grep', 'true', ':']);

// el destino que empieza con una variable de la consola (`> "$CLAUDE_JOB_DIR/tmp/x.log"`, T-1156): con su valor, si está
// puesta y es una ruta absoluta sin blancos ni comodines. El comando no la puede cambiar antes (una asignación ya no es
// «sólo correr la prueba») y la consola la hereda del mismo lugar que este freno. Sin valor, o con otra forma (llaves,
// un recorte, comillas a medias), queda como estaba y no se exime. Las que mueve la consola misma (`$PWD`, `$OLDPWD`,
// `$_`) tampoco: su valor en el freno puede no ser el de la consola. Una prueba que no es la de main sigue sin eximirse:
// esto sólo deja escribir su salida en otra carpeta
function destinoConVariable(destino) {
  const m = /^("?)\$([A-Za-z_]\w*)(\/[^\s'"$*?~[\]\\]*)?\1$/.exec(destino);
  if (!m || ['PWD', 'OLDPWD', '_'].includes(m[2])) return destino;
  const valor = process.env[m[2]];
  if (!valor || /[\s'"$*?~[\]\\]/.test(valor) || !path.isAbsolute(valor)) return destino;
  return valor + (m[3] || '');
}

/**
 * Las pruebas de shell que corre un comando que sólo corre pruebas y lee su salida
 * (`bash scripts/tests/x.test.sh > /tmp/x.txt 2>&1; echo "rc=$?"; tail -3 /tmp/x.txt`): sus rutas reales. null si el
 * comando hace cualquier otra cosa: cambiar de carpeta (`cd`, un subshell), cambiar un archivo antes de correrla
 * (`sed -i`, `git switch`), una variable delante (`TEST_HOME=… bash`), opciones del shell, `source`, una sustitución,
 * un heredoc, una entrada, o escribir con `>` dentro de la copia de la prueba. Así los bytes que se comparan con main
 * son los que corren, desde la carpeta que el freno mira. Lo dudoso no cuenta: frena de más, nunca de menos.
 */
function pruebasQueSoloCorre(cmd, cwd, sesion = cwd) {
  const s = String(cmd || '');
  if (!s.trim() || /[\n\r`\\(){}<]|\$\(/.test(s)) return null;
  const partes = tuberiasDelRenglon(s).flat().map((t) => t.trim()).filter(Boolean);
  const pruebas = [];
  const destinos = [];
  // las variables de los destinos
  const variables = new Set();
  let printfConOpcion = false;
  for (const tramo of partes) {
    let resto = tramo;
    // el destino es la palabra entera hasta un blanco o un separador; con comillas (`'/'ruta`, `"/a"b`) el shell la
    // arma de otro modo que el que se lee acá: no se exime
    for (const m of tramo.matchAll(/(\d*)(&?>[>|]?)(&?)[ \t]*([^\s;&|<>]+)?/g)) {
      resto = resto.replace(m[0], ' ');
      if (m[3] && /^\d+$/.test(m[4] || '')) continue;
      const destino = destinoConVariable(String(m[4] || ''));
      if (!destino || m[3] || /['"$*?~[\]]/.test(destino) || !path.isAbsolute(destino)) return null;
      const v = /^"?\$([A-Za-z_]\w*)/.exec(String(m[4] || ''));
      if (v) variables.add(v[1]);
      destinos.push(destino);
    }
    const w = palabras(resto).filter((x) => x !== '');
    if (!w.length) return null;
    // `printf -v VAR …` cambia una variable en la consola: el destino ya no es el valor que lee el freno
    if (w[0] === 'printf' && w.slice(1).some((x) => x.startsWith('-'))) printfConOpcion = true;
    if (LEEN_LA_SALIDA.has(w[0])) continue;
    // el tramo que corre la prueba, sin comillas: `registro.test.sh""2` corre otro archivo que el que se compara
    if (/['"]/.test(resto)) return null;
    if (!['bash', 'sh'].includes(w[0]) || !w[1] || w[1].startsWith('-') || /[$*?~[\]]/.test(w[1])) return null;
    if (!PRUEBA_DE_SHELL.test(path.basename(w[1]))) return null;
    // desde la carpeta del comando y desde la de la sesión tiene que ser el mismo archivo
    let real;
    try { real = fs.realpathSync.native(path.resolve(cwd, w[1])); } catch (_) { return null; }
    try { if (fs.realpathSync.native(path.resolve(sesion || cwd, w[1])) !== real) return null; } catch (_) { return null; }
    pruebas.push(real);
  }
  // con un destino en una variable, nada en el comando la puede cambiar: de lo que puede acompañar a la prueba, sólo
  // `printf -v VAR …` asigna (las llaves de `${V:=x}` ya no pasan). Si no, el valor de la consola puede no ser el que
  // leyó el freno. Leerla (`tail $V/x.log`) no la cambia
  if (variables.size && printfConOpcion) return null;
  // un `>` dentro de la copia de una prueba puede cambiarla, o cambiar lo que ella lee, antes de que corra. Se compara
  // por archivo (dispositivo e inodo), no por la ruta escrita: un enlace o otro nombre del mismo disco
  // (`/System/Volumes/Data/…` en Mac) llegan al mismo lugar. Un destino que es un enlace, o un archivo con más de un
  // nombre (un enlace duro puede ser la prueba misma), no se exime
  const mismo = (a, b) => Boolean(a && b && a.dev === b.dev && a.ino === b.ino);
  const st = (p) => { try { return fs.statSync(p); } catch (_) { return null; } };
  for (const destino of destinos) {
    if (destino === '/dev/null') continue;
    let l = null;
    try { l = fs.lstatSync(destino); } catch (_) { /* no existe: lo crea la redirección */ }
    if (l && (l.isSymbolicLink() || l.nlink > 1)) return null;
  }
  for (const prueba of pruebas) {
    let copia = null;
    for (let d = path.dirname(prueba); ; d = path.dirname(d)) {
      if (fs.existsSync(path.join(d, '.git'))) { copia = d; break; }
      if (path.dirname(d) === d) return null;
    }
    const deLaCopia = st(copia);
    if (!deLaCopia) return null;
    for (const destino of destinos) {
      if (destino === '/dev/null') continue;
      // la carpeta real del destino: un enlace del medio (`/tmp/sub` → `<copia>/scripts/tests`) no la esconde
      let carpeta;
      try { carpeta = fs.realpathSync.native(path.dirname(path.resolve(destino))); } catch (_) { return null; }
      for (let d = carpeta; ; d = path.dirname(d)) {
        if (mismo(st(d), deLaCopia)) return null;
        if (path.dirname(d) === d) break;
      }
    }
  }
  return pruebas.length ? new Set(pruebas) : null;
}

/**
 * Para un comando, la pregunta «¿este guion es una prueba revisada?»: una prueba de shell que el comando sólo corre
 * (`pruebasQueSoloCorre`) y con los bytes de main en la misma ruta (`igualAMainDelArbolPropio`).
 */
function pruebaRevisadaDe(cmd, cwd, sesion) {
  const memoMain = { porRuta: new Map() };
  const corridas = pruebasQueSoloCorre(cmd, cwd, sesion);
  return (archivo) => {
    if (!corridas || !PRUEBA_DE_SHELL.test(path.basename(archivo))) return false;
    let real;
    try { real = fs.realpathSync.native(archivo); } catch (_) { return false; }
    return corridas.has(real) && PRUEBA_DE_SHELL.test(path.basename(real)) && igualAMainDelArbolPropio(real, memoMain);
  };
}

// ── El laboratorio de una prueba de shell ───────────────────────────────────────────────────────────────────────
// Una prueba que arma un repo en una carpeta de `mktemp -d` y mergea ahí (`( cd "$LAB/repo" && git merge -q rama )`) no
// le trae nada a un repo real. Juzgado en la carpeta desde la que corre la prueba, donde `rama` no existe, ese merge
// frena con «no pude ver qué constancias trae rama», y una prueba cambiada no se puede correr fuera de la CI.

// lo que mueve la historia, el índice o el árbol del repo donde corre, escrito tal cual: sin opciones de git antes del
// subcomando (`-C`, `-c`, `--git-dir`) ni una variable delante
const INTEGRA = /^git[ \t]+(?:merge|rebase|cherry-pick|revert|reset|read-tree|stash|switch|checkout|branch|update-ref|pull)(?=[ \t]|$)/;
// lo que corre otro programa desde git (`rebase --exec`): ése se sigue mirando
const CORRE_OTRO = /(?:^|[ \t])(?:-x|--exec)(?=[ \t=]|$)/;
// lo que puede hacer que la carpeta del laboratorio sea otro repo, en cualquier renglón: un repo o un árbol puesto con
// una variable o una opción de git, un `.git` que dice `gitdir:`, o un enlace o un montaje
const OTRO_REPO = /\bGIT_(?:DIR|WORK_TREE|COMMON_DIR|OBJECT_DIRECTORY|NAMESPACE)\b|core\.worktree|--work-tree|--git-dir|gitdir|separate-git-dir|(?:^|[;&|({])[ \t]*(?:sudo[ \t]+)?(?:ln|mount)(?=[ \t])/im;
// un grupo que empieza entrando a una subcarpeta del laboratorio: `( cd "$LAB/repo" && …`
const GRUPO_EN_CARPETA = /^([ \t]*\([ \t]*)(cd[ \t]+("?)\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))((?:\/[\w.-]+){1,2})\3[ \t]*&&.*)$/;
// un cambio de carpeta más adentro de la cadena, también adentro de un texto que corre otro shell o con la opción de un
// programa (`env -C`, `sudo -D`): lo que va después ya no corre en el laboratorio
const OTRO_CD = /(?:^|[\s;&|("'])(?:cd|pushd|popd|chdir)(?=[\s;&|)"']|$)|OLDPWD|(?:^|\s)(?:-C|-D|--chdir)(?=[\s=]|$)/;
// el renglón que abre un heredoc, con su marca
const ABRE_HEREDOC = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/;

/**
 * El texto de una prueba de shell (`x.test.sh`) sin los git de `INTEGRA` que corren sólo en su laboratorio, para el
 * freno de las constancias. Corren ahí los que van encadenados con `&&` desde el `cd` que abre un grupo
 * (`( cd "$V/sub" && … && git merge rama; … )`): si el `cd` falla, no corren, y lo de después de un `;` no cuenta. La
 * cadena no puede cambiar otra vez de carpeta (otro `cd`, `pushd`, `popd`, `$OLDPWD`, `env -C`), tampoco adentro de un
 * texto (`bash -c "cd …"`).
 * La carpeta es del laboratorio cuando `$V` se asigna una sola vez en toda la prueba, con `V=$(mktemp -d)`
 * (`carpetaDeMktemp`, la misma regla que el freno usa para lo que se descomprime), no se borra, ni se lee, ni se
 * cambia de otro modo, y ningún renglón que la nombra hace de ella una copia enlazada de otro repo (`git worktree
 * add`). `sub` es obligatoria, tiene a lo sumo dos partes, sin `..`, y la primera no existe en la raíz del disco (en Windows, tampoco en la del bash de Git: `existeEnLaRaiz`): si
 * `$V` quedara vacío (falla `mktemp`, o se asignó en una función o en un subshell), el `cd` va a una carpeta que no
 * existe y no corre nada (`cd ""`, en cambio, no falla). Con cualquier señal de otro repo (`OTRO_REPO`, en la prueba o
 * en el comando que la corre) el texto queda como está. Un grupo partido en renglones con `\` se lee unido, salvo que
 * alguno traiga un comentario o un heredoc; un renglón del cuerpo de un heredoc no abre un grupo. Lo demás del texto
 * no cambia, y lo que no es un git de `INTEGRA` (lo que escribe el grupo, un `git push`) se sigue mirando como siempre.
 * Límite conocido: una copia enlazada armada en otra carpeta y llevada después al laboratorio (`mv`, `cp -R`) no se ve.
 */
// En el bash de Git para Windows `/` no es la raíz del disco sino la carpeta de Git (`/usr`, `/etc`, `/tmp`, `/mingw64`…),
// y cada letra es un disco (`/c` es `C:\`): con `$V` vacío, `cd "$V/usr/local"` entra. Ahí se cuentan también esas, sin
// mirar mayúsculas, como el disco de Windows (T-1112).
const RAIZ_DE_GIT_BASH = new Set(['bin', 'cmd', 'cygdrive', 'dev', 'etc', 'home', 'mnt', 'opt', 'proc', 'tmp', 'usr', 'var',
  'mingw32', 'mingw64', 'clang32', 'clang64', 'clangarm64', 'ucrt64']);
function existeEnLaRaiz(nombre) {
  if (fs.existsSync(path.join(path.parse(process.cwd()).root, nombre))) return true;
  return process.platform === 'win32' && (/^[a-z]$/i.test(nombre) || RAIZ_DE_GIT_BASH.has(nombre.toLowerCase()));
}

function sinIntegracionesDelLaboratorio(archivo, texto, cmd = '') {
  if (typeof texto !== 'string' || !PRUEBA_DE_SHELL.test(path.basename(String(archivo || '')))) return texto;
  if (!texto.includes('mktemp') || OTRO_REPO.test(texto) || OTRO_REPO.test(String(cmd))) return texto;
  const { carpetaDeMktemp } = require('./bash-gate-archives.js');
  const { partesDelCd } = require('./bash-gate-cd-parts.js');
  const fisicas = texto.split('\n');
  // para buscar una copia enlazada, cada renglón con sus continuaciones (`git worktree add \` y la carpeta abajo)
  const unidos = texto.replace(/\\\r?\n/g, ' ').split('\n');
  const delLab = new Map();
  const esDelLab = (v) => {
    if (!delLab.has(v)) {
      const cambiada = new RegExp(`\\b(?:unset|declare|typeset|readonly|printf[ \\t]+-v)[ \\t]+(?:-\\w+[ \\t]+)*${v}\\b|\\$\\{${v}:?[=?]|\\b${v}\\+=`).test(texto)
        || unidos.some((l) => /worktree/i.test(l) && new RegExp(`\\$\\{?${v}\\b`).test(l));
      delLab.set(v, !cambiada && carpetaDeMktemp(texto, `$${v}`) !== null);
    }
    return delLab.get(v);
  };
  const sigue = (l) => /(?:^|[^\\])(?:\\\\)*\\$/.test(l);
  const salida = [];
  let cambio = false;
  let marca = null;
  for (let i = 0; i < fisicas.length; i++) {
    const l = fisicas[i];
    // el cuerpo de un heredoc es texto hasta su marca: pasa tal cual
    if (marca !== null) { salida.push(l); if (l.trim() === marca) marca = null; continue; }
    const abre = ABRE_HEREDOC.exec(l);
    if (abre) { marca = abre[2]; salida.push(l); continue; }
    // el grupo con sus renglones de continuación, si ninguno trae un comentario o un heredoc
    let fin = i;
    while (sigue(fisicas[fin]) && fin + 1 < fisicas.length) fin++;
    const rango = fisicas.slice(i, fin + 1);
    const unido = rango.map((x, k) => (k < rango.length - 1 ? x.slice(0, -1) : x)).join('');
    const m = GRUPO_EN_CARPETA.exec(unido);
    const limpio = m && !rango.some((x) => x.includes('#') || x.includes('<<'));
    const nuevo = limpio ? delLaboratorio(m) : null;
    if (nuevo === null) { salida.push(l); continue; }
    salida.push(nuevo);
    i = fin;
    cambio = true;
  }
  return cambio ? salida.join('\n') : texto;

  // el grupo sin sus git de INTEGRA, o null si no corre sólo en el laboratorio o no tiene ninguno
  function delLaboratorio([, abre, resto, , v1, v2, sub]) {
    const partes = sub.split('/').filter(Boolean);
    if (partes.includes('..') || existeEnLaRaiz(partes[0])) return null;
    const corte = partesDelCd(resto);
    if (!corte) return null;
    const enLaCadena = tramos(corte.antes).map((t) => t.trim());
    if (enLaCadena.slice(1).some((t) => OTRO_CD.test(t))) return null;
    const quitar = enLaCadena.filter((t) => INTEGRA.test(t) && !CORRE_OTRO.test(t));
    if (!quitar.length || !esDelLab(v1 || v2)) return null;
    // cada tramo en su lugar, en orden: el mismo texto en otro tramo (adentro de un `bash -c "…"`) queda como está
    let antes = '';
    let desde = 0;
    for (const t of enLaCadena) {
      const en = corte.antes.indexOf(t, desde);
      if (en < 0) return null;
      antes += corte.antes.slice(desde, en) + (quitar.includes(t) ? 'true' : t);
      desde = en + t.length;
    }
    return `${abre}${antes}${corte.antes.slice(desde)}${corte.despues}`;
  }
}

/**
 * Los guiones de shell que ya están en el disco y el comando corre (`bash g.sh`, `. g.sh`, `./g.sh`), y los que ellos
 * corren, hasta tres niveles: [{ archivo, texto, grande }]. El freno de historias mira sus renglones como comandos de la
 * consola y los guiones de Node o Python que lanzan. La prueba de shell revisada no entra (sus renglones escriben en la
 * casa que ella arma), pero sí los guiones que corre. Los del árbol instalado del arnés no cuentan.
 */
function guionesDeShellQueCorre(cmd, cwd, sesion = cwd, instalados = []) {
  const revisada = pruebaRevisadaDe(cmd, cwd, sesion);
  const out = [];
  let pendientes = [cmd];
  for (let hondo = 0; hondo < 3 && pendientes.length; hondo++) {
    const siguientes = [];
    for (const texto of pendientes) {
      for (const leido of guionesDeShellEnDisco(texto, [...new Set([cwd, sesion])], instalados)) {
        // con sus argumentos y las palabras de sus `for` puestas donde se usan (T-946)
        const g = leido.grande ? leido : { ...leido, texto: conPalabrasDeLosFor(conArgumentos(leido.texto, leido.argv)) };
        if (!revisada(g.archivo)) out.push(g);
        if (!g.grande) siguientes.push(g.texto);
      }
    }
    pendientes = siguientes;
  }
  return out;
}

// una palabra que va tal cual en el renglón: sin espacios, comillas ni nada que el shell lea; un comodín, sí
const PALABRA_LLANA = /^[\w./@%+,:=*?[\]-]+$/;
const comoPalabra = (w) => (PALABRA_LLANA.test(w) ? w : `'${String(w).replace(/'/g, "'\\''")}'`);

// la cabeza de una función: `nombre() {`, `function nombre {` (la llave puede ir en el renglón siguiente)
const CABEZA_DE_FUNCION = /^[ \t]*(?:function[ \t]+[A-Za-z_][\w-]*[ \t]*(?:\(\))?|[A-Za-z_][\w-]*[ \t]*\(\))[ \t]*(?:\{|$)/;

/** Las llaves de un renglón que abren y cierran (sin las de `${…}` ni las de adentro de comillas): + abre, − cierra. */
function saldoDeLlaves(linea) {
  let saldo = 0;
  let q = null;
  const t = String(linea).replace(/\$\{[^}]*\}/g, '');
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '\\' && q === '"') i++; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"') q = c;
    else if (c === '#' && (i === 0 || /\s/.test(t[i - 1]))) break;
    else if (c === '{') saldo++;
    else if (c === '}') saldo--;
  }
  return saldo;
}

/** De cada renglón del texto, si está adentro del cuerpo de una función (la cabeza cuenta como adentro). */
function renglonesDeFunciones(lineas) {
  const adentro = [];
  let hondo = 0;
  let espera = false;
  for (const l of lineas) {
    if (hondo === 0 && !espera && CABEZA_DE_FUNCION.test(l)) {
      hondo = saldoDeLlaves(l);
      espera = hondo <= 0 && !/\}/.test(l);
      if (hondo < 0) hondo = 0;
      adentro.push(true);
      continue;
    }
    if (espera && /^[ \t]*\{/.test(l)) { espera = false; hondo = Math.max(0, saldoDeLlaves(l)); adentro.push(true); continue; }
    espera = false;
    if (hondo > 0) { adentro.push(true); hondo = Math.max(0, hondo + saldoDeLlaves(l)); continue; }
    adentro.push(false);
  }
  return adentro;
}

/**
 * El guion con sus argumentos donde los usa (`"$1"`, `${2}`, `"${1:-x}"`, `"$@"`, `$*`, y el `for f; do` que recorre
 * `"$@"`): `bash g.sh <historia>` con `echo x > "$1"` adentro se mira como `echo x > <historia>`. Uno que no le
 * pasaron queda como estaba, y el cuerpo de una función también: su `$1` es el de quien la llama. Adentro de otras
 * comillas (`"$1/x"`) va sólo una palabra llana. Límite: no sigue un `shift` ni un `set --`.
 */
function conArgumentos(texto, argv) {
  if (!Array.isArray(argv) || !argv.length) return texto;
  const valor = (n) => (n === '@' || n === '*' ? argv : (argv[Number(n) - 1] === undefined ? null : [argv[Number(n) - 1]]));
  const POSICIONAL = String.raw`\$(?:\{([1-9@*])(?::?[-=][^}]*)?\}|([1-9@*]))`;
  const entre = new RegExp(`"${POSICIONAL}"`, 'g');
  const suelto = new RegExp(`${POSICIONAL}(?![0-9])`, 'g');
  const lineas = String(texto).split('\n');
  const enFuncion = renglonesDeFunciones(lineas);
  return lineas.map((l, i) => (enFuncion[i] ? l : l
    .replace(/(^|[\s;&|(])for([ \t]+[A-Za-z_]\w*)[ \t]*(?=;|$)/g, '$1for$2 in "$@"')
    .replace(entre, (m, a, b) => { const v = valor(a || b); return v ? v.map(comoPalabra).join(' ') : m; })
    .replace(suelto, (m, a, b) => { const v = valor(a || b); return v && v.every((w) => PALABRA_LLANA.test(w)) ? v.join(' ') : m; })))
    .join('\n');
}

// la cabeza de un `for` con sus palabras escritas: `for f in specs/*.md; do`
const CABEZA_DE_FOR = /(^|[\s;&|(])for[ \t]+([A-Za-z_]\w*)[ \t]+in[ \t]+([^;\n]*)/g;

/** Dónde termina el cuerpo del `for` que empieza en `desde`: después de su `done`, contando los `do` anidados. */
function finDelFor(texto, desde) {
  const re = /(^|[\s;&|()])(do|done)(?=[\s;&|()]|$)/g;
  re.lastIndex = desde;
  let hondo = 0;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    if (m[2] === 'do') hondo++;
    else if (--hondo <= 0) return m.index + m[0].length;
  }
  return texto.length;
}

/**
 * El guion con las palabras de cada `for` puestas donde usa su variable, adentro de su cuerpo (hasta su `done`): `for
 * f in specs/*.md; do sed -i … "$f"; done` se mira como `sed -i … specs/*.md`. Sólo las palabras escritas: una lista
 * que sale de un comando (`$(ls)`) o de otra variable queda como estaba.
 */
function conPalabrasDeLosFor(texto) {
  let out = String(texto);
  for (const m of [...out.matchAll(CABEZA_DE_FOR)].reverse()) {
    const palabras = m[3].trim();
    if (!palabras || /[$`\\]/.test(palabras)) continue;
    const desde = m.index + m[0].length;
    const hasta = finDelFor(out, desde);
    const v = m[2];
    const usa = new RegExp(`"\\$(?:\\{${v}\\}|${v}(?!\\w))"|\\$(?:\\{${v}\\}|${v}(?!\\w))`, 'g');
    out = out.slice(0, desde) + out.slice(desde, hasta).replace(usa, () => palabras) + out.slice(hasta);
  }
  return out;
}

/**
 * Los renglones de un guion de shell que escriben y nombran una historia, con la carpeta desde donde corren:
 * [{ renglon, carpeta }], `carpeta` null si es la del comando. Después de un `cd` del guion a una carpeta escrita, el
 * renglón corre desde ahí, y cuenta también si escribe un `.md` que no nombra una historia. Un `( … )` y el cuerpo de
 * una función dejan la carpeta como estaba al cerrar: la función corre cuando la llaman, no donde se escribe. Después
 * de un `cd` que no se resuelve, desde la del comando. Los de un `$( … )`, desde la del comando.
 */
function renglonesQueEscriben(texto, cwd, { escribe, nombra }) {
  const out = [];
  const [principal, ...anidados] = comandosAnidados(texto);
  // la carpeta de cada renglón: la del comando hasta un `cd` del guion; null si el `cd` no se resuelve. Un `( … )` y
  // el cuerpo de una función la dejan como estaba al cerrar: la función corre cuando la llaman, no donde se escribe
  let carpeta = cwd;
  const pila = [];
  let funcion = null;
  let esperaLlave = false;
  for (const r of tramos(principal)) {
    let s = r.trim();
    if (!funcion && esperaLlave && s.startsWith('{')) funcion = { carpeta, hondo: 0 };
    esperaLlave = false;
    const cabeza = funcion ? null : CABEZA_DE_FUNCION.exec(s);
    if (cabeza) {
      if (!/\{\s*$/.test(cabeza[0])) { esperaLlave = true; continue; }
      funcion = { carpeta, hondo: 0 };
    }
    if (funcion) {
      funcion.hondo += saldoDeLlaves(s);
      if (cabeza) s = s.slice(cabeza[0].length).trim();
    }
    s = s.replace(/^(?:(?:do|then|else|\{)\s+)+/, '');
    if (s.startsWith('(')) pila.push(carpeta);
    // la salida del `cd` a otro lado (`cd d >/dev/null`) no cambia a dónde va
    const sinSalida = s.replace(/\s+(?:\d*>>?|&>>?)\s*(?:&\d|[^\s;&|()]+)/g, '');
    const cd = /^\(?\s*(?:builtin\s+)?(?:cd|pushd)\s+(?:-[LPe@]+\s+)*(?:--\s+)?(['"]?)([^\s'"$`~;&|()\\]+)\1\s*\)?$/.exec(sinSalida);
    if (cd) carpeta = carpeta === null ? null : resolveTarget(cd[2], carpeta, process.platform, { homeVariable: true });
    else if (/^\(?\s*(?:builtin\s+)?(?:cd|pushd|popd)\b/.test(s)) carpeta = null;
    else if (escribe(r)) {
      const otra = carpeta !== null && carpeta !== cwd;
      if (nombra(r) || (otra && /\.md\b/i.test(r))) out.push({ renglon: r, carpeta: otra ? carpeta : null });
    }
    if (/\)\s*$/.test(s) && pila.length) carpeta = pila.pop();
    if (funcion && funcion.hondo <= 0) { carpeta = funcion.carpeta; funcion = null; }
  }
  for (const r of anidados.flatMap((sub) => tramos(sub))) if (nombra(r) && escribe(r)) out.push({ renglon: r, carpeta: null });
  return out;
}

// el renglón que puede lanzar un guion de Node, Python, Perl o Ruby: por el intérprete o por la extensión
const LANZA_GUION = /(?:^|[\s;&|(`$/])(?:node|nodejs|python[0-9.]*|perl|ruby|bun|deno|tsx|ts-node)(?=[\s;&|)`]|$)|\.(?:[cm]?[jt]s|py|rb|pl)\b/;

/**
 * Los renglones de esos guiones que pueden lanzar otro guion (`node ./w.js`), sin repetir: el freno los mira de a uno,
 * como comandos sueltos. El guion entero tarda de 5 a 30 segundos en una prueba larga; de a uno, menos de medio.
 * Límite: un guion nombrado con una variable que el guion de shell define antes no se resuelve.
 */
function renglonesQueLanzan(guiones) {
  return [...new Set(guiones.filter((g) => !g.grande).flatMap((g) => comandosAnidados(g.texto).flatMap((sub) => tramos(sub))).filter((t) => LANZA_GUION.test(t)))];
}

/**
 * El renglón del aviso para un guion que no se lee entero y nombra una constancia (T-1156). Si es una prueba de shell
 * que el comando sólo corre y que no es la de main, lo dice y da el camino: test-changed.js la corre en una casa vacía.
 * El freno no la deja pasar: una prueba cambiada puede escribir una constancia de verdad, y el freno no la lee entera.
 */
function motivoDelGuionGrande(archivo, cmd, cwd, sesion) {
  const corridas = pruebasQueSoloCorre(cmd, cwd, sesion);
  let real = null;
  try { real = fs.realpathSync.native(archivo); } catch (_) { /* queda el aviso de siempre */ }
  if (!corridas || !real || !corridas.has(real)) return `${archivo} (un guion que no se lee entero y nombra una constancia)`;
  return `${archivo} (una prueba que no es la de main, no se lee entera y nombra una constancia: corréla con `
    + "`node <arnés instalado>/scripts/tools/test-changed.js`, que la corre en una casa vacía)";
}

/**
 * El `cd` a la carpeta del disco donde sigue un renglón del guion, para ponerlo delante: relativo a `desde` (la carpeta
 * del comando, desde donde se resuelven los `cd`) si se escribe sin comillas (con `./` delante si empieza con `-`); si no,
 * entre comillas simples, el que no lleva una comilla. Así una comilla o un espacio en una carpeta de arriba
 * (`/Users/Ana Paz/repo`, `o'b`) no lo deja sin seguir (T-1158). En Windows, con `/`.
 */
function cdDesde(carpeta, desde, platform = process.platform) {
  const win = platform === 'win32';
  const conBarras = (x) => (win ? require('./path-resolver.js').slashPath(String(x), 'win32') : String(x));
  const sinGuion = (x) => (x.startsWith('-') ? `./${x}` : x);
  const relativa = sinGuion(conBarras((win ? path.win32 : path.posix).relative(String(desde), String(carpeta))) || '.');
  const entera = conBarras(carpeta);
  if (/^[\w@%+=:,./-]+$/.test(relativa)) return `cd ${relativa}`;
  const elegida = [relativa, entera].find((x) => !/['\n]/.test(x));
  return elegida ? `cd '${elegida}'` : `cd ${citarParaElShell(entera)}`;
}

// La tabla de los `)` que cierran un grupo, de un comando: se arma una vez por comando y la usan todos sus tramos, y
// `desde` es donde terminó el último tramo encontrado. Armarla, o buscar el tramo desde el principio, en cada tramo
// recorre el comando entero por tramo, y un comando largo con muchos tramos tardaría con el cuadrado de su
// largo (18 s en la CI con `cp a b <<<x;` repetido, contra un tope de 5).
let gruposGuardados = { cmd: null, valor: null };
function gruposDelComando(cmd) {
  const c = String(cmd);
  if (gruposGuardados.cmd === c) return gruposGuardados.valor;
  const s = c.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, (m) => ' '.repeat(m.length));
  const cierraGrupo = [];
  const pila = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === ')') { cierraGrupo[i] = pila.length ? pila.pop() : false; continue; }
    if (s[i] !== '(') continue;
    let j = i - 1;
    while (j >= 0 && (s[j] === ' ' || s[j] === '\t')) j--;
    let k = j;
    while (k >= 0 && /\w/.test(s[k])) k--;
    const delante = j < 0 ? '' : s[j];
    pila.push(j < 0 || (/[;&|\n(!{]/.test(delante) && !(delante === '(' && s[j - 1] === '$'))
      || /^(?:if|then|else|elif|do|while|until|time)$/.test(s.slice(k + 1, j + 1)));
  }
  const valor = { c, s, conCase: /(?:^|[\s;&|(])case\s/.test(s), cierraGrupo, desde: 0 };
  gruposGuardados = { cmd: c, valor };
  return valor;
}

/**
 * Cuántos `)` del final de `tramo` cierran un grupo de `cmd`: el que abre un `(` en el lugar de un comando (al principio,
 * después de `;`, `&`, `|`, `(`, `!`, `{`, un renglón o `if`, `then`, `do`…), no el de `$(`, `<(`, `=(`, una función o un
 * texto entre comillas. Con un `case` en el comando, ninguno: su patrón puede llevar paréntesis.
 */
function cierresDeGrupo(tramo, cmd) {
  const t = String(tramo);
  // sin un `)` al final no hay nada que contar: la mayoría de los tramos sale acá, sin mirar el comando
  if (!/\)[\s&]*$/.test(t)) return 0;
  const grupos = gruposDelComando(cmd);
  const { s, conCase, cierraGrupo } = grupos;
  if (conCase) return 0;
  // los tramos llegan en orden: se busca desde donde terminó el anterior, y desde el principio si no está (otra pasada)
  let ini = grupos.c.indexOf(t, grupos.desde);
  if (ini < 0) ini = grupos.c.indexOf(t);
  if (ini < 0) return 0;
  grupos.desde = ini + t.length;
  let n = 0;
  for (let i = ini + t.length - 1; i >= ini; i--) {
    if (/[\s&]/.test(s[i])) continue;
    if (s[i] !== ')' || !cierraGrupo[i]) break;
    n += 1;
  }
  return n;
}

/**
 * Las palabras de un tramo que cierra un grupo (`(bash g.sh)`, `(sh < g.sh)`, `( (bash g.sh) )`, `(bash g.sh)&`) sin
 * los `)` que lo cierran, que no son del guion ni de sus argumentos (T-1158): de las últimas palabras, tantos como
 * `cierresDeGrupo`. Así `(bash 'g)')` sigue nombrando a `g)`, y el `)` de un patrón de `case`, de una lista (`a=(x g.sh)`)
 * o de una sustitución (`x=$(cat g.sh)`) queda como está. Una palabra con un `(` tampoco se toca.
 */
function sinElCierre(tramo, words, cmd = tramo) {
  let quedan = cierresDeGrupo(tramo, cmd);
  const out = [...words];
  while (quedan > 0 && out.length) {
    const ultima = out[out.length - 1];
    if (ultima.includes('(') || !ultima.endsWith(')')) break;
    out[out.length - 1] = ultima.slice(0, -1);
    quedan -= 1;
    if (out[out.length - 1] === '') out.pop();
  }
  return out;
}

module.exports = { sinElCierre, motivoDelGuionGrande, PRUEBA_DE_SHELL, pruebasQueSoloCorre, pruebaRevisadaDe, sinIntegracionesDelLaboratorio, guionesDeShellQueCorre, renglonesQueLanzan, conArgumentos, conPalabrasDeLosFor, renglonesQueEscriben, cdDesde };
