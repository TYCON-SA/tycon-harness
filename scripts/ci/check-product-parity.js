#!/usr/bin/env node
'use strict';
/**
 * ¿Los pipelines de los cinco productos hacen LO MISMO?
 *
 * 🔴 POR QUÉ EXISTE.
 *
 * Dar un producto por alineado con otro comparando a mano deja cosas sin ver: un backend sin
 * reintento cuando el host limita, productos sin el aviso de atraso, y —lo peor— un pipeline
 * que NO se dispara cuando el cambio toca sólo las pruebas, o sea que la prueba nueva no
 * corre hasta que alguien toque código. Varias quedan repartidas entre productos ya dados por cerrados.
 *
 * Ninguna la encuentra una revisión: la encuentra el dev preguntando "¿me lo podés asegurar con
 * evidencia?". Este control existe para que esa pregunta tenga respuesta sin que nadie la haga.
 *
 * 🔴 NO JUZGA CUÁL ES EL COMPORTAMIENTO CORRECTO. Juzga que los cinco hagan lo mismo. Si divergen,
 * decide una persona — y si la diferencia es legítima, se DECLARA en `product-parity.json` con
 * motivo y fecha de revisión. Una diferencia sin motivo no es una decisión: es un descuido.
 * Un rasgo nuevo que todavía viaja a un repo (un pedido a `dev` que llega a `main` con el merge normal) no es una
 * diferencia: va en `en_camino`, con su pedido y su fecha de revisión (`leerEnCamino`; casos: scripts/tests/product-parity.test.sh).
 *
 * 🔴 Un repo que no está en esta máquina NO se lee como "todo bien": se cuenta aparte y se dice.
 * "No medido" y "medido y coincide" son cosas distintas, y confundirlas es el modo de falla que
 * el arnés persigue en todas sus piezas.
 *
 * 🔴 UN RASGO PUEDE ACOTARSE A UN BLOQUE DEL YAML (`bloque: "trigger"`). Sin esto hay falsos negativos:
 * `dispara-tests` buscaría `- tests/**` en el archivo ENTERO y lo encontraría dentro del bloque `pr:`, que para
 * Azure Repos es inerte. Si el `trigger:` no lo tiene, un merge sólo de pruebas NO construye en main — y el control
 * diría "los cinco coinciden". Lo mismo con `dispara-pipeline` (`azure-pipelines.yml` en `pr:`).
 * Un rasgo con `bloque` se evalúa SÓLO sobre ese bloque de nivel raíz; si el bloque no existe, el
 * rasgo cuenta como ausente.
 *
 * 🔴 UN GRUPO PUEDE MIRAR OTRO ARCHIVO (`archivo:`). Los 4 pipelines de producción viven en
 * `azure-pipelines-prod.yml`; si el control sólo leyera `azure-pipelines.yml`, ningún rasgo de producción podría
 * ponerse rojo. Un grupo declarado como objeto puede decir
 * qué archivo lee y si sólo le aplican los rasgos que lo nombran (`solo_rasgos_que_lo_nombren`):
 * a producción no se le pide el portón ni las pruebas, que son de CI.
 *
 * 🔴 CORRE CADA NOCHE Y DEJA SU RESULTADO CON FECHA. Si sólo lo corrieran las pruebas, un producto podría dejar
 * de hacer lo mismo que los demás y nadie se enteraría hasta preguntar. Lo corre la revisión nocturna de dependencias
 * (que ya clona los repos de producto sobre su rama publicada, con la misma `ruta`) y guarda `--out .dashboard/paridad/paridad-<día>.json`, que lee el sitio de la
 * organización. Lo que imprime y el código de salida son los de siempre; el archivo dice además si algo quedó sin medir.
 *
 * El archivo (`--out`), con exactamente estas claves: `v` (1) · `fecha` (día UTC) · `generated_at` · `estado`
 * (`medido`: se comparó y todo se leyó de lo publicado, origin/<rama> · `parcial`: se comparó y algún repo quedó sin medir o leído del
 * disco, o algún grupo sin comparar · `no_medido`: no se comparó nada o la configuración está rota, con `motivo` ·
 * `sin_productos`: la marca de la copia pública) · `motivo` · `comparaciones` · `divergencias` (`{grupo, rasgo, que,
 * tienen, no_tienen}`; un exigido que nadie cumple va con `tienen: []` y `ninguno: true`) · `declaradas` (las vigentes) ·
 * `vencidas` · `grupos_sin_comparar` · `no_medidos` · `desde_disco` · `por_ruta` · `rc` (el código de salida).
 * `por_ruta` es lo que lee el sitio: una entrada por `ruta` de la lista, `{ruta, estado, motivo, divergencias,
 * vencidas}`, sólo cantidades. `estado`: `medido`, `desde_disco` o `no_medido`; `motivo`, de una lista cerrada:
 * `sin_clon` (la carpeta no está, o no hay carpeta de clones), `ilegible` (no se pudo leer su archivo, o la
 * configuración trae un rasgo o un grupo roto), `grupo_sin_comparar`, `declaracion_incompleta`, `fuente` (un repo de
 * una fuente de otra plataforma, `source`: sus pipelines todavía no se comparan) o `null`. Un repo en
 * varios grupos lleva el peor estado. `divergencias` cuenta los rasgos en que ese repo quedó del lado distinto: el
 * lado más chico (con empate, los dos) y, en un exigido que nadie cumple, todos. `vencidas` cuenta las declaraciones
 * vencidas de sus grupos. El texto de los YAML, la carpeta de los clones y las rutas absolutas NO van al archivo.
 * Un repo que sólo está en grupos a los que ningún rasgo les aplica no va a `por_ruta` ni a `clone-list`: no se compara
 * nunca, y salir «medido» lo mostraría «en orden». Una `revision` que no es AAAA-MM-DD es una declaración incompleta
 * (comparada como texto, no vencería nunca). `--today <AAAA-MM-DD>`: el día de la noche, para la `fecha` y para vencer.
 *
 * 🔴 UNA DECLARACIÓN VENCIDA NO AMPARA, Y LA COMPARACIÓN SIGUE. Cortar con 1 antes de comparar
 * nada dejaría la noche sin mirar el resto por una sola fecha vencida. En cambio el rasgo cuenta como divergencia, la
 * declaración sale en `vencidas` y se sigue con los demás. Sale 1.
 *
 * DÓNDE VIVE CADA REPO: una entrada puede decir `ado: "<proyecto>/<repo>"` (el proyecto codificado, como en
 * repos.json: `Acme%20Uno/Back`) o `github: "<dueño>/<repo>"`. Lo usa `clone-list`, para que la noche clone lo que
 * la revisión de dependencias no trae; el resto del control (y check-trigger-without-docs.js) ignora esas claves.
 * Un repo cuya rama publicada no es `main` lleva además `rama` (por ejemplo "master"), igual que en repos.json: de
 * ahí se lee lo publicado y, con `clone-list --with-branch`, de ahí se clona.
 *
 * 🔴 LA LISTA ES DE LA ORGANIZACIÓN Y VIVE EN SU REPO DE OPERACIONES: en `scripts/ci/product-parity.json`, donde está
 * el resto de su configuración (y donde el sitio de la organización la puede editar). La noche la lee de ahí con
 * `--config`. Sin `--config`, `configPorDefecto()` decide: si la máquina declara el clon de operaciones
 * (`paths.operations`), la de ese clon; si lo declara y no sirve o no la trae, o si la máquina mantiene el arnés
 * (`paths.maintained` o `paths.maintainers`) y no lo declara, NO se mide nada y se dice por qué (sale 2): la copia que
 * trae el arnés es la marca «sin productos», y caer en ella daría 0 sin haber comparado los productos de nadie. En
 * cualquier otro caso (la máquina de un dev, la CI, este archivo copiado solo en el artefacto arnes-ci), la de al lado.
 * `config-path` imprime la que se usaría, o el motivo por stderr y sale 2 (lo usan las pruebas).
 *
 * Uso:  node check-product-parity.js [--root <dir>] [--config <archivo>] [--out <archivo.json>] [--today <AAAA-MM-DD>]
 *       node check-product-parity.js clone-list --root <dir> [--config <archivo>] [--platform azure|github]
 *       node check-product-parity.js config-path
 *       (el nombre viejo de --root, en castellano, sigue andando hasta el retiro)
 * Sale 0 si todos coinciden (o la diferencia está declarada) · 1 si hay divergencia o una declaración vencida o
 * incompleta · 2 si no pudo medir lo suficiente para opinar (o llegó una opción con su nombre viejo y el nuevo a la vez).
 * `clone-list` imprime `<ruta>\t<dirección>` por cada ruta que no tiene `<dir>/<ruta>/.git` y declara dónde vive (la
 * forma de `nightly-dependencies.js clone-list`); con `--platform`, sólo las de esa plataforma, y la otra se avisa por
 * stderr (no se clona: sale «no medido»). Sale 0; 2 con la configuración ilegible.
 */
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const os = require('os');
// El traductor de las opciones viejas vive al lado y viaja con este archivo en el artefacto arnes-ci.
const { aliasLegacyOptions, LegacyOptionsError } = (() => {
  try { return require('./legacy-options.js'); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') process.stderr.write(`⚠️  legacy-options.js no cargó (${e && e.message}): los nombres viejos de este guion no se traducen\n`); return { aliasLegacyOptions: (argv) => argv, LegacyOptionsError: Error }; }
})();

function args(argv) {
  const o = { raiz: null, config: null, out: null, platform: null, cmd: null, today: null };
  let i = 0;
  if (argv[0] === 'clone-list' || argv[0] === 'config-path') { o.cmd = argv[0]; i = 1; }
  for (; i < argv.length; i++) {
    if (argv[i] === '--root') o.raiz = argv[++i];
    else if (argv[i] === '--config') { o.configDada = true; o.config = argv[++i]; }
    else if (argv[i] === '--out') o.out = argv[++i];
    else if (argv[i] === '--platform') o.platform = argv[++i];
    else if (argv[i] === '--with-branch') o.conRama = true;
    else if (argv[i] === '--today') o.today = argv[++i];
  }
  return o;
}

/**
 * La lista que se lee sin `--config` (ver «LA LISTA ES DE LA ORGANIZACIÓN» en la cabecera). → `{ ruta, de, problema }`:
 * `de` es `operaciones` o `arnes`; con `problema`, `ruta` es `null` y no se mide. Nunca tira.
 */
function configPorDefecto() {
  const propia = path.join(__dirname, 'product-parity.json');
  const libs = [path.join(__dirname, '..', 'lib', 'night-data.js'), path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')];
  if (!libs.every((l) => fs.existsSync(l))) return { ruta: propia, de: 'arnes', problema: null };   // viaja solo (arnes-ci)
  const sin = (por) => ({ ruta: null, de: 'operaciones', problema: `${por} — ahí vive la lista de productos de la organización` });
  try {
    const [ND, TH] = libs.map((l) => require(l));
    // 🔴 sin mirar si los nocturnos están prendidos (resolveOperations sí): la lista no depende de que esta máquina
    // espere la noche, y caer en la copia del arnés con ellos apagados sería «sin productos» en 0.
    const o = ND.operationsClone(TH);
    if (o.declared) {
      const por = o.problem || ND.unfit(o.path, typeof TH.maintainedPath === 'function' ? TH.maintainedPath() : null, 'paths.operations');
      if (por) return sin(por);
      const ruta = path.join(o.path, 'scripts', 'ci', 'product-parity.json');
      return fs.existsSync(ruta) ? { ruta, de: 'operaciones', problema: null } : sin('el clon del repo de operaciones (paths.operations) no trae scripts/ci/product-parity.json');
    }
    if (o.problem) return sin(o.problem);
    // «mantiene» = DECLARA alguno de los dos clones, exista o no la carpeta (maintainedPath() exige que exista: un clon
    // movido dejaría la máquina como la de un dev, y caería en «sin productos» en 0)
    const m = typeof TH.maintainersClone === 'function' ? TH.maintainersClone() : { declared: false };
    if (m.problem) return sin(m.problem);
    const mantiene = Boolean(m.declared) || declaraMantenido(TH);
    return mantiene ? sin('esta máquina mantiene el arnés y no declara el clon del repo de operaciones (paths.operations)') : { ruta: propia, de: 'arnes', problema: null };
  } catch (e) { return sin(`no pude saber si esta máquina declara el clon del repo de operaciones (${e.message})`); }
}

/** ¿La configuración de la máquina declara `paths.maintained` (con cualquier valor)? Tira si no se deja leer. */
function declaraMantenido(TH) {
  let j;
  try { j = JSON.parse(fs.readFileSync(TH.ownPaths().config, 'utf8')); } catch (e) { if (e && e.code === 'ENOENT') return false; throw new Error('la configuración de la máquina (config.json del arnés) no se puede leer'); }
  const v = j && typeof j === 'object' && j.paths && typeof j.paths === 'object' ? j.paths.maintained : undefined;
  return typeof v === 'string' && v.trim() !== '';
}

/** `o.config` resuelto: el dado, o el de `configPorDefecto()`. → `null` si no hay (el motivo, en `o.sinConfig`). */
function resolverConfig(o) {
  if (o.configDada) return o.config || ((o.sinConfig = 'falta el valor de --config'), null);   // dada y vacía: no se adivina
  const d = configPorDefecto();
  if (d.problema) { o.sinConfig = d.problema; return null; }
  o.config = d.ruta;
  return o.config;
}

/** ¿Le aplica este rasgo a este grupo? Con `grupos` explícito, sólo a ésos; sin `grupos`, a todos salvo los que pidieron
 *  recibir únicamente los rasgos que los nombren. */
function aplica(rasgo, grupo, g) {
  if (!rasgo) return false;
  return rasgo.grupos ? rasgo.grupos.includes(grupo) : !g.soloExplicitos;
}

/** Un grupo está «en juego» si al menos un rasgo le aplica. Uno al que ninguno le aplica
 *  —el de los sitios web del equipo: sólo rasgos que lo nombren, y ninguno lo nombra— no se compara nunca: sus repos no
 *  van a por_ruta (el sitio los mostraría «en orden» sin haberlos comparado) ni a la lista para clonar. */
function enJuego(cfg, grupo, g) {
  return !!g && Array.isArray(cfg && cfg.rasgos) && cfg.rasgos.some((r) => aplica(r, grupo, g));
}

/** Las rutas de los grupos en juego, en el orden en que aparecen (una vez cada una). */
function rutasDeLaLista(cfg) {
  const out = [];
  for (const [grupo, def] of Object.entries((cfg && cfg.grupos) || {})) {
    const g = normalizarGrupo(def);
    if (!enJuego(cfg, grupo, g)) continue;
    for (const r of g.repos) if (r && typeof r.ruta === 'string' && !out.includes(r.ruta)) out.push(r.ruta);
  }
  return out;
}

/** Cómo se nombra cada repo de un grupo: su producto; si dos del grupo repiten producto, el producto con su ruta (sin eso la
 *  segunda entrada pisaría a la primera y ese repo saldría de la comparación sin aviso). */
function nombresDelGrupo(g) {
  const base = g.repos.map((r) => (r && r.producto) || (r && r.ruta) || '?');
  return base.map((n, i) => (base.indexOf(n) !== base.lastIndexOf(n) ? `${n} (${g.repos[i].ruta})` : n));
}

const DIA = /^\d{4}-\d{2}-\d{2}$/;

// El peor estado de una ruta que está en varios grupos: un repo que no se pudo medir en uno no se ve «medido» por otro.
const GRAVEDAD = { 'medido/null': 0, 'desde_disco/null': 1, 'no_medido/grupo_sin_comparar': 2, 'no_medido/declaracion_incompleta': 3, 'no_medido/ilegible': 4, 'no_medido/sin_clon': 5, 'no_medido/fuente': 6 };

/** El resultado que guarda `--out`: se arma mientras el control imprime lo de siempre. */
function nuevoResultado(cfg, hoy) {
  const ahora = new Date();
  const rutas = new Map(rutasDeLaLista(cfg).map((r) => [r, { ruta: r, estado: 'medido', motivo: null, divergencias: 0, vencidas: 0 }]));
  const res = {
    v: 1, fecha: hoy || ahora.toISOString().slice(0, 10), generated_at: ahora.toISOString(), estado: null, motivo: null,
    comparaciones: 0, divergencias: [], declaradas: [], vencidas: [], grupos_sin_comparar: [], no_medidos: [], desde_disco: [],
    por_ruta: [], rc: null,
  };
  const marcar = (ruta, estado, motivo) => {
    const e = rutas.get(ruta);
    if (e && GRAVEDAD[`${estado}/${motivo}`] > GRAVEDAD[`${e.estado}/${e.motivo}`]) { e.estado = estado; e.motivo = motivo; }
  };
  const marcarTodas = (estado, motivo) => { for (const r of rutas.keys()) marcar(r, estado, motivo); };
  return { res, rutas, marcar, marcarTodas };
}

/** Cierra el resultado y lo escribe (temporal + renombrar). Devuelve el código de salida, que no cambia por escribir. */
function terminar(o, R, rc, estado, motivo) {
  if (!o.out) return rc;
  R.res.rc = rc;
  R.res.estado = estado;
  R.res.motivo = motivo == null ? null : String(motivo).replace(/^(?:[🔴⚠ℹ✅\s]️?)+/u, '');
  R.res.comparaciones = R.res.comparaciones || 0;
  R.res.por_ruta = [...R.rutas.values()];
  const tmp = `${o.out}.tmp-${process.pid}`;
  try {
    fs.mkdirSync(path.dirname(path.resolve(o.out)), { recursive: true });
    fs.writeFileSync(tmp, `${JSON.stringify(R.res, null, 2)}\n`);
    fs.renameSync(tmp, o.out);
  } catch (e) {
    // el temporal no queda: guardar lo llevaría al repo de operaciones como si fuera un resultado
    try { fs.unlinkSync(tmp); } catch (_) { /* no llegó a crearse */ }
    process.stderr.write(`⚠️ no pude escribir el resultado en ${o.out}: ${e.message}\n`);
  }
  return rc;
}

/**
 * La rama publicada de una entrada: la que declara `rama`, o `main`. Una fuera de forma da `null`: no se adivina otra
 * (el repo sale «no medido» con el motivo).
 */
function ramaDe(r) {
  if (!r || r.rama === undefined) return 'main';
  return typeof r.rama === 'string' && /^[A-Za-z0-9_][A-Za-z0-9._/-]{0,99}$/.test(r.rama) && !r.rama.includes('..') ? r.rama : null;
}

/** Lo que la noche tiene que clonar para comparar: `ruta<TAB>dirección[<TAB>rama]`, cada ruta una vez. */
function cloneList(o) {
  if (!resolverConfig(o)) { process.stderr.write(`🔴 sin la lista de productos: ${o.sinConfig} — no se clona nada\n`); return 2; }
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(o.config, 'utf8')); }
  catch (e) { process.stderr.write(`🔴 no pude leer la configuración (${o.config}): ${e.message}\n`); return 2; }
  const sinProductos = sinProductosAProposito(cfg);
  if (sinProductos) { if (sinProductos.rc) process.stderr.write(`${sinProductos.msg}\n`); return sinProductos.rc; }
  if (o.platform && !['azure', 'github'].includes(o.platform)) { process.stderr.write(`🔴 --platform «${o.platform}» no es azure ni github\n`); return 2; }
  const raizDeclarada = o.raiz || cfg.raiz_por_defecto;
  if (!raizDeclarada) { process.stderr.write('🔴 sin raíz de repos: pasá --root <carpeta>\n'); return 2; }
  const raiz = expandir(raizDeclarada);
  const clave = { azure: 'ado', github: 'github' }[o.platform];
  const otra = { azure: 'github', github: 'ado' }[o.platform];
  const porRuta = new Map();
  for (const [grupo, def] of Object.entries(cfg.grupos || {})) {
    const g = normalizarGrupo(def);
    if (!g) { process.stderr.write(`🔴 el grupo "${grupo}" no es ni una lista de repos ni un objeto con "repos"\n`); return 2; }
    if (!enJuego(cfg, grupo, g)) continue;   // ningún rasgo le aplica: no se compara, no hace falta clonarlo
    for (const r of g.repos) {
      if (!r || typeof r.ruta !== 'string' || !r.ruta) continue;
      // un repo de una fuente no se clona para la paridad: sale no medido (lo dice la comparación)
      if (r.source && typeof r.source === 'object') { process.stderr.write(`⚠️ ${r.ruta}: es de una fuente (${r.source.platform}): no se clona para la paridad (va a salir «no medido»)\n`); continue; }
      if (!porRuta.has(r.ruta)) porRuta.set(r.ruta, { dir: '', otra: '', rama: '' });
      const e = porRuta.get(r.ruta);
      // la rama, de la entrada que la declara; dos entradas de la misma ruta con ramas distintas se avisan
      if (r.rama === undefined) e.sinRama = true;
      else {
        const esta = ramaDe(r);
        if (e.rama && esta !== e.rama) process.stderr.write(`⚠️ ${r.ruta}: dos entradas declaran ramas distintas: se clona la primera\n`);
        else if (!e.rama) e.rama = esta;
      }
      const dir = clave ? r[clave] : (r.ado || r.github);
      if (!e.dir && typeof dir === 'string' && dir) e.dir = dir;
      if (otra && !e.otra && typeof r[otra] === 'string' && r[otra]) e.otra = r[otra];
    }
  }
  for (const [ruta, e] of porRuta) {
    // una entrada la declara y otra de la misma ruta no: la que no, busca origin/main y compara el disco
    if (e.rama && e.sinRama) process.stderr.write(`⚠️ ${ruta}: una entrada declara \`rama: ${e.rama}\` y otra no: la que no, compara el disco (declarala en las dos)\n`);
    if (fs.existsSync(path.join(raiz, ruta, '.git'))) {
      // lo clonó antes otro paso (la revisión de dependencias, con la rama de su lista): si no trae la rama de acá, se avisa,
      // porque la comparación va a leer el disco
      const quiere = e.rama || 'main';
      const tiene = cp.spawnSync('git', ['-C', path.join(raiz, ruta), 'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${quiere}`], { stdio: 'ignore' }).status === 0;
      if (e.rama !== null && !tiene) process.stderr.write(`⚠️ ${ruta}: ya estaba clonado sin origin/${quiere}: la paridad va a leer el disco (¿la lista de dependencias declara otra rama?)\n`);
      continue;
    }
    if (path.isAbsolute(ruta) || ruta.split(/[\\/]/).includes('..')) { process.stderr.write(`⚠️ la ruta «${ruta}» sale de la carpeta de los clones: no se clona\n`); continue; }
    if (!e.dir) {
      if (e.otra) process.stderr.write(`⚠️ ${ruta}: declara «${otra}: ${e.otra}» y esta organización es de ${o.platform === 'azure' ? 'Azure DevOps' : 'GitHub'}: no se clona (va a salir «no medido»)\n`);
      continue;
    }
    if (!/^[^/\s]+\/[^/\s]+$/.test(e.dir) || e.dir.split('/').some((p) => p === '.' || p === '..')) {
      process.stderr.write(`⚠️ ${ruta}: «${e.dir}» no tiene la forma <proyecto>/<repo>: no se clona\n`);
      continue;
    }
    if (e.rama === null) { process.stderr.write(`⚠️ ${ruta}: \`rama\` fuera de forma: no se clona\n`); continue; }
    console.log(o.conRama ? `${ruta}\t${e.dir}\t${e.rama}` : `${ruta}\t${e.dir}`);
  }
  return 0;
}

function expandir(p) {
  return p.startsWith('~') ? path.join(os.homedir(), p.slice(1)) : p;
}

/** Un grupo puede escribirse como lista de repos (forma original) o como objeto con opciones. */
function normalizarGrupo(g) {
  if (Array.isArray(g)) return { archivo: 'azure-pipelines.yml', soloExplicitos: false, repos: g };
  if (!g || typeof g !== 'object') return null;
  return {
    archivo: g.archivo || 'azure-pipelines.yml',
    soloExplicitos: g.solo_rasgos_que_lo_nombren === true,
    repos: Array.isArray(g.repos) ? g.repos : [],
  };
}

/**
 * El texto de un bloque de nivel raíz del YAML (`trigger:`, `pr:`, `resources:`…): desde su
 * línea hasta la próxima clave de nivel raíz. Sin parser de YAML a propósito: el formato de estos
 * archivos es regular y un parser haría "desaparecer" los comentarios, que a veces son lo que
 * un rasgo busca. Devuelve null si el bloque no existe.
 */
function bloqueRaiz(texto, clave) {
  const lineas = texto.split('\n');
  const rxInicio = new RegExp(`^${clave.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:`);
  const ini = lineas.findIndex((l) => rxInicio.test(l));
  if (ini < 0) return null;
  let fin = lineas.length;
  for (let i = ini + 1; i < lineas.length; i++) {
    if (/^[A-Za-z_][A-Za-z0-9_.-]*:/.test(lineas[i])) { fin = i; break; }
  }
  return lineas.slice(ini, fin).join('\n');
}

// La copia pública trae un product-parity.json SIN productos, a propósito (los del equipo no viajan).
// Sólo una marca explícita —`sin_productos` con su motivo y sin grupos— da 0 diciendo que no se comparó nada; grupos vacíos
// sin la marca siguen siendo «no se midió nada» (2), y la marca con grupos es una contradicción (2).
function sinProductosAProposito(cfg) {
  if (!Object.prototype.hasOwnProperty.call(cfg || {}, 'sin_productos')) return null;
  const hayGrupos = cfg.grupos && typeof cfg.grupos === 'object' && Object.keys(cfg.grupos).length > 0;
  if (typeof cfg.sin_productos !== 'string' || !cfg.sin_productos.trim()) return { rc: 2, msg: '🔴 "sin_productos" tiene que decir por qué (texto) — no se midió nada' };
  if (hayGrupos) return { rc: 2, msg: '🔴 la configuración dice "sin_productos" y además declara grupos: es una contradicción — no se midió nada' };
  return { rc: 0, msg: `ℹ️ no hay productos declarados (${cfg.sin_productos.trim()}): no se comparó nada` };
}

/**
 * La lectura de `diferencias_declaradas`: la que juzga cada noche y la que usa la pestaña
 * Configuración del sitio para «Revisar» un cambio. Cada entrada exige `grupo`, `rasgo`, `motivo`, `fecha` y `revision`;
 * una `revision` que no es AAAA-MM-DD no vence nunca (es un permiso) y se rechaza; `revision < hoy` va a `vencidas`
 * (no ampara, y la comparación sigue), si no a `declaradas`. Devuelve `{ problemas: [{ path, message, consola }],
 * declaradas: [entrada], vencidas: [{ grupo, rasgo, revision }] }`; con un problema, las listas quedan vacías.
 */
function leerDeclaradas(cfg, hoy) {
  const out = { problemas: [], declaradas: [], vencidas: [] };
  const lista = cfg && Array.isArray(cfg.diferencias_declaradas) ? cfg.diferencias_declaradas : [];
  for (const [i, d] of lista.entries()) {
    for (const campo of ['grupo', 'rasgo', 'motivo', 'fecha', 'revision']) {
      if (!d || !d[campo]) {
        const message = `una diferencia declarada no dice "${campo}"`;
        return { problemas: [{ path: `diferencias_declaradas.${i}.${campo}`, message, consola: `${message} — sin motivo ni fecha no es una decisión, es un permiso` }], declaradas: [], vencidas: [] };
      }
    }
    // 🔴 la revisión se compara como texto: una que no es AAAA-MM-DD («2026/09/01», «permanente») no vencería NUNCA y
    // ampararía para siempre. Se trata como una declaración incompleta.
    if (typeof d.revision !== 'string' || !DIA.test(d.revision)) {
      const message = `la diferencia declarada ${d.grupo}/${d.rasgo} tiene una "revision" que no es AAAA-MM-DD`;
      return { problemas: [{ path: `diferencias_declaradas.${i}.revision`, message, consola: `${message} (${JSON.stringify(d.revision)}) — así no vence nunca: es un permiso` }], declaradas: [], vencidas: [] };
    }
    if (d.revision < hoy) out.vencidas.push({ grupo: d.grupo, rasgo: d.rasgo, revision: d.revision });
    else out.declaradas.push(d);
  }
  return out;
}

/**
 * La lectura de `en_camino`: un rasgo nuevo que viaja a un repo por un pedido a `dev` y llega a `main` con
 * el merge normal del equipo. No es una diferencia decidida: es un cambio pendiente de llegar, con su pedido. Cada entrada
 * exige `grupo`, `rasgo`, `ruta`, `pedido`, `fecha` y `revision` (AAAA-MM-DD, la misma regla que las declaradas: sin fecha
 * que venza es un permiso). Antes de la revisión, el repo no cuenta como divergencia de ese rasgo; vencida, cuenta y va a
 * `vencidas`. Devuelve `{ problemas, activos: [entrada], vencidas: [{ grupo, rasgo, revision, ruta }] }`.
 */
function leerEnCamino(cfg, hoy) {
  const out = { problemas: [], activos: [], vencidas: [] };
  const lista = cfg && Array.isArray(cfg.en_camino) ? cfg.en_camino : [];
  for (const [i, d] of lista.entries()) {
    for (const campo of ['grupo', 'rasgo', 'ruta', 'pedido', 'fecha', 'revision']) {
      if (!d || !d[campo]) {
        const message = `un cambio en camino no dice "${campo}"`;
        return { problemas: [{ path: `en_camino.${i}.${campo}`, message, consola: `${message} — sin su pedido y su fecha no es un cambio que viaja, es un permiso` }], activos: [], vencidas: [] };
      }
    }
    if (typeof d.revision !== 'string' || !DIA.test(d.revision)) {
      const message = `el cambio en camino ${d.grupo}/${d.rasgo} a ${d.ruta} tiene una "revision" que no es AAAA-MM-DD`;
      return { problemas: [{ path: `en_camino.${i}.revision`, message, consola: `${message} (${JSON.stringify(d.revision)}) — así no vence nunca: es un permiso` }], activos: [], vencidas: [] };
    }
    if (d.revision < hoy) out.vencidas.push({ grupo: d.grupo, rasgo: d.rasgo, revision: d.revision, ruta: d.ruta });
    else out.activos.push(d);
  }
  return out;
}

function main(argv0) {
  let argv;
  // Antes de leer las opciones el resultado no sabe adónde va: se busca `--out` a mano para poder dejarlo igual.
  const outCrudo = (() => { const i = (argv0 || []).indexOf('--out'); return i >= 0 ? argv0[i + 1] : null; })();
  try { argv = aliasLegacyOptions(argv0, 'raiz:root', 'scripts/ci/check-product-parity.js'); }
  catch (e) {
    if (!(e instanceof LegacyOptionsError)) throw e;
    console.log(`🔴 ${e.message} — no se midió nada`);
    return terminar({ out: outCrudo }, nuevoResultado(null), 2, 'no_medido', e.message);
  }
  const o = args(argv);
  if (o.cmd === 'clone-list') return cloneList(o);
  if (o.cmd === 'config-path') {
    if (!resolverConfig(o)) { process.stderr.write(`🔴 ${o.sinConfig}\n`); return 2; }
    console.log(o.config);
    return 0;
  }
  if (!resolverConfig(o)) {
    console.log(`🔴 sin la lista de productos: ${o.sinConfig} — no se midió nada, y eso no es «todo bien»`);
    return terminar(o, nuevoResultado(null, o.today && DIA.test(o.today) ? o.today : new Date().toISOString().slice(0, 10)), 2, 'no_medido', `sin la lista de productos: ${o.sinConfig}`);
  }
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(o.config, 'utf8')); }
  catch (e) {
    console.log(`🔴 no pude leer la configuración (${o.config}): ${e.message}`);
    // el motivo va sin la ruta de la configuración: el archivo no lleva rutas de la máquina
    const motivo = o.config ? String(e.message).split(o.config).join(path.basename(o.config)) : 'falta el valor de --config';
    return terminar(o, nuevoResultado(null), 2, 'no_medido', `no pude leer la configuración: ${motivo}`);
  }
  // el día de la noche: el del paso que guarda (--today), para que el nombre del archivo y su `fecha` no difieran
  const hoy = o.today && DIA.test(o.today) ? o.today : new Date().toISOString().slice(0, 10);
  if (o.today && !DIA.test(o.today)) process.stderr.write(`⚠️ --today «${o.today}» no es AAAA-MM-DD: uso el día UTC de hoy (${hoy})\n`);
  const R = nuevoResultado(cfg, hoy);
  const sinProductos = sinProductosAProposito(cfg);
  if (sinProductos) {
    console.log(sinProductos.msg);
    return sinProductos.rc ? terminar(o, R, sinProductos.rc, 'no_medido', sinProductos.msg) : terminar(o, R, 0, 'sin_productos', cfg.sin_productos.trim());
  }

  // Sin raíz declarada no se mide nada, y eso se dice: la carpeta de UNA máquina
  // como último recurso mediría cero productos en silencio en cualquier otra.
  const raizDeclarada = o.raiz || cfg.raiz_por_defecto;
  if (!raizDeclarada) {
    console.log('🔴 sin raíz de repos: pasá --root <carpeta> o declará raiz_por_defecto en la configuración — no se midió nada, y eso no es «todo bien»');
    R.marcarTodas('no_medido', 'sin_clon');
    return terminar(o, R, 2, 'no_medido', 'sin carpeta de los clones (falta --root)');
  }
  const raiz = expandir(raizDeclarada);
  // Una configuración degenerada dice qué tiene y deja su archivo; sin esto caería con un TypeError y la noche sólo vería
  // «no dejó su resultado».
  if (!Array.isArray(cfg.rasgos)) {
    console.log('🔴 la configuración no trae la lista "rasgos" — no se midió nada');
    return terminar(o, R, 2, 'no_medido', 'la configuración no trae la lista "rasgos"');
  }
  for (const [grupo, def] of Object.entries(cfg.grupos || {})) {
    const g = normalizarGrupo(def);
    if (g && g.repos.some((r) => !r || typeof r.ruta !== 'string' || !r.ruta)) {
      console.log(`🔴 el grupo "${grupo}" tiene una entrada sin "ruta" — no se midió nada`);
      R.marcarTodas('no_medido', 'ilegible');
      return terminar(o, R, 2, 'no_medido', `el grupo "${grupo}" tiene una entrada sin "ruta"`);
    }
  }
  // la lectura de las diferencias declaradas es la de `leerDeclaradas`, la misma que usa la pestaña Configuración del
  // sitio: dos validadores se separan solos
  const ld = leerDeclaradas(cfg, hoy);
  if (ld.problemas.length) {
    const p = ld.problemas[0];
    console.log(`🔴 ${p.consola}`);
    R.marcarTodas('no_medido', 'declaracion_incompleta');
    return terminar(o, R, 1, 'no_medido', p.message);
  }
  for (const v of ld.vencidas) console.log(`🔴 la diferencia declarada ${v.grupo}/${v.rasgo} venció el ${v.revision} — o se cierra, o se re-declara con fecha nueva`);
  R.res.vencidas.push(...ld.vencidas);
  R.res.declaradas.push(...ld.declaradas.map((d) => ({ grupo: d.grupo, rasgo: d.rasgo, revision: d.revision })));
  const declaradas = new Map(ld.declaradas.map((d) => [`${d.grupo}/${d.rasgo}`, d]));
  // cada declaración vencida cuenta en los repos de su grupo
  for (const v of R.res.vencidas) {
    const g = normalizarGrupo((cfg.grupos || {})[v.grupo]);
    for (const r of new Set(((g && g.repos) || []).map((x) => x && x.ruta))) { const e = R.rutas.get(r); if (e) e.vencidas += 1; }
  }
  // los cambios en camino: un repo en camino no diverge en ese rasgo hasta su revisión; vencido, cuenta sólo en su repo
  const lc = leerEnCamino(cfg, hoy);
  if (lc.problemas.length) {
    const p = lc.problemas[0];
    console.log(`🔴 ${p.consola}`);
    R.marcarTodas('no_medido', 'declaracion_incompleta');
    return terminar(o, R, 1, 'no_medido', p.message);
  }
  for (const v of lc.vencidas) {
    console.log(`🔴 el cambio en camino a ${v.ruta} (${v.grupo}/${v.rasgo}) venció el ${v.revision} — o llegó a main y se borra la entrada, o se re-fecha a conciencia`);
    R.res.vencidas.push({ grupo: v.grupo, rasgo: v.rasgo, revision: v.revision });
    const e = R.rutas.get(v.ruta); if (e) e.vencidas += 1;
  }
  const enCamino = new Map();
  for (const d of lc.activos) {
    const k = `${d.grupo}/${d.rasgo}`;
    if (!enCamino.has(k)) enCamino.set(k, new Map());
    enCamino.get(k).set(d.ruta, d);
  }

  let divergencias = 0, ausentes = 0, comparados = 0;
  const lineas = [];

  const avisos = [];
  for (const [grupo, def] of Object.entries(cfg.grupos || {})) {
    const g = normalizarGrupo(def);
    if (!g) {
      console.log(`🔴 el grupo "${grupo}" no es ni una lista de repos ni un objeto con "repos"`);
      R.marcarTodas('no_medido', 'ilegible');
      return terminar(o, R, 2, 'no_medido', `el grupo "${grupo}" no es ni una lista de repos ni un objeto con "repos"`);
    }
    const textos = {};
    const rutaDe = {};
    const nombres = nombresDelGrupo(g);
    // un grupo al que ningún rasgo le aplica se lee como siempre (lo que imprime no cambia), pero no cuenta en el resultado
    const juega = enJuego(cfg, grupo, g);
    for (const [i, r] of g.repos.entries()) {
      const nombre = nombres[i];
      rutaDe[nombre] = r.ruta;
      // un repo de una fuente (`source`, de otra plataforma): sus pipelines no tienen la forma que se compara, así que
      // sale no medido con su motivo, nunca «coincide» ni «diverge»
      if (r.source && typeof r.source === 'object') {
        textos[nombre] = null; ausentes++;
        if (juega) {
          R.res.no_medidos.push({ grupo, producto: r.producto, ruta: r.ruta, motivo: `es de una fuente (${r.source.platform}): la paridad todavía no compara sus pipelines` });
          R.marcar(r.ruta, 'no_medido', 'fuente');
        }
        continue;
      }
      const hayCarpeta = fs.existsSync(path.join(raiz, r.ruta));
      const f = path.join(raiz, r.ruta, g.archivo);
      // 🔴 NO SE PREGUNTA POR EL DISCO ANTES DE MIRAR LO PUBLICADO. Un
      // `if (!fs.existsSync(f)) { ausentes++; continue; }` JUSTO ANTES de leer `origin/main` anularía
      // el criterio de abajo —"se compara lo publicado, no el disco"— para el
      // caso más común: el clon parado en `dev`, que es donde trabaja el dev. Si el archivo existe
      // en `origin/main` pero no en el árbol de trabajo, el repo se contaría como "no está en esta
      // máquina" y saldría de la comparación ENTERA, en silencio.
      //
      // Los pipelines de PRODUCCIÓN de un producto con el clon en `dev` no se compararían con nada —ni
      // siquiera el freno de retroceso, que está marcado `exigido`—, y el control diría "1 divergencia sobre 55"
      // habiendo dejado dos repos afuera. Un control que se saltea lo que no encuentra en el disco mide menos de lo
      // que dice, y "no medido" se lee como "coincide".
      //
      // Primero lo publicado; el disco es el plan B; y sólo si FALLAN LOS DOS es ausente.
      //
      // La pregunta que este control contesta es "¿los cinco productos hacen lo mismo?", y eso se
      // decide sobre lo que CORRE, o sea `origin/main`. Si leyera el árbol de trabajo, un
      // checkout parado en otra rama —lo normal: el dev trabaja en `dev`— se reportaría como
      // divergencia del PRODUCTO: un clon atrasado produciría divergencias que en `origin/main` no
      // existen. Un control que da falsas alarmas se apaga, y se lleva puestos los casos donde sí importaba.
      //
      // El disco sigue siendo el plan B —para un repo sin remoto, o sin ese ref— pero AVISANDO:
      // "no pude leer lo publicado" y "leí lo publicado" no son lo mismo y no se pueden confundir.
      let leido = null;
      const rama = ramaDe(r);
      if (rama === null) {
        textos[nombre] = null; ausentes++;
        if (juega) {
          R.res.no_medidos.push({ grupo, producto: r.producto, ruta: r.ruta, motivo: '`rama` fuera de forma: no se adivina qué está publicado' });
          R.marcar(r.ruta, 'no_medido', 'ilegible');
        }
        continue;
      }
      try {
        leido = cp.execFileSync('git', ['-C', path.join(raiz, r.ruta), 'show', `origin/${rama}:${g.archivo}`],
          { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 32 * 1024 * 1024 });
      } catch (_) { leido = null; }
      if (leido === null) {
        avisos.push(`  ⚠️ ${nombre} (${grupo}): no pude leer ${g.archivo} de origin/${rama} — se compara el archivo del disco, que puede estar en otra rama`);
        try { leido = fs.readFileSync(f, 'utf8'); }
        catch (_) {
          textos[nombre] = null; ausentes++;
          if (juega) {
            R.res.no_medidos.push({ grupo, producto: r.producto, ruta: r.ruta,
              motivo: hayCarpeta ? `no se pudo leer ${g.archivo} ni de origin/${rama} ni del disco` : 'no está en la carpeta de los clones' });
            R.marcar(r.ruta, 'no_medido', hayCarpeta ? 'ilegible' : 'sin_clon');
          }
          continue;
        }
        if (juega) { R.res.desde_disco.push({ grupo, producto: r.producto }); R.marcar(r.ruta, 'desde_disco', null); }
      }
      textos[nombre] = leido;
    }
    const presentes = Object.entries(textos).filter(([, t]) => t !== null);
    if (presentes.length < 2) {
      lineas.push(`  ${grupo}: sólo ${presentes.length} repo(s) en esta máquina — no alcanza para comparar`);
      if (juega) {
        R.res.grupos_sin_comparar.push({ grupo, motivo: `sólo ${presentes.length} repo(s) leído(s): no alcanza para comparar` });
        for (const [n] of presentes) R.marcar(rutaDe[n], 'no_medido', 'grupo_sin_comparar');
      }
      continue;
    }
    // en cuántos rasgos quedó cada repo del lado distinto: el lado más chico (con empate, los dos)
    const contar = (lado) => { for (const n of new Set(lado.map((x) => rutaDe[x]))) { const e = R.rutas.get(n); if (e) e.divergencias += 1; } };
    for (const rasgo of cfg.rasgos) {
      // Un rasgo sin `id` o sin `patron` NO se saltea en silencio: `new RegExp(undefined)` compila
      // sin quejarse, no matchea nunca, y sumaría una comparación que en realidad no se hizo — o
      // sea, inflaría el "todos coinciden" con una medición fantasma.
      if (!rasgo.id || typeof rasgo.patron !== 'string') {
        console.log(`🔴 hay una entrada en "rasgos" sin id o sin patron: ${JSON.stringify(rasgo).slice(0, 120)}`);
        console.log('   Un rasgo que no se puede evaluar NO es un rasgo que pasa.');
        R.marcarTodas('no_medido', 'ilegible');
        return terminar(o, R, 2, 'no_medido', 'hay una entrada en "rasgos" sin id o sin patron');
      }
      // ¿Le aplica a este grupo? Con `grupos` explícito, sólo a ésos. Sin `grupos`, a todos los
      // grupos salvo los que pidieron recibir únicamente rasgos que los nombren.
      if (!aplica(rasgo, grupo, g)) continue;
      let rx;
      try { rx = new RegExp(rasgo.patron, 'm'); }
      catch (e) {
        console.log(`🔴 el rasgo ${rasgo.id} tiene un patrón ilegible: ${e.message}`);
        R.marcarTodas('no_medido', 'ilegible');
        return terminar(o, R, 2, 'no_medido', `el rasgo ${rasgo.id} tiene un patrón ilegible`);
      }
      comparados++;
      // Con `bloque`, el patrón se evalúa sólo sobre ese bloque de nivel raíz (ausente = no lo tiene).
      const donde = (t) => (rasgo.bloque ? (bloqueRaiz(t, rasgo.bloque) || '') : t);
      const tiene = presentes.filter(([, t]) => rx.test(donde(t))).map(([n]) => n);
      const clave = `${grupo}/${rasgo.id}`;
      // los repos en camino salen de «no lo tienen» hasta su revisión; si ya lo tienen, la entrada sobra y se dice
      const viajan = enCamino.get(clave) || new Map();
      for (const n of tiene) if (viajan.has(rutaDe[n])) lineas.push(`  ℹ️ ${grupo} · ${rasgo.que}: ${n} ya lo tiene en lo publicado — su entrada de en_camino sobra, borrala`);
      const enViaje = presentes.filter(([n, t]) => !rx.test(donde(t)) && viajan.has(rutaDe[n])).map(([n]) => n);
      const noTiene = presentes.filter(([n, t]) => !rx.test(donde(t)) && !viajan.has(rutaDe[n])).map(([n]) => n);
      if (enViaje.length) {
        const revisiones = [...new Set(enViaje.map((n) => viajan.get(rutaDe[n]).revision))].sort().join(', ');
        lineas.push(`  ⏳ ${grupo} · ${rasgo.que}: en camino a ${enViaje.join(', ')} (revisar ${revisiones})`);
      }

      // 🔴 UNANIMIDAD NO ES SIEMPRE ACUERDO. Este control compara los productos
      // ENTRE SÍ, así que si los cinco dejan de hacer lo mismo a la vez, los cinco coinciden y
      // sale verde. Para los rasgos que tienen un criterio ÚNICO escrito afuera —hoy, el guión
      // `scripts/ci/audit-dependencies.js`— eso no alcanza: un rasgo `exigido` que NADIE
      // cumple es un hallazgo, no un acuerdo. Sin esto, borrar el `dotnet restore` de los cinco
      // backends el mismo día dejaría a los cinco escaneando a ciegas, en verde.
      if (rasgo.exigido && !tiene.length) {
        if (!noTiene.length) continue;                      // todos en camino: ninguno lo hace TODAVÍA, y eso está dicho
        if (declaradas.has(clave)) {
          lineas.push(`  ⚠️ ${grupo} · ${rasgo.que}: NINGUNO lo hace, DECLARADO (revisar ${declaradas.get(clave).revision})`);
          continue;
        }
        divergencias++;
        R.res.divergencias.push({ grupo, rasgo: rasgo.id, que: rasgo.que, tienen: [], no_tienen: noTiene, ninguno: true });
        contar(noTiene);
        lineas.push(`  🔴 ${grupo} · ${rasgo.que}`);
        lineas.push(`       NINGUNO lo hace — y el criterio único (${rasgo.criterio || 'scripts/ci/'}) sí.`);
        lineas.push('       Coincidir en no hacerlo no es estar de acuerdo: es el mismo agujero en los cinco.');
        continue;
      }

      if (!tiene.length || !noTiene.length) continue;       // todos igual: nada que decir
      if (declaradas.has(clave)) {
        lineas.push(`  ⚠️ ${grupo} · ${rasgo.que}: difiere, DECLARADO (revisar ${declaradas.get(clave).revision})`);
        continue;
      }
      divergencias++;
      R.res.divergencias.push({ grupo, rasgo: rasgo.id, que: rasgo.que, tienen: tiene, no_tienen: noTiene });
      if (tiene.length <= noTiene.length) contar(tiene);
      if (noTiene.length <= tiene.length) contar(noTiene);
      lineas.push(`  🔴 ${grupo} · ${rasgo.que}`);
      lineas.push(`       lo tienen: ${tiene.join(', ')}`);
      lineas.push(`       NO lo tienen: ${noTiene.join(', ')}`);
    }
  }

  for (const l of lineas) console.log(l);
  if (avisos.length) {
    console.log(`\n⚠️ ${avisos.length} archivo(s) se compararon desde el DISCO y no desde lo publicado:`);
    avisos.forEach(a => console.log(a));
  }
  if (ausentes) console.log(`\n⚠️ ${ausentes} repo(s) no están en esta máquina: NO se compararon. "No medido" no es "coincide".`);
  R.res.comparaciones = comparados;
  if (comparados === 0) {
    console.log('🔴 no se comparó nada — no puedo opinar');
    // una declaración vencida sale 1 aunque no se haya podido comparar nada, como siempre
    return terminar(o, R, R.res.vencidas.length ? 1 : 2, 'no_medido', 'no se comparó nada');
  }
  // se comparó: medido si todo se leyó de lo publicado; parcial si algo quedó afuera o salió del disco
  const estado = R.res.no_medidos.length || R.res.desde_disco.length || R.res.grupos_sin_comparar.length ? 'parcial' : 'medido';
  if (divergencias) {
    console.log(`\n🔴 ${divergencias} divergencia(s) entre productos, sobre ${comparados} comparación(es).`);
    console.log('   Si alguna es legítima, declarala en product-parity.json con motivo y fecha.');
    return terminar(o, R, 1, estado, null);
  }
  if (R.res.vencidas.length) {
    console.log(`\n🔴 ${R.res.vencidas.length} diferencia(s) declarada(s) vencida(s): o se cierran, o se re-declaran con fecha nueva.`);
    return terminar(o, R, 1, estado, null);
  }
  console.log(`✅ paridad entre productos: ${comparados} comparación(es), todos coinciden`);
  return terminar(o, R, 0, estado, null);
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { main, bloqueRaiz, normalizarGrupo, configPorDefecto, leerDeclaradas, leerEnCamino, ramaDe };
