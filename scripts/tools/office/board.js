#!/usr/bin/env node
'use strict';
/*
 * board.js — la única forma de escribir el tablero de la oficina, en la máquina.
 *
 * Las reglas viven en board-core.js, que comparte con el sitio (historia 8.340): lo que hace cada comando, su uso y sus
 * salidas están descritos ahí. Esta herramienta suma lo que sólo tiene la máquina: las sesiones vivas, para avisar al
 * guardar una fila en curso cuyo `quien` no dice su número en lo que hace. Es también la línea de comandos.
 *
 * Con el tablero en el sitio (historia 8.341, board-remote.js), la línea de comandos escribe por el sitio y las funciones
 * que cargan main-check, coordination.js y la oficina hacen lo mismo: las que escriben corren board.js como proceso hijo
 * (sin shell, tope de 15 s), que decide con red; las que leen leen la copia del sitio. Sin modo compartido, son las de
 * board-core sin cambios.
 *
 * Casos: scripts/tests/office-task-numbers.test.js, scripts/tests/office-board-forecast.test.js,
 * scripts/tests/site-shared-board.test.js (T28), scripts/tests/office-board-remote.test.js (T28)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const core = require('./board-core.js');
const { claudeDir } = require(path.join(__dirname, '..', '..', 'setup', 'harness', 'tycon-home.js'));

let remote = null;
const BR = () => { if (!remote) remote = require('./board-remote.js'); return remote; };

/** Las sesiones vivas de la máquina con lo que dice cada una que hace: `[{ nombre, texto }]`. Sin dato, lista vacía. */
function liveSessions(home, sdir) {
  try {
    const map = require(path.join(__dirname, '..', 'work-in-progress.js')).sessionsBySid(path.join(claudeDir(home), 'sessions'), [], null);
    const out = [];
    for (const [sid, s] of map) {
      if (!s || !s.alive || !s.name) continue;
      let texto = '';
      try { texto = String(JSON.parse(fs.readFileSync(path.join(sdir, 'doing', `${sid}.json`), 'utf8')).text || ''); } catch { /* sin nota */ }
      out.push({ nombre: s.name, texto });
    }
    return out;
  } catch { return []; }
}

core.useLiveSessions(liveSessions);

// ── El modo compartido para quien carga board.js ────────────────────────────────────────────────────────────────────

// si no se puede saber dónde vive el tablero, no se escribe en ninguno: volver al local en silencio escribiría el
// tablero congelado de una máquina que ya trabaja contra el sitio
const enElSitio = (sdir) => {
  try { return BR().usaElSitio(sdir); } catch (e) { throw new Error(`no pude saber si el tablero vive en el sitio (${e.message}): no escribí nada`); }
};

/** Un archivo aparte, sólo para pasarle algo al proceso hijo; se borra al volver. */
function conArchivo(valor, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tablero-hijo-'));
  const file = path.join(dir, 'valor.json');
  try { fs.writeFileSync(file, JSON.stringify(valor)); return fn(file); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

const porSitio = (nombre, local, argvDe) => function porSitioOLocal(sdir, ...args) {
  if (!enElSitio(sdir)) return local(sdir, ...args);
  return argvDe(sdir, ...args);
};
const hijo = (sdir, argv) => BR().porElHijo(sdir, argv);

const add = porSitio('add', core.add, (sdir, pairs) => hijo(sdir, ['add', ...pairs]));
// `sinCola`: con el tablero en el sitio y sin red, no lo deja en la cola; sale con error (tomar una ficha: una toma
// diferida no sirve)
// `visto`: lo que quien llama leyó de la fila antes de decidir (`{ campo: valor }`). Con el tablero en el sitio va como
// el «antes» del cambio: si otra máquina cambió la fila después de esa lectura, el sitio lo rechaza en vez de pisarla
const deMas = ({ sinCola = false, visto = null } = {}) => [...(sinCola ? ['--no-queue'] : []), ...(visto && typeof visto === 'object' ? ['--seen', JSON.stringify(visto)] : [])];
const set = porSitio('set', core.set, (sdir, id, pairs, o = {}) => hijo(sdir, ['set', id, ...pairs, ...deMas(o)]));
const close = porSitio('close', core.close, (sdir, id, { real = null, ...o } = {}) => hijo(sdir, ['close', id, ...(real ? ['--real', real] : []), ...deMas(o)]));
const drop = porSitio('drop', core.drop, (sdir, id, motivo, o = {}) => hijo(sdir, ['drop', id, '--reason', String(motivo || ''), ...deMas(o)]));
const tocaConfirm = porSitio('tocaConfirm', core.tocaConfirm, (sdir, id) => hijo(sdir, ['due', 'confirm', id]));
const tocaDrop = porSitio('tocaDrop', core.tocaDrop, (sdir, id) => hijo(sdir, ['due', 'drop', id]));
const restore = porSitio('restore', core.restore, (sdir, name) => hijo(sdir, ['restore', name]));
const save = porSitio('save', core.save, (sdir, raw, { allowShrink = false } = {}) => conArchivo(raw, (f) => hijo(sdir, ['save', '--from', f, ...(allowShrink ? ['--allow-shrink'] : [])])));
const sync = porSitio('sync', core.sync, (sdir, facts) => conArchivo(facts || [], (f) => hijo(sdir, ['sync', '--facts', f])));
const setMeta = porSitio('setMeta', core.setMeta, () => ({ code: 2, lines: ['⛔ el tablero vive en el sitio: set-meta no se puede hacer desde acá. Para cambiar algo más, board.js export --to <archivo>, editalo y board.js save --from <archivo>'] }));
// la caída al tablero local que dijo el hijo vuelve como aviso: la oficina lo muestra
const photo = porSitio('photo', core.photo, (sdir) => {
  const r = hijo(sdir, ['photo']);
  const caida = BR().caidaDe(r.lines);
  return r.code === 0 ? { written: true, ...(caida ? { aviso: caida } : {}) } : { written: false, aviso: r.lines.join(' ') };
});
const check = porSitio('check', core.check, (sdir) => hijo(sdir, ['check']));

/** El tablero crudo: con el tablero en el sitio, el de la copia con las filas de la cola. */
function readBoardRaw(sdir) {
  if (!BR().sharedMode(sdir)) return core.readBoardRaw(sdir);
  const { raw } = BR().rawDeLaCopia(sdir);
  return { raw, text: JSON.stringify(raw) };
}

/** El contador: con el tablero en el sitio, el de la copia (el próximo menos uno). */
function readNumbers(sdir) {
  if (!BR().sharedMode(sdir)) return core.readNumbers(sdir);
  const c = BR().leerCopia(sdir) || {};
  const m = /^T-(\d+)$/.exec(String(c.proximo || ''));
  return { ultimo: m ? Number(m[1]) - 1 : 0, dados: c.dados && typeof c.dados === 'object' ? c.dados : {} };
}

/** «Te toca»: con el tablero en el sitio, las líneas de la copia. */
function toca(sdir, opts = {}) {
  if (!BR().sharedMode(sdir)) return core.toca(sdir, opts);
  const c = BR().leerCopia(sdir) || {};
  const t = Array.isArray(c.teToca) ? c.teToca : [];
  return { code: 0, lines: t.length ? t.map((l) => `${core.tocaId(l)} · ${l}`) : ['no hay líneas en «Te toca»'] };
}

/** El último hecho de una fila: con el tablero en el sitio, de los hechos de la copia. */
function lastFactLine(sdir, id) {
  if (!BR().sharedMode(sdir)) return core.lastFactLine(sdir, id);
  const c = BR().leerCopia(sdir) || {};
  const e = [...(Array.isArray(c.hechos) ? c.hechos : [])].reverse().find((x) => x && x.id === id);
  const hora = /^\d{4}-\d\d-\d\dT(\d\d:\d\d)/.exec(String(e && e.hora));
  return e ? `último hecho: ${e.clave} (${e.tipo}) a las ${hora ? hora[1] : e.hora}` : null;
}

/** Las fotos del pronóstico: con el tablero en el sitio, las de la copia (`origen: 'sitio'`). */
function photos(sdir) {
  if (!BR().sharedMode(sdir)) return core.photos(sdir);
  const c = BR().leerCopia(sdir) || {};
  if (c.fotos && typeof c.fotos === 'object' && !Array.isArray(c.fotos)) return { fotos: c.fotos, origen: 'sitio' };
  return { ...core.photos(sdir), origen: 'maquina' };
}

module.exports = { ...core, liveSessions, add, set, close, drop, tocaConfirm, tocaDrop, restore, save, sync, setMeta, photo, check, readBoardRaw, readNumbers, toca, lastFactLine, photos };

if (require.main === module) {
  BR().run(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => { process.stderr.write(`⛔ board.js: ${e && e.message ? e.message : e}\n`); process.exitCode = 2; });
}
