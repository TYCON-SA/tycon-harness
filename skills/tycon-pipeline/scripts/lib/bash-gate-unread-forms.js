'use strict';
// El «no sé» del freno de escrituras (historia 10.32): una forma del shell que el lector común no lee, en un comando que
// nombra una zona protegida. Vive aparte para que on-bash-write-gate.js quede debajo del tope de tamaño; el freno lo
// carga como una de sus partes, y sin él frena y lo nombra.
const os = require('os');
const path = require('path');
const { NOMBRA } = require('./bash-gate-signed-folders.js');
// quien no pasa dónde anotar una falla atrapada la ve igual, en la salida de errores: una falla callada no se pierde
const avisar = (e) => { try { process.stderr.write(`tycon-pipeline: falla atrapada en el «no sé» del freno de escrituras: ${(e && e.stack) || e}\n`); } catch { /* sin salida */ } };

// El freno lee el comando con código propio, y bash tiene cientos de formas de armar una ruta. En vez de seguir cada una,
// el lector común dice cuáles no lee (`FORMAS_SIN_LEER` de scripts/lib/shell-parse.js). Si el comando usa una y además
// nombra una zona protegida, el freno no sabe adónde escribe: frena y lo dice. Sin mención, no mira nada y decide como
// siempre.
const VARIABLE_DEL_SHELL = /\$\{[^{}$]*\}|\$(?:[A-Za-z_]\w*|\d+|[@*#?!-])/g;
// (lo de adentro, sin la barra en la segunda alternativa y con tope de largo: cada letra se lee de una sola manera, y
// miles de `[` sin cerrar no hacen esperar al freno)
// Un `]` pegado a la apertura (o detrás de `!` o `^`) es una letra del corchete, no su cierre: `[]t]`.
const UN_CORCHETE = /\[[!^]?\]?(?:\\.|[^\]\s\\]){0,64}\]/g;
const CUALQUIERA = '\u0001';                              // lo que deja un corchete de comodín: una letra cualquiera
const escaparParaExpresion = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * La zona protegida o la carpeta firmada que el texto del comando nombra, o null. «Nombra» es una mención en el texto, no
 * una ruta resuelta: se mira tal cual y también sin las barras de fin de renglón, sin comillas, sin barras invertidas
 * y sin variables, y con cada corchete de comodín como una letra cualquiera (`.tycon-pipelin[e\]]`). Una zona cuenta
 * escrita absoluta, con `~` o con `$HOME`. Sin mayúsculas ni minúsculas: de más frena, de menos no.
 */
function mencionaZona(cmd, { zonas = [], home = os.homedir() } = {}) {
  const t = String(cmd || '');
  const casa = String(home || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const conCasa = (x) => x.replace(/\$\{HOME\}|\$HOME(?![\w])/g, '~');
  const junto = t.replace(/\\\r?\n/g, '');
  const sinComillas = junto.replace(/['"]/g, '');
  const sinBarras = sinComillas.replace(/\\/g, '');
  const lecturas = new Set();
  for (const x of [t, junto, sinComillas, sinBarras, sinComillas.replace(/\\/g, '/')]) {
    lecturas.add(conCasa(x).toLowerCase());
    lecturas.add(conCasa(x).replace(VARIABLE_DEL_SHELL, '').toLowerCase());
  }
  // un corchete de comodín vale una letra cualquiera: se saca antes que las barras, que son parte de él
  const deCorchetes = junto.includes('[') ? conCasa(sinComillas).replace(UN_CORCHETE, CUALQUIERA).replace(/\\/g, '').toLowerCase() : null;
  // (y también sin las variables, como las demás lecturas: `.tycon-pipelin${X}[e\]]`)
  const conCorchetes = deCorchetes === null ? null : `${deCorchetes}\n${deCorchetes.replace(VARIABLE_DEL_SHELL, '')}`;
  const escritas = [];                                     // cada zona, como se la puede escribir
  for (const z of zonas) {
    const abs = String(z || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (abs.length < 2) continue;
    escritas.push({ zona: z, texto: abs.toLowerCase() });
    if (casa && abs.toLowerCase().startsWith(`${casa.toLowerCase()}/`)) escritas.push({ zona: z, texto: `~${abs.slice(casa.length)}`.toLowerCase() });
  }
  const borde = (c) => c === undefined || !/[\w-]/.test(c);
  for (const { zona, texto } of escritas) {
    for (const l of lecturas) {
      for (let k = l.indexOf(texto); k >= 0; k = l.indexOf(texto, k + 1)) if (borde(l[k + texto.length])) return zona;
    }
    if (conCorchetes && conCorchetes.includes(CUALQUIERA)) {
      const re = new RegExp(`${[...texto].map((c) => `(?:${escaparParaExpresion(c)}|${CUALQUIERA})`).join('')}(?![\\w-])`);
      const m = re.exec(conCorchetes);
      if (m && m[0].includes(CUALQUIERA)) return zona;
    }
  }
  for (const l of lecturas) { const m = NOMBRA.exec(l); if (m) return m[0]; }
  // la carpeta firmada con un corchete en el nombre (`.tycon/exemption[s\]]`): `.tycon` y un corchete en la misma palabra
  if (conCorchetes) {
    const tycon = [...'.tycon'].map((c) => `(?:${escaparParaExpresion(c)}|${CUALQUIERA})`).join('');
    const m = new RegExp(`${tycon}[\\\\/]+[\\w.${CUALQUIERA}-]*`).exec(conCorchetes) || new RegExp(`${tycon}`).exec(conCorchetes);
    if (m && m[0].includes(CUALQUIERA)) return m[0].split(CUALQUIERA).join('[…]');
  }
  return null;
}

// una decisión por comando: las lecturas de más del mismo comando (sin comentarios, con un `;` tras las cabeceras) no
// vuelven a leerlo
const noSeYaMirado = new Map();
/**
 * El «no sé» del freno de escrituras: `{ block }` si el comando nombra una zona protegida y usa una forma que el lector
 * común no lee, o si con esa mención el lector no pudo contestar; null si no.
 */
function noSePorFormaSinLeer(event, { zonas, home, lector, alFallar = avisar } = {}) {
  const cmd = String(event?.comandoTalCual || event?.tool_input?.command || '');
  if (!cmd) return null;
  // la carpeta del comando: con ella el lector reconoce el mismo archivo escrito `l` y leído `./l` o `"$PWD/l"`
  // (sin carpeta en el evento, `undefined`: el lector usa la del proceso, que es la de la sesión; con `null` compararía
  // los nombres como están escritos)
  const cwd = typeof event?.cwd === 'string' && event.cwd ? event.cwd : undefined;
  const clave = `${zonas.join('\n')}\n${home}\n${cwd}\n${cmd}`;
  if (!lector && noSeYaMirado.has(clave)) return noSeYaMirado.get(clave);
  const decidir = () => {
    const mencion = mencionaZona(cmd, { zonas, home });
    if (!mencion) return null;
    const cartel = (porque, como) => ({ block: [
      `⛔ tycon-pipeline — no sé adónde escribe este comando: ${porque}, y nombra algo protegido (${String(mencion).slice(0, 160)}).`,
      '',
      '  El freno no sigue cada forma del shell: ante una que no lee y algo protegido, frena en vez de adivinar.',
      `  Cómo seguir: ${como}`,
      '',
    ].join('\n') });
    let formas;
    try {
      const sp = typeof lector === 'function' ? lector() : require('./bash-gate-expansions.js').partidorComun();
      if (!sp || !Array.isArray(sp.FORMAS_SIN_LEER) || typeof sp.leerComando !== 'function') throw new Error('el lector común no trae la lista de formas sin leer');
      formas = sp.leerComando(cmd, { cwd, home }).formasSinLeer;
      if (!Array.isArray(formas)) throw new Error('el lector común no dijo qué formas no lee');
    } catch (e) {
      alFallar(e, 'FRENÓ POR FALLA DEL LECTOR');
      return cartel(`el lector de comandos no pudo leerlo (${String((e && e.message) || e).slice(0, 120)})`,
        'es una falla del freno, no del comando: avisá para que se arregle; mientras tanto, partilo en comandos más simples o escribí con el editor (Edit/Write).');
    }
    if (!formas.length) return null;
    const una = formas[0];
    const mas = formas.length > 1 ? ` (y ${formas.length - 1} más: ${[...new Set(formas.slice(1).map((f) => f.forma))].join(', ')})` : '';
    return cartel(`usa una forma que el freno no lee, «${una.forma}» en «${una.tramo}»${mas}`,
      'partí el comando en pasos que no usen esa forma, o escribí el archivo con el editor (Edit/Write). Una función de ayuda, pasala a un guion en la carpeta temporal y corré el guion en otro comando, con su ruta escrita.');
  };
  const r = decidir();
  if (!lector) { if (noSeYaMirado.size > 64) noSeYaMirado.clear(); noSeYaMirado.set(clave, r); }
  return r;
}

/**
 * Las zonas protegidas que el «no sé» busca nombradas en el comando: la carpeta del estado y el árbol instalado del arnés
 * (las mismas de `zonaProtegida`, en bash-gate-zones.js), cada una también por su ruta real. Si no se pueden armar, no se
 * deja de mirar: quedan las carpetas de siempre de la casa.
 */
function zonasProtegidas(opts = {}, { home = os.homedir(), alFallar = avisar } = {}) {
  try {
    const io = require('./story-gate-io.js');
    const installedTree = require('./installed-tree.js');
    const stateDir = opts.stateDir || io.DEFAULT_STATE_DIR;
    const installedRoots = Array.isArray(opts.installedRoots) ? opts.installedRoots : io.defaultInstalledRoots();
    return [stateDir, installedTree.realPath(stateDir), ...installedRoots, ...installedRoots.map((x) => installedTree.realPath(x))];
  } catch (e) {
    alFallar(e);
    // la carpeta del estado de antes la nombra la pieza de las rutas del arnés, la misma que el freno ya carga para la
    // carpeta del estado de hoy; sin ella queda sólo la de hoy, con su falla anotada (la ruta vieja no se escribe a mano:
    // lo mide T3 de tycon-home.test.js)
    const pieza = path.join(__dirname, '..', '..', '..', '..', 'scripts', 'setup', 'harness', 'tycon-home.js');
    let deAntes = null;
    try { deAntes = require(pieza).legacyStateDir(home); } catch (e2) { alFallar(e2); }
    return [deAntes, path.join(home, '.tycon')].filter(Boolean);
  }
}

/**
 * El «no sé» del freno, con sus zonas: `{ block }` o null. `alFallar` anota una falla atrapada en el registro del freno.
 * No tira: si algo de adentro falla, frena (la red del freno deja pasar lo que tira, y esto es un freno).
 */
function noSe(event, opts = {}, alFallar = avisar) {
  try {
    const home = opts.home || os.homedir();
    return noSePorFormaSinLeer(event, { zonas: zonasProtegidas(opts, { home, alFallar }), home, lector: opts.lectorComun, alFallar });
  } catch (e) {
    alFallar(e, 'FRENÓ POR FALLA');
    return { block: '⛔ tycon-pipeline — el «no sé» del freno de escrituras falló y no pudo mirar el comando: el comando no corrió. Reintentalo; si se repite, decíselo a la persona.\n' };
  }
}

module.exports = { mencionaZona, noSe, noSePorFormaSinLeer, zonasProtegidas };
