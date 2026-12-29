#!/usr/bin/env node
'use strict';
// ci-downloads.test.js — lo que la CI del arnés baja de la red no tira un pedido por un corte del otro lado.
//
// Por qué existe: un `go install` sin reintento caía entero cuando la base de sumas de Go pasaba un minuto sin
// contestar, y el pedido salía de la cola. Las imágenes bajaban de Docker Hub, que sin cuenta corta con «429 Too Many
// Requests»: se mudaban al espejo una por una, recién cuando cada una fallaba, sin nada que vigilara la próxima.
//
// Lo que no se puede perder:
//   · descargas: un renglón con `go install`, `curl`, `wget`, `Invoke-WebRequest` o `docker pull` pasa por
//     scripts/ci/with-retry.js, trae el reintento de su herramienta (`curl --retry N`, `wget --tries=N`,
//     `-MaximumRetryCount N`) o va dentro de un bucle de intentos. La regla es una sola (`downloadWithoutRetry`, abajo) y corre
//     sobre cada workflow y cada guion. `npm ci` no se mira: npm reintenta solo;
//   · imágenes: el `FROM` de un Dockerfile y la imagen de `docker run`, `docker pull`, `docker create`, `image:` y
//     `uses: docker://` vienen de un registro sin corte anónimo (public.ecr.aws, mcr.microsoft.com, ghcr.io) y fijadas
//     por huella (`@sha256:`). Una imagen con variable se sigue hasta su valor en el mismo archivo; una armada en el
//     mismo archivo (`docker build -t`, `docker tag`, `--build-arg`) no baja de ningún registro y no se juzga; la que no
//     se puede seguir se cuenta. Un respaldo de mirror.gcr.io o de Docker Hub vale sólo con la misma huella que una
//     imagen buena del mismo archivo, nombrada antes: es la misma imagen, y baja sólo si la principal niega (T-1782);
//   · la pieza común (scripts/ci/pull-pinned-image.sh) es ese respaldo para todos (T-1959): su principal es de un
//     registro sin corte y sus respaldos sólo del espejo de Google o de Docker Hub (los del escáner de la imagen del
//     sitio, también de ghcr.io); una llamada a ella se juzga como el `docker pull` de la imagen que recibe, una variable
//     que guarda lo que imprime vale esa imagen, y la de `--file` no juzga nada: el Dockerfile se juzga solo. Lo que
//     hace (el orden, la huella, la copia del Dockerfile) se prueba con un docker de juguete;
//   · lo que ya existía y no cumple está en fixtures/ci-downloads-baseline.json, por archivo y con su motivo: un archivo
//     con más de lo anotado da rojo nombrando cada renglón, y uno con menos, o que ya no está, pide bajar o sacar su
//     entrada (la lista sólo baja);
//   · el código del repo: cada `actions/checkout` de los dos flujos que deciden si un pedido entra (ci.yml y
//     code-scanning.yml) lleva su `timeout-minutes`, menor que el del trabajo. Sin él, una descarga colgada espera el tope
//     del trabajo entero y retiene la cola de merge (T-2416). Si no termina, se repite en una carpeta nueva, hasta tres veces,
//     y con las tres fallidas el trabajo sale rojo sin correr nada más: se simula sobre los flujos reales. Que la carpeta
//     nueva quede limpia se prueba con una descarga que no termina nunca y el paso de limpieza del ci.yml;
//   · nunca verde sin mirar: sin el ci.yml o sin ningún Dockerfile, es rojo.
//
// Qué mira: los workflows de la CI del arnés (.github/workflows/), los guiones de consola de scripts/ci/ y, sólo para
// las imágenes, los Dockerfile de scripts/ y los guiones de consola de scripts/tests/ (los que arman contenedores). Lo
// que NO mira: los .js de scripts/ci/ (no lanzan curl ni docker; el control de forma los nombra en sus textos), las
// plantillas de pipelines que el arnés instala en los repos de un producto o de historias (son la CI de esos repos;
// también los modelos de pipelines/operations/, que cada organización copia a su repo de operaciones), un Dockerfile
// armado con `printf` dentro de un guion, la configuración de despliegue del sitio (scripts/site/deploy/), una descarga
// hecha desde Node (fetch, https) y el cuerpo de un heredoc. La regla de descargas tampoco ve lo que docker baja solo,
// sin `docker pull` (un `docker run`, `docker create` o `docker build` de una imagen que no está): eso lo cubre la regla
// de imágenes (registro sin corte y huella), no un reintento. Mira texto: un comando armado en una variable y ejecutado
// después no lo ve.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const RAIZ = path.resolve(__dirname, '..', '..');
const BASE = 'scripts/tests/fixtures/ci-downloads-baseline.json';
const CATEGORIAS = ['descargas', 'imagenes', 'no_seguidas'];
const REGISTROS = ['public.ecr.aws', 'mcr.microsoft.com', 'ghcr.io'];
// el registro se compara entero contra cada conjunto (igualdad exacta), nunca como parte de un texto
const SIN_CORTE = new Set(REGISTROS);
const DOCKER_HUB = new Set(['docker.io', 'index.docker.io', 'registry-1.docker.io']);
// de dónde puede bajar un respaldo (la misma huella, después de la principal): el espejo de Google y Docker Hub
const RESPALDOS = new Set(['mirror.gcr.io', ...DOCKER_HUB]);
const HUELLA = /@sha256:[0-9a-f]{64}$/;
// la pieza común que baja una imagen fijada de su registro y, si ése niega, de sus respaldos (T-1959): sus fuentes se
// juzgan aparte (revisarPieza), y una llamada a ella se juzga como un `docker pull` de la imagen que recibe
const PIEZA = 'scripts/ci/pull-pinned-image.sh';
const LLAMA_A_LA_PIEZA = /(?:^|\/)pull-pinned-image\.sh$/;
// sus listas: la principal, sus respaldos y de qué registros valen. El escáner tiene además ghcr.io, que no corta (T-2340)
const FUENTES_DE_LA_PIEZA = [{ main: 'PRINCIPAL', backups: 'RESPALDOS', allowed: RESPALDOS }, { main: 'TRIVY', backups: 'TRIVY_BACKUPS', allowed: new Set(['ghcr.io', ...RESPALDOS]) }];
// una fuente con su registro escrito (`host.con.punto/…`): un nombre corto sería Docker Hub sin decirlo
const CON_REGISTRO = /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[a-z0-9._/-]+$/;

// ── los archivos ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Las rutas relativas (con `/`) de los archivos bajo `dir` que cumplen `quiere`, sin node_modules ni .git. */
function recorrer(raiz, dir, quiere) {
  const out = [];
  const abs = path.join(raiz, dir);
  if (!fs.existsSync(abs)) return out;
  for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...recorrer(raiz, rel, quiere));
    else if (e.isFile() && quiere(e.name)) out.push(rel);
  }
  return out.sort();
}

const esYaml = (n) => /\.ya?ml$/.test(n);
const esGuion = (n) => /\.(sh|bash|ps1)$/.test(n);
const esDockerfile = (n) => n === 'Dockerfile' || (/^Dockerfile\./.test(n) && !/\.dockerignore$/.test(n)) || /\.Dockerfile$/.test(n);

/** Los archivos de la CI que se miran, por clase: { workflows, guiones, dockerfiles, guionesDePrueba }. */
function archivosDeLaCi(raiz) {
  return {
    workflows: recorrer(raiz, '.github/workflows', esYaml),
    guiones: recorrer(raiz, 'scripts/ci', esGuion),
    dockerfiles: recorrer(raiz, 'scripts', esDockerfile),
    guionesDePrueba: recorrer(raiz, 'scripts/tests', esGuion),
  };
}

/** { rel → texto } y las clases, leídos del disco. */
function leerLaCi(raiz) {
  const clases = archivosDeLaCi(raiz);
  const textos = {};
  for (const lista of Object.values(clases)) for (const rel of lista) textos[rel] = fs.readFileSync(path.join(raiz, rel), 'utf8');
  return { clases, textos };
}

/**
 * Los renglones de código de un archivo: { n, body }. Un renglón de comentario no cuenta, y el cuerpo de un heredoc
 * (`<<EOF` … `EOF`) tampoco: es texto que se le pasa a otro programa, no un comando de este guion. Un `<<` dentro de
 * comillas no abre nada, y el cierre se busca sin la sangría (en un workflow va sangrado); si no aparece, no se saltea
 * nada: mirar de más da un rojo que se ve, saltear de más un verde que no. Los que siguen con `\` (o con la comilla
 * invertida de PowerShell) se juntan en uno, con el número del primero.
 */
function renglones(texto) {
  const out = [];
  const crudos = texto.split(/\r?\n/);
  for (let i = 0; i < crudos.length; i++) {
    let body = crudos[i].trim();
    if (!body || body.startsWith('#')) continue;
    const n = i + 1;
    while (/(?:\\|`)$/.test(body) && i + 1 < crudos.length) {
      body = `${body.slice(0, -1).trimEnd()} ${crudos[++i].trim()}`;
    }
    out.push({ n, body });
    const fin = cierreDeHeredoc(body);
    if (fin) {
      let j = i + 1;
      while (j < crudos.length && crudos[j].trim() !== fin) j++;
      if (j < crudos.length) i = j;
    }
  }
  return out;
}

/** La palabra que cierra el heredoc que abre un renglón (`<<EOF`, `<<-'EOF'`, `<< "JS"`), fuera de comillas; o null. */
function cierreDeHeredoc(body) {
  let comilla = null;
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (comilla) { if (c === comilla) comilla = null; else if (c === '\\' && comilla === '"') k++; continue; }
    if (c === '\\') { k++; continue; }
    if (c === "'" || c === '"' || c === '`') { comilla = c; continue; }
    if (c === '<' && body[k + 1] === '<' && body[k + 2] !== '<' && body[k - 1] !== '<') {
      const m = body.slice(k + 2).match(/^-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/);
      if (m) return m[2];
    }
  }
  return null;
}

// ── el lector de las descargas ────────────────────────────────────────────────────────────────────────────────────────

// un renglón que baja algo de la red con una herramienta que no reintenta sola: un corte de un minuto del otro lado tira
// el pedido de la cola (la base de sumas de Go lo hacía). `go install` y `docker pull` van dentro de un bucle de intentos
// (`for intento in …; do … && break`) o pasan por el ayudante único de reintento de scripts/ci; curl, wget e
// Invoke-WebRequest, por el ayudante o con el reintento de su herramienta. npm reintenta solo (fetch-retries). Un paso que
// corre antes del public-ci.sh de la base (el parser de referencia) usa el bucle: ahí no corre código del pedido.
// Un reintento es de dos intentos o más: `--retry 0`, `--tries=1` o `-MaximumRetryCount 0` no cuentan. El bucle cuenta
// sólo si sale con error en el último intento (`exit` o `return` distinto de 0 antes del `done`): sin eso termina en 0 y
// el paso sigue sin lo que no bajó. El ayudante exime sólo su comando, no lo que va después de un `;`, `&&`, `||` o `|`.
const RETRY_LOOP_HEAD = /^for intento in [^;\s]+(?:\s+[^;\s]+)+; do\b/; // dos intentos o más
const VIA_HELPER = /(?:^|[\s/])with-retry\.js\s+--tries\s+(?:[2-9]|[1-9]\d+)\b/; // dos intentos o más
const HELPER = 'el ayudante de reintento de scripts/ci («with-retry», con --tries N --pause S --)';
const LOOP = 'dentro de `for intento in 1 2 3; do … && break`, con una salida con error en el último intento,';
// un texto entre comillas corre como comando cuando es el de `-c`, `-Command`, `eval` o un `run:` de una línea, o cuando
// empieza con una descarga
const RUNS_QUOTED_AFTER = /(?:^|\s)(?:-[A-Za-z]*c|-Command|eval|run:)\s*$/; // -c, -lc, -ec, -xc…
const STARTS_WITH_DOWNLOAD = /^\s*(?:curl|wget|go\s+install|docker\s+(?:image\s+)?pull|Invoke-WebRequest|iwr)\b/;
/** De un texto entre comillas dobles, sólo lo que corre: cada `$( … )` y cada `` ` … ` ``, separados por un espacio. */
function runsInside(s) {
  const parts = [];
  for (let k = 0; k < s.length; k++) {
    if (s[k] === '`') {
      const j = s.indexOf('`', k + 1);
      parts.push(s.slice(k, j < 0 ? s.length : j + 1));
      k = j < 0 ? s.length : j;
    } else if (s[k] === '$' && s[k + 1] === '(') {
      let depth = 0;
      let j = k + 1;
      for (; j < s.length; j++) {
        if (s[j] === '(') depth++;
        else if (s[j] === ')' && --depth === 0) break;
      }
      parts.push(s.slice(k, j + 1));
      k = j;
    }
  }
  return parts.join(' ');
}
/**
 * Lo que corre de un renglón: sin el comentario del final (un `#` después de un espacio, fuera de comillas) y sin el
 * texto entre comillas que no ejecuta nada (el de un `echo`); de un texto entre comillas dobles quedan sólo sus `$( … )`
 * y sus comillas invertidas, que corren. Así un mensaje o un comentario que nombra curl no cuenta como una descarga. Un
 * texto entre comillas que corre como comando (RUNS_QUOTED_AFTER, STARTS_WITH_DOWNLOAD) queda entero, y una comilla sin
 * cerrar queda como un carácter más: no tapa lo que sigue.
 */
function commandText(body) {
  let out = '';
  for (let k = 0; k < body.length; k++) {
    const c = body[k];
    if (c === '\\') { out += body.slice(k, k + 2); k++; continue; }
    if (c === '#' && (k === 0 || /\s/.test(body[k - 1]))) break;
    if (c === "'" || c === '"') {
      let j = k + 1;
      while (j < body.length && body[j] !== c) j += c === '"' && body[j] === '\\' ? 2 : 1;
      if (j >= body.length) { out += c; continue; }
      const inner = body.slice(k + 1, j);
      if (RUNS_QUOTED_AFTER.test(out) || STARTS_WITH_DOWNLOAD.test(inner)) out += `${c}${commandText(inner)}${c}`;
      else out += c === '"' ? `"${runsInside(inner)}"` : "''";
      k = j;
      continue;
    }
    out += c;
  }
  return out;
}
/**
 * Los comandos de un texto ya limpio: lo separado por `;`, `&&`, `||`, `|` o un `&` suelto (el de mandar al fondo, no
 * el de `2>&1` ni `&>`), fuera de comillas. Con `keepAnd`, una cadena de `&&` queda junta.
 */
function commandsOf(text, keepAnd = false) {
  const out = [];
  let cur = '';
  let quote = null;
  const cut = () => { out.push(cur); cur = ''; };
  for (let k = 0; k < text.length; k++) {
    const c = text[k];
    if (quote) { cur += c; if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === '&' && text[k + 1] === '&') { if (keepAnd) cur += '&&'; else cut(); k++; continue; }
    if (c === '&' && (/[<>]/.test(text[k - 1] || '') || text[k + 1] === '>')) { cur += c; continue; }
    if (c === ';' || c === '|' || c === '&') { cut(); if (c === '|' && text[k + 1] === '|') k++; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
/** Lo que corre antes que el comando: cada `$( … )` y cada `` ` … ` `` de su texto. */
function substitutionsOf(cmd) {
  return [...(cmd.match(/\$\([^()]*\)/g) || []).map((s) => s.slice(2, -1)), ...(cmd.match(/`[^`]*`/g) || []).map((s) => s.slice(1, -1))];
}
/**
 * Si el bucle sale con error en su último intento: un `exit` o `return` distinto de 0 en un renglón que compara el
 * intento con el último valor de la lista (`"${intento}" = 3`, `-eq 3`), antes del `done` que cierra el bucle (esté
 * donde esté en el renglón). `lines`: lo que sigue al `&& break`, primero lo del mismo renglón.
 */
function lastTryFails(lines, last) {
  const isLast = new RegExp(`\\bintento\\}?"?\\s*(?:==?|-eq|-ge)\\s*"?${last}\\b`);
  for (const l of lines.slice(0, 4)) {
    const cmds = commandsOf(commandText(l));
    const end = cmds.findIndex((c) => /^\s*done\b/.test(c));
    const inside = (end >= 0 ? cmds.slice(0, end) : cmds).join(' ; ');
    const raw = end >= 0 ? l.slice(0, l.search(/(?:^|[;\s])done\b/) + 1) : l;
    if (/\b(?:exit|return)\s+[1-9]/.test(inside) && isLast.test(raw)) return true;
    if (end >= 0) return false;
  }
  return false;
}
/**
 * Qué le falta a un renglón de código que baja algo de la red, o null. `previous` y `following`: los renglones de código
 * de antes y de después (el bucle de intentos se juzga con los dos).
 */
function downloadWithoutRetry(raw, previous = [], following = []) {
  const body = commandText(raw);
  // en un bucle de intentos que sale con error, se reintenta sólo la cadena de `&&` que termina en el `break`
  let rest = body;
  const brk = body.indexOf(' && break');
  const head = [body, ...previous.slice(-3).reverse()].map((p) => p.match(RETRY_LOOP_HEAD)).find(Boolean);
  if (brk >= 0 && head) {
    const last = head[0].replace(/; do$/, '').trim().split(/\s+/).pop();
    const afterRaw = raw.slice(raw.indexOf(' && break') + ' && break'.length);
    const after = body.slice(brk + ' && break'.length);
    if (lastTryFails([afterRaw, ...following], last)) rest = [...commandsOf(body.slice(0, brk), true).slice(0, -1), after].join(' ; ');
  }
  for (const cmd of commandsOf(rest)) {
    if (VIA_HELPER.test(cmd)) {
      // el ayudante reintenta su comando, no lo que corre antes de lanzarlo
      for (const inner of substitutionsOf(cmd)) {
        const falta = downloadWithoutRetry(inner);
        if (falta) return falta;
      }
      continue;
    }
    if (/\bgo install\b/.test(cmd)) return `\`go install\` sin reintento: va ${LOOP} o por ${HELPER}`;
    if (/\bdocker\s+(?:image\s+)?pull\b/.test(cmd)) return `\`docker pull\` sin reintento: va ${LOOP} o por ${HELPER}`;
    if (/\bcurl\b/.test(cmd) && !/\s--retry\s+[1-9]/.test(cmd)) return `\`curl\` sin \`--retry N\` de 1 o más (o por ${HELPER})`;
    if (/\bwget\b/.test(cmd) && !/\s--tries=(?:[2-9]|[1-9]\d+)\b/.test(cmd)) return `\`wget\` sin \`--tries=N\` de 2 o más (o por ${HELPER})`;
    if (/\b(Invoke-WebRequest|iwr)\b/.test(cmd) && !/\s-MaximumRetryCount\s+[1-9]/.test(cmd)) return `\`Invoke-WebRequest\` sin \`-MaximumRetryCount N\` de 1 o más (o por ${HELPER})`;
  }
  return null;
}

// ── descargas ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Las descargas sin reintento de los workflows y los guiones: [{ archivo, n, que }]. */
function descargasSinReintento(clases, textos) {
  const out = [];
  for (const rel of [...clases.workflows, ...clases.guiones]) {
    const code = renglones(textos[rel]);
    for (let i = 0; i < code.length; i++) {
      const que = downloadWithoutRetry(code[i].body, code.slice(Math.max(0, i - 3), i).map((l) => l.body), code.slice(i + 1, i + 4).map((l) => l.body));
      if (que) out.push({ archivo: rel, n: code[i].n, que });
    }
  }
  return out;
}

// ── imágenes ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Los tokens de un renglón de consola: { v (sin comillas), crudo, comillas }. Separa por espacios fuera de comillas, y
 * `(`, `)`, `;`, `|` y `&` son tokens propios.
 */
function tokens(body) {
  const out = [];
  let v = '';
  let crudo = '';
  let comillas = false;
  let hay = false;
  const cerrar = () => { if (hay) out.push({ v, crudo, comillas }); v = ''; crudo = ''; comillas = false; hay = false; };
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "'" || c === '"' || c === '`') {
      const fin = body.indexOf(c, i + 1);
      const j = fin < 0 ? body.length : fin;
      v += body.slice(i + 1, j); crudo += body.slice(i, j + 1); comillas = true; hay = true; i = j;
    } else if (c === '\\' && i + 1 < body.length) {
      v += body[i + 1]; crudo += body.slice(i, i + 2); hay = true; i++;
    } else if (/\s/.test(c)) {
      cerrar();
    } else if ('();|&'.includes(c)) {
      cerrar();
      let op = c;
      while (i + 1 < body.length && (body[i + 1] === '&' || body[i + 1] === '|') && '|&'.includes(c)) op += body[++i];
      out.push({ v: op, crudo: op, comillas: false, separador: true });
    } else {
      v += c; crudo += c; hay = true;
    }
  }
  cerrar();
  return out;
}

/** `$X` → `${X}`, para comparar nombres de imágenes escritos de las dos formas. */
const normal = (s) => s.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, '${$1}');

// opciones de docker run / create / pull / build que llevan valor en el token siguiente. Se escriben sin los guiones
// (uno para una letra, dos para el resto, que se suman al cargar): son de docker, no opciones de este repo
const CON_VALOR = new Set(['v', 'volume', 'e', 'env', 'env-file', 'name', 'label', 'l', 'label-file', 'network',
  'net', 'w', 'workdir', 'u', 'user', 'p', 'publish', 'entrypoint', 'mount', 'platform', 'm', 'memory',
  'cpus', 'add-host', 'h', 'hostname', 'cap-add', 'cap-drop', 'device', 'dns', 'tmpfs', 'ulimit',
  'restart', 'pull', 'cidfile', 'log-driver', 'log-opt', 'security-opt', 'shm-size', 'stop-signal',
  'stop-timeout', 'pid', 'ipc', 'uts', 'userns', 'gpus', 'expose', 'link', 'volumes-from', 'group-add',
  'runtime', 'a', 'attach', 'c', 'cpu-shares', 'cpuset-cpus', 'memory-swap', 't', 'tag', 'f', 'file',
  'build-arg', 'target', 'cache-from', 'secret', 'progress', 'output', 'o'].map((o) => (o.length === 1 ? `-${o}` : `--${o}`)));

/** El texto de cada `$( … )` de primer nivel de `s`, con los paréntesis balanceados (los de adentro quedan en el texto). */
function sustituciones(s) {
  const out = [];
  for (let k = s.indexOf('$('); k >= 0; k = s.indexOf('$(', k + 1)) {
    let hondo = 0;
    let j = k + 1;
    for (; j < s.length; j++) {
      if (s[j] === '(') hondo++;
      else if (s[j] === ')' && --hondo === 0) break;
    }
    out.push(s.slice(k + 2, j));
    k = j;
  }
  return out;
}

/** Las llamadas a docker de un renglón: [{ sub, args: [token] }], hasta el próximo separador. */
function llamadasADocker(body) {
  const ts = tokens(body);
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    // lo que corre dentro de un texto entre comillas: el texto entero si es el de `-c`, `eval`, `-Command` o un `run:`;
    // si no, cada `$( … )` de unas dobles (con otros adentro) y unas invertidas enteras
    if (ts[i].comillas) {
      const previo = i > 0 ? ts[i - 1].v : '';
      const corre = [];
      if (/^(?:-[A-Za-z]*c|-Command|eval|run:)$/.test(previo)) corre.push(ts[i].v);
      else {
        for (const s of ts[i].crudo.match(/"[^"]*"/g) || []) corre.push(...sustituciones(s));
        for (const s of ts[i].crudo.match(/`[^`]*`/g) || []) corre.push(s.slice(1, -1));
      }
      for (const c of corre) out.push(...llamadasADocker(c));
      continue;
    }
    if (ts[i].crudo !== 'docker' && !/\/docker$/.test(ts[i].crudo)) continue;
    let j = i + 1;
    let sub = ts[j] && ts[j].v;
    // `docker buildx build` arma igual que `docker build` (el subcomando es de docker)
    if (/^buildx$/.test(sub || '') && ts[j + 1] && ts[j + 1].v === 'build') { sub = 'build'; j++; }
    // `docker container run` y `docker image pull` son los mismos subcomandos con su nombre largo
    if (/^(?:container|image)$/.test(sub || '') && ts[j + 1] && /^(?:run|create|pull)$/.test(ts[j + 1].v)) { sub = ts[j + 1].v; j++; }
    const args = [];
    for (j += 1; j < ts.length && !ts[j].separador; j++) args.push(ts[j]);
    out.push({ sub, args });
  }
  return out;
}

/** El primer argumento que no es opción (la imagen de run, create y pull), o null. */
function primerArgumento(args) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i].v;
    if (!args[i].comillas && a.startsWith('-')) {
      if (!a.includes('=') && CON_VALOR.has(a)) i++;
      continue;
    }
    return { v: a };
  }
  return null;
}

/** Los valores de una opción en una lista de argumentos (`-t X`, `--tag=X`). */
function valoresDe(args, nombres) {
  const out = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i].v;
    if (nombres.includes(a) && args[i + 1]) out.push(args[++i].v);
    else for (const n of nombres) if (a.startsWith(`${n}=`)) out.push(a.slice(n.length + 1));
  }
  return out;
}

/** Lo que un archivo arma (no baja): los `-t` de un build, el destino de un `docker tag`. Normalizados. */
function armadasEn(texto) {
  const out = new Set();
  for (const { body } of renglones(texto)) {
    if (!body.includes('docker')) continue;
    for (const d of llamadasADocker(body)) {
      if (d.sub === 'build') for (const t of valoresDe(d.args, ['-t', '--tag'])) out.add(normal(t));
      if (d.sub === 'tag') { const ps = d.args.filter((a) => !a.v.startsWith('-')); if (ps[1]) out.add(normal(ps[1].v)); }
    }
  }
  return out;
}

/** Los valores que un archivo le da a la variable `nombre`: asignaciones de consola, claves de un `env:`, `ARG X=…`. */
function valoresDeVariable(texto, nombre) {
  const out = [];
  const asigna = new RegExp(`^${nombre}=(.*)$`);
  for (const { body } of renglones(texto)) {
    const yaml = body.match(new RegExp(`^-?\\s*${nombre}:\\s*(\\S.*)$`));
    if (yaml) out.push(yaml[1].replace(/^(['"])(.*)\1$/, '$2'));
    const arg = body.match(new RegExp(`^ARG\\s+${nombre}=(\\S+)`));
    if (arg) out.push(arg[1].replace(/^(['"])(.*)\1$/, '$2'));
    const ts = tokens(body);
    for (const [i, t] of ts.entries()) {
      const m = t.v.match(asigna);
      if (!m || t.crudo.startsWith('"') || t.crudo.startsWith("'")) continue;
      // `X=$(bash …/pull-pinned-image.sh <imagen>)`: lo que imprime la pieza es esa imagen, de la fuente que la dio
      const viaPiece = m[1] === '$' && ts[i + 1]?.v === '(' && ts[i + 2]?.v === 'bash' && LLAMA_A_LA_PIEZA.test(ts[i + 3]?.v || '')
        && ts[i + 4] && !ts[i + 4].v.startsWith('-') && ts[i + 5]?.v === ')';
      out.push(viaPiece ? ts[i + 4].v : m[1]);
    }
  }
  return [...new Set(out)];
}

/**
 * Un parámetro de una función de consola (`local imagen="$3"`): el argumento `k` de cada llamada, en el mismo archivo, a
 * la función donde se asigna `nombre` así. Sólo se sigue lo que se puede leer seguro; lo demás sale `null` (no seguida):
 * un argumento que falta; una asignación fuera de una función de varios renglones, en la línea de su definición, o
 * después de un `shift` (el número ya no es el de la llamada); y cualquier otra mención de la función que no sea una
 * llamada que arranca el comando (dentro de `step … --`, de un `$( … )`, después de `until` o de una variable). Una
 * función que nombra otro archivo de los revisados (`otros`: una librería que se carga con `source` y la llaman de
 * afuera) tampoco se sigue. Sin la función o sin llamadas, [].
 */
function argumentosDe(texto, nombre, k, otros) {
  const crudos = texto.split(/\r?\n/);
  const asigna = new RegExp(`(^|\\s)${nombre}=(["']?)\\$\\{?${k}\\}?\\2(\\s|;|$)`);
  const define = /^\s*(?:function\s+)?([A-Za-z_][A-Za-z0-9_-]*)\s*\(\)\s*\{?\s*$|^\s*function\s+([A-Za-z_][A-Za-z0-9_-]*)\s*\{?\s*$/;
  const funciones = new Set();
  let dudosa = false;
  for (let i = 0; i < crudos.length; i++) {
    if (crudos[i].trim().startsWith('#') || !asigna.test(crudos[i])) continue;
    // un `shift` o un `set --` antes de la asignación, en el mismo renglón, también corre los números
    if (/(^|[\s;])(shift|set\s+--)(\s|;|$)/.test(crudos[i].slice(0, crudos[i].search(asigna) + 1))) { dudosa = true; continue; }
    let f = null;
    for (let j = i; j >= 0; j--) {
      // el cierre de otra función antes de la definición: la asignación está afuera
      if (j < i && /^\}\s*$/.test(crudos[j])) break;
      // un `shift` o un `set --` entre la definición y la asignación corre los números
      if (j < i && /(^|[\s;])(shift|set\s+--)(\s|;|$)/.test(crudos[j])) break;
      const m = j < i && crudos[j].match(define);
      if (m) { f = m[1] || m[2]; break; }
    }
    if (f) funciones.add(f); else dudosa = true;
  }
  const out = dudosa ? [null] : [];
  if (!funciones.size) return out;
  const nombra = (t, f) => new RegExp(`(^|[^\\w-])${f.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(t);
  if (otros.some((t) => [...funciones].some((f) => nombra(t, f)))) return [null];
  const escapar = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mencion = new RegExp(`(^|[^\\w-])(${[...funciones].map(escapar).join('|')})(?![\\w-])`, 'g');
  for (const { body } of renglones(texto)) {
    const ts = tokens(body);
    let llamadas = 0;
    let definiciones = 0;
    for (let i = 0; i < ts.length; i++) {
      if (ts[i].comillas || !funciones.has(ts[i].v)) continue;
      // la definición (`f() {`) no es una llamada
      if (ts[i + 1] && ts[i + 1].v === '(') { definiciones++; continue; }
      const inicio = i === 0 || ts[i - 1].separador || ['if', 'then', 'else', 'elif', 'do', '!'].includes(ts[i - 1].v);
      if (!inicio) continue;
      llamadas++;
      const args = [];
      for (let j = i + 1; j < ts.length && !ts[j].separador; j++) args.push(ts[j]);
      out.push(args.length >= k ? args[k - 1].v : null);
    }
    // otra mención que no es una de las llamadas leídas: no se sabe qué le pasa
    if ((body.match(mencion) || []).length > llamadas + definiciones) out.push(null);
  }
  return out;
}

/**
 * Lo que vale una imagen escrita en `archivo`: { literales: [texto], armada: bool, noSeguida: bool }. Sigue las
 * variables hasta tres niveles, y el parámetro de una función hasta sus llamadas (`argumentosDe`); una que se arma en el
 * mismo archivo corta la búsqueda.
 */
// `otros`: los textos de los demás archivos revisados; sin ellos, el parámetro de una función no se sigue
function resolver(imagen, texto, armadas, nivel = 0, otros = null) {
  const img = normal(imagen);
  if (armadas.has(img)) return { literales: [], armada: true, noSeguida: false };
  if (!img.includes('$')) return { literales: [img], armada: false, noSeguida: false };
  if (nivel >= 3) return { literales: [], armada: false, noSeguida: true };
  const m = img.match(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::?-([^}]*))?\}/);
  if (!m) return { literales: [], armada: false, noSeguida: true };
  const valores = valoresDeVariable(texto, m[1]);
  if (!valores.length && m[2] !== undefined) valores.push(m[2]);
  if (!valores.length) return { literales: [], armada: false, noSeguida: true };
  const r = { literales: [], armada: false, noSeguida: false };
  for (const v of valores) {
    const pos = v.match(/^\$\{?([1-9])\}?$/);
    const reemplazos = !pos ? [v] : otros ? argumentosDe(texto, m[1], Number(pos[1]), otros) : [null];
    if (!reemplazos.length) r.noSeguida = true;
    for (const x of reemplazos) {
      if (x === null) { r.noSeguida = true; continue; }
      const s = resolver(img.replace(m[0], x), texto, armadas, nivel + 1, otros);
      r.literales.push(...s.literales);
      r.armada = r.armada || s.armada;
      r.noSeguida = r.noSeguida || s.noSeguida;
    }
  }
  return r;
}

/** El registro de una imagen literal: el primer tramo si tiene forma de registro; si no, Docker Hub. */
function registroDe(img) {
  const primero = img.split('/')[0];
  const conRegistro = img.includes('/') && (/[.:]/.test(primero) || primero === 'localhost');
  return conRegistro ? primero : 'docker.io';
}

/** Qué le falta a una imagen literal para bajar sin corte, o null. */
function juzgarImagen(img) {
  const registro = registroDe(img);
  if (DOCKER_HUB.has(registro)) return 'baja de Docker Hub, que corta sin cuenta («429 Too Many Requests»): usá su copia de public.ecr.aws, mcr.microsoft.com o ghcr.io';
  if (!SIN_CORTE.has(registro)) return `baja de ${registro}, que no está entre los registros sin corte anónimo (${REGISTROS.join(', ')})`;
  if (!HUELLA.test(img)) return 'no está fijada por huella: escribila con `@sha256:<64 hex>`';
  return null;
}

/** Los `--build-arg NOMBRE=valor` que los guiones le pasan a un Dockerfile: [{ archivo, n, valor, armadas }]. */
function buildArgsPara(dockerfile, nombre, guiones, textos) {
  const base = path.posix.basename(dockerfile);
  const out = [];
  for (const rel of guiones) {
    const armadas = armadasEn(textos[rel]);
    for (const { n, body } of renglones(textos[rel])) {
      if (!body.includes('docker')) continue;
      for (const d of llamadasADocker(body)) {
        if (d.sub !== 'build') continue;
        const files = valoresDe(d.args, ['-f', '--file']);
        if (!files.some((f) => f === dockerfile || f.endsWith(`/${base}`))) continue;
        for (const a of valoresDe(d.args, ['--build-arg'])) {
          if (a.startsWith(`${nombre}=`)) out.push({ archivo: rel, n, valor: a.slice(nombre.length + 1), texto: textos[rel], armadas });
        }
      }
    }
  }
  return out;
}

/**
 * Las llamadas a la pieza común de un renglón: [{ deArchivo, imagen }]. `deArchivo`: la llamada con `--file`
 * (no baja una imagen nombrada: baja las bases de un Dockerfile, que se juzga solo). `imagen`: el primer argumento, o
 * null si falta o es otra opción. Un texto con espacios que termina en el nombre de la pieza (un mensaje) no es una llamada.
 */
function llamadasALaPieza(body) {
  const ts = tokens(body);
  const out = [];
  for (let i = 0; i < ts.length; i++) {
    if (ts[i].separador || /\s/.test(ts[i].v) || !LLAMA_A_LA_PIEZA.test(ts[i].v)) continue;
    const args = [];
    for (let j = i + 1; j < ts.length && !ts[j].separador; j++) args.push(ts[j]);
    // --file juzga su Dockerfile aparte; --sources sólo imprime las fuentes de la pieza, no baja nada
    if (args[0] && (args[0].v === '--file' || args[0].v === '--sources')) out.push({ deArchivo: true, imagen: null });
    else out.push({ deArchivo: false, imagen: args[0] && !args[0].v.startsWith('-') ? args[0].v : null });
  }
  return out;
}

/**
 * Las fuentes de la pieza común, en sus dos pares (FUENTES_DE_LA_PIEZA): la principal (`PRINCIPAL=`, `TRIVY=`) tiene que
 * ser de un registro sin corte anónimo, y los respaldos (`RESPALDOS="…"`, `TRIVY_BACKUPS="…"`, separados por espacios)
 * sólo de los registros que ese par admite, todas con su registro escrito y cada una con un solo valor. Devuelve lo que
 * está mal: [{ n, imagen, que }].
 */
function revisarPieza(texto) {
  const out = [];
  const renglonDe = (nombre) => (renglones(texto).find((l) => l.body.startsWith(`${nombre}=`)) || { n: 0 }).n;
  for (const { main, backups, allowed } of FUENTES_DE_LA_PIEZA) {
    const principal = valoresDeVariable(texto, main);
    const respaldos = valoresDeVariable(texto, backups);
    if (principal.length !== 1 || !CON_REGISTRO.test(principal[0])) {
      out.push({ n: renglonDe(main), imagen: principal.join(' ') || main, que: 'la principal tiene que estar escrita una vez, con su registro' });
    } else if (!SIN_CORTE.has(registroDe(principal[0]))) {
      out.push({ n: renglonDe(main), imagen: principal[0], que: `la principal no es de un registro sin corte anónimo (${REGISTROS.join(', ')})` });
    }
    const lista = respaldos.length === 1 ? respaldos[0].split(/\s+/).filter(Boolean) : [];
    if (!lista.length) out.push({ n: renglonDe(backups), imagen: backups, que: 'los respaldos tienen que estar escritos una vez' });
    for (const x of lista) {
      if (!CON_REGISTRO.test(x)) out.push({ n: renglonDe(backups), imagen: x, que: 'un respaldo sin su registro escrito' });
      else if (!allowed.has(registroDe(x))) out.push({ n: renglonDe(backups), imagen: x, que: `un respaldo de ${registroDe(x)}: sólo valen ${[...allowed].join(', ')}` });
    }
  }
  // fuera de esas listas la pieza no nombra ningún registro: uno escrito en otro renglón no pasaría por el juicio
  for (const { n, body } of renglones(texto)) {
    if (FUENTES_DE_LA_PIEZA.some(({ main, backups }) => body.startsWith(`${main}=`) || body.startsWith(`${backups}=`))) continue;
    for (const m of body.matchAll(/(?:^|[\s"'=(])([a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s"'$)]*)/g)) {
      out.push({ n, imagen: m[1], que: 'un registro escrito fuera de las listas de fuentes' });
    }
  }
  return out;
}

/**
 * Las imágenes de la CI: { malas: [{ archivo, n, imagen, que }], noSeguidas: [{ archivo, n, imagen }],
 * armadas: [{ archivo, n, imagen }], buenas: [{ archivo, n, imagen, literal }] }.
 */
function revisarImagenes(clases, textos) {
  const r = { malas: [], noSeguidas: [], armadas: [], buenas: [] };
  const guionesQueArman = [...clases.workflows, ...clases.guiones, ...clases.guionesDePrueba];
  // `orden`: en qué orden se leyó cada imagen (renglón y, dentro de él, de izquierda a derecha; las de una función, en el
  // orden de sus llamadas). `sub`: el subcomando de docker, si vino de uno
  let orden = 0;
  const juzgar = (archivo, n, imagen, s, sub = null, extra = {}) => {
    if (s.armada) r.armadas.push({ archivo, n, imagen });
    if (s.noSeguida) r.noSeguidas.push({ archivo, n, imagen });
    for (const literal of s.literales) {
      const que = juzgarImagen(literal);
      if (que) r.malas.push({ archivo, n, imagen: literal, que, orden: orden++, sub, ...extra });
      else r.buenas.push({ archivo, n, imagen, literal, orden: orden++, sub, ...extra });
    }
  };
  for (const rel of clases.dockerfiles) {
    const etapas = new Set();
    for (const { n, body } of renglones(textos[rel])) {
      // `COPY --from=<imagen>` baja esa imagen, salvo que nombre una etapa del mismo archivo o su número
      const copia = body.match(/^COPY\s+(?:--\S+\s+)*?--from=(\S+)/i);
      if (copia && !etapas.has(copia[1].toLowerCase()) && !/^\d+$/.test(copia[1])) juzgar(rel, n, copia[1], resolver(copia[1], textos[rel], new Set()));
      const m = body.match(/^FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i);
      if (!m) continue;
      const img = m[1];
      if (m[2]) etapas.add(m[2].toLowerCase());
      if (img === 'scratch' || etapas.has(img.toLowerCase()) && img !== m[2]) continue;
      const v = img.match(/^\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?$/);
      if (v && !valoresDeVariable(textos[rel], v[1]).length) {
        // el ARG sin valor: lo pasa un guion con --build-arg; armada allí si el valor es una imagen que ese guion arma
        const pasados = buildArgsPara(rel, v[1], guionesQueArman, textos);
        if (!pasados.length) { r.noSeguidas.push({ archivo: rel, n, imagen: img }); continue; }
        for (const p of pasados) juzgar(rel, n, img, resolver(p.valor, p.texto, p.armadas));
        continue;
      }
      juzgar(rel, n, img, resolver(img, textos[rel], new Set()));
    }
  }
  for (const rel of [...clases.workflows, ...clases.guiones, ...clases.guionesDePrueba]) {
    const texto = textos[rel];
    // la pieza común baja la imagen que recibe: lo suyo son sus fuentes (las llamadas se juzgan donde están)
    if (rel === PIEZA) {
      for (const p of revisarPieza(texto)) r.malas.push({ archivo: rel, n: p.n, imagen: p.imagen, que: p.que, orden: orden++, sub: null });
      continue;
    }
    if (!/docker|image:|container:|pull-pinned-image/.test(texto)) continue;
    const armadas = armadasEn(texto);
    const otros = Object.keys(textos).filter((o) => o !== rel).map((o) => textos[o]);
    for (const { n, body } of renglones(texto)) {
      if (!/docker|image:|container:|pull-pinned-image/.test(body)) continue;
      // una llamada a la pieza común: como el `docker pull` de la imagen que recibe (con --file, nada: el Dockerfile se
      // juzga solo). Marcada: no habilita un respaldo suelto más abajo, que sigue pidiendo su `docker pull` bueno
      for (const l of llamadasALaPieza(body)) {
        if (l.deArchivo) continue;
        if (!l.imagen) { r.noSeguidas.push({ archivo: rel, n, imagen: 'pull-pinned-image.sh sin imagen legible' }); continue; }
        juzgar(rel, n, l.imagen, resolver(l.imagen, texto, armadas, 0, otros), 'pull', { porLaPieza: true });
      }
      if (clases.workflows.includes(rel)) {
        // `image:`, `container:` corto o `uses: docker://`, con o sin comentario al final; una que no se puede leer
        // (una expresión `${{ … }}`, por ejemplo) cuenta como no seguida, no se salta
        const clave = body.match(/^-?\s*(image|container|uses):\s*(\S.*)$/);
        const valor = clave && clave[2].replace(/\s+#.*$/, '').trim().replace(/^(['"])(.*)\1$/, '$2');
        if (clave && (clave[1] !== 'uses' || valor.startsWith('docker://'))) {
          const img = valor.replace(/^docker:\/\//, '').replace(/^(['"])(.*)\1$/, '$2');
          if (/\s|\$\{\{/.test(img)) r.noSeguidas.push({ archivo: rel, n, imagen: img });
          else juzgar(rel, n, img, resolver(img, texto, armadas, 0, otros));
        }
      }
      for (const d of llamadasADocker(body)) {
        if (!['run', 'create', 'pull'].includes(d.sub)) continue;
        const img = primerArgumento(d.args);
        if (!img) { r.noSeguidas.push({ archivo: rel, n, imagen: `docker ${d.sub} sin imagen legible` }); continue; }
        juzgar(rel, n, img.v, resolver(img.v, texto, armadas, 0, otros), d.sub);
      }
    }
  }
  // un respaldo: un `docker pull` de mirror.gcr.io o de Docker Hub con la misma huella que un `docker pull` bueno del
  // mismo archivo leído antes (T-1782: si public.ecr.aws niega, bash 3.2 baja de ahí). La huella es el contenido, así que
  // es la misma imagen. La buena va antes: si no, el respaldo sería la principal y volvería el corte de Docker Hub. Un
  // `docker run` o `docker create` de esos registros, sin la buena antes, con otra huella o de otro registro, sigue siendo
  // mala. Límite: no lee la cadena de `||`, así que un `docker pull` aparte, más abajo, con la misma huella también pasa;
  // y una variable asignada dos veces (la copia de ECR y después Docker Hub) da las dos, y la segunda pasa como respaldo
  const huellaDe = (img) => (img.match(HUELLA) || [''])[0];
  r.respaldos = r.malas.filter((m) => m.sub === 'pull' && !m.porLaPieza && HUELLA.test(m.imagen) && RESPALDOS.has(registroDe(m.imagen))
    && r.buenas.some((b) => b.sub === 'pull' && !b.porLaPieza && b.archivo === m.archivo && b.orden < m.orden && huellaDe(b.literal) === huellaDe(m.imagen)));
  r.malas = r.malas.filter((m) => !r.respaldos.includes(m));
  return r;
}

// ── la línea de base ──────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Contra la línea de base: { nuevos: [texto], sobran: [texto] }. `hallazgos`: { categoria → [{ archivo, n, … }] }.
 * `existe(rel)`: si el archivo está en el árbol.
 */
function contraLaBase(hallazgos, base, existe) {
  const nuevos = [];
  const sobran = [];
  // una entrada mal escrita no exime nada en silencio: es un rojo
  for (const [cat, entradas] of Object.entries(base)) {
    if (cat.startsWith('__')) continue;
    if (!CATEGORIAS.includes(cat) || !Array.isArray(entradas)) { nuevos.push(`línea de base mal escrita: «${cat}» no es una de ${CATEGORIAS.join(', ')}`); continue; }
    const vistos = new Set();
    for (const e of entradas) {
      if (e && vistos.has(e.archivo)) nuevos.push(`línea de base mal escrita en «${cat}»: ${e.archivo} está dos veces (va una sola entrada por archivo)`);
      if (e) vistos.add(e.archivo);
      const ok = e && typeof e.archivo === 'string' && e.archivo !== '' && Number.isInteger(e.cuantas) && e.cuantas >= 1 &&
        typeof e.motivo === 'string' && e.motivo.trim() !== '';
      if (!ok) nuevos.push(`línea de base mal escrita en «${cat}»: ${JSON.stringify(e)} (pide archivo, cuantas entero de 1 o más, y motivo)`);
    }
  }
  for (const [cat, lista] of Object.entries(hallazgos)) {
    const anotados = new Map((base[cat] || []).map((e) => [e.archivo, e]));
    const porArchivo = new Map();
    for (const h of lista) porArchivo.set(h.archivo, [...(porArchivo.get(h.archivo) || []), h]);
    for (const [archivo, hs] of porArchivo) {
      const tope = anotados.has(archivo) ? anotados.get(archivo).cuantas : 0;
      if (hs.length > tope) {
        nuevos.push(`${cat}: ${archivo} tiene ${hs.length} y la línea de base anota ${tope}:\n${hs.map((h) => `      renglón ${h.n}: ${h.que || h.imagen}`).join('\n')}`);
      }
    }
    for (const [archivo, e] of anotados) {
      if (!existe(archivo)) { sobran.push(`${cat}: ${archivo} ya no existe: sacá su entrada`); continue; }
      const hay = (porArchivo.get(archivo) || []).length;
      if (hay < e.cuantas) sobran.push(`${cat}: ${archivo} tiene ${hay} y la línea de base anota ${e.cuantas}: bajala a ${hay}${hay ? '' : ' (sacá la entrada)'}`);
    }
  }
  return { nuevos, sobran };
}

const leerBase = (raiz) => JSON.parse(fs.readFileSync(path.join(raiz, BASE), 'utf8'));

/** Lo de toda la CI de un árbol, contra su línea de base. */
function revisarElArbol(raiz) {
  const { clases, textos } = leerLaCi(raiz);
  const descargas = descargasSinReintento(clases, textos);
  const imgs = revisarImagenes(clases, textos);
  const hallazgos = { descargas, imagenes: imgs.malas, no_seguidas: imgs.noSeguidas };
  return { clases, textos, imgs, hallazgos, ...contraLaBase(hallazgos, leerBase(raiz), (rel) => fs.existsSync(path.join(raiz, rel))) };
}

// ── las pruebas ───────────────────────────────────────────────────────────────────────────────────────────────────────

const CI = '.github/workflows/ci.yml';

/** Las clases y los textos del árbol real, con uno de sus archivos cambiado (o sumado). */
function conCopia(real, rel, texto, clase) {
  const textos = { ...real.textos, [rel]: texto };
  const clases = { ...real.clases };
  if (clase && !clases[clase].includes(rel)) clases[clase] = [...clases[clase], rel];
  return { clases, textos };
}

test('el árbol se mira de verdad: el ci.yml, Dockerfile y guiones @story-10.33 @ac-22 @ac-25', () => {
  const { clases } = leerLaCi(RAIZ);
  assert.ok(clases.workflows.includes(CI), `no encontré ${CI}: sin él esta prueba no mira nada`);
  assert.ok(clases.dockerfiles.length > 0, 'no encontré ningún Dockerfile en scripts/');
  assert.ok(clases.guiones.length > 0, 'no encontré ningún guion de consola en scripts/ci/');
});

/** Los `actions/checkout` de un flujo: { line, cap, jobCap }, con los minutos del paso y los de su trabajo (null: no los dice). */
function checkoutSteps(text) {
  const out = [];
  let jobCap = null;
  let step = null;
  text.split(/\r?\n/).forEach((row, i) => {
    if (/^ {2}[\w-]+:/.test(row)) { jobCap = null; step = null; }
    if (/^ {6}-(?:\s|$)/.test(row)) step = { line: i + 1, cap: null, jobCap, listed: false };
    const minutes = /^( {4}| {8}| {6}- )timeout-minutes: (\d+)\s*(?:#.*)?$/.exec(row);
    if (minutes && minutes[1].length === 4) jobCap = Number(minutes[2]);
    else if (minutes && step) step.cap = Number(minutes[2]);
    if (step && !step.listed && /^(?: {8}| {6}- )uses: actions\/checkout@/i.test(row)) { step.listed = true; out.push(step); }
  });
  return out;
}
const uncapped = (text) => checkoutSteps(text).filter((c) => !(c.cap > 0 && c.cap < c.jobCap)).map((c) => c.line);

// 🔴 Falla con: un checkout sin tope propio, o con uno que no corta antes que el del trabajo.
test('T30 CiCheckout_OwnTimeout @ficha-T-2416', () => {
  for (const rel of [CI, '.github/workflows/code-scanning.yml']) {
    const text = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    const uses = text.split('\n').filter((row) => !/^\s*#/.test(row) && /actions\/checkout@/i.test(row));
    assert.ok(uses.length > 0, `no encontré ningún checkout en ${rel}: esta prueba no mira nada`);
    assert.strictEqual(checkoutSteps(text).length, uses.length, `${rel}: hay un checkout escrito de una forma que no sé leer`);
    assert.deepStrictEqual(uncapped(text), [], `${rel}: el checkout de esos renglones va con \`timeout-minutes\` propio, menor que el del trabajo`);
    // el lector ve cada uno: sin su tope, o con el del trabajo, nombra ése y ningún otro
    checkoutSteps(text).forEach((c, k) => {
      const rows = text.split('\n');
      const at = rows.findIndex((row, i) => i >= c.line && /^ {8}timeout-minutes: /.test(row));
      const without = rows.filter((_, i) => i !== at).join('\n');
      assert.deepStrictEqual(uncapped(without), [c.line], `${rel}: el checkout ${k + 1} sin tope`);
      rows[at] = `        timeout-minutes: ${c.jobCap}`;
      assert.deepStrictEqual(uncapped(rows.join('\n')), [c.line], `${rel}: el checkout ${k + 1} con el tope del trabajo`);
    });
  }
  // un paso que abre con el guion solo no hereda el tope del anterior
  const alone = ['jobs:', '  a:', '    timeout-minutes: 50', '    steps:', '      - run: x', '        timeout-minutes: 5', '      -', '        uses: actions/checkout@v7'];
  assert.deepStrictEqual(uncapped(alone.join('\n')), [7]);
});

/** Los trabajos de un flujo que bajan el código, con sus pasos en orden: cada uno, sus claves tal cual y su `run` entero. */
function jobsWithCode(text) {
  const jobs = [];
  let step = null;
  let key = '';
  for (const row of text.split(/\r?\n/)) {
    if (/^\s*#/.test(row)) continue;
    const job = /^ {2}([\w-]+):\s*$/.exec(row);
    if (job) { jobs.push({ id: job[1], steps: [] }); step = null; continue; }
    if (/^ {6}- /.test(row) && jobs.length) { step = { run: '' }; jobs[jobs.length - 1].steps.push(step); }
    const pair = /^ {6}(?:- | {2})([\w-]+):(?: (.*))?$/.exec(row);
    if (pair && step) { key = pair[1]; step[key] = pair[2] === '|' ? '' : (pair[2] || ''); }
    else if (step && key === 'run' && /^ {10}/.test(row)) step.run += `${row.slice(10)}\n`;
  }
  return jobs.filter((j) => j.steps.some(isCheckout));
}
const isCheckout = (step) => /^actions\/checkout@/.test(step.uses || '');

/**
 * Qué pasos corre la plataforma si las descargas dan `results`, en orden, y si el trabajo queda en rojo. Las condiciones
 * que no son de la descarga cuentan como cumplidas; un paso sin `failure()` ni `always()` no corre después de un rojo.
 */
function simulate(steps, results) {
  const outcome = {};
  const ran = [];
  let failed = false;
  const left = [...results];
  for (const step of steps) {
    const when = step.if || '';
    const previous = /^steps\.(code-\d)\.outcome == 'failure'$/.exec(when);
    const runs = /\balways\(\)/.test(when) || (/\bfailure\(\)/.test(when) ? failed : !failed && (!previous || outcome[previous[1]] === 'failure'));
    const result = !runs ? 'skipped' : isCheckout(step) ? left.shift() : 'success';
    if (runs) ran.push(step);
    if (step.id) outcome[step.id] = result;
    if (result === 'failure' && step['continue-on-error'] !== 'true') failed = true;
  }
  return { ran, failed };
}

// 🔴 Falla con: un trabajo que no repite la descarga, que la repite sin carpeta nueva o sin dejar el aviso para contarla, que
//    sale verde con las tres descargas fallidas, o que después de eso corre algo más que mostrar los registros.
test('T31 CiCheckout_ThreeTriesThenRed @ficha-T-2416', () => {
  for (const rel of [CI, '.github/workflows/code-scanning.yml']) {
    const text = fs.readFileSync(path.join(RAIZ, rel), 'utf8');
    // la cobertura no decide nada: baja el código una vez, y si no puede no mide
    const jobs = jobsWithCode(text).filter((j) => j.id !== 'coverage-xml');
    assert.ok(jobs.length > 0, `no encontré ningún trabajo que baje el código en ${rel}: esta prueba no mira nada`);
    for (const { id, steps } of jobs) {
      for (const results of [['success'], ['failure', 'success'], ['failure', 'failure', 'success'], ['failure', 'failure', 'failure']]) {
        const label = `${rel}, ${id}, descargas: ${results.join(', ')}`;
        const { ran, failed } = simulate(steps, results);
        const tries = ran.filter(isCheckout);
        assert.strictEqual(tries.length, results.length, label);
        assert.strictEqual(failed, results[results.length - 1] === 'failure', label);
        // entre un intento y el siguiente, un solo paso: el aviso y la carpeta nueva
        const between = ran.slice(ran.indexOf(tries[0]), ran.indexOf(tries[tries.length - 1])).filter((s) => !isCheckout(s));
        assert.strictEqual(between.length, results.length - 1, label);
        between.forEach((s, n) => assert.match(s.run, new RegExp(`^echo "::warning::descarga del código: el intento ${n + 1} .*\\nrm -f git-credentials-\\*\\.config\\nmv .*stuck-checkout-${n + 1}"\\nmkdir `), label));
        const after = ran.slice(ran.indexOf(tries[tries.length - 1]) + 1);
        if (failed) assert.deepStrictEqual(after.filter((s) => !(s.if === 'failure()' && /^La salida completa de cada paso/.test(s.name))), [], `${label}: corre algo sin el código`);
        else assert.ok(after.length > 0, `${label}: no corre nada después`);
      }
      // si el tercero también pudiera fallar sin rojo, esta prueba lo ve
      const loose = steps.map((s) => (isCheckout(s) ? { ...s, 'continue-on-error': 'true' } : s));
      assert.strictEqual(simulate(loose, ['failure', 'failure', 'failure']).failed, false, 'la simulación no distingue un intento que tapa su rojo');
    }
  }
});

// 🔴 Falla con: un paso de limpieza que deja algo de la descarga trabada en la carpeta nueva, o que usa la misma: el git
//    trabado, que sigue vivo, escribe ahí cuando revive.
test('T32 EndlessDownload_NextTryStartsClean @ficha-T-2416', async (t) => {
  const http = require('http');
  const { spawn, spawnSync } = require('child_process');
  const WIN = process.platform === 'win32';
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'ci-downloads-trabada-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(dir, 'gitconfig'), LC_ALL: 'C',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];
  fs.writeFileSync(env.GIT_CONFIG_GLOBAL, '[user]\n\tname = lab\n\temail = lab@example.invalid\n');
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', ...args], { cwd, env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
    assert.strictEqual(r.status, 0, `git ${args[0]}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const origin = path.join(dir, 'origen');
  fs.mkdirSync(origin);
  git(origin, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(origin, 'grande.bin'), require('crypto').randomBytes(400000));
  git(origin, 'add', '-A');
  git(origin, 'commit', '-qm', 'uno');
  // el servidor http que trae git; mientras `stuck`, se guarda la respuesta que trae los archivos y no la manda nunca
  let stuck = true;
  let revive = null;
  const server = http.createServer((q, r) => {
    const { pathname, search } = new URL(q.url, 'http://lab');
    const p = spawn('git', ['http-backend'], { windowsHide: true, env: { ...env, GIT_PROJECT_ROOT: dir, GIT_HTTP_EXPORT_ALL: '1', PATH_INFO: pathname, QUERY_STRING: search.slice(1),
      REQUEST_METHOD: q.method, CONTENT_TYPE: q.headers['content-type'] || '', HTTP_CONTENT_ENCODING: q.headers['content-encoding'] || '', GIT_PROTOCOL: q.headers['git-protocol'] || '' } });
    const parts = [];
    p.stdout.on('data', (d) => parts.push(d));
    p.on('close', () => {
      const all = Buffer.concat(parts);
      const at = all.indexOf('\r\n\r\n');
      const head = all.subarray(0, at).toString().split('\r\n').map((l) => l.split(': '));
      const body = all.subarray(at + 4);
      const send = () => {
        r.writeHead(Number((head.find(([k]) => k === 'Status') || ['', '200'])[1].slice(0, 3)), Object.fromEntries(head.filter(([k]) => k !== 'Status')));
        r.end(body);
      };
      if (stuck && body.length > 200000) revive = send; else send();
    });
    p.stdin.on('error', () => { /* git cortó y su pedido quedó a medias */ });
    q.pipe(p.stdin);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.closeAllConnections(); server.close(); });
  // las dos carpetas que da la plataforma. Un intento es lo que hace actions/checkout: un repo vacío y git fetch; cada uno
  // guarda las ramas con su nombre, para ver quién escribió qué
  const [workspace, temp] = ['trabajo', 'temporal'].map((n) => path.join(dir, n));
  for (const d of [workspace, temp]) fs.mkdirSync(d);
  const download = (name) => {
    git(workspace, 'init', '-q');
    const p = spawn('git', ['-c', 'protocol.version=2', 'fetch', '--no-tags', '--prune', '--no-recurse-submodules', `http://127.0.0.1:${server.address().port}/origen/.git`, `+refs/heads/*:refs/remotes/${name}/*`],
      { cwd: workspace, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    return { p, ended: new Promise((done) => { p.on('close', (code) => done({ code, err })); }) };
  };
  const first = download('primero');
  for (let k = 0; k < 600 && !revive && first.p.exitCode === null; k++) await new Promise((done) => { setTimeout(done, 100); });
  assert.ok(revive && first.p.exitCode === null, `la descarga no se quedó esperando: esta prueba no mide nada (salió ${first.p.exitCode})`);
  // el corte del paso: en Linux el git trabado sigue vivo (así quedó en la CI); en Windows la plataforma mata el árbol entero
  if (WIN) { spawnSync('taskkill', ['/T', '/F', '/PID', String(first.p.pid)], { windowsHide: true, timeout: 15000 }); await first.ended; }
  // el paso de limpieza, sacado del ci.yml real y corrido como lo corre la plataforma
  const clean = jobsWithCode(fs.readFileSync(path.join(RAIZ, CI), 'utf8'))[0].steps.find((s) => /stuck-checkout-1/.test(s.run));
  assert.strictEqual(clean['working-directory'], '${{ runner.temp }}', 'desde adentro de la carpeta, Windows no la deja mover');
  // checkout guarda ahí la credencial, con este nombre, y la borra al terminar: el intento cortado no llega (visto en la CI)
  const credential = path.join(temp, 'git-credentials-0f0f0f0f-aaaa-bbbb-cccc-000000000000.config');
  fs.writeFileSync(credential, '[http]\n');
  const done = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', clean.run], { cwd: temp, env: { ...env, GITHUB_WORKSPACE: workspace, RUNNER_TEMP: temp }, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.strictEqual(done.status, 0, done.stderr);
  assert.deepStrictEqual(fs.readdirSync(workspace), [], 'la carpeta nueva no está vacía');
  assert.ok(!fs.existsSync(credential), 'la credencial del intento cortado quedó al alcance de lo que corre después');
  // el segundo intento trae todo
  stuck = false;
  const second = await download('segundo').ended;
  assert.strictEqual(second.code, 0, second.err);
  const refs = git(workspace, 'for-each-ref');
  assert.strictEqual(git(workspace, 'rev-parse', 'refs/remotes/segundo/main'), git(origin, 'rev-parse', 'HEAD'));
  if (!WIN) {
    // el trabado revive y termina: escribe en la carpeta apartada, y la nueva no cambia
    revive();
    const late = await first.ended;
    assert.strictEqual(late.code, 0, late.err);
    assert.match(git(path.join(temp, 'stuck-checkout-1'), 'for-each-ref'), /refs\/remotes\/primero\/main$/);
  }
  assert.strictEqual(git(workspace, 'for-each-ref'), refs, 'el intento trabado escribió en la carpeta nueva');
  git(workspace, 'fsck', '--full', '--strict');
});

test('T26 CiDownloads_SinReintento_Rojo @story-10.33 @ac-22 @ac-24', async (t) => {
  const real = revisarElArbol(RAIZ);

  await t.test('el árbol real pasa contra su línea de base', () => {
    assert.deepStrictEqual(real.nuevos.filter((x) => x.startsWith('descargas')), [], 'descargas sin reintento que la línea de base no tiene');
    assert.deepStrictEqual(real.sobran.filter((x) => x.startsWith('descargas')), [], `la línea de base sólo baja (${BASE})`);
    assert.deepStrictEqual(real.hallazgos.descargas.filter((h) => h.archivo === CI), [], 'el ci.yml no tiene descargas sin reintento');
  });

  await t.test('un go install fuera del bucle de intentos da rojo con archivo y renglón', () => {
    const texto = real.textos[CI].replace(/(go install "[^"]*") && break\n/, '$1\n');
    assert.notStrictEqual(texto, real.textos[CI], 'el ci.yml no tiene el go install de shfmt dentro de su bucle');
    const { clases, textos } = conCopia(real, CI, texto);
    const malas = descargasSinReintento(clases, textos).filter((h) => h.archivo === CI);
    assert.strictEqual(malas.length, 1);
    assert.match(malas[0].que, /go install` sin reintento/);
    assert.ok(texto.split('\n')[malas[0].n - 1].includes('go install'), `renglón ${malas[0].n}`);
    const { nuevos } = contraLaBase({ descargas: descargasSinReintento(clases, textos) }, leerBase(RAIZ), () => true);
    assert.ok(nuevos.some((x) => x.includes(CI) && x.includes(`renglón ${malas[0].n}`)), nuevos.join('\n'));
  });

  await t.test('un curl sin --retry da rojo con archivo y renglón; con --retry o por with-retry.js, no', () => {
    const base = real.textos[CI];
    const ancla = '        run: npm ci --ignore-scripts';
    assert.ok(base.includes(ancla));
    for (const [linea, rojo] of [
      ['curl -fsSL -o x https://example.org/x', true],
      ['curl --retry 3 -fsSL -o x https://example.org/x', false],
      ['node scripts/ci/with-retry.js --tries 3 --pause 5 -- curl -fsSL -o x https://example.org/x', false],
    ]) {
      const texto = base.replace(ancla, `        run: ${linea} && npm ci --ignore-scripts`);
      const { clases, textos } = conCopia(real, CI, texto);
      const malas = descargasSinReintento(clases, textos).filter((h) => h.archivo === CI);
      assert.strictEqual(malas.length, rojo ? 1 : 0, linea);
      if (rojo) assert.match(malas[0].que, /curl` sin `--retry N`/);
    }
  });

  await t.test('el cuerpo de un heredoc no se mira, y lo que sigue a su cierre sí (sangrado o no, o un << entre comillas)', () => {
    const wf = '.github/workflows/heredoc-de-prueba.yml';
    const yml = [
      'jobs:', '  x:', '    steps:', '      - run: |',
      "          cat > a.sh <<'EOF'", '          curl -fsSL https://example.org/dentro', '          EOF',
      '          curl -fsSL https://example.org/despues',
      '          echo "un <<\'EOF\' en un texto"', '          curl -fsSL https://example.org/tras-texto',
      '          cat <<NUNCA', '          curl -fsSL https://example.org/sin-cierre',
    ].join('\n');
    const { clases, textos } = conCopia(real, wf, yml, 'workflows');
    const malas = descargasSinReintento(clases, textos).filter((h) => h.archivo === wf).map((h) => h.n);
    assert.deepStrictEqual(malas, [8, 10, 12]);
  });

  await t.test('un mensaje o un comentario que nombra curl no cuenta; un curl dentro de "$(…)" sí', () => {
    const rel = 'scripts/ci/mensajes-de-prueba.sh';
    const sh = [
      '#!/usr/bin/env bash',
      'echo "no hubo respuesta (curl salió $rc)"',
      'f() { # <salida de curl>',
      'TAM=1   # lo que cuenta curl',
      'R="$(curl -s https://example.org/x)"',
    ].join('\n');
    const { clases, textos } = conCopia(real, rel, sh, 'guiones');
    assert.deepStrictEqual(descargasSinReintento(clases, textos).filter((h) => h.archivo === rel).map((h) => h.n), [5]);
  });

  await t.test('una descarga que corre entre comillas, tras una comilla sin cerrar o después del ayudante da rojo', () => {
    const ayudante = 'node scripts/ci/with-retry.js --tries 3 --pause 5 --';
    for (const [linea, rojo] of [
      ['- run: "curl -fsSL https://example.org/x"', true],
      ["run: 'go install example.org/x@v1'", true],
      ['bash -c "curl -fsSL https://example.org/x"', true],
      ['echo "sin cerrar; curl -fsSL https://example.org/x', true],
      [`${ayudante} true; curl -fsSL https://example.org/x`, true],
      [`${ayudante} true && docker pull public.ecr.aws/x/y`, true],
      ['bash -lc "cd x && curl -fsSL https://example.org/x"', true],
      [`${ayudante} true & curl -fsSL https://example.org/x`, true],
      [`${ayudante} curl --retry 3 -o x "$(curl -s https://example.org/version)"`, true],
      ['curl --retry 3 -fsSL https://example.org/a & curl -fsSL https://example.org/b', true],
      ['docker image pull public.ecr.aws/x/y', true],
      ['curl --retry 3 -fsSL https://example.org/x > x 2>&1 && echo listo', false],
      [`${ayudante} bash -c "curl -fsSL https://example.org/x; curl -fsSL https://example.org/y"`, false],
      ['echo "no pude bajar con curl; probá de nuevo"', false],
    ]) {
      assert.strictEqual(downloadWithoutRetry(linea) !== null, rojo, linea);
    }
  });

  await t.test('un reintento de cero no cuenta como reintento', () => {
    for (const [linea, rojo] of [
      ['curl --retry 0 -fsSL https://example.org/x', true],
      ['wget --tries=1 https://example.org/x', true],
      ['Invoke-WebRequest -MaximumRetryCount 0 -Uri https://example.org/x', true],
      ['curl --retry 2 -fsSL https://example.org/x', false],
      ['wget --tries=3 https://example.org/x', false],
      ['Invoke-WebRequest -MaximumRetryCount 3 -Uri https://example.org/x', false],
    ]) {
      assert.strictEqual(downloadWithoutRetry(linea) !== null, rojo, linea);
    }
  });

  await t.test('un bucle de intentos sin salida con error en el último intento no cuenta', () => {
    const cabeza = ['for intento in 1 2 3; do'];
    const linea = 'go install example.org/x@v1 && break';
    assert.notStrictEqual(downloadWithoutRetry(linea, cabeza, ['sleep $((intento * 20))', 'done']), null, 'sin salida: el bucle termina en 0');
    assert.notStrictEqual(downloadWithoutRetry(linea, cabeza), null, 'sin los renglones de después no se sabe si sale con error');
    assert.strictEqual(downloadWithoutRetry(linea, cabeza, ['if [ "${intento}" = 3 ]; then exit 1; fi', 'sleep 5', 'done']), null);
    assert.strictEqual(downloadWithoutRetry(linea, cabeza, ['[ "${intento}" = 3 ] && return 1', 'done']), null);
    const sale = ['if [ "${intento}" = 3 ]; then exit 1; fi', 'done'];
    assert.strictEqual(downloadWithoutRetry('docker pull a && docker pull b && break', cabeza, sale), null, 'la cadena de && antes del break se reintenta entera');
    assert.notStrictEqual(downloadWithoutRetry('curl -fsSL https://example.org/a; true && break', cabeza, sale), null, 'lo que va antes de un «;» no se reintenta');
    assert.notStrictEqual(downloadWithoutRetry(linea, cabeza, ['sleep 5; done', 'exit 1']), null, 'un exit después del done no es del bucle');
    assert.notStrictEqual(downloadWithoutRetry(linea, cabeza, ['[ "${intento}" = 1 ] && exit 1', 'done']), null, 'la salida tiene que ser la del último intento');
    assert.notStrictEqual(downloadWithoutRetry('for intento in 1 2 3; do go install example.org/x@v1 && break; sleep 1; done; exit 1'), null, 'en un renglón, el exit después del done no cuenta');
    assert.strictEqual(downloadWithoutRetry('for intento in 1 2 3; do go install example.org/x@v1 && break; [ "$intento" -eq 3 ] && exit 1; done'), null);
  });

  await t.test('un guion de scripts/ci/ con un docker pull sin reintento da rojo', () => {
    const rel = 'scripts/ci/bajar-imagen-de-prueba.sh';
    const { clases, textos } = conCopia(real, rel, '#!/usr/bin/env bash\ndocker pull public.ecr.aws/x/y@sha256:' + 'a'.repeat(64) + '\n', 'guiones');
    const malas = descargasSinReintento(clases, textos).filter((h) => h.archivo === rel);
    assert.deepStrictEqual(malas.map((h) => h.n), [2]);
  });

  await t.test('el paso de shfmt dice que la red no contestó', () => {
    const nuevo = /^ *if \[ "\$\{intento\}" = 3 \]; then echo "::error::la red no contestó después de 3 intentos: no pude bajar shfmt \$\{SHFMT_VERSION\}"; exit 1; fi$/gm;
    assert.strictEqual((real.textos[CI].match(nuevo) || []).length, 2, 'los dos pasos de shfmt (checks y windows-pr) dicen que la red no contestó');
  });

  await t.test('el paso de shellcheck y bash 3.2 avisa, reintenta y comprueba la suma: sin algo de eso, rojo', () => {
    const texto = real.textos[CI];
    /** Lo que le falta al paso, o []. */
    const falta = (yml) => Object.entries({
      'el bucle de tres': /for intento in 1 2 3; do\n\s+curl -fsSL --max-time 120 -o "\$\{RUNNER_TEMP\}\/shellcheck\.tar\.xz" "\$\{GITHUB_SERVER_URL\}\/koalaman\/shellcheck\/releases\//,
      'el aviso': /= 3 \]; then echo "::warning::shellcheck: la página de versiones no contestó en 3 intentos"; return 1; fi/,
      'la suma': /\n\s+echo "[0-9a-f]{64} {2}\$\{RUNNER_TEMP\}\/shellcheck\.tar\.xz" \| sha256sum -c -\n\s+tar /,
      'la pieza que comprueba la huella': /bash scripts\/ci\/pull-pinned-image\.sh "public\.ecr\.aws\//,
      'el resumen': /\n\s+printf '### Sin %s en esta parte/,
    }).filter(([, re]) => !re.test(yml)).map(([que]) => que);
    assert.deepStrictEqual(falta(texto), [], 'el paso real');
    const sinAviso = texto.replace(/(if \[ "\$\{intento\}" = 3 \]; then )echo "::warning::shellcheck: la página de versiones no contestó en 3 intentos"; (return 1; fi)/, '$1$2');
    // T-1782: sin el resumen de lo que quedó sin bajar (un verde mudo), o usando lo bajado sin comprobar su huella
    const sinResumen = texto.replace(/\n\s+printf '### Sin %s en esta parte[^\n]*/, '');
    // T-1959: la huella la comprueba la pieza común; bajar bash 3.2 sin ella (un `docker pull` solo) es otro paso
    const sinHuella = texto.replace('bash scripts/ci/pull-pinned-image.sh "public.ecr.aws/', 'docker pull "public.ecr.aws/');
    const sinBucle = texto.replace(/for intento in 1 2 3; do\n(\s+curl -fsSL --max-time 120 -o "\$\{RUNNER_TEMP\}\/shellcheck\.tar\.xz")/, 'for intento in 1; do\n$1');
    // T-1706: sin la suma fija del binario, o con el shellcheck de Docker Hub
    const sinSuma = texto.replace(/\n\s+echo "[0-9a-f]{64} {2}\$\{RUNNER_TEMP\}\/shellcheck\.tar\.xz" \| sha256sum -c -/, '');
    const deDockerHub = texto.replace(/curl -fsSL --max-time 120 -o "\$\{RUNNER_TEMP\}\/shellcheck\.tar\.xz" \S+ &&/,
      'docker pull koalaman/shellcheck:v0.12.0@sha256:58f379f5dc85dd049c9795f66706745f7cf9c8638f5149f4a5b87c0d42de4149 &&');
    for (const [nombre, alterado] of [['sin el aviso', sinAviso], ['sin el bucle de tres', sinBucle], ['sin la suma', sinSuma],
      ['con el shellcheck de Docker Hub', deDockerHub], ['sin el resumen', sinResumen], ['sin comprobar la huella', sinHuella]]) {
      assert.notStrictEqual(alterado, texto, `${nombre}: el reemplazo no encontró el paso`);
      assert.notDeepStrictEqual(falta(alterado), [], `${nombre}: pasó`);
    }
  });
});

test('T27 CiImages_RegistroYHuella @story-10.33 @ac-25', async (t) => {
  const real = revisarElArbol(RAIZ);
  t.diagnostic(`imágenes no seguidas: ${real.imgs.noSeguidas.length}`);

  await t.test('los archivos reales pasan, con las imágenes armadas en el mismo archivo sin juzgar', () => {
    assert.deepStrictEqual(real.nuevos.filter((x) => !x.startsWith('descargas')), [], 'imágenes que la línea de base no tiene');
    assert.deepStrictEqual(real.sobran.filter((x) => !x.startsWith('descargas')), [], `la línea de base sólo baja (${BASE})`);
    const armadas = new Set(real.imgs.armadas.map((a) => a.archivo));
    for (const rel of ['.github/workflows/site-image.yml', 'scripts/tests/clean-machine.test.sh',
      'scripts/tests/clean-machine/Dockerfile.bizuit', 'scripts/tests/clean-machine/Dockerfile.copy']) {
      assert.ok(armadas.has(rel), `${rel}: esperaba al menos una imagen armada en el mismo archivo`);
    }
    assert.ok(real.imgs.buenas.length > 0, 'ninguna imagen juzgada: la regla no está mirando');
  });

  const site = 'scripts/site/Dockerfile';
  const copia = (rel, texto, clase) => {
    const { clases, textos } = conCopia(real, rel, texto, clase);
    return revisarImagenes(clases, textos);
  };

  await t.test('las formas de imagen que se escapaban se juzgan, o cuentan como no seguidas', () => {
    const wf = '.github/workflows/imagenes-de-prueba.yml';
    const yml = [
      'jobs:', '  x:', '    container: node:24', '    services:', '      db:',
      '        image: node:22 # la del servicio', '  y:', '    container:', '      image: ${{ matrix.imagen }}',
    ].join('\n');
    const sh = 'scripts/ci/imagenes-de-prueba.sh';
    const guion = ['#!/usr/bin/env bash', 'R="$(docker run --rm node:20 true)"', '/usr/bin/docker pull node:18'].join('\n');
    let x = conCopia(real, wf, yml, 'workflows');
    x = conCopia({ clases: x.clases, textos: x.textos }, sh, guion, 'guiones');
    const r = revisarImagenes(x.clases, x.textos);
    const malas = r.malas.filter((m) => m.archivo === wf || m.archivo === sh).map((m) => `${m.archivo}:${m.n}`);
    assert.deepStrictEqual(malas.sort(), [`${sh}:2`, `${sh}:3`, `${wf}:3`, `${wf}:6`].sort(), JSON.stringify(r.malas));
    assert.deepStrictEqual(r.noSeguidas.filter((m) => m.archivo === wf).map((m) => m.n), [9]);
  });

  // T-1782: el respaldo de bash 3.2 (mirror.gcr.io, Docker Hub) pasa sólo con la huella de la imagen principal del mismo
  // archivo; con otra huella, sin huella o sin la principal, es una mala como cualquiera
  await t.test('un respaldo de otro registro vale sólo con la misma huella que la principal del mismo archivo', () => {
    const h = `sha256:${'a'.repeat(64)}`;
    const otraH = `sha256:${'b'.repeat(64)}`;
    const sh = 'scripts/ci/respaldo-de-prueba.sh';
    const guion = [
      '#!/usr/bin/env bash',
      `docker pull public.ecr.aws/docker/library/bash:3.2@${h}`,
      `docker pull mirror.gcr.io/library/bash:3.2@${h}`,
      `docker pull docker.io/library/bash:3.2@${h}`,
      `docker pull mirror.gcr.io/library/bash:3.2@${otraH}`,
      'docker pull docker.io/library/bash:3.2',
    ].join('\n');
    const solo = 'scripts/ci/respaldo-sin-principal.sh';
    // Fable, vuelta 1: Docker Hub como principal, con la copia de public.ecr.aws después, no es un respaldo; ni otro
    // registro que no es de respaldo, aunque traiga la misma huella
    const invertido = 'scripts/ci/respaldo-invertido.sh';
    let x = conCopia(real, sh, guion, 'guiones');
    x = conCopia({ clases: x.clases, textos: x.textos }, solo, `#!/usr/bin/env bash\ndocker pull mirror.gcr.io/library/bash:3.2@${h}\n`, 'guiones');
    x = conCopia({ clases: x.clases, textos: x.textos }, invertido, ['#!/usr/bin/env bash', `docker pull docker.io/library/bash:3.2@${h}`,
      `docker pull public.ecr.aws/docker/library/bash:3.2@${h} || true`, `docker pull quay.io/library/bash:3.2@${h}`,
      // Fable, vuelta 2: invertido en un mismo renglón, y un `docker run` de Docker Hub no es un respaldo
      `docker pull docker.io/library/bash:3.2@${otraH} || docker pull public.ecr.aws/docker/library/bash:3.2@${otraH}`,
      `docker run --rm docker.io/library/bash:3.2@${h} true`].join('\n'), 'guiones');
    const r = revisarImagenes(x.clases, x.textos);
    assert.deepStrictEqual(r.respaldos.filter((m) => m.archivo === sh).map((m) => m.n), [3, 4]);
    assert.deepStrictEqual(r.malas.filter((m) => m.archivo === sh).map((m) => m.n), [5, 6], JSON.stringify(r.malas));
    assert.deepStrictEqual(r.malas.filter((m) => m.archivo === solo).map((m) => m.n), [2], 'sin la principal en el mismo archivo no es respaldo');
    assert.deepStrictEqual(r.malas.filter((m) => m.archivo === invertido).map((m) => m.n), [2, 4, 5, 6], 'la principal después, otro registro o un docker run no es respaldo');
    // el ci.yml real: bash 3.2 baja por la pieza común (T-1959), que tiene los respaldos; ya no hay respaldos sueltos
    assert.ok(real.imgs.buenas.some((b) => b.archivo === CI && b.porLaPieza && /^public\.ecr\.aws\/docker\/library\/bash:3\.2@sha256:[0-9a-f]{64}$/.test(b.literal)),
      `el ci.yml no baja bash 3.2 por la pieza común: ${JSON.stringify(real.imgs.buenas.filter((b) => b.archivo === CI))}`);
    assert.deepStrictEqual(real.imgs.respaldos.filter((m) => m.archivo === CI), []);
  });

  // T-1959: la pieza común tiene la única lista de fuentes; sus fuentes se juzgan, y cada llamada como un `docker pull`
  await t.test('la pieza común: sus fuentes se juzgan, y una llamada a ella como el docker pull de su imagen @ficha-T-1959', () => {
    const h = `sha256:${'a'.repeat(64)}`;
    const pieza = real.textos[PIEZA];
    assert.ok(pieza, `no encontré ${PIEZA}`);
    assert.deepStrictEqual(revisarPieza(pieza), [], 'la pieza real tiene sus fuentes bien');
    assert.deepStrictEqual(real.imgs.malas.filter((m) => m.archivo === PIEZA), []);
    // La variable del guion, armada en partes: escrita entera en un texto parece una plantilla olvidada.
    const BACKUPS_VAR = '$' + '{RESPALDOS}';
    for (const [nombre, alterado] of [
      ['principal de Docker Hub', pieza.replace(/^PRINCIPAL=.*$/m, 'PRINCIPAL=docker.io/library')],
      ['principal sin registro', pieza.replace(/^PRINCIPAL=.*$/m, 'PRINCIPAL=library')],
      ['respaldo de otro registro', pieza.replace(/^RESPALDOS=.*$/m, 'RESPALDOS="mirror.gcr.io/library quay.io/library"')],
      ['una imagen oficial con respaldo de ghcr.io, que vale sólo para el escáner', pieza.replace(/^RESPALDOS=.*$/m, 'RESPALDOS="mirror.gcr.io/library ghcr.io/library"')],
      ['respaldo sin registro', pieza.replace(/^RESPALDOS=.*$/m, 'RESPALDOS="mirror.gcr.io/library library"')],
      ['respaldos sin valor escrito', pieza.replace(/^RESPALDOS=.*$/m, 'RESPALDOS="$1"')],
      ['sin respaldos', pieza.replace(/^RESPALDOS=.*$/m, '')],
      ['escáner de Docker Hub', pieza.replace(/^TRIVY=.*$/m, 'TRIVY=docker.io/aquasec/trivy')],
      ['respaldo del escáner de otro registro', pieza.replace(/^TRIVY_BACKUPS=.*$/m, 'TRIVY_BACKUPS="quay.io/aquasec/trivy"')],
      ['un registro más en el bucle', pieza.replace(`${BACKUPS_VAR}; do`, `${BACKUPS_VAR} quay.io/library; do`)],
      ['un docker pull suelto', pieza.replace(/^set -u$/m, 'set -u\ndocker pull docker.io/library/bash:3.2')],
    ]) {
      assert.notStrictEqual(alterado, pieza, `${nombre}: el reemplazo no encontró el renglón`);
      const r = copia(PIEZA, alterado);
      assert.ok(r.malas.some((m) => m.archivo === PIEZA), `${nombre}: pasó (${JSON.stringify(revisarPieza(alterado))})`);
    }
    const wf = '.github/workflows/pieza-de-prueba.yml';
    const yml = ['jobs:', '  x:', '    steps:', '      - run: |',
      `          bash scripts/ci/pull-pinned-image.sh "public.ecr.aws/docker/library/bash:3.2@${h}"`,
      `          bash scripts/ci/pull-pinned-image.sh docker.io/library/bash:3.2@${h}`,
      '          bash scripts/ci/pull-pinned-image.sh public.ecr.aws/docker/library/bash:3.2',
      '          bash scripts/ci/pull-pinned-image.sh --file scripts/site/Dockerfile "$RUNNER_TEMP/sitio/Dockerfile"',
      '          bash scripts/ci/pull-pinned-image.sh',
      '          echo "no la dio scripts/ci/pull-pinned-image.sh"',
      `          IMG=public.ecr.aws/docker/library/node:24@${h}`,
      '          ./scripts/ci/pull-pinned-image.sh "$IMG" || echo nada',
      // lo que imprime la pieza se sigue sólo si la variable guarda eso y nada más: con un `|| echo`, no se sabe (T-2340)
      `          OTHER=$(bash scripts/ci/pull-pinned-image.sh public.ecr.aws/docker/library/node:24@${h} || echo docker.io/library/node:24)`,
      '          docker run --rm "$OTHER" true',
    ].join('\n');
    const r = copia(wf, yml, 'workflows');
    assert.deepStrictEqual(r.malas.filter((m) => m.archivo === wf).map((m) => m.n), [6, 7], JSON.stringify(r.malas.filter((m) => m.archivo === wf)));
    assert.deepStrictEqual(r.buenas.filter((b) => b.archivo === wf).map((b) => b.n), [5, 12, 13]);
    assert.deepStrictEqual(r.noSeguidas.filter((m) => m.archivo === wf).map((m) => m.n), [9, 14]);
    // la llamada de la pieza no vuelve buena a un `docker pull` de respaldo suelto: ése pide su principal con docker pull
    const sh = 'scripts/ci/pieza-y-respaldo-de-prueba.sh';
    const r2 = copia(sh, ['#!/usr/bin/env bash', `bash scripts/ci/pull-pinned-image.sh public.ecr.aws/docker/library/bash:3.2@${h}`,
      `docker pull mirror.gcr.io/library/bash:3.2@${h}`].join('\n'), 'guiones');
    assert.deepStrictEqual(r2.malas.filter((m) => m.archivo === sh).map((m) => m.n), [3]);
  });

  // T-1706: clean-machine.test.sh le pasa la imagen a run_scenario como tercer parámetro; antes quedaba sin seguir
  await t.test('el parámetro de una función se sigue hasta sus llamadas', () => {
    const sh = 'scripts/tests/funciones-de-prueba.test.sh';
    const guion = [
      '#!/usr/bin/env bash',
      'docker build -t "${IMG}" .',
      'correr_de_prueba() {',
      '  local nombre="$1" imagen="$2"',
      '  docker run --rm "${imagen}" true',
      '}',
      'correr_de_prueba uno "${IMG}"',
      'if ! correr_de_prueba dos node:20; then exit 1; fi',
      'nunca_de_prueba() {',
      '  local otra="$1"',
      '  docker run "${otra}"',
      '}',
      'corto_de_prueba() {',
      '  local tercera="$3"',
      '  docker run "${tercera}"',
      '}',
      'corto_de_prueba a b',
      // T-1706, Fable: una llamada dentro de otro comando, y un parámetro leído después de un `shift`
      'envuelta_de_prueba() {',
      '  local envuelta_img="$1"',
      '  docker run "${envuelta_img}"',
      '}',
      'envuelta_de_prueba "${IMG}"',
      'step x 60 -- envuelta_de_prueba node:22',
      'corrida_de_prueba() {',
      '  local primero="$1"; shift',
      '  local corrida_img="$1"',
      '  docker run "${corrida_img}"',
      '}',
      'corrida_de_prueba "${IMG}" node:24',
      'misma_de_prueba() {',
      '  local primero="$1"; set -- x; local misma_img="$1"',
      '  docker run "${misma_img}"',
      '}',
      'misma_de_prueba "${IMG}" node:24',
      // una función que nombra otro archivo (una librería que se carga con source) no se sigue
      'run_scenario() {',
      '  local ajena_img="$1"',
      '  docker run "${ajena_img}"',
      '}',
      'run_scenario "${IMG}"',
    ].join('\n');
    const r = copia(sh, guion, 'guionesDePrueba');
    assert.deepStrictEqual(r.malas.filter((m) => m.archivo === sh).map((m) => `${m.n}:${m.imagen}`), ['5:node:20'], JSON.stringify(r.malas));
    assert.ok(r.armadas.some((a) => a.archivo === sh && a.n === 5), `la armada de la primera llamada: ${JSON.stringify(r.armadas)}`);
    // sin llamadas, o con el argumento que falta, sigue sin seguirse
    assert.deepStrictEqual(r.noSeguidas.filter((m) => m.archivo === sh).map((m) => m.n), [11, 15, 20, 27, 32, 37], JSON.stringify(r.noSeguidas));
    // las de clean-machine ya se siguen: son las imágenes que la misma prueba arma
    assert.deepStrictEqual(real.imgs.noSeguidas.filter((m) => m.archivo === 'scripts/tests/clean-machine.test.sh'), []);
  });

  await t.test('una imagen dentro de un texto que corre, por su subcomando largo o en un COPY --from se juzga', () => {
    const sh = 'scripts/ci/imagenes-que-corren-de-prueba.sh';
    const guion = [
      '#!/usr/bin/env bash',
      'bash -c "docker run --rm node:16 true"',
      "sh -c 'docker pull node:14'",
      'eval "docker run node:12"',
      'R="$(echo "$(docker run node:10 true)")"',
      'docker container run node:8',
      'docker image pull node:6',
    ].join('\n');
    const wf = '.github/workflows/imagenes-que-corren-de-prueba.yml';
    const yml = ['jobs:', '  x:', '    steps:', '      - run: "docker run node:4"', "      - uses: 'docker://node:2'"].join('\n');
    const df = 'scripts/de-prueba/Dockerfile';
    const dockerfile = [
      `FROM public.ecr.aws/docker/library/node:24@sha256:${'b'.repeat(64)} AS armado`,
      'COPY --from=armado /a /b',
      'COPY --from=node:24 /c /d',
    ].join('\n');
    let x = conCopia(real, sh, guion, 'guiones');
    x = conCopia({ clases: x.clases, textos: x.textos }, wf, yml, 'workflows');
    x = conCopia({ clases: x.clases, textos: x.textos }, df, dockerfile, 'dockerfiles');
    const r = revisarImagenes(x.clases, x.textos);
    const de = (rel) => r.malas.filter((m) => m.archivo === rel).map((m) => m.n).sort((a, b) => a - b);
    assert.deepStrictEqual(de(sh), [2, 3, 4, 5, 6, 7], JSON.stringify(r.malas.filter((m) => m.archivo === sh)));
    assert.deepStrictEqual(de(wf), [4, 5], JSON.stringify(r.malas.filter((m) => m.archivo === wf)));
    assert.deepStrictEqual(de(df), [3], JSON.stringify(r.malas.filter((m) => m.archivo === df)));
  });

  await t.test('una entrada mal escrita en la línea de base es un rojo, no una exención', () => {
    for (const base of [
      { descargas: [{ archivo: 'scripts/ci/x.sh' }] },
      { descargas: [{ archivo: 'scripts/ci/x.sh', cuantas: 0, motivo: 'm' }] },
      { descargas: [{ cuantas: 2, motivo: 'm' }] },
      { descargas: [{ archivo: 'scripts/ci/x.sh', cuantas: 2 }] },
      { otra: [{ archivo: 'scripts/ci/x.sh', cuantas: 1, motivo: 'm' }] },
      { descargas: [{ archivo: 'scripts/ci/x.sh', cuantas: 1, motivo: 'm' }, { archivo: 'scripts/ci/x.sh', cuantas: 3, motivo: 'm' }] },
    ]) {
      const { nuevos } = contraLaBase({ descargas: [] }, base, () => true);
      assert.ok(nuevos.some((n) => /línea de base mal escrita/.test(n)), JSON.stringify(base));
    }
  });

  await t.test('FROM node:24 (Docker Hub) da rojo', () => {
    const r = copia(site, real.textos[site].replace(/^FROM .*$/m, 'FROM node:24'));
    assert.ok(r.malas.some((m) => m.archivo === site && m.imagen === 'node:24' && /Docker Hub/.test(m.que)), JSON.stringify(r.malas));
  });

  await t.test('docker.io escrito y un registro fuera de la lista dan rojo, aun con huella', () => {
    const huella = '@sha256:' + 'b'.repeat(64);
    for (const img of [`docker.io/library/node:24${huella}`, `quay.io/acme/herramienta:1${huella}`]) {
      const r = copia(site, real.textos[site].replace(/^FROM .*$/m, `FROM ${img}`));
      assert.ok(r.malas.some((m) => m.archivo === site && m.imagen === img), `${img}: ${JSON.stringify(r.malas)}`);
    }
  });

  await t.test('la línea de base sólo baja: un archivo con menos de lo anotado o que ya no existe pide bajarla', () => {
    const base = { descargas: [
      { archivo: 'scripts/ci/con-menos.sh', cuantas: 2, motivo: 'm' },
      { archivo: 'scripts/ci/ya-no-existe.sh', cuantas: 1, motivo: 'm' },
    ] };
    const hallazgos = { descargas: [{ archivo: 'scripts/ci/con-menos.sh', n: 3, que: 'curl' }] };
    const { nuevos, sobran } = contraLaBase(hallazgos, base, (rel) => rel !== 'scripts/ci/ya-no-existe.sh');
    assert.deepStrictEqual(nuevos, []);
    assert.ok(sobran.some((s) => /con-menos\.sh tiene 1 y la línea de base anota 2: bajala a 1/.test(s)), JSON.stringify(sobran));
    assert.ok(sobran.some((s) => /ya-no-existe\.sh ya no existe: sacá su entrada/.test(s)), JSON.stringify(sobran));
  });

  await t.test('public.ecr.aws sin @sha256: da rojo', () => {
    const r = copia(site, real.textos[site].replace(/^FROM (\S+)@sha256:\S+/m, 'FROM $1'));
    assert.ok(r.malas.some((m) => m.archivo === site && /huella/.test(m.que)), JSON.stringify(r.malas));
  });

  await t.test('FROM con una variable sin ARG ni quien la arme suma una a «no seguidas»', () => {
    const rel = 'scripts/tests/clean-machine/Dockerfile.otra-de-prueba';
    // el Dockerfile se arma con `$` + `{IMAGEN}`: una variable de Docker escrita en una cadena de JS
    const r = copia(rel, 'FROM $' + '{IMAGEN}\nRUN true\n', 'dockerfiles');
    assert.strictEqual(r.noSeguidas.length, real.imgs.noSeguidas.length + 1);
    assert.ok(r.noSeguidas.some((x) => x.archivo === rel));
  });

  await t.test('un docker run de un nombre que nadie arma en el archivo da rojo', () => {
    const rel = 'scripts/tests/clean-machine.test.sh';
    const r = copia(rel, `${real.textos[rel]}\ndocker run --rm -e A=1 imagen-suelta-de-prueba:1 true\n`);
    assert.ok(r.malas.some((m) => m.archivo === rel && m.imagen === 'imagen-suelta-de-prueba:1'), JSON.stringify(r.malas.filter((m) => m.archivo === rel)));
  });

  await t.test('una imagen escrita entre comillas en un texto de prueba no cuenta', () => {
    const rel = 'scripts/tests/texto-de-prueba.sh';
    const r = copia(rel, "casos=('docker run -i img bash' \"docker pull node:24\")\n", 'guionesDePrueba');
    assert.deepStrictEqual(r.malas.filter((m) => m.archivo === rel), []);
  });
});

test('T28 SiteImage_TrivyDesdeElEspejo @story-10.33 @ac-25 @ac-26', () => {
  const real = revisarElArbol(RAIZ);
  const rel = '.github/workflows/site-image.yml';
  const trivy = real.imgs.buenas.filter((b) => b.archivo === rel && /\/trivy:/.test(b.literal));
  // dos menciones de la misma imagen: la bajada por la pieza común y el `docker run` de lo que ella dejó (T-2340)
  assert.deepStrictEqual(trivy.map((b) => [Boolean(b.porLaPieza), b.sub]), [[true, 'pull'], [false, 'run']], `esperaba la bajada y el escaneo de Trivy en ${rel}: ${JSON.stringify(real.imgs.buenas.filter((b) => b.archivo === rel))}`);
  assert.strictEqual(trivy[1].literal, trivy[0].literal);
  assert.match(trivy[0].literal, /^public\.ecr\.aws\/aquasecurity\/trivy:\d+\.\d+\.\d+@sha256:[0-9a-f]{64}$/);
  const guion = fs.readFileSync(path.join(RAIZ, 'scripts/ci/public-ci.sh'), 'utf8');
  const comentarios = guion.split(/\r?\n/).filter((l) => l.trim().startsWith('#')).join('\n');
  assert.doesNotMatch(comentarios, /docker hub|docker\.io|hub\.docker/i, 'un comentario de public-ci.sh nombra Docker Hub como origen de las imágenes');
});

// T-1959: lo que hace la pieza común, frente a un docker de juguete que niega los registros que se le dicen (como
// public.ecr.aws el 21/12: «429 Too Many Requests · Data limit exceeded»). `sleep` también es de juguete: las esperas
// entre intentos no cuentan acá. La pieza corre en la CI de Linux y en la Mac; Windows no tiene su bash
const DOCKER_DE_JUGUETE = [
  '#!/bin/sh',
  'echo "$*" >> "$FAKE_DOCKER_LOG"',
  'if [ "$1" = pull ]; then',
  '  reg="${2%%/*}"',
  '  for d in $FAKE_DOCKER_DENY; do [ "$d" = "$reg" ] && { echo "toomanyrequests: Data limit exceeded" >&2; exit 1; }; done',
  '  echo "$2" >> "$FAKE_DOCKER_STORE"; echo "bajada $2"; exit 0',
  'fi',
  'if [ "$1" = image ] && [ "$2" = inspect ]; then',
  '  if [ "$3" = --format ]; then',
  '    grep -qxF "$5" "$FAKE_DOCKER_STORE" 2>/dev/null || exit 1',
  '    repo="${5%%@*}"; repo="${repo%:*}"',
  '    echo "${repo}@${FAKE_DOCKER_DIGEST:-${5##*@}}"; echo; exit 0',
  '  fi',
  '  grep -qxF "$3" "$FAKE_DOCKER_STORE" 2>/dev/null; exit $?',
  'fi',
  'exit 3',
].join('\n');

test('T29 PullPinnedImage_RespaldoPorHuella @ficha-T-1959', { skip: process.platform === 'win32' ? 'la pieza corre con bash, en la CI de Linux y en la Mac' : false }, async (t) => {
  const os = require('os');
  const { spawnSync } = require('child_process');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pull-pinned-'));
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'docker'), `${DOCKER_DE_JUGUETE}\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'sleep'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const h = `sha256:${'c'.repeat(64)}`;
  const ecr = `public.ecr.aws/docker/library/bash:3.2@${h}`;
  const correr = (args, env = {}) => {
    const log = path.join(dir, 'llamadas.log');
    const store = path.join(dir, 'imagenes.txt');
    fs.rmSync(log, { force: true });
    fs.rmSync(store, { force: true });
    const r = spawnSync('bash', [path.join(RAIZ, PIEZA), ...args], {
      encoding: 'utf8', timeout: 60000, windowsHide: true,
      env: { PATH: `${bin}${path.delimiter}${process.env.PATH}`, FAKE_DOCKER_LOG: log, FAKE_DOCKER_STORE: store, ...env },
    });
    const llamadas = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    return { status: r.status, out: r.stdout.trim(), err: r.stderr, pulls: llamadas.filter((l) => l.startsWith('pull ')).map((l) => l.slice(5)) };
  };
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  await t.test('con la principal contestando, baja de ahí y nada más', () => {
    const r = correr([ecr]);
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, ecr, 'en la salida, sólo la referencia con la que quedó');
    assert.deepStrictEqual(r.pulls, [ecr]);
  });

  await t.test('si public.ecr.aws niega, tres intentos y después el espejo de Google y Docker Hub, con la misma huella', () => {
    let r = correr([ecr], { FAKE_DOCKER_DENY: 'public.ecr.aws' });
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, `mirror.gcr.io/library/bash:3.2@${h}`);
    assert.deepStrictEqual(r.pulls, [ecr, ecr, ecr, `mirror.gcr.io/library/bash:3.2@${h}`]);
    assert.match(r.err, /bajó de mirror\.gcr\.io, con la misma huella/, 'lo dice');
    r = correr([ecr], { FAKE_DOCKER_DENY: 'public.ecr.aws mirror.gcr.io' });
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, `docker.io/library/bash:3.2@${h}`);
    r = correr([ecr], { FAKE_DOCKER_DENY: 'public.ecr.aws mirror.gcr.io docker.io' });
    assert.strictEqual(r.status, 1, 'ninguna fuente la dio');
    assert.strictEqual(r.out, '');
    assert.strictEqual(r.pulls.length, 9);
  });

  await t.test('el escáner de la imagen del sitio: si public.ecr.aws corta, ghcr.io y Docker Hub, con la misma versión y huella @ficha-T-2340', () => {
    const v = `:0.75.0@${h}`;
    const sources = [`public.ecr.aws/aquasecurity/trivy${v}`, `ghcr.io/aquasecurity/trivy${v}`, `docker.io/aquasec/trivy${v}`];
    assert.deepStrictEqual(correr(['--sources', sources[0]]).out.split('\n'), sources);
    let r = correr([sources[0]], { FAKE_DOCKER_DENY: 'public.ecr.aws' });
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, sources[1]);
    assert.deepStrictEqual(r.pulls, [sources[0], sources[0], sources[0], sources[1]]);
    r = correr([sources[0]], { FAKE_DOCKER_DENY: 'public.ecr.aws ghcr.io docker.io' });
    assert.deepStrictEqual([r.status, r.out, r.pulls.length], [1, '', 9], 'ninguna fuente lo dio');
    r = correr([sources[0]], { FAKE_DOCKER_DIGEST: `sha256:${'d'.repeat(64)}` });
    assert.deepStrictEqual([r.status, r.out], [1, ''], 'con otra huella no vale, de ninguna fuente');
    // otra imagen del mismo dueño no hereda los respaldos del escáner
    const other = `public.ecr.aws/aquasecurity/trivy-db:2@${h}`;
    assert.strictEqual(correr(['--sources', other]).out, other);
  });

  await t.test('lo que quedó con otra huella no vale, de ninguna fuente', () => {
    const r = correr([ecr], { FAKE_DOCKER_DIGEST: `sha256:${'d'.repeat(64)}` });
    assert.strictEqual(r.status, 1);
    assert.strictEqual(r.out, '');
    assert.match(r.err, /no tiene la huella/);
  });

  await t.test('--sources imprime las fuentes en el orden de la bajada, con la misma huella, y no baja nada @ficha-T-2130', () => {
    let r = correr(['--sources', ecr]);
    assert.strictEqual(r.status, 0, r.err);
    assert.deepStrictEqual(r.out.split('\n'), [ecr, `mirror.gcr.io/library/bash:3.2@${h}`, `docker.io/library/bash:3.2@${h}`]);
    assert.deepStrictEqual(r.pulls, []);
    const mcr = `mcr.microsoft.com/dotnet/sdk:10.0@${h}`;
    r = correr(['--sources', mcr]);
    assert.strictEqual(r.status, 0, r.err);
    assert.strictEqual(r.out, mcr, 'sin respaldo conocido, sólo su registro');
    r = correr(['--sources', 'public.ecr.aws/docker/library/bash:3.2']);
    assert.strictEqual(r.status, 2, 'sin huella es un error de uso');
    assert.strictEqual(r.out, '');
  });

  await t.test('sin huella es un error de uso, y no baja nada', () => {
    const r = correr(['public.ecr.aws/docker/library/bash:3.2']);
    assert.strictEqual(r.status, 2);
    assert.deepStrictEqual(r.pulls, []);
  });

  await t.test('una imagen sin respaldo conocido (mcr.microsoft.com) baja sólo de su registro', () => {
    const mcr = `mcr.microsoft.com/dotnet/sdk:10.0@${h}`;
    const r = correr([mcr], { FAKE_DOCKER_DENY: 'mcr.microsoft.com' });
    assert.strictEqual(r.status, 1);
    assert.deepStrictEqual(r.pulls, [mcr, mcr, mcr]);
  });

  await t.test('--file: la copia nombra la fuente que dio cada base, y el resto va igual, con su .dockerignore', () => {
    const df = path.join(dir, 'Dockerfile');
    const lineas = ['# la base', `FROM public.ecr.aws/docker/library/node:22@${h} AS armado`, 'FROM $' + '{CORE_IMAGE}', 'RUN echo hola', 'COPY --from=armado /a /b'];
    fs.writeFileSync(df, `${lineas.join('\n')}\n`);
    fs.writeFileSync(`${df}.dockerignore`, 'node_modules\n');
    const copia = path.join(dir, 'copia', 'Dockerfile');
    const r = correr(['--file', df, copia], { FAKE_DOCKER_DENY: 'public.ecr.aws' });
    assert.strictEqual(r.status, 0, r.err);
    const esperado = [...lineas];
    esperado[1] = `FROM mirror.gcr.io/library/node:22@${h} AS armado`;
    assert.strictEqual(fs.readFileSync(copia, 'utf8'), `${esperado.join('\n')}\n`);
    assert.strictEqual(fs.readFileSync(`${copia}.dockerignore`, 'utf8'), 'node_modules\n');
    const nada = correr(['--file', df, copia], { FAKE_DOCKER_DENY: 'public.ecr.aws mirror.gcr.io docker.io' });
    assert.strictEqual(nada.status, 1, 'una base que no bajó de ninguna fuente');
  });

  await t.test('--file sobre los Dockerfile reales: con la principal contestando, la copia es igual al original', () => {
    for (const rel of ['scripts/site/Dockerfile', 'scripts/tests/clean-machine/Dockerfile']) {
      const copia = path.join(dir, 'reales', path.basename(path.dirname(rel)), 'Dockerfile');
      const r = correr(['--file', path.join(RAIZ, rel), copia]);
      assert.strictEqual(r.status, 0, `${rel}: ${r.err}`);
      assert.strictEqual(r.pulls.length, 1, `${rel}: una base`);
      assert.strictEqual(fs.readFileSync(copia, 'utf8'), fs.readFileSync(path.join(RAIZ, rel), 'utf8'), rel);
    }
  });
});

module.exports = { renglones, tokens, llamadasADocker, llamadasALaPieza, revisarPieza, revisarImagenes, descargasSinReintento, juzgarImagen, contraLaBase, archivosDeLaCi };
