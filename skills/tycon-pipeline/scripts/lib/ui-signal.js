#!/usr/bin/env node
/**
 * ui-signal.js — ¿la story toca pantalla? Fuente ÚNICA del detector.
 *
 * Lo consumen cuatro controles del cierre, que no copian la lógica: `marker.js` (`markerStoryIsUi`:
 * `mark-dod-runtime-checked`, `set-check dod`, `complete-step prepare-commit` y la guía del tester), `qa-guide.js`
 * (`isUiStory`), `on-pre-commit.js` (`storyIsUiStory`) y `lib/atdd-commit-gate.js` (`storyIsHandOperable`).
 * Copiado en cada control, con carpetas de un producto escritas en duro, se desincroniza; por eso vive acá.
 * `screenScope` responde la otra pregunta de los mismos controles: si la pantalla es sólo de una tanda bloqueada,
 * la prueba de navegador y la revisión de la pantalla no se piden en esta corrida (la guía de backend, sí).
 *
 * Las cinco reglas. La primera que da sí, decide:
 *
 *   1. EXTENSIÓN de pantalla (.tsx / .jsx / .vue / .svelte) en un item de lista del frontmatter, o en cualquier
 *      entrada de una lista de archivos (entre corchetes, como `path:` de un item que es un mapa, en un bloque `|`).
 *   2. RUTA del frente (`front-end`/`frontend`, `src/app/`, `src/components/`) o NOMBRE DECLARADO por el repo
 *      (`.tycon/advisors.yaml → evidence.fe_paths`) en una LISTA DE ARCHIVOS: cualquier llave que empiece con
 *      `files` (files, files_to_create, files_to_modify, files_to_reference, files_to_delete, files-to-*, filesTo*…),
 *      sin distinguir mayúsculas, anidada o no. Cuenta lo que la entrada NOMBRA como ubicación (el prefijo
 *      «(Repo/Carpeta)», sus rutas, y la llave que la agrupa: `frontend:` → rutas); la prosa pegada a la ruta o en
 *      una sub-llave (`why:`, `description:`) no. Un `#` entre comillas es texto, no comentario.
 *      Una entrada cuyas rutas son TODAS documentos (.md/.txt, con ancla o número de línea) no cuenta por su ruta
 *      (un documento no es pantalla), salvo bajo src/app|pages|content/, donde un
 *      documento puede ser una página. `.mdx` cuenta siempre: es una página en los sitios que lo usan.
 *      Tampoco cuenta por su ruta una entrada cuyos archivos no pueden ser pantalla: un script por su extensión
 *      (.sh, .ps1, .bat, .cmd, .py, .yml) o un archivo de una carpeta de scripts o de CI (`scripts/`, `pipelines/`,
 *      `.github/`) o del propio arnés, en cualquier nivel (`.advisors/`, `.tycon/`, `.engram/`), ni lo que nunca dibuja nada:
 *      tipos (`.d.ts`) y `tsconfig*.json` fuera de las carpetas de la aplicación, y `*.config.js|ts` fuera de `src/` y
 *      `app/` (`package.json` sí cuenta: una librería puede cambiar lo que se ve). El gate de un repo que se llama `FrontEnd` no es una pantalla; un `.ts` de ese repo sí.
 *   3. RUTA o NOMBRE DECLARADO en un CAMPO ESTRUCTURADO (`repo`, `repos`, `target_repo`, `target_repos`, `tags`,
 *      `stack`, `layer`, `component`, `area`: valor suelto, entre corchetes o en bloque) o en cualquier cosa que
 *      cuelgue de `pipelines:` o `tandas:` (el nombre de la tanda incluido), sin distinguir mayúsculas. Una nota
 *      de la tanda que dice «el frontend es otra story» también marca: queda del lado seguro, a propósito.
 *   4. PROSA (`title`, `driver`, resúmenes, comentarios, todo lo demás): cuenta SÓLO si la story no declara
 *      archivos a tocar, y sin las rutas HTTP (`GET /…`, `/api/…`, URLs). «Declara archivos a tocar» =
 *      `files`, `files_to_create` o `files_to_modify` con al menos una entrada con forma de ruta: `TBD`, `null`,
 *      `~`, `[]` o sólo una lista de lectura no cuentan. Con archivos declarados, mandan las listas.
 *   5. ESCENARIOS de prueba de navegador en el cuerpo del spec: `tests/e2e/`, «Playwright E2E», o un id `E2E-n` como
 *      id `E2E-n` que encabeza una línea (sola, tras una viñeta o tras «Escenario») o es fila de una tabla bajo un título
 *      de pruebas (o fuera de todo título). Un `E2E-n` citado a mitad de una frase, en el frontmatter o en una tabla
 *      bajo otro título (dependencias, trazabilidad) puede ser de otra story, y no cuenta.
 *      Se mira SÓLO el cuerpo, en todos los que llaman (si pasan la story entera, el encabezado se saca): una prueba de
 *      navegador que ya existe, listada en `files_to_modify` de una story de backend, no la vuelve de pantalla. Esa baja
 *      tampoco es muda (`dropReason: 'navegador'`). Una que la story CREA (`files_to_create`, bajo una carpeta `e2e/`)
 *      sí cuenta, como lista: es un escenario suyo. Medido sobre 1.653 stories: las 58 que crean una ya contaban por
 *      otra señal, y mirar sólo el cuerpo cambia una sola, la de backend que modificaba una prueba existente.
 *
 * Por qué la prosa queda de respaldo: una story de backend con sólo `.cs` en sus listas y una ruta HTTP
 * terminada en `/frontend` en el `driver` quedaría como de pantalla, y la guía del tester la bloquearía sin
 * salida. Medido sobre el corpus: leer sólo las dos llaves `files_to_*` dejaría afuera 24 que SÍ tocan pantalla (sin
 * listas, su única señal es el título); estas cinco reglas cambian 11, y una story de backend con prosa dentro
 * de su lista deja de contar.
 *
 * Dirección de falla: este detector ENDURECE controles (exige pruebas de navegador, rechaza
 * `set-check dod --manual`, pide la guía del tester). Sobre-detectar molesta; sub-detectar deja pasar una
 * pantalla sin correr sus pruebas. Por eso la señal genérica es AMPLIA, lo declarado se suma y nunca resta, y los
 * nombres declarados se toman en unión entre lo commiteado y la carpeta (modo freno).
 * Riesgo aceptado de la regla 4: a una story de pantalla que sólo se detecta por su título, agregarle una lista
 * con archivos de backend la saca del detector. Esa baja nunca es muda: `uiSignalDetail` la marca
 * (`proseDropped`) y los controles la dicen en una línea con `proseDropNotice`.
 */

const { parseEvidenceConfig, discoverRepoRoot } = require('./evidence-config.js');

const UI_FM_FILES_RE = /^\s*-\s*["']?[^"'\n]*\.(tsx|jsx|vue|svelte)\b/mi;
const UI_FM_PATHS_RE = /front-?end|src\/app\/|src\/components\//i;
const UI_BODY_RE = /tests\/e2e\/|Playwright E2E/;
// Un id de escenario de navegador (`E2E-3`, `E2E1`) cuenta cuando la story lo declara: encabezando una línea (sola, tras
// una viñeta o tras «Escenario») o como fila de una tabla de pruebas. Citado a mitad de una frase, en el frontmatter o en
// una tabla bajo otro título (dependencias, trazabilidad) puede ser de otra story.
const UI_BODY_LINE_RE = /^[ \t]*(?:[-*][ \t]+)?(?:\*\*)?(?:escenario[ \t]+)?`?E2E-?\d/im;
const UI_BODY_ROW_RE = /^[ \t]*\|[ \t]*`?E2E-?\d/m;
const TESTS_HEADING_RE = /^#{2,6}[^\n]*\btests?\b/i;
// Lo que queda bajo un título de pruebas, más lo que no está bajo ningún título: una tabla bajo otro título
// (dependencias, trazabilidad) no declara escenarios de la story.
function testSections(body) {
  return String(body || '').split(/^(?=#{1,6}\s)/m)
    .filter((sec) => !/^#{1,6}\s/.test(sec) || TESTS_HEADING_RE.test(sec)).join('\n');
}
// Lo que no puede ser una pantalla: un script por su extensión, o cualquier archivo de una carpeta de scripts o de CI.
const NOT_SCREEN_RE = /\.(sh|ps1|psm1|bat|cmd|py|ya?ml)$|(^|\/)(scripts|pipelines|\.github|\.azure-pipelines)\//i;
// Las carpetas del propio arnés (`.advisors/`, `.tycon/`, `.engram/`), en la raíz o en la de cada aplicación de un repo
// con varias, guardan su evidencia y su estado: una captura de la prueba en vivo no es una pantalla del producto, aunque
// el repo se llame FrontEnd.
const HARNESS_DIR_RE = /(^|\/)\.(advisors|tycon|engram)\//i;
// Lo que nunca dibuja nada: las declaraciones de tipos (`.d.ts`) y la configuración de TypeScript (`tsconfig*.json`),
// salvo dentro de las carpetas de la aplicación; la configuración de las herramientas (`vite.config.ts`), fuera de `src/`
// y de `app/`, donde un `menu.config.ts` sí arma lo que se ve. `package.json` sí cuenta: una librería puede cambiarlo.
const NEVER_DRAWS_RE = /\.d\.ts$|(^|\/)tsconfig[^/]*\.json$/i;
const TOOL_CONFIG_RE = /(^|\/)[^/]+\.config\.(js|ts)$/i;
const APP_DIR_RE = /(^|\/)(src\/(app|components|pages)|app)\//i;
const CODE_DIR_RE = /(^|\/)(src|app)\//i;
const cannotBeScreen = (p) => !UI_EXT_RE.test(p) && (HARNESS_DIR_RE.test(p)
  || (NOT_SCREEN_RE.test(p) && !/src\/(app|components|pages)\//i.test(p))
  || (NEVER_DRAWS_RE.test(p) && !APP_DIR_RE.test(p))
  || (TOOL_CONFIG_RE.test(p) && !CODE_DIR_RE.test(p)));
const UI_EXT_RE = /\.(tsx|jsx|vue|svelte)\b/i;
// Rutas HTTP: un verbo con su ruta, cualquier `/api/…` y las URLs. No son rutas de archivo.
const HTTP_ROUTE_RE = /\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+\/[^\s"'`)\]]*|(?<![\w.])\/api\/[^\s"'`)\]]*|https?:\/\/[^\s"'`)\]]*/gi;
const STRUCT_KEY_RE = /^(repo|repos|target_repo|target_repos|tags|stack|layer|component|area)$/i;
// `files`, `files_to_*`, `Files_To_*`, `files-to-*` y `filesToModify`: el camelCase pide la mayúscula, para que
// `filesystem` no cuente.
const FILE_LIST_KEY_RE = /^[Ff][Ii][Ll][Ee][Ss](?:[_-]|$)|^[Ff]iles[A-Z]/;
const TOUCH_LIST_KEY_RE = /^files(?:[_-]?to[_-]?(?:create|modify))?$/i;
const CREATE_LIST_KEY_RE = /^files[_-]?to[_-]?create$/i;
const E2E_DIR_RE = /(^|\/)e2e\//i;
const BATCH_KEY_RE = /^(pipelines|tandas)$/i;
const DOC_FILE_RE = /\.(md|txt)$/i;
const PAGE_DIR_RE = /(^|\/)src\/(app|pages|content)\//i;
const EMPTY_VALUE_RE = /^(tbd|null|~|none|n\/a|-)?$/i;
// Palabras con `/` o con punto que no son archivos: «N/A», «y/o», y los nombres de tecnología terminados en `.js`.
const NOT_PATH_RE = /^(n\/a|y\/o|and\/or|i\/o|e\/s|s\/n)$/i;
const TECH_NAME_RE = /^(node|next|vue|react|nuxt|express|three|chart|d3)\.js$/i;

function fmOf(content) {
  const parts = String(content).split(/^---\s*$/m);
  return parts.length >= 3 ? parts[1] : '';
}

const sinFinDeLinea = (t) => String(t).replace(/\r/g, '').trim();
/**
 * El cuerpo sin el encabezado. Los que llaman pasan a veces la story entera en el lugar del cuerpo: si empieza con un
 * bloque `---` … `---` igual al frontmatter que pasaron, ese bloque se saca, para que la regla 5 no lea el encabezado
 * (una prueba de navegador listada en `files_to_modify` no es un escenario de esta story). Un cuerpo que no empieza así
 * queda entero.
 */
function bodyWithoutFm(body, fm) {
  const s = String(body || '');
  const open = s.match(/^﻿?[ \t]*---[ \t]*\r?\n/);
  if (!open) return s;
  const close = /^---[ \t]*\r?$/m.exec(s.slice(open[0].length));
  if (!close) return s;
  const bloque = s.slice(open[0].length, open[0].length + close.index);
  return sinFinDeLinea(bloque) === sinFinDeLinea(fm) ? s.slice(open[0].length + close.index + close[0].length) : s;
}
/** ¿El texto trae una señal de escenario de navegador (regla 5)? */
const browserScenario = (t) => UI_BODY_RE.test(t) || UI_BODY_LINE_RE.test(t) || UI_BODY_ROW_RE.test(testSections(t));

/** Corta el comentario YAML (` #…`) sólo FUERA de comillas: en «"Api/X.cs (AC #2)"» el `#` es texto. */
function noComment(t) {
  const s = String(t);
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === q) q = null; continue; }
    if ((c === '"' || c === "'") && (i === 0 || /[\s[,:{(]/.test(s[i - 1]))) { q = c; continue; }
    if (c === '#' && i > 0 && /\s/.test(s[i - 1])) return s.slice(0, i).replace(/\s+$/, '');
  }
  return s;
}
const unquote = (t) => String(t).trim().replace(/^["'`]|["'`]$/g, '').trim();
// el prefijo «(Repo/Carpeta) » lleva su espacio: `(app)/page.tsx` (un grupo de rutas de Next) es parte de la ruta
const sinPrefijo = (t) => unquote(noComment(t)).replace(/^\([^)]*\)\s+/, '');
/** Una palabra limpia de lo que se le pega a una ruta: ancla (`#x`), número de línea (`:12`, `:L3-9`) y puntuación. */
const cleanToken = (w) => w.replace(/#.*$/, '').replace(/:(L?\d+(-\d+)?)?$/i, '').replace(/[.:;!?]+$/, '');
/** ¿Tiene forma de ruta? Con una `/`, o con una extensión que lleva alguna letra (`7.2` y `v2.0` no son archivos). */
const isPathToken = (w) => !!w && !NOT_PATH_RE.test(w) && !TECH_NAME_RE.test(w)
  && (w.includes('/') || /\.(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{1,6}$/.test(w));

/** Items de una lista entre corchetes (`[a, "b"]`). Devuelve null si el valor no es una lista así. */
function flowItems(value) {
  const v = noComment(value).trim();
  if (!/^\[.*\]$/.test(v)) return null;
  return v.slice(1, -1).split(',').map(unquote).filter(Boolean);
}

/** Las rutas de una entrada (sin el prefijo «(Repo/Carpeta) »): las palabras con forma de ruta, ya limpias. */
function pathsOf(text) {
  // un grupo de rutas pegado a su barra (`(app)/`, `src/app/(auth)/x`) es parte de la palabra; otro paréntesis la corta
  return (sinPrefijo(text).match(/(?:[^\s"'`,()[\]{}]|\([^\s()/]+\)(?=\/))+/g) || []).map(cleanToken).filter(isPathToken);
}
const isDocPath = (p) => DOC_FILE_RE.test(p) && !PAGE_DIR_RE.test(p);
/**
 * Una entrada es «sólo documentos» si tiene rutas y TODAS son documentos (no páginas). También la que es UNA ruta
 * de documento con espacios en el nombre («docs/Guia de uso.md»): termina en .md/.txt, no junta varias rutas (` y `,
 * `,`, `;`) y ninguna otra palabra tiene extensión.
 */
/** ¿Todas las rutas de la entrada son archivos que no pueden ser pantalla? Una entrada sin rutas no lo es. */
function isNotScreenOnly(text) {
  const ps = pathsOf(text);
  // Bajo una carpeta de pantalla (src/app, src/components, src/pages) manda la carpeta: ahí un `scripts/` es parte de la pantalla.
  if (ps.length > 0 && ps.every((p) => cannotBeScreen(cleanToken(p)))) return true;
  // Una sola ruta con espacios en el nombre (`.advisors/x/Captura de pantalla 17.30.12.png`): la ruta entera, si no
  // junta varias rutas y sólo la primera palabra tiene carpeta.
  const whole = cleanToken(sinPrefijo(text).trim());
  return ps.length > 1 && !/\s(y|e|and|o|or)\s|[;,]/i.test(whole) && ps.slice(1).every((p) => !p.includes('/')) && cannotBeScreen(whole);
}
function isDocOnly(text) {
  const ps = pathsOf(text);
  if (ps.length > 0 && ps.every(isDocPath)) return true;
  const whole = cleanToken(sinPrefijo(text).trim());
  return isDocPath(whole) && !/\s(y|e|and|o|or)\s|[;,]/i.test(whole)
    && ps.every((p) => isDocPath(p) || !/\.[A-Za-z0-9]{1,6}$/.test(p));
}
const looksLikePath = (text) => pathsOf(text).length > 0;
/** ¿Una entrada de la lista de archivos puede ser pantalla si nombra una carpeta declarada? La cuenta, en un solo lugar. */
const mayBeScreenEntry = (e) => !isDocOnly(e) && !isNotScreenOnly(e);
/**
 * Lo que una entrada de lista NOMBRA como ubicación: el prefijo «(Repo/Carpeta)» y sus rutas. La prosa pegada a la
 * ruta («Api/X.cs — el frontend lo consume») no cuenta. Una entrada de una sola palabra cuenta entera (un nombre
 * declarado en fe_paths puede no tener `/`).
 */
function entryLocation(text) {
  const t = unquote(noComment(text)).trim();
  if (!/\s/.test(t)) return t;
  const prefix = (t.match(/^\([^)]*\)(?=\s)/) || [''])[0];
  return [prefix, ...pathsOf(text)].join(' ');   // `text`, no `t`: ya sin comillas, un `#` de adentro cortaría
}
/** Las llaves de un mapa entre llaves (`{frontend: [a.ts], backend: [b.cs]}`). */
const flowMapKeys = (text) => {
  const t = unquote(noComment(text)).trim();
  return /^\{.*\}$/.test(t) ? [...t.matchAll(/[{,]\s*["']?([A-Za-z_][\w .-]*?)["']?\s*:/g)].map((m) => m[1]) : [];
};

/**
 * Las líneas del frontmatter con la cadena de llaves de la que cuelgan. Parser mínimo, sin dependencias: alcanza
 * con saber bajo qué llave está cada línea. Los comentarios de línea entera se saltean (son prosa, y la prosa se
 * mira aparte sobre el texto entero). `kind`: 'item' (`- x`), 'value' (`llave: x`) o 'cont' (línea de un bloque
 * `|` o continuación).
 */
function fmLines(fm) {
  const out = [];
  const stack = [];
  for (const raw0 of String(fm).split(/\r?\n/)) {
    const raw = raw0.replace(/\t/g, '  ');
    if (!raw.trim() || /^\s*#/.test(raw)) continue;
    const indent = raw.length - raw.trimStart().length;
    const item = raw.match(/^\s*-(?:\s+(.*))?$/);
    if (item) {
      while (stack.length && stack[stack.length - 1].indent > indent) stack.pop();
      const chain = stack.map((s) => s.key);
      const text = item[1] || '';
      // Un item que es un mapa (`- path: x.ts`) es un item y además abre llaves para lo que sigue.
      const km = text.match(/^([A-Za-z_][\w .-]*?)\s*:(\s.*|)$/);
      out.push({ chain: km ? [...chain, km[1]] : chain, text: km ? km[2] : text, kind: 'item', key: km ? km[1] : null });
      if (km) stack.push({ indent: indent + 1, key: km[1] });
      continue;
    }
    const km = raw.match(/^\s*([A-Za-z_][\w .-]*?)\s*:(\s.*|)$/);
    if (km) {
      while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
      stack.push({ indent, key: km[1] });
      out.push({ chain: stack.map((s) => s.key), text: km[2], kind: 'value', key: km[1] });
      continue;
    }
    out.push({ chain: stack.map((s) => s.key), text: raw.trim(), kind: 'cont' });
  }
  return out;
}

/** Las entradas (texto) de las líneas que cuelgan de una llave que cumple `keyRe`. */
function entriesUnder(lines, keyRe) {
  const out = [];
  for (const l of lines) {
    if (!l.chain.some((k) => keyRe.test(k))) continue;
    const t = noComment(l.text).trim();
    if (l.kind === 'value') {
      const fl = flowItems(l.text);
      if (fl) out.push(...fl);
      else if (t && !/^[|>][-+]?$/.test(t)) out.push(l.text);
    } else if (t) {
      out.push(l.text);
    }
  }
  return out;
}

/**
 * El veredicto con su porqué: `{ ui, signal, proseDropped, dropReason }`.
 *   - `signal`: 'extension' | 'lista' | 'campo' | 'tanda' | 'prosa' | 'cuerpo' | null.
 *   - `proseDropped`: true cuando NO es de pantalla pero la prosa sola sí la tomaría (la palabra
 *     del frente o un nombre declarado aparecen en el frontmatter, fuera de lo que manda). Es la «baja».
 *   - `dropReason`: 'documentos' (la mención está en documentos de las listas), 'prosa' o 'navegador' (la única
 *     señal era una prueba de navegador nombrada en el encabezado).
 */
/** ¿El texto nombra el frente? La palabra genérica o un nombre declarado por el repo (se leen una sola vez). */
function frontHit(f, repoRoot) {
  let fe = null;
  return (t) => {
    if (UI_FM_PATHS_RE.test(t)) return true;
    if (fe === null) {
      // El caller puede pasar un SUBDIR del repo (el cwd de un `cd sub && git commit`, o el process.cwd() del
      // marker): se sube hasta `.git`, para que los nombres declarados no se pierdan según desde dónde corra.
      const root = discoverRepoRoot(repoRoot) || repoRoot || null;
      // Modo FRENO: los nombres se toman en UNIÓN entre lo commiteado y la carpeta. Sacar un nombre sin
      // commitear no apaga la exigencia de navegador; agregarlo vale al toque.
      fe = f ? parseEvidenceConfig(root, { freno: true }).fePaths : [];
    }
    return fe.some((x) => x && t.includes(x));
  };
}

function uiSignalParts(fm, body, repoRoot) {
  const f = fm || '';
  const verdict = (signal) => ({ ui: true, signal, proseDropped: false, dropReason: null });
  if (UI_FM_FILES_RE.test(f)) return verdict('extension');
  const hit = frontHit(f, repoRoot);
  const lines = fmLines(f);
  const fileEntries = entriesUnder(lines, FILE_LIST_KEY_RE);
  if (fileEntries.some((e) => UI_EXT_RE.test(noComment(e)))) return verdict('extension');
  if (fileEntries.some((e) => mayBeScreenEntry(e) && hit(entryLocation(e)))) return verdict('lista');
  // Una lista agrupada por repo (`files_to_modify:` → `frontend:` → rutas, o `- FrontEnd: x.ts`, o entre llaves):
  // la llave que cuelga de la lista también nombra la ubicación.
  const subKeys = lines.flatMap((l) => {
    const i = l.chain.findIndex((k) => FILE_LIST_KEY_RE.test(k));
    return i < 0 ? [] : [...l.chain.slice(i + 1), ...(l.kind === 'cont' ? [] : flowMapKeys(l.text))];
  });
  if (subKeys.some((k) => hit(k))) return verdict('lista');
  const structEntries = [
    ...entriesUnder(lines, STRUCT_KEY_RE),
    ...lines.filter((l) => l.key && STRUCT_KEY_RE.test(l.key) && l.kind === 'item').map((l) => l.text),
  ];
  if (structEntries.some((e) => hit(noComment(e)))) return verdict('campo');
  if (lines.some((l) => l.chain.some((k) => BATCH_KEY_RE.test(k))
    && (hit(noComment(l.text)) || l.chain.some((k) => !BATCH_KEY_RE.test(k) && hit(k))))) {
    return verdict('tanda');
  }
  // Una prueba de navegador que la story CREA es un escenario suyo: cuenta. Una que ya existe y sólo se modifica, no.
  if (entriesUnder(lines, CREATE_LIST_KEY_RE).some((e) => pathsOf(e).some((p) => E2E_DIR_RE.test(p) && !cannotBeScreen(p)))) {
    return verdict('lista');
  }
  const declaresTouch = entriesUnder(lines, TOUCH_LIST_KEY_RE)
    .some((e) => !EMPTY_VALUE_RE.test(unquote(noComment(e))) && looksLikePath(e));
  if (!declaresTouch && hit(f.replace(HTTP_ROUTE_RE, ' '))) return verdict('prosa');
  if (browserScenario(bodyWithoutFm(body, f))) return verdict('cuerpo');
  const dropped = !!f && hit(f);
  const dropReason = !dropped ? null
    : (fileEntries.some((e) => isDocOnly(e) && hit(noComment(e))) ? 'documentos' : 'prosa');
  if (dropped) return { ui: false, signal: null, proseDropped: true, dropReason };
  // La prueba de navegador nombrada sólo en el encabezado (una que ya existe, en la lista de archivos) no es un escenario
  // de la story: no cuenta, y la baja se dice.
  if (browserScenario(f)) return { ui: false, signal: null, proseDropped: true, dropReason: 'navegador' };
  return { ui: false, signal: null, proseDropped: false, dropReason: null };
}

/** Variante por-partes, para callers que ya tienen el frontmatter separado (qa-guide). */
function touchesUiParts(fm, body, repoRoot) {
  return uiSignalParts(fm, body, repoRoot).ui;
}

/** ¿La story toca pantalla? `repoRoot` (opcional) habilita los nombres declarados en evidence.fe_paths. */
function storyTouchesUi(content, repoRoot) {
  return uiSignalDetail(content, repoRoot).ui;
}

/** El veredicto con su porqué, sobre la story entera (ver `uiSignalParts`). */
function uiSignalDetail(content, repoRoot) {
  if (!content) return { ui: false, signal: null, proseDropped: false, dropReason: null };
  // la marca de orden de bytes (BOM) de un archivo guardado en Windows no esconde el encabezado
  const s = String(content).replace(/^﻿/, '');
  return uiSignalParts(fmOf(s), s, repoRoot);
}

/**
 * La línea que dice la baja, o null si no hay baja que decir. La arma este módulo para que los
 * controles no copien el texto: la imprimen tal cual, una vez por comando, sin bloquear.
 */
function proseDropNotice(detail) {
  if (!detail || detail.ui || !detail.proseDropped) return null;
  if (detail.dropReason === 'navegador') {
    return 'ℹ️  La story se trata como SIN pantalla: la prueba de navegador sólo aparece en su encabezado (por ejemplo, '
      + 'una que ya existe en sus listas de archivos), no como escenario en el cuerpo. Si toca pantalla, declará sus archivos '
      + 'de pantalla en files_to_modify o sus escenarios de navegador en el cuerpo.';
  }
  const donde = detail.dropReason === 'documentos'
    ? 'sólo aparece en documentos (.md/.txt) de sus listas de archivos'
    : 'sólo aparece en la prosa del frontmatter (título, driver, comentarios), no en sus listas de archivos';
  return `ℹ️  La story se trata como SIN pantalla: la palabra del frente ${donde}. `
    + 'Si toca pantalla, declará sus archivos en files_to_modify.';
}

/**
 * Las líneas de cada tanda del bloque `pipelines:`, con los mismos cortes que `parsePipelinesBlock` de
 * `story-checks.js` (`- name: X` en lista, `  X:` en mapa), en el mismo orden: la tanda i de uno es la i del otro.
 */
function batchLines(fm) {
  const lines = String(fm).split(/\r?\n/);
  const start = lines.findIndex((l) => /^pipelines\s*:\s*$/.test(l));
  if (start === -1) return [];
  const out = [];
  let current = null;
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (line.trim() === '') continue;
    if (line.length - line.trimStart().length === 0) break;
    if (/^\s*-\s*name\s*:\s*["']?[\w-]+/.test(line) || /^\s{2}[\w-]+\s*:\s*$/.test(line)) { current = []; out.push(current); }
    if (current) current.push(line);
  }
  return out;
}

/**
 * ¿Las líneas de una tanda nombran el frente o una extensión de pantalla? `blocked_by` es prosa («espera el
 * frontend»): no dice qué entrega la tanda. Su valor sigue en las líneas con más sangría que la clave (`>`, `|` o
 * texto que continúa).
 */
function batchNamesScreen(seg, hit) {
  let prosa = -1;
  return seg.some((l) => {
    const sangria = l.length - l.trimStart().length;
    if (prosa >= 0 && sangria > prosa) return false;
    const m = l.match(/^(\s*)blocked_by\s*:/);
    prosa = m ? m[1].length : -1;
    if (m) return false;
    const t = noComment(l);
    return UI_EXT_RE.test(t) || hit(t);
  });
}

/**
 * Las tandas bloqueadas cuya pantalla cambió: con `changed` (los archivos que cambió el commit o la corrida), un
 * archivo de pantalla entre ellos alcanza a cada tanda `blocked` que nombra pantalla en sus líneas. Si los cortes de
 * las tandas no se pueden alinear, alcanza a todas las bloqueadas: este cruce endurece la matriz, y ante la duda sus
 * criterios vuelven. Devuelve `{ names, screens }` (vacíos sin pantalla entre los cambios o sin la lista).
 */
function blockedScreenTouched(content, repoRoot, changed) {
  const none = { names: [], screens: [] };
  if (!Array.isArray(changed) || !changed.length) return none;
  const f = fmOf(content);
  const hit = frontHit(f, repoRoot);
  const screens = changed.map(String).filter((c) => UI_EXT_RE.test(c) || hit(c));
  if (!screens.length) return none;
  const tandas = require('./story-checks.js').parsePipelinesBlock(content);
  const segs = batchLines(f);
  const names = tandas
    .filter((t, i) => t.status === 'blocked' && (segs.length !== tandas.length || batchNamesScreen(segs[i], hit)))
    .map((t) => t.name);
  return names.length ? { names, screens } : none;
}

/**
 * ¿La pantalla toca alguna tanda que no está bloqueada? Devuelve `{ story, active, blocked, note }`: `story` es el
 * veredicto sobre la story entera; `active`, el de la corrida; `blocked`, las tandas bloqueadas a las que se atribuyó
 * la pantalla; `note`, la línea que dice la baja (null sin baja).
 *
 * La pantalla se atribuye a las tandas bloqueadas sólo con evidencia, porque este detector endurece controles:
 * (a) una tanda `blocked` cuyas líneas nombran el frente o una extensión de pantalla, (b) ninguna otra tanda las
 * nombra, y (c) ningún criterio fuera de los `acs_pending` de las bloqueadas es de pantalla con la regla de la matriz
 * (`esDePantalla`). Sólo `blocked`, como la matriz: una `pending` puede ser la que se entrega en esta corrida.
 * Ante cualquier duda, `active` es `story`. Con `changed` (los archivos que cambió el commit o la corrida), un archivo
 * de pantalla entre ellos deja la baja sin efecto: lo declarado no alcanza si el commit cambia la pantalla.
 */
function screenScope(content, repoRoot, { changed, batches } = {}) {
  const story = storyTouchesUi(content, repoRoot);
  const same = { story, active: story, blocked: [], note: null };
  if (!story) return same;
  const sc = require('./story-checks.js');
  const tandas = sc.parsePipelinesBlock(content);
  // Con tanda (la medida más las que volvieron) y con la lista de cambios: la pantalla de otra tanda no se pide
  const medidas = Array.isArray(batches) && batches.length && Array.isArray(changed) ? batches.map(String) : null;
  if (!medidas && !tandas.some((t) => t.status === 'blocked')) return same;
  const f = fmOf(content);
  const segs = batchLines(f);
  if (segs.length !== tandas.length) return same;
  const hit = frontHit(f, repoRoot);
  const nombraPantalla = (seg) => batchNamesScreen(seg, hit);
  const conPantalla = tandas.map((t, i) => ({ ...t, ui: nombraPantalla(segs[i]) }));
  if (medidas) return screenScopeDeTanda(content, { story, same, medidas, conPantalla, changed, hit, sc });
  const bloqueadas = conPantalla.filter((t) => t.status === 'blocked' && t.ui);
  if (!bloqueadas.length || conPantalla.some((t) => t.status !== 'blocked' && t.ui)) return same;
  const pendientes = new Set(tandas.filter((t) => t.status === 'blocked').flatMap((t) => t.acsPending));
  const universo = new Set(sc.parseAcsFromSpec(content));
  for (const row of sc.parseTestsTable(content).rows) for (const n of row.acRefs) universo.add(n);
  const textos = sc.acTextsFromSpec(content, { maxChars: Infinity });
  // La regla de la matriz se carga al llamar: runtime-matrix.js carga este módulo.
  const { esDePantalla } = require('../runtime-matrix.js');
  if ([...universo].some((n) => !pendientes.has(n) && esDePantalla(textos[n], true))) return same;
  const blocked = bloqueadas.map((t) => t.name);
  const pantallas = Array.isArray(changed) ? changed.filter((f) => UI_EXT_RE.test(String(f)) || hit(String(f))) : [];
  if (pantallas.length) {
    return {
      story, active: true, blocked: [],
      note: `ℹ️  La pantalla de la story es de la tanda bloqueada ${blocked.join(', ')}, pero el commit cambia `
        + `${pantallas.slice(0, 3).join(', ')}${pantallas.length > 3 ? '…' : ''}: se piden su prueba de navegador y su revisión.`,
    };
  }
  return {
    story, active: false, blocked,
    note: `ℹ️  La pantalla de la story es de la tanda bloqueada ${blocked.join(', ')}: esta corrida no pide su prueba `
      + 'de navegador ni su revisión. Se piden cuando la tanda deje de estar bloqueada.',
  };
}

/**
 * La baja de pantalla de una corrida por tanda: las líneas de las tandas medidas no nombran pantalla y las de otra sí,
 * ningún criterio que mide la corrida (los de sus tandas y los de ninguna tanda) es de pantalla, y ningún archivo de la
 * lista lo es. Si alguna condición falla, se pide como siempre (`same`).
 */
function screenScopeDeTanda(content, { story, same, medidas, conPantalla, changed, hit, sc }) {
  if (medidas.some((n) => !conPantalla.some((t) => t.name === n))) return same;
  const deLaCorrida = conPantalla.filter((t) => medidas.includes(t.name));
  const otras = conPantalla.filter((t) => !medidas.includes(t.name) && t.ui);
  if (!otras.length || deLaCorrida.some((t) => t.ui)) return same;
  // los criterios de otras tandas que NO son también de las medidas: uno compartido sigue siendo de esta corrida
  const propios = new Set(deLaCorrida.flatMap((t) => [...t.acs, ...t.acsPending]));
  const ajenos = new Set(conPantalla.filter((t) => !medidas.includes(t.name)).flatMap((t) => [...t.acs, ...t.acsPending]).filter((n) => !propios.has(n)));
  const universo = new Set(sc.parseAcsFromSpec(content));
  for (const row of sc.parseTestsTable(content).rows) for (const n of row.acRefs) universo.add(n);
  const textos = sc.acTextsFromSpec(content, { maxChars: Infinity });
  const { esDePantalla } = require('../runtime-matrix.js');
  if ([...universo].some((n) => !ajenos.has(n) && esDePantalla(textos[n], true))) return same;
  if (changed.some((c) => UI_EXT_RE.test(String(c)) || hit(String(c)))) return same;
  const nombres = otras.map((t) => t.name);
  return {
    story, active: false, blocked: [], otherBatches: nombres,
    note: `ℹ️  La pantalla de la story es de la tanda ${nombres.join(', ')}; esta corrida, de la tanda ${medidas.join(', ')}, `
      + 'no pide su prueba de navegador.',
  };
}

const REACT_EXT_RE = /\.(tsx|jsx)\b/i;

/**
 * El veredicto de pantalla según la regla `screen_test` de la organización: `ui` = el de siempre; `react` = una story
 * que sólo nombra pantallas `.svelte`/`.vue` no pide E2E; `off` = ninguna lo pide. Cuando la regla saca una story que
 * toca pantalla, `note` lo dice en una línea. Con `scope: 'active'` (la prueba de navegador) la regla se aplica sobre
 * la pantalla de las tandas que no están bloqueadas (`screenScope`, con los archivos cambiados de `changed`); sin
 * `scope`, sobre la story entera.
 * Devuelve `{ ui, note }`.
 */
/**
 * Los archivos que cambiaron en el repo desde `base` (un sha; HEAD sin él), más los nuevos sin rastrear, relativos a la
 * raíz. null si git no responde: sin la lista, la baja se decide como antes.
 */
function changedFiles(repoRoot, base) {
  const { spawnSync } = require('child_process');
  const git = (args) => spawnSync('git', ['-C', repoRoot, ...args], { windowsHide: true, encoding: 'utf8', timeout: 10000 });
  const out = [];
  for (const r of [git(['diff', '--name-only', base || 'HEAD']), git(['ls-files', '--others', '--exclude-standard'])]) {
    if (r.error || r.status !== 0) return null;
    out.push(...String(r.stdout).split('\n').filter(Boolean));
  }
  return out;
}

function applyScreenRule(content, repoRoot, rule = 'ui', { scope, changed, batches } = {}) {
  const ui = scope === 'active' ? screenScope(content, repoRoot, { changed, batches }).active : storyTouchesUi(content, repoRoot);
  if (!ui || rule === 'ui') return { ui, note: null };
  if (rule === 'off') {
    return { ui: false, note: 'ℹ️  La story toca pantalla, pero la organización no exige la prueba E2E de pantalla (screen_test: off).' };
  }
  const detail = uiSignalDetail(content, repoRoot);
  if (rule === 'react' && detail.signal === 'extension' && !REACT_EXT_RE.test(fmOf(content) || '')) {
    return { ui: false, note: 'ℹ️  La story toca pantallas .svelte o .vue, y la organización sólo exige la prueba E2E de pantalla en .tsx/.jsx (screen_test: react).' };
  }
  return { ui, note: null };
}

/**
 * ¿Un archivo suelto toca pantalla? El mismo veredicto que una story que lo declara en su lista de archivos, con la regla
 * `screen_test`. Lo usa el camino rápido, que no tiene story. `repoName`: el nombre del repo, que en una story va como
 * prefijo de la entrada y puede ser distinto de la carpeta (un worktree).
 */
function fileTouchesUi(rel, repoRoot, rule = 'ui', repoName = null) {
  const entry = repoName ? `(${repoName}) ${rel}` : rel;
  return applyScreenRule(`---\nfiles_to_modify:\n  - ${JSON.stringify(entry)}\n---\n`, repoRoot, rule).ui;
}

/**
 * ¿Este archivo puede ser pantalla con alguna carpeta declarada (`evidence.fe_paths`)? Es la misma cuenta que hace la
 * lista de archivos: lo que tiene la extensión de un componente sí; un documento o algo que no puede ser pantalla no,
 * nombre la carpeta que nombre.
 */
function couldBeScreen(rel) {
  return UI_EXT_RE.test(rel) || mayBeScreenEntry(rel);
}

module.exports = {
  storyTouchesUi, touchesUiParts, uiSignalDetail, proseDropNotice, applyScreenRule, screenScope, changedFiles, blockedScreenTouched, fileTouchesUi, couldBeScreen,
  UI_FM_FILES_RE, UI_FM_PATHS_RE, UI_BODY_RE,
};
