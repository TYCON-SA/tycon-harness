'use strict';
/**
 * smoke-secrets — tapa los secretos del comando de una prueba de humo ANTES de escribirlo en el registro
 * (`<story>-smoke-ledger.jsonl`), y los encuentra si igual llegaron a `.advisors/dod-runtime/`.
 *
 * ── Por qué existe ───────────────────────────────────────────────────────────────────────────
 * El registro guarda el comando tal cual corrió, y `.advisors/dod-runtime/` VIAJA por git a propósito (es la
 * evidencia de cierre). Sin tapado, quedan en los registros contraseñas SQL escritas tal cual (hasta la de la base de
 * PRODUCCIÓN) y tokens Bearer. Un tapado que sólo reconozca valores hechos de letras y números no alcanza:
 * `SQLCMDPASSWORD='…'` (comillas y un símbolo) o `sqlcmd -P <valor>` pasarían enteros.
 *
 * ── Qué hace ─────────────────────────────────────────────────────────────────────────────────
 * Un conjunto CERRADO de formas inequívocas, cada una con el nombre a la vista y el valor a tapar:
 *   · `SQLCMDPASSWORD=…` y toda variable de entorno puesta en línea cuyo nombre (en mayúsculas) tenga PASSWORD,
 *     SECRET o TOKEN, o termine en PASS o PWD;
 *   · el `-P` de `sqlcmd`;
 *   · `Password=`, `Pwd=` y `AccountKey=` de una cadena de conexión;
 *   · `Authorization: Bearer …`;
 *   · el `sig=` de una URL con SAS.
 * Y, sólo al tapar (el freno del commit no las mira): las claves de la lista de formas del arnés
 * (scripts/lib/provider-secret-shapes.js), las llaves privadas, la clave de una URL y las variables volcadas cuyo nombre
 * es de clave (`REDACT_ONLY`).
 * El valor se reemplaza por `***` (las comillas quedan). Un valor que ya es `***` o una variable (`$X`, `${X}`,
 * `$(…)`) no se toca: eso es lo que hay que escribir.
 *
 * 🔴 No intenta entender el comando de shell entero: con estas formas exactas alcanza, y un intérprete de shell
 * hecho con patrones se equivoca justo en los casos raros. Lo que esté fuera de la lista lo cubren el tapado
 * general de antes (`legacyPatterns`, apagable con TYCON_SMOKE_REDACT=0) y el buscador de secretos del pipeline.
 * Las formas de la lista se tapan SIEMPRE, también con TYCON_SMOKE_REDACT=0: una contraseña nunca es el dato bajo
 * prueba de un registro que viaja por git.
 *
 * Lo usan: smoke-run.sh (al escribir), runtime-matrix.js y qa-guide.js (al mostrar un comando de un registro
 * viejo) y el freno de on-pre-commit.js (`findLeaks`, al commitear).
 */

if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const MASK = '***';

// El valor de una palabra de shell, ENTERA: tramos entre comillas simples, entre comillas dobles (con escapes),
// caracteres escapados y caracteres sueltos, pegados entre sí (`'it'\''s'` es una sola palabra). Corta en un blanco o
// en un separador sin comillas. Con un tramo solo, `Ab;cd` o `'Ab'cd` se taparían hasta el símbolo y el resto quedaría
// a la vista detrás de `***`.
const SHELL_VALUE = String.raw`(?:'[^']*'|"(?:[^"\\]|\\.)*"|\$\([^)\n]*\)|\\.|[^\s'"` + '`' + String.raw`;&|()<>\\])+`;
// El valor dentro de una cadena de conexión: sin comillas llega hasta el `;` o el fin de línea —una contraseña con un
// espacio o una comilla en el medio no se corta—, y una comilla seguida de un blanco o del final la cierra. Si se
// lleva algo de más, sólo se lee peor.
const CONN_VALUE = String.raw`'[^'\n]*'(?=[;\s"]|$)|"(?:[^"\\\n]|\\.)*"(?=[;\s']|$)|\{[^}\n]*\}|(?:[^;\n'"]|['"](?!\s|$))+`;
// En un argumento que el shell ya resolvió, la comilla no cierra nada: el valor llega hasta el `;` o el final.
const CONN_VALUE_LITERAL = String.raw`'[^'\n]*'(?=;|$)|"[^"\n]*"(?=;|$)|\{[^}\n]*\}|[^;\n]+`;
// El token de un Authorization: Bearer, con el mismo criterio para las comillas.
const TOKEN_VALUE = String.raw`(?:[^\s'"` + '`' + String.raw`]|['"](?!\s|$))+`;

// Nombres de configuración que no son el secreto aunque digan TOKEN o PASSWORD (`TOKEN_TTL`, `PASSWORD_MIN_LENGTH`,
// `TOKEN_URL`): serían falsos positivos del freno.
const CONFIG_SUFFIX = /_(?:TTL|AGE|URL|URI|ENDPOINT|FILE|PATH|DIR|LENGTH|LEN|COUNT|EXPIRY|EXPIRES|EXPIRATION|TIMEOUT|LIFETIME|MIN|MAX|NAME|TYPE|HEADER)$/;

const STRONG_NAME = /PASSWORD|PASSWD|SECRET|(?:^|_)(?:PASS|PWD)$/;

/** ¿El nombre y su valor son de un secreto? `TOKEN_TTL=60` y `PASSWORD_MIN_LENGTH=8` no; `DB_PASSWORD_MAX=Xy9#` sí. */
function envIsSecret(name, value) {
  // Un número, con el punto o la coma de la frase que lo sigue (`PASSWORD_MIN_LENGTH=8.`).
  const numeric = /^\d+[.,;:]?$/.test(value);
  // `DB_PASSWORD_FILE=/run/secrets/db`: el valor de un *_FILE / *_PATH / *_DIR que es una ruta no es el secreto.
  const isPath = /_(?:FILE|PATH|DIR)$/.test(name) && /^(?:\/|\.{1,2}\/|~\/|[A-Za-z]:[\\/])/.test(value);
  if (STRONG_NAME.test(name)) return !((numeric || isPath) && CONFIG_SUFFIX.test(name));
  if (!/TOKEN/.test(name)) return false;
  return !numeric && !CONFIG_SUFFIX.test(name);
}

/**
 * Las formas: `re` captura el prefijo (lo que queda a la vista) en el grupo 1 y el valor en el último grupo.
 * `accept(m)` descarta un calce que no es de la forma (la variable que no es un secreto).
 */
const FORMS = [
  {
    id: 'env-var',
    label: 'variable de entorno con PASSWORD, SECRET o TOKEN en el nombre',
    // En un argumento que el shell ya resolvió (modo literal), el valor es TODO el resto del argumento
    // (`--env=DB_PASSWORD=Ab;cd`, `--build-arg=…`, `--from-literal=…`), y `-eNAME=` pegado también cuenta.
    re: (opts = {}) => (opts.literal
      ? new RegExp(String.raw`(?:(?<![A-Za-z0-9_$])|(?<=^-e))(([A-Z_][A-Z0-9_]*)=)([^\n]+)`, 'g')
      : new RegExp(String.raw`(?<![A-Za-z0-9_$])(([A-Z_][A-Z0-9_]*)=)(${SHELL_VALUE})`, 'g')),
    accept: (m) => envIsSecret(m[2], m[3]),
  },
  {
    id: 'sqlcmd-P',
    label: 'el -P de sqlcmd',
    // `-P` en mayúscula: el `-p` de sqlcmd es otra opción. El `\b` después de sqlcmd deja afuera SQLCMDPASSWORD. El
    // tramo hasta el `-P` sigue una línea continuada con `\` y no cruza `&&` ni `|` (el `-P` de otro comando), salvo
    // entre comillas: `-s '|'` es el separador de columnas de sqlcmd.
    // 🔴 El carácter suelto no acepta comillas: si las aceptara, cada tramo entre comillas se podría leer de dos
    // maneras y el retroceso sería exponencial (un INSERT con 8 valores tardaría 99 s, y el freno
    // pasado de tiempo deja pasar el commit). Por lo mismo la barra va sólo como escape (`\'`, `\` + salto).
    // Una comilla sin cerrar corta la búsqueda: no se ve un -P después.
    re: () => new RegExp(String.raw`(\b[Ss][Qq][Ll][Cc][Mm][Dd](?:\.[Ee][Xx][Ee])?\b(?:'[^'\n]*'|"(?:[^"\\\n]|\\.)*"|\\[\s\S]|(?!&&|\|)[^\n'"\\])*?\s-P\s*)(${SHELL_VALUE})`, 'g'),
  },
  {
    id: 'connection-string',
    label: 'Password=, Pwd= o AccountKey= de una cadena de conexión',
    // Sin blancos antes del `=`: una comparación de SQL (`WHERE <columna> = NULL`) no es una cadena de conexión.
    re: (opts = {}) => new RegExp(String.raw`((?<=^|[\s;'"{(])(?:password|pwd|accountkey)=\s*)(${opts.literal ? CONN_VALUE_LITERAL : CONN_VALUE})`, 'gi'),
  },
  {
    id: 'bearer',
    label: 'Authorization: Bearer',
    re: () => new RegExp(String.raw`(authorization\s*:\s*bearer\s+)(${TOKEN_VALUE})`, 'gi'),
  },
  {
    id: 'sas-sig',
    label: 'sig= de una URL con SAS',
    re: () => new RegExp(String.raw`([?&]sig=)([^&\s'"#\\]+)`, 'gi'),
  },
];

// ── Lo que sólo se tapa ─────────────────────────────────────────────────────────────────────────────
// Un comando que vuelca las variables de la máquina las escribe de varias maneras (`env`, `export -p`, un JSON, el objeto
// de Node, la tabla de PowerShell). Estas formas van aparte de FORMS a propósito: `redact` las tapa y `findLeaks`, el
// lector del freno del commit, no las mira.

const PAT_NAME = /(?<!COM|EX)PAT$|(?:^|_)PAT_/;
const MIXED_NAME = /(?:PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|_PASS|_PWD|(?:^|_)PAT|(?:^|_)(?:AI|API|ACCESS|ACCOUNT|PRIVATE|SECRET|JWT|ENCRYPTION|SIGNING)_?KEY|__KEY)$/;
const UPPER_KEY_NAME = /(?:_|API|ACCESS|ACCOUNT|PRIVATE|SECRET|JWT|ENCRYPTION|SIGNING)KEY$/;
const TEST_RESULT_NAME = /^(?:(?:TESTS?|SUITES?|CHECKS?)_)?PASS$/;   // `TESTS_PASS: login` es un resultado, `DB_PASS: …` no

/** El nombre en mayúsculas y con sus palabras separadas: `AWSSecretKey` → `AWS_SECRET_KEY`; uno ya en mayúsculas, tal cual. */
function upperName(name) {
  const upper = name.toUpperCase();
  return name === upper ? name : name.replace(/(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/g, '_').toUpperCase();
}

/** ¿El nombre de una variable volcada dice que su valor es una clave? En mayúsculas o no (`Correo__ClientSecret`). */
function dumpIsSecret(name, value) {
  const v = value.replace(/^["']|["']$/g, '');
  const upper = upperName(name);
  if (name === 'PWD' || CONFIG_SUFFIX.test(upper) || /^(?:true|false|null|undefined|none)$/i.test(v)) return false;
  // un número es un dato (`"tokens": 1200`), salvo uno largo con nombre de contraseña
  if (/^-?\d+[.,;:]?$/.test(v) && !(STRONG_NAME.test(upper) && !TEST_RESULT_NAME.test(upper) && /^\d{6}/.test(v))) return false;
  // con el nombre en minúsculas o mezclado, una frase no es una clave (`"Password": "La clave es obligatoria"`), salvo con
  // `__`, que sólo lo lleva una variable de configuración (`Correo__ClientSecret`)
  if (name !== upper) return MIXED_NAME.test(upper.replace(/_VALUE$/, '')) && (name.includes('__') ? v.length >= 6 : /^\S{6,}$/.test(v));
  return envIsSecret(name, v) || PAT_NAME.test(name) || /PASSPHRASE$/.test(name) || (UPPER_KEY_NAME.test(name) && /^\S{16,}$/.test(v));
}

const DUMP_NAME = '[A-Za-z_][A-Za-z0-9_]*';
const QUOTED = String.raw`"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'`;
const REDACT_ONLY = [
  {
    id: 'dump-line', // un renglón entero sin comillas, con lo que traiga el valor: `Db__Password=ab cd`, `DB_PASSWORD: abcdef, gh`
    re: (opts = {}) => (opts.literal
      ? new RegExp(String.raw`^([ \t]*(?:(?:declare -x|export)[ \t]+)?(${DUMP_NAME})(=|:[ \t]+))([^\s"'{[][^\n]*)$`, 'gm')
      : /(?!)/g),
    // con `:`, `DEMO_TOKEN: falta en el servidor` es una frase: sólo si la primera palabra ya es larga como una clave
    accept: (m) => (m[2].includes('__') || (m[3] !== '=' && /_/.test(m[2]) && m[2] === m[2].toUpperCase() && !TEST_RESULT_NAME.test(m[2]) && /^\S{6}/.test(m[4])))
      && dumpIsSecret(m[2], m[4]),
  },
  {
    id: 'dump-quoted', // "X=…" entero entre comillas, como la lista de variables de un contenedor
    re: () => new RegExp(String.raw`(?<=(?<!\\)")((${DUMP_NAME})=)((?:[^"\\\n]|\\.)+)(?=")`, 'g'),
    accept: (m) => dumpIsSecret(m[2], m[3]),
  },
  {
    // X=… y declare -x X="…"; el parámetro de una URL (`?token=…&x=1`) queda para el tapado general. Tras una comilla
    // simple escapada (`'ab'\''cd'`, como la escribe el shell) el valor sigue
    id: 'dump-assign',
    re: (opts = {}) => new RegExp(String.raw`(?<![A-Za-z0-9_$?&])((${DUMP_NAME})=)(${opts.literal ? String.raw`(?:${QUOTED})(?:\\'(?:${QUOTED}))*|(?:[^\s"']|["'](?![\s,;:}\])]|$))+` : SHELL_VALUE})`, 'g'),
    accept: (m) => dumpIsSecret(m[2], m[3]),
  },
  {
    id: 'dump-pair', // "X": "…", X: '…' y X: …, también dentro de un texto JSON (\"X\": \"…\"), y "X" => "…" (Ruby y PHP)
    re: () => new RegExp(String.raw`(?<![A-Za-z0-9_$])((${DUMP_NAME})(?:(?:\\?["'])?[ \t]*:|\\?["'][ \t]*=>)[ \t]*(?:\\")?)((?<=\\")(?:[^\\\n]|\\(?!"))+|${QUOTED}|[^\s"',}\]\\]+)`, 'g'),
    accept: (m) => (/^["']/.test(m[3]) || m[1].endsWith('\\"') || (m[3].length >= 6 && !TEST_RESULT_NAME.test(m[2]))) && dumpIsSecret(m[2], m[3]),
  },
  {
    // {"name": "X", "value": "…"} o con "key", como listan las variables Azure y Kubernetes, con algún campo en el medio
    id: 'dump-name-value',
    re: () => new RegExp(String.raw`("(?:name|key)"\s*:\s*"(${DUMP_NAME})"\s*,\s*(?:"(?!value")\w+"\s*:\s*(?:"[^"\n]*"|\w+)\s*,\s*){0,3}"value"\s*:\s*)(${QUOTED})`, 'gi'),
    accept: (m) => dumpIsSecret(m[2], m[3]),
  },
  {
    id: 'dump-name-value-yaml', // lo mismo en YAML: `- name: X` y en el renglón de abajo `value: …`
    re: () => new RegExp(String.raw`^([ \t]*(?:-[ \t]+)?name:[ \t]*["']?(${DUMP_NAME})["']?[ \t]*\n[ \t]*value:[ \t]*)(\S[^\n]*)$`, 'gm'),
    accept: (m) => dumpIsSecret(m[2], m[3]),
  },
  {
    id: 'dump-list', // la lista de PowerShell: `Name  : X` y abajo `Value : …`; un valor largo sigue en renglones con sangría
    re: () => new RegExp(String.raw`^((?:name|key)[ \t]+:[ \t]*(${DUMP_NAME})[ \t]*\nvalue[ \t]*:[ \t]*)(\S[^\n]*(?:\n[ \t]{8,}\S[^\n]*)*)`, 'gim'),
    accept: (m) => dumpIsSecret(m[2], m[3]),
  },
  {
    id: 'dump-array', // la lista de PHP: `[X] => …`, con lo que traiga el renglón
    re: () => new RegExp(String.raw`^([ \t]*\[["']?(${DUMP_NAME})["']?\][ \t]*=>[ \t]*)(\S[^\n]*)$`, 'gm'),
    accept: (m) => !TEST_RESULT_NAME.test(m[2]) && dumpIsSecret(m[2], m[3]),
  },
  {
    id: 'dump-csv', // "X","…" al principio del renglón; `"Token","Descripcion"` es el título
    re: () => new RegExp(String.raw`^("(${DUMP_NAME})",)("(?:[^"\n]|"")+")(?=,|[ \t]*$)`, 'gm'),
    accept: (m) => (/_/.test(m[2]) || m[2] === m[2].toUpperCase()) && dumpIsSecret(m[2], m[3]),
  },
  {
    // la tabla de PowerShell: el nombre al principio del renglón y el valor. Un nombre que llena la columna deja un solo
    // espacio, y uno cortado (`DEMO_SERVICIO…`) no dice si es de clave: se tapa. En otra tabla
    // (`RESET_PASSWORD   200 OK en 35 ms`), dos espacios o un tabulador y sólo un valor de una palabra, con la columna de sí o
    // no que agrega Azure antes o después
    id: 'dump-table',
    re: (opts = {}) => new RegExp(opts.envTable
      ? String.raw`^((${DUMP_NAME}(?:…|\.\.\.)?)[ \t]+)(\S[^\n]*)`
      : String.raw`^((${DUMP_NAME})(?:[ \t]{2,}|\t)(?:(?:[Tt]rue|[Ff]alse)(?:[ \t]{2,}|\t))?)(\S{8,}(?=(?:(?:[ \t]{2,}|\t)(?:[Tt]rue|[Ff]alse))?[ \t]*$))`, 'gm'),
    // `PASS  src/login.test.ts` es el resultado de una prueba, y `Token  Descripcion`, el título de una tabla
    accept: (m, opts = {}) => m[2] !== 'PASS' && (opts.envTable || /_/.test(m[2]) || m[2] === m[2].toUpperCase())
      && (/[….]$/.test(m[2]) || dumpIsSecret(m[2], m[3])),
  },
  {
    // esquema://usuario:clave@servidor; el usuario puede ser un correo. `localhost:5001?para=a@b` y `:5001;Contacto=a@b`
    // son un puerto con lo que lo sigue
    id: 'url-password',
    re: () => /(:\/\/[^\s:/"'[\]]*:)(?!\d{1,5}(?:["']|[?#;,&|]+[\w.-]+=[^=@]))((?:[^\s/"']|'(?=[^\s"'@]*@))+)(?=@)/g,
  },
];

/** ¿El texto trae la tabla de variables de PowerShell? Se reconoce por su título subrayado. */
const isEnvTable = (text) => /^Name[ \t]+Value[ \t]*\n-+[ \t]+-+[ \t]*$/m.test(text);

// Una llave privada ocupa varios renglones: entera, sin su final (la partió el recorte) o sin su principio. Cada renglón
// puede llevar sangría, o las comillas y el ` +` con que Node parte un texto largo.
const PEM_END = '-----END [A-Z ]*PRIVATE KEY-----';
const PEM_OPEN = String.raw`[ \t]*["']?`;
const PEM_CLOSE = String.raw`(?:\\[nr])*["']?(?:[ \t]+\+)?[ \t]*\n`;
const PRIVATE_KEY = new RegExp(String.raw`-----BEGIN [A-Z ]*PRIVATE KEY-----(?:[\s\S]*?${PEM_END}|(?:(?:(?:\\[nr])+|${PEM_CLOSE}${PEM_OPEN})[A-Za-z0-9+/=]{20,}(?![A-Za-z0-9+/=.:_]))*)|^(?:${PEM_OPEN}[A-Za-z0-9+/=]{20,}${PEM_CLOSE})*(?:${PEM_OPEN}[A-Za-z0-9+/=]+${PEM_CLOSE})?${PEM_OPEN}${PEM_END}`, 'gm');

const PEM_MARK = /-----(?:BEGIN|END) [A-Z ]*PRIVATE KEY-----/g;
const PEM_BODY = new RegExp(String.raw`^${PEM_OPEN}[A-Za-z0-9+/=]{20,}(?:\\[nr])*["']?(?:[ \t]+\+)?[ \t]*$`);

/**
 * ¿Entre la cabecera y el final hay una llave? Un tramo largo con mayúsculas, minúsculas y números que no esté hecho de
 * palabras, como una ruta o el nombre de una prueba. Un hash va en una sola caja.
 */
const hasKeyBody = (text) => (text.match(/[A-Za-z0-9+/=]{40,}/g) || []).some((run) => /[a-z]/.test(run) && /[A-Z]/.test(run) && /\d/.test(run)
  && run.replace(/[a-z]{4,}/g, '').length > run.length * 0.7);

/**
 * Tapa la llave privada renglón por renglón, sin cambiar cuántos hay. Entre una mención de su cabecera y una de su final
 * puede haber otra cosa (el resultado de unas pruebas): sin una llave en el medio, ese texto queda.
 */
function redactPrivateKeys(text, seen) {
  if (!text.includes('PRIVATE KEY-----')) return text;
  return text.replace(PRIVATE_KEY, (m) => {
    seen();
    const mentions = (m.match(PEM_MARK) || []).length > 1 && !hasKeyBody(m);
    return m.split('\n').map((l) => (mentions && !PEM_BODY.test(l) ? l.replace(PEM_MARK, MASK) : MASK)).join('\n');
  });
}

/** Tapa las claves con forma de proveedor (la lista del arnés), con la cola que la forma no abarca (la firma de un JWT). */
function redactProviderShapes(text, seen) {
  const { ANY } = require('../../../../scripts/lib/provider-secret-shapes.js');
  return text.replace(new RegExp(String.raw`(?:${ANY.source})[\w+/=-]*`, 'g'), () => { seen(); return MASK; });
}

/** Las comillas que abren y cierran el valor, para conservarlas al tapar: `'a'\''b'` → `'***'`. */
function quotesOf(value) {
  const v = String(value);
  const pairs = { "'": "'", '"': '"', '{': '}' };
  const open = pairs[v[0]] && v.length >= 2 ? v[0] : '';
  return { open, close: open ? pairs[open] : '' };
}

/**
 * Lo que se espera ver: `***` (con o sin comillas), una variable (`$X`, `${X}`, `$(…)`, sin comillas o entre
 * comillas dobles) o un marcador de documentación (`<…>`, `...`). Vacío tampoco es un secreto.
 *
 * 🔴 Entre comillas SIMPLES un `$` es literal: `'$ecret9X'` es la contraseña, no una variable. Y smoke-run.sh arma
 * entre comillas simples todo argumento con un `$`, porque ahí el shell ya expandió las variables.
 */
function isSafeValue(value, opts = {}) {
  const v = String(value).trim();
  if (v === '' || v === "''" || v === '""') return true;
  if (/^['"{]?\*\*\*(?![A-Za-z0-9])/.test(v)) return true;
  if (!opts.literal && /^"?\$[A-Za-z_{(]/.test(v)) return true;
  // Marcadores de documentación: `<token>`, `...`.
  if (/^<[^>]*>$/.test(v) || /^(?:\.\.\.|…)$/.test(v)) return true;
  return false;
}

/** Recorre los calces de UNA forma sobre `text`: `fn(match, prefix, value)`. */
function eachFormMatch(text, form, fn, opts = {}) {
  const re = form.re(opts);
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === '') { re.lastIndex += 1; continue; }
    if (form.accept && !form.accept(m, opts)) {
      // La variable no era un secreto: seguir desde después de su nombre, no saltear el resto del valor.
      re.lastIndex = m.index + m[1].length;
      continue;
    }
    fn(m, m[1], m[m.length - 1]);
  }
}

// El tapado general. Cubre
// formas que no son de la lista (claves de API, OAuth, `curl -u`), sólo cuando el valor es de letras y números.
// Corre DESPUÉS de las formas de la lista: al revés, sobre `PASSWORD=` con el valor `'Ab1234!x'` taparía `Ab1234` y dejaría
// `!x` a la vista detrás de un `$VAL` que el freno lee como variable. Los marcadores son cortos y empiezan con `$`
// a propósito (gitleaks marca la FORMA, no el contenido: un marcador largo se leería como credencial).
const LEGACY_PATTERNS = [
  [/\b(bearer)\s+[A-Za-z0-9._~+/=-]{20,}/gi, '$1 $$TOKEN'],
  [/\b(basic)\s+[A-Za-z0-9+/=]{12,}/gi, '$1 $$CRED'],
  [/\b(x-api-key\s*:\s*)[A-Za-z0-9._~+/=-]{8,}/gi, '$1$$API_KEY'],
  [/\b(authorization\s*:\s*)[A-Za-z0-9._~+/=-]{20,}/gi, '$1$$CRED'],
  // SIN \b adelante: `\bsecret` nunca calza dentro de `client_secret` (`_` es carácter de palabra).
  [/([A-Za-z0-9_.-]*(?:api[_-]?key|apikey|token|secret|password|passwd|pwd))(['"]?\s*[=:]\s*['"]?)[A-Za-z0-9._~+/=-]{6,}(['"]?)/gi,
    '$1$2$$VAL$3'],
  [/(\s-u\s+|\s--user[= ])[^\s:'"]{1,40}:[^\s'"]{4,}/gi, '$1$$USUARIO:$$VAL'],
];

/**
 * Tapa los secretos de `text`. Devuelve `{ text, count }`.
 * @param {{ legacy?: boolean }} [opts]  legacy=false apaga sólo el tapado general (TYCON_SMOKE_REDACT=0).
 */
function redact(text, options = {}) {
  let s = String(text === undefined || text === null ? '' : text);
  const opts = { envTable: isEnvTable(s), ...options };
  let count = 0;
  const seen = () => { count += 1; };
  // la llave privada va primero: una forma que tape su primer renglón dejaría el resto sin su cabecera
  s = redactPrivateKeys(s, seen);
  for (const form of [...FORMS, ...REDACT_ONLY]) {
    let out = '';
    let last = 0;
    eachFormMatch(s, form, (m, prefix, value) => {
      if (isSafeValue(value, opts)) return;
      const q = quotesOf(value);
      out += s.slice(last, m.index) + `${prefix}${q.open}${MASK}${q.close}`;
      last = m.index + m[0].length;
      count += 1;
    }, opts);
    s = out + s.slice(last);
  }
  // después de las formas: un valor que ya empieza con `***` se da por tapado, y su cola quedaría como salió
  s = redactProviderShapes(s, seen);
  if (opts.legacy !== false) {
    for (const [re, rep] of LEGACY_PATTERNS) {
      count += (s.match(re) || []).length;
      s = s.replace(re, rep);
    }
  }
  return { text: s, count };
}

/** Corta `s` a `max` caracteres sin partir un `***` (un `**` suelto el freno lo leería como un valor). */
function truncate(s, max) {
  const str = String(s);
  if (str.length <= max) return str;
  let out = str.slice(0, max);
  if (str[max] === '*') out = out.replace(/\*+$/, '');
  return out;
}

/** El `cmd` tal como se escribe en el registro: tapado y cortado a 300 caracteres (en ese orden). */
function ledgerCmd(cmd, opts = {}) {
  // Se tapan los primeros 4000 caracteres: el registro guarda 300, y el tapado general crece con el cuadrado del largo
  // (un cuerpo base64 de 50 KB tardaría 7 s).
  const r = redact(String(cmd === undefined || cmd === null ? '' : cmd).slice(0, 4000), opts);
  return { text: truncate(r.text, 300), count: r.count };
}

/**
 * El `cmd` del registro a partir de los argumentos de smoke-run.sh. Cada argumento se tapa SOLO, antes de citarlo y
 * unirlo: ahí todo `$` es literal (el shell ya expandió las variables) y una cadena de conexión con `Password='a;b'`
 * se lee con sus comillas de verdad, no con las que agrega el citado.
 * Después se tapa el comando unido, para las formas que ocupan dos argumentos (`-P` y su valor). El texto de un `-c`
 * es un guion: se tapa como texto, sin el modo literal.
 */
function ledgerCmdFromArgs(args, opts = {}) {
  let count = 0;
  const tapados = args.map((a, i) => {
    const script = i > 0 && isScriptFlag(args[i - 1]);
    // `NAME=valor` como argumento propio (`env SQLCMDPASSWORD=Ab;cd sqlcmd`): el valor es TODO lo que sigue al `=`,
    // con sus `;` y sus comillas, porque el shell ya las resolvió.
    // Igual con `Password=…` suelto (`sqlcmd -v Password=Ab;cd`): sin otra clave delante, el `;` es de la contraseña.
    const nv = script ? null : /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]+)$/.exec(String(a));
    if (nv && ((/^[A-Z_][A-Z0-9_]*$/.test(nv[1]) && envIsSecret(nv[1], nv[2])) || /^(?:password|pwd|accountkey)$/i.test(nv[1]))
      && !isSafeValue(nv[2], { literal: true })) {
      count += 1;
      return `${nv[1]}=${MASK}`;
    }
    const r = redact(String(a).slice(0, 4000), { ...opts, literal: !script });
    count += r.count;
    return r.text;
  });
  const r = ledgerCmd(joinArgs(tapados), opts);
  return { text: r.text, count: count + r.count };
}

/** Los calces de las formas con un valor que no es `***` ni una variable: `[{ form, label, index }]`. Sin el valor. */
function findLeaks(text) {
  const leaks = [];
  for (const form of FORMS) {
    eachFormMatch(String(text || ''), form, (m, prefix, value) => {
      if (!isSafeValue(value)) leaks.push({ form: form.id, label: form.label, index: m.index });
    });
  }
  return leaks;
}

function stringsOf(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) value.forEach((v) => stringsOf(v, out));
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => stringsOf(v, out));
  return out;
}

/**
 * Los secretos de un archivo de `.advisors/dod-runtime/`, por línea: `[{ line, form, label }]`.
 * Una línea JSON se mira por sus textos ya decodificados (en crudo, `\"` confunde dónde termina un valor).
 */
function findLeaksInContent(content) {
  const found = [];
  String(content || '').split('\n').forEach((raw, i) => {
    let texts = [raw];
    const t = raw.trim();
    if (t.startsWith('{') || t.startsWith('[')) {
      try { texts = stringsOf(JSON.parse(t)); } catch (_) { /* no es JSON: se mira en crudo */ }
    }
    const seen = new Set();
    for (const text of texts) {
      for (const l of findLeaks(text)) {
        if (seen.has(l.form)) continue;
        seen.add(l.form);
        found.push({ line: i + 1, form: l.form, label: l.label });
      }
    }
  });
  return found;
}

/** ¿La ruta (relativa al repo) es de una carpeta de evidencia de cierre? */
function isEvidencePath(file) {
  return /(?:^|\/)\.advisors\/dod-runtime\//.test(require('./path-resolver.js').slashPath(file));
}

/** `-c`, `-lc`, `-ec`…: la opción tras la cual va el texto de un guion (`bash -lc '…'`). */
function isScriptFlag(a) {
  return /^-[A-Za-z]*c$/.test(String(a));
}

/** Una palabra entre comillas simples, como la escribiría el shell (`'` adentro va como `'\''`). */
function quoteWord(w) {
  if (w === '') return "''";
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(w)) return w;
  return `'${w.replace(/'/g, "'\\''")}'`;
}

/**
 * Arma el comando legible a partir de sus argumentos, que el shell ya separó y expandió.
 *
 * Todo argumento con un carácter fuera de `[A-Za-z0-9_@%+=:,./-]` va entre comillas simples: unido a secas,
 * `-P "mi clave"` quedaba `-P mi clave` (se tapaba `mi`), `-P 'Ab;cd'` se tapaba hasta el `;`, y un `$` del valor
 * —ya literal, porque el shell expandió las variables— pasaba por variable. En `NAME=valor` y en `-Pvalor` se cita
 * sólo el valor, para que la forma se siga viendo.
 *
 * El texto de un `-c` (`bash -c '…'`) va tal cual: es un guion con sus propias comillas, que ya son las del shell.
 */
function joinArgs(args) {
  return args.map((a, i) => {
    if (i > 0 && isScriptFlag(args[i - 1])) return a;
    const nv = /^([A-Za-z_][A-Za-z0-9_]*=)([\s\S]*)$/.exec(a);
    if (nv) return nv[1] + quoteWord(nv[2]);
    const p = /^(-P)([\s\S]+)$/.exec(a);
    if (p) return p[1] + quoteWord(p[2]);
    return quoteWord(a);
  }).join(' ');
}

// ── la expectativa y la salida de un humo ──────────────────────────────────────────────────────────
// Un humo con criterios escribe antes de correr qué tiene que pasar (`--pass-if`, y opcional `--fail-if`), y su
// salida se guarda en `<evidence-dir>/<clave>-smoke-outputs/`. Las dos cosas viajan por git como el `cmd`: pasan por
// el MISMO tapado (no hay un segundo tapado aparte que se desfase de éste).

/** Tope de la salida guardada, en bytes. 8 KB por humo. */
const SALIDA_MAX_BYTES = 8192;
/** Tope de un texto de expectativa: es una frase, no un documento. */
const EXPECTATIVA_MAX = 1000;

/** Los primeros `max` bytes de `s` en UTF-8, sin dejar un carácter partido (el resto del byte se descarta). */
function cutBytes(s, max) {
  const b = Buffer.from(String(s), 'utf8');
  if (b.length <= max) return String(s);
  return b.subarray(0, max).toString('utf8').replace(/�+$/, '');
}

/** Corta a `max` bytes sin dejar un `***` partido (un `**` suelto el freno lo leería como un valor), igual que `truncate`. */
function cortaSinPartirMascara(s, max) {
  const c = cutBytes(s, max);
  return c.length < s.length && s[c.length] === '*' ? c.replace(/\*+$/, '') : c;
}

/** Cuántas veces lo que se guarda de cada punta se tapa antes de cortar (ver `recortarSalida`). */
const VENTANA = 3;

/**
 * Recorta la salida a `max` bytes: las primeras y las últimas líneas, con `[… N líneas omitidas …]` en el medio. Una
 * línea más larga que media salida se corta sola.
 *
 * `tapar` (opcional) tapa ANTES de cortar, pero no la salida entera: el tapado general crece con el cuadrado del largo
 * (50 KB tardaban 7 s). Tapa una VENTANA de cada punta —tres veces lo que se guarda de ese lado— y recién después
 * corta. Así una credencial que el corte partiría ya está tapada cuando se corta: una línea de sqlcmd terminada en `\`
 * con su `-P` en la siguiente, o un token en el borde de una línea larga. Cortar primero dejaría la línea del `-P`
 * sin su sqlcmd, o un pedazo de token más corto que lo que el tapado reconoce, y los dos quedarían enteros en la
 * evidencia que viaja por git.
 */
function recortarSalida(text, max = SALIDA_MAX_BYTES, tapar = (t) => t) {
  const s = String(text);
  if (Buffer.byteLength(s, 'utf8') <= max) return tapar(s);
  const lines = s.split('\n');
  const mitad = Math.floor((max - 120) / 2);
  const ventana = mitad * VENTANA;
  const bytes = (l) => Buffer.byteLength(l, 'utf8') + 1;
  const deVentana = (l) => (bytes(l) > ventana ? cutBytes(l, ventana) : l);
  // Las dos ventanas, sin pisarse: la de la cola arranca, como mucho, donde terminó la de la cabeza.
  const vHead = [];
  let vb = 0;
  let i = 0;
  for (; i < lines.length && vb < ventana; i += 1) { const l = deVentana(lines[i]); vHead.push(l); vb += bytes(l); }
  const vTail = [];
  let tb = 0;
  for (let j = lines.length - 1; j >= i && tb < ventana; j -= 1) { const l = deVentana(lines[j]); vTail.unshift(l); tb += bytes(l); }
  // Si entre las dos está la salida entera, se tapa junta y la cola sale de ahí: la ventana de la cola puede ser corta.
  const juntas = tb < ventana;
  const hLines = tapar([...vHead, ...(juntas ? vTail : [])].join('\n')).split('\n');
  const tLines = juntas ? hLines : tapar(vTail.join('\n')).split('\n');
  // el tapado general puede llevarse un salto (`Basic` al final de un renglón): se cuenta sobre lo tapado
  const total = juntas ? hLines.length : lines.length;
  const corta = (l) => (bytes(l) > mitad - 40 ? `${cortaSinPartirMascara(l, mitad - 64)} [… línea recortada …]` : l);
  const head = [];
  let hb = 0;
  for (const raw of hLines) {
    const l = corta(raw);
    if (hb + bytes(l) > mitad) break;
    head.push(l); hb += bytes(l);
  }
  const tail = [];
  let kb = 0;
  for (let j = tLines.length - 1; j >= 0 && total - tail.length > head.length; j -= 1) {
    const l = corta(tLines[j]);
    if (kb + bytes(l) > mitad) break;
    tail.unshift(l); kb += bytes(l);
  }
  const omitidas = total - head.length - tail.length;
  return [...head, `[… ${omitidas} líneas omitidas …]`, ...tail].join('\n');
}

/** Lo que va en lugar de una línea que el freno del commit todavía leería como un secreto. */
const LINEA_TAPADA = '[línea tapada: el freno del commit la lee como un secreto]';

/**
 * La salida tal como se guarda: texto (bytes inválidos → reemplazo, `\r\n` → `\n`), recortada, tapada y dentro del tope.
 *
 * Tres cuidados:
 *   · los finales de línea van como `\n`: la salida viaja por git y un checkout los reescribe (autocrlf en Windows,
 *     `eol=lf` en los repos del arnés); con los bytes crudos, la matriz la daría por editada;
 *   · se tapa en modo literal, como los argumentos de `cmd`: la salida es texto ya resuelto, no un guion, y en modo guion
 *     un valor que empieza con `$` pasaría por una variable;
 *   · una red final con el mismo lector del freno del commit (`findLeaksInContent`, que decodifica las líneas JSON):
 *     lo que todavía vería como secreto no se guarda. Sin ella, una línea JSON con `\n` delante de la forma pasaría el
 *     tapado (en crudo hay una `n` delante) y frenaría el commit.
 */
function salidaParaGuardar(buf, opts = {}) {
  const texto = (Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)).replace(/\r\n/g, '\n');
  let count = 0;
  const envTable = isEnvTable(texto);   // sobre la salida entera: el recorte puede dejar el título en la otra punta
  const tapar = (t) => { const r = redact(t, { ...opts, literal: true, envTable }); count += r.count; return r.text; };
  let out = recortarSalida(texto, SALIDA_MAX_BYTES, tapar);
  const vistas = new Set(findLeaksInContent(out).map((l) => l.line));
  if (vistas.size) {
    out = out.split('\n').map((l, i) => (vistas.has(i + 1) ? LINEA_TAPADA : l)).join('\n');
    count += vistas.size;
  }
  // El tapado general puede alargar un valor corto (`a:bcde` → `$USUARIO:$VAL`): el tope se vuelve a cumplir al final.
  if (Buffer.byteLength(out, 'utf8') > SALIDA_MAX_BYTES) out = cortaSinPartirMascara(out, SALIDA_MAX_BYTES);
  return { text: out, count };
}

/** Una expectativa tal como se escribe en el registro: tapada (en modo literal: es un argumento ya resuelto) y cortada. */
function expectativaParaGuardar(text, opts = {}) {
  const r = redact(String(text).slice(0, 4000), { ...opts, literal: true });
  return { text: truncate(r.text, EXPECTATIVA_MAX), count: r.count };
}

function sha256(text) { return require('crypto').createHash('sha256').update(text).digest('hex'); }

/**
 * Lo que smoke-run.sh agrega a la línea del registro y a la del espejo para un humo `"v":2` (el `"v":2` lo pone el
 * envoltorio). Escribe la salida en `<evidenceDir>/<key>-smoke-outputs/<sello>-<6 hex>.txt` con apertura exclusiva:
 * dos humos del mismo segundo no se pisan. Si la carpeta o el archivo no se pueden crear, `output: null`:
 * el humo queda registrado y la matriz no lo cuenta.
 */
function ledgerExtras(o, opts = {}) {
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const ledger = {};
  const mirror = {};
  let count = 0;
  for (const [campo, valor] of [['pass_if', o.pasaSi], ['fail_if', o.fallaSi]]) {
    if (valor === undefined) continue;
    const r = expectativaParaGuardar(valor, opts);
    count += r.count;
    ledger[campo] = r.text;
    mirror[`${campo}_sha`] = sha256(r.text);
  }
  ledger.output = null;
  ledger.output_sha = null;
  if (o.salidaTmp && o.evidenceDir && o.key) {
    const s = salidaParaGuardar(fs.readFileSync(o.salidaTmp), opts);
    count += s.count;
    const sello = String(o.ts || new Date().toISOString().replace(/\.\d+Z$/, 'Z')).replace(/[-:]/g, '');
    const dirRel = `${o.key}-smoke-outputs`;
    try {
      fs.mkdirSync(path.join(o.evidenceDir, dirRel), { recursive: true });
      for (let intento = 0; intento < 5 && ledger.output === null; intento += 1) {
        const rel = `${dirRel}/${sello}-${crypto.randomBytes(3).toString('hex')}.txt`;
        try {
          fs.writeFileSync(path.join(o.evidenceDir, rel), s.text, { flag: 'wx' });
          ledger.output = rel;
        } catch (e) { if (e.code !== 'EEXIST') throw e; }
      }
    } catch (e) {
      process.stderr.write(`[smoke-run] ⚠️ no se pudo guardar la salida en ${path.join(o.evidenceDir, dirRel)} (${e.code || e.message}): el humo queda registrado con salida: null y la matriz no lo cuenta.\n`);
    }
    if (ledger.output !== null) {
      ledger.output_sha = sha256(s.text);
      mirror.output_sha = ledger.output_sha;
    }
  }
  return { ledger, mirror, count };
}

/**
 * El guion de la prueba en vivo que nombra el comando, o null. `o`: { evidenceDir, key, repo, args, cwd }. Lo nombra una
 * de las palabras del comando tal como llegan (`args`, sin interpretar comillas de una consola de adentro: en
 * `bash -c "node x.js"` la palabra es todo el texto): la ruta, absoluta o relativa a `cwd`, de un archivo de la carpeta
 * de la evidencia con nombre `<key>-*.js`, dentro del repo. Devuelve `{ script, script_sha }`: la ruta relativa al repo y
 * el sha256 del archivo ahora. Con él, el sello de lo revisado da ese guion por papeleo (save-ok.js `esGuionEnVivo`).
 */
function liveScript(o) {
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const real = (p) => { try { return fs.realpathSync(p); } catch (_) { return null; } };
  const dir = real(o.evidenceDir);
  const repo = real(o.repo);
  if (!dir || !repo || !o.key) return null;
  const prefijo = `${o.key}-`;
  for (const palabra of o.args || []) {
    if (typeof palabra !== 'string' || !palabra.endsWith('.js')) continue;
    const abs = real(path.resolve(o.cwd || process.cwd(), palabra));
    if (!abs || path.dirname(abs) !== dir) continue;
    const nombre = path.basename(abs);
    if (!nombre.startsWith(prefijo)) continue;
    const rel = require('./path-resolver.js').relativeInside(repo, abs);
    if (!rel) continue;
    let contenido;
    try { if (!fs.statSync(abs).isFile()) continue; contenido = fs.readFileSync(abs); } catch (_) { continue; }
    return { script: rel, script_sha: crypto.createHash('sha256').update(contenido).digest('hex') };
  }
  return null;
}

/** Los campos como fragmento de JSON, para pegarlos detrás de los de la línea (`,"a":1,"b":2`; vacío si no hay). */
function fragmento(obj) {
  return Object.entries(obj).map(([k, v]) => `,${JSON.stringify(k)}:${JSON.stringify(v)}`).join('');
}

module.exports = { MASK, FORMS, redact, truncate, ledgerCmd, ledgerCmdFromArgs, joinArgs, findLeaks, findLeaksInContent, isEvidencePath, isSafeValue,
  SALIDA_MAX_BYTES, recortarSalida, salidaParaGuardar, expectativaParaGuardar, ledgerExtras, fragmento, cortaSinPartirMascara, liveScript };

function avisoTapado(count) {
  if (count > 0) {
    process.stderr.write(`[smoke-run] 🔒 se taparon ${count} valor(es) con forma de credencial antes de escribir la evidencia.\n`);
    process.stderr.write('[smoke-run]    El registro VIAJA por git. Pasá la credencial por variable (SQLCMDPASSWORD="$DB_PASS", -H "X-Api-Key: $API_KEY") y no habrá nada que tapar.\n');
  }
}

// CLI, lo usa smoke-run.sh (los avisos salen por stderr):
//   `node smoke-secrets.js ledger-cmd -- <comando…>` — escribe en stdout el `cmd` del registro como texto JSON.
//   `node smoke-secrets.js reason -- <texto>` — lo mismo con el motivo de un «NO MEDIDO», sin aviso.
//   `node smoke-secrets.js ledger-extras [--pass-if <t>] [--fail-if <t>] [--output-tmp <archivo> --evidence-dir <dir>
//        --key <clave> --ts <sello>]` — escribe dos líneas: el fragmento de la línea del registro y el del espejo.
if (require.main === module) {
  const [sub, ...rest] = process.argv.slice(2);
  const legacy = process.env.TYCON_SMOKE_REDACT !== '0';
  if (sub === 'ledger-cmd' && rest[0] === '--') {
    const r = ledgerCmdFromArgs(rest.slice(1), { legacy });
    avisoTapado(r.count);
    process.stdout.write(JSON.stringify(r.text));
  } else if (sub === 'reason' && rest[0] === '--' && rest.length === 2) {
    process.stdout.write(JSON.stringify(expectativaParaGuardar(rest[1], { legacy }).text));
  } else if (sub === 'ledger-extras') {
    const flags = { '--pass-if': 'pasaSi', '--fail-if': 'fallaSi', '--output-tmp': 'salidaTmp',
      '--evidence-dir': 'evidenceDir', '--key': 'key', '--ts': 'ts' };
    const o = {};
    for (let i = 0; i < rest.length; i += 2) {
      if (!flags[rest[i]] || i + 1 >= rest.length) {
        process.stderr.write(`smoke-secrets.js ledger-extras: no entiendo «${rest[i]}»\n`);
        process.exit(2);
      }
      o[flags[rest[i]]] = rest[i + 1];
    }
    const r = ledgerExtras(o, { legacy });
    avisoTapado(r.count);
    process.stdout.write(`${fragmento(r.ledger)}\n${fragmento(r.mirror)}\n`);
  } else if (sub === 'live-script') {
    const corte = rest.indexOf('--');
    const o = { args: corte >= 0 ? rest.slice(corte + 1) : [] };
    const flags = { '--evidence-dir': 'evidenceDir', '--key': 'key', '--repo': 'repo' };
    const opciones = corte >= 0 ? rest.slice(0, corte) : rest;
    for (let i = 0; i < opciones.length; i += 2) {
      if (!flags[opciones[i]] || i + 1 >= opciones.length) {
        process.stderr.write(`smoke-secrets.js live-script: no entiendo «${opciones[i]}»\n`);
        process.exit(2);
      }
      o[flags[opciones[i]]] = opciones[i + 1];
    }
    const r = liveScript(o);
    if (r) process.stdout.write(fragmento(r));
  } else {
    process.stderr.write('uso: smoke-secrets.js ledger-cmd -- <comando…> | reason -- <texto> | ledger-extras [--pass-if <texto>] … | live-script --evidence-dir <d> --key <clave> --repo <r> -- <comando…>\n');
    process.exit(2);
  }
}
