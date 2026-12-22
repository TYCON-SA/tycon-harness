'use strict';
/**
 * bash-gate-script-values.js — ¿un guion corrido por nombre escribe sólo en valores tal cual (T-1937)?
 *
 * Cuando un guion escribe en un destino que el lector no termina de leer (`fs.writeFileSync(a.out, …)`), el freno cuenta
 * cada argumento como destino, también la carpeta del arnés que recibe para leerla (`--repo .`). Una carpeta con algo
 * adentro deja de contar sólo si todo esto se lee: el guion es de node o de python; cada llamada es de una lista de
 * funciones conocidas o la define el mismo guion; los otros programas que corre son git sin subcomandos que escriben; y
 * cada destino sin leer es un argumento tal cual. Lo que no se lee frena como siempre.
 */
const fs = require('fs');
const path = require('path');

const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ¿Es una carpeta con algo adentro? Escribir un archivo justo ahí no se puede. */
function carpetaConAlgo(p) {
  // una carpeta con extensión (`x.json`) puede ser la base de un cambio de extensión
  if (/\.\w+$/.test(path.basename(p))) return false;
  try { return fs.readdirSync(p).length > 0; } catch { return false; }
}

// un valor tal cual, sin nada pegado (`destinoDeUnValor`)
const ENVUELVE_UN_VALOR = /^(?:path\.(?:resolve|normalize)|String|str|Path|os\.path\.(?:abspath|realpath|normpath|expanduser)|fs\.realpathSync)$/;
const LEE_UN_ARGUMENTO = /^(?:(?:process|sys)\.)?argv\s*\[[^\][]*\]$/;
const SIN_VALOR = /^(?:null|undefined|None|''|"")$/;
// el renglón sigue abajo (`|| …`, `? …`, `.replace(…)`): lo leído es sólo su primer pedazo
const SIGUE_ABAJO = /^[ \t]*(?:\/\/[^\n]*)?\r?\n[ \t]*(?:\|\||\?\?|&&|[?:+\-*%.[(,]|\/(?![/*])|(?:or|and|if|else)\b)/;
const sigueAbajo = (texto, fin) => SIGUE_ABAJO.test(texto.slice(fin, fin + 400));

// las llamadas conocidas: sólo las que usan los guiones que esta excepción destraba (el parte del dueño,
// scripts/metrics/owner-cost.js, y el guion de lectura del código del caso 2 de T-1937); otra llamada frena como antes.
// Ninguna escribe, borra, mueve ni corre otro programa; las que escriben un archivo (`writeFileSync`) cuentan porque su
// destino lo juzga el lector de destinos. Una llamada nueva se suma con el guion real que la necesita
const PALABRAS_JS = /^(?:if|for|while|switch|catch|function|return|typeof|await|async|super|do|else|in|of|new|delete|void|yield|instanceof)$/;
const GLOBALES_JS = /^(?:require|String|Number|Date|Set|Map|Error|Uint8Array|execFileSync)$/;
const METODOS_JS = new RegExp(`^(?:${[
  'UTC|abs|add|assign|basename|createHash|delete|digest|dirname|endsWith|entries|every|exec|fill|filter|find|flat|flatMap',
  'forEach|freeze|fromEntries|get|getUTCDay|has|homedir|includes|indexOf|isArray|isNaN|join|keys|log|map|match|matchAll',
  'parse|pop|push|readFileSync|readdirSync|reduce|replace|resolve|round|set|slice|some|sort|split|startsWith|statSync|stringify',
  'test|toFixed|toISOString|toString|trim|update|userInfo|values|write|writeFileSync',
].join('|')})$`);
const MODULOS_JS = /^(?:node:)?(?:fs|path|os|crypto|child_process)$/;
const PALABRAS_PY = /^(?:if|elif|while|for|return|not|and|or|in|with|except|lambda|assert|del|yield|is|from|import|as|class|def|raise|await|async|else|print)$/;
const GLOBALES_PY = new RegExp(`^(?:${[
  'len|str|int|float|bool|list|dict|set|tuple|frozenset|sorted|reversed|range|enumerate|zip|map|filter|min|max|sum|any',
  'all|abs|round|repr|isinstance|open|iter|next|format|super|\\w*Error|Exception|Path|PurePath|ArgumentParser|defaultdict',
  'Counter|OrderedDict|namedtuple|datetime|date|timedelta',
].join('|')})$`);
const METODOS_PY = new RegExp(`^(?:${[
  'add_argument|parse_args|parse_known_args|add_mutually_exclusive_group|add_argument_group|ArgumentParser|listdir|join',
  'exists|isdir|isfile|basename|dirname|abspath|realpath|expanduser|normpath|splitext|relpath|getcwd|get|load|loads|dump',
  'dumps|compile|match|search|sub|findall|finditer|fullmatch|group|groups|read|readline|readlines|write|strip|lstrip',
  'rstrip|split|rsplit|splitlines|startswith|endswith|lower|upper|items|keys|values|append|extend|insert|pop',
  'update|sort|count|index|format|encode|decode|exit|isoformat|now|today|strftime|strptime|glob|walk|stat|getsize',
  'getmtime|is_dir|is_file|iterdir|rglob|read_text|read_bytes|resolve|with_suffix|with_name|relative_to|as_posix|hexdigest',
  'sha256|sha1|md5|most_common|setdefault|time|monotonic|fromisoformat|timestamp|total_seconds',
].join('|')})$`);
const MODULOS_PY = /^(?:sys|os|os\.path|json|re|argparse|pathlib|collections|datetime|time|math|itertools|functools|typing|hashlib|glob|string|textwrap|dataclasses|enum|statistics)$/;

// cada carácter de un texto o un comentario queda en blanco, salvo los saltos: las posiciones son las del guion
const blanco = (s) => s.replace(/[^\n]/g, ' ');

/**
 * El código de un guion de node con cada comentario en blanco y cada texto como `"  "` del mismo largo (el código de
 * `${…}` queda, entre `+(` y `)`), o null si algo no se lee: un texto o un comentario sin cerrar, o una plantilla con
 * etiqueta (`` tag`…` ``, salvo `String.raw`).
 */
function codigoJs(t) {
  let out = '';
  const plantillas = [];
  let llaves = 0;
  let i = 0;
  if (t.startsWith('#!')) { i = t.indexOf('\n'); if (i < 0) return blanco(t); out = blanco(t.slice(0, i)); }
  // lo último escrito sin los blancos del final: sólo se mira la cola (los blancos de un texto largo vienen antes de
  // su comilla, y la expresión de un `return` o un `typeof` entra en 40 letras)
  const previo = () => {
    let k = out.length;
    while (k > 0 && /\s/.test(out[k - 1])) k--;
    return out.slice(Math.max(0, k - 40), k);
  };
  // dentro de una plantilla, desde `i`: hasta su cierre o hasta un `${`
  const plantilla = () => {
    let j = i;
    while (j < t.length && t[j] !== '`' && !(t[j] === '$' && t[j + 1] === '{')) j += t[j] === '\\' ? 2 : 1;
    if (j >= t.length) return false;
    out += blanco(t.slice(i, j));
    if (t[j] === '`') { out += '"'; i = j + 1; return true; }
    plantillas.push(llaves);
    out += '+(';
    i = j + 2;
    return true;
  };
  while (i < t.length) {
    const c = t[i];
    const d = t[i + 1];
    if (c === '/' && d === '/') { const f = t.indexOf('\n', i); const fin = f < 0 ? t.length : f; out += blanco(t.slice(i, fin)); i = fin; continue; }
    if (c === '/' && d === '*') { const f = t.indexOf('*/', i + 2); if (f < 0) return null; out += blanco(t.slice(i, f + 2)); i = f + 2; continue; }
    if (c === '"' || c === "'") {
      let j = i + 1;
      // un texto que sigue en el renglón de abajo (`'--out\⏎put'`) no se lee
      while (j < t.length && t[j] !== c && t[j] !== '\n') { if (t[j] === '\\' && /[\r\n]/.test(t[j + 1] || '')) return null; j += t[j] === '\\' ? 2 : 1; }
      if (t[j] !== c) return null;
      out += `"${blanco(t.slice(i + 1, j))}"`;
      i = j + 1;
      continue;
    }
    if (c === '`') {
      const antes = previo();
      if (/[\w$)\]]$/.test(antes) && !/(?:^|[^\w$.])(?:return|typeof|case|in|of|await|yield|else|do)$/.test(antes) && !/String\.raw$/.test(antes)) return null;
      out += '"';
      i += 1;
      if (!plantilla()) return null;
      continue;
    }
    if (c === '}' && plantillas.length && plantillas[plantillas.length - 1] === llaves) {
      plantillas.pop();
      out += ')';
      i += 1;
      if (!plantilla()) return null;
      continue;
    }
    if (c === '/') {
      const antes = previo();
      if (!antes || /[(,=:[!&|?{};+\-*%<>~^]$/.test(antes) || /(?:^|[^\w$.])(?:return|typeof|case|in|of|await|yield|else|do|void|delete)$/.test(antes)) {
        let j = i + 1;
        let clase = false;
        while (j < t.length && t[j] !== '\n' && (clase || t[j] !== '/')) {
          if (t[j] === '\\') j += 1;
          else if (t[j] === '[') clase = true;
          else if (t[j] === ']') clase = false;
          j += 1;
        }
        if (t[j] !== '/') return null;
        j += 1;
        while (/[a-z]/.test(t[j] || '')) j += 1;
        out += `"${blanco(t.slice(i + 1, j - 1))}"`;
        i = j;
        continue;
      }
    }
    if (c === '{') llaves += 1;
    else if (c === '}') llaves -= 1;
    out += c;
    i += 1;
  }
  return plantillas.length || out.length !== t.length ? null : out;
}

/** Lo mismo para python; null si un texto no cierra o una f-string arma algo (`f'{x}'`). */
function codigoPy(t) {
  let out = '';
  let i = 0;
  while (i < t.length) {
    const c = t[i];
    if (c === '#') { const f = t.indexOf('\n', i); const fin = f < 0 ? t.length : f; out += blanco(t.slice(i, fin)); i = fin; continue; }
    if (c === '"' || c === "'") {
      const prefijo = (/(?<![\w])[rRbBuUfF]{1,2}$/.exec(out) || [''])[0];
      const triple = t.slice(i, i + 3) === c.repeat(3);
      const cierre = triple ? c.repeat(3) : c;
      let j = i + cierre.length;
      while (j < t.length && t.slice(j, j + cierre.length) !== cierre && (triple || t[j] !== '\n')) j += t[j] === '\\' ? 2 : 1;
      if (t.slice(j, j + cierre.length) !== cierre) return null;
      if (/f/i.test(prefijo) && /\{(?!\{)/.test(t.slice(i, j).replace(/\{\{/g, ''))) return null;
      out = `${out.slice(0, out.length - prefijo.length)}${' '.repeat(prefijo.length)}"${blanco(t.slice(i + 1, j + cierre.length - 1))}"`;
      i = j + cierre.length;
      continue;
    }
    out += c;
    i += 1;
  }
  return out;
}

/**
 * El cuerpo de la función más cercana que declara `nombre` alrededor de la posición `pos` del código, o el código
 * entero si ninguna lo declara; null si llega como parámetro (lo que le pasan no se lee desde adentro).
 */
function ambitoDe(codigo, pos, nombre) {
  const n = escRe(nombre);
  const abiertas = [];
  for (let i = 0; i < pos; i++) {
    if (codigo[i] === '{') abiertas.push(i);
    else if (codigo[i] === '}') abiertas.pop();
  }
  for (let k = abiertas.length - 1; k >= 0; k--) {
    const desde = abiertas[k];
    const cuerpo = bloqueDesde(codigo, desde);
    if (cuerpo === null) return null;
    const previo = codigo.slice(Math.max(0, desde - 400), desde).replace(/\s+$/, '');
    const cabecera = /\(([^()]*)\)[ \t]*(?:=>[ \t]*)?$/.exec(previo);
    const esFuncion = cabecera && !/\b(?:if|for|while|switch|catch|with)[ \t]*$/.test(previo.slice(0, previo.length - cabecera[0].length));
    if (esFuncion && new RegExp(`(?<![\\w$.])${n}(?![\\w$])`).test(cabecera[1])) return null;
    if (new RegExp(`\\b(?:const|let|var)[ \\t]+(?:[{[][^=;]*)?(?<![\\w$.])${n}(?![\\w$])`).test(cuerpo)) return cuerpo;
  }
  return codigo;
}

/** Los nombres que define el guion: sus funciones, sus clases y los métodos de sus clases. */
function nombresPropios(codigo, python) {
  const re = python
    ? /\b(?:def|class)[ \t]+([A-Za-z_]\w*)/g
    : /\bfunction\*?[ \t]*([A-Za-z_$][\w$]*)|\b(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*=[ \t]*(?:async[ \t]*)?(?:function\b|\([^()]*\)[ \t]*=>|[A-Za-z_$][\w$]*[ \t]*=>)|^[ \t]*(?:async[ \t]+|static[ \t]+)*([A-Za-z_$][\w$]*)[ \t]*\([^()]*\)[ \t]*\{|\bclass[ \t]+([A-Za-z_$][\w$]*)/gm;
  const out = new Set();
  for (const m of codigo.matchAll(re)) out.add(m[1] || m[2] || m[3] || m[4]);
  if (python) return out;
  // `const f = c ? (d ? g : h) : k`: elige entre funciones propias, y es propia
  const eligen = [...codigo.matchAll(/\bconst[ \t]+([A-Za-z_$][\w$]*)[ \t]*=[ \t]*([\w$.\s?:()!]+?)[ \t]*;/g)].filter((m) => m[2].includes('?'));
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    for (const m of eligen) {
      // los valores: lo que sigue a un `?` o a un `:` y no es la condición de otro `?`
      const valores = [...m[2].matchAll(/[?:][\s(]*([^\s?:()]+)(?![^\s?:()])(?![\s)]*\?)/g)].map((v) => v[1]);
      if (valores.length && valores.every((v) => out.has(v))) out.add(m[1]);
    }
  }
  return out;
}

/**
 * ¿Cada llamada del guion es conocida o propia, cada módulo que carga es de la lista y cada git que corre no escribe?
 * Una llamada indirecta (`x[k](…)`, `f()(…)`) no se lee.
 */
function llamadasConocidas(texto, python, archivo = '') {
  const limpio = python ? codigoPy(texto) : codigoJs(texto);
  if (limpio === null) return false;
  // `f?.(x)` y `a?.b` son `f(x)` y `a.b`; en python, un `\` al final sigue en el renglón de abajo
  const codigo = (python ? limpio.replace(/\\\r?\n/g, (s) => ' '.repeat(s.length)) : limpio).replace(/\?\.(?=\s*\()/g, '  ').replace(/\?\./g, ' .');
  if (/[\])]\s*\(/.test(codigo.replace(/\b(?:if|for|while|switch|catch|with|elif|return|in|and|or|not)\s*\(/g, ';('))) return false;
  const propios = nombresPropios(codigo, python);
  const modulos = python ? modulosDePython(codigo) : modulosDeNode(codigo);
  if (!modulos) return false;
  const revisados = python ? new Set() : modulosQueSeLeen(texto, archivo);
  if (!revisados) return false;
  // un nombre del arnés que el guion toma también de otro módulo, o define, no se sabe cuál es
  for (const n of revisados) {
    const veces = [...modulos.declarados].filter((p) => codigo.startsWith(n, p) && !/[\w$]/.test(codigo[p + n.length] || '')).length;
    if (veces !== 1 || propios.has(n)) return false;
    // ni ligado de nuevo: un parámetro (`function run(stateDir)`, `(stateDir) =>`), un `=`, un bucle o un `catch`
    for (const u of codigo.matchAll(new RegExp(`(?<![\\w$.])${escRe(n)}(?![\\w$])`, 'g'))) {
      if (modulos.declarados.has(u.index)) continue;
      const despues = codigo.slice(u.index + n.length, u.index + n.length + 300);
      if (/^\s*=(?![=>])/.test(despues) || /^[^()]*\)\s*(?:=>|\{)/.test(despues) || /^\s*=>/.test(despues)) return false;
      if (/\b(?:const|let|var|catch|function)\s*[^;=]*$/.test(codigo.slice(Math.max(0, u.index - 60), u.index).split(/[;\n]/).pop())) return false;
    }
  }
  for (const n of revisados) propios.add(n);
  const llamado = codigo;
  // `...f(x)` es una llamada sin receptor: los puntos de un `...` no son uno
  for (const m of llamado.matchAll(/((?<!\.\.)\.\s*)?(?<![\w$])([A-Za-z_$][\w$]*)\s*\(/g)) {
    const n = m[2];
    // un nombre tomado de un módulo es lo que se tomó: `{ rmSync: String }` o `{ rmSync: of }` llaman a rmSync, y uno
    // que además el guion define (`class A { rmSync() {} }`) no se sabe cuál es
    const tomado = !m[1] && modulos.get(n);
    if (typeof tomado === 'string' && !revisados.has(n)) {
      // con otro nombre (`{ writeFileSync: w }`) la escritura no se ve donde se buscan los destinos
      if (tomado !== n || propios.has(n) || !(python ? METODOS_PY.test(tomado) || GLOBALES_PY.test(tomado) : GLOBALES_JS.test(tomado) || METODOS_JS.test(tomado))) return false;
      continue;
    }
    if ((python ? PALABRAS_PY : PALABRAS_JS).test(n)) continue;
    // un nombre propio con receptor (`fs.rmSync` junto a un `function rmSync`) es el del receptor, salvo `this`/`self`
    if (propios.has(n) && (!m[1] || /(?:^|[^\w$.])(?:this|self)\s*$/.test(llamado.slice(Math.max(0, m.index - 8), m.index)))) continue;
    if (!(m[1] ? (python ? METODOS_PY : METODOS_JS) : (python ? GLOBALES_PY : GLOBALES_JS)).test(n)) return false;
  }
  // una global que abre, carga o corre algo, también: pasada como valor (`map(open, rutas, ['w'])`) escribe donde los
  // destinos no se buscan
  // (`require.main === module` sólo pregunta)
  const abre = python ? /(?<![\w.])open(?!\s*\()(?!\w)/ : /(?<![\w$.])(?:require(?!\s*\.\s*main\b)|execFileSync|execFile|spawnSync|spawn)(?!\s*\()(?![\w$])/;
  if (abre.test(codigo.replace(python ? /^[ \t]*(?:from|import)\b[^\n]*/gm : /\b(?:const|let|var)\s*\{[^{}]{0,300}\}\s*=\s*require\b/g, ''))) return false;
  // un método que escribe o abre, tomado sin llamarlo (`map(P.write_text, …)`, `require('fs').writeFileSync`)
  if (/\.\s*(?:write\w*|append\w*|open\w*|touch|mkdir\w*|makedirs|unlink\w*|rm\w*|rmdir\w*|rmtree|remove\w*|rename\w*|replace|copy\w*|cp\w*|move|symlink\w*|link\w*|hardlink_to|chmod\w*|chown\w*|truncate\w*|create\w*)(?![\w$])(?!\s*\()/.test(codigo)) return false;
  // un módulo, o una función tomada de él, sólo se usa llamándola: pasada como valor (`forEach(fs.unlinkSync)`) o
  // guardada en otro nombre, lo que hace no se lee
  for (const [n, funcion] of modulos) {
    // lo tomado de la lista del arnés sólo lee: se puede pasar como valor
    if (revisados.has(n)) continue;
    for (const u of codigo.matchAll(new RegExp(`(?<![\\w$.])${escRe(n)}(?![\\w$])`, 'g'))) {
      const resto = codigo.slice(u.index + n.length, u.index + n.length + 300);
      if (modulos.declarados.has(u.index)) continue;
      if (funcion && /^\s*\(/.test(resto)) continue;
      if (funcion && !python) return false;
      const cadena = /^((?:\s*\.\s*[A-Za-z_$][\w$]*)+)(\s*\()?/.exec(resto);
      if (!cadena) return false;
      const partes = cadena[1].split('.').map((x) => x.trim()).filter(Boolean);
      const sueltas = cadena[2] ? partes.slice(0, -1) : partes;
      if (!sueltas.every((x) => (python ? PROPIEDADES_PY : PROPIEDADES_JS).test(x) || /^[A-Z][A-Z0-9_]*$/.test(x) || (python && /^[A-Z]\w*$/.test(x)))) return false;
    }
  }
  if (python) return true;
  if (/^[ \t]*import\b|\bimport\s*\(/m.test(codigo)) return false;
  if (!procesosSoloGit(texto)) return false;
  if (!/(?<![\w$.])(?:execFileSync|execFile|spawnSync|spawn)\s*\(/.test(codigo)) return true;
  return gitQueSoloLee(texto, codigo);
}

// lo que se lee de un módulo sin llamarlo: sus constantes y sus submódulos
const PROPIEDADES_JS = /^(?!)/;
const PROPIEDADES_PY = /^(?:path|sep|altsep|extsep|linesep|pathsep|curdir|pardir|devnull|environ|argv|stdout|stderr|stdin|name|platform|version|version_info|executable|maxsize|datetime|date|time|timedelta|timezone)$/;

/**
 * Los nombres que el guion toma de `require` (`const fs = require('fs')` → fs, un módulo; `const { join } =
 * require('path')` → join, una función), con `declarados`: dónde se nombran al tomarlos. Qué módulo se carga lo mira
 * `modulosQueSeLeen`.
 */
function modulosDeNode(codigo) {
  const out = new Map();
  out.declarados = new Set();
  for (const m of codigo.matchAll(/\b(?:const|let|var)\s+(\{[^{}]{0,300}\}|[A-Za-z_$][\w$]*)\s*=\s*require\s*\(/g)) {
    const ligado = m[1];
    const desde = m.index + m[0].indexOf(ligado);
    if (!ligado.startsWith('{')) { out.set(ligado, false); out.declarados.add(desde); continue; }
    for (const x of ligado.slice(1, -1).matchAll(/[A-Za-z_$][\w$]*/g)) out.declarados.add(desde + 1 + x.index);
    for (const x of ligado.slice(1, -1).split(',')) { const y = x.split(':').pop().trim(); if (y) out.set(y, x.split(':')[0].trim()); }
  }
  return out;
}

/** Lo mismo para python, o null si importa un módulo que no es de la lista. */
function modulosDePython(codigo) {
  const out = new Map();
  out.declarados = new Set();
  let vistos = 0;
  for (const m of codigo.matchAll(/^[ \t]*(?:from[ \t]+([\w.]+)[ \t]+import[ \t]+\(?([\w, \t]+)\)?|import[ \t]+([\w., \t]+))[ \t]*$/gm)) {
    vistos++;
    for (const x of m[0].matchAll(/[A-Za-z_]\w*/g)) out.declarados.add(m.index + x.index);
    if (m[1]) {
      if (!MODULOS_PY.test(m[1])) return null;
      for (const x of m[2].split(',')) {
        const [orig, alias] = x.trim().split(/[ \t]+as[ \t]+/).map((s) => s.trim());
        if (orig) out.set(alias || orig, orig === 'path' ? false : orig);
      }
    } else {
      for (const x of m[3].split(',')) {
        const [mod, alias] = x.trim().split(/[ \t]+as[ \t]+/);
        if (!MODULOS_PY.test(mod.trim())) return null;
        out.set((alias || mod.split('.')[0]).trim(), false);
      }
    }
  }
  // cada `import` del código es uno de los leídos: `import os; import shutil` en un renglón no se lee
  return vistos === (codigo.match(/\bimport\b/g) || []).length ? out : null;
}

// lo que un `-c` de git puede cambiar: sólo cómo se muestra lo leído (`core.pager`, `alias.*` o `core.fsmonitor`
// corren programas)
const CONFIG_QUE_SOLO_MUESTRA = /^(?:core\.quotepath|core\.abbrev|color\.ui|color\.[\w.]+|log\.showSignature|log\.decorate|i18n\.logOutputEncoding|diff\.renames|diff\.noprefix)=[^\n]*$/i;

/**
 * La ruta del módulo que carga `require(expr)`, armada con `path.join`/`path.resolve` desde `__dirname`, textos y
 * nombres que se arman igual (`const LIB = path.join(__dirname, '..', 'lib')`), o null si no se lee.
 */
function rutaDelModulo(expr, texto, dir, hondo = 0) {
  const e = String(expr || '').trim();
  if (hondo > 4) return null;
  if (e === '__dirname') return dir;
  const literal = /^(['"])([^'"\n$`]*)\1$/.exec(e);
  if (literal) return literal[2];
  const nombre = /^[A-Za-z_$][\w$]*$/.test(e) && [...texto.matchAll(new RegExp(`\\bconst[ \\t]+${escRe(e)}[ \\t]*=[ \\t]*([^;\\n]+)`, 'g'))];
  if (nombre) return nombre.length === 1 && require('./bash-gate-words.js').vecesAsignado(texto, e) === 1 ? rutaDelModulo(nombre[0][1], texto, dir, hondo + 1) : null;
  const llamada = /^path\.(join|resolve)[ \t]*\(/.exec(e);
  const args = llamada && e.endsWith(')') && require('./bash-gate-words.js').argumentosDeLlamada(e, llamada[0].length);
  if (!args || !args.length) return null;
  const partes = args.map((a) => rutaDelModulo(a, texto, dir, hondo + 1));
  return partes.every((p) => typeof p === 'string') ? path.resolve(dir, ...partes) : null;
}

// las funciones y los datos del arnés que un guion puede tomar: ninguno escribe ni corre otro programa (lo que usa el
// parte del dueño, `scripts/metrics/owner-cost.js`). Otro módulo del arnés, u otro nombre de estos, no se lee
const DEL_ARNES_QUE_LEEN = new Map([
  ['skills/tycon-pipeline/scripts/lib/state-dir.js', /^stateDir$/],
  ['scripts/lib/session-model.js', /^transcriptIndex$/],
  ['skills/tycon-pipeline/scripts/lib/control-change-prints.js', /^CARPETAS$/],
  ['skills/tycon-pipeline/scripts/lib/topics.js', /^archivosDeControles$/],
  ['skills/tycon-pipeline/scripts/lib/save-ok.js', /^esSensible$/],
]);

/**
 * Los nombres que el guion toma de módulos del arnés de la lista, o null si carga algo que no es de node ni uno de
 * ellos con los mismos bytes que en main (lo revisado, como el freno trata a los guiones de otra copia), o toma de él
 * algo que no está en la lista. Lo que no se resuelve no lo es.
 */
function modulosQueSeLeen(texto, archivo) {
  const W = require('./bash-gate-words.js');
  const dir = path.dirname(String(archivo || ''));
  const memo = { porRuta: new Map() };
  const nombres = new Set();
  for (const m of texto.matchAll(/(?:\b(?:const|let|var)\s+(\{[^{}]{0,300}\}|[A-Za-z_$][\w$]*)\s*=\s*)?\brequire\s*\(/g)) {
    const args = W.argumentosDeLlamada(texto, m.index + m[0].length);
    if (!args || args.length !== 1) return null;
    const lit = /^(['"])([^'"\n]+)\1$/.exec(args[0].trim());
    if (lit && MODULOS_JS.test(lit[2])) continue;
    if (lit && !/^\.{1,2}\//.test(lit[2])) return null;
    const r = archivo ? rutaDelModulo(args[0], texto, dir) : null;
    if (!r || !path.isAbsolute(r)) return null;
    let real;
    try { real = fs.realpathSync.native(fs.existsSync(r) ? r : `${r}.js`); } catch { return null; }
    const conBarras = require('./path-shape.js').slashPath(real);
    const cual = [...DEL_ARNES_QUE_LEEN.keys()].find((rel) => conBarras.endsWith(`/${rel}`));
    if (!cual || (!W.versionadoEnElArbolPropio(real, memo) && !W.igualAMainDelArbolPropio(real, memo))) return null;
    // sólo nombres de la lista, tomados por nombre y con `const` (no se pueden ligar de nuevo): el módulo entero
    // (`const m = require(…)`) no
    if (!m[1] || !m[1].startsWith('{') || !/^const\b/.test(m[0])) return null;
    for (const n of m[1].slice(1, -1).split(',').filter((x) => x.trim())) {
      const [tomado, ...como] = n.split(':').map((x) => x.trim());
      if (!DEL_ARNES_QUE_LEEN.get(cual).test(tomado) || como.length > 1) return null;
      nombres.add(como[0] || tomado);
    }
  }
  return nombres;
}

/** ¿Los otros programas son sólo git, por un nombre que se lee (`{ execFileSync } = require(…)`, `execFileSync('git', …)`)? */
function procesosSoloGit(texto) {
  for (const u of texto.matchAll(/([\w$]{1,80}|\{[^{}]{0,300}\})?\s*=?\s*require\s*\(\s*['"](?:node:)?child_process['"]/g)) {
    const nombres = /^\{([\w$,\s]*)\}$/.exec(u[1] || '');
    if (!nombres) return false;
    for (const n of nombres[1].split(',').map((x) => x.trim()).filter(Boolean)) {
      const veces = (re) => (texto.match(new RegExp(`(?<![\\w$.])${n}\\s*\\(${re}`, 'g')) || []).length;
      if (!/^(?:execFileSync|execFile|spawnSync|spawn)$/.test(n) || veces('') !== veces(`\\s*(['"\`])git\\1\\s*,`)) return false;
    }
  }
  return true;
}

// los subcomandos de git que sólo leen; otro (o uno que no está escrito) no se lee
const GIT_QUE_LEE = /^(?:status|diff|log|show|rev-parse|ls-files|ls-tree|cat-file|rev-list|merge-base|for-each-ref|show-ref|describe|name-rev|shortlog|blame|count-objects|check-ignore|var|cherry)$/;
// las opciones que escriben un archivo o corren otro programa, aun con un subcomando que lee
const GIT_OPCION_QUE_ESCRIBE = /^(?:--output|--upload-pack|--receive-pack|--exec|--open-files-in-pager|--config-env|--ext-diff|--textconv|--filters|--git-dir|--work-tree|--namespace|-O|-o$)/;
const GIT_OPCIONES_RIESGOSAS = ['--output', '--upload-pack', '--receive-pack', '--exec', '--open-files-in-pager', '--config-env', '--ext-diff', '--textconv', '--filters', '--git-dir', '--work-tree', '--namespace'];
// las opciones de git que van antes del subcomando y no cambian qué corre (`-C` y `-c` se miran aparte)
const GIT_GLOBAL_QUE_LEE = /^(?:--no-pager|-P|--no-optional-locks|--literal-pathspecs|--no-replace-objects)$/;

/**
 * Los elementos de la lista `[…]` que abre en `desde` (en el código sin textos), cada uno con su texto en el guion; null
 * si no cierra. Las posiciones del código y del guion son las mismas.
 */
function elementosDeLista(codigo, texto, desde) {
  const out = [];
  let nivel = 0;
  let inicio = desde + 1;
  for (let i = desde; i < codigo.length; i++) {
    const c = codigo[i];
    if (c === '"') { const f = codigo.indexOf('"', i + 1); if (f < 0) return null; i = f; continue; }
    if (c === '[' || c === '(' || c === '{') nivel++;
    else if (c === ']' || c === ')' || c === '}') {
      nivel--;
      if (nivel === 0) { if (codigo.slice(inicio, i).trim()) out.push({ codigo: codigo.slice(inicio, i).trim(), texto: texto.slice(inicio, i).trim() }); return out; }
    } else if (c === ',' && nivel === 1) { out.push({ codigo: codigo.slice(inicio, i).trim(), texto: texto.slice(inicio, i).trim() }); inicio = i + 1; }
  }
  return null;
}

/** El valor de un texto escrito (`'log'`), o null si el elemento no es un texto solo. */
function textoSolo(el) {
  const m = /^(['"])([^'"\n]*)\1$/.exec(el.texto);
  return m && !/\+/.test(el.codigo.slice(1, -1).trim()) ? m[2] : null;
}

/** ¿El elemento puede ser una opción de git que escribe? Un texto o una plantilla que empieza con su nombre. */
function opcionQueEscribe(el) {
  const fijo = textoSolo(el) ?? (/^`([^`$]*)/.exec(el.texto) || [])[1];
  if (fijo === undefined) return false;
  if (el.texto.startsWith('`') && /^-[^=]*$/.test(fijo) && el.texto.slice(1 + fijo.length, 3 + fijo.length) === '${') return true;
  return GIT_OPCION_QUE_ESCRIBE.test(fijo.split('=')[0]);
}

/**
 * ¿Cada git que corre el guion lleva su subcomando escrito y de los que leen, sin opciones que escriben? Se lee la
 * lista de cada llamada (`execFileSync('git', [...])`), y la de cada llamada a una función propia que la arma con
 * `...args` (`function git(repo, args) { return execFileSync('git', ['-C', repo, ...args]); }`).
 */
// el valor de un texto como lo ve node: un `\` y un salto no son nada, y `\o` es `o`
function decodificar(crudo) {
  return String(crudo).replace(/\\\r?\n/g, '')
    .replace(/\\x([0-9a-f]{2})|\\u\{([0-9a-f]+)\}|\\u([0-9a-f]{4})/gi, (s, x, u1, u2) => String.fromCodePoint(parseInt(x || u1 || u2, 16)))
    .replace(/\\([^nrtbfv0-7])/g, '$1');
}

// el nombre (sin `=…`) de una opción de git que escribe, o un pedazo de él (`--out`, que git completa)
function opcionRiesgosa(nombre) {
  return /^-O/.test(nombre) || nombre === '-o'
    || GIT_OPCIONES_RIESGOSAS.some((o) => nombre.startsWith(o) || (nombre.length > 2 && o.startsWith(nombre)));
}

/**
 * Los pedazos de la plantilla que abre en `desde`: `fijos`, lo escrito (uno más que `internos`), `internos`, el código
 * de cada `${…}`, y `fin`, la comilla que la cierra; o null si no cierra.
 */
function partesDePlantilla(texto, desde) {
  const fijos = [];
  const internos = [];
  let pedazo = '';
  for (let i = desde + 1; i < texto.length; i++) {
    const c = texto[i];
    if (c === '\\') { pedazo += c + (texto[i + 1] || ''); i++; continue; }
    if (c === '`') { fijos.push(pedazo); return { fijos, internos, fin: i }; }
    if (c !== '$' || texto[i + 1] !== '{') { pedazo += c; continue; }
    fijos.push(pedazo);
    pedazo = '';
    // lo de adentro, hasta su `}`: las llaves y las plantillas anidadas cuentan
    let nivel = 0;
    let j = i + 2;
    for (; j < texto.length; j++) {
      const d = texto[j];
      if (d === '`') { const otra = partesDePlantilla(texto, j); if (!otra) return null; j = otra.fin; continue; }
      if (d === "'" || d === '"') { const k = texto.indexOf(d, j + 1); if (k < 0) return null; j = k; continue; }
      if (d === '{') nivel++;
      else if (d === '}') { if (nivel === 0) break; nivel--; }
    }
    if (j >= texto.length) return null;
    internos.push(texto.slice(i + 2, j));
    i = j;
  }
  return null;
}

function gitQueSoloLee(texto, codigo) {
  const W = require('./bash-gate-words.js');
  // nada que cambie cómo corre: ni un shell, ni otro entorno (otro PATH es otro git), ni variables de git
  if (/\b(?:shell|env|argv0)\s*:/.test(codigo) || /\bGIT_[A-Z_]+/.test(texto)) return false;
  if (/\bprocess\s*\.\s*env\b(?:\s*\.\s*[\w$]+|\s*\[[^\]]*\])?\s*=(?![=>])|\bObject\s*\.\s*assign\s*\(\s*process\s*\.\s*env\b|\bdelete\s+process\s*\.\s*env\b/.test(codigo)) return false;
  // una expresión regular vuelta texto (`/--output=/.source`) es una opción armada: una con `-` sólo se usa para buscar
  // o partir, directa o guardada en un nombre
  if (/\.\s*source\b/.test(codigo)) return false;
  // el método de un texto (`x.split(/-/)`), y sólo si el guion no tiene uno propio con ese nombre (`const split = …`,
  // `{ split: … }`)
  const propiosDeBusqueda = new Set([...codigo.matchAll(/(?<![\w$.])(split|replace|replaceAll|match|matchAll|search|test|exec)(?![\w$])/g)].map((m) => m[1]));
  const paraBuscar = (antes, despues) => {
    const m = /\.\s*(split|replace|replaceAll|match|matchAll|search)\s*\(\s*$/.exec(antes);
    const t = /^\s*\.\s*(test|exec)\s*\(/.exec(despues);
    return (!!m && !propiosDeBusqueda.has(m[1])) || (!!t && !propiosDeBusqueda.has(t[1]));
  };
  for (const m of codigo.matchAll(/"[^"\n]*"/g)) {
    // con algo que empieza como una opción (`--o`, `-o`, un `-` solo); un rango (`a-z`, `parse-cmd`) no
    if (texto[m.index] !== '/' || !/(?:^|[^\w-])-+(?:[A-Za-z]|$)/.test(decodificar(texto.slice(m.index + 1, m.index + m[0].length - 1)))) continue;
    const antes = codigo.slice(Math.max(0, m.index - 40), m.index);
    const despues = codigo.slice(m.index + m[0].length).replace(/^[a-z]*/, '').slice(0, 40);
    if (paraBuscar(antes, despues)) continue;
    const nombre = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*$/.exec(antes);
    if (!nombre) return false;
    for (const u of codigo.matchAll(new RegExp(`(?<![\\w$.])${escRe(nombre[1])}(?![\\w$])`, 'g'))) {
      if (u.index === m.index - antes.length + nombre.index + nombre[0].indexOf(nombre[1], 5)) continue;
      if (!paraBuscar(codigo.slice(Math.max(0, u.index - 40), u.index), codigo.slice(u.index + nombre[1].length, u.index + nombre[1].length + 40))) return false;
    }
  }
  // una plantilla con `${…}`, entera: cada pedazo escrito y lo de adentro de cada `${…}`
  for (let i = 0; i < texto.length; i++) {
    if (texto[i] !== '`' || codigo[i] !== '"') continue;
    const partes = partesDePlantilla(texto, i);
    if (!partes) return false;
    if (!partes.internos.length) continue;
    for (const [k, fijo] of partes.fijos.entries()) {
      const v = decodificar(fijo);
      if ([...v.matchAll(/-{1,2}[A-Za-z][\w-]*/g)].some((n) => opcionRiesgosa(n[0])) || /\\(?:[1-7]|0[0-7])/.test(fijo)) return false;
      // un nombre de opción pegado a lo que sigue (`--out${x}`, `${p}--${q}`); un `-` suelto entre dos es una fecha
      if (k < partes.internos.length && /(?:^|[^\w])-{1,2}[A-Za-z]?[\w-]*$/.test(v) && !(k > 0 && v === '-')) return false;
    }
    for (const interno of partes.internos) {
      for (const l of interno.matchAll(/(['"`])((?:\\[\s\S]|(?!\1)[^\\])*)\1/g)) if (decodificar(l[2]).includes('-')) return false;
    }
    i = partes.fin;
  }
  // una opción que escribe, o un pedazo de su nombre (`'--out'`), sólo se compara (`k === '--out'`): guardada en una
  // variable o pegada a otra cosa llega a git sin que la lista la vea. Los guiones solos (`'--'`), sólo en una lista
  for (const m of codigo.matchAll(/"[^"\n]*"/g)) {
    const plantilla = texto[m.index] === '`';
    if (texto[m.index] !== "'" && texto[m.index] !== '"' && !plantilla) continue;
    // de una plantilla, lo escrito antes del primer `${`
    const crudo = plantilla ? /^`([^`]*?)(?:\$\{|`)/.exec(texto.slice(m.index))?.[1] ?? '' : texto.slice(m.index + 1, m.index + m[0].length - 1);
    const valor = decodificar(crudo);
    const nombre = valor.split('=')[0];
    const antes = codigo.slice(Math.max(0, m.index - 12), m.index);
    const despues = codigo.slice(m.index + m[0].length, m.index + m[0].length + 12);
    const comparado = /(?:[!=]==?|\bcase)\s*$/.test(antes) || /^\s*(?:[!=]==?|:)/.test(despues);
    const riesgo = opcionRiesgosa(nombre) || /\\(?:[1-7]|0[0-7])/.test(valor);
    if (riesgo && !comparado) return false;
    // salvo para partir o buscar (`mes.split('-')`): eso no arma un texto
    const busca = /\.\s*(?:split|includes|indexOf|lastIndexOf|startsWith|endsWith)\s*\(\s*$/.test(antes) && /^\s*\)/.test(despues);
    if (/^-+$/.test(valor) && !comparado && !busca && !(/[[,]\s*$/.test(antes) && /^\s*[,\]]/.test(despues))) return false;
  }
  // una opción armada fuera de la lista: con `+` (`'--out' + 'put=…'`, `'--' + x`), con una plantilla que le pega algo
  // al nombre (`` `--out${x}` ``) o juntada con `.join`
  for (const m of codigo.matchAll(/"[^"\n]*"/g)) {
    const abre = texto[m.index];
    const fijo = abre === '`' ? /^`([^`$]*)/.exec(texto.slice(m.index))[1] : texto.slice(m.index + 1, m.index + m[0].length - 1);
    if (abre === '`') { if (/^-[\w-]*$/.test(fijo) && texto.startsWith('${', m.index + 1 + fijo.length)) return false; continue; }
    const antes = /\+\s*$/.test(codigo.slice(Math.max(0, m.index - 3), m.index));
    const despues = /^\s*\+/.test(codigo.slice(m.index + m[0].length, m.index + m[0].length + 3));
    if ((/^-{1,2}[A-Za-z][\w-]*(?:=.*)?$/.test(fijo) && (antes || despues)) || (/^-{1,2}$/.test(fijo) && despues)) return false;
  }
  for (const m of codigo.matchAll(/\[[^[\]]*\]\s*\.\s*(?:join|concat|reduce)\s*\(/g)) {
    if (/(?:^|[[,]\s*)['"`]-/.test(texto.slice(m.index, m.index + m[0].length))) return false;
  }
  const lista = (els) => {
    let i = 0;
    while (i < els.length) {
      const t = textoSolo(els[i]);
      if (t === '-C') { i += 2; continue; }
      if (t === '-c') { const v = els[i + 1] && textoSolo(els[i + 1]); if (!v || !CONFIG_QUE_SOLO_MUESTRA.test(v)) return false; i += 2; continue; }
      if (t !== null && GIT_GLOBAL_QUE_LEE.test(t)) { i += 1; continue; }
      break;
    }
    const sub = els[i] && textoSolo(els[i]);
    return !!sub && GIT_QUE_LEE.test(sub) && !els.slice(i + 1).some(opcionQueEscribe);
  };
  for (const m of codigo.matchAll(/(?<![\w$.])(?:execFileSync|execFile|spawnSync|spawn)\s*\(\s*"/g)) {
    const args = W.argumentosDeLlamada(codigo, m.index + m[0].length - 1);
    if (!args || args.length < 2 || !args[1].trim().startsWith('[')) return false;
    const abre = codigo.indexOf('[', m.index + m[0].length);
    const els = elementosDeLista(codigo, texto, abre);
    if (!els) return false;
    const spread = els.findIndex((e) => e.codigo.startsWith('...'));
    if (spread < 0) { if (!lista(els)) return false; continue; }
    // `...args` de una función propia: se lee en cada llamada a ella, con lo que va antes
    const param = /^\.\.\.\s*([A-Za-z_$][\w$]*)$/.exec(els[spread].codigo);
    if (!param || els.slice(spread + 1).some((e) => e.codigo.startsWith('...'))) return false;
    const cabeza = [...codigo.slice(0, m.index).matchAll(/(?:\bfunction[ \t]+([A-Za-z_$][\w$]*)[ \t]*|\b(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*=[ \t]*)\(([^()]*)\)/g)].pop();
    const params = cabeza ? cabeza[3].split(',').map((p) => p.trim().split('=')[0].trim()) : [];
    const pos = params.indexOf(param[1]);
    const nombre = cabeza && (cabeza[1] || cabeza[2]);
    if (pos < 0 || !nombre) return false;
    const declarada = cabeza.index + cabeza[0].indexOf(nombre);
    const usos = [...codigo.matchAll(new RegExp(`(?<![\\w$.])${escRe(nombre)}(?![\\w$])`, 'g'))].filter((u) => u.index !== declarada);
    // la función sólo se llama: pasada como valor, lo que le llega no se lee
    if (!usos.every((u) => /^\s*\(/.test(codigo.slice(u.index + nombre.length)))) return false;
    for (const u of usos) {
      const abreLlamada = codigo.indexOf('(', u.index + nombre.length);
      const suyos = W.argumentosDeLlamada(codigo, abreLlamada + 1);
      if (!suyos || !suyos[pos] || !suyos[pos].trim().startsWith('[')) return false;
      let k = abreLlamada + 1;
      for (let n = 0; n < pos; n++) k = codigo.indexOf(suyos[n], k) + suyos[n].length;
      const otra = elementosDeLista(codigo, texto, codigo.indexOf('[', k));
      if (!otra || !lista([...els.slice(0, spread), ...otra, ...els.slice(spread + 1)])) return false;
    }
  }
  return true;
}

/** Dónde abre el paréntesis que cierra `e` en su último carácter, o -1. */
function abreDelUltimo(e) {
  const pila = [];
  let q = null;
  for (let i = 0; i < e.length; i++) {
    const c = e[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '(' || c === '[' || c === '{') pila.push(i);
    else if (c === ')' || c === ']' || c === '}') { const a = pila.pop(); if (i === e.length - 1 && c === ')') return a ?? -1; }
  }
  return -1;
}

/** El cuerpo entre la llave de `desde` y la que la cierra, o null. */
function bloqueDesde(texto, desde) {
  let nivel = 0;
  let q = null;
  for (let i = desde; i < texto.length; i++) {
    const c = texto[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '{') nivel++;
    else if (c === '}') { nivel -= 1; if (nivel === 0) return texto.slice(desde + 1, i); }
  }
  return null;
}

/**
 * ¿El objeto `receptor` (el `a` de `a.out`) se arma sólo con llaves que se leen? Cada vez que se le da valor es un objeto
 * escrito sin desarmar otro (`...cfg`, `**cfg`), lo que lee argparse, o lo que devuelve una función propia que lo arma
 * así; no se le pega una clave armada (`a[k] =`, `Object.assign(a, …)`) ni se le pasa a otra función.
 */
/** El cuerpo `{…}` de una función con los cuerpos de sus funciones de adentro vacíos: sus `return` no son los de ella. */
function sinFuncionesAdentro(cuerpo) {
  let out = cuerpo;
  for (const m of cuerpo.slice(1).matchAll(/(?:=>|\bfunction\*?[ \t]*[\w$]*[ \t]*\([^()]*\))[ \t]*(?=\{)/g)) {
    const desde = 1 + m.index + m[0].length;
    const b = bloqueDesde(cuerpo, desde);
    if (b === null) return '';
    out = out.slice(0, desde + 1) + ' '.repeat(b.length) + out.slice(desde + 1 + b.length);
  }
  return out;
}

function receptorQueSeLee(texto, receptor, todo = texto, hondo = 0) {
  if (hondo > 4) return false;
  const r = escRe(receptor);
  if (!/^[A-Za-z_$][\w$]*$/.test(receptor)) return false;
  // los parámetros de una función o de una flecha no son pasarle el objeto a nadie
  const sinParametros = texto.replace(/\([^()\n]*\)[ \t]*=>|\b(?:function\*?[ \t]*[\w$]*|def[ \t]+\w+)[ \t]*\([^()\n]*\)|\blambda[^:\n]*:/g, ' ');
  // el objeto sólo se usa por sus campos: guardado en otro nombre (`const b = a`), copiado (`...a`) o por un campo
  // interno (`a.__dict__`) se cambia sin que se lea
  for (const u of sinParametros.matchAll(new RegExp(`(?<![\\w$.])${r}(?![\\w$])`, 'g'))) {
    const antes = sinParametros.slice(Math.max(0, u.index - 12), u.index);
    const despues = sinParametros.slice(u.index + receptor.length, u.index + receptor.length + 40);
    if (/^\s*\.\s*[A-Za-z$]/.test(despues) || /\b(?:const|let|var)\s+$/.test(antes) || /^\s*=(?![=>])/.test(despues)) continue;
    if (/\breturn\s+$/.test(antes) && /^\s*;?\s*(?:\n|$|\})/.test(despues)) continue;
    return false;
  }
  if (new RegExp(`(?<![\\w$.])${r}[ \\t]*\\[(?![ \\t]*['"][^'"\\n]{0,200}['"][ \\t]*\\])[^\\]\\n]{1,200}\\][ \\t]*[-+*/%&|^?]*=(?![=>])|\\b(?:Object\\.assign|setattr|vars)\\([ \\t]*${r}(?![\\w$])|[(,][ \\t]*${r}[ \\t]*[,)]`).test(sinParametros)) return false;
  const valores = [...texto.matchAll(new RegExp(`(?<![\\w$.])${r}[ \\t]*=(?![=>])[ \\t]*`, 'g'))];
  if (!valores.length) return false;
  return valores.every((m) => {
    const desde = m.index + m[0].length;
    // un objeto escrito entero: sin copiar otro (`...`, `**`) ni claves calculadas (`['o' + 'ut']: …`)
    if (texto[desde] === '{') { const b = bloqueDesde(texto, desde); return b !== null && !/\.\.\.|\*\*|(?:^|[{,])\s*\[/.test(b); }
    if (/^[\w$.]+\.parse_(?:known_)?args\(\)/.test(texto.slice(desde, desde + 200))) return true;
    const f = /^([A-Za-z_$][\w$]*)[ \t]*\(/.exec(texto.slice(desde, desde + 200));
    const def = f && [...todo.matchAll(new RegExp(`\\bfunction[ \\t]+${f[1]}[ \\t]*\\(`, 'g'))];
    if (!def || def.length !== 1) return false;
    // el cierre de sus parámetros, que pueden traer paréntesis (`hoy = new Date().toISOString()`)
    let j = def[0].index + def[0][0].length;
    for (let nivel = 1; j < todo.length && nivel > 0; j++) nivel += todo[j] === '(' ? 1 : todo[j] === ')' ? -1 : 0;
    while (/\s/.test(todo[j] || '')) j++;
    if (todo[j] !== '{') return false;
    const cuerpo = bloqueDesde(todo, j);
    const vueltas = cuerpo === null ? [] : [...sinFuncionesAdentro(cuerpo).matchAll(/\breturn[ \t]+([^;\n]*)/g)].map((v) => v[1].trim());
    return vueltas.length > 0 && vueltas.every((v) => /^[A-Za-z_$][\w$]*$/.test(v) && receptorQueSeLee(cuerpo, v, todo, hondo + 1));
  });
}

/**
 * ¿El objeto de `expr` (`a` en `a.out`) se arma con llaves que se leen, en cada función donde aparece `expr`? Cada uso
 * se mira en la función que declara su objeto: un `a` de otra función es otro objeto.
 */
function objetoQueSeLee(texto, expr, receptor) {
  const r = escRe(receptor);
  const python = /^\s*(?:import|from|def)\b/m.test(texto) && !/\b(?:const|let|var|function)\b/.test(texto);
  if (python) {
    // el nombre que llega de otro lado (un bucle, un parámetro, un `as`) es otro objeto: no se lee
    const otro = new RegExp(`\\bfor\\b[^\\n:]*(?<![\\w.])${r}(?!\\w)[^\\n:]*\\bin\\b|\\blambda\\b[^:\\n]*(?<![\\w.])${r}(?!\\w)|\\bdef[ \\t]+\\w+[ \\t]*\\([^)]*(?<![\\w.])${r}(?!\\w)|\\bas[ \\t]+${r}\\b`);
    return !otro.test(codigoPy(texto) ?? texto) && receptorQueSeLee(texto, receptor);
  }
  const codigo = codigoJs(texto);
  if (codigo === null) return false;
  const usos = [...codigo.matchAll(new RegExp(`(?<![\\w$.])${escRe(expr)}(?![\\w$])`, 'g'))];
  if (!usos.length) return receptorQueSeLee(codigo, receptor);
  const nombrado = new RegExp(`(?<![\\w$.])${r}(?![\\w$])`);
  // hasta dónde llega el cuerpo que empieza en `desde`: un bloque con llaves, o una expresión hasta `,` `;` o el cierre
  const alcance = (desde) => {
    let hasta = desde;
    while (/\s/.test(codigo[hasta] || '')) hasta++;
    if (codigo[hasta] === '{') { const b = bloqueDesde(codigo, hasta); return b === null ? codigo.length : hasta + b.length + 2; }
    for (let nivel = 0; hasta < codigo.length; hasta++) {
      const c = codigo[hasta];
      if ('([{'.includes(c)) nivel++;
      else if (')]}'.includes(c)) { if (nivel === 0) break; nivel--; } else if (nivel === 0 && (c === ',' || c === ';')) break;
    }
    return hasta;
  };
  const adentro = (desde) => { const hasta = alcance(desde); return usos.some((u) => u.index >= desde && u.index < hasta); };
  // el nombre ligado por un bucle (`for (const a of …)`) o un `catch (a)` es otro objeto dentro de su cuerpo
  for (const f of codigo.matchAll(/\b(for|catch)\s*(?:await\s*)?\(/g)) {
    const abre = f.index + f[0].length - 1;
    let cierra = abre + 1;
    for (let nivel = 0; cierra < codigo.length; cierra++) {
      if (codigo[cierra] === '(') nivel++;
      else if (codigo[cierra] === ')') { if (nivel === 0) break; nivel--; }
    }
    const cabecera = codigo.slice(abre + 1, cierra);
    const liga = f[1] === 'catch' ? cabecera : /^\s*(?:const|let|var)\b([^;]*?)(?:\bof\b|\bin\b|=|;|$)/.exec(cabecera)?.[1] ?? '';
    if (nombrado.test(liga) && (adentro(cierra + 1) || usos.some((u) => u.index > abre && u.index < cierra))) return false;
  }
  // dentro de una flecha que recibe el nombre (`a => …`, `(a) => …`, con llaves o sin ellas) es otro objeto
  for (const f of codigo.matchAll(/(?:\(([^()]*)\)|(?<![\w$.])([A-Za-z_$][\w$]*))\s*=>\s*/g)) {
    if (nombrado.test(f[1] ?? f[2]) && adentro(f.index + f[0].length)) return false;
  }
  return usos.every((u) => {
    const ambito = ambitoDe(codigo, u.index, receptor);
    return ambito !== null && receptorQueSeLee(ambito, receptor, codigo);
  });
}

/**
 * Los lados derechos de lo que se le asigna a `nombre`, o null si una forma no se lee (`+=`, un parámetro, un bucle).
 * `miembro`: es una propiedad (`a.out`), con `x.out =`, la clave `out:` y la opción `--out` de argparse; su objeto
 * `receptor` se tiene que armar con llaves que se leen (`receptorQueSeLee`).
 */
function asignaciones(texto, nombre, miembro, receptor = '') {
  const W = require('./bash-gate-words.js');
  const n = escRe(nombre);
  const out = [];
  for (const m of texto.matchAll(new RegExp(`${miembro ? '(?<=\\.)' : '(?<![\\w$.])'}${n}[ \\t]*([-+*/%&|^:?]+)?=(?![=>])[ \\t]*([^;\\n]*)`, 'g'))) {
    if (m[1] || sigueAbajo(texto, m.index + m[0].length)) return null;
    out.push(m[2]);
  }
  if (miembro) {
    for (const m of texto.matchAll(new RegExp(`\\[[ \\t]*(['"])${n}\\1[ \\t]*\\][ \\t]*([-+*/%&|^:?]+)?=(?![=>])[ \\t]*([^;\\n]*)`, 'g'))) {
      if (m[2] || sigueAbajo(texto, m.index + m[0].length)) return null;
      out.push(m[3]);
    }
    for (const m of texto.matchAll(new RegExp(`(?<![\\w$.])(['"]?)${n}\\1[ \\t]*:(?!:)[ \\t]*([^,}\\n]*)`, 'g'))) {
      if (sigueAbajo(texto, m.index + m[0].length)) return null;
      out.push(m[2]);
    }
    // `{ out }` le da a la propiedad la variable del mismo nombre
    if (new RegExp(`[{,][ \\t]*${n}[ \\t]*[,}]`).test(texto)) out.push(nombre);
    // la opción de argparse es el argumento tal cual, salvo que traiga un valor propio o lo transforme
    const opcion = new RegExp(`^(['"])--?${n.replace(/_/g, '[-_]')}\\1$`);
    for (const m of texto.matchAll(/\b(add_argument|set_defaults)[ \t]*\(/g)) {
      const args = W.argumentosDeLlamada(texto, m.index + m[0].length);
      if (!args) return null;
      if (m[1] === 'set_defaults' ? args.some((x) => new RegExp(`^${n}[ \\t]*=`).test(x)) : false) return null;
      if (m[1] !== 'add_argument' || !args.some((x) => opcion.test(x.trim()) || new RegExp(`^dest[ \\t]*=[ \\t]*(['"])${n}\\1$`).test(x.trim()))) continue;
      if (args.some((x) => /^(?:default|const)[ \t]*=(?![ \t]*None$)|^type[ \t]*=(?![ \t]*(?:str|Path)$)|^action[ \t]*=/.test(x.trim()))) return null;
      out.push('argv[0]');
    }
    return out;
  }
  // con otra forma de darle valor (un parámetro, un bucle, un desempaquetado), sólo si es el de los argumentos
  const desdeArgv = [...texto.matchAll(/(?:\[([\w$,\s]+)\]|(?:^|;)\s*([\w,\s]+?))\s*=\s*(?:process\.argv\.slice\(\d+\)|sys\.argv\[\d+:\])/gm)]
    .filter((d) => String(d[1] || d[2]).split(',').map((x) => x.trim()).includes(nombre)).length;
  if (W.vecesAsignado(texto, nombre) !== out.length + desdeArgv) return null;
  // con topes: un renglón larguísimo no se recorre de nuevo desde cada comienzo
  if (new RegExp(`(?:function[ \\t]*[\\w$]*|def[ \\t]+\\w+|lambda)[ \\t]*\\(?[^)\\n:]{0,300}(?<![\\w$])${n}(?![\\w$])[^)\\n:]{0,300}[):]|(?<![\\w$.])${n}[ \\t]*=>|\\([^()\\n]{0,300}(?<![\\w$])${n}(?![\\w$])[^()\\n]{0,300}\\)[ \\t]*=>|\\bas[ \\t]+${n}(?![\\w$])|\\bfor[ \\t]+[^\\n]{0,300}(?<![\\w$])${n}(?![\\w$])[^\\n]{0,300}\\bin\\b`).test(texto)) return null;
  for (let k = 0; k < desdeArgv; k++) out.push('argv[0]');
  return out;
}

/** Lo que devuelve la función propia `nombre()` sin argumentos (cada `return`), con su cuerpo; null si no se lee. */
function loQueDevuelve(texto, nombre) {
  const n = escRe(nombre);
  const defs = [...texto.matchAll(new RegExp(`(?:(?:const|let|var)[ \\t]+${n}[ \\t]*=[ \\t]*(?:async[ \\t]*)?\\([ \\t]*\\)[ \\t]*=>|function[ \\t]+${n}[ \\t]*\\([ \\t]*\\))[ \\t]*`, 'g'))];
  if (defs.length !== 1) return null;
  const desde = defs[0].index + defs[0][0].length;
  if (texto[desde] !== '{') {
    const uno = texto.slice(desde).split(/[;\n]/)[0];
    return sigueAbajo(texto, desde + uno.length) ? null : { cuerpo: texto, devuelve: [uno] };
  }
  const cuerpo = bloqueDesde(texto, desde);
  if (cuerpo === null) return null;
  const vueltas = [...cuerpo.matchAll(/\breturn[ \t]+([^;\n]+)/g)];
  if (vueltas.some((m) => sigueAbajo(cuerpo, m.index + m[0].length))) return null;
  const devuelve = vueltas.map((m) => m[1]);
  return devuelve.length ? { cuerpo, devuelve } : null;
}

/**
 * ¿El destino `expr` es un valor tal cual, sin nada pegado? Un argumento, un envoltorio de un solo valor
 * (`path.resolve(x)`), un cambio de extensión (`out.replace(/\.json$/, '-git.txt')`), lo que devuelve una función propia
 * sin argumentos, o un nombre al que cada asignación le da uno de ésos. Lo visto se recuerda con su texto y su objeto.
 */
function destinoDeUnValor(expr, texto, vistos = new Set(), hondo = 0) {
  if (hondo > 40) return false;
  let e = String(expr || '').trim().replace(/[;,]$/, '').trim();
  while (e.startsWith('(') && abreDelUltimo(e) === 0) e = e.slice(1, -1).trim();
  if (LEE_UN_ARGUMENTO.test(e) || SIN_VALOR.test(e)) return true;
  if (vistos.size > 24) return false;
  const abre = e.endsWith(')') ? abreDelUltimo(e) : -1;
  if (abre > 0) {
    const llamada = e.slice(0, abre).trim();
    const args = require('./bash-gate-words.js').argumentosDeLlamada(e, abre + 1);
    if (!args) return false;
    const metodo = /^([\s\S]+)\.(replace|replaceAll|trim|strip|toString)$/.exec(llamada);
    if (metodo && /^(?:trim|strip|toString)$/.test(metodo[2]) && !args.length) return destinoDeUnValor(metodo[1], texto, vistos, hondo + 1);
    if (metodo && /^replace/.test(metodo[2]) && args.length === 2 && /^\/\\\.\w+\$\/[a-z]*$/.test(args[0])
      && /^(['"])[^\\/$'"\n]+\1$/.test(args[1])) return destinoDeUnValor(metodo[1], texto, vistos, hondo + 1);
    if (ENVUELVE_UN_VALOR.test(llamada) && args.length === 1) return destinoDeUnValor(args[0], texto, vistos, hondo + 1);
    if (/^[A-Za-z_$][\w$]*$/.test(llamada) && !args.length && !vistos.has(`${llamada}()\0${texto}`)) {
      vistos.add(`${llamada}()\0${texto}`);
      const f = loQueDevuelve(texto, llamada);
      return Boolean(f) && f.devuelve.every((d) => destinoDeUnValor(d, f.cuerpo, vistos, hondo + 1));
    }
    return false;
  }
  const ref = /^[A-Za-z_$][\w$]*((?:\.[A-Za-z_$][\w$]*|\[[ \t]*(['"])[\w$-]+\2[ \t]*\])*)$/.exec(e);
  if (!ref) return false;
  const miembro = Boolean(ref[1]);
  const nombre = miembro ? /([\w$-]+)['"]?[ \t]*\]?$/.exec(ref[1])[1] : e;
  const receptor = miembro ? e.slice(0, e.length - /(?:\.[A-Za-z_$][\w$]*|\[[ \t]*(['"])[\w$-]+\1[ \t]*\])$/.exec(e)[0].length) : '';
  const clave = `${receptor}.${nombre}\0${texto}`;
  if (vistos.has(clave)) return true;
  vistos.add(clave);
  if (miembro && !objetoQueSeLee(texto, e, receptor)) return false;
  const lados = asignaciones(texto, nombre, miembro, receptor);
  return Boolean(lados) && lados.length > 0 && lados.every((l) => destinoDeUnValor(l, texto, vistos, hondo + 1));
}

/**
 * ¿El guion `g` (de `guionesEnArchivo`) escribe sólo en valores tal cual? Entonces una carpeta con algo adentro entre
 * sus argumentos no es un destino: un archivo no se escribe justo ahí.
 */
/**
 * ¿Lo que el guion lee como argumento (`argv[…]`) es lo que trae el comando? Un `argv` propio (`const argv = [x]`),
 * uno pisado (`process.argv[3] = …`, `argv.push(…)`) o el de una función que recibe otra cosa no lo es.
 */
function argvSinTocar(texto, python) {
  const codigo = python ? codigoPy(texto) : codigoJs(texto);
  if (codigo === null) return false;
  const de = python ? '(?:sys\\s*\\.\\s*)?' : '(?:process\\s*\\.\\s*)?';
  const muta = 'push|pop|shift|unshift|splice|fill|copyWithin|sort|reverse|append|insert|extend|remove|clear';
  if (new RegExp(`(?<![\\w$.])${de}argv\\s*\\.\\s*(?:${muta})\\s*\\(|\\bObject\\s*\\.\\s*assign\\s*\\(\\s*${de}argv\\b`).test(codigo)) return false;
  // cada valor que se le da a un `argv`: sólo el del proceso, entero o sin sus primeros
  const propio = python ? /^\s*sys\s*\.\s*argv\s*(?:\[\s*\d*\s*:\s*\]\s*)?$/ : /^\s*process\s*\.\s*argv\s*(?:\.\s*slice\s*\(\s*\d+\s*\)\s*)?$/;
  for (const m of codigo.matchAll(new RegExp(`(?<![\\w$.])${de}argv\\s*(?:\\[[^\\]\\n]*\\]\\s*)?(?:[-+*/%&|^]|\\*\\*|<<|>>>?|\\?\\?|\\|\\||&&)?=(?![=>])([^;\\n]*)`, 'g'))) {
    if (!/\[|[-+*/%&|^?<>]=$/.test(m[0].slice(0, m[0].length - m[1].length).trim()) && propio.test(m[1]) && !/(?:process|sys)\s*\.\s*argv\s*=/.test(m[0])) continue;
    return false;
  }
  if (/\{[^{}]*\bargv\b[^{}]*\}\s*=\s*(?!process\b)/.test(codigo) || /\[[^\][]*\bargv\b[^\][]*\]\s*=(?![=>])/.test(codigo)) return false;
  // una función que recibe `argv`: cada llamada le pasa el del proceso (o su propio `argv`), y no se pasa como valor
  // salvo para exportarla
  const cabeceras = python ? /\bdef[ \t]+(\w+)[ \t]*\(([^)]*)\)/g : /\bfunction\*?[ \t]*([\w$]*)[ \t]*\(([^)]*)\)|(?:\(([^()]*)\)|(?<![\w$.])(argv))\s*=>/g;
  const exportado = python ? '' : (/\bmodule\s*\.\s*exports\s*=\s*\{[^{}]*\}/.exec(codigo) || [''])[0];
  const funciones = new Set();
  const parametros = new Set();
  for (const h of codigo.matchAll(cabeceras)) {
    const params = String(h[2] ?? h[3] ?? h[4] ?? '').split(',').map((p) => p.trim().split(/[\s=:]/)[0]);
    const pos = params.indexOf('argv');
    if (pos < 0) continue;
    if (!h[1]) return false;
    funciones.add(h[1]);
    const abreCabecera = h[0].indexOf('(');
    parametros.add(h.index + abreCabecera + /(?<![\w$])argv(?![\w$])/.exec(h[0].slice(abreCabecera)).index);
    for (const u of codigo.matchAll(new RegExp(`(?<![\\w$.])${escRe(h[1])}(?![\\w$])`, 'g'))) {
      if (u.index === h.index + h[0].indexOf(h[1], h[0].search(/\s/))) continue;
      const abre = /^\s*\(/.exec(codigo.slice(u.index + h[1].length));
      if (!abre) { if (exportado && codigo.indexOf(exportado) <= u.index && u.index < codigo.indexOf(exportado) + exportado.length) continue; return false; }
      const args = require('./bash-gate-words.js').argumentosDeLlamada(codigo, u.index + h[1].length + abre[0].length);
      if (!args || !args[pos] || !(propio.test(args[pos]) || args[pos].trim() === 'argv')) return false;
    }
  }
  // cada `argv` suelto se lee (`argv[…]`, `argv.length`), se le da el valor de arriba, es el parámetro de una de esas
  // funciones o se le pasa a una. Otra forma de darle valor (`for (const argv of …)`, `catch (argv)`, un método,
  // `lambda argv:`) no se lee
  for (const u of codigo.matchAll(/(?<![\w$.])argv(?![\w$])/g)) {
    const antes = codigo.slice(Math.max(0, u.index - 60), u.index);
    const despues = codigo.slice(u.index + 4, u.index + 44);
    if (parametros.has(u.index) || /^\s*[[.]/.test(despues) || /^\s*=(?![=>])/.test(despues)) continue;
    if (python && /\bfrom[ \t]+sys[ \t]+import[ \t]+[\w, \t]*$/.test(antes)) continue;
    const llamada = /([A-Za-z_$][\w$]*)\s*\(\s*$/.exec(antes);
    if (llamada && funciones.has(llamada[1]) && /^\s*[,)]/.test(despues)) continue;
    return false;
  }
  return true;
}

function guionEscribeSoloValores(g) {
  const texto = String((g && g.texto) || '');
  const programa = path.basename(String((g && g.interprete) || '')).toLowerCase();
  const ext = path.extname(String((g && g.archivo) || '')).toLowerCase();
  const python = /^python[\d.]*(?:\.exe)?$/.test(programa) || (!programa && ext === '.py');
  // sólo node: ninguno de los guiones que esta excepción destraba es de python, que frena como antes
  if (!texto || python || (!/^node(?:\.exe)?$/.test(programa) && !(!programa && /^\.[cm]?js$/.test(ext)))) return false;
  // abrir un archivo con otra forma (`readFileSync(p, { flag: 'w+' })`) escribe donde los destinos no se buscan
  // `flag` en cualquier lado, y un `readFileSync` cuyo segundo argumento no es una codificación escrita (`'utf8'`)
  if (/flag/i.test(texto)) return false;
  // se busca en el código sin comentarios y con `?.(` como `(`, como lo lee `llamadasConocidas`; las posiciones son
  // las del guion
  const W = require('./bash-gate-words.js');
  const limpio = codigoJs(texto);
  if (limpio === null) return false;
  const leido = limpio.replace(/\?\.(?=\s*\()/g, '  ');
  if (/\breadFileSync\b(?!\s*\()/.test(leido)) return false;
  for (const m of leido.matchAll(/\breadFileSync\s*\(/g)) {
    const args = W.argumentosDeLlamada(texto, m.index + m[0].length);
    // (un `...` puede traer el segundo argumento escondido)
    if (!args || args.some((x) => String(x).includes('...')) || (args.length > 1 && !/^(['"])[\w-]+\1$/.test(String(args[1]).trim()))) return false;
  }
  if (!llamadasConocidas(texto, python, g.archivo) || !argvSinTocar(texto, python)) return false;
  // con git, una opción del comando que el guion no conoce (`--output=<raíz>/x`) le puede llegar a git: cada argumento
  // con `-` es una opción que el guion compara (`k === '--repo'`)
  if (!python && /(?<![\w$.])(?:execFileSync|execFile|spawnSync|spawn)\s*\(/.test(texto)) {
    const conocidas = new Set([...texto.matchAll(/(?:[!=]==?|\bcase)\s*(['"])(-[^'"\n]*)\1|(['"])(-[^'"\n]*)\3\s*[!=]==?/g)].map((m) => m[2] || m[4]));
    // igual a una opción comparada, entera (`--output=<raíz>/x` no es `--output`). Una que trae su valor pegado y git
    // la lee como opción que escribe (`--outp=…`, `-pO…`) frena aunque el guion la compare. Suelta (`--out`), su valor
    // es el argumento de al lado, que ya cuenta como destino
    const riesgosa = (a) => /^-[^-]*[oO]./.test(a) || (a.includes('=') && opcionRiesgosa(a.split('=')[0]));
    if ((g.argv || []).map(String).some((a) => a.startsWith('-') && (!conocidas.has(a) || riesgosa(a)))) return false;
    // ni escondida adentro de otro argumento (`x--output=…`, que el guion puede recortar antes de pasársela a git)
    // (desde cada guion: en `mi-repo--output=…` la opción empieza en el segundo)
    const escondida = (a) => {
      for (let i = 1; i < a.length; i++) if (a[i] === '-' && opcionRiesgosa(a.slice(i).split(/[^\w-]/)[0])) return true;
      return false;
    };
    if ((g.argv || []).map(String).some(escondida)) return false;
  }
  // cada destino que no está entero en el texto, también el que termina en un nombre conocido (`path.join(repo, …, 'x.json')`)
  const sinSaber = require('./bash-gate-targets.js').destinosArmados('', [{ script: texto, argv: g.argv || [] }])
    .filter((a) => !a.literal && !a.literales);
  // cada destino distinto se mira una vez: mil escrituras a `a.out` son un solo destino
  return sinSaber.length > 0 && [...new Set(sinSaber.map((a) => a.expr))].every((e) => destinoDeUnValor(e, texto));
}

module.exports = { carpetaConAlgo, destinoDeUnValor, guionEscribeSoloValores, llamadasConocidas, codigoJs, codigoPy };
