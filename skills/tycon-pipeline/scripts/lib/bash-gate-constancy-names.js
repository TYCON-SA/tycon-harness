'use strict';
// Los nombres de constancia adentro de una carpeta. Vive aparte para que bash-gate-expansions.js, que lo exporta,
// quede debajo del tope de tamaño.
const fs = require('fs');
const os = require('os');
const path = require('path');

/** Lo que se llama como una constancia adentro de una carpeta, en rutas relativas; null si no se pudo revisar entera. */
function nombresDeConstancia(dir, tope = 20000) {
  const out = [];
  const pendientes = [''];
  let vistos = 0;
  while (pendientes.length) {
    const rel = pendientes.shift();
    let entradas;
    try { entradas = fs.readdirSync(path.join(dir, rel), { withFileTypes: true }); } catch (_) { return null; }
    for (const e of entradas) {
      if (++vistos > tope) return null;
      const r = path.join(rel, e.name);
      if (/^control-changes|^exemptions\.jsonl$/i.test(e.name)) out.push(r);
      let carpeta = e.isDirectory();
      // un enlace a una carpeta se sigue (`cp -L`, `rsync -L`); el tope corta un enlace que vuelve sobre sí
      if (e.isSymbolicLink()) { try { carpeta = fs.statSync(path.join(dir, r)).isDirectory(); } catch (_) { carpeta = false; } }
      if (carpeta && e.name !== '.git') pendientes.push(r);
    }
  }
  return out;
}

/**
 * ¿Una copia de trabajo que vuelve entera desde la Papelera, a un lugar que no existe y no está dentro de un repo, con
 * cada constancia que trae idéntica a la del último commit de esa copia? Así no escribe ninguna: trae las que git ya
 * conoce. Una cambiada, nueva, ignorada por git, un enlace, o una copia que git no puede leer: no.
 * El commit es el de esa misma copia: lo que vuelve queda fuera de los repos, y copiar sus constancias a un repo lo
 * frenan las otras reglas.
 */
function vuelveDeLaPapelera(origen, lugar, dentroDeUnRepo, constancias, antes = []) {
  const casa = process.env.HOME || os.homedir();
  const o = path.resolve(String(origen));
  // un tramo anterior del mismo comando que nombra la copia la puede haber cambiado: lo del disco ya no es lo que vuelve
  if (antes.some((t) => String(t).includes(path.basename(o)))) return false;
  const papeleras = [path.join(casa, '.Trash'), path.join(casa, '.local', 'share', 'Trash')];
  const bajoLaPapelera = (p, lista) => lista.some((d) => p.startsWith(d + path.sep));
  if (!bajoLaPapelera(o, papeleras)) return false;
  // una carpeta de verdad, también por su ruta real: un enlace en la Papelera puede apuntar a un repo
  try {
    if (!fs.lstatSync(o).isDirectory()) return false;
    const reales = papeleras.map((p) => { try { return fs.realpathSync(p); } catch (_) { return p; } });
    if (!bajoLaPapelera(fs.realpathSync(o), reales)) return false;
  } catch (_) { return false; }
  if (fs.existsSync(lugar) || dentroDeUnRepo(lugar) || !fs.existsSync(path.join(o, '.git')) || !constancias || !constancias.length) return false;
  // los archivos que trae, también los de adentro de una carpeta de constancias
  const archivos = [];
  const pendientes = [...constancias];
  while (pendientes.length) {
    const rel = pendientes.shift();
    let st;
    try { st = fs.lstatSync(path.join(o, rel)); } catch (_) { return false; }
    if (st.isDirectory()) {
      let hijos;
      try { hijos = fs.readdirSync(path.join(o, rel)); } catch (_) { return false; }
      pendientes.push(...hijos.map((h) => path.join(rel, h)));
    } else if (st.isFile()) archivos.push(rel);
    else return false;
    if (archivos.length + pendientes.length > 5000) return false;
  }
  if (!archivos.length) return false;
  // lo que tiene el último commit, sin dejar que la configuración de esa copia corra nada
  // (ni lo que le falte a la copia se pide a un remoto: el pedido corre comandos de su configuración)
  const env = { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_NAMESPACE']) delete env[k];
  const r = require('child_process').spawnSync('git', ['--literal-pathspecs', '-C', o, '-c', 'core.fsmonitor=false', '-c', 'protocol.allow=never', 'ls-tree', '-r', '-z', '--full-tree', 'HEAD', '--',
    ...archivos.map((a) => a.split(path.sep).join('/'))], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000, env });
  if (r.error || r.status !== 0) return false;
  const deGit = new Map();
  for (const e of String(r.stdout).split('\0')) {
    const m = /^\d+ blob ([0-9a-f]{40}|[0-9a-f]{64})\t([^]+)$/.exec(e);
    if (m) deGit.set(m[2], m[1]);
  }
  return archivos.every((rel) => {
    const id = deGit.get(rel.split(path.sep).join('/'));
    if (!id) return false;
    let datos;
    try { datos = fs.readFileSync(path.join(o, rel)); } catch (_) { return false; }
    const hash = require('crypto').createHash(id.length === 64 ? 'sha256' : 'sha1');
    return hash.update(`blob ${datos.length}\0`).update(datos).digest('hex') === id;
  });
}

module.exports = { nombresDeConstancia, vuelveDeLaPapelera };
