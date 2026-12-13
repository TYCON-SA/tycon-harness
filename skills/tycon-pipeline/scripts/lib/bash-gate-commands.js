'use strict';
/**
 * bash-gate-commands.js — una parte de on-bash-write-gate.js, el freno de escrituras por consola.
 *
 * Responsabilidad: los comandos dentro de otros: los `sed` y las zonas que tocan, las carpetas de los `cd` y lo que borra un comando.
 *
 * El código viene de on-bash-write-gate.js tal cual, salvo dos reescrituras mecánicas: los `require` locales van
 * relativos a esta carpeta, y las rutas que salían de la carpeta de los guiones suben un nivel más. Cada parte carga
 * sólo las de abajo (la red primero; el despachador, todas).
 */

const fs = require('fs');
const path = require('path');
// ── variables del comando ─────────────────────────────────────
// `SP=<scratchpad>; python3 -c "open('$SP/x.cs','w')"` sale frenado como «EDICIÓN INVISIBLE»: el destino se resuelve
// tal cual, `<repo>/$SP/x.cs`, y queda adentro del repo de la corrida.
// Las variables las expande `lib/command-vars.js`: con el valor que tenían EN ESE PUNTO del comando, y si el comando no
// las asignó, con el ambiente. Lo que no se puede saber sin ejecutar (`$(…)`, `${VAR:-x}`, una variable que nadie
// define) queda «sin resolver»: se resuelve como siempre (del lado seguro: si cae en el repo, frena) y queda marcado,
// para que el mensaje diga que no se pudo resolver en vez de presentarlo como código del repo sin más.
// (Un lector compartido, `scripts/lib/shell-parse.js`, no sirve acá:
// da rutas falsas — la cabecera de command-vars.js dice por qué.)
const { expandirRuta } = require('./command-vars.js');
const { logHookError } = require('./bash-gate-net.js');
const { BORRA_O_MUEVE, LECTORES_DE_FIND, PREFIJO, variantesConSeparador, PS_CON_VALOR, SED_W_EN_COMANDO, SED_W_EN_GUION, TOPE_ANIDADOS, blancoPorRedireccion, expandirLlaves, guionDeSedSinEfectos, guionesInternos, leadingCd, palabras, posicionesDeComando, programaDePerlSoloSustituye, programasSinProcesos, sinComillasDeLosBordes, textosCitados } = require('./bash-gate-words.js');
const { partidorComun, PALABRA_CON_ANSI, palabrasConAnsi, cortarEnNul, cuerpoDePowerShell, variantesDeVariables, entradasAlternativas, CAT_O_TEE_REDEFINIDO, DETRAS_DE_LA_MARCA, EXPANSION_DE_VARIABLE, GRUPO_O_CONTROL, HEREDOC_ENTERO, LEE_EL_CUERPO_COMO_TEXTO, PALABRA_ANTES_DE_XARGS, REDIRECCION_A_DESCRIPTOR, SHELLS_CON_DASH_C, XARGS_CON_VALOR, ansiC, argumentosDeCopia, citarParaElShell, comodinDelShell, comodinSimple, cuerpoConValores, expandirComodin, formatoDePrintf, guionDelShell, moverCds, nombreDeComando, ordenesDeFind, ordenesDeParallel, ordenesDeXargs, marcaDeXargs, palabraDelShell, palabrasEnteras, pelarEnv, posicionales, renglonesDelShell, resolveTarget, sedConEfectos, guionConVariablesComoNumeros, shellLeeEntrada, sinCierre, sinComentarioAlFinal, sinPalabrasDelShell, conCarpetaDelComando, LECTORES_DE_XARGS, alcanzadasPorFind } = require('./bash-gate-expansions.js');
const { adentroDeUnaCuenta, ANTES_DEL_CD_COMPLEJO, delimitadoresQueAbre, destinosArmados, extractWriteTargets, heredocs, heredocsCerrados, origenesMovidos, palabrasProfundas, tramos } = require('./bash-gate-targets.js');
const { findsEnSustituciones, shellNoEjecuta, tramosConSustituciones } = require('./bash-gate-blocks.js');
// los `cd` que corren: fuera de comillas y de comentarios (el de `sed 's/cd a/b/'` es texto y no cambia de carpeta)
const cdsQueCorren = (s, re) => { const p = partidorComun(); const f = p && p.posicionesFueraDeComillas(s); return [...s.matchAll(re)].filter((m) => !f || (f(m.index) && !f.esComentario(m.index))); };
// los programas que pueden ir antes de un `cd` del medio que se sigue: no escriben archivos ni cambian de carpeta
const LEEN_ANTES_DEL_CD = new Set(['cat', 'echo', 'printf', 'ls', 'pwd', 'true', 'false', 'test', '[', 'date', 'sleep', 'grep', 'head', 'tail', 'wc', 'stat', 'set']);
// los valores de cada variable viven con los de los bucles: este módulo queda debajo del tope de tamaño
const { asignacionesDe, primeraYUltima } = require('./bash-gate-loop-values.js');

/**
 * La carpeta contra la que se resuelven los destinos relativos del comando. Sólo una forma se sigue:
 * `[VAR=literal; …;] [… &&] cd DIR && <escritura>`, con el primer `cd` del comando, todo lo de antes simple (ver
 * ANTES_DEL_CD_COMPLEJO), `DIR` resuelto sin `$(…)` ni opciones, un `&&` después y cada destino relativo adentro de esa
 * misma cadena de `&&` y antes de cualquier otro `cd`: si el `cd` falla, la escritura no corre, y un `cd` posterior no
 * cambia dónde cayó. Cualquier otra forma resuelve como antes de esta función: con el `cd` del principio (`leadingCd`),
 * salvo que un segundo `cd` venga antes de una escritura relativa, que resuelve contra la carpeta de la sesión.
 */
function cwdDelComando(cmd, baseCwd) {
  return resolverCd(cmd, baseCwd).dir;
}

/**
 * Las carpetas donde puede caer una escritura relativa del comando: una sola, salvo que sea ambiguo (un segundo `cd`
 * antes de una escritura relativa, fuera de la forma mínima). Ahí, la de la sesión, la del `cd` del principio y la de
 * cada `cd` que se pueda resolver (seguido del anterior, o desde la sesión).
 */
function carpetasDelComando(cmd, baseCwd) {
  const r = resolverCd(cmd, baseCwd);
  if (r.forma !== 'ambiguo') return [r.dir];
  const raw = String(cmd || '');
  const out = [baseCwd];
  const d = leadingCd(raw);
  if (d) out.push(resolveTarget(d, baseCwd));
  let previa = baseCwd;
  for (const m of cdsQueCorren(r.s, /\bcd[ \t]+(?:'([^']*)'|"([^"]*)"|([^\s;&|()<>'"`]+))/g)) {
    const tok = m[1] ?? m[2] ?? m[3];
    if (!tok || tok.startsWith('-')) continue;
    const ex = expandirRuta(raw.slice(0, m.index + m[0].length), tok);
    if (ex.sinResolver.length) continue;
    previa = resolveTarget(ex.valor, previa, process.platform, { homeVariable: true });
    out.push(previa, resolveTarget(ex.valor, baseCwd, process.platform, { homeVariable: true }));
  }
  return [...new Set(out)];
}

/** Los destinos relativos que escribe un tramo de un comando (con las variables de `raw`); null si alguno no se sabe. */
function relativosDe(raw, texto) {
  const armados = destinosArmados(texto);
  if (armados.some((a) => !a.literal && !a.literales)) return null;
  return [
    ...extractWriteTargets(texto, { keep: () => true }),
    ...destinosBorrados(texto).map((d) => d.raw),
    ...armados.flatMap((a) => (a.literal ? [a.literal] : a.literales)),
  ].filter((t) => { const v = expandirRuta(raw, t).valor; return !path.isAbsolute(v) && !/^~/.test(v) && !/^[A-Za-z]:[\\/]/.test(v); });
}

/** La decisión de `cwdDelComando`: `{ dir, forma: 'sin-cd'|'minima'|'medio'|'hoy'|'ambiguo', s }`. */
function resolverCd(cmd, baseCwd) {
  const raw = String(cmd || '');
  // los cuerpos de heredoc, en blanco con su largo: las posiciones siguen siendo las del comando
  let s = raw;
  let cds = [];
  // El único `cd` del comando, en el medio y en el primer nivel (`cat x; echo; cd <carpeta>; gh … > c.txt`): lo de
  // después corre en su carpeta, como con el `cd` del principio. Sólo detrás de un `;` o un salto de línea (con un `&&`
  // delante puede no correr: `test -d x && cd x; …`), con todo lo de antes simple (ANTES_DEL_CD_COMPLEJO: ni paréntesis,
  // ni llaves, ni bucles, ni comillas) y la carpeta escrita tal cual, con `~` o con variables que se saben. Sin
  // `pushd`/`popd`, con la carpeta que existe (un `cd` que falla deja lo de después en la de partida) y con cada comando
  // de antes uno que no escribe (`LEEN_ANTES_DEL_CD`). Si lo de antes escribe algo relativo, ambiguo; si corre otra cosa,
  // como hoy.
  const enElMedio = () => {
    if (cds.length !== 1 || /(?:^|[^\w-])(?:pushd|popd)(?![\w-])/.test(s)) return null;
    const i = cds[0].index;
    const antes = s.slice(0, i);
    // (un `&&` o una barra al final de un renglón siguen en el de abajo)
    if (!/[;\n][ \t]*$/.test(antes) || /(?:&&|\\)$/.test(antes.trimEnd()) || ANTES_DEL_CD_COMPLEJO.test(antes)) return null;
    const m = /^cd[ \t]+([^\s;&|()<>'"`\\]+)[ \t]*(?:&&|;|\n|$)/.exec(s.slice(i));
    // (una `~` con HOME asignado antes va a otra casa)
    if (!m || m[1].startsWith('-') || m[1].includes('$(') || (m[1].startsWith('~') && /\bHOME=/.test(antes))) return null;
    const ex = expandirRuta(raw.slice(0, i) + 'cd ' + m[1], m[1]);
    if (ex.sinResolver.length) return null;
    const dir = resolveTarget(ex.valor, baseCwd, process.platform, { homeVariable: true });
    try { if (!fs.statSync(dir).isDirectory()) return null; } catch { return null; }
    const previos = relativosDe(raw, raw.slice(0, i));
    if (!previos) return null;
    if (previos.length) return { dir: baseCwd, forma: 'ambiguo', s };
    const leen = antes.split(/[;\n]|&&/).every((t) => {
      const w = t.trim().split(/[ \t]+/).filter((x) => x && !/^[A-Za-z_]\w*=/.test(x));
      return !w.length || LEEN_ANTES_DEL_CD.has(w[0]);
    });
    return leen ? { dir, forma: 'medio', s } : null;
  };
  // como hoy: el cd del principio (`leadingCd`), salvo que un segundo cd venga antes de una escritura relativa (ahí no se
  // sabe en qué carpeta cae: ambiguo, y la de la sesión)
  const hoy = () => {
    const d = leadingCd(raw);
    if (cds.length > 1) {
      const despues = relativosDe(raw, raw.slice(cds[1].index));
      if (!despues || despues.length) return { dir: baseCwd, forma: 'ambiguo', s };
    }
    if (!d) { const medio = enElMedio(); if (medio) return medio; }
    return d ? { dir: resolveTarget(d, baseCwd), forma: 'hoy', s } : { dir: baseCwd, forma: 'hoy', s };
  };
  try {
    s = raw.replace(/((?<!<)<<(?!<)(?<=(?:^|\n)(?:[^"'\n]|"[^"\n]*"|'[^'\n]*')*<<)(?<!\$\(\([^\n]*<<)-?[ \t]*(['"]?)([^\s'"<>;&|()$`\\-][^\s'"<>;&|()$`\\]*)\2(?=[\s;&|()<>]|$)[^\n]*\n)((?:[\s\S]*?\n)??)([ \t]*\3[ \t]*(?=\n|$))/g, (m, cab, _q, _d, cuerpo, cierre) => cab + cuerpo.replace(/[^\n]/g, ' ') + cierre);
    cds = cdsQueCorren(s, /\bcd\b/g);
    if (!cds.length) return { dir: baseCwd, forma: 'sin-cd', s };
    const m = /(^|;|\n|&&)[ \t]*cd[ \t]+([^\s;&|()<>'"`\\]+)[ \t]*&&/.exec(s.slice(Math.max(0, cds[0].index - 3)));
    if (!m) return hoy();
    const enCd = Math.max(0, cds[0].index - 3) + m.index + m[1].length;
    const antes = raw.slice(0, enCd);
    if (ANTES_DEL_CD_COMPLEJO.test(antes)) return hoy();
    const dirRaw = m[2];
    if (dirRaw.startsWith('-') || dirRaw.includes('$(')) return hoy();
    const ex = expandirRuta(antes + 'cd ' + dirRaw, dirRaw);
    if (ex.sinResolver.length) return hoy();
    const dir = resolveTarget(ex.valor, baseCwd, process.platform, { homeVariable: true });
    // el fin de la cadena de `&&` que arranca en el cd: el primer `;`, `||`, `|`, `&` suelto o fin de línea fuera de
    // comillas y de paréntesis (un heredoc se saltea entero: su cuerpo es parte del comando que lo abre)
    const desde = Math.max(0, cds[0].index - 3) + m.index + m[0].length;
    let fin = raw.length;
    let q = null;
    let nivel = 0;
    const pendientes = [];
    for (let i = desde; i < raw.length; i++) {
      const c = raw[i];
      if (q) { if (c === '\\' && q !== "'") i++; else if (c === q) q = null; continue; }
      if (c === "'" || c === '"' || c === '`') { q = c; continue; }
      if (c === '(') { nivel++; continue; }
      if (c === ')') { nivel--; continue; }
      const h = /^<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/.exec(raw.slice(i, i + 80));
      if (h) { pendientes.push(h[2]); i += h[0].length - 1; continue; }
      if (c === '\n' && pendientes.length) {
        let j = i;
        while (pendientes.length) {
          const del = pendientes.shift();
          const cierre = new RegExp(`\\n[ \\t]*${del}[ \\t]*(?=\\n|$)`).exec(raw.slice(j));
          if (!cierre) return hoy();
          j += cierre.index + cierre[0].length;
        }
        i = j - 1;
        continue;
      }
      if (nivel > 0) continue;
      if (c === ';' || c === '\n' || c === '|' || (c === '&' && raw[i + 1] !== '&' && raw[i - 1] !== '&')) { fin = i; break; }
    }
    if (q || nivel !== 0) return hoy();
    // un segundo cd corta la cadena: lo que viene después ya no se sabe dónde cae
    if (cds.length > 1) fin = Math.min(fin, cds[1].index);
    const cadena = relativosDe(raw, raw.slice(desde, fin));
    const resto = relativosDe(raw, raw.slice(0, enCd) + '\n' + raw.slice(fin));
    const todos = relativosDe(raw, raw);
    if (!cadena || !resto || !todos) return hoy();
    // cada destino relativo del comando se escribe adentro de la cadena del cd, y nada fuera de ella escribe uno relativo
    return resto.length === 0 && todos.every((t) => cadena.includes(t)) ? { dir, forma: 'minima', s } : hoy();
  } catch (e) {
    logHookError(e);
    try { return hoy(); } catch (_e) { return { dir: baseCwd, forma: 'ambiguo', s }; }
  }
}

/**
 * Lo que el comando borra (`rm`, `del`, `Remove-Item` y sus alias, `git rm`) o deshace (`git checkout [<ref>] [--]
 * <ruta>`, `git restore <ruta>`): `[{ raw, kind: 'delete'|'restore', base?, quizas?, git? }]`. `base` es la carpeta de un
 * `git -C`. `quizas`: un `git checkout <nombre>` sin `--`, que es una ruta si existe y si no una rama. `git`: lo borra un
 * `git rm`, que deja el borrado en el índice. Lo que sólo toca el
 * índice (`git restore --staged`, `git rm --cached`) no cambia el archivo. Se lee también lo que corre adentro
 * (`$(…)`, comillas invertidas, `sh -c`) y detrás de las palabras del shell (`{`, `if`, `!`, `time`…).
 */
function destinosBorrados(cmd) {
  const out = [];
  for (const tramo of [String(cmd || ''), ...anidadosHasta(cmd).leidos].flatMap((t) => tramosConSustituciones(t))) {
    const sinComentario = blancoPorRedireccion(tramo.replace(/(^|\s)#.*$/, ''));
    const words = palabras(sinPalabrasDelShell(sinComentario)).filter((w) => w !== '').map((w) => w.replace(/\)+$/, '')).filter(Boolean);
    if (!words.length) continue;
    const c = path.basename(words[0].replace(/^\\/, '')).toLowerCase().replace(/\.exe$/, '');
    if (['rm', 'del', 'erase', 'remove-item', 'ri', 'rmdir', 'rd', 'unlink'].includes(c)) {
      for (let i = 1; i < words.length; i++) {
        const w = words[i];
        if (/^-(?:path|literalpath)$/i.test(w)) { if (words[i + 1]) out.push({ raw: words[++i], kind: 'delete' }); continue; }
        if (PS_CON_VALOR.test(w)) { i++; continue; }
        if (w.startsWith('-') || /^\/[a-z]$/i.test(w)) continue;
        out.push({ raw: w, kind: 'delete' });
      }
      continue;
    }
    if (c !== 'git') continue;
    // las opciones de git antes del subcomando; `-C <carpeta>` cambia contra qué se resuelven las rutas
    let i = 1;
    let base = null;
    while (i < words.length && words[i].startsWith('-')) {
      if (words[i] === '-C') { base = base ? `${base}/${words[i + 1]}` : words[i + 1]; i += 2; continue; }
      if (words[i] === '-c' || words[i] === '--git-dir' || words[i] === '--work-tree' || words[i] === '--namespace') { i += 2; continue; }
      i++;
    }
    const sub = words[i];
    const resto = words.slice(i + 1);
    const con = (raw, kind, extra) => out.push({ raw, kind, ...(base ? { base } : {}), ...extra });
    if (sub === 'rm') {
      if (resto.includes('--cached')) continue;
      for (const w of resto) if (!w.startsWith('-')) con(w, 'delete', { git: true });
    } else if (sub === 'checkout') {
      if (resto.some((w) => /^-(?:b|B|-orphan|-detach)$/.test(w))) continue;
      const corte = resto.indexOf('--');
      if (corte >= 0) { for (const w of resto.slice(corte + 1)) con(w, 'restore'); continue; }
      const sueltos = resto.filter((w) => !w.startsWith('-'));
      // `git checkout <ref> <ruta>…`: lo que sigue al primero son rutas; uno solo puede ser una rama o una ruta
      if (sueltos.length >= 2) for (const w of sueltos.slice(1)) con(w, 'restore');
      if (sueltos.length) con(sueltos[0], 'restore', { quizas: true });
    } else if (sub === 'restore') {
      if (resto.some((w) => w === '--staged' || w === '-S') && !resto.some((w) => w === '--worktree' || w === '-W')) continue;
      for (let k = 0; k < resto.length; k++) {
        if (resto[k] === '--source' || resto[k] === '-s') { k++; continue; }
        if (resto[k] === '--' || resto[k].startsWith('-')) continue;
        con(resto[k], 'restore');
      }
    }
  }
  return out;
}

/**
 * Lo que el comando deshace o borra en bloque, sin nombrar cada archivo: `git reset --hard|--merge|--keep [<ref>]`, el
 * stash de git que guarda (`git stash`, `push`, `save`), `git clean` con `-f` y `find … -delete`. Qué archivos toca cada
 * uno lo sabe git (o el disco) al correrlo, no el texto: quien lo usa le pregunta. `[{ op, base?, ref?, untracked?, args?,
 * raw? }]`: `op` es `reset`, `stash`, `clean` o `find`; `base`, la carpeta de un `git -C`; `args`, las opciones y rutas de
 * `git clean`; `raw`, cada carpeta donde arranca un `find`. Se lee también lo que corre adentro, como `destinosBorrados`.
 */
function deshacenEnBloque(cmd) {
  const out = [];
  // git acepta una opción larga abreviada mientras no sea ambigua (`--har` es `--hard`)
  const larga = (w, nombre, minimo) => w.length >= minimo && w.startsWith('--') && nombre.startsWith(w.split('=')[0]);
  // una opción corta dentro de un grupo (`-qf`); el valor de `-m`, `-b`, `-C` no cuenta: va en la palabra siguiente
  const corta = (lista, letra) => lista.some((w) => /^-[a-zA-Z]+$/.test(w) && w.slice(1).includes(letra));
  for (const tramo of [String(cmd || ''), ...anidadosHasta(cmd).leidos].flatMap((t) => tramosConSustituciones(t))) {
    const sinComentario = blancoPorRedireccion(tramo.replace(/(^|\s)#.*$/, ''));
    const words = palabras(sinPalabrasDelShell(sinComentario)).filter((w) => w !== '').map((w) => w.replace(/\)+$/, '')).filter(Boolean);
    if (!words.length) continue;
    const c = path.basename(words[0].replace(/^\\/, '')).toLowerCase().replace(/\.exe$/, '');
    if (c === 'find') {
      if (!words.includes('-delete')) continue;
      // las opciones de antes de las carpetas (`-L`, `-H`, `-P`, `-E`, `-X`, `-s`, `-x`, `-O3`, `-D <qué>`), las carpetas
      // donde arranca y la expresión; sin carpeta, arranca en `.`
      let k = 1;
      while (k < words.length && /^-(?:[HLPEXsx]+|O\d*|D)$/.test(words[k])) k += words[k] === '-D' ? 2 : 1;
      const opciones = words.slice(1, k);
      const desde = [];
      for (; k < words.length; k++) { const w = words[k]; if (w.startsWith('-') || w === '!' || w === '(') break; desde.push(w); }
      out.push({ op: 'find', desde: desde.length ? desde : ['.'], opciones, expresion: words.slice(k) });
      continue;
    }
    if (c !== 'git') continue;
    let i = 1;
    let base = null;
    let gitDir = null;
    while (i < words.length && words[i].startsWith('-')) {
      if (words[i] === '-C') { base = base ? `${base}/${words[i + 1]}` : words[i + 1]; i += 2; continue; }
      // `--work-tree` relativo se cuenta desde la carpeta de un `-C` anterior
      const arbol = (wt) => (base && !path.isAbsolute(wt) ? `${base}/${wt}` : wt);
      if (words[i] === '--work-tree' || words[i] === '--git-dir') { if (words[i] === '--work-tree') base = arbol(words[i + 1]); else gitDir = words[i + 1]; i += 2; continue; }
      const igual = /^--(work-tree|git-dir)=(.+)$/.exec(words[i]);
      if (igual) { if (igual[1] === 'work-tree') base = arbol(igual[2]); else gitDir = igual[2]; i++; continue; }
      if (words[i] === '-c' || words[i] === '--namespace') { i += 2; continue; }
      i++;
    }
    const sub = words[i];
    const resto = words.slice(i + 1);
    const con = (o) => out.push({ ...o, ...(base ? { base } : {}), ...(gitDir ? { gitDir } : {}) });
    const corte = resto.indexOf('--');
    const antesDelCorte = corte >= 0 ? resto.slice(0, corte) : resto;
    const rutas = corte >= 0 ? resto.slice(corte + 1) : [];
    if (sub === 'reset') {
      if (!resto.some((w) => larga(w, '--hard', 3) || larga(w, '--merge', 3) || larga(w, '--keep', 3))) continue;
      const ref = antesDelCorte.find((w) => !w.startsWith('-'));
      con({ op: 'reset', ref: ref || 'HEAD' });
    } else if (!rutas.length && ((sub === 'checkout' && (corta(antesDelCorte, 'f') || antesDelCorte.some((w) => larga(w, '--force', 3))))
      || (sub === 'switch' && (corta(antesDelCorte, 'f') || antesDelCorte.some((w) => larga(w, '--force', 3) || larga(w, '--discard-changes', 3)))))) {
      // forzar el cambio de rama descarta lo que difiere, como un reset al destino (con `--` y rutas, deshace esas
      // rutas: lo lee `destinosBorrados`)
      const conValor = /^-(?:b|B|c|C)$/;
      const sueltos = antesDelCorte.filter((w, k) => !w.startsWith('-') && !(k > 0 && conValor.test(antesDelCorte[k - 1])));
      con({ op: 'reset', ref: sueltos[0] || 'HEAD' });
    } else if (sub === 'stash') {
      const verbo = resto[0];
      if (verbo && !verbo.startsWith('-') && verbo !== 'push' && verbo !== 'save') continue;
      const cortas = antesDelCorte.filter((w) => /^-[a-zA-Z]+$/.test(w)).join('');
      // en `push`, las palabras sueltas después del verbo también son rutas (salvo el mensaje de `-m`)
      // el mensaje va después de `-m`, de un grupo que termina en `m` (`-um`) o de `--message` abreviada
      const pideValor = (w) => /^-[a-zA-Z]*m$/.test(w) || (larga(w, '--message', 5) && !w.includes('=')) || (larga(w, '--pathspec-from-file', 4) && !w.includes('='));
      const sueltas = verbo === 'push' ? antesDelCorte.slice(1).filter((w, k, l) => !w.startsWith('-') && !(k > 0 && pideValor(l[k - 1]))) : [];
      // las rutas en un archivo no se ven: se mira todo
      const deArchivo = antesDelCorte.some((w) => larga(w, '--pathspec-from-file', 4));
      // una ruta que el shell expande (`$F`, `{a,b}`, `~`) no se le pasa a git tal cual: se mira todo
      const todas = [...rutas, ...sueltas];
      con({ op: 'stash', rutas: deArchivo || todas.some((w) => /[$`{~*?[]/.test(w)) ? [] : todas, staged: /S/.test(cortas) || antesDelCorte.some((w) => larga(w, '--staged', 5)),
        untracked: /[ua]/.test(cortas) || antesDelCorte.some((w) => larga(w, '--include-untracked', 4) || larga(w, '--all', 4)) });
    } else if (sub === 'clean') {
      // en `-fe<patrón>` lo de después de la `e` es el patrón, no más opciones
      const cortas = antesDelCorte.filter((w) => /^-[a-zA-Z]/.test(w) && !w.startsWith('--')).map((w) => w.slice(1).split('e')[0]).join('');
      const fuerza = /f/.test(cortas) || antesDelCorte.some((w) => larga(w, '--force', 4));
      const ensayo = /n/.test(cortas) || antesDelCorte.some((w) => larga(w, '--dry-run', 4));
      if (fuerza && !ensayo) con({ op: 'clean', args: resto });
    }
  }
  return out;
}

// `cd <carpeta> && ` al principio exacto del comando, con la carpeta hecha sólo de letras, cifras y `_ . / + , -` (puede
// empezar con `~/`; nada que bash o zsh expandan, como `~+`, `~-` o `~usuario`), seguido de UN `sed` que nombra sus archivos: ni tubería,
// ni `$(…)`, ni comillas invertidas, ni otro comando, ni redirección, ni salto de línea, ni llaves, `@` o `~` (nombres
// que el shell expande, `{a,b}.md`, `~+/a.md`). Un `perl -e` es un programa entero, que puede armar y escribir sus
// archivos desde adentro (`BEGIN{@ARGV=glob …}`): es esta forma sólo como `CD_PERL`. Cualquier otra forma no es ésta: un
// editor que toma sus archivos de una tubería (`ls | xargs sed -i`) o de `$(ls)` escribe en la carpeta del `cd`, y esa
// carpeta es lo único que la nombra.
const CD_INICIAL = /^cd ((?:~\/)?[\w./+,][\w./+,-]*) && sed [^\n|;&<>`${}@~]*$/;

// La misma forma con UN `perl` en el lugar: opciones escritas tal cual, un solo programa entre comillas simples sin `$`,
// `@`, llaves ni comillas invertidas, y la carpeta y los archivos hechos sólo de letras, cifras y `_ . / + , -` (la
// carpeta puede empezar con `~/`): nada que bash o zsh expandan (`~+`, `~usuario`, `^`, `#`, `=`). Nada antes del `cd` ni
// después de los archivos: dentro del comando no hay dónde cambiar el ambiente de perl ni qué programa se llama así. Las
// opciones y el programa los mira `cdInicial`.
const CD_PERL = /^cd ((?:~\/)?[\w./+,][\w./+,-]*) && perl((?: -[A-Za-z0-9.]+)*) -([pl0-9]*)e '([^'\n$@{}`]*)'((?: [\w./+,][\w./+,-]*)+)$/;

/**
 * La forma de `CD_INICIAL` o de `CD_PERL`: `{ carpeta, archivos }`, con la carpeta del `cd` y, en la de perl, los archivos
 * que escribe (en la de sed, null: los dice `sedsLiterales`); o null si el comando no tiene ninguna de las dos. En la de
 * perl, las opciones tienen que editar en el lugar e imprimir (`-i`, sin sufijo o con uno que empieza con punto y no
 * termina en `md`; `-p`; `-0` y `-l` también; nada más: ni `-n`, `-M`, `-I`, `-x`, `-d`), y el programa tiene que ser sólo
 * sustituciones (`programaDePerlSoloSustituye`). Con `CDPATH` puesto, un `cd` relativo puede ir a otra carpeta: no es
 * ninguna de las dos formas.
 */
function cdInicial(cmd) {
  const s = String(cmd || '');
  const relativoConCdpath = (carpeta) => Boolean(process.env.CDPATH) && !/^(?:\/|~\/)/.test(carpeta);
  const sed = CD_INICIAL.exec(s);
  if (sed) return relativoConCdpath(sed[1]) ? null : { carpeta: sed[1], archivos: null };
  const p = CD_PERL.exec(s);
  if (!p || relativoConCdpath(p[1])) return null;
  const opciones = [...p[2].split(' ').filter(Boolean), ...(p[3] ? [`-${p[3]}`] : [])];
  let enLugar = false;
  let imprime = false;
  for (const w of opciones) {
    const m = /^-([pl0-9]*)(?:(i)(\.[\w.-]*)?)?$/.exec(w);
    if (!m || w === '-' || (m[3] && /md$/i.test(m[3]))) return null;
    if (/[0-9]/.test(m[1]) && !/^[pl]*0[0-7]*[pl]*$/.test(m[1])) return null;
    if (m[1].includes('p')) imprime = true;
    if (m[2]) enLugar = true;
  }
  if (!enLugar || !imprime || !programaDePerlSoloSustituye(p[4])) return null;
  return { carpeta: p[1], archivos: p[5].split(' ').filter(Boolean) };
}

/**
 * Las palabras que un editor en el lugar puede escribir: las de `palabrasProfundas`, sin las que tienen espacios. Con
 * la forma de `CD_INICIAL`, la carpeta del `cd` sale de la lista por su posición —la segunda palabra, después de `cd`—:
 * es la base desde la que se resuelven las demás, no algo que el editor escribe. La misma carpeta nombrada otra vez más
 * adelante sigue en la lista. Con la de `CD_PERL`, son sólo sus archivos: las palabras del programa no son destinos.
 */
function palabrasDelEditor(cmd) {
  const cd = cdInicial(cmd);
  if (cd && cd.archivos) return cd.archivos;
  const ws = palabrasProfundas(cmd).filter((w) => !/\s/.test(w));
  if (cd && ws[0] === 'cd' && ws[1] === cd.carpeta) ws.splice(1, 1);
  return ws;
}

/**
 * Lo que corre adentro del comando, nivel por nivel (`guionesInternos`, sin el texto de los heredocs que nadie corre):
 * `{ leidos, hondos }`. `leidos`, hasta `TOPE_ANIDADOS` niveles; `hondos`, lo del nivel siguiente, que no se lee.
 */
function anidadosHasta(cmd) {
  const leidos = [];
  const hondos = [];
  const ver = (texto, nivel) => {
    for (const g of guionesInternos(sinCuerposDeTexto(texto))) {
      if (!String(g).trim()) continue;
      if (nivel >= TOPE_ANIDADOS) { hondos.push(g); continue; }
      leidos.push(g);
      ver(g, nivel + 1);
    }
  };
  ver(String(cmd || ''), 0);
  return { leidos, hondos };
}

/** Lo que borra cada tramo, también los de adentro de `bash -c '…'`, y lo que recorre un `find` que borra. */
function borradosProfundos(cmd) {
  const out = [];
  const ver = (texto, nivel) => {
    for (const d of destinosBorrados(texto)) out.push(d);
    for (const raw of origenesMovidos(texto)) out.push({ raw });
    for (const tramo of tramosConSustituciones(texto)) {
      const words = palabras(tramo.trim().replace(PREFIJO, '')).filter((w) => w !== '');
      const lee = new RegExp(`^${LECTORES_DE_FIND}`);
      const borraEnFind = words.some((w, k) => w === '-delete' || (/^-exec(?:dir)?$/.test(w) && !lee.test(words[k + 1] || '')));
      if (path.basename(words[0] || '').toLowerCase() === 'find' && borraEnFind) {
        for (const w of words.slice(1)) { if (w.startsWith('-') || w === '!' || w === '(') break; out.push({ raw: w }); }
      }
      const citados = textosCitados(tramo, cmd);
      if (nivel < 2) for (const w of palabras(tramo)) if (/\s/.test(w) && !citados.has(w)) ver(w, nivel + 1);
    }
  };
  ver(cmd, 0);
  return out;
}

/**
 * Los marcadores de la ejecución (`<estado>/active/`, `<estado>/active.json`) que el comando puede borrar o mover:
 * `[ruta o texto]`. La regla: un comando que borra o mueve algo y nombra un marcador frena. Nombrarlo es una palabra
 * que, expandida (variables, `~`, llaves), cae en uno o en su carpeta, o un texto que lo nombra por la carpeta del estado
 * (`'<estado>/active/x.json'` armado en un guion). Una carpeta de arriba (`rm -rf <la carpeta de Claude Code>`) cuenta
 * sólo si es lo que el comando borra o recorre.
 */
function marcadoresTocados(cmd, cwd, stateDir) {
  const installedTree = require('./installed-tree.js');
  const registros = [stateDir, installedTree.realPath(stateDir)].filter(Boolean).map((b) => path.join(b, 'gates.log'));
  // el registro de aperturas (`gates.log`) y la copia de una apertura (`.advisors/pipeline-runs/<carpeta>/run-open.json`):
  // las otras dos piezas de una ejecución abierta (lib/open-runs.js)
  const pieza = (r) => registros.includes(r) || (path.basename(r) === 'run-open.json' && path.basename(path.dirname(path.dirname(r))) === 'pipeline-runs');
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'active', nombres: ['active', 'active.json'], pieza });
}

/**
 * Lo que el comando borra o mueve del registro de las aprobaciones de la persona (`owner-approvals/`, de cualquier
 * estado): lo gastado está en `usadas/`, y borrarlo devuelve una aprobación ya usada. Sin interruptor.
 */
const aprobacionesTocadas = (cmd, cwd, stateDir) => registroTocado(cmd, cwd, stateDir, 'owner-approvals', require('./story-gate.js').isOwnerApprovalsRecord);

// Lo borrado o movido de una carpeta de registro (`nombre`) de un estado o un repo. Sin interruptor
function registroTocado(cmd, cwd, stateDir, nombre, pieza) {
  // el nombre alcanza donde la ruta no se puede resolver: un guion que la arma por partes, una variable, o una relativa con
  // un `cd` adelante. Una ruta que se lee sola se resuelve, y una carpeta de un producto que se llama igual no es el registro
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: nombre, nombres: [nombre], pieza,
    enTexto: (t) => noSeResuelve(t) && new RegExp(`(^|[^\\w.-])${nombre}(?![\\w.-])`, 'i').test(t) });
}

// las marcas de las constancias de la terminal: sin la marca, la de Codex no vale; una puesta a mano la finge
const marcasDeTerminalTocadas = (cmd, cwd, stateDir) => registroTocado(cmd, cwd, stateDir, 'terminal-acknowledgments', require('./story-gate.js').isTerminalAcknowledgmentsRecord);

// el registro del modo de trabajo (work-mode-choice.js): borrar una elección o una propuesta cambia lo que eligió el dev
const eleccionesDeModoTocadas = (cmd, cwd, stateDir) => registroTocado(cmd, cwd, stateDir, 'work-mode-choices', require('./story-gate.js').isWorkModeChoicesRecord);

// los registros de abajo viven en bash-gate-zones.js, para que este módulo quede debajo del tope de tamaño
const { lanzadasTocadas, buzonTocado, criticosTocados, corridasDeRevisoresTocadas, fotosTocadas, revisionDelPlanTocada } = require('./bash-gate-zones.js');

/**
 * Lo que el comando borra o mueve de una zona del estado: `carpeta` y `nombres` adentro del estado, o lo que `pieza` dice.
 * `enTexto`: cuándo un texto la nombra sin que la ruta se pueda resolver (un guion que la arma por partes); sin él, el nombre de la carpeta del estado.
 */
function zonaTocada(cmd, cwd, stateDir, { carpeta, nombres, pieza, enTexto = null }) {
  if (!BORRA_O_MUEVE.test(String(cmd || ''))) return [];
  // un `git checkout|restore|rm` dice sus rutas (destinosBorrados las lee una por una): si es lo único que borra, el
  // nombre de la carpeta del estado suelto en otro lado del comando (`gh … --json state`) no es lo que borra
  const sinGitLeido = String(cmd).replace(/\bgit\b[^\n;&|$`<>]*\s(?:checkout|restore|rm)\b[^\n;&|$`<>]*/gi, ' ');
  const porTexto = BORRA_O_MUEVE.test(sinGitLeido);
  const { isInside } = require('./atdd-preedit.js');
  const installedTree = require('./installed-tree.js');
  const bases = [...new Set([stateDir, installedTree.realPath(stateDir)].filter(Boolean))];
  const alcanza = (seg) => expandirLlaves(seg).some((s) => nombres.includes(s)
    || (/[*?[]/.test(s) && nombres.some((n) => comodinDelShell(s).test(n))));
  // la ruta cae en la zona; `arriba`: también una carpeta que la contiene
  const toca = (abs, arriba) => {
    const reales = [...new Set([abs, installedTree.realPath(abs)].filter(Boolean))];
    if (reales.some(pieza)) return true;
    return bases.some((b) => {
      const activos = path.join(b, carpeta);
      return reales.some((r) => {
        if (nombres.some((n) => r === path.join(b, n)) || isInside(activos, r)) return true;
        if (arriba && isInside(r, activos)) return true;
        const dir = path.dirname(r);
        if (!/[*?[]/.test(path.basename(r))) return false;
        // un comodín: en active/, o al lado de active y active.json, o (si es lo borrado) en una carpeta de arriba
        if (dir === activos || isInside(activos, dir)) return true;
        if (dir === b) return alcanza(path.basename(r));
        return arriba && isInside(dir, activos) && comodinDelShell(path.basename(r)).test(path.relative(dir, activos).split(path.sep)[0]);
      });
    });
  };
  const resolver = (raw, base) => {
    const desde = base ? resolveTarget(expandirRuta(cmd, base).valor, cwd, process.platform, { homeVariable: true }) : cwd;
    return resolveTarget(expandirRuta(cmd, raw).valor, desde, process.platform, { homeVariable: true });
  };
  // el nombre de la carpeta del estado en un texto, seguido de nada o de algo que alcanza a un marcador. `state`
  // (~/.tycon/state) es común: va con su carpeta de arriba (T-411), o suelto si el comando nombra esa carpeta
  // (`cd ~/.tycon; rm -rf state`, `join(home, '.tycon', 'state')`)
  const comun = path.basename(stateDir) === 'state';
  const padre = path.basename(path.dirname(stateDir));
  const nombraPadre = comun && new RegExp(`(?:^|[^\\w.-])${padre.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[\\s'"\`),;/]|$)`).test(cmd);
  const nombresDelEstado = comun ? [`${padre}/state`, ...(nombraPadre ? ['state'] : [])] : [path.basename(stateDir)];
  const nombraPorTexto = (t) => nombresDelEstado.some((nombre) => {
    for (let i = t.indexOf(nombre); i >= 0; i = t.indexOf(nombre, i + 1)) {
      if (/[\w.-]/.test(t[i - 1] || '')) continue;
      const resto = t.slice(i + nombre.length);
      if (!resto || /^[\s'"`)]/.test(resto)) return true;
      if (!/^[\\/]/.test(resto)) continue;
      const seg = resto.replace(/^[\\/]+/, '').split(/[\\/\s'"`)]/)[0];
      if (!seg || alcanza(seg)) return true;
    }
    return false;
  });
  const out = [];
  // una palabra repetida contesta lo mismo: se mira una vez, y una tira de `!|` no resuelve la misma ruta miles de veces
  const vistas = new Set();
  for (const w of palabrasProfundas(cmd)) {
    if (vistas.has(w)) continue;
    vistas.add(w);
    // `enTexto`: la zona dice cómo se la nombra; el nombre suelto de la carpeta del estado no habla de ella
    if (porTexto && (enTexto ? enTexto(w) : nombraPorTexto(w))) { out.push(w); continue; }
    if (/\s/.test(w)) continue;
    for (const x of expandirLlaves(w)) {
      const abs = resolver(x);
      if (toca(abs, false)) { out.push(abs); continue; }
      // un comodín en una carpeta del medio (`<casa>/.tycon-p*/active`): lo que nombra en el disco
      if (/[*?[]/.test(path.dirname(abs))) for (const r of expandirComodin(abs, cwd)) if (toca(r, false)) out.push(r);
    }
  }
  for (const d of borradosProfundos(cmd)) {
    for (const x of expandirLlaves(d.raw)) { const abs = resolver(x, d.base); if (toca(abs, true)) out.push(abs); }
  }
  return [...new Set(out)];
}

// ── una historia no se escribe por consola ────────────────────────────────────────────────────────────────────────────

/**
 * ¿Algún tramo edita en el lugar los archivos que nombra? `sed`/`perl`/`ruby` con una opción que lleva `i` (`-i`,
 * `-ibak`, `-0pi`, `--in-place`), `awk -i inplace`, `ed` o `ex`. Se lee por palabras con sus comillas (un `;` o un `|`
 * dentro del guion de `sed` no corta) y también detrás de `xargs`, `find -exec`, las palabras del shell (`{`, `if`…) y
 * adentro de `bash -c '…'`, `$(…)` y las comillas invertidas. El programa de un `node -e '…'` que no puede correr
 * otro proceso, en un comando donde nada corre lo que imprime o escribe, no se lee como comandos: un `sed -i` adentro
 * de uno de sus textos es texto (`programasSinProcesos`).
 */
function editaEnSitio(cmd) {
  const opcionI = (w) => /^-[A-Za-z0-9]*i/.test(w) || /^--in-place\b/.test(w);
  const programas = programasSinProcesos(cmd);
  const ver = (texto, nivel) => {
    for (const tramo of tramos(texto)) {
      const words = palabras(sinPalabrasDelShell(tramo)).filter((w) => w !== '');
      for (let k = 0; k < words.length; k++) {
        const c = path.basename(words[k]).toLowerCase().replace(/\.exe$/, '');
        // el resto de las palabras sólo para los que editan: copiarlo por cada palabra crece con el cuadrado del tramo
        if (!['sed', 'gsed', 'perl', 'ruby', 'awk', 'gawk', 'ed', 'ex'].includes(c)) continue;
        const resto = words.slice(k + 1);
        if (['sed', 'gsed', 'perl', 'ruby'].includes(c) && resto.some(opcionI)) return true;
        // el `)` que cierra el `$(…)` donde corre (`f=$(ls | sed -n 3p)`) no es del guion: el texto de adentro se lee igual
        if (['sed', 'gsed'].includes(c) && sedConEfectos(resto.map((w) => (w.split(')').length > w.split('(').length ? w.replace(/\)+$/, '') : w)))) return true;
        if (['awk', 'gawk'].includes(c) && resto.some((w, j) => w === '-iinplace' || (w === '-i' && resto[j + 1] === 'inplace'))) return true;
        if (k === 0 && (c === 'ed' || c === 'ex')) return true;
      }
      const citados = textosCitados(tramo, cmd);
      if (nivel < 2) for (const w of words) if (/\s/.test(w) && !citados.has(w) && !programas.has(w) && ver(w, nivel + 1)) return true;
    }
    return false;
  };
  return [String(cmd || ''), ...anidadosHasta(cmd).leidos].some((t) => ver(t, 0));
}

/**
 * Lo que escriben los guiones de un `sed`: los de la línea (`-e`, `--expression`, `--expression=…` o el primer
 * argumento) y los de archivo (`-f x.sed`, `--file=x.sed`), leídos desde cada carpeta donde puede correr el comando. Un
 * guion de archivo que no se puede leer (llega por la entrada con `-f -` o `/dev/stdin`, o lo escribe el mismo comando)
 * se busca en el texto del comando, donde va su heredoc o lo que lo escribe. Leer de más no frena nada: sólo cuenta lo
 * que resulta ser una historia.
 */
function destinosDeGuionDeSed(cmd, bases) {
  const out = [];
  let buscarEnElComando = false;
  for (const tramo of tramos(cmd)) {
    const words = palabras(tramo.trim().replace(PREFIJO, '')).filter((w) => w !== '');
    const k = words.findIndex((w) => ['sed', 'gsed'].includes(path.basename(w).toLowerCase()));
    if (k < 0) continue;
    const deArchivo = [];
    const enLinea = [];
    let posicional = null;
    for (let j = k + 1; j < words.length; j++) {
      const w = words[j];
      if (w === '-f' || w === '--file') { if (words[j + 1] != null) deArchivo.push(words[++j]); continue; }
      if (w === '-e' || w === '--expression') { if (words[j + 1] != null) enLinea.push(words[++j]); continue; }
      // el valor citado de `--file=` y `--expression=` puede llegar pegado o como la palabra que sigue
      const conValor = /^--(file|expression)=(.*)$/s.exec(w);
      if (conValor) {
        const v = sinComillasDeLosBordes(conValor[2]);
        const valor = v !== '' ? v : words[++j];
        if (valor != null) (conValor[1] === 'file' ? deArchivo : enLinea).push(valor);
        continue;
      }
      const corta = /^-([A-Za-z]*?)([fe])(.*)$/s.exec(w);
      if (corta && !w.startsWith('--')) {
        const valor = corta[3] !== '' ? corta[3] : words[++j];
        if (valor != null) (corta[2] === 'f' ? deArchivo : enLinea).push(valor);
        continue;
      }
      if (w.startsWith('-') && w !== '-') continue;
      if (posicional == null) posicional = w;
    }
    if (!deArchivo.length && !enLinea.length && posicional != null) enLinea.push(posicional);
    for (const g of enLinea) for (const m of String(g).matchAll(SED_W_EN_GUION)) out.push(m[1].trim());
    for (const g of deArchivo) {
      let leido = false;
      if (g !== '-' && !/^\/dev\/(?:stdin|fd\/0)$/.test(g)) {
        for (const base of bases) {
          let texto;
          try { texto = fs.readFileSync(resolveTarget(g, base, process.platform, { homeVariable: true }), 'utf8'); } catch { continue; }
          leido = true;
          for (const m of texto.matchAll(SED_W_EN_GUION)) out.push(m[1].trim());
        }
      }
      if (!leido) buscarEnElComando = true;
    }
  }
  if (buscarEnElComando) for (const m of String(cmd).matchAll(SED_W_EN_COMANDO)) out.push(m[1]);
  return out;
}

/**
 * Las palabras de un tramo como las arma el shell, con los pedazos citados pegados en una sola (`'a'"'"'b'` es `a'b`,
 * como lo escribe quien cierra la comilla simple para meter una): `{ words, conVariable }`, con los índices de las
 * palabras que llevan una variable. Lo lee el lector de comandos de `marker-command.js`. Una palabra con una variable
 * vale sólo si `palabras` la lee igual (`"$f"`, `$f/a.sh`): pegada a otro pedazo (`"$s"x.md`) el nombre de la variable
 * no se sabe dónde termina, y entonces null. null también si el lector no lo deja en un solo tramo sin heredocs.
 */
function palabrasDelSed(texto) {
  let r;
  try { r = require('./marker-command.js').tramos(String(texto), 'bash'); } catch (e) { logHookError(e); return null; }
  if (!r || r.abierta || r.subs.length || r.tramos.length !== 1 || r.tramos[0].heredocs.length) return null;
  const viejas = new Set(palabras(texto));
  const words = [];
  const conVariable = new Set();
  for (const p of r.tramos[0].palabras) {
    if (!p.literal) {
      if (!viejas.has(p.texto)) return null;
      conVariable.add(words.length);
    }
    words.push(p.texto);
  }
  return { words, conVariable };
}

/**
 * Los `sed` en el lugar de un comando cuando todos nombran sus archivos: `[{ sed, opciones, guiones, archivo }]`, con el
 * archivo como palabra (una variable del comando ya resuelta) o como un comodín simple (`comodinSimple`), que se expande
 * desde cada carpeta donde puede correr. null si algún editor en el lugar no es así: un `perl`/`ruby`/`awk`/`ed`, un
 * `sed` detrás de `xargs`, `find -exec`, un `for` o adentro de `bash -c`, un archivo con otro comodín, llaves, `~+`,
 * `$(…)` o una variable que no se resuelve, un guion que lee, escribe o corre algo aparte, o una opción que no se
 * conoce. Con esa forma, lo que el editor escribe es sólo lo que nombra.
 */
function sedsLiterales(cmd) {
  // un `for` cambia lo que edita sólo por una variable: si ningún editor tiene un `$`, no lo toca (T-412)
  if (FOR_IN.test(String(cmd || '')) && tramos(cmd).some((t) => /\$/.test(t) && editaEnSitio(t))) return null;
  const opcionI = (w) => /^-[A-Za-z0-9]*i/.test(w) || /^--in-place\b/.test(w);
  const bsd = process.platform === 'darwin';
  const out = [];
  for (const tramo of tramos(cmd)) {
    // un `$(…)`, comillas invertidas o un subshell (`(cd x && sed -i … a.sh)`): el paréntesis queda pegado a la ruta y
    // el carril de código no la reconoce, así que no es la forma
    const sinComillas = tramo.replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, '');
    if (/\$\(|`|[()]/.test(sinComillas)) { if (editaEnSitio(tramo)) return null; continue; }
    const sinRedir = tramo.trim().replace(PREFIJO, '').replace(/[ \t]*(?:&|\d)?>{1,2}(?:\||&)?[ \t]*(?:'[^']*'|"[^"]*"|[^\s'"|;&<>]+)?/g, ' ');
    // `-i''` pegado se lee como `-i ''`, el sufijo vacío aparte (como lo lee `palabras` y lo juzga el resto del freno)
    const lectura = palabrasDelSed(sinRedir.replace(/(^|\s)(-[A-Za-z0-9]*i)(''|"")(?=\s|$)/g, '$1$2 $3'));
    if (!lectura) { if (editaEnSitio(tramo)) return null; continue; }
    const { words, conVariable } = lectura;
    const k = words.findIndex((w, j) => {
      const c = path.basename(w).toLowerCase().replace(/\.exe$/, '');
      const resto = words.slice(j + 1);
      return (['sed', 'gsed', 'perl', 'ruby'].includes(c) && resto.some(opcionI))
        || (['awk', 'gawk'].includes(c) && resto.some((x, n) => x === '-iinplace' || (x === '-i' && resto[n + 1] === 'inplace')))
        || (j === 0 && (c === 'ed' || c === 'ex'));
    });
    // sin un editor a la vista, el tramo no edita en el lugar por otro lado (`git grep -O"sed -i …"` corre su texto)
    if (k < 0) { if (editaEnSitio(tramo) || words.some((w) => /\s/.test(w) && editaEnSitio(w))) return null; continue; }
    if (k !== 0 || !['sed', 'gsed'].includes(path.basename(words[0]))) return null;
    const opciones = [];
    const guiones = [];
    const archivos = [];
    let enLugar = false;
    let finOpciones = false;
    let conVariableEnElGuion = false;
    for (let n = 1; n < words.length; n++) {
      const w = words[n];
      if (finOpciones || !w.startsWith('-') || w === '-') { archivos.push(w); continue; }
      if (w === '--') { finOpciones = true; continue; }
      if (w === '-e') { if (n + 1 >= words.length) return null; if (conVariable.has(n + 1)) conVariableEnElGuion = true; guiones.push(words[++n]); continue; }
      const m = /^-([Enrsuz]*)(i(.*))?$/.exec(w);
      if (m && (m[1] || m[2] !== undefined)) {
        if (m[1]) opciones.push(`-${m[1]}`);
        // `-i` suelto: en BSD la palabra que sigue es el sufijo de la copia (`-i ''`); en GNU no, y un `-i ''` es el
        // guion vacío seguido del de verdad tomado por archivo: no es la forma (cada sistema lo correría distinto)
        if (m[2] !== undefined) {
          enLugar = true;
          if (m[3] === '' && bsd) n++;
          else if (m[3] === '' && words[n + 1] === '') return null;
        }
        continue;
      }
      if (/^--in-place(?:=.*)?$/.test(w)) { enLugar = true; continue; }
      return null;
    }
    if (!enLugar) return null;
    // un guion con una variable adentro (`"s|a|$X|"`) se lee con la variable como un número: escribe lo que nombra
    // si no tiene un `w` a la vista, pero no se sabe qué le deja a una historia, así que no se ensaya (`variable`)
    if (!guiones.length) {
      if (!archivos.length) return null;
      if (conVariable.has(words.indexOf(archivos[0], 1))) conVariableEnElGuion = true;
      guiones.push(archivos.shift());
    }
    const leidos = conVariableEnElGuion ? guiones.map(guionConVariablesComoNumeros) : guiones;
    if (!archivos.length || !leidos.every(guionDeSedSinEfectos)) return null;
    for (const a of archivos) {
      if (!a || /[{}]/.test(a) || /^~[+-]/.test(a) || a.includes('@') || !comodinSimple(a)) return null;
      const ex = expandirRuta(cmd, a);
      if (ex.sinResolver.length || /[{}]/.test(ex.valor) || !comodinSimple(ex.valor)) return null;
      out.push({ sed: words[0], opciones, guiones, archivo: ex.valor, variable: conVariableEnElGuion });
    }
  }
  return out;
}

// una palabra suelta del comando cuenta como destino con un editor en el lugar (`editaEnSitio`), o con un
// `for … in <comodín>` que escribe. En un `ls specs/*.md > lista.txt` el comodín sólo se lee
const FOR_IN = /(?:^|[\s;&|(])for\s+\w+\s+in\s/i;

/** Los orígenes de un `mv` (o `git mv`, `Move-Item`) cuyo destino no es un `.md`: la historia sale de la vista de los frenos. */
function movidosFueraDeMd(cmd) {
  const out = [];
  for (const tramo of tramos(cmd)) {
    let words = palabras(tramo.trim().replace(PREFIJO, '')).filter((w) => w !== '' && !w.startsWith('-'));
    if (nombreDeComando(words[0]) === 'git' && words[1] === 'mv') words = words.slice(1);
    const c = nombreDeComando(words[0]);
    if (!['mv', 'move', 'mi', 'move-item', 'rename-item', 'ren'].includes(c) || words.length < 3) continue;
    if (!/\.md$/i.test(words[words.length - 1])) out.push(...words.slice(1, -1));
  }
  return out;
}

/**
 * El comando sin el texto de los heredocs que nadie corre: la marca va entre comillas (el shell no expande el cuerpo) y
 * el cuerpo sólo llega a un archivo o a un mensaje. Eso es `cat` o `tee` sin una tubería ni un grupo que lo lleve a otro
 * programa, o `git commit` y `gh pr|issue` con `"$(cat <<'X'`. Con una barra invertida, una comilla abierta o un `$(` tras
 * la marca, la línea sigue abajo y lo que parece el cuerpo es parte del comando. El cuerpo de cualquier otro se sigue
 * mirando, y con dos heredocs en una línea, lo que sigue también: no se sabe de cuál es cada texto.
 */
function sinTextoDeHeredocs(cmd) {
  const s = String(cmd);
  if (!s.includes('<<') || CAT_O_TEE_REDEFINIDO.test(s)) return s;
  const es = posicionesDeComando(s);
  const comandoHasta = (fin) => { let t = ''; for (let i = 0; i < fin; i++) if (es[i]) t += s[i]; return t; };
  const soloTexto = (m) => {
    const [todo, ini, antes, comilla, marca, despues, cuerpo] = m;
    const linea = m.index + ini.length;
    const abre = linea + antes.length;
    if (!comilla || s.slice(0, linea).endsWith('\\\n')) return false;
    // con el cuerpo vacío, el shell cerró en la primera línea y lo que sigue, hasta la otra marca, es comando
    if (cuerpo.split('\n')[0].trim() === marca) return false;
    const mensaje = /^(.*)"\$\(cat[ \t]+$/.exec(antes);
    if (mensaje) {
      const comilla0 = linea + mensaje[1].length;
      if (comilla0 === 0 || !es[comilla0 - 1] || despues.trim() || !/^\s*\)"/.test(s.slice(m.index + todo.length))) return false;
      if (GRUPO_O_CONTROL.test(comandoHasta(comilla0)) || mensaje[1].includes('#')) return false;
      const w = palabras(sinPalabrasDelShell(tramos(mensaje[1]).pop() || '')).filter((x) => x !== '').join(' ');
      return /^(?:git(?: -[cC] \S+)* commit|gh (?:pr|issue) \S+)(?: |$)/.test(w);
    }
    if (!es[abre] || antes.includes('#') || /\||>\(/.test(antes) || !DETRAS_DE_LA_MARCA.test(despues.replace(REDIRECCION_A_DESCRIPTOR, ' '))) return false;
    if (GRUPO_O_CONTROL.test(comandoHasta(abre))) return false;
    const w = palabras(sinPalabrasDelShell(tramos(antes).pop() || '')).filter((x) => x !== '');
    return w[0] === 'cat' || w[0] === 'tee';
  };
  let out = '';
  let hasta = 0;
  for (const m of s.matchAll(HEREDOC_ENTERO)) {
    if (m[2].includes('<<') || m[5].includes('<<')) break;
    if (!soloTexto(m)) continue;
    const fin = m.index + m[0].length;
    out += s.slice(hasta, fin - m[6].length - m[7].length) + m[7];
    hasta = fin;
  }
  return out + s.slice(hasta);
}

/**
 * El comando sin el cuerpo de los heredocs cuyo `$(…)` no corre, para leer lo anidado: la marca va entre comillas (el
 * shell no expande el cuerpo) y lo lee como texto un programa que no es un shell (`git commit -F -`, `gh … --body-file
 * -`, `grep`). `sinTextoDeHeredocs` se queda con esos cuerpos porque una redirección ahí podría seguir camino; un
 * `$(…)` sin expandir, no. Con el cuerpo vacío, en un grupo o con algo detrás de la marca, el cuerpo se sigue mirando.
 */
function sinCuerposDeTexto(cmd) {
  const s = sinTextoDeHeredocs(cmd);
  if (!s.includes('<<')) return s;
  const es = posicionesDeComando(s);
  const comandoHasta = (fin) => { let t = ''; for (let i = 0; i < fin; i++) if (es[i]) t += s[i]; return t; };
  let out = '';
  let hasta = 0;
  for (const m of s.matchAll(HEREDOC_ENTERO)) {
    const [todo, ini, antes, comilla, marca, despues, cuerpo, cierre] = m;
    if (antes.includes('<<') || despues.includes('<<')) break;
    const linea = m.index + ini.length;
    const abre = linea + antes.length;
    if (!comilla || s.slice(0, linea).endsWith('\\\n') || cuerpo.split('\n')[0].trim() === marca) continue;
    if (!es[abre] || antes.includes('#') || /\||>\(/.test(antes) || !DETRAS_DE_LA_MARCA.test(despues.replace(REDIRECCION_A_DESCRIPTOR, ' '))) continue;
    if (GRUPO_O_CONTROL.test(comandoHasta(abre))) continue;
    const w = palabras(sinPalabrasDelShell(tramos(antes).pop() || '')).filter((x) => x !== '').join(' ');
    if (!LEE_EL_CUERPO_COMO_TEXTO.test(w)) continue;
    const fin = m.index + todo.length;
    out += s.slice(hasta, fin - cuerpo.length - cierre.length) + cierre;
    hasta = fin;
  }
  return out + s.slice(hasta);
}

// la palabra que un `<<<` da a la entrada (`PALABRA_CON_ANSI`, de bash-gate-expansions.js)
const CADENA_A_LA_ENTRADA = new RegExp(`<<<[ \\t]*(${PALABRA_CON_ANSI.source})`);

/**
 * El cuerpo de un shell con `-c` y lo que lo sigue (sus `$0`, `$1`…), leídos como el shell: `bash -c $'…'` y
 * `sh -c 'sh -c '"'"'…'"'"''` dan el cuerpo entero. null sin `-c`. `lectura`: cómo corta un NUL de un `$'…'` (bash o
 * zsh, ver `palabrasConAnsi`).
 */
function cuerpoDelShell(tramo, lectura = 'bash') {
  const w = palabrasConAnsi(sinPalabrasDelShell(pelarEnv(tramo).resto), lectura).filter((x) => x !== '');
  let k0 = w.findIndex((x) => !/^[A-Za-z_]\w*=/.test(x));
  while (k0 >= 0 && k0 < w.length - 1 && ['builtin', 'command', 'busybox', 'toybox'].includes(nombreDeComando(w[k0]))) k0++;
  if (!SHELLS_CON_DASH_C.has(nombreDeComando(w[k0]))) return null;
  const i = w.findIndex((x, k) => k > k0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(x));
  if (i < 0) return null;
  let j = i + 1;
  while (j < w.length && /^-[A-Za-z-]*$/.test(w[j]) && w[j] !== '-') { if (w[j++] === '--') break; }
  if (w[j] === undefined) return null;
  const resto = w.slice(j + 1);
  return String(w[j]).replace(/\$\{?([0-9])\}?/g, (m, d) => (resto[Number(d)] !== undefined ? resto[Number(d)] : m))
    .replace(/"?\$\{?[@*]\}?"?/g, () => resto.slice(1).join(' '));
}

/**
 * El comando y lo que corre adentro de él: `$(…)`, comillas invertidas, `bash -c '…'`, `eval …` y `find … -exec …`.
 * Cada uno se mira como otro comando. El texto de un heredoc que nadie corre no es un comando.
 * Un mismo texto a la misma hondura se lee una sola vez (`vistos` guarda su lista) y cada repetición la vuelve a sumar en
 * su lugar; cada lista queda con la primera y la última aparición de cada texto, que es lo que miran las reglas de orden.
 * Abrir cada valor por cada uso hacía crecer la lista hasta romper el lector (prod-firewall.test.sh).
 */
function comandosAnidados(comando, hondo = 0, valores = null, vistos = new Map()) {
  const cmd = sinTextoDeHeredocs(comando);
  const out = [cmd];
  if (hondo > 3) return out;
  // sin `...` en el push: una lista larga no entra como argumentos de una llamada
  const juntar = (lista) => { for (const x of lista) out.push(x); };
  // con un `for ((`, también lo que corre adentro del comando con el `;` detrás de las cabeceras: el cuerpo de un
  // `for ((…)) do …` sin `;` antes del `do` es un comando (`variantesConSeparador`). El comando de arriba con el `;` no
  // es un anidado: lo lee la segunda lectura del freno (`handle`)
  if (hondo === 0) for (const v of variantesConSeparador(cmd)) juntar(comandosAnidados(v, 1, valores).slice(1));
  // Lo que el comando guarda en una variable (`c='cp … constancia'`) es texto hasta que se corre: con `eval "$c"`,
  // `bash -c "$c"` o `$c` como programa. Ahí su valor se mira como un comando más; sin esto, guardarlo antes en una
  // variable era el camino para que el freno no lo viera. Los valores de todo el comando, también los de afuera.
  const asignados = valores || asignacionesDe(cmd);
  const valoresEn = (c) => [...new Set([...new Set([...String(c || '').matchAll(/\$\{?([A-Za-z_]\w*)\}?/g)].map((m) => m[1]))]
    .flatMap((n) => asignados.get(n) || []))];
  const sumarUno = (t) => {
    if (!t || !String(t).trim()) return;
    const clave = `${hondo + 1}\0${t}`;
    if (!vistos.has(clave)) vistos.set(clave, comandosAnidados(String(t), hondo + 1, asignados, vistos));
    juntar(vistos.get(clave));
  };
  const sumarValores = (c) => { for (const t of valoresEn(c)) sumarUno(t); };
  const sumar = (c) => { sumarUno(c); sumarValores(c); };
  // entre comillas simples (fuera de las dobles) `$(…)` y las comillas invertidas son texto: no corren
  let sinSimples = '';
  let q = null;
  for (let i = 0, s = String(cmd); i < s.length; i++) {
    const ch = s[i];
    if (q === "'") { sinSimples += ch === "'" ? (q = null, ch) : ' '; continue; }
    // la barra se come el carácter que sigue: un `$` o una comilla invertida escapados quedan como espacio (no abren una
    // sustitución), y una barra escapada (`\\`) no escapa lo que viene después
    if (ch === '\\' && q !== "'") { const sig = s[i + 1] || ''; sinSimples += ch + (sig === '$' || sig === '`' ? ' ' : sig); i++; continue; }
    if (ch === '"') q = q === '"' ? null : '"';
    else if (ch === "'" && q !== '"') q = "'";
    sinSimples += ch;
  }
  // una comilla simple que no cierra no deja leer el comando: no se sabe qué es texto, y se mira todo
  if (q === "'") sinSimples = String(cmd);
  // un `\$(` o una comilla invertida escapada también son texto
  // se busca sobre el texto sin lo de comillas simples (mismo largo) y se toma del original: un `sh -c '…'` adentro de
  // un `$(…)` conserva su cuerpo. Lo de adentro de una sustitución corre; una variable que ahí sólo se NOMBRA como
  // argumento, no (la mira su programa)
  const original = String(cmd);
  // (una cuenta que no corre nada, `$(( a > b ))`, queda en blanco: `adentroDeUnaCuenta`)
  for (const m of sinSimples.matchAll(/\$\(((?:[^()]|\([^()]*\))*)\)/g)) {
    const fin = m.index + m[0].length - 1;
    sumarUno(adentroDeUnaCuenta(original, m.index, fin) ?? original.slice(m.index + 2, fin));
  }
  for (const m of sinSimples.matchAll(/`([^`]*)`/g)) sumarUno(original.slice(m.index + 1, m.index + m[0].length - 1));
  // los `cd` de antes en el mismo comando también valen para lo que corre adentro (`bash -c "cd specs && sh -c '…'"`): el
  // cuerpo anidado se mira con ellos delante
  const cds = [];
  for (const tramo of tramos(cmd)) {
    // la carpeta de un `env -C` vale para lo que corre ese tramo, y sólo para él
    const cdsDelEnv = pelarEnv(tramo).carpetas.map((d) => `cd ${/\s/.test(d) ? `"${d}"` : d}`);
    const sumarConCd = (b) => { const todos = [...cds, ...cdsDelEnv]; sumar(todos.length && b ? `${todos.join(' && ')} && ${b}` : b); };
    // la orden que `env -S` lleva en su valor corre como cualquier otra
    const partida = pelarEnv(tramo).partida;
    if (partida) sumarConCd(partida);
    // sin el `env` de delante (`env -C d sh -c '…'`): lo que corre `env` es el comando
    const w = palabras(sinPalabrasDelShell(pelarEnv(tramo).resto)).filter((x) => x !== '');
    // las asignaciones de delante (`A=1 B=2 programa`) no son el programa, ni `builtin`/`command` (`builtin eval "$c"`)
    let k0 = w.findIndex((x) => !/^[A-Za-z_]\w*=/.test(x));
    while (k0 >= 0 && k0 < w.length - 1 && ['builtin', 'command'].includes(w[k0])) k0++;
    const c = nombreDeComando(w[k0]);
    // una variable como programa (`$c`, `"$c" arg`): se corre su valor
    if (k0 >= 0 && /^\$\{?[A-Za-z_]\w*\}?$/.test(w[k0])) sumarValores(w[k0]);
    if (c === 'cd' || c === 'pushd') moverCds(cds, w.slice(k0));
    // `script -c <comando>` (también `-qc` o `--command[=]`) corre el comando en un shell
    if (c === 'script') {
      // con las palabras enteras: `--command='touch x'` es una sola
      const we = palabrasEnteras(sinPalabrasDelShell(pelarEnv(tramo).resto)).filter((x) => x !== '');
      let ke = we.findIndex((x) => !/^[A-Za-z_]\w*=/.test(x));
      while (ke >= 0 && ke < we.length - 1 && ['builtin', 'command'].includes(we[ke])) ke++;
      we.forEach((x, k) => {
        if (k <= ke) return;
        if (/^-[A-Za-z]*c$|^--command$/.test(x)) sumarConCd(we[k + 1]);
        else if (x.startsWith('--command=')) sumarConCd(x.slice('--command='.length));
      });
      // macOS: `script [opciones] <registro> <comando…>`; con las dos lecturas de `-t` (con valor en macOS, sin él en Linux)
      for (const conValor of [/^-[A-Za-z]*[cEIOBTmot]$|^--[\w-]+$/, /^-[A-Za-z]*[cEIOBTmo]$|^--[\w-]+$/]) {
        const sueltos = posicionales(we.slice(ke + 1), conValor);
        if (sueltos.length > 1) sumarConCd(sueltos.slice(1).map(citarParaElShell).join(' '));
      }
    }
    if (['bash', 'sh', 'zsh', 'dash', 'ksh', 'mksh', 'pdksh', 'ash', 'fish'].includes(c)) {
      const i = w.findIndex((x, k) => k > k0 && /^-[A-Za-z]*c[A-Za-z]*$/.test(x));
      // las opciones después de `-c` (`bash -c -x '…'`) y el `--` que las corta no son el cuerpo: es lo primero que sigue
      let j = i + 1;
      while (i > 0 && j < w.length && /^-[A-Za-z-]*$/.test(w[j]) && w[j] !== '-') { if (w[j++] === '--') break; }
      // con comillas dobles escapadas adentro (`sh -c "echo x >> \"h.md\""`) las palabras cortan el cuerpo en la comilla:
      // el cuerpo lo saca el lector de los guiones internos, que lee las comillas dobles enteras
      if (i > 0 && /\\"/.test(tramo)) for (const g of guionesInternos(tramo)) sumarConCd(g);
      else if (i > 0 && w[j] !== undefined) {
        // lo que sigue al cuerpo son sus argumentos: `$0`, `$1`… (y `$@`, `$*`) valen eso adentro (`sh -c 'echo x >> "$1"' _ h.md`)
        const resto = w.slice(j + 1);
        // entre comillas dobles, `\"` y `\\` llegan escapados: adentro valen la comilla y la barra
        const cuerpo = String(w[j]).replace(/\\(["\\$`])/g, '$1');
        sumarConCd(cuerpo.replace(/\$\{?([0-9])\}?/g, (m, d) => (resto[Number(d)] !== undefined ? resto[Number(d)] : m))
          .replace(/"?\$\{?[@*]\}?"?/g, () => resto.slice(1).join(' ')));
      }
    }
    // el cuerpo como lo lee el shell (`$'…'`, las comillas pegadas), con lo que vale afuera: `$PWD` y las variables del
    // comando. Lo de arriba sigue: las palabras de este lector no cortan lo que aquél sí lee
    // (un NUL en un `$'…'` lo cortan distinto bash y zsh: las dos lecturas, y la que no corta, porque bash 3.2 no
    // conoce `\u` y lo deja tal cual: en `bash -c $'true \u0000; rm h.md'` borra)
    for (const cuerpo of new Set([cuerpoDelShell(tramo), cuerpoDelShell(tramo, 'zsh'), cuerpoDelShell(tramo, 'texto')])) {
      if (cuerpo !== null) for (const b of cuerpoConValores(cuerpo, asignados)) sumarConCd(b);
    }
    // lo que corre PowerShell con `-Command` (`pwsh -Command '((cp a h.md))'`)
    for (const dePowerShell of new Set([cuerpoDePowerShell(tramo), cuerpoDePowerShell(tramo, 'zsh'), cuerpoDePowerShell(tramo, 'texto')])) {
      if (dePowerShell !== null) for (const b of cuerpoConValores(dePowerShell, asignados)) sumarConCd(b);
    }
    // `busybox` y `toybox` corren el programa que les sigue (`busybox rm h.md`, `sudo busybox sh -c '…'`): se mira el
    // tramo sin ellos, con lo que vale afuera
    if (w.some((x) => /^(?:\S*\/)?(?:busybox|toybox)$/.test(x))) {
      const sinEllos = pelarEnv(tramo).resto.replace(/(^|[\s;&|(])(?:\S*\/)?(?:busybox|toybox)(?=\s)/, '$1');
      for (const b of cuerpoConValores(sinEllos, asignados)) sumarConCd(b);
    }
    // el texto de un `eval`, también con lo que vale afuera (`d=x; eval "cp a $d"` copia a `x`)
    if (c === 'eval') {
      sumarConCd(w.slice(k0 + 1).join(' '));
      for (const b of cuerpoConValores(w.slice(k0 + 1).join(' '), asignados)) sumarConCd(b);
    }
    // `su -c <comando>` (también `--command[=]`, antes o después del usuario) corre el comando en un shell
    if (c === 'su') {
      w.forEach((x, k) => {
        if (k <= k0) return;
        if (/^-[A-Za-z]*c$|^--command$/.test(x)) sumarConCd(w[k + 1]);
        else if (x.startsWith('--command=')) sumarConCd(x.slice('--command='.length));
      });
    }
    if (c === 'find') {
      const i = w.findIndex((x) => x === '-exec' || x === '-execdir' || x === '-ok');
      if (i >= 0) {
        const fin = w.findIndex((x, k) => k > i && (x === ';' || x === '+' || x === '\\;' || x === '\\'));
        sumar(w.slice(i + 1, fin < 0 ? undefined : fin).join(' '));
      }
    }
  }
  return primeraYUltima(out);
}

/** Los destinos de los que copian sin que `extractWriteTargets` los vea: `install`, `rsync`, `ditto`, `scp`, `curl -o`, `wget -O`. */
function destinosDeCopia(cmd) {
  const out = [];
  for (const tramo of tramos(cmd)) {
    const words = palabras(tramo.trim().replace(PREFIJO, '')).filter((w) => w !== '');
    const c = nombreDeComando(words[0]);
    if (['install', 'rsync', 'ditto', 'scp'].includes(c)) {
      const { sueltos, carpeta } = argumentosDeCopia(c, words.slice(1));
      // `install -t <carpeta>`: cada origen llega a la carpeta con su nombre
      if (carpeta) out.push(carpeta, ...sueltos.map((s) => `${carpeta.replace(/[\\/]+$/, '')}/${s.split(/[\\/]/).pop()}`));
      else if (sueltos.length >= 2) out.push(sueltos[sueltos.length - 1]);
    }
    if (c === 'curl' || c === 'wget') {
      for (let i = 1; i < words.length; i++) {
        if (/^(?:-o|--output|-O|--output-document)$/.test(words[i]) && words[i + 1]) out.push(words[i + 1]);
        const pegado = /^(?:--output|--output-document)=(.+)$/.exec(words[i]);
        if (pegado) out.push(pegado[1]);
      }
    }
  }
  return out;
}

/**
 * El cuerpo de cada guion de shell que el comando escribe con un heredoc y después corre (`sh x.sh`, `bash -e x.sh`,
 * `. x.sh`, `source x.sh`), con la ruta relativa o absoluta: lo comparan resuelta desde cada carpeta de `bases`. Un
 * guion que ya estaba en el disco no se lee acá.
 */
function guionesDeShellEscritos(cmd, bases) {
  const escritos = heredocs(cmd).filter((h) => h.target);
  if (!escritos.length) return [];
  const resolver = (raw, base) => resolveTarget(expandirRuta(cmd, raw).valor, base, process.platform, { homeVariable: true });
  const out = [];
  for (const tramo of [String(cmd), ...anidadosHasta(cmd).leidos].flatMap((t) => tramosConSustituciones(t))) {
    const words = palabras(sinPalabrasDelShell(tramo)).filter((w) => w !== '');
    const c = words[0] === '.' || words[0] === 'source' ? 'source' : nombreDeComando(words[0]);
    if (!['source', 'sh', 'bash', 'zsh', 'dash', 'ksh'].includes(c)) continue;
    const opciones = words.slice(1).filter((w) => w.startsWith('-'));
    if (c !== 'source' && opciones.some((w) => /^-[A-Za-z]*c/.test(w))) continue;
    const guion = guionDelShell(words);
    if (!guion) continue;
    for (const base of bases) {
      const h = escritos.find((x) => resolver(x.target, base) === resolver(guion, base));
      if (h) { out.push(h.body); break; }
    }
  }
  return out;
}

// lo que puede ir delante del shell sin cambiar el guion que corre, con las opciones que llevan valor
const ENVOLTORIOS_DEL_GUION = { env: /^-(?:u|C|S)$|^--(?:unset|chdir|split-string)$/, time: /^-[fo]$/, nice: /^-n$|^--adjustment$/,
  nohup: null, command: null, exec: /^-a$/, xargs: /^-[IinLPdEsaJRS]$|^--(?:replace|max-args|max-lines|max-procs|delimiter|eof|max-chars|arg-file)$/ };
const SHEBANG_DE_SHELL = /^#!\s*\S*?(?:\/|\benv\s+(?:-\S+\s+)*)(?:sh|bash|zsh|dash|ksh)\b/;

/**
 * Los guiones de shell que ya están en el disco y el comando corre: con `sh`, `bash`, `zsh`, `dash`
 * o `ksh` (también detrás de `env`, `time`, `nice`, `nohup`, `command`, `exec` o `xargs`), con `.` o `source`, como
 * programa (`./g.sh`, si empieza con `#!` de un shell o termina en `.sh`) o por la entrada (`sh < g.sh`, `bash -s < g.sh`).
 * Devuelve [{ archivo, texto, grande, argv }]: `grande` si pasa de `tope` (su texto, hasta `topeDuro`, sólo sirve para buscar
 * un nombre; vacío si pasa de ese tope); `argv`, las palabras que el comando le pasa, sin comillas. Los del árbol instalado del
 * arnés no cuentan. Los de un `-c` los lee `comandosAnidados`; los escritos en el mismo comando, `guionesDeShellEscritos`.
 */
function guionesDeShellEnDisco(cmd, bases, instalados = [], tope = 256 * 1024, topeDuro = 64 * 1024 * 1024) {
  const out = [];
  const vistos = new Set();
  const resolver = (raw, base) => resolveTarget(expandirRuta(cmd, raw).valor, base, process.platform, { homeVariable: true });
  // `$PWD` o `${PWD}` delante del guion es la carpeta desde donde corre: `bash $PWD/g.sh` se lee también como
  // `bash ./g.sh`, y la ruta tal cual también. Acá no hace falta la regla del lector de intérpretes (sin cambios de
  // carpeta ni `PWD` tocado): el guion se lee en cada una de las carpetas que recibe, como el de `./g.sh`, y uno de más
  // sólo puede frenar de más
  const formas = (raw) => {
    const desdeAca = palabraDelShell(raw).replace(/^\$(?:PWD\b|\{PWD\})(?=[\\/]|$)/, '.');
    return desdeAca === palabraDelShell(raw) ? [raw] : [raw, desdeAca];
  };
  // las palabras detrás de la del guion, con las variables que el comando asigna antes (`F=…; bash g.sh "$F"`)
  const argumentosDe = (words, i) => words.slice(i + 1).map((w) => String(expandirRuta(cmd, w).valor ?? w));
  // el que corre un shell que no es interactivo lee sus comentarios como comentarios; el de un `source` corre en el
  // shell de la consola, que se lee como siempre
  const leer = (archivo, comentarios = true, argv = []) => {
    if (vistos.has(archivo)) return;
    vistos.add(archivo);
    let st;
    try { st = fs.statSync(archivo); } catch (_) { return; }
    if (!st.isFile()) return;
    let real = archivo;
    try { real = fs.realpathSync.native(archivo); } catch (_) { /* queda la escrita */ }
    if ((instalados || []).some((r) => r && (real === r || real.startsWith(`${String(r).replace(/[\\/]+$/, '')}${path.sep}`)))) return;
    let texto = '';
    try {
      const fd = fs.openSync(archivo, 'r');
      try {
        // uno grande se lee hasta el tope duro, sólo para buscar si nombra una constancia; más grande, no se lee
        const hasta = st.size > tope ? (st.size > topeDuro ? 0 : st.size) : st.size;
        const buf = Buffer.alloc(hasta);
        fs.readSync(fd, buf, 0, buf.length, 0);
        texto = buf.toString('utf8');
      } finally { fs.closeSync(fd); }
    } catch (_) { texto = ''; }
    out.push({ archivo, texto: st.size > tope || !comentarios ? texto : require('./bash-gate-heredoc-shell.js').sinComentariosDeGuion(texto), grande: st.size > tope, argv });
  };
  for (const tramo of [String(cmd), ...anidadosHasta(cmd).leidos].flatMap((t) => tramosConSustituciones(t))) {
    // la entrada desde un archivo (`sh < g.sh`), antes de sacar las redirecciones
    const entrada = /(?<![<\d])<(?![<(&])\s*((?:'[^']*'|"(?:\\.|[^"\\])*"|[^\s;&|<>()])+)/.exec(tramo);
    let words = palabras(sinPalabrasDelShell(String(tramo).replace(/(?<![^\s;&|(])\d*(?:<<<|<<-?|&>>?|[<>]{1,2}&?)[ \t]*(?:'[^']*'|"(?:[^"\\]|\\.)*"|[^\s;&|()<>]+)?/g, ' '))).filter((w) => w !== '');
    // las asignaciones y los envoltorios de delante, con sus opciones
    for (let k = 0; k < 8 && words.length; k++) {
      if (/^[A-Za-z_]\w*=/.test(words[0])) { words = words.slice(1); continue; }
      const w = path.basename(words[0]);
      if (!Object.prototype.hasOwnProperty.call(ENVOLTORIOS_DEL_GUION, w)) break;
      const valor = ENVOLTORIOS_DEL_GUION[w];
      let i = 1;
      while (i < words.length && (words[i].startsWith('-') || (w === 'env' && /^[A-Za-z_]\w*=/.test(words[i])))) i += valor && valor.test(words[i]) ? 2 : 1;
      words = words.slice(i);
    }
    if (!words.length) continue;
    const c = words[0] === '.' || words[0] === 'source' ? 'source' : nombreDeComando(words[0]);
    let guion = null;
    if (['sh', 'bash', 'zsh', 'dash', 'ksh'].includes(c)) {
      if (words.slice(1).some((w) => /^-[A-Za-z]*c/.test(w))) continue;
      // `bash -n` sólo revisa la sintaxis: el guion no corre, y lo que nombra no se escribe
      if (shellNoEjecuta(words)) continue;
      guion = guionDelShell(words);
      if ((!guion || words.slice(1).some((w) => /^-[A-Za-z]*s/.test(w))) && entrada) guion = palabraDelShell(entrada[1]);
    } else if (c === 'source') {
      guion = words.slice(1).find((w) => w !== '--') || null;
    } else if (/[\\/]/.test(words[0])) {
      // un guion corrido como programa: por su ruta, si es de un shell
      for (const forma of formas(words[0])) {
        for (const base of bases) {
          const a = resolver(forma, base);
          let cabeza = '';
          try { const fd = fs.openSync(a, 'r'); try { const b = Buffer.alloc(128); fs.readSync(fd, b, 0, 128, 0); cabeza = b.toString('utf8'); } finally { fs.closeSync(fd); } } catch (_) { continue; }
          if (/\.sh$/i.test(a) || SHEBANG_DE_SHELL.test(cabeza)) { leer(a, true, argumentosDe(words, 0)); break; }
        }
      }
      continue;
    }
    if (!guion || /^-/.test(guion)) continue;
    // lo que sigue al guion son sus argumentos; por la entrada (`sh < g.sh`) no lleva
    const argv = words.indexOf(guion, 1) > 0 ? argumentosDe(words, words.indexOf(guion, 1)) : [];
    for (const forma of formas(guion)) for (const base of bases) leer(resolver(forma, base), c !== 'source', argv);
  }
  return out;
}

/** Las tuberías de un renglón y los tramos de cada una, sin cortar adentro de las comillas. */
function tuberiasDelRenglon(linea) {
  const tuberias = [[]];
  let actual = '';
  let q = null;
  const cerrarTramo = () => { tuberias[tuberias.length - 1].push(actual); actual = ''; };
  for (let i = 0; i < linea.length; i++) {
    const c = linea[i];
    if (q) { actual += c; if (c === '\\' && q === '"') actual += linea[++i] || ''; else if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; actual += c; continue; }
    if (c === '\\') { actual += c + (linea[++i] || ''); continue; }
    const doble = linea[i + 1] === c;
    if (c === ';' || (c === '&' && linea[i + 1] !== '>' && linea[i - 1] !== '>') || (c === '|' && doble)) {
      cerrarTramo();
      tuberias.push([]);
      if (doble) i++;
      continue;
    }
    if (c === '|') { cerrarTramo(); if (linea[i + 1] === '&') i++; continue; }
    actual += c;
  }
  cerrarTramo();
  return tuberias;
}

/**
 * ¿El heredoc `indice` del renglón llega a un shell que lo corre? Lo corre si el tramo que lo abre es un shell que lee su
 * entrada (`bash <<EOF`, no `bash x.sh <<EOF`), o si su tubería sigue en uno (`cat <<EOF | bash`).
 */
function heredocVaAUnShell(linea, indice) {
  return shellDelHeredoc(linea, indice) !== null;
}

/** El tramo del shell que corre el heredoc `indice` del renglón, o null. */
function shellDelHeredoc(linea, indice) {
  let visto = 0;
  for (const tuberia of tuberiasDelRenglon(linea)) {
    for (let t = 0; t < tuberia.length; t++) {
      const abiertos = [...delimitadoresQueAbre(tuberia[t])].length;
      if (indice >= visto + abiertos) { visto += abiertos; continue; }
      return tuberia.slice(t).find((tramo) => shellLeeEntrada(tramo)) ?? null;
    }
  }
  return null;
}
/**
 * Las palabras que un `<<<` le da a un `xargs`: la palabra leída como el shell (comillas pegadas, `$'…'`, una variable
 * asignada en el comando), partida por el separador del `xargs` (`-0`, `-d`) y también por los espacios.
 */
/**
 * Las entradas de un `<<<` a un `xargs`: una por cada forma de la palabra (ver `variantesDeVariables`). Un NUL de un `$'…'`
 * lo corta bash y lo deja zsh (que se lo da al `xargs`, y `-0` parte ahí): las dos lecturas.
 */
function entradasPorCadena(cadena, crudas, asignados) {
  const out = [];
  let pasado = false;
  for (const palabra of new Set([palabrasConAnsi(cadena)[0] || '', palabrasConAnsi(cadena, 'texto')[0] || ''])) {
    const v = variantesDeVariables(palabra, asignados);
    pasado = pasado || v.pasado;
    out.push(...v.variantes.map((x) => entradaPorCadena(cadena, crudas, asignados, x)));
  }
  // pasado el tope, lo que llega no se ve: el comodín suelto, como con una fuente que no se lee
  if (pasado) out.push(['*']);
  return out;
}

function entradaPorCadena(cadena, crudas, asignados, resuelta = null) {
  let palabra = resuelta != null ? resuelta : (palabrasConAnsi(cadena)[0] || '').replace(EXPANSION_DE_VARIABLE, (m, a, b) => {
    const v = asignados.get(a || b) || [];
    return v.length ? v[v.length - 1] : m;
  });
  let sep = null;
  for (let i = 1; i < crudas.length; i++) {
    const x = crudas[i];
    if (x === '--' || !x.startsWith('-')) break;
    if (x === '-0' || x === '--null') sep = '\0';
    else if (x === '-d' || x === '--delimiter') sep = ansiC(crudas[++i] || '') || sep;
    else if (/^-d./.test(x)) sep = ansiC(x.slice(2));
    else if (x.startsWith('--delimiter=')) sep = ansiC(x.slice('--delimiter='.length)) || sep;
    else if (XARGS_CON_VALOR.has(x)) i++;
  }
  palabra = String(palabra);
  // (cada una llega al programa como argumento, que no lleva NUL: lo de antes)
  return [...new Set([...(sep ? palabra.split(sep) : []), ...palabra.split(/\s+/)].map((x) => cortarEnNul(x).trim()).filter(Boolean))];
}

/**
 * Lo que corre otro programa, como texto de un comando: la orden de un `find -exec`, la de un `xargs` y lo que un heredoc o
 * un `<<<` le da a un shell. El cuerpo de un heredoc que va a otro programa no se lee como comando.
 */
// lo que entre la fuente y el `xargs` sólo filtra o reordena renglones
const FILTROS_DE_LA_ENTRADA = /^(?:sort|uniq|head|tail|grep|egrep|fgrep|rg|sed|awk|cut|tr|cat|tac|shuf)$/;
/**
 * ¿La orden de un `xargs` arma una ruta alrededor de lo que llega? El marcador de verdad (`-I FILE` → `FILE`) o, sin
 * marcador y con un shell en la orden, su argumento (`$0`, `$1`, `$@`), con algo pegado delante: `specs/{}`,
 * `specs/"$0"` (las comillas no separan), o una asignación (`f=$0`). Una opción del `xargs`, un `%` o un `$1` de otro
 * programa no cuentan.
 */
function marcadorPegado(orden, marca) {
  const esShell = orden.some((w) => /^(?:ba|z|da|k)?sh$/.test(nombreDeComando(w) || ''));
  // con un shell, su argumento cuenta aunque haya marcador (`xargs -J % sh -c '… specs/$0' %`)
  const patrones = [...(marca ? [new RegExp(marca.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')] : []), ...(esShell ? [/\$\{?[0-9@*]\}?/g] : [])];
  return patrones.some((patron) => orden.some((w) => {
    for (const m of String(w).matchAll(patron)) {
      let p = m.index - 1;
      while (p >= 0 && (w[p] === '"' || w[p] === "'")) p -= 1;
      if (p >= 0 && !/[\s;&|(`]/.test(w[p])) return true;
    }
    return false;
  }));
}
function comandosPorOtroPrograma(cmd, cwd) {
  const s = String(cmd || '');
  if (!/\bfind\b|\bxargs\b|\bparallel\b|<<|\|/.test(s)) return [];
  const resolver = (raw, base) => resolveTarget(expandirRuta(cmd, raw).valor, base, process.platform, { homeVariable: true });
  const bases = [cwd];
  for (const m of s.matchAll(/(?:^|[\s;&|(])cd\s+(['"]?)([^\s'";&|)]+)\1/g)) bases.push(resolver(m[2], cwd));
  const absoluta = (raw) => [...new Set(bases.map((b) => resolver(conCarpetaDelComando(raw, b), b)))];
  const out = [];
  for (const crudo of [s, ...anidadosHasta(s).leidos]) {
    // la continuación de renglón (`\` y salto) junta los dos renglones en una orden, como en el shell
    const texto = crudo.replace(/\\\r?\n/g, ' ');
    // el `\;` de un `-exec` no separa comandos: lo que sigue es del mismo `find`
    const lista = [];
    for (const t of tramos(texto)) {
      const previo = lista[lista.length - 1];
      if (previo !== undefined && previo.trimEnd().endsWith('\\')) lista[lista.length - 1] = `${previo} ${t}`;
      else lista.push(t);
    }
    out.push(...findsEnSustituciones(texto, absoluta));
    lista.forEach((tramo, k) => {
      // sinPalabrasDelShell se come el `xargs` con sus opciones: acá sólo se sacan los prefijos y las palabras del shell
      let antes = pelarEnv(tramo).resto.trim();
      for (let previo = null; previo !== antes;) { previo = antes; antes = antes.replace(PREFIJO, '').replace(PALABRA_ANTES_DE_XARGS, '').trim(); }
      // un `<<<` le da su palabra a la entrada, y le gana a la tubería: no es un argumento de la orden
      const cadena = CADENA_A_LA_ENTRADA.exec(antes);
      const crudas = palabras(cadena ? antes.replace(cadena[0], ' ') : antes).filter((w) => w !== '');
      // `parallel` corre su orden con los argumentos de `:::` o, sin ellos, con lo que llega por la entrada, como `xargs`
      const lanzador = nombreDeComando(crudas[0]);
      const ordenes = lanzador === 'parallel' ? ordenesDeParallel : ordenesDeXargs;
      if (lanzador === 'xargs' || lanzador === 'parallel') {
        if (cadena) { for (const e of entradasPorCadena(cadena[1], crudas, asignacionesDe(texto))) out.push(...ordenes(crudas, e)); return; }
        // lo que llega por la entrada: las palabras del tramo de antes, sin el `echo`/`printf` que las escribe (con él,
        // `$0` del cuerpo de un `xargs sh -c` sería `echo`)
        const previas = k ? palabras(lista[k - 1]).filter((w) => w !== '') : [];
        // Un filtro en el medio (`sort`, `head`, `grep`) no cambia qué archivos llegan: la fuente es el programa de antes
        let j = k - 1;
        while (j > 0 && FILTROS_DE_LA_ENTRADA.test(nombreDeComando(palabras(lista[j]).filter((w) => w !== '')[0]) || '')) j -= 1;
        const fuente = k ? palabras(lista[j]).filter((w) => w !== '') : [];
        // (de `printf`, lo que escribe: el formato con sus argumentos y sus escapes, `printf 'h.md\n'` escribe `h.md`)
        const escritor = nombreDeComando(fuente[0]) || '';
        const escribe = /^(?:echo|printf|print)$/.test(escritor);
        // una variable asignada en el comando vale lo asignado (`f=h.md; echo $f | xargs rm` borra `h.md`); con varias
        // asignaciones, cualquiera (A57): cada combinación es una entrada aparte (`entradasAlternativas`)
        const asignados = asignacionesDe(texto);
        // Lo que llega de un programa (`ls specs`, `find`, `git ls-files`) o de un archivo no se ve. Se prueba con cada
        // carpeta de la fuente que existe en el disco (`git ls-files specs` da `specs/…`) y con sus comodines
        // (`ls -d specs/*`). El comodín suelto (cualquier archivo de donde corre) va cuando el marcador o el argumento del
        // cuerpo va pegado a otra ruta (`specs/{}`, `specs/"$0"`, `f=$0`: la entrada es un nombre suelto, como el de
        // `ls specs`) o cuando la fuente no nombra ninguna carpeta. Si no, `grep -rl x src | xargs sed -i` (el reemplazo
        // en bloque de `src/`) y todo `xargs rm` de otra carpeta frenaban por el comodín suelto en la raíz
        // acotan sólo las palabras de la fuente: una carpeta nombrada en un filtro (`grep -v build`) no dice de dónde
        // salen los archivos
        const fuentes = fuente.slice(1);
        const esCarpeta = (w) => bases.some((b) => { try { return fs.statSync(resolver(w, b)).isDirectory(); } catch (_) { return false; } });
        const carpetas = fuentes.filter((w) => !w.startsWith('-') && !/[*?[]/.test(w) && esCarpeta(w)).map((w) => w.replace(/\/+$/, ''));
        const comodines = fuentes.filter((w) => !w.startsWith('-') && /[*?[]/.test(w));
        const comoCarpeta = [...carpetas.map((w) => `${w}/*`), ...comodines];
        const marca = lanzador === 'parallel' ? (marcaDeXargs(crudas).marca || '{}') : marcaDeXargs(crudas).marca;
        const pegado = marcadorPegado(marcaDeXargs(crudas).orden, marca);
        // un comodín de la fuente (`ls *.log`) acota como una carpeta. Lo que git lista como cambiado (`git diff
        // --name-only`, `git ls-files -m`) no: puede traer una historia, y `… | xargs sed -i s/draft/done/` la escribe
        const acotada = carpetas.length || comodines.length;
        // con un `cd` a una carpeta que el freno no recorre (`node_modules`, `.git`…), lo que lista un `ls` suelto es de
        // ahí: el comodín suelto no va, como no va en un `cd` así seguido de un editor
        const { NEVER_CODE_SEGMENTS } = require('./story-gate.js');
        const cdNunca = bases.length > 1 && path.relative(cwd, bases[bases.length - 1]).split(/[\\/]+/).some((seg) => NEVER_CODE_SEGMENTS.has(seg));
        // la lista no guarda qué separa los tramos: un `echo` de otro comando (`echo ok && rg -l x specs | xargs rm`) puede
        // quedar como fuente, y entonces las palabras de todos los tramos saltados también cuentan
        const saltadas = lista.slice(j + 1, k).flatMap((t) => palabras(t).filter((w) => w !== ''));
        const { alternativas, pasado } = entradasAlternativas(escribe
          ? [...fuente.slice(1).filter((w) => !/^-[a-zA-Z]+$/.test(w)), ...saltadas] : previas, asignados);
        // un `find` le suma a la entrada los archivos que alcanza (sus palabras siguen: si la lectura del `find` queda
        // corta, frenan como antes). No se recorre si lo que corre el `xargs` sólo lee: el recorrido cuesta y no cambia nada
        const programa = nombreDeComando(marcaDeXargs(crudas).orden[0] || '') || '';
        const porFind = escritor === 'find' && !LECTORES_DE_XARGS.has(programa) ? alcanzadasPorFind(fuente, absoluta) : [];
        alternativas.forEach((palabrasDeLaEntrada, i) => {
          // pasado el tope de variantes, lo que llega no se ve: el comodín suelto, como con una fuente que no se lee
          const base = escribe ? [...palabrasDeLaEntrada, ...(pasado && i === 0 ? ['*'] : [])]
            : [...palabrasDeLaEntrada, ...((pegado || !acotada || (pasado && i === 0)) && !cdNunca ? ['*'] : []), ...comoCarpeta];
          const entrada = porFind.length ? [...new Set([...base, ...porFind])] : base;
          out.push(...ordenes(crudas, escritor === 'printf' ? ansiC(formatoDePrintf(entrada)).split(/[\s\0]+/).filter(Boolean) : entrada));
        });
        return;
      }
      const words = palabras(sinPalabrasDelShell(tramo)).filter((w) => w !== '');
      const programa = nombreDeComando(words[0]);
      if (programa === 'find') out.push(...ordenesDeFind(words, absoluta));
      if (!shellLeeEntrada(tramo)) return;
      const entrada = /<<<[ \t]*(?:'([^']*)'|"([^"]*)"|([^\s;&|]+))/.exec(tramo);
      if (entrada) out.push(entrada[1] ?? entrada[2] ?? entrada[3]);
    });
    const lineas = texto.split('\n');
    // lo que un `echo`/`printf` escribe por una tubería a un shell que lee sus órdenes de la entrada (`| sh`, `| bash -s`)
    // corre como un comando
    // (con filtros en el medio, `| cat | sh`; con llaves o un subshell alrededor; y con los `cd` de antes en el renglón)
    const sinEnvoltura = (t) => sinCierre(sinComentarioAlFinal(String(t)).trim().replace(/^[({]\s*/, '')).replace(/^(?:builtin|busybox)\s+/, '');
    const escritoPor = (tramo) => {
      const w = palabras(sinPalabrasDelShell(sinEnvoltura(tramo))).filter((x) => x !== '');
      const escritor = nombreDeComando(w[0]) || '';
      if (!/^(?:echo|printf|print)$/.test(escritor)) return null;
      if (escritor === 'printf') return formatoDePrintf(w.slice(1)).replace(/\\(.)/g, (m, c) => (c === 'n' ? '\n' : c));
      // el de `echo` sale del tramo crudo, sin comillas ni escapes como lo deja el shell: las palabras sacan un `\>` suelto
      const crudo = sinEnvoltura(tramo).replace(/^\s*(?:builtin\s+)?\S*?(?:echo|print)\s*/, '').replace(/^(?:-[neE]+\s+)+/, '');
      let texto = '';
      for (let i = 0, q = null; i < crudo.length; i++) {
        const ch = crudo[i];
        if (q === "'") { if (ch === "'") q = null; else texto += ch; continue; }
        if (ch === '\\') { const sig = crudo[++i] || ''; texto += sig === 'n' ? '\n' : sig; continue; }
        if (ch === '"') { q = q === '"' ? null : '"'; continue; }
        if (ch === "'" && !q) { q = "'"; continue; }
        texto += ch;
      }
      return texto.replace(/\\n/g, '\n').trim();
    };
    // los `cd` valen para los renglones que siguen; un renglón del shell no se corta adentro de comillas ni después de un `|`
    const cdsDelRenglon = [];
    for (const linea of renglonesDelShell(texto)) {
      // lo que escribió la tubería de antes: un grupo (`{ echo …; } | sh`) se corta en el `;`, y lo que sigue empieza en `}`
      let escritoAntes = null;
      for (const tuberia of tuberiasDelRenglon(linea)) {
        const primera = palabras(sinPalabrasDelShell(sinEnvoltura(tuberia[0] || ''))).filter((x) => x !== '');
        if (nombreDeComando(primera[0]) === 'cd' || nombreDeComando(primera[0]) === 'pushd') moverCds(cdsDelRenglon, primera);
        const cierraGrupo = /^\s*[})]/.test(tuberia[0] || '');
        for (let k = 1; k < tuberia.length; k++) {
          if (!shellLeeEntrada(sinEnvoltura(tuberia[k]))) continue;
          let texto = null;
          for (let j = k - 1; j >= 0 && texto === null; j--) texto = escritoPor(tuberia[j]);
          if (texto === null && cierraGrupo) texto = escritoAntes;
          if (texto !== null) out.push(cdsDelRenglon.length ? `${cdsDelRenglon.join(' && ')} && ${texto}` : texto);
        }
        escritoAntes = escritoPor(tuberia[tuberia.length - 1] || '');
      }
    }
    for (const { abre, desde, cierre, indice } of heredocsCerrados(lineas)) {
      const shell = shellDelHeredoc(lineas[abre], indice);
      if (shell === null) continue;
      const cuerpo = lineas.slice(desde, cierre).join('\n');
      out.push(cuerpo);
      // también con lo que vale adentro: los argumentos del shell (`sh -s h.md <<EOF` con `echo x > "$1"`) y las
      // variables del comando (`export F=h.md; perl -e 'exec "sh"' <<EOF` con `echo x > "$F"`)
      const args = require('./bash-gate-inline-programs.js').argumentosDelShellQueLee(shell);
      // (`${1:-otro}` también vale el argumento: lo que sigue a `:-` es para cuando falta)
      const conArgs = !args.length ? cuerpo : cuerpo.replace(/\$\{([1-9])(?::?[-=?+][^}]*)?\}|\$([1-9])/g, (m, a, b) => (args[Number(a || b) - 1] !== undefined ? args[Number(a || b) - 1] : m))
        .replace(/"?\$\{?[@*]\}?"?/g, () => args.join(' '));
      for (const b of cuerpoConValores(conArgs, asignacionesDe(texto))) if (b !== cuerpo) out.push(b);
    }
    // con un delimitador que no se lee (`'E F'`), lo que sigue (A245)
    out.push(...require('./bash-gate-heredoc-shell.js').cuerposSinLeer(lineas, { heredocsCerrados, heredocVaAUnShell, tuberiasDelRenglon, shellLeeEntrada }));
  }
  // los bucles que recorren lo que lista un `find` (A50)
  out.push(...require('./bash-gate-folders.js').ordenesDeBucles(s, { palabras, alcanzadas: (w, recursivo) => alcanzadasPorFind(w, absoluta, { recursivo }),
    citar: citarParaElShell, ruta: (a) => (path.relative(cwd, a).startsWith('..') ? a : path.relative(cwd, a)) }));
  return [...new Set(out)];
}


module.exports = { cwdDelComando, carpetasDelComando, relativosDe, resolverCd, destinosBorrados, deshacenEnBloque, CD_INICIAL, CD_PERL, cdInicial, palabrasDelEditor, anidadosHasta, borradosProfundos, marcadoresTocados, aprobacionesTocadas, marcasDeTerminalTocadas, eleccionesDeModoTocadas, lanzadasTocadas, buzonTocado, criticosTocados, corridasDeRevisoresTocadas, fotosTocadas, revisionDelPlanTocada, zonaTocada, editaEnSitio, destinosDeGuionDeSed, palabrasDelSed, sedsLiterales, FOR_IN, movidosFueraDeMd, sinTextoDeHeredocs, sinCuerposDeTexto, PALABRA_CON_ANSI, CADENA_A_LA_ENTRADA, palabrasConAnsi, cuerpoDelShell, comandosAnidados, asignacionesDe, destinosDeCopia, guionesDeShellEscritos, guionesDeShellEnDisco, tuberiasDelRenglon, heredocVaAUnShell, entradaPorCadena, entradasPorCadena, comandosPorOtroPrograma };
