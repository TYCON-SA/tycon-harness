'use strict';
// Las partes de un comando que empieza con un `cd` (las usa bash-gate-records.js) y las carpetas donde puede correr lo que
// el comando nombra después de cambiar de carpeta de un modo que no se sigue (las usa el lector de guiones de
// bash-gate-scripts.js). Vive aparte para que esos módulos queden debajo del tope de tamaño.
const os = require('os');
const path = require('path');
const { extractWriteTargets, quitarCuerposDeHeredoc } = require('./bash-gate-targets.js');
const { citarParaElShell, partidorComun, pelarEnv, resolveTarget } = require('./bash-gate-expansions.js');

/**
 * Las dos partes de un comando que empieza con un `cd` (o `pushd`, `chdir`) encadenado con `&&`: `antes`, lo que va
 * encadenado con `&&` o `|` desde el `cd`, y `despues`, desde el primer separador que puede correr algo en la carpeta de
 * partida (un `;`, un salto de línea, `||`, un `&` suelto, un paréntesis, llaves o una comilla invertida fuera de
 * comillas). Lo de `antes` corre sólo en la carpeta del `cd`, porque si el `cd` falla el `&&` corta; lo de `despues`
 * puede correr en la de partida. `despues` vacío: todo corre después del `cd`. null si no empieza así.
 */
function partesDelCd(cmd) {
  const s = quitarCuerposDeHeredoc(String(cmd));
  if (!/^\s*(?:builtin\s+)?(?:cd|pushd|chdir)\s/.test(s)) return null;
  let q = null;
  let encadenado = false;
  const corte = (i) => (encadenado ? { antes: s.slice(0, i), despues: s.slice(i) } : null);
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && q !== "'") { i++; continue; }
    if (q) { if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === '&' && s[i + 1] === '&') { encadenado = true; i++; continue; }
    if (c === '|' && s[i + 1] === '|') return corte(i);
    // el primer separador es el `&&` del cd: `cd d | x` corre el cd en otro proceso
    if (c === '|') { if (!encadenado) return null; continue; }
    if (c === ';' || c === '\n' || c === '\r' || c === '(' || c === ')' || c === '{' || c === '}' || c === '`') return corte(i);
    // `2>&1`, `>&2`, `&>archivo` y `|&` son redirecciones, no un `&` que manda al fondo
    if (c === '&' && !/[>&|]/.test(s[i - 1] || '') && s[i + 1] !== '>') return corte(i);
  }
  return encadenado ? { antes: s, despues: '' } : null;
}

// una palabra del shell, con sus comillas: `"my dir"` es una sola
const PALABRA = String.raw`(?:'[^']*'|"(?:\\.|[^"\\])*"|\\.|[^\s;&|()<>'"\\])+`;
// un cambio de carpeta: `cd`, `pushd`, `popd`, `chdir` (con su carpeta o sin ella), la carpeta de `env -C` (también
// pegada, `-Csub`, o detrás de otras letras, `-iC sub`), `sudo -D` o `--chdir` (también abreviada: `--chd`), y el `-execdir` de `find`, que corre en
// la carpeta de cada cosa que encuentra
const CAMBIO_DE_CARPETA = new RegExp(String.raw`(?:^|[\s;&|({])(?:(cd|pushd|popd|chdir)(?=[\s;&|)}]|$)(?:[ \t]+(${PALABRA}))?|(env|sudo)\b[^;&|\n]*?[ \t](?:-[iv0]*C|-D|--c(?:h(?:d(?:ir?)?)?)?(?![\w-]))(?:=|[ \t]*)(${PALABRA})|find\b((?:[ \t]+(?!-)${PALABRA})*)[^;&|\n]*?[ \t]-execdir\b)`, 'g');

/**
 * Las carpetas de los `env` que empiezan en `t`, en orden: todas las `-C`/`--chdir` de cada uno (`env -C a -C b`) y las de
 * un `env` que corre detrás de otro (`env -C a env -C b`, que corre en `a/b`). Las lee `pelarEnv`, con sus comillas.
 */
function carpetasDeLosEnv(t) {
  const out = [];
  let r = pelarEnv(t);
  for (let k = 0; k < 8 && r.carpetas.length; k++, r = pelarEnv(r.resto)) out.push(...r.carpetas);
  return out;
}
// lo que el shell ve como un cambio de carpeta aunque lo escriba raro (`c\d`, `c''d`)
const NOMBRA_UN_CAMBIO = /(?:^|[^\w$-])(?:cd|pushd|popd|chdir)(?![\w-])/g;
// una carpeta que se lee tal cual: sin variables, comodines, llaves, barras invertidas ni las formas de la pila (`~-`,
// `-2`, `+1`); `--`, `-L` o `-P` delante no dejan saber cuál es
const RUTA_LISA = /^(?:~(?=\/|$))?[^$`*?[\]{}\\~]*$/;

/**
 * El `cd` a una carpeta del disco, para ponerlo delante del guion que corre en ella, escrito de un modo que
 * `carpetasPosibles` sigue: si no, el guion que ese guion corre quedaría sin leer. En Windows va con `/` (`C:/lab/sub`, la
 * misma carpeta para bash). Si una carpeta de arriba trae algo que no se lee tal cual (`~`, `$`, una comilla, un comodín),
 * va relativa a `desde`, la carpeta del comando. Si tampoco así se lee, queda entera.
 */
function cdDeLaCarpeta(carpeta, desde, platform = process.platform) {
  const win = platform === 'win32';
  const conBarras = (p) => (win ? require('./path-resolver.js').slashPath(p, 'win32') : p);
  const seSigue = (p) => p !== '' && !p.startsWith('-') && RUTA_LISA.test(p) && !/['"]/.test(p);
  const entera = conBarras(String(carpeta));
  const relativa = conBarras((win ? path.win32 : path.posix).relative(String(desde), String(carpeta)));
  return `cd ${citarParaElShell(!seSigue(entera) && seSigue(relativa) ? relativa : entera)}`;
}

/**
 * Las carpetas donde puede correr un guion nombrado por su ruta relativa en `textos` (el comando y lo que corre adentro),
 * partiendo de `base`. `dudoso` cuando el comando cambia de carpeta de un modo que el lector no sigue: dos cambios o más
 * en un mismo texto (`cd sub && cd .. && node ./y.js`, `cd -`), un shell hijo que arranca en otra carpeta (`env -C`,
 * `sudo -D`) o un `find -execdir`. Ahí el guion se lee en cada una de `carpetas`, no sólo en la primera donde aparece: uno
 * inocente en una no tapa al que corre en otra. Leer de más sólo puede frenar de más. `sinResolver`: alguna carpeta no
 * se pudo leer (una variable, un comodín, `cd` solo, `cd --`, `c\d`…) y la lista puede estar incompleta. Una función del
 * perfil que cambia de carpeta sin nombrarla no se ve (`take sub`).
 */
function carpetasPosibles(textos, base) {
  const carpetas = new Set([base]);
  let cambios = 0;
  let siempre = false;
  let sinResolver = false;
  const a = (crudo, desde) => {
    const dir = String(crudo || '').replace(/'([^']*)'|"([^"]*)"/g, (m, x, y) => (x ?? y));
    if (!dir || /^-./.test(dir) || /^[+-]\d+$/.test(dir) || !RUTA_LISA.test(dir) || /['"]/.test(dir)) { sinResolver = true; return null; }
    return resolveTarget(dir, desde, process.platform, { homeVariable: true });
  };
  for (const crudo of textos) {
    const t = quitarCuerposDeHeredoc(String(crudo));
    let previa = base;
    let enEste = 0;
    for (const m of t.matchAll(CAMBIO_DE_CARPETA)) {
      enEste++;
      if (m[1]) {
        // `cd -` y `popd` vuelven a una carpeta ya nombrada (la de partida es la más probable); `cd` solo va a la casa,
        // que no está en la lista
        if (!m[2] && m[1] !== 'popd') sinResolver = true;
        if (!m[2] || m[2] === '-' || m[1] === 'popd') { siempre = true; previa = base; continue; }
        const d = a(m[2], previa);
        if (d) { carpetas.add(d); const desdeBase = a(m[2], base); if (desdeBase) carpetas.add(desdeBase); }
        previa = d || previa;
      } else if (m[3]) {
        siempre = true;
        // las de `env`, cada una desde la anterior (un `env` detrás de otro) y también desde la de partida (con dos `-C`
        // en el mismo `env` vale la última, desde la de partida): leer de más sólo frena de más
        const dirs = m[3] === 'env' ? carpetasDeLosEnv(t.slice(m.index + m[0].indexOf('env'))) : [m[4]];
        let desde = previa;
        for (const crudo of dirs.length ? dirs : [m[4]]) {
          const encadenada = a(crudo, desde);
          for (const d of [encadenada, a(crudo, previa), a(crudo, base)]) if (d) carpetas.add(d);
          desde = encadenada || desde;
        }
      } else {
        // `-execdir` corre en la carpeta de lo que encuentra: la de partida de `find`, su carpeta de arriba y la base
        siempre = true;
        for (const w of String(m[5] || '').match(new RegExp(PALABRA, 'g')) || []) {
          const d = a(w, previa);
          if (d) { carpetas.add(d); carpetas.add(path.dirname(d)); }
        }
      }
    }
    // un cambio escrito de un modo que la expresión no lee (`c\d sub`, `c''d sub`): el shell lo junta, y la lista no está
    // completa
    const contar = (x) => (x.match(NOMBRA_UN_CAMBIO) || []).length;
    if (contar(t.replace(/['"\\]/g, '')) > contar(t.replace(/['"\\]/g, ' '))) { sinResolver = true; siempre = true; }
    // y una redirección entre el cambio y su carpeta (`cd 2>/dev/null otra`, `cd>/dev/null otra`): la carpeta no es la
    // palabra que sigue
    if (/(?:^|[^\w$-])(?:cd|pushd|popd|chdir)[ \t]*(?:\d*|&)[<>]/.test(t)) { sinResolver = true; siempre = true; }
    cambios = Math.max(cambios, enEste);
  }
  return { dudoso: siempre || cambios > 1, carpetas: [...carpetas], sinResolver };
}

// cuántas carpetas posibles se siguen: más es un comando armado para eso, y con las que hay alcanza
const TOPE_DE_CARPETAS = 64;

/**
 * Lo que un comando escribe en una zona protegida con una ruta relativa, después de entrar a ella con un `cd` que el
 * portón no sigue (T-1039): entre comillas, adentro de un paréntesis, de llaves o de otro shell, tras un `||` o un `;`,
 * con `pushd`, un `cd` solo (la casa) o dos `cd` seguidos. Las carpetas posibles son `desde` y la de cada `cd` del
 * comando (el lector común los resuelve, también los de adentro de otro shell), cada relativa resuelta desde cada una de
 * las anteriores; los destinos relativos son los de `textos` (el comando y lo que corre adentro de otro programa). El
 * primero que cae en la zona (`enZona(ruta)`), o null. Frena de más un comando que entra al estado y después escribe en
 * otra carpeta con una ruta relativa: entrar al estado para escribir es justo lo que no se hace por consola.
 */
function escritoTrasUnCd(cmd, textos, desde, enZona) {
  const p = partidorComun();
  if (!p || typeof p.leerComando !== 'function') return null;
  const casa = os.homedir();
  const r = p.leerComando(String(cmd || ''), { cwd: null, home: casa, env: { HOME: casa }, seguirLoEscrito: false });
  const carpetas = [...new Set(desde.filter(Boolean))];
  let cambia = false;
  for (const c of r.comandos || []) {
    if (!/^(?:cd|pushd|chdir)$/.test(String(c.programa || ''))) continue;
    cambia = true;
    const pal = (c.palabras || []).slice(1).filter((w) => typeof w !== 'string' || !/^-[LPe@]+$/.test(w));
    const a = pal.length ? pal[0] : casa;
    if (typeof a !== 'string' || a === '-' || !a) continue;
    for (const d of path.isAbsolute(a) ? [a] : [...carpetas]) {
      const x = resolveTarget(a, d, process.platform);
      if (carpetas.length < TOPE_DE_CARPETAS && !carpetas.includes(x)) carpetas.push(x);
    }
  }
  if (!cambia) return null;
  for (const texto of textos) {
    for (const t of extractWriteTargets(texto, { keep: () => true, vacios: true })) {
      if (/^[~/$`]|^[A-Za-z]:[\\/]/.test(t)) continue;
      for (const d of carpetas) {
        const abs = resolveTarget(t, d, process.platform);
        if (enZona(abs)) return abs;
      }
    }
  }
  return null;
}

/**
 * Las carpetas donde se busca un guion de shell que `textos` corre (el comando y lo que corre adentro): `bases` y las
 * posibles desde cada una (`carpetasPosibles`), hasta el tope: también la de un solo `cd`, que es la que el guion de un
 * `env -C sub` lleva delante para los guiones que él corre (`sub/a.sh` que corre `bash b.sh`), y las de cambios que no se
 * siguen (`env -C sub bash o.sh`, `cd x && cd ../sub && bash o.sh`). Leer de más sólo puede frenar de más (T-1096).
 */
function basesDelGuion(textos, bases) {
  const out = new Set(bases);
  for (const b of bases) {
    const p = carpetasPosibles(textos, b);
    for (const c of p.carpetas) if (out.size < TOPE_DE_CARPETAS) out.add(c);
  }
  return [...out];
}

module.exports = { partesDelCd, carpetasPosibles, escritoTrasUnCd, basesDelGuion, cdDeLaCarpeta, RUTA_LISA };
