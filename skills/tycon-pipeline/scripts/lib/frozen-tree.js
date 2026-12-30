'use strict';
/**
 * Lo que se revisa, congelado (historia 8.161).
 *
 * Al lanzar una vuelta de revisores, o el pase adversarial, se sella el árbol de cada repo de la corrida: la huella de
 * `git write-tree` sobre una copia del índice con todo lo del disco que git no ignora (la misma forma que el registro de
 * autoría). Con ese sello se arma una copia de sólo lectura en la carpeta de estado del pipeline, fuera del repo, desde
 * lo que git guardó: un índice aparte con `read-tree <sello>` volcado con `checkout-index`. No se usa `git archive`,
 * que aplica `export-ignore` y `export-subst`: la copia no volvería a dar el mismo sello. Los revisores leen la copia.
 *
 * El permiso de sólo lectura no alcanza solo: `verify` vuelve a sellar la copia y dice si no coincide. Al guardar,
 * `changed` dice qué archivos difieren entre el sello revisado y el de ahora, sin el papeleo.
 *
 * En el repo sólo se escriben objetos en la base de git (como un `git add`): ni el árbol de trabajo ni el índice real.
 */
// lo corre un paso (`frozen-tree.js lista-del-pase`): con un Node viejo dice cuál hace falta, antes de cualquier otro require
if (require.main === module) { try { require('./node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const R = require('./path-resolver.js');
const { nativeRecord } = require('./path-resolver.js');

const RAIZ = path.join(__dirname, '..', '..', '..', '..');
const entornoDeGit = () => require(path.join(RAIZ, 'scripts', 'lib', 'clean-git-env.js'));

// sin las variables de git del proceso padre (un hook las exporta y ganan sobre `-C`), y con el idioma fijo. Diez minutos
// de tope: algunas escriben un árbol entero
function git(args, env) {
  const e = entornoDeGit();
  const { ok, out, raw, err } = e.runGit(null, args, { env: e.idiomaFijo(e.sinGitDelPadre(process.env), env || {}), timeout: 10 * 60 * 1000 });
  return { ok, out, crudo: raw, err };
}
const unaLinea = (t) => String(t || '').split('\n').map((x) => x.trim()).filter(Boolean)[0] || 'sin detalle';
const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return path.resolve(p); } };
// Los datos de la constancia del modo de trabajo de una historia que salen del modo elegido (run-mode.js `STAMP_KEYS`)
const DATOS_DEL_MODO = ['version', 'historia', 'tanda', 'cambio', 'modo', 'nombre', 'huella_modo', 'pasos', 'registro', 'en'];
// Hasta qué tamaño se lee qué cambió adentro de un archivo (lib/change-kind.js no tiene tope de tiempo)
const TOPE_DEL_LECTOR = 256 * 1024;

// Los árboles ya leídos, por repo y huella: un árbol o un commit nombrado por su huella no cambia. Con tope, el primero que
// entró sale primero; lo que no se pudo leer no se recuerda
const ARBOLES_LEIDOS = new Map();
const ARBOLES_LEIDOS_MAX = 16;
const ES_HUELLA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * Las entradas de un árbol, leído entero una sola vez: `{ entradas }`, un mapa de cada ruta a su «<modo> <tipo> <objeto>»
 * (también las carpetas, como las da `ls-tree <árbol> -- <ruta>` de una carpeta), o `{ error }`. Comparar de a un archivo
 * eran dos procesos de git por archivo: con el sello de un main viejo y un main que movió muchos archivos, el freno de
 * guardar pasaba su tope (T-1016).
 */
function entradasDelArbol(repo, arbol) {
  const fija = ES_HUELLA.test(String(arbol || ''));
  const clave = `${real(repo)}\0${arbol}`;
  if (fija && ARBOLES_LEIDOS.has(clave)) return ARBOLES_LEIDOS.get(clave);
  const r = git(['-C', repo, 'ls-tree', '-r', '-t', '-z', String(arbol || '')]);
  if (!r.ok) return { error: `no pude leer el árbol ${arbol} de ${repo}: ${unaLinea(r.err)}` };
  const entradas = new Map();
  for (const e of r.crudo.split('\0')) {
    const tab = e.indexOf('\t');
    if (tab > 0) entradas.set(e.slice(tab + 1), e.slice(0, tab));
  }
  const leido = { entradas };
  if (fija) {
    if (ARBOLES_LEIDOS.size >= ARBOLES_LEIDOS_MAX) ARBOLES_LEIDOS.delete(ARBOLES_LEIDOS.keys().next().value);
    ARBOLES_LEIDOS.set(clave, leido);
  }
  return leido;
}

/** La entrada de una ruta en un árbol: «<modo> <tipo> <objeto>», «» si no está, null si el árbol no se pudo leer. */
function entradaEnElArbol(repo, arbol, rel) {
  const l = entradasDelArbol(repo, arbol);
  return l.error ? null : (l.entradas.get(rel) || '');
}

/** Un índice aparte, en la carpeta temporal; se borra al terminar. */
function conIndiceAparte(fn) {
  const indice = path.join(os.tmpdir(), `tycon-frozen-index-${process.pid}-${crypto.randomBytes(6).toString('hex')}`);
  try { return fn(indice); } finally { try { fs.unlinkSync(indice); } catch (_) { /* no llegó a existir */ } }
}

function gitDirDe(repo) {
  const r = git(['-C', repo, 'rev-parse', '--absolute-git-dir']);
  return r.ok ? { dir: r.out } : { error: `${repo} no es un repo de git (${unaLinea(r.err)})` };
}

/**
 * El sello del árbol de un repo: `{ tree }` (40 caracteres) o `{ error }` con el motivo en una línea. Una copia del
 * índice real, `add -A` y `write-tree`: lo sin commitear y lo nuevo que git no ignora entran.
 */
function seal(repo) {
  const g = gitDirDe(repo);
  if (g.error) return { error: `no pude sellar ${repo}: ${g.error}` };
  return conIndiceAparte((indice) => {
    try {
      const original = path.join(g.dir, 'index');
      fs.copyFileSync(original, indice);
      // con la hora del índice original: git compara por contenido un archivo cambiado en el mismo segundo que su
      // entrada («racily clean») sólo si el índice no es más nuevo que ella; con la hora de la copia, lo daría por igual
      const st = fs.statSync(original);
      fs.utimesSync(indice, st.atime, st.mtime);
    } catch (_) { /* repo sin índice: se arma de cero */ }
    const env = { GIT_INDEX_FILE: indice };
    const add = git(['-C', repo, 'add', '-A'], env);
    if (!add.ok) return { error: `no pude sellar ${repo}: git add (${unaLinea(add.err)})` };
    const w = git(['-C', repo, 'write-tree'], env);
    if (!w.ok || !/^[0-9a-f]{40}$/.test(w.out)) return { error: `no pude sellar ${repo}: git write-tree (${unaLinea(w.err || w.out)})` };
    return { tree: w.out };
  });
}

/**
 * El punto en común de `HEAD` con main: `{ sha }` o `{ error }` en una línea. Lo anota el sello de cada vuelta y se
 * vuelve a calcular al guardar: lo que cambió entre los dos es lo que la rama trajo de main, por merge o por rebase. Si
 * main avanza sin que la rama lo traiga, el punto en común no se mueve. Main es `origin/main` (o la `main` local sin
 * él) y la main de origin que trajo el último `git pull origin main` (`FETCH_HEAD`: en un clon que sólo sigue su propia
 * rama no hay `origin/main`); de las dos, vale el punto en común más nuevo: una `main` local atrasada no tapa lo que la
 * rama trajo del remoto. Con una mezcla sin cerrar (`MERGE_HEAD`, un choque resuelto antes del commit) es el de la mezcla, si
 * es más nuevo: lo que trae ya está en la carpeta aunque `HEAD` no se haya movido.
 */
function mainDelUltimoPull(repo) {
  const gd = git(['-C', repo, 'rev-parse', '--git-dir']);
  const url = git(['-C', repo, 'remote', 'get-url', 'origin']);
  if (!gd.ok || !url.ok || !url.out) return null;
  let txt = '';
  try { txt = fs.readFileSync(path.resolve(repo, gd.out, 'FETCH_HEAD'), 'utf8'); } catch (_) { return null; }
  // sólo la main de origin: la de otro clon puede traer commits propios, que no son de main. git anota la dirección sin
  // la barra ni el `.git` del final
  const sinFinal = (u) => String(u).trim().replace(/\/+$/, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const l = txt.split('\n').find((x) => /^[0-9a-f]{40}\t\tbranch 'main' of /.test(x) && sinFinal(x.slice(x.indexOf(' of ') + 4)) === sinFinal(url.out));
  return l ? l.slice(0, 40) : null;
}
function puntoComunConMain(repo) {
  // la main local cuenta sólo sin origin/main (como siempre): con origin/main, una main local con commits propios
  // mezclados movería el punto en común y los daría por de main
  const refs = ['origin/main', 'main'].filter((r) => git(['-C', repo, 'rev-parse', '--verify', '-q', `${r}^{commit}`]).ok).slice(0, 1);
  const delPull = mainDelUltimoPull(repo);
  if (delPull && git(['-C', repo, 'rev-parse', '--verify', '-q', `${delPull}^{commit}`]).ok) refs.push(delPull);
  if (!refs.length) return { error: `${path.basename(repo)}: sin origin/main ni main` };
  let ref = null;
  let mb = null;
  for (const r of refs) {
    const m = git(['-C', repo, 'merge-base', 'HEAD', r]);
    if (!m.ok || !/^[0-9a-f]{40}$/.test(m.out)) {
      if (!mb) { ref = r; mb = m; }
      continue;
    }
    // el más nuevo: el que tiene al anterior por ancestro
    if (!mb || !mb.ok || !/^[0-9a-f]{40}$/.test(mb.out) || (m.out !== mb.out && git(['-C', repo, 'merge-base', '--is-ancestor', mb.out, m.out]).ok)) { ref = r; mb = m; }
  }
  if (!mb.ok || !/^[0-9a-f]{40}$/.test(mb.out)) return { error: `${path.basename(repo)}: no encontré el punto en común con ${ref} (${unaLinea(mb.err || mb.out)})` };
  if (git(['-C', repo, 'rev-parse', '--verify', '-q', 'MERGE_HEAD^{commit}']).ok) {
    const enMezcla = git(['-C', repo, 'merge-base', 'MERGE_HEAD', ref]);
    if (enMezcla.ok && /^[0-9a-f]{40}$/.test(enMezcla.out) && enMezcla.out !== mb.out
      && git(['-C', repo, 'merge-base', '--is-ancestor', mb.out, enMezcla.out]).ok) return { sha: enMezcla.out };
  }
  return { sha: mb.out };
}

/**
 * La base del pase adversarial en `repo` (historia 8.330): el punto en común de `HEAD` con su rama principal, traída antes
 * del remoto, porque el pase compara contra lo último. La rama es la de `origin/HEAD`, `origin/main` u `origin/master`,
 * la primera que exista: un repo con `master` también tiene base. `{ base, rama }`, o `{ base: null, sin_base }` con el
 * motivo en una línea si el remoto no contesta o no hay rama principal: no frena acá, lo decide el paso, que sabe si ese
 * repo tiene código en el diff. No es `puntoComunConMain`, que es la referencia del sello para el cierre.
 */
function baseDelPase(repo) {
  const e = entornoDeGit();
  const correr = (args, timeout) => e.runGit(repo, args, { timeout, env: e.idiomaFijo(e.sinGitDelPadre(process.env), {}) });
  const traer = correr(['fetch', '-q', 'origin'], 120000);
  if (!traer.ok) return { base: null, sin_base: `no se pudo traer origin (${unaLinea(traer.err)})` };
  const cabeza = correr(['symbolic-ref', '-q', 'refs/remotes/origin/HEAD'], 15000);
  const candidatas = [cabeza.ok ? cabeza.out : null, 'refs/remotes/origin/main', 'refs/remotes/origin/master'].filter(Boolean);
  const rama = candidatas.find((ref) => correr(['show-ref', '--verify', '--quiet', ref], 15000).ok);
  if (!rama) return { base: null, sin_base: 'el remoto no tiene rama principal (origin/HEAD, origin/main ni origin/master)' };
  const corta = rama.replace(/^refs\/remotes\//, '');
  const mb = correr(['merge-base', 'HEAD', rama], 30000);
  if (!mb.ok || !/^[0-9a-f]{40,64}$/.test(mb.out)) return { base: null, sin_base: `sin punto en común con ${corta} (${unaLinea(mb.err || mb.out)})` };
  return { base: mb.out, rama: corta };
}

/**
 * Los archivos de código del cambio congelado de `repo`, relativos a él: lo distinto entre la base y el sello (lo
 * commiteado, lo que no y lo nuevo, porque el sello lo tiene todo), sin lo borrado, que no está en la copia. Código es
 * lo que cuenta el portón del pase: lo de lib/code-files.js, con lo que sume la organización, más `.sql` y los
 * manifiestos de dependencias (`esManifiestoDelPase`), que piden el pase por sí solos. Sin base no
 * se sabe qué cambió, y cuenta todo el código del sello: un repo con código y sin base frena de más, nunca de menos.
 * `{ files }` o `{ error }` en una línea.
 */
function archivosDeCodigo(repo, base, sello) {
  const r = git(['-C', repo, ...(base ? ['diff', '--name-only', '-z', '--diff-filter=d', base, sello] : ['ls-tree', '-r', '--name-only', '-z', sello])]);
  if (!r.ok) return { error: `${path.basename(repo)}: no pude leer el cambio (${unaLinea(r.err)})` };
  const { isCode } = require('./code-files.js');
  const extra = require('./stack-config.js').orgExtra();
  return { files: r.crudo.split('\0').filter((f) => f && (isCode(f, { extra }) || /\.sql$/i.test(f) || esManifiestoDelPase(f))) };
}

// La misma regla que `esManifiesto` de risk-paths.js, que pide el pase por un manifiesto de dependencias. Va copiada y
// no pedida porque risk-paths.js carga media herramienta (las firmas, la ventana del dueño) y este archivo lo carga el
// sitio de la organización; tests/adversarial-copied-data.test.js frena si las dos dejan de decir lo mismo.
const RE_MANIFIESTO_DEL_PASE = /^(package\.json|.+\.csproj|requirements[^/]*\.txt|pyproject\.toml|go\.mod|Gemfile|pom\.xml|build\.gradle[^/]*)$/i;
const esManifiestoDelPase = (rel) => RE_MANIFIESTO_DEL_PASE.test(path.posix.basename(String(rel || '').replace(/\\/g, '/')));

/**
 * Cuántos archivos muestra el diff de `repo` entre `base` y `sello` (sin sello, contra el árbol de trabajo), sin
 * renombres: lo mismo que el último renglón de `git diff --stat --no-renames` que corre cada cazador del pase. Con ese
 * número el guion del pase sabe si el cazador miró el cambio de la historia, sin pedirle que copie la base. null si git
 * no contesta (una base que no está, un repo ilegible): sin el número, el guion compara la base como antes.
 */
function archivosEnElDiff(repo, base, sello) {
  const r = git(['-C', repo, 'diff', '--name-only', '-z', '--no-renames', base, ...(sello ? [sello] : [])]);
  return r.ok ? r.crudo.split('\0').filter(Boolean).length : null;
}

// Cuánto de lo quitado viaja en la lista del pase. Va en el pedido del cazador de integración, que el corredor del pase
// pasa también por una variable de entorno con tope (en Windows, unos 32.000 caracteres): un borrado grande no tiene que
// llenarlo. El texto tiene tope por archivo y en total, y los nombres de los archivos borrados, el suyo. Lo que no entra
// se cuenta (cuántos archivos y renglones) y el cazador lo mira con git.
const TOPE_QUITADO_POR_ARCHIVO = 3 * 1024;
const TOPE_QUITADO_TOTAL = 10 * 1024;
const TOPE_NOMBRES_QUITADO = 2 * 1024;

/**
 * Los renglones con «-» de un parche, cada uno detrás del encabezado de su trozo (`@@ -a,b +c,d @@`, que dice dónde
 * estaba y dónde queda). Lo agregado y el encabezado de cada archivo no van; un trozo sin renglones quitados, tampoco.
 * El fin de renglón CRLF de un archivo no viaja: el `\r` es del archivo, no del renglón.
 */
function renglonesQuitados(parche) {
  const out = [];
  let enTrozo = false;
  let encabezado = null;
  for (const crudo of String(parche).split('\n')) {
    const l = crudo.endsWith('\r') ? crudo.slice(0, -1) : crudo;
    // un cambio de tipo trae dos secciones: el encabezado de la segunda («--- a/…») no es un renglón quitado
    if (l.startsWith('diff --git ')) { enTrozo = false; continue; }
    if (l.startsWith('@@ ')) { enTrozo = true; encabezado = l; continue; }
    if (!enTrozo || !l.startsWith('-')) continue;
    if (encabezado) { out.push(encabezado); encabezado = null; }
    out.push(l);
  }
  return out;
}

/** Los renglones que entran en `tope` caracteres, enteros y sin un encabezado suelto al final. */
function hastaElTope(renglones, tope) {
  const out = [];
  let largo = 0;
  for (const l of renglones) {
    const suma = largo + (out.length ? 1 : 0) + l.length;
    if (suma > tope) break;
    out.push(l);
    largo = suma;
  }
  while (out.length && out[out.length - 1].startsWith('@@ ')) out.pop();
  return out;
}

/** Los renglones de cada ruta según `git diff-tree --numstat -z`: `Map(ruta → quitados)`, null en un binario. */
function cuentaDeRenglones(crudo) {
  const quitados = new Map();
  const c = String(crudo).split('\0');
  for (let i = 0; i < c.length; i++) {
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(c[i]);
    if (!m) continue;
    // un renombre trae su ruta de antes y la de ahora en los dos campos que siguen
    const ruta = m[3] || c[i + 2];
    if (!m[3]) i += 2;
    quitados.set(ruta, m[2] === '-' ? null : Number(m[2]));
  }
  return quitados;
}

// las rutas van a git como texto, no como patrón: en un patrón, `app/[id]/page.js` (una ruta dinámica de Next.js) nombra
// también a `app/i/page.js`, y lo quitado de los dos se mezclaba
const RUTAS_LITERALES = { GIT_LITERAL_PATHSPECS: '1' };
/**
 * Lo que el cambio de `repo` quitó entre la base y el sello, en sus archivos de código (el criterio de
 * `archivosDeCodigo`): `{ borrados, borrados_mas, quitado, quitado_mas }` o `{ error }` en una línea. `borrados`, los
 * archivos de código que el cambio borró, hasta el tope de nombres; `borrados_mas`, cuántos más. Un archivo de código
 * renombrado a algo que no es código (`guard.js` → `guard.js.off`) cuenta como borrado: el código dejó de existir.
 * `quitado`, uno por archivo con renglones quitados cuyo texto entra: `{ file, renglones, texto, faltan }`, con
 * `borrado: true` si el archivo ya no está y `desde` (la ruta de antes) si se renombró. Van primero los archivos que
 * siguen, que traen más señal por renglón (lo que se sacó de en medio de un archivo vivo), y después los borrados; cada
 * grupo en orden de ruta. `texto` trae cada trozo con su encabezado y sus renglones con «-»: lo agregado no va; `faltan`,
 * los renglones del archivo que no van. `quitado_mas`, `{ archivos, renglones }` de los que no entraron. Los renombres
 * se reconocen, así que uno sin cambios no quitó nada. `presupuesto` (`{ queda, nombres }`) es lo que todavía entra en
 * la lista, de texto y de nombres, y se descuenta: lo comparten todos los repos. Los comandos son de plomería
 * (`diff-tree`): la configuración de diff de la persona (colores, prefijos, un diff externo) no cambia la salida.
 * Límites conocidos: el tope se reparte en el orden de arriba, sin mirar qué dice cada renglón, así que un cambio grande
 * puede dejar afuera justo el renglón quitado de un permiso (queda contado en `quitado_mas`); y sólo cuenta el código: la
 * configuración borrada (un pipeline, un settings) no entra.
 */
function loQuitado(repo, base, sello, presupuesto = { queda: TOPE_QUITADO_TOTAL, nombres: TOPE_NOMBRES_QUITADO }) {
  const fallo = (r) => ({ error: `no pude leer lo que el cambio quitó (${unaLinea(r.err)})` });
  const estado = git(['-C', repo, 'diff-tree', '-r', '-z', '--name-status', '-M', base, sello]);
  if (!estado.ok) return fallo(estado);
  const cuenta = git(['-C', repo, 'diff-tree', '-r', '-z', '--numstat', '-M', base, sello]);
  if (!cuenta.ok) return fallo(cuenta);
  const { isCode } = require('./code-files.js');
  const extra = require('./stack-config.js').orgExtra();
  const esCodigo = (f) => !!f && (isCode(f, { extra }) || /\.sql$/i.test(f));
  // cuántos renglones quitó cada archivo (por su ruta de ahora)
  const quitados = cuentaDeRenglones(cuenta.crudo);
  const borradosTodos = [];
  const entradas = [];
  const apagados = [];
  const e = estado.crudo.split('\0');
  for (let i = 0; i < e.length; i++) {
    const tipo = e[i] && e[i][0];
    if (!tipo) continue;
    const renombre = tipo === 'R' || tipo === 'C';
    const antes = e[i + 1];
    const ahora = renombre ? e[i + 2] : antes;
    i += renombre ? 2 : 1;
    // lo agregado y lo copiado no quitan nada; lo demás cuenta si era o es código
    if (!'DMTR'.includes(tipo) || !(esCodigo(ahora) || esCodigo(antes))) continue;
    // un archivo de código renombrado a algo que no es código deja de correr: cuenta como borrado, con su contenido entero
    if (tipo === 'R' && esCodigo(antes) && !esCodigo(ahora)) { borradosTodos.push(antes); apagados.push(antes); continue; }
    if (tipo === 'D') borradosTodos.push(antes);
    const renglones = quitados.get(ahora);
    if (!renglones) continue;
    entradas.push({ file: ahora, ...(tipo === 'D' ? { borrado: true } : {}), ...(tipo === 'R' ? { desde: antes } : {}), renglones, rutas: tipo === 'R' ? [antes, ahora] : [ahora] });
  }
  if (apagados.length) {
    const c = git(['-C', repo, 'diff-tree', '-r', '-z', '--numstat', '--no-renames', base, sello, '--', ...apagados], RUTAS_LITERALES);
    if (!c.ok) return fallo(c);
    const deBase = cuentaDeRenglones(c.crudo);
    for (const f of apagados) {
      const renglones = deBase.get(f);
      if (renglones) entradas.push({ file: f, borrado: true, renglones, rutas: [f], sinRenombres: true });
    }
  }
  const porRuta = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  entradas.sort((a, b) => (!!a.borrado - !!b.borrado) || porRuta(a.file, b.file));
  const quitado = [];
  const mas = { archivos: 0, renglones: 0 };
  const queda = (q) => { mas.archivos += 1; mas.renglones += q.renglones; };
  for (const { rutas, sinRenombres, ...q } of entradas) {
    // el nombre y la ruta de antes viajan con el texto: se descuentan del mismo tope
    const nombres = q.file.length + (q.desde ? q.desde.length : 0);
    const cabe = Math.min(TOPE_QUITADO_POR_ARCHIVO, presupuesto.queda - nombres);
    if (cabe <= 0) { queda(q); continue; }
    const p = git(['-C', repo, 'diff-tree', '-p', '-U0', sinRenombres ? '--no-renames' : '-M', '--no-color', base, sello, '--', ...rutas], RUTAS_LITERALES);
    if (!p.ok) return fallo(p);
    const todos = renglonesQuitados(p.crudo);
    const renglones = todos.filter((l) => !l.startsWith('@@ ')).length;
    // el parche manda sobre la cuenta: sin renglones quitados en él, no hay nada que mostrar
    if (!renglones) continue;
    const van = hastaElTope(todos, cabe);
    if (!van.length) { queda({ ...q, renglones }); continue; }
    const texto = van.join('\n');
    presupuesto.queda -= texto.length + nombres;
    quitado.push({ ...q, renglones, texto, faltan: renglones - van.filter((l) => !l.startsWith('@@ ')).length });
  }
  borradosTodos.sort(porRuta);
  const borrados = [];
  for (const f of borradosTodos) {
    if (f.length > presupuesto.nombres) break;
    presupuesto.nombres -= f.length;
    borrados.push(f);
  }
  return { borrados, borrados_mas: borradosTodos.length - borrados.length, quitado, quitado_mas: mas };
}

/**
 * La lista del pase adversarial, desde los repos congelados con su base: los que tienen código en su cambio, cada uno
 * con su base y sus archivos relativos a él. Si el cambio quitó código (`loQuitado`), la entrada suma `borrados` y
 * `quitado`, que recibe la lente de integración, y `borrados_mas` y `quitado_mas` si algo no entró en el tope; sin nada
 * quitado es `{ repo, base, files }`, sin campos de más. Un repo cuyo cambio sólo quita código entra con `files` vacío.
 * Un repo sin código queda afuera. Uno sin base y con código no se puede revisar: va a `frenan` con el motivo, y el pase
 * no se lanza; también uno cuyo cambio no se deja leer. Lo quitado comparte un tope entre todos los repos, en su orden.
 * Cada entrada lleva además `archivos_en_el_diff` (`archivosEnElDiff`), contra el que el guion compara lo que vio cada
 * cazador; si git no lo da, la entrada va sin el campo. `archivosDe`, `quitadoDe` y `contarDe` se pasan en las pruebas.
 */
function listaDelPase(repos, { archivosDe = archivosDeCodigo, quitadoDe = loQuitado, contarDe = archivosEnElDiff } = {}) {
  const lista = [];
  const frenan = [];
  const presupuesto = { queda: TOPE_QUITADO_TOTAL, nombres: TOPE_NOMBRES_QUITADO };
  for (const r of repos || []) {
    const a = archivosDe(r.repo, r.base || null, r.sello);
    if (a.error) { frenan.push({ repo: r.repo, motivo: a.error }); continue; }
    // sin base no se sabe qué cambió ni qué se quitó: cuenta todo el código del sello
    if (!r.base) {
      if (a.files.length) frenan.push({ repo: r.repo, motivo: `tiene código en el cambio y no tiene base: ${r.sin_base || 'sin rama principal'}` });
      continue;
    }
    const q = quitadoDe(r.repo, r.base, r.sello, presupuesto);
    if (q.error) { frenan.push({ repo: r.repo, motivo: q.error }); continue; }
    const borrados = q.borrados || [];
    const quitado = q.quitado || [];
    const borradosMas = Number(q.borrados_mas) || 0;
    const quitadoMas = q.quitado_mas && q.quitado_mas.archivos ? q.quitado_mas : null;
    if (!a.files.length && !borrados.length && !quitado.length && !borradosMas && !quitadoMas) continue;
    const conteo = contarDe(r.repo, r.base, r.sello);
    lista.push({ repo: r.repo, base: r.base, files: a.files, ...(Number.isInteger(conteo) ? { archivos_en_el_diff: conteo } : {}), ...(borrados.length ? { borrados } : {}), ...(borradosMas ? { borrados_mas: borradosMas } : {}),
      ...(quitado.length ? { quitado } : {}), ...(quitadoMas ? { quitado_mas: quitadoMas } : {}) });
  }
  return { repos: lista, frenan };
}

/**
 * Deja los archivos de una carpeta de sólo lectura (o, con `escribible`, les devuelve el permiso al dueño). Las carpetas
 * quedan escribibles por su dueño: así cualquiera que limpia su carpeta temporal la puede borrar; un archivo agregado o
 * cambiado lo atrapa `verify`, que vuelve a sellar la copia.
 */
function permisos(dir, escribible) {
  const ir = (p) => {
    let st;
    try { st = fs.lstatSync(p); } catch (_) { return; }
    if (st.isSymbolicLink()) return;
    if (st.isDirectory()) {
      fs.chmodSync(p, 0o755);
      for (const e of fs.readdirSync(p)) ir(path.join(p, e));
    } else {
      fs.chmodSync(p, escribible ? (st.mode & 0o111 ? 0o755 : 0o644) : (st.mode & 0o111 ? 0o555 : 0o444));
    }
  };
  ir(dir);
}

/**
 * Lo que va delante del git que arma la copia: en Windows, `core.longpaths=true`. Sin él, un archivo con una ruta de
 * más de 260 caracteres corta la copia con «Filename too long», aunque el repo tenga esa opción apagada.
 */
function gitDeLaCopia(platform = process.platform) {
  return platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];
}

/**
 * La copia de sólo lectura del árbol `tree` de `repo` en `dir` (que no tiene que existir): `{ copy }` o `{ error }`.
 * Una copia a medias se borra: nunca queda una que no sea la del sello. Si no se puede borrar, el error lo dice.
 */
function freeze(repo, tree, dir) {
  const g = gitDirDe(repo);
  if (g.error) return { error: `no pude armar la copia de ${repo}: ${g.error}` };
  const vieja = fs.existsSync(dir) ? remover(dir) : null;
  if (vieja) return { error: `no pude armar la copia de ${repo}: la de antes no se pudo borrar (${vieja}): borrá ${dir}` };
  try { fs.mkdirSync(dir, { recursive: true }); } catch (e) { return { error: `no pude armar la copia de ${repo} en ${dir}: ${unaLinea(e.message)}` }; }
  const largas = gitDeLaCopia();
  const r = conIndiceAparte((indice) => {
    const env = { GIT_INDEX_FILE: indice };
    const rt = git([...largas, `--git-dir=${g.dir}`, 'read-tree', tree], env);
    if (!rt.ok) return { error: `no pude armar la copia de ${repo}: git read-tree ${tree} (${unaLinea(rt.err)})` };
    const co = git([...largas, `--git-dir=${g.dir}`, `--work-tree=${dir}`, 'checkout-index', '-a', '-f'], env);
    if (!co.ok) return { error: `no pude armar la copia de ${repo} en ${dir}: git checkout-index (${unaLinea(co.err)})` };
    return { copy: dir };
  });
  const sinLaCopia = (error) => {
    const quedo = remover(dir);
    return { error: quedo ? `${error}; y la copia a medias no se pudo borrar (${quedo}): borrá ${dir}` : error };
  };
  if (r.error) return sinLaCopia(r.error);
  try { permisos(dir, false); } catch (e) { return sinLaCopia(`no pude dejar de sólo lectura la copia de ${repo}: ${unaLinea(e.message)}`); }
  return r;
}

/**
 * ¿La copia sigue siendo la del sello? Se vuelve a sellar sobre la copia (un índice aparte desde el sello, `add -A` con
 * la copia como árbol de trabajo). `{ ok: true }` o `{ ok: false, error }`.
 */
function verify(repo, copy, tree) {
  const g = gitDirDe(repo);
  if (g.error) return { ok: false, error: `no pude comprobar la copia de ${repo}: ${g.error}` };
  if (!fs.existsSync(copy)) return { ok: false, error: `la copia de la vuelta no está (${copy}): repo ${repo}, sello ${tree}` };
  return conIndiceAparte((indice) => {
    const env = { GIT_INDEX_FILE: indice };
    // la copia vive más adentro que la carpeta viva: en Windows, también acá con rutas largas
    const base = [...gitDeLaCopia(), `--git-dir=${g.dir}`, `--work-tree=${copy}`];
    const rt = git([...base, 'read-tree', tree], env);
    if (!rt.ok) return { ok: false, error: `no pude comprobar la copia de ${repo}: git read-tree ${tree} (${unaLinea(rt.err)})` };
    const add = git([...base, 'add', '-A'], env);
    const w = add.ok ? git([...base, 'write-tree'], env) : add;
    if (!w.ok) return { ok: false, error: `no pude comprobar la copia de ${repo}: ${unaLinea(w.err)}` };
    return w.out === tree ? { ok: true }
      : { ok: false, error: `la copia de la vuelta no coincide con su sello: repo ${repo}, sello ${tree}, la copia da ${w.out}` };
  });
}

/** Borra una carpeta de copias aunque sea de sólo lectura. null si quedó borrada; si no, el motivo. */
function remover(dir) {
  try { permisos(dir, true); } catch (_) { /* lo que no se pudo, lo intenta el borrado */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { return unaLinea(e.message); }
  return fs.existsSync(dir) ? 'sigue en el disco' : null;
}

// un nombre que se vuelve carpeta: sin barras, y nunca «.», «..» ni con punto adelante (saldría de su carpeta)
const seguro = (s) => { const t = String(s).replace(/[^\w.-]/g, '_') || '_'; return t.startsWith('.') ? `_${t}` : t; };
const raizDeCopias = (stateDir) => path.join(stateDir, 'frozen');
/** ¿`p` queda dentro de `base`? Se mira antes de borrar o escribir en una carpeta armada con un nombre. */
const dentroDe = (base, p) => R.insideOf(base, { strict: true })(p);

/** La carpeta de la copia de un repo en una vuelta: `<estado>/frozen/<sesión>/<vuelta>/<nombre>-<8 del hash de la ruta>`. */
function copyDir(stateDir, sid, etiqueta, repo) {
  const h = crypto.createHash('sha256').update(real(repo)).digest('hex').slice(0, 8);
  const d = path.join(raizDeCopias(stateDir), seguro(sid), seguro(etiqueta), `${seguro(path.basename(repo))}-${h}`);
  if (!dentroDe(raizDeCopias(stateDir), d)) throw new Error(`la copia (${d}) no queda dentro de ${raizDeCopias(stateDir)}`);
  return d;
}

/** Borra las copias de una sesión (al cerrar su corrida). */
function remove(stateDir, sid) {
  const d = path.join(raizDeCopias(stateDir), seguro(sid));
  if (!dentroDe(raizDeCopias(stateDir), d)) throw new Error(`remove: ${d} no queda dentro de ${raizDeCopias(stateDir)}`);
  const quedo = fs.existsSync(d) ? remover(d) : null;
  if (quedo) throw new Error(`remove: no pude borrar ${d} (${quedo})`);
}

/**
 * Borra las copias de las corridas que ya no están abiertas (sin marcador en `active/`): las de una corrida cortada o
 * cerrada con `clear-session --lost`. `enUso`: las sesiones que no se tocan aunque no tengan marcador (`sesionesEnUso`, abajo:
 * la cadena de una ejecución abierta o podada hace poco, las vivas). Devuelve las sesiones barridas; lo que no pudo borrar
 * lo suma a `fallas`, si se la pasan.
 */
function sweep(stateDir, { enUso = new Set(), fallas = [] } = {}) {
  const raiz = raizDeCopias(stateDir);
  let sesiones = [];
  try { sesiones = fs.readdirSync(raiz); } catch (_) { return []; }
  const barridas = [];
  for (const sid of sesiones) {
    // sólo lo que pudo crear este módulo: un nombre que ya es seguro y queda dentro de la carpeta de las copias
    if (sid !== seguro(sid) || !dentroDe(raiz, path.join(raiz, sid))) continue;
    if (enUso.has(sid) || fs.existsSync(path.join(stateDir, 'active', `${sid}.json`))) continue;
    // la que no se pudo borrar, la próxima vuelta lo vuelve a intentar
    const quedo = remover(path.join(raiz, sid));
    if (quedo) fallas.push(`frozen/${sid}: ${quedo}`); else barridas.push(sid);
  }
  return barridas.sort();
}

// Las copias que deja una corrida en la carpeta del estado (las congeladas, `frozen/`; los clones de los humos
// comparados, `compare-previous/`; lo guardado de las suites completas, `green-full/` y `red-full/`) pesan gigas. El
// cierre (`clear`) borra las suyas, pero una corrida podada, perdida o cortada no pasa por ahí, y los barridos de cada una
// sólo corrían en un camino que casi nunca pasa: en una máquina quedaron 8,4 GB de corridas cerradas hacía una semana.
const CARPETAS_DE_CORRIDAS = ['frozen', 'compare-previous', 'green-full', 'red-full'];
// una ejecución podada la puede rearmar `restore` (marker-shared.js `DIAS_DE_LA_PERDIDA`)
const PODADA_EN_USO_MS = 7 * 24 * 3600 * 1000;

/**
 * Las sesiones en uso: la cadena de sesiones de cada ejecución abierta (la que adoptó lee las vueltas que congeló la
 * anterior; advisor-round.js `sesionesDeLaEjecucion`), una sesión de Claude Code con su proceso vivo, y la cadena de una
 * ejecución podada hace menos de 7 días. `{ usadas }` o `{ motivo }` si algo de eso no se pudo leer: no saber no es «sin uso».
 * `sesionesDe(marcador, sid)` la pasa quien llama (advisor-round.js `sesionesDeLaEjecucion`): este archivo lo carga
 * también el sitio, y aquélla le sumaría a su imagen medio arnés.
 */
function sesionesEnUso(stateDir, { sesionesDe, home = os.homedir(), vivas, ahora = Date.now() } = {}) {
  if (typeof sesionesDe !== 'function') return { motivo: 'no sé leer la cadena de sesiones de una ejecución' };
  const usadas = new Set();
  const sumar = (s) => { if (typeof s === 'string' && s) usadas.add(seguro(s)); };
  const leer = (dir) => { try { return { nombres: fs.readdirSync(dir) }; } catch (e) { return e.code === 'ENOENT' ? { nombres: [] } : { error: e.code }; } };
  const activos = leer(path.join(stateDir, 'active'));
  if (activos.error) return { motivo: `no pude leer los marcadores (${activos.error})` };
  for (const f of activos.nombres.filter((n) => n.endsWith('.json'))) {
    let m;
    try { m = nativeRecord(JSON.parse(fs.readFileSync(path.join(stateDir, 'active', f), 'utf8'))); } catch (_) { return { motivo: `no pude leer el marcador ${f}` }; }
    for (const s of sesionesDe(m, f.replace(/\.json$/, ''))) sumar(s);
  }
  let conProceso = vivas;
  if (conProceso === undefined) {
    try { const p = require(path.join(RAIZ, 'scripts', 'lib', 'live-sessions.js')).procesos(home); conProceso = p ? p.conProceso : null; } catch (_) { conProceso = null; }
  }
  if (!conProceso) return { motivo: 'no pude leer las sesiones vivas' };
  for (const s of conProceso) sumar(s);
  const podadas = leer(path.join(stateDir, 'pruned'));
  if (podadas.error) return { motivo: `no pude leer las ejecuciones podadas (${podadas.error})` };
  for (const f of podadas.nombres.filter((n) => n.endsWith('.json'))) {
    // con su cadena entera, como una abierta: rearmada, vuelve a leer las vueltas que congelaron las que adoptó
    try {
      const p = path.join(stateDir, 'pruned', f);
      if (fs.statSync(p).mtimeMs <= ahora - PODADA_EN_USO_MS) continue;
      for (const s of sesionesDe(nativeRecord(JSON.parse(fs.readFileSync(p, 'utf8'))), f.replace(/\.json$/, ''))) sumar(s);
    } catch (_) { return { motivo: `no pude leer la ejecución podada ${f}` }; }
  }
  return { usadas };
}

/**
 * Borra las copias de las corridas cerradas: las de `CARPETAS_DE_CORRIDAS` de las sesiones que no están en uso
 * (`sesionesEnUso`). Lo llaman el cierre de una corrida (marker.js clear) y cada laboratorio nuevo del pase
 * (hunter-lab.js new). Si no hay copias, no mira nada; si no puede saber cuáles están en uso, no borra ninguna.
 * `{ barridas, motivo, fallas }`: `fallas`, lo que no pudo borrar o mirar (la próxima vuelta lo vuelve a intentar);
 * nunca tira. `opts.sesionesDe` y `opts.barrerComparados`, de quien llama (ver `sesionesEnUso`); home, vivas y ahora,
 * para las pruebas.
 */
function barrerCorridasCerradas(stateDir, opts = {}) {
  const fallas = [];
  const leer = (d) => { try { return fs.readdirSync(path.join(stateDir, d)); } catch (e) { if (e.code !== 'ENOENT') fallas.push(`${d}: ${unaLinea(e.message)}`); return []; } };
  const listas = Object.fromEntries(CARPETAS_DE_CORRIDAS.map((d) => [d, leer(d)]));
  const hay = Object.values(listas).some((n) => n.length > 0);
  if (!hay) return { barridas: [], motivo: null, fallas };
  const { usadas, motivo } = sesionesEnUso(stateDir, opts);
  if (motivo) return { barridas: [], motivo, fallas };
  const barridas = [...sweep(stateDir, { enUso: usadas, fallas })];
  // el de los humos comparados (compare-previous.js `barrer`) también lo pasa quien llama, por lo mismo que `sesionesDe`
  if (typeof opts.barrerComparados === 'function') {
    try { barridas.push(...opts.barrerComparados(stateDir, { enUso: usadas, fallas })); } catch (e) { fallas.push(`compare-previous: ${unaLinea(e.message)}`); }
  }
  for (const d of ['green-full', 'red-full']) {
    for (const n of listas[d]) {
      // `<sesión>-<12 del hash del repo>` (marker-checks.js); `sesion-…` es de un marcador sin sesión: no se sabe de quién
      const sid = /^(.+)-[0-9a-f]{12}$/.exec(n);
      if (!sid || sid[1] === 'sesion' || usadas.has(seguro(sid[1])) || fs.existsSync(path.join(stateDir, 'active', `${sid[1]}.json`))) continue;
      const quedo = remover(path.join(stateDir, d, n));
      if (quedo) fallas.push(`${d}/${n}: ${quedo}`); else barridas.push(sid[1]);
    }
  }
  return { barridas: [...new Set(barridas)].sort(), motivo: null, fallas };
}

/**
 * Los repos de una vuelta: la raíz de git de cada ruta (la historia y el repo del código), sin repetir. `{ repos }` o
 * `{ error }`; una ruta fuera de todo repo de git no tiene árbol que sellar y no suma.
 */
function reposDe(rutas) {
  const so = require('./save-ok.js');
  const repos = [];
  for (const p of rutas.filter(Boolean)) {
    let r = null;
    try { r = so.raizDe(path.resolve(p)); } catch (e) { return { error: `no pude saber el repo de ${p}: ${unaLinea(e.message)}` }; }
    if (r && !repos.includes(r)) repos.push(r);
  }
  return { repos };
}

/**
 * ¿El bloque `evidence:` del repo dice a propósito que no hay hermanos? Sí con el bloque vacío o con sólo sus llaves
 * vacías (`companion_repos: []`, o la llave sin valor). Cualquier otra cosa de la que el lector de la configuración
 * (lib/evidence-config.js) no sacó ningún hermano es un bloque que no se pudo leer. Lee el mismo archivo que ese lector.
 */
function evidenciaSinHermanos(repo) {
  let txt = null;
  for (const nombre of ['advisors.yaml', 'advisors.yml']) {
    try { txt = fs.readFileSync(path.join(repo, '.tycon', nombre), 'utf8'); break; } catch (_) { /* el siguiente */ }
  }
  if (txt === null) return false;
  let adentro = false;
  let sangria = 0;
  for (const linea of txt.split(/\r?\n/)) {
    if (/^\s*#/.test(linea) || linea.trim() === '') continue;
    const s = linea.length - linea.trimStart().length;
    if (!adentro) {
      const m = linea.match(/^evidence\s*:(.*)$/);
      if (!m) continue;
      // `evidence: {…}` en el mismo renglón: el lector no lo entiende
      if (m[1].replace(/\s+#.*$/, '').trim()) return false;
      adentro = true;
      sangria = s;
      continue;
    }
    if (s <= sangria) break;
    if (!/^\s*(?:companion_repos|fe_paths)\s*:\s*(?:\[\s*\])?\s*(?:#.*)?$/.test(linea)) return false;
  }
  return adentro;
}

/**
 * Los repos del pase adversarial: los de la vuelta (la historia y el repo del código) más cada repo hermano declarado
 * (`.tycon/advisors.yaml → evidence.companion_repos`) en el que la historia declara archivos (`touchedRoots`, como el
 * portón de pruebas). `{ repos, hermanos, avisos }` (un hermano declarado que no está en disco y que la historia no
 * nombra se deja afuera con un aviso) o `{ error }`: una configuración que no se deja leer no es «sin hermanos», y un hermano que no se puede sellar tampoco.
 */
function reposDelPase({ story, repo }) {
  const base = reposDe([story, repo]);
  if (base.error) return base;
  const avisos = [];
  let hermanos;
  try {
    // un hermano declarado que no está en disco, o un bloque `evidence:` del que no sale ninguno, no se puede sellar
    const { parseEvidenceConfig } = require('./evidence-config.js');
    for (const r of base.repos) {
      const cfg = parseEvidenceConfig(r);
      // uno que la historia no nombra no tiene código de la corrida que sellar: se avisa y el pase sigue sin él
      // Sólo el que se sabe que no está en la máquina: uno ambiguo (dos clones con su nombre) o que no se pudo buscar
      // puede tener cambios de la corrida, y frena.
      const ausentes = new Set(cfg.absent || []);
      const frenan = cfg.missing.filter((m) => !ausentes.has(m) || !ausenteQueLaHistoriaNoNombra(m, story));
      if (frenan.length) return { error: `${r} declara repos hermanos que no están en disco: ${frenan.join(', ')}` };
      for (const m of cfg.missing) avisos.push(`el repo hermano ${m} que declara ${r} no está en disco y la historia no lo nombra: el pase sigue sin él`);
      // un ausente perdonado cuenta como leído: el bloque dijo un hermano, no está vacío ni roto
      if (cfg.blockPresent && !cfg.roots.length && !cfg.missing.length && !cfg.fePaths.length && !evidenciaSinHermanos(r)) return { error: `${r} tiene el bloque evidence: y no pude leer de él ningún repo hermano` };
    }
    // sólo los hermanos que la historia toca (con archivos declarados): uno declarado y sin tocar no se sella ni se copia
    hermanos = require('./companion-repos.js').touchedRoots(repo, story || null);
  } catch (e) {
    return { error: `no pude leer los repos hermanos de ${repo}: ${unaLinea(e.message)}` };
  }
  // un hermano que está en disco y no es un repo git no tiene árbol que sellar: su código quedaría sin mirar
  const so = require('./save-ok.js');
  for (const h of hermanos) {
    let raiz;
    try { raiz = so.raizDe(path.resolve(h)); } catch (e) { return { error: `no pude saber el repo del hermano ${h}: ${unaLinea(e.message)}` }; }
    if (!raiz) return { error: `el repo hermano ${h} está en disco pero no es un repo git: su código no se puede sellar` };
  }
  const todos = reposDe([...base.repos, ...hermanos]);
  if (todos.error) return todos;
  return { repos: todos.repos, hermanos: todos.repos.filter((r) => !base.repos.includes(r)), avisos };
}

/**
 * ¿La historia se deja leer y no nombra en ningún lado al hermano ausente `entrada` (como lo declara la configuración)?
 * Se busca su nombre en todo el texto, sin mayúsculas: nombrarlo en cualquier lado alcanza para frenar, porque sin el
 * clon no se puede saber si la corrida lo toca. Sin historia que leer, tampoco: frena.
 */
function ausenteQueLaHistoriaNoNombra(entrada, story) {
  if (!story) return false;
  let texto;
  try { texto = fs.readFileSync(story, 'utf8'); } catch (_) { return false; }
  // el último tramo, con «/» o «\\»: una entrada escrita en Windows se lee igual en Mac y en Linux
  const nombre = (String(entrada).split(/[\\/]+/).filter(Boolean).pop() || '').normalize('NFC').toLowerCase();
  return !!nombre && !texto.normalize('NFC').toLowerCase().includes(nombre);
}

/**
 * La ruta canónica, como la compara `verificarPruebasPropias` (lib/marker-adversarial.js): la real del sistema
 * (`.native` resuelve enlaces y, donde el disco no distingue mayúsculas, las del archivo en disco); si no existe, la real
 * del ancestro que sí existe más el resto tal cual. Otro error que «no existe» deja la ruta como vino.
 */
function canonica(p) {
  let actual = path.resolve(p);
  const resto = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(actual), ...resto); } catch (e) {
      if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) return path.join(actual, ...resto);
    }
    const padre = path.dirname(actual);
    if (padre === actual) return path.join(actual, ...resto);
    resto.unshift(path.basename(actual));
    actual = padre;
  }
}

/** La ruta con su carpeta canónica y el último tramo tal cual: un enlace en ese tramo no se sigue. */
const conCarpetaCanonica = (p) => { const abs = path.resolve(p); return path.join(canonica(path.dirname(abs)), path.basename(abs)); };

/**
 * ¿Dos rutas (ya con la carpeta canónica) son el mismo archivo? La misma ruta, o el mismo nombre con otras mayúsculas en la
 * misma carpeta cuando el disco las toma por el mismo archivo (mismo dispositivo e inodo, sin seguir enlaces).
 */
function mismoArchivo(a, b) {
  if (a === b) return true;
  if (!R.samePath(path.dirname(a), path.dirname(b)) || !R.sameName(path.basename(a), path.basename(b))) return false;
  try {
    const x = fs.lstatSync(a, { bigint: true });
    const y = fs.lstatSync(b, { bigint: true });
    return x.dev === y.dev && x.ino === y.ino;
  } catch (_) { return false; }
}

/**
 * Lo sin commitear adentro de los submódulos y repos anidados de un repo, que el sello no ve: `add -A` anota de cada uno
 * sólo su commit, no sus archivos. `{ files }` con cada archivo que su `git status` marca (con la carpeta adelante; un
 * submódulo de adentro con cambios sale por su carpeta), o `{ error }` si alguno no se pudo mirar. Un submódulo sin bajar
 * (sin carpeta, o vacía) no tiene archivos que mirar. Lo usan el cierre del pase con los repos hermanos
 * (`hermanosCambiados`) y la comparación de lo que se guarda con lo revisado (`comprobarLoRevisado`, lib/marker-shared.js).
 */
function anidadosConCambios(repo, tree) {
  const ls = git(['-C', repo, 'ls-tree', '-r', '-z', tree]);
  if (!ls.ok) return { error: `no pude listar los submódulos de ${repo}: ${unaLinea(ls.err)}` };
  const files = [];
  for (const e of ls.crudo.split('\0')) {
    const tab = e.indexOf('\t');
    if (tab < 0 || !e.startsWith('160000 ')) continue;
    const rel = e.slice(tab + 1);
    const dir = path.join(repo, rel);
    let entradas = [];
    try { entradas = fs.readdirSync(dir); } catch (_) { entradas = []; }
    if (!entradas.length) continue;
    const top = git(['-C', dir, 'rev-parse', '--show-toplevel']);
    if (!top.ok || canonica(top.out) !== canonica(dir)) return { error: `${rel} es un submódulo con archivos que no es un repo de git: no pude ver si cambió` };
    const st = git(['-C', dir, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none']);
    if (!st.ok) return { error: `no pude ver el estado del submódulo ${rel}: ${unaLinea(st.err)}` };
    const partes = st.crudo.split('\0');
    for (let i = 0; i < partes.length; i++) {
      if (partes[i].length < 4) continue;
      files.push(path.posix.join(rel, partes[i].slice(3)));
      // un renombre trae después el nombre de antes
      if (partes[i][0] === 'R' || partes[i][0] === 'C') i++;
    }
  }
  return { files };
}

/**
 * ¿Cambió el código de algún hermano desde que se lanzó el pase? Se vuelve a sellar cada hermano de la carpeta viva y se
 * compara con su sello del lanzamiento; lo sin commitear adentro de sus submódulos y repos anidados, que el sello no ve,
 * cuenta como cambio. `permitidos`: las pruebas propias que el cierre declara (`--own --in`), escritas
 * a propósito después del pase; no cuentan. Se comparan como `verificarPruebasPropias`: una prueba declarada con otras
 * mayúsculas libera el mismo archivo donde el disco no las distingue. Una declarada que es un enlace no libera nada: un
 * enlace de una prueba al código es justo lo que el cierre tiene que ver. Devuelve `[{ repo, files }]` o
 * `[{ repo, error }]` por cada hermano que no se puede dar por igual; `[]` si todos siguen iguales.
 */
function hermanosCambiados({ sellos, hermanos, permitidos = [] }) {
  const out = [];
  for (const repo of hermanos || []) {
    const tree = sellos && sellos[repo];
    if (!tree) { out.push({ repo, error: `el lanzamiento no trae el sello de ${repo}` }); continue; }
    const ahora = seal(repo);
    if (ahora.error) { out.push({ repo, error: ahora.error }); continue; }
    const anidados = anidadosConCambios(repo, ahora.tree);
    if (anidados.error) { out.push({ repo, error: anidados.error }); continue; }
    let cambiados = [];
    if (ahora.tree !== tree) {
      const c = changed(repo, tree, ahora.tree, {});
      if (c.error) { out.push({ repo, error: c.error }); continue; }
      cambiados = [...c.files, ...(c.papeleo || [])];
    }
    if (!cambiados.length && !anidados.files.length) continue;
    const libres = permitidos.map((p) => path.resolve(repo, p))
      .filter((p) => { try { return !fs.lstatSync(p).isSymbolicLink(); } catch (_) { return true; } })
      .map(conCarpetaCanonica);
    const files = [...new Set([...cambiados, ...anidados.files])]
      .filter((f) => { const k = conCarpetaCanonica(path.join(repo, f)); return !libres.some((l) => mismoArchivo(l, k)); }).sort();
    if (files.length) out.push({ repo, files });
  }
  return out;
}

// El registro de las vueltas congeladas de una sesión, junto a sus copias: se borra con ellas.
const registroDeVueltas = (stateDir, sid) => path.join(raizDeCopias(stateDir), seguro(sid), 'vueltas.jsonl');

/** Las vueltas congeladas de una sesión, en orden: `[{ ts, tipo, etiqueta, repos: [{ repo, tree, copy }] }]`. */
function vueltas(stateDir, sid) {
  let txt = '';
  try { txt = fs.readFileSync(registroDeVueltas(stateDir, sid), 'utf8'); } catch (_) { return []; }
  return txt.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (_) { return null; } }).filter(Boolean);
}

/** La última vuelta congelada de un tipo (`revisores` o `pase`), o null. */
function ultimaVuelta(stateDir, sid, tipo) {
  return vueltas(stateDir, sid).filter((v) => v.tipo === tipo).pop() || null;
}

/**
 * La última vuelta congelada de un tipo en toda la ejecución, o null. Con la vuelta partida entre dos sesiones
 * (`adopt-session`, una sesión relanzada) la congeló la sesión vieja: su registro está en la carpeta de ésa. `sesiones`
 * va con la actual primero (advisor-round.js `sesionesDeLaEjecucion`). De la actual cuenta todo, como `ultimaVuelta`; de
 * las otras, sólo lo congelado desde que arrancó la ejecución (`desde`) y con su historia (`story`): una sesión vieja
 * pudo congelar después la vuelta de otra historia, y una sin historia no se sabe de quién es. Sin `desde` o sin
 * `story`, sólo la sesión actual. Gana la de hora más tarde; a igual hora, la de la sesión actual.
 */
function ultimaVueltaDeLaEjecucion(stateDir, sesiones, tipo, { desde = null, story = null } = {}) {
  const lista = (Array.isArray(sesiones) ? sesiones : []).filter(Boolean);
  if (!lista.length) return null;
  const t0 = Date.parse(desde);
  const conCadena = Number.isFinite(t0) && story != null;
  let mejor = null;
  let mejorT = -Infinity;
  (conCadena ? lista : lista.slice(0, 1)).forEach((sid, k) => {
    for (const v of vueltas(stateDir, sid)) {
      if (v.tipo !== tipo) continue;
      const t = Date.parse(v.ts);
      if (k > 0 && !(Number.isFinite(t) && t >= t0 && v.story != null && String(v.story) === String(story))) continue;
      const tt = Number.isFinite(t) ? t : -Infinity;
      if (mejor === null || tt > mejorT || (k === 0 && tt === mejorT)) { mejor = v; mejorT = tt; }
    }
  });
  return mejor;
}

/**
 * Las vueltas congeladas de la ejecución del marcador, de todos los tipos, en el orden de su hora: las de la sesión `sid`
 * y las de las que pasaron antes por la ejecución (advisor-round.js `sesionesDeLaEjecucion`: la que adoptó o relanzó
 * sigue con los sellos que congeló la anterior). De la actual cuenta todo; de las otras, lo congelado desde que arrancó la
 * ejecución y con su historia, como en `ultimaVueltaDeLaEjecucion`. A igual hora, la de la sesión actual va última (la
 * que gana con `.pop()`). Sin marcador, sin hora de arranque o sin historia, el registro de `sid` tal cual.
 */
function vueltasDelMarcador(stateDir, marker, sid) {
  const propia = String(sid || '').replace(/[/\\]/g, '_');
  if (!marker || typeof marker !== 'object') return vueltas(stateDir, propia);
  const t0 = Date.parse(marker.startedAt);
  const story = marker.storyId != null ? String(marker.storyId) : null;
  const sesiones = require('./advisor-round.js').sesionesDeLaEjecucion(marker, propia).filter(Boolean);
  if (sesiones.length < 2 || !Number.isFinite(t0) || story === null) return vueltas(stateDir, sesiones[0] || propia);
  const todas = [];
  sesiones.forEach((s, k) => {
    vueltas(stateDir, s).forEach((v, i) => {
      const t = Date.parse(v.ts);
      if (k > 0 && !(Number.isFinite(t) && t >= t0 && v.story != null && String(v.story) === story)) return;
      todas.push({ v, t: Number.isFinite(t) ? t : -Infinity, k, i });
    });
  });
  todas.sort((a, b) => a.t - b.t || b.k - a.k || a.i - b.i);
  return todas.map((x) => x.v);
}

/** La última vuelta de revisores sellada con esa `etiqueta` (`rev-iter<n>`) en la ejecución del marcador, o null. */
function vueltaSelladaDelMarcador(stateDir, marker, sid, etiqueta) {
  return vueltasDelMarcador(stateDir, marker, sid).filter((x) => x.tipo === 'revisores' && x.etiqueta === etiqueta).pop() || null;
}

/**
 * La última vuelta congelada de un tipo en la ejecución del marcador: la sesión `sid` y las que pasaron antes por la
 * ejecución (advisor-round.js `sesionesDeLaEjecucion`), desde su arranque y de su historia. Sin marcador, la de `sid`.
 */
function ultimaVueltaDelMarcador(stateDir, marker, sid, tipo) {
  if (!marker || typeof marker !== 'object') return ultimaVuelta(stateDir, sid, tipo);
  const sesiones = require('./advisor-round.js').sesionesDeLaEjecucion(marker, sid);
  return ultimaVueltaDeLaEjecucion(stateDir, sesiones, tipo, { desde: marker.startedAt, story: marker.storyId != null ? marker.storyId : null });
}

/**
 * Una copia de esta sesión, de cualquier vuelta, del mismo repo y el mismo sello, que sigue en disco y pasa `verify`
 * (nadie la tocó): `{ copy, etiqueta }` con la vuelta que la armó, o null. De la más nueva a la más vieja.
 */
function copiaReusable(previas, repo, tree) {
  for (const v of [...previas].reverse()) {
    for (const r of v.repos || []) {
      if (r.repo !== repo || r.tree !== tree || !r.copy) continue;
      let esta = false;
      try { esta = fs.existsSync(r.copy); } catch (_) { esta = false; }
      if (esta && verify(repo, r.copy, tree).ok) return { copy: r.copy, etiqueta: r.reusada_de || v.etiqueta };
    }
  }
  return null;
}

/**
 * Sella y congela cada repo de una vuelta y la anota: `{ repos: [{ repo, tree, copy, reusada_de? }] }` o `{ error }`
 * con el primer motivo. Un repo con una copia de esta sesión del mismo sello que nadie tocó la reusa y anota de qué
 * vuelta salió (historia 8.330): el pase y la primera vuelta de revisores no copian dos veces lo mismo. Una vuelta no se
 * lanza a medias: si un repo falla, se borran las copias que ya se armaron (nunca una reusada). Antes barre las copias
 * de las corridas que ya no están abiertas; una vuelta de revisores nueva borra las copias de las anteriores (al guardar
 * se compara contra la última), menos las que ella misma usa y las de `noBorrar`: las del pase abierto, que lee el
 * marcador quien congela la vuelta. `noBorrar: null` es que no se sabe cuáles son: no se borra ninguna que nombre un pase.
 */
function sealAndFreeze({ stateDir, sid, etiqueta, repos, tipo = 'revisores', story = null, noBorrar = [] }) {
  sweep(stateDir);
  const previas = vueltas(stateDir, sid);
  const out = [];
  const nuevas = [];
  const deshacer = () => { for (const c of nuevas) remover(c); };
  for (const repo of repos) {
    const s = seal(repo);
    if (s.error) { deshacer(); return { error: s.error }; }
    const reusable = copiaReusable(previas, repo, s.tree);
    let copy = reusable && reusable.copy;
    if (!reusable) {
      // la carpeta de esta etiqueta puede existir (la vuelta se relanza) y ser la copia que otra vuelta reusó, que el pase
      // abierto sigue leyendo: no se pisa, la copia nueva va al lado, con el sello en el nombre
      let destino = copyDir(stateDir, sid, etiqueta, repo);
      if (fs.existsSync(destino)) destino = copyDir(stateDir, sid, `${etiqueta}-${s.tree.slice(0, 12)}`, repo);
      const f = freeze(repo, s.tree, destino);
      if (f.error) { deshacer(); return { error: f.error }; }
      copy = f.copy;
      nuevas.push(copy);
    }
    // sin el punto en común con main el sello vale igual: al guardar, lo que trajo main cuenta como cambio
    const pm = puntoComunConMain(repo);
    out.push({ repo, tree: s.tree, copy, ...(pm.sha ? { mainBase: pm.sha } : {}), ...(reusable ? { reusada_de: reusable.etiqueta } : {}) });
  }
  if (tipo === 'revisores') {
    const quedan = new Set(out.map((r) => r.copy));
    const protegidas = Array.isArray(noBorrar) ? noBorrar
      : previas.filter((v) => v.tipo === 'pase').flatMap((v) => (v.repos || []).map((r) => r.copy));
    for (const c of protegidas) if (c) quedan.add(c);
    // también las de una vuelta anterior con la misma etiqueta (relanzada): su copia ya no se compara
    for (const v of previas.filter((x) => x.tipo === 'revisores')) {
      for (const r of v.repos || []) {
        if (!r.copy || quedan.has(r.copy)) continue;
        try { if (fs.existsSync(r.copy)) remover(r.copy); } catch (_) { /* la barre la próxima */ }
      }
    }
  }
  try {
    fs.appendFileSync(registroDeVueltas(stateDir, sid), `${JSON.stringify({ ts: new Date().toISOString(), tipo, etiqueta, story, repos: out })}\n`, 'utf8');
  } catch (e) {
    deshacer();
    return { error: `no pude anotar la vuelta congelada: ${unaLinea(e.message)}` };
  }
  return { repos: out };
}

/**
 * La sección del contexto de los revisores: la copia y el sello de cada repo, y que la carpeta viva no se lee.
 */
function seccionDelContexto(repos) {
  return ['', '## Lo que se revisa: la versión congelada', '',
    'Leé la copia de cada repo, no la carpeta viva: la carpeta viva puede cambiar mientras revisás, y lo que se guarda',
    'se compara con este sello. Las rutas del diff son relativas a la raíz de cada copia.', '',
    ...repos.map((r) => `- ${r.repo} → copia: ${r.copy} (sello ${r.tree})`), ''].join('\n');
}

// La historia de la corrida: no cuentan como cambio su estado (en el frontmatter o en el cuerpo), sus tildes, su Change
// Log, su Dev Agent Record ni sus «Cambios de comportamiento» (declarar una diferencia con main es papeleo: no vuelve a
// los revisores). Tampoco la sección de seguimientos que escribe «Hallazgos» (`pipeline.js write-followups`) después de
// la vuelta: se reconoce por su título entero, no por un prefijo, así que «(AI)» o un título con texto de más siguen
// contando (con el `\b` del patrón de arriba, un título que termina en «)» nunca coincidiría). Cada una de esas
// secciones llega, con sus subtítulos, hasta el próximo título de su nivel o de uno mayor.
const SECCION_DE_PAPELEO = /^(Change Log|Dev Agent Record|Cambios de comportamiento)\b/i;
const SECCION_DE_SEGUIMIENTOS = /^Review Follow-ups \(Advisors\)$/i;
// Lo que «Probar en vivo» deja después de la última vuelta (8.270): en los criterios, la marca
// `@runtime-exempt(DODRT-C8): <motivo>` en cualquiera de sus formas (al final del renglón, entre comillas invertidas, o
// en un renglón propio con su motivo partido en los renglones que siguen; el texto del criterio sigue contando), y en
// cada tanda de `pipelines:` del frontmatter, su estado y lo que le queda pendiente. `files`, `delivers`, `name` y lo
// demás de la tanda siguen contando. Un `#` dentro de un bloque de código no es un título: no corta la sección.
const SECCION_DE_CRITERIOS = /^Acceptance Criteria\b/i;
const CAMPO_DE_LA_TANDA = /^(\s+)(status)\s*:/;
// Lo cubierto y lo pendiente de una tanda (`acs`/`acs_pending`, `tasks`/`tasks_pending`, `tests`/`tests_pending`). Lo
// pendiente es papeleo. Lo cubierto cuenta, salvo lo que sale de lo pendiente de la misma tanda: cerrarla pasa los números
// de `*_pending` a `acs`, `tasks` y `tests` (T-1189). Eso lo compara `mismaHistoriaSinPapeleo` entre las dos versiones; sola,
// `sinPapeleoDeLaHistoria` deja lo cubierto de cada tanda en su texto, ordenado
const LISTA_DE_LA_TANDA = /^(\s+)(acs|tasks|tests)(_pending)?\s*:\s*(.*)$/;
// `runtime_not_verifiable:` del frontmatter: la declaración de los criterios que no se prueban en vivo, que escribe
// «Probar en vivo» después de la última vuelta (T-1201). La firma de la persona y la matriz la controlan, no los
// revisores. Sólo sus claves (`- ac:`, `reason:`, `covered_by:`) y la continuación de un `reason:`: otra clave escondida
// ahí cuenta
const CLAVE_NO_VERIFICABLE = /^(\s+)(?:-\s+)?(ac|reason|covered_by)\s*:/;
// los valores de una lista de la tanda: en línea (`[1, 2]`), un escalar suelto o un renglón `- x`; sin comillas ni comentario
const valoresDeLista = (crudo) => {
  const t = String(crudo).replace(/\s+#.*$/, '').trim();
  const dentro = /^\[(.*)\]$/.exec(t);
  return (dentro ? dentro[1].split(',') : [t]).map((v) => v.trim().replace(/^["']|["']$/g, '').trim()).filter(Boolean);
};
const ordenDeValores = (a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : a.localeCompare(b));
const MARCA = /\s*`?@runtime-exempt\(.*$/;
// la marca de un criterio que saca la pantalla, como palabra suelta: cambiar `@pantalla`, o una marca pegada a otra
// palabra, cuenta
const MARCA_DE_PANTALLA = /\s+`?@sin-pantalla`?(?=\s|$|[.,;:)])/gi;
// las claves de un renglón del enlace `followed_up_by:` (story-format.md §1.2)
const CLAVE_DEL_ENLACE = /^\s*(?:-\s+)?(?:id|date|type|summary|reason)\s*:/;
// La cerca de un bloque, con la regla de Markdown (T-903): abre con tres o más comillas invertidas sin otra después
// (```js, ``````) o con tres o más tildes; cierra sólo con otra del mismo carácter, por lo menos igual de larga y sin
// nada después. Un ``` adentro de un bloque de cuatro no lo cierra, y ```x``` es código en línea. Devuelve el bloque
// abierto (`{ car, largo }`), 'cierra', o null si el renglón no es una cerca que cambie algo. La misma regla que
// pipeline-findings.js `parseFollowupsSection`
const CERCA = /^\s*(`{3,}|~{3,})(.*)$/;
function cercaDelBloque(linea, abierto) {
  const m = CERCA.exec(linea);
  if (!m) return null;
  const [, marca, resto] = m;
  if (!abierto) return marca[0] === '`' && resto.includes('`') ? null : { car: marca[0], largo: marca.length };
  return marca[0] === abierto.car && marca.length >= abierto.largo && !resto.trim() ? 'cierra' : null;
}
// Los renglones de cerca que abren un bloque que nunca se cierra: no cuentan como cerca. Un bloque roto (un ``` suelto
// en el Change Log, o anidado del mismo largo) dejaría todo lo que sigue adentro, y un criterio cambiado después no
// contaría. Se ignora la cerca que abre el que no cierra y se vuelve a emparejar, hasta que no quede ninguno abierto
function cercasQueNoCierran(lineas) {
  const ignorar = new Set();
  for (let vuelta = 0; vuelta <= lineas.length; vuelta++) {
    let abierto = null;
    let desde = -1;
    for (const [i, l] of lineas.entries()) {
      if (ignorar.has(i)) continue;
      const c = cercaDelBloque(l, abierto);
      if (c === 'cierra') abierto = null;
      else if (c) { abierto = c; desde = i; }
    }
    if (!abierto) return ignorar;
    ignorar.add(desde);
  }
  return ignorar;
}
// lo que corta el motivo partido de una marca: un renglón en blanco, sin sangría, otro criterio o elemento, un bloque
const CORTA_EL_MOTIVO = /^\s*$|^\S|^\s*(\d+\.|[-*+])\s|^\s*(```|~~~)/;
function sinPapeleoDeLaHistoria(txt, { listas = null } = {}) {
  const out = [];
  let nivel = 0;
  let criterios = false;
  let enBloque = false;
  let bloque = null;           // el bloque de código abierto: su cerca (cercaDelBloque)
  let motivoAbierto = false;   // la marca ocupó su renglón: los renglones con sangría que siguen son su motivo
  // el fin de renglón no es contenido: write-followups puede escribir con el de la historia o con `\n` (T-858)
  const lineas = String(txt).replace(/\r\n/g, '\n').split('\n');
  const noSonCerca = cercasQueNoCierran(lineas);
  // los renglones en blanco antes de un título y los del final de la historia no son contenido: write-followups agrega uno
  // antes de su título (T-858). Se sacan antes de cada título que queda, no al entrar a una sección de papeleo: así una
  // sección de papeleo agregada en el medio de la historia no se lleva el blanco que separa la anterior de la siguiente
  const sinBlancosAlFinal = () => { while (out.length && !out[out.length - 1].trim()) out.pop(); };
  const conFrontmatter = lineas[0] === '---';
  let enFrontmatter = conFrontmatter;
  let enPipelines = false;
  let enArchivos = false;      // `files_to_modify` / `files_to_create`: sumar o sacar una prueba no cambia lo revisado
  let campoDeLaTanda = null;   // la sangría del campo que se saca, con sus renglones de continuación
  let listaDeLaTanda = null;   // el campo que se está leyendo: `{ clave, pendiente }`
  let cuentas = null;          // lo de la tanda abierta: su sangría, su número y lo de cada clave
  let sangriaDeTanda = null;   // la sangría de los renglones que abren cada tanda (`- name:` o `a:`)
  let tanda = -1;              // el número de la tanda que se está leyendo, contando todas, tengan listas o no
  let enEnlace = false;        // `followed_up_by:`: el enlace a la historia que la sigue, que escribe el arnés
  let noVerificable = null;    // `runtime_not_verifiable:`: null, o la sangría de su último `reason:` (-1 sin ninguno)
  const { isTestPath } = require('./atdd-order.js');
  // la tanda que termina: con `listas`, lo suyo va ahí (en el orden de las tandas); sin `listas`, lo cubierto de cada
  // clave queda en el texto, en su lugar y ordenado. Lo pendiente no queda en ningún texto
  const cerrarLaTanda = () => {
    if (!cuentas) return;
    if (listas) listas.push({ tanda: cuentas.tanda, porClave: cuentas.porClave });
    else {
      for (const clave of ['acs', 'tasks', 'tests']) {
        const vs = cuentas.porClave.get(clave);
        if (vs && vs.cubiertos.size) out.push(`${' '.repeat(cuentas.sangria)}${clave}: [${[...vs.cubiertos].sort(ordenDeValores).join(', ')}]`);
      }
    }
    cuentas = null;
  };
  const sumar = ({ clave, pendiente }, valores) => {
    if (!cuentas.porClave.has(clave)) cuentas.porClave.set(clave, { cubiertos: new Set(), pendientes: new Set() });
    for (const v of valores) cuentas.porClave.get(clave)[pendiente ? 'pendientes' : 'cubiertos'].add(v);
  };
  for (const [i, l] of lineas.entries()) {
    if (enFrontmatter) {
      if (i > 0 && l === '---') { cerrarLaTanda(); enFrontmatter = false; out.push(l); continue; }
      // una lista escrita a la misma sangría que su campo (`- id: …`) sigue siendo del campo
      if (/^\S/.test(l) && !(enEnlace && /^- /.test(l))) {
        cerrarLaTanda();
        enPipelines = /^pipelines\s*:/.test(l); sangriaDeTanda = null; enArchivos = /^files_to_(modify|create)\s*:/.test(l); campoDeLaTanda = null;
        listaDeLaTanda = null;
        enEnlace = /^followed_up_by\s*:/.test(l);
        noVerificable = /^runtime_not_verifiable\s*:\s*$/.test(l) ? -1 : null;
        if (noVerificable !== null) continue;
      }
      // dentro del enlace, sólo sus claves: otra clave escondida ahí (un `files_to_create:` sangrado) cuenta
      if (enEnlace && !/^followed_up_by\s*:/.test(l) && !CLAVE_DEL_ENLACE.test(l)) enEnlace = false;
      if (enEnlace) continue;
      if (noVerificable !== null) {
        const clave = CLAVE_NO_VERIFICABLE.exec(l);
        if (clave) { noVerificable = clave[2] === 'reason' ? clave[1].length : -1; continue; }
        // la razón partida en los renglones de abajo (o un bloque `>`/`|`): más sangrados que su clave, o en blanco
        // Un renglón que parece una clave o un elemento de lista no es razón: cuenta (un lector suelto lo tomaría por clave)
        if (noVerificable >= 0 && (!l.trim() || (l.match(/^(\s*)/)[1].length > noVerificable && !/^\s*([A-Za-z_][\w-]*\s*:|-\s)/.test(l)))) continue;
        noVerificable = null;
      }
      // un archivo de prueba de la lista de archivos (el mismo criterio de «qué es una prueba» que el orden de ATDD): las
      // vueltas lo suman al escribir la prueba de un hallazgo. Un archivo de código, o cualquier otro campo, sigue contando
      if (enArchivos) {
        const item = l.match(/^\s+-\s+["']?([^"'#\s]+)["']?\s*(#.*)?$/);
        if (item && isTestPath(item[1])) continue;
      }
      if (enPipelines) {
        const sangria = l.match(/^(\s*)/)[1].length;
        // su continuación: más sangrada, o una lista escrita a la misma sangría que el campo (también es YAML válido)
        if (campoDeLaTanda !== null && l.trim() && (sangria > campoDeLaTanda || (sangria === campoDeLaTanda && /^\s*- /.test(l)))) {
          if (listaDeLaTanda) sumar(listaDeLaTanda, valoresDeLista(l.replace(/^\s*-\s*/, '')));
          continue;
        }
        campoDeLaTanda = null;
        listaDeLaTanda = null;
        // la tanda termina en un renglón menos sangrado que sus campos (la próxima tanda, o el fin de `pipelines:`)
        if (cuentas && l.trim() && sangria < cuentas.sangria) cerrarLaTanda();
        // cada renglón a la sangría de la primera tanda abre otra: así las tandas se emparejan por su lugar (el renglón
        // `pipelines:` mismo no es una tanda)
        if (l.trim() && sangria > 0 && !/^\s*#/.test(l)) {
          if (sangriaDeTanda === null) sangriaDeTanda = sangria;
          if (sangria === sangriaDeTanda) tanda += 1;
        }
        const lista = l.match(LISTA_DE_LA_TANDA);
        if (lista) {
          if (cuentas && cuentas.sangria !== lista[1].length) cerrarLaTanda();
          if (!cuentas) cuentas = { sangria: lista[1].length, porClave: new Map(), tanda };
          campoDeLaTanda = lista[1].length;
          listaDeLaTanda = { clave: lista[2], pendiente: !!lista[3] };
          sumar(listaDeLaTanda, valoresDeLista(lista[4]));
          continue;
        }
        const campo = l.match(CAMPO_DE_LA_TANDA);
        if (campo) { campoDeLaTanda = campo[1].length; continue; }
      }
    }
    const titulo = !enBloque && l.match(/^(#{1,6})\s+(.*)$/);
    if (titulo) {
      const n = titulo[1].length;
      const nombre = titulo[2].trim();
      if (nivel && n <= nivel) nivel = 0;
      if (!nivel && n === 2 && (SECCION_DE_PAPELEO.test(nombre) || SECCION_DE_SEGUIMIENTOS.test(nombre))) nivel = n;
      if (n <= 2) criterios = n === 2 && SECCION_DE_CRITERIOS.test(nombre);
    }
    const cerca = noSonCerca.has(i) ? null : cercaDelBloque(l, bloque);
    if (cerca === 'cierra') bloque = null;
    else if (cerca) bloque = cerca;
    enBloque = !!bloque;
    if (nivel) continue;
    if (/^\**status\**\s*:/i.test(l)) continue;
    let sinMarca = l;
    if (criterios && !enBloque) {
      if (motivoAbierto && !CORTA_EL_MOTIVO.test(l)) continue;
      motivoAbierto = false;
      if (MARCA.test(l)) {
        sinMarca = l.replace(MARCA, '');
        // la marca sola en su renglón: el renglón entero es papeleo, y su motivo puede seguir abajo
        if (!sinMarca.trim()) { motivoAbierto = true; continue; }
      }
      // la marca `@sin-pantalla` de un criterio la pone «Probar en vivo»: papeleo
      sinMarca = sinMarca.replace(MARCA_DE_PANTALLA, '');
    }
    if (titulo) sinBlancosAlFinal();
    out.push(sinMarca.replace(/^(\s*[-*]\s*)\[[ xX]\]/, '$1[ ]'));
  }
  sinBlancosAlFinal();
  return out.join('\n');
}

/**
 * ¿Las dos versiones de la historia son la misma sin su papeleo? Lo de `sinPapeleoDeLaHistoria`, y en cada tanda lo
 * cubierto de ahora (`acs`, `tasks`, `tests`) es lo cubierto de antes más, a lo sumo, lo que antes estaba pendiente en esa
 * misma tanda (T-1189). Sacar algo de lo cubierto, o cubrir algo que no estaba en la tanda, cuenta.
 */
function mismaHistoriaSinPapeleo(antes, ahora) {
  const la = [];
  const lb = [];
  if (sinPapeleoDeLaHistoria(antes, { listas: la }) !== sinPapeleoDeLaHistoria(ahora, { listas: lb })) return false;
  // por el número de la tanda (el texto sin papeleo es el mismo: las tandas son las mismas, en el mismo orden). Una tanda
  // sin listas tiene todo vacío: cubrir ahí algo pendiente de otra tanda cuenta
  const porTanda = (ls) => {
    const m = new Map();
    for (const { tanda, porClave } of ls) {
      if (!m.has(tanda)) m.set(tanda, new Map());
      for (const [clave, vs] of porClave) {
        if (!m.get(tanda).has(clave)) m.get(tanda).set(clave, { cubiertos: new Set(), pendientes: new Set() });
        const d = m.get(tanda).get(clave);
        for (const v of vs.cubiertos) d.cubiertos.add(v);
        for (const v of vs.pendientes) d.pendientes.add(v);
      }
    }
    return m;
  };
  const ma = porTanda(la);
  const mb = porTanda(lb);
  const vacio = { cubiertos: new Set(), pendientes: new Set() };
  return [...new Set([...ma.keys(), ...mb.keys()])].every((t) => ['acs', 'tasks', 'tests'].every((clave) => {
    const x = (ma.get(t) && ma.get(t).get(clave)) || vacio;
    const y = (mb.get(t) && mb.get(t).get(clave)) || vacio;
    return [...x.cubiertos].every((v) => y.cubiertos.has(v)) && [...y.cubiertos].every((v) => x.cubiertos.has(v) || x.pendientes.has(v));
  }));
}

// El renglón de la historia en el estado del sprint (`<épica>-<número>-…: <estado>   # comentario`): la clave sale del
// `story:` del frontmatter, sin comillas, y tiene que ser `<épica>.<número>`; si no, no hay clave y no se perdona nada.
function claveDeLaHistoria(txt) {
  const fm = String(txt || '').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const m = fm && fm[1].match(/^story:\s*["']?([^"'\s#]+)["']?\s*(?:#.*)?$/m);
  return m && /^\d+\.\d+$/.test(m[1]) ? `${m[1].replace('.', '-')}-` : null;
}
// El renglón propio empieza con la clave y no sigue con `<número>-`: ése es el de una sub-historia (`9-9-1-…`), que cuenta.
const sinRenglonDeLaHistoria = (txt, clave) => String(txt).split('\n')
  .filter((l) => { const t = l.trimStart(); return !(t.startsWith(clave) && !/^\d+-/.test(t.slice(clave.length))); }).join('\n');

/**
 * Los archivos que difieren entre dos sellos de un repo: `{ files, papeleo }` o `{ error }`. Papeleo es lo que no cuenta
 * para el ok de guardar (`esPapeleoDeLaHuella`), `tasks/todo.md`, la historia de la corrida (`storyRel`, relativa al
 * repo) cuando sólo cambió su estado, sus tildes, su Change Log, su Dev Agent Record, sus «Cambios de comportamiento» o
 * su sección de seguimientos, los tres informes de su guía del tester por su ruta exacta (save-ok.js
 * `papeleoDeLaHistoria`, también en una carpeta oculta), y el `sprint-status.yaml` de la carpeta de la historia cuando sólo cambió el renglón de
 * esa historia (lo pasa a review el cierre). Si el estado del sprint no está en alguno de los dos sellos, o la historia no
 * dice qué número es, cuenta como cambio.
 * Con `mainAntes` y `mainAhora` (el punto en común con main del sello y el de ahora, distintos: la rama trajo main), un
 * archivo que ahora es igual al de `mainAhora` va a `deMain`: el pedido no lo cambia respecto de main, aunque la foto
 * revisada trajera otra versión (una rama apilada sobre otra historia que ya entró a main). En el estado del sprint,
 * sin el renglón de la historia. Un archivo que la corrida cambió, y que no quedó igual al de main, cuenta aunque main
 * también lo haya cambiado; también lo escrito a mano al resolver un choque. De esos, los que son lo revisado más una
 * fusión limpia de main (`fusionLimpia`, la regla de la constancia de controles) se nombran además en `mezclaLimpia` (sólo si hay):
 * siguen contando, y quien compara decide (la vuelta de main de «Preparar», que no cuenta para el tope ni pide firma).
 * Los que son esa mezcla con un choque resuelto a mano y nada más (`choqueResuelto`) se nombran en `choqueResuelto`,
 * `[{ f, renglones }]`, con los renglones de lo resuelto: también siguen contando, y la vuelta de main los revisa.
 * Con `comentarios` (historia 8.217), un archivo con el mismo modo en los dos árboles cuyo cambio no pide otra vuelta
 * (sólo comentarios o espacios, lib/change-kind.js; también textos si el dueño eligió que no la pidan,
 * lib/review-change-policy.js) va a `comentarios` y no a `files`; cualquier error al mirarlo lo deja en `files`. Sin la
 * opción, la salida no trae ese campo.
 */
/**
 * Lo que cuenta del archivo de intención de la historia (`<historia>.intent.md`): su encabezado (el objetivo y los
 * resultados, lo que guía al agente), sin su estado. El cuerpo (las tablas de preguntas abiertas y decisiones reservadas,
 * con sus respuestas) es el registro de lo que se preguntó y se decidió: papeleo. Sin encabezado, el archivo entero.
 */
function encabezadoDeLaIntencion(txt) {
  const lineas = String(txt).split('\n');
  if (lineas[0] !== '---') return String(txt);
  const fin = lineas.indexOf('---', 1);
  if (fin < 0) return String(txt);
  return lineas.slice(1, fin).filter((l) => !/^status\s*:/.test(l)).join('\n');
}

/**
 * ¿Lo de ahora es lo revisado más una fusión limpia de main? La misma regla que la constancia de controles
 * (scripts/lib/refresh-after-main.js): `git merge-file` con lo de main de ahora como actual, lo de main del sello como
 * ancestro y lo revisado como otro, sin choques, da exactamente lo de ahora. Cada entrada es la de `ls-tree` («<modo>
 * <tipo> <objeto>»); las cuatro tienen que ser archivos comunes, lo revisado, lo de main y lo de ahora con el mismo
 * modo, y main tiene que haber cambiado el archivo. Lo escrito a mano al resolver un choque, o un cambio propio después
 * de la vuelta, no da lo mismo y cuenta. Cualquier duda (un archivo nuevo o borrado, binario, un error de git) es no.
 */
function fusionLimpia(repo, rel, { revisado, antes, main, ahora }) {
  const partes = (e) => { const m = /^(100644|100755) blob ([0-9a-f]{40,64})$/.exec(String(e || '').trim()); return m ? { modo: m[1], obj: m[2] } : null; };
  const [r, o1, o2, b] = [revisado, antes, main, ahora].map(partes);
  if (!r || !o1 || !o2 || !b) return false;
  if (r.modo !== b.modo || o2.modo !== b.modo) return false;
  if (o1.obj === o2.obj) return false;
  const e = entornoDeGit();
  const env = e.idiomaFijo(e.sinGitDelPadre(process.env), {});
  let tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fusion-limpia-'));
    const archivo = (nombre, obj) => {
      const f = path.join(tmp, nombre);
      fs.writeFileSync(f, e.gitOrThrow(repo, ['cat-file', 'blob', obj], { env, binary: true }));
      return f;
    };
    // cortado por el tope, no es una fusión limpia
    const m = e.runGit(null, ['merge-file', '-p', '-q', archivo('actual', o2.obj), archivo('ancestro', o1.obj), archivo('otro', r.obj)], { env, binary: true });
    if (!m.ok) return false;
    const h = e.runGit(repo, ['hash-object', '--stdin'], { env, input: m.raw });
    return h.ok && h.out === b.obj;
  } catch (_) {
    return false;
  } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* es temporal */ } }
  }
}

// El largo de las marcas del choque que pide `choqueResuelto`: con el de siempre (7), un archivo que trae `=======`
// propio partiría mal el resultado
const MARCA_DEL_CHOQUE = 41;

/**
 * ¿Lo de ahora es lo revisado juntado con main, con el choque resuelto a mano y nada más (T-872)? La misma mezcla que
 * `fusionLimpia`, pero con choques: todo lo que la mezcla deja fuera de los choques tiene que estar igual y en el mismo
 * orden en lo de ahora, y lo único distinto es lo escrito en el lugar de cada choque. Devuelve los renglones de lo de
 * ahora que ocupa cada choque resuelto, `[{ desde, hasta }]` (desde 1; `hasta < desde` si el choque se resolvió
 * borrando todo), o null si no es ese caso: sin choques (eso es `fusionLimpia`), un cambio propio fuera de los choques,
 * un archivo nuevo, borrado, binario o con otro modo, o un error. Lo resuelto lo revisa la vuelta de main; el resto del
 * pedido ya está revisado.
 */
function choqueResuelto(repo, rel, { revisado, antes, main, ahora }) {
  const partes = (e) => { const m = /^(100644|100755) blob ([0-9a-f]{40,64})$/.exec(String(e || '').trim()); return m ? { modo: m[1], obj: m[2] } : null; };
  const [r, o1, o2, b] = [revisado, antes, main, ahora].map(partes);
  if (!r || !o1 || !o2 || !b) return null;
  if (r.modo !== b.modo || o2.modo !== b.modo || o1.obj === o2.obj) return null;
  const e = entornoDeGit();
  const env = e.idiomaFijo(e.sinGitDelPadre(process.env), {});
  let tmp = null;
  try {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'choque-resuelto-'));
    const leerObj = (obj) => e.gitOrThrow(repo, ['cat-file', 'blob', obj], { env, binary: true });
    const archivo = (nombre, obj) => { const f = path.join(tmp, nombre); fs.writeFileSync(f, leerObj(obj)); return f; };
    const m = e.runGit(null, ['merge-file', '-p', '-q', `--marker-size=${MARCA_DEL_CHOQUE}`,
      archivo('actual', o2.obj), archivo('ancestro', o1.obj), archivo('otro', r.obj)], { env, binary: true });
    // 0: sin choques (fusionLimpia); negativo o una señal: error
    if (m.error || m.status === null || m.status <= 0 || m.status > 127) return null;
    const texto = m.raw.toString('latin1');
    const ahoraTxt = leerObj(b.obj).toString('latin1');
    if (texto.includes('\0') || ahoraTxt.includes('\0')) return null;
    // los tramos fijos (lo que la mezcla dejó fuera de los choques) y, entre cada dos, un choque
    const [abre, medio, cierra] = ['<', '=', '>'].map((c) => c.repeat(MARCA_DEL_CHOQUE));
    const fijos = [''];
    let enChoque = false;
    for (const renglon of texto.split(/(?<=\n)/)) {
      const sin = renglon.replace(/\r?\n$/, '');
      if (!enChoque && (sin === abre || sin.startsWith(`${abre} `))) { enChoque = true; continue; }
      if (enChoque) {
        if (sin === cierra || sin.startsWith(`${cierra} `)) { enChoque = false; fijos.push(''); }
        continue;
      }
      if (sin === medio) return null;
      fijos[fijos.length - 1] += renglon;
    }
    if (enChoque || fijos.length < 2) return null;
    // lo de ahora: el primer tramo al principio, el último al final, y los del medio en orden (el primero que aparece
    // deja más lugar a los que siguen). Un choque resuelto con renglones enteros: cada hueco empieza y termina en un
    // fin de renglón
    const ultimo = fijos[fijos.length - 1];
    if (!ahoraTxt.startsWith(fijos[0]) || !ahoraTxt.endsWith(ultimo) || fijos[0].length + ultimo.length > ahoraTxt.length) return null;
    const fin = ahoraTxt.length - ultimo.length;
    const huecos = [];
    let pos = fijos[0].length;
    for (let i = 1; i < fijos.length - 1; i++) {
      const j = ahoraTxt.indexOf(fijos[i], pos);
      if (j < 0 || j + fijos[i].length > fin) return null;
      huecos.push([pos, j]);
      pos = j + fijos[i].length;
    }
    huecos.push([pos, fin]);
    // el final del archivo también cierra un renglón, aunque no termine en un salto
    const alInicio = (x) => x === 0 || x === ahoraTxt.length || ahoraTxt[x - 1] === '\n';
    if (!huecos.every(([x, y]) => alInicio(x) && alInicio(y))) return null;
    const renglonDe = (x) => ahoraTxt.slice(0, x).split('\n').length;
    const ultimoRenglon = (y) => (y === ahoraTxt.length && y > 0 && ahoraTxt[y - 1] !== '\n' ? renglonDe(y) : renglonDe(y) - 1);
    return huecos.map(([x, y]) => ({ desde: renglonDe(x), hasta: y > x ? ultimoRenglon(y) : renglonDe(y) - 1 }));
  } catch (_) {
    return null;
  } finally {
    if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* es temporal */ } }
  }
}

// la huella de una maqueta, la misma que anota su aprobación (mockup.js `mockupHash`): sin cargar ese guion, que trae
// lo de la corrida a quien sólo compara árboles
function huellaDeLaMaqueta(html) {
  return require('crypto').createHash('sha256').update(String(html).replace(/\r\n/g, '\n'), 'utf8').digest('hex');
}

function changed(repo, treeA, treeB, { storyRel, tanda, mainAntes = null, mainAhora = null, comentarios = false } = {}) {
  if (treeA === treeB) return { files: [], papeleo: [], deMain: [], ...(comentarios ? { comentarios: [] } : {}) };
  const d = git(['-C', repo, 'diff-tree', '-r', '-z', '--no-renames', treeA, treeB]);
  if (!d.ok) return { error: `no pude comparar ${repo} entre ${treeA} y ${treeB}: ${unaLinea(d.err)}` };
  const { MODO_DE_LA_RAMA, esPapeleoDeLaHuella, esEvidenciaEnVivo, esCapturaDelPorton, esGuionEnVivo, papeleoDeLaHistoria, estadoDelSprintDe, maquetaDeLaHistoria } = require('./save-ok.js');
  const partes = d.crudo.split('\0');
  const files = [];
  const papeleo = [];
  const deMain = [];
  const movidos = [];
  const soloComentarios = (rel, modoA, modoB) => {
    if (!comentarios || modoA !== modoB) return false;
    try {
      const a = contenidoDelSello(repo, treeA, rel);
      const b = contenidoDelSello(repo, treeB, rel);
      if (a.error || b.error || a.modo !== b.modo) return false;
      // el lector no tiene tope de tiempo: un archivo grande cuenta como cambio, como en el gancho de cada edición
      if (a.buf.length > TOPE_DEL_LECTOR || b.buf.length > TOPE_DEL_LECTOR) return false;
      const t = require('./change-kind.js').queCambio(a.buf, b.buf, { archivo: rel });
      return !require('./review-change-policy.js').pideVuelta(t.tipo);
    } catch (_) { return false; }
  };
  const leer = (t, rel) => { const r = git(['-C', repo, 'show', `${t}:${rel}`]); return r.ok ? r.crudo : null; };
  // el estado del sprint de la historia: el de su carpeta o el más cercano hacia arriba, en cualquiera de los dos sellos
  // (un índice en `.specs/` con las historias en `.specs/<tema>/`). Lo que no se pudo leer no está: cuenta como cambio
  const estaEnUnSello = (rel) => !!entradaEnElArbol(repo, treeA, rel) || !!entradaEnElArbol(repo, treeB, rel);
  const estadoDelSprint = storyRel ? estadoDelSprintDe(storyRel, estaEnUnSello) : null;
  // la maqueta de la historia, sus capturas y su aprobación: papeleo sólo con la aprobación vigente en el sello de ahora
  // (la huella aprobada es la de la maqueta de ese sello). La guía del tester puede pedir corregirla y aprobarla de nuevo
  // en «Preparar», después de la última vuelta; una maqueta sin aprobar, o cambiada después, sigue contando
  const maqueta = storyRel ? maquetaDeLaHistoria(repo, path.join(repo, storyRel)) : null;
  let vigente;
  const maquetaVigente = () => {
    if (vigente === undefined) {
      vigente = false;
      try {
        const ap = JSON.parse(leer(treeB, maqueta.aprobacion));
        const html = leer(treeB, maqueta.html);
        vigente = !!ap && ap.schema === 1 && /^[0-9a-f]{64}$/.test(String(ap.sha256)) && html !== null
          && ap.file === path.posix.basename(maqueta.html) && huellaDeLaMaqueta(html) === ap.sha256;
      } catch (_) { vigente = false; }
    }
    return vigente;
  };
  const intencion = storyRel && /\.md$/.test(storyRel) ? storyRel.replace(/\.md$/, '.intent.md') : null;
  // la guía de la prueba a mano de ESTA historia, que qa-guide.js arma desde ella (`<su carpeta qa>/<historia>-guia-qa.html`)
  // y se regenera con cada vuelta. Sólo ésa: otra `-guia-qa.html` del repo puede ser una página que la app sirve
  let guiaDeLaHistoria = null;
  if (storyRel) {
    try {
      const qa = require('./qa-dir.js').qaDirFor(path.join(repo, storyRel));
      guiaDeLaHistoria = path.relative(repo, path.join(qa, `${path.posix.basename(storyRel, '.md')}-guia-qa.html`)).split(path.sep).join('/');
    } catch (_) { guiaDeLaHistoria = null; }
  }
  // los tres informes de la guía del tester de ESTA historia (DODRT-C7 los pide después de la última vuelta), por su ruta
  // exacta y como archivos comunes, también en una carpeta oculta (`.specs/<tema>/qa/`, T-861). La regla de las carpetas
  // ocultas no se afloja: otro archivo ahí, o la guía de otra historia, sigue contando
  const informesDeLaHistoria = new Set(storyRel ? papeleoDeLaHistoria(repo, path.join(repo, storyRel)).qa : []);
  const comunEnLosDos = (meta) => [meta[0], meta[1]].filter((m) => m && m !== '000000').every((m) => m === '100644' || m === '100755');
  // la entrada de una ruta en un árbol: modo, tipo y objeto («» si no existe, null si no se pudo leer). Así cuentan también
  // un cambio de permisos y el puntero de un submódulo, que el contenido solo no muestra
  const entrada = (t, rel) => entradaEnElArbol(repo, t, rel);
  const trajoMain = (rel, sinPropio = null) => {
    if (!mainAntes || !mainAhora || mainAntes === mainAhora) return false;
    // lo que no se pudo leer no es «igual»: cuenta como cambio
    const igual = (tx, ty) => {
      const x = entrada(tx, rel);
      const y = entrada(ty, rel);
      if (x === null || y === null) return false;
      if (x === y) return true;
      // el estado del sprint: el mismo modo y tipo, y el mismo texto sin el renglón de la historia
      if (!sinPropio || !x || !y || x.split(' ').slice(0, 2).join(' ') !== y.split(' ').slice(0, 2).join(' ')) return false;
      const a = leer(tx, rel);
      const b = leer(ty, rel);
      return a !== null && b !== null && sinPropio(a) === sinPropio(b);
    };
    // ahora igual al de main: el pedido no cambia ese archivo, venga de donde venga la versión de la foto
    return igual(treeB, mainAhora);
  };
  const mezclado = (rel) => !!mainAntes && !!mainAhora && mainAntes !== mainAhora
    && fusionLimpia(repo, rel, { revisado: entrada(treeA, rel), antes: entrada(mainAntes, rel), main: entrada(mainAhora, rel), ahora: entrada(treeB, rel) });
  const chocado = (rel) => (!!mainAntes && !!mainAhora && mainAntes !== mainAhora
    ? choqueResuelto(repo, rel, { revisado: entrada(treeA, rel), antes: entrada(mainAntes, rel), main: entrada(mainAhora, rel), ahora: entrada(treeB, rel) }) : null);
  // lo que el arnés escribe del modo de trabajo cuando se elige, o se cambia, después de la vuelta: un registro nuevo de la
  // rama, nombrado por su contenido (uno que ya estaba y cambió cuenta), y la constancia de la tanda de esta ejecución
  // (`tanda`, null sin tandas; sin decirla, ninguna), con el nombre que le pone run-mode.js `stampPath`. La de otra tanda
  // cuenta. Y de la suya sólo se perdona que haya cambiado el modo elegido: cualquier otro dato (lo que sumaron las reglas,
  // que el portón lee; la base; uno que el arnés agregue después) tiene que ser el que vieron los revisores. Una que recién
  // aparece puede traer su base y nada más; una borrada cuenta
  const constancia = storyRel && tanda !== undefined
    && `.tycon/work-mode-choices/historias/${crypto.createHash('sha256').update(`${storyRel}\n${tanda == null ? '' : tanda}`).digest('hex').slice(0, 16)}.json`;
  const cambioSoloElModo = (rel, nueva) => {
    try {
      const [a, b] = [nueva ? {} : JSON.parse(leer(treeA, rel)), JSON.parse(leer(treeB, rel))];
      const resto = (c) => JSON.stringify(Object.keys(c).filter((k) => !DATOS_DEL_MODO.includes(k) && !(nueva && k === 'base')).sort().map((k) => [k, c[k]]));
      return JSON.stringify(a.registro) !== JSON.stringify(b.registro) && resto(a) === resto(b);
    } catch (_) { return false; }
  };
  const delModo = (rel, meta) => {
    if (meta[1] !== '100644') return false;
    const nuevo = meta[0] === '000000';
    if (rel === constancia) return cambioSoloElModo(rel, nuevo);
    return nuevo && MODO_DE_LA_RAMA.test(rel) && path.posix.basename(rel) === require('./signed-record-folder.js').nombreDe(String(leer(treeB, rel)).replace(/\n$/, ''));
  };
  const mezclaLimpia = [];
  const choques = [];
  for (let i = 0; i + 1 < partes.length; i += 2) {
    const meta = partes[i].replace(/^:/, '').split(' ');
    const rel = partes[i + 1];
    if (!rel) continue;
    const modo = meta[1] && meta[1] !== '000000' ? meta[1] : meta[0];
    let esPapeleo;
    if (storyRel && rel === storyRel) {
      // la historia de la corrida, por su regla: la lista de papeleo la daría por papeleo entera (`specs/`)
      const a = leer(treeA, rel);
      const b = leer(treeB, rel);
      esPapeleo = a !== null && b !== null && mismaHistoriaSinPapeleo(a, b);
    } else if (intencion && rel === intencion) {
      // el archivo de intención de la historia: cuenta su encabezado; las respuestas de sus tablas son papeleo
      const a = leer(treeA, rel);
      const b = leer(treeB, rel);
      esPapeleo = a !== null && b !== null && encabezadoDeLaIntencion(a) === encabezadoDeLaIntencion(b);
    } else if (rel === estadoDelSprint) {
      // el estado del sprint: sólo el renglón de la historia de la corrida, con el número que dice la historia de ahora
      const clave = claveDeLaHistoria(leer(treeB, storyRel));
      const a = leer(treeA, rel);
      const b = leer(treeB, rel);
      esPapeleo = !!clave && a !== null && b !== null && sinRenglonDeLaHistoria(a, clave) === sinRenglonDeLaHistoria(b, clave);
    } else {
      // la salida o la captura de un humo, una captura del portón de navegador o el guion de la prueba en vivo, que su
      // registro o su índice nombran con la misma huella: corren después de los revisores y dejan esa evidencia; no es código
      esPapeleo = rel === 'tasks/todo.md' || (rel === guiaDeLaHistoria && modo !== '120000') || esPapeleoDeLaHuella(rel, modo)
        || (informesDeLaHistoria.has(rel) && comunEnLosDos(meta))
        || (!!maqueta && maqueta.es(rel) && comunEnLosDos(meta) && maquetaVigente())
        || esEvidenciaEnVivo(repo, rel) || esCapturaDelPorton(repo, rel)
        || (modo !== '120000' && esGuionEnVivo(repo, rel)) || delModo(rel, meta);
    }
    if (esPapeleo) papeleo.push(rel);
    else if (trajoMain(rel, rel === estadoDelSprint && storyRel ? (t) => sinRenglonDeLaHistoria(t, claveDeLaHistoria(leer(treeB, storyRel)) || '\0') : undefined)) deMain.push(rel);
    else if (soloComentarios(rel, meta[0], meta[1])) movidos.push(rel);
    else {
      files.push(rel);
      if (mezclado(rel)) mezclaLimpia.push(rel);
      else {
        const renglones = chocado(rel);
        if (renglones) choques.push({ f: rel, renglones });
      }
    }
  }
  return { files, papeleo, deMain, ...(mezclaLimpia.length ? { mezclaLimpia } : {}), ...(choques.length ? { choqueResuelto: choques } : {}),
    ...(comentarios ? { comentarios: movidos } : {}) };
}

/**
 * Un archivo tal como quedó en un sello: `{ modo, buf }` (los bytes crudos) o `{ error }`. Sólo un archivo común
 * (`100644` o `100755`): un enlace o un submódulo no se leen como texto. `timeout`, en ms, para cada `git`.
 */
function contenidoDelSello(repo, tree, rel, { timeout } = {}) {
  const e = entornoDeGit();
  const opts = { env: e.idiomaFijo(e.sinGitDelPadre(process.env), {}), maxBuffer: 8 * 1024 * 1024, ...(timeout ? { timeout } : {}) };
  const ls = e.runGit(repo, ['ls-tree', '-z', tree, '--', rel], opts);
  if (!ls.ok) return { error: `no pude leer ${rel} en el sello: ${unaLinea(ls.err)}` };
  const m = /^(\d{6}) blob ([0-9a-f]{40,64})\t/.exec(ls.raw);
  if (!m) return { error: `${rel} no está en el sello como archivo` };
  if (m[1] !== '100644' && m[1] !== '100755') return { error: `${rel} no es un archivo común en el sello (${m[1]})` };
  const cat = e.runGit(repo, ['cat-file', 'blob', m[2]], { ...opts, binary: true });
  if (!cat.ok) return { error: `no pude leer ${rel} en el sello: ${unaLinea(cat.err)}` };
  return { modo: m[1], buf: cat.raw };
}

/**
 * Qué cambió adentro del archivo del disco respecto de lo sellado (lib/change-kind.js): `{ tipo, motivo, visibles? }`,
 * o null si no se puede comparar (no es un archivo común, pasa de `topeBytes`, no está en el sello, cambió su bit de
 * ejecución, no se leyó). null cuenta como código.
 */
function tipoContraElSello(repo, tree, abs, { timeout, topeBytes = TOPE_DEL_LECTOR } = {}) {
  try {
    const st = fs.lstatSync(abs);
    // el lector no tiene tope de tiempo: corre en el gancho de cada edición, y un archivo grande cuenta como código
    if (!st.isFile() || st.size > topeBytes) return null;
    const rel = R.relativeInside(real(repo), real(abs));
    if (!rel) return null;
    const sello = contenidoDelSello(repo, tree, rel, { timeout });
    if (sello.error) return null;
    if (process.platform !== 'win32' && ((st.mode & 0o111) !== 0) !== (sello.modo === '100755')) return null;
    return require('./change-kind.js').queCambio(sello.buf, fs.readFileSync(abs), { archivo: abs });
  } catch (_) { return null; }
}

/**
 * La última vuelta de revisores de la ejecución del marcador (también la de una sesión anterior), si ya cerró (su sello es de antes del cierre) y es de esta
 * historia; si no, null. Una vuelta lanzada y sin cerrar ya incluye un arreglo que nadie terminó de revisar, y una sin
 * historia (`story: null`, no se pudo leer al sellarla) no se sabe de quién es: ninguna de las dos perdona nada.
 */
function vueltaCerradaDeLosRevisores(marker, cierre, { stateDir } = {}) {
  if (!marker || !marker.sessionId || !marker.storyId || typeof cierre !== 'number' || !Number.isFinite(cierre)) return null;
  const dir = stateDir || require('./state-dir.js').stateDir(os.homedir());
  const v = ultimaVueltaDelMarcador(dir, marker, String(marker.sessionId).replace(/[/\\]/g, '_'), 'revisores');
  if (!v || !(Date.parse(v.ts) <= cierre)) return null;
  if (v.story === null || v.story === undefined || String(v.story) !== String(marker.storyId)) return null;
  return v;
}

/**
 * Qué cambió adentro de cada archivo (rutas absolutas) editado después de la última vuelta de revisores cerrada de esta
 * historia, contra su sello: Map ruta → `{ tipo, motivo, visibles? }` (lib/change-kind.js). Lo que no se pudo mirar no
 * está en el mapa, y cuenta como código. Con más de 20 archivos no mira ninguno, y cuando se acaba el presupuesto deja
 * de mirar. Cada error queda en hook-errors.log.
 */
function tiposDesdeLaVuelta({ marker, cierre, archivos, presupuestoMs = 500, stateDir } = {}) {
  const tipos = new Map();
  const lista = Array.isArray(archivos) ? archivos : [];
  if (!lista.length || lista.length > 20) return tipos;
  const inicio = Date.now();
  const dir = stateDir || require('./state-dir.js').stateDir(os.homedir());
  let v;
  try { v = vueltaCerradaDeLosRevisores(marker, cierre, { stateDir: dir }); } catch (e) { anotarError(dir, e); return tipos; }
  if (!v || !Array.isArray(v.repos)) return tipos;
  const { raizDelRepo } = require('./reloop-code.js');
  for (const abs of lista) {
    const queda = presupuestoMs - (Date.now() - inicio);
    if (queda <= 0) break;
    try {
      const raiz = raizDelRepo(abs);
      const r = raiz && v.repos.find((x) => x && x.repo && x.tree && real(x.repo) === real(raiz));
      const t = r ? tipoContraElSello(r.repo, r.tree, abs, { timeout: queda }) : null;
      if (t) tipos.set(abs, t);
    } catch (e) { anotarError(dir, e); }
  }
  return tipos;
}

function anotarError(dir, e) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'hook-errors.log'), `[${new Date().toISOString()}] qué cambió desde la vuelta: no pude mirar lo revisado (${unaLinea((e && e.message) || e)}) — el archivo cuenta como código\n`, 'utf8');
  } catch (_) { /* ayuda, no evidencia */ }
}

/**
 * La procedencia de una prueba (historia 8.161, decisión 4): de qué corrida es (su carpeta), qué árbol probó (el sello
 * del repo, o `tree: null` con `tree_error`) y sobre qué commit, en qué entorno (sistema, node, herramienta) y quién la
 * corrió (la sesión y su modelo, o el proceso). La escriben las herramientas que prueban, no quien las corre.
 */
function procedencia(repo, { env = process.env, home = os.homedir(), proceso = 'sin-nombre' } = {}) {
  const s = repo ? seal(repo) : { error: 'sin repo' };
  const head = repo ? git(['-C', repo, 'rev-parse', '--verify', '-q', 'HEAD']) : { ok: false };
  const sesion = env.CLAUDE_CODE_SESSION_ID || env.TYCON_SESSION_ID || env.CODEX_SESSION_ID || null;
  let marcador = null;
  let run = null;
  let runError = sesion ? null : 'sin sesión: la prueba no corrió dentro de una corrida';
  if (sesion) {
    try {
      const dir = require('./state-dir.js').stateDir(home);
      marcador = nativeRecord(JSON.parse(fs.readFileSync(path.join(dir, 'active', `${String(sesion).replace(/[/\\]/g, '_')}.json`), 'utf8')));
    } catch (e) { marcador = null; runError = `no pude leer el marcador de la sesión (${e.code || e.message})`; }
  }
  // la carpeta de la corrida: la que guarda el marcador, o la que calcula el pipeline para su historia
  if (marcador) {
    // las rutas del marcador, absolutas contra su repo (lib/run-dir.js); nunca contra la carpeta del proceso
    const r = require('./run-dir.js').rutasDeLaCorrida(marcador);
    const abs = (p) => (typeof p === 'string' && path.isAbsolute(p) ? p : null);
    run = abs(r.runDir);
    if (!run && marcador.runDir) runError = `no pude ubicar la carpeta de la corrida del marcador (${r.motivo || marcador.runDir})`;
    else if (!run && marcador.storyId && !abs(r.repoPath)) runError = `el marcador no dice su repo (${r.motivo || 'sin repoPath ni historia absoluta'})`;
    else if (!run && marcador.storyId) {
      try {
        const repoM = abs(r.repoPath);
        const story = abs(r.storyPath) || undefined;
        // de `run-dir.js`, no de `pipeline.js`: el tablero del sitio carga esto y su imagen no lleva el pipeline entero
        run = require('./run-dir.js').resolveRunDir(repoM, String(marcador.storyId), false, story, { marker: marcador }) || null;
        if (!run) runError = 'la historia del marcador todavía no tiene carpeta de corrida';
      } catch (e) { runError = `no pude calcular la carpeta de la corrida (${String(e.message || e).split('\n')[0]})`; }
    } else if (!run) runError = 'el marcador no nombra una historia';
  }
  const herramienta = env.CLAUDE_CODE_SESSION_ID ? 'claude-code' : env.CODEX_SESSION_ID ? 'codex' : env.TYCON_SESSION_ID ? 'banco' : null;
  return {
    run,
    ...(run ? {} : { run_error: runError }),
    tree: s.tree || null,
    ...(s.error ? { tree_error: s.error } : {}),
    commit: head.ok && head.out ? head.out : null,
    env: { os: process.platform, node: process.version, tool: herramienta },
    // sin sesión, el nombre de la herramienta que corrió la prueba: un número de proceso cambiaría en cada corrida
    by: sesion ? { session: String(sesion), model: (marcador && marcador.sessionModel) || env.ANTHROPIC_MODEL || null } : { process: proceso },
  };
}

module.exports = {
  choqueResuelto,
  encabezadoDeLaIntencion,
  seal, puntoComunConMain, baseDelPase, archivosDeCodigo, esManifiestoDelPase, archivosEnElDiff, loQuitado, TOPE_QUITADO_POR_ARCHIVO, TOPE_QUITADO_TOTAL, TOPE_NOMBRES_QUITADO, listaDelPase, freeze, gitDeLaCopia, verify, changed, anidadosConCambios, copyDir, remove, sweep, barrerCorridasCerradas, reposDe, reposDelPase, hermanosCambiados, sealAndFreeze, vueltas, ultimaVuelta, ultimaVueltaDeLaEjecucion, ultimaVueltaDelMarcador, vueltasDelMarcador, vueltaSelladaDelMarcador, seccionDelContexto, sinPapeleoDeLaHistoria, mismaHistoriaSinPapeleo, procedencia,
  contenidoDelSello, tipoContraElSello, vueltaCerradaDeLosRevisores, tiposDesdeLaVuelta, entradasDelArbol, entradaEnElArbol,
};

// `node frozen-tree.js procedencia <repo>`: la procedencia como fragmento JSON (`"run":…,"tree":…`), para sumar a un
// renglón que arma un guion de bash. Nunca falla: sin node que conteste, el guion sigue sin ella.
if (require.main === module && process.argv[2] === 'procedencia') {
  const p = procedencia(process.argv[3] || null, { proceso: process.argv[4] || 'sin-nombre' });
  process.stdout.write(JSON.stringify(p).slice(1, -1));
}

// `node frozen-tree.js lista-del-pase <archivo>`: con la salida de `marker.js freeze-adversarial` guardada en <archivo>,
// la lista del pase (`repos: [{ repo, base, files }]`, con `borrados` y `quitado` si el cambio quitó código: lo que va
// a los args del Workflow) y los repos que frenan. Sale 0 con la lista; 2 si algún repo con código no tiene base o su
// cambio no se deja leer, aunque sea lo que quitó (el pase no se lanza: lo dice cada `frenan`); y 1 si no pudo leer el
// archivo.
if (require.main === module && process.argv[2] === 'lista-del-pase') {
  let congelado = null;
  try { congelado = JSON.parse(fs.readFileSync(process.argv[3] || '', 'utf8')); } catch (e) {
    process.stderr.write(`frozen-tree.js lista-del-pase: no pude leer la salida de freeze-adversarial (${unaLinea(e.message)})\n`);
    process.exit(1);
  }
  if (!congelado || !Array.isArray(congelado.repos)) {
    process.stderr.write('frozen-tree.js lista-del-pase: la salida de freeze-adversarial no trae `repos`\n');
    process.exit(1);
  }
  const l = listaDelPase(congelado.repos);
  process.stdout.write(JSON.stringify(l, null, 2) + '\n');
  if (l.frenan.length) {
    for (const f of l.frenan) process.stderr.write(`🔴 el pase no se lanza: ${f.repo} ${f.motivo}\n`);
    process.exit(2);
  }
}
