#!/usr/bin/env node
'use strict';
/**
 * instinct-observe.js — gancho `PostToolUse`: graba una línea saneada por cada herramienta que usa la sesión, para que
 * el que propone instintos encuentre después los patrones que se repiten.
 *
 * Graba en `tycon-observations/<AAAA-MM>.jsonl` de la carpeta de los registros sueltos (scripts/lib/loose-logs.js: la del
 * estado en una máquina que vive en la casa propia del arnés, la de Claude Code en las demás), una línea por herramienta: `ts`, `session_id` (8
 * caracteres), `tool`, `project`, `summary` (lo que la herramienta recibió, saneado), `status`, y además `repo` (la
 * carpeta raíz del repo, relativa a la raíz de repos o al home) y `origin` (el host y la organización del remoto, sin el
 * repo y sin credenciales). Sólo con la integración `instincts` prendida; apagada no escribe nada ni crea la carpeta.
 *
 * Corre en cada herramienta: no lanza procesos (ni git) y no sale nunca con algo distinto de 0. Una falla deja una línea
 * con el motivo en `instinct-observe.errors.log`, al lado de lo grabado, con un tope de 100 KB.
 *
 * Casos: scripts/tests/instinct-observe.test.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { editEventsFrom } = require('../../../scripts/lib/hook-io.js');

const MAX_SUMMARY = 500;
const MAX_ERRORS_LOG = 100 * 1024;

// ── el saneado ─────────────────────────────────────────────────────────────────────────────────────────────────────
// Las palabras de un secreto (`token=`, `password:`, `AZURE_DEVOPS_EXT_PAT=`, `AWS_SECRET_ACCESS_KEY=`, `AccountKey=` de
// una cadena de conexión…) tapan su valor hasta el próximo blanco o comilla; entre comillas, hasta la comilla que cierra.
// Una palabra pegada al final de un nombre (`accessToken`, `clientSecret`, `_authToken`) también cuenta, y una clave corta
// (desde 4 caracteres) se tapa después de `password`, `passwd` o `secret` con `=` o `:`. Además: las claves con forma propia (`sk-`,
// un token de GitHub, un permiso de Azure DevOps, un JWT, una llave de AWS), la firma de un enlace firmado, las
// credenciales en una URL (`usuario:clave@` hasta la última `@`, y un permiso largo puesto como usuario), `-u` y `--user`
// con `usuario:clave` (también con el usuario vacío), la clave en la opción de sqlcmd, bcp, mysql, `docker login`, `az login`,
// `dotnet dev-certs` o twine,
// la de mongo y sus herramientas en la posición de un comando, y `Authorization`. Entre comillas y en una cadena de conexión
// la clave llega entera aunque traiga un «&» o una «,»; «pass» y «passphrase» cuentan sólo como asignación u opción. Una
// palabra cuenta también pegada a un escape (`\n`, `\t`) o a un signo codificado (`%20`), en un nombre en mayúsculas que
// la lleva pegada (`PGPASSWORD=`, `DB_PASS=`) y en un JSON con las comillas escapadas (`{\"password\":…}`).
// Un valor ya tapado no se vuelve a tapar, y el corte de 500 no parte una marca: sanear dos veces no destapa nada. En
// las formas que no son de siempre, una variable del shell (`"$PW"`), una plantilla (`{{ … }}`) o el comienzo de un
// objeto (`secret:{…}`) no son una clave y quedan como están; tampoco el nombre de una clave buscado o citado
// (`grep -rn accessToken src`): el nombre pegado a una minúscula se tapa con `=` o `:`, o como opción (`--refreshToken x`).
const INICIO = '(?:(?<![A-Za-z0-9])|(?<=\\\\[ntr])|(?<=%[0-9A-Fa-f]{2}))';
// un token con forma propia: lo mismo, salvo que un «_» antes lo hace parte de otro nombre (abc_ghp_…)
const INICIO_DE_TOKEN = '(?:(?<![A-Za-z0-9_])|(?<=\\\\[ntr])|(?<=%[0-9A-Fa-f]{2}))';
const PALABRAS = '(?:api[_-]?key|access[_-]?key|account[_-]?key|shared[_-]?access[_-]?key|key|token|password|passwd|pwd|secret|bearer|pat)';
const FUERTES = '(?:api[_-]?key|access[_-]?key|account[_-]?key|token|password|passwd|secret)';
const NOMBRE = (palabras) => `((?:[A-Za-z0-9]+_)*${palabras}(?:_[A-Za-z0-9]+)*)`;
// un valor ya tapado (la marca en su misma palabra, sin cruzar un escape), o los «...» solos del corte de 500, no se vuelven
// a tapar; una clave de antes que el corte partió («Hun...») sí
const NO_TAPADO = '(?![^\\s"\'&;,\\\\]*\\[REDACTED)(?!\\.\\.\\.$)';
const NO_VARIABLE = '(?!\\$[{(A-Za-z_]|\\{\\{)';
// un comando de PowerShell en lugar de un valor: la clave, si la hay, está en su argumento
const NO_COMANDO = '(?!\\(?ConvertTo-SecureString\\b)';
const ENTRE_COMILLAS = `(?:"${NO_TAPADO}${NO_VARIABLE}(?!\\s)[^"\\n]{4,}"|'${NO_TAPADO}${NO_VARIABLE}(?!\\s)[^'\\n]{4,}')`;
const AUTH_RE = new RegExp(`(authorization)(?:\\s*[:=]\\s*${NO_TAPADO}${NO_VARIABLE}[^"'\\n;&|\\s\\\\][^"'\\n;&|]*|["']?\\s*[:=]\\s*(["'])(?:basic|bearer|token|digest|negotiate)\\s${NO_TAPADO}${NO_VARIABLE}[^"'\\n]*\\2)`, 'gi');
const SIG_RE = new RegExp(`([?&]sig=)${NO_TAPADO}[^&"'\\s]+`, 'gi');
const URL_CRED_RE = /(\b[a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s]*@/gi;
const URL_USER_RE = /(\b[a-z][a-z0-9+.-]*:\/\/)[A-Za-z0-9_]{20,}@/gi;
const URL_EMPTY_USER_RE = new RegExp(`(\\b[a-z][a-z0-9+.-]*:\\/\\/):${NO_TAPADO}${NO_VARIABLE}[^/\\s@]+@`, 'gi');
// el usuario de -u y --user: también uno de dominio (CORP\dev) o con + o %; un uid:gid (1000:1000) no es usuario:clave
const USUARIO = '(?:[A-Za-z0-9_\\\\][A-Za-z0-9_.@\\\\+%-]*)';
const DASH_U_RE = new RegExp(`((?:\\s-u(?:\\s+|(?=${USUARIO}:))|\\s--user[\\s=]+)["']?)(?!\\d+:\\d+(?:["'\\s]|$))${USUARIO}?:(?!\\/\\/)${NO_VARIABLE}${NO_TAPADO}[^\\s"']+`, 'g');
const DASH_U_KEY_RE = new RegExp(`((?:\\s-u\\s+|\\s--user[\\s=]+)["']?)${NO_TAPADO}[A-Za-z0-9_.-]{16,}:(?=["'\\s]|$)`, 'g');
// entre comillas simples un «$» es parte de la clave (el shell no lo expande); una redirección (`-p > out`) no es un valor
const VALOR_DE_OPCION = `("${NO_VARIABLE}[^"\\n]*"|'[^'\\n]*'|${NO_VARIABLE}${NO_TAPADO}(?![-<>])[^\\s"';|&]+)`;
// la herramienta como comando: suelta, con su ruta (/opt/…/sqlcmd, ./sqlcmd) o con .exe, en mayúsculas o en minúsculas;
// mysql con ruta sólo desde una carpeta bin (/var/lib/mysql es la carpeta de sus datos, no el comando)
const COMANDO = '(?:^|[\\s;&|(`"\'])';
const SIN_MAYUSCULAS = (w) => w.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`);
const HERRAMIENTA = (nombres, ruta) => `${COMANDO}${ruta}(?:${nombres.map(SIN_MAYUSCULAS).join('|')})(?:\\.[Ee][Xx][Ee])?["']?(?=\\s)`;
const CUALQUIER_RUTA = '(?:[^\\s"\'|;&(`]*[\\\\/])?';
const RUTA_BIN = '(?:[^\\s"\'|;&(`]*[\\\\/][Bb][Ii][Nn][\\\\/])?';
const TRAMO = '(?:[^|;&\\n]|[\\\\`]\\r?\\n)*?';
const CLAVE_DE_HERRAMIENTA = (valor) => [
  new RegExp(`(${HERRAMIENTA(['sqlcmd', 'bcp', 'osql'], CUALQUIER_RUTA)}${TRAMO}\\s-P\\s*)${valor}`, 'g'),
  new RegExp(`(${HERRAMIENTA(['mysql', 'mysqldump', 'mysqladmin', 'mariadb'], RUTA_BIN)}${TRAMO}\\s-p)${valor}`, 'g'),
  new RegExp(`(${HERRAMIENTA(['sshpass'], CUALQUIER_RUTA)}\\s+-p\\s*)${valor}`, 'g'),
  new RegExp(`(${HERRAMIENTA(['redis-cli'], CUALQUIER_RUTA)}${TRAMO}\\s-a\\s+)${valor}`, 'g'),
  new RegExp(`(${COMANDO}(?:docker|podman|nerdctl|helm|oras)\\s+(?:registry\\s+)?login(?=\\s)${TRAMO}\\s-p\\s+)${valor}`, 'g'),
  new RegExp(`(${COMANDO}az\\s+login(?=\\s)${TRAMO}\\s-p\\s+)${valor}`, 'g'),
  // la clave del certificado de desarrollo (`dotnet dev-certs https -ep x.pfx -p …`) y la de twine al subir un paquete
  // (`twine upload -p …`, también `python -m twine`): `-p` o `--password`, con blanco o con «=»
  new RegExp(`(${HERRAMIENTA(['dotnet'], CUALQUIER_RUTA)}\\s+dev-certs(?=\\s)${TRAMO}\\s(?:-p|--password)(?:\\s+|=))${valor}`, 'g'),
  new RegExp(`((?:${HERRAMIENTA(['twine'], CUALQUIER_RUTA)}|${COMANDO}(?:python3?|py)(?:\\.exe)?\\s+-m\\s+twine(?=\\s))${TRAMO}\\s(?:-p|--password)(?:\\s+|=))${valor}`, 'g'),
];
const CLAVE_DE_HERRAMIENTA_RES = CLAVE_DE_HERRAMIENTA(VALOR_DE_OPCION);
// mongo y sus herramientas sólo en la posición de un comando: al principio, después de un separador, de una palabra del
// shell que abre un comando (if, do, until, !, {…) o de una comilla que abre (`bash -c "…"`, no la de `-m "…"`), detrás
// de variables y de envoltorios (sudo, env, timeout, ssh <host>, npx, xargs…), o dentro de un contenedor (docker exec,
// docker run <imagen>, docker compose exec|run <servicio>, kubectl … exec … --). «mongo» es también el nombre de un
// contenedor, de una imagen o de un argumento entre comillas, y ahí su -p es el de otro programa
const POSICION_DE_COMANDO = '(?:^|[;&|(`\\n]|\\$\\(|(?<![^\\s=])(?<!(?:^|\\s)(?:-m|--message)[\\s=]+)["\'])\\s*';
// una palabra del shell: pedazos pegados (texto sin blancos ni comillas, un "…", un '…' o un `$(…)`), así «"$PWD":/b» o
// «"$P"_mongo_1» son una sola palabra. Cada pedazo de texto es un carácter y no puede ser una comilla ni abrir un `$(`:
// la palabra se lee de una sola manera, y una que no termina en un blanco se descarta sin probar otros cortes
const PIEZA = '(?:"[^"\\n]*"|\'[^\'\\n]*\'|\\$\\([^)\\n]*\\)|(?!\\$\\()[^\\s"\'])';
const PALABRA = `(?:${PIEZA})+`;
const MONGO = ['mongo', 'mongosh', 'mongodump', 'mongorestore', 'mongoexport', 'mongoimport', 'mongostat', 'mongotop', 'mongofiles'];
const NOMBRES_MONGO = `(?:${MONGO.map(SIN_MAYUSCULAS).join('|')})(?:\\.[Ee][Xx][Ee])?`;
// cada tramo se lee de una sola manera: una opción que lleva valor (`env -u NOMBRE`) no se lee también como opción suelta
// seguida de la palabra que viene, y la opción con su valor pegado (`-n1`, `--user=x`) la toma sólo la opción suelta. Si
// dos caminos leyeran lo mismo, una opción repetida muchas veces haría crecer el retroceso sin freno y colgaría el gancho.
// La última opción que lleva valor se lee también suelta, pero sólo si lo que sigue es el programa de mongo (`env -u mongo
// -p …`, `timeout -k 10 mongosh`): la segunda lectura queda en un solo lugar, no en cada opción
const ES_MONGO = `${CUALQUIER_RUTA}${NOMBRES_MONGO}\\s`;
const ENVOLTORIO = (nombre, conValor, valor, sigue = ES_MONGO) => `${nombre}(?:\\s+-${conValor}\\s+${valor}|\\s+-(?!${conValor}(?:\\s|$))${PALABRA})*`
  + `(?:\\s+-${conValor}(?=\\s+${sigue}))?`;
const NO_OPCION = `(?!-)${PALABRA}`;
// watch: sólo -n lleva valor (-d es una opción suelta, su «=permanent» va pegado)
const ANTEPUESTO = `(?:(?:[A-Za-z_][A-Za-z0-9_]*=(?:${PIEZA})*|if|then|elif|else|do|while|until|!|\\{`
  + `|${ENVOLTORIO('sudo', '(?:[ugCDhRT]|-(?:user|group|chdir|host|prompt))', PALABRA)}`
  + `|${ENVOLTORIO('env', '[uSC]', PALABRA)}|${ENVOLTORIO('timeout', '[sk]', PALABRA, `\\d\\S*\\s+${ES_MONGO}`)}\\s+(?=\\d)${PALABRA}|${ENVOLTORIO('nice', 'n', PALABRA)}`
  + `|${ENVOLTORIO('xargs', '[IEdLnPs]', PALABRA)}|${ENVOLTORIO('watch', 'n', PALABRA)}|stdbuf(?:\\s+-${PALABRA})*|npx(?:\\s+-${PALABRA})*`
  + `|${ENVOLTORIO('ssh', '[bcDEeFIiJLlmOopQRSWw]', PALABRA, '(?!)')}\\s+${NO_OPCION}|exec|time|nohup|command|winpty|wsl)\\s+)*`;
// el contenedor o la imagen: una palabra que no es una opción
const OBJETIVO = NO_OPCION;
// una opción de docker: las de la lista llevan su valor (`--name db`), así el valor nunca se toma por el contenedor
const OPCION_DOCKER = (conValor) => `\\s+(?:--?(?:${conValor})(?:\\s+|=)${OBJETIVO}|--?(?!(?:${conValor})(?:[\\s=]|$))[A-Za-z][\\w-]*(?:=(?:${PIEZA})*)?)`;
// kubectl … exec … --: las palabras hasta el primer «exec» y de ahí hasta el primer «--», sin cruzar un «|», un «;» o un «&»
// fuera de comillas. Con dos tramos que se estiran a cualquier largo, cada «(oc » repetido multiplicaba las lecturas
const PALABRA_DEL_COMANDO = `(?:"[^"\\n]*"|'[^'\\n]*'|\\$\\([^)\\n]*\\)|(?!\\$\\()[^\\s"'|;&])+`;
const DOCKER_GLOBAL = 'context|c|host|H|config|log-level|l|tlscacert|tlscert|tlskey';
const DOCKER_EXEC = 'e|u|w|env|user|workdir|env-file|detach-keys|index';
const DOCKER_RUN = 'e|u|w|v|p|h|l|m|env|user|workdir|name|network|net|volume|publish|hostname|label|memory|entrypoint|env-file'
  + '|mount|platform|add-host|link|cpus|restart|log-driver|log-opt|ulimit|device|dns|expose|pull|shm-size|stop-signal|pid|ipc'
  + '|runtime|cap-add|cap-drop|security-opt|tmpfs|volumes-from|gpus|cidfile|network-alias';
const COMPOSE_GLOBAL = 'f|file|p|project-name|profile|env-file|project-directory|ansi|progress';
const DOCKER = `(?:docker|podman|nerdctl)(?:${OPCION_DOCKER(DOCKER_GLOBAL)})*`;
const DENTRO_DE_CONTENEDOR = `(?:${DOCKER}\\s+(?:container\\s+)?exec(?:${OPCION_DOCKER(DOCKER_EXEC)})*\\s+${OBJETIVO}\\s+`
  + `|${DOCKER}\\s+(?:container\\s+)?run(?:${OPCION_DOCKER(DOCKER_RUN)})*\\s+${OBJETIVO}\\s+`
  + `|(?:${DOCKER}\\s+compose|docker-compose|podman-compose)(?:${OPCION_DOCKER(COMPOSE_GLOBAL)})*\\s+`
  + `(?:exec(?:${OPCION_DOCKER(DOCKER_EXEC)})*|run(?:${OPCION_DOCKER(DOCKER_RUN)})*)\\s+${OBJETIVO}\\s+`
  + `|(?:kubectl|oc)(?:\\s+(?!exec(?:\\s|$))${PALABRA_DEL_COMANDO})*\\s+exec(?:\\s+(?!--(?:\\s|$))${PALABRA_DEL_COMANDO})*\\s+--\\s+)`;
// el programa suelto o con su ruta, o con la ruta entera entre comillas (la de «Program Files» trae blancos)
const PROGRAMA_MONGO = `(?:${CUALQUIER_RUTA}${NOMBRES_MONGO}|(?<comilla>["'])(?:[^"'\\n]*[\\\\/])?${NOMBRES_MONGO}\\k<comilla>)(?=\\s)`;
// hasta la opción, el tramo cruza enteros los textos entre comillas: un «&» o un «;» en una dirección o en un --eval no
// terminan el comando
const TRAMO_CON_COMILLAS = '(?:"[^"\\n]*"|\'[^\'\\n]*\'|[^|;&\\n"\']|[\\\\`]\\r?\\n)*?';
CLAVE_DE_HERRAMIENTA_RES.push(new RegExp(`(${POSICION_DE_COMANDO}${ANTEPUESTO}(?:${DENTRO_DE_CONTENEDOR}${ANTEPUESTO})?${PROGRAMA_MONGO}${TRAMO_CON_COMILLAS}(?:\\s-p\\s*|\\s--password(?:\\s+|=)))${VALOR_DE_OPCION}`, 'g'));
// «pass» y «passphrase» son también palabras comunes («the test will pass»): cuentan sólo como asignación (pass=…), como
// clave de un JSON («"pass": …»), como clave entre comillas en YAML (passphrase: "…") o como opción (--pass, --passphrase,
// el pass: de openssl); una opción que sigue con otra palabra (--passWithNoTests, --passphrase-fd) no es la clave. Sin
// comillas en el valor cuenta sólo la asignación del shell, pegada (`pass=…`): con blancos (`pass = total - failed`) o en
// un JSON (`"pass": 1500`) es código o un resumen de pruebas, y un número detrás de un prefijo (`num_pass=1024`) un conteo.
// Con blancos cuenta el renglón de configuración (`pass = valor` y nada más hasta el fin del renglón o un «;», con su «&» o
// su «,»), no el código (`const pass = …`, `pass = total - failed`)
const PASS_RE = new RegExp(`${INICIO}((?:[A-Za-z0-9]+_)*pass(?:phrase)?)(?:(?:["']\\s*:\\s*|\\s*=\\s*|(?<=phrase)\\s*:\\s*)(?=["'])${ENTRE_COMILLAS}|=${NO_TAPADO}${NO_VARIABLE}(?![{(\\[<\\\\])(?!(?:true|false|null|none)(?![^\\s"'&;,]))(?!(?<=_pass(?:phrase)?=)\\d+(?![^\\s"'&;,]))[^\\s"'&;,]{4,}|(?<!\\b(?:const|let|var|local|my)\\s+(?:[A-Za-z0-9]+_)*pass(?:phrase)?)(?:\\s+=\\s*|=\\s+)${NO_TAPADO}${NO_VARIABLE}(?![{(\\[<\\\\])(?!(?:true|false|null|none)(?![^\\s"'&;,]))[^\\s"';]{4,}(?=[ \\t]*(?:$|[;\\r\\n])))`, 'gi');
const PASS_OPTION_RE = new RegExp(`((?:^|\\s)(?:--pass|--?passphrase)(?:\\s+|=)|(?:^|\\s)-pass(?:in|out)?\\s+pass:)${VALOR_DE_OPCION}`, 'g');
// las reglas que alargan el valor más allá de un «&» o una «,» frenan antes de otra asignación pegada (`key=k,password="…"`,
// `{token:t,password: "…"}`): si se comieran su nombre, la clave de la segunda quedaría a la vista. Tampoco toman un valor que
// abre con «=» o «:» (`token === '…'`): es una comparación, y su literal lo tapa la regla de siempre
const NO_OTRA_ASIGNACION = '(?![&,][^\\s;&,:=]*\\s*[:=])';
const NO_COMPARACION = '(?![=:])';
// el valor de una cadena de conexión llega hasta el «;» que la separa, la comilla que la cierra o un blanco: un «&» o una
// «,» son parte de la clave. Cuenta como cadena el nombre después de un «;», o uno cuyo valor termina en «;»
const CONEXION_NOMBRES = '(password|passwd|pwd|accountkey|sharedaccesskey|sharedaccesssignature|access[_ ]?key|api[_-]?key|secret|token)';
const NO_BOOLEANO = '(?!(?:true|false|null|none)(?=[;"\'\\s]|$))';
const VALOR_DE_CONEXION = `${NO_COMPARACION}${NO_TAPADO}${NO_VARIABLE}${NO_BOOLEANO}(?:${NO_OTRA_ASIGNACION}[^;"'\\s])+`;
const CONEXION_RE = new RegExp(`(?:(?<=;\\s*)${CONEXION_NOMBRES}\\s*=\\s*${VALOR_DE_CONEXION}|${INICIO}${CONEXION_NOMBRES}\\s*=\\s*${VALOR_DE_CONEXION}(?=;))`, 'gi');
// «pwd» entre comillas, en minúscula o detrás de otra parte (DB_PWD); «PWD» solo es la carpeta del shell
const QUOTED_PWD_RE = new RegExp(`${INICIO}((?:[A-Za-z0-9]+_)+[Pp][Ww][Dd]|pwd|Pwd)["']?\\s*[:=]\\s*${ENTRE_COMILLAS}`, 'g');
// una clave sin comillas con una «,» adentro: la coma no corta la palabra del shell, y cortarla ahí deja ver el resto
const COMMA_SECRET_RE = new RegExp(`${INICIO}${NOMBRE('(?:password|passwd|pwd|secret|token)')}\\s*=\\s*${NO_COMPARACION}${NO_TAPADO}${NO_VARIABLE}(?=[^\\s"'&;,]*,[^\\s"'&;,])(?:${NO_OTRA_ASIGNACION}[^\\s"'&;])+`, 'gi');
// PowerShell: la clave en texto de ConvertTo-SecureString, y la de una opción (-Password 'x') entre comillas
const SECURE_STRING_RE = new RegExp(`(ConvertTo-SecureString\\s+(?:-String\\s+)?)${ENTRE_COMILLAS.replace(/\{4,\}/g, '+')}`, 'gi');
const OPTION_QUOTED_SECRET_RE = new RegExp(`(\\s--?(?:password|passwd|secret|token|api-?key))\\s+${ENTRE_COMILLAS}`, 'gi');
const QUOTED_SECRET_RE = new RegExp(`${INICIO}${NOMBRE(FUERTES)}["']?\\s*[:=]\\s*${ENTRE_COMILLAS}`, 'gi');
// con las demás palabras (ENCRYPTION_KEY, AZURE_DEVOPS_EXT_PAT, bearer), entre comillas el valor también llega entero; desde
// 8 caracteres, como sin comillas, porque «key» suele ser el nombre de un campo cualquiera
const QUOTED_WEAK_SECRET_RE = new RegExp(`${INICIO}${NOMBRE(PALABRAS)}["']?\\s*[:=]\\s*${ENTRE_COMILLAS.replace(/\{4,\}/g, '{8,}')}`, 'gi');
// las comillas que encierran la asignación entera (`-e "DB_PASSWORD=…"`, `"X-Api-Key: …"`, el conninfo de psql): ahí el
// valor llega hasta el próximo blanco, un «;» o la comilla que cierra, y un «&» o una «,» son parte de la clave; una «,»
// al final o un valor de verdad (`password: false, …`) son código. «pass» cuenta sólo pegado al «=» (`user=dev&pass=…`).
// Un valor que abre con su propia comilla no se toma acá: lo tapan las reglas de valor entre comillas, que llegan hasta la
// comilla que lo cierra aunque traiga un blanco o un «;» (`sh -c 'PASSWORD="a,b c" ./run.sh'`)
const TEXTO_ENTRE_COMILLAS_RE = /"[^"\n]*"|'[^'\n]*'/g;
const ASIGNACION_EN_COMILLAS_RE = new RegExp(`${INICIO}(?:${NOMBRE(PALABRAS)}\\s*[:=]\\s*|((?:[A-Za-z0-9]+_)*pass(?:phrase)?)=)(?!["'])${NO_COMPARACION}${NO_TAPADO}${NO_VARIABLE}(?!(?:true|false|null|none)(?![A-Za-z0-9]))(?=[^\\s;]*[&,][^\\s;])(?:${NO_OTRA_ASIGNACION}[^\\s;]){4,}`, 'gi');
const SECRET_RE = new RegExp(`${INICIO}${NOMBRE(PALABRAS)}["':\\s=]+["']?${NO_TAPADO}${NO_COMANDO}[^\\s"'&;,]{8,}`, 'gi');
// un nombre en mayúsculas con la palabra pegada (PGPASSWORD=, SQLCMDPASSWORD=, SSHPASS=, DB_PASS=; no BYPASS ni COMPASS);
// entre comillas, el valor llega hasta la comilla que cierra: un «&» o una «,» adentro no cortan la palabra del shell
const UPPER_SECRET_RE = new RegExp(`${INICIO}((?:[A-Z0-9]+_)*(?:[A-Z0-9]*(?:PASSWORD|PASSWD|SECRET|TOKEN|APIKEY)|[A-Z0-9]*(?<!BY|COM|SUR|TRES)PASS(?![A-Z0-9_]))(?:_[A-Z0-9]+)*)\\s*=\\s*(?:${ENTRE_COMILLAS}|["']?${NO_TAPADO}${NO_VARIABLE}[^\\s"'&;,]{4,})`, 'g');
// un JSON con las comillas escapadas dentro de un texto entre comillas dobles: {\"password\":\"…\"}
const ESCAPED_JSON_SECRET_RE = new RegExp(`${INICIO}((?:[A-Za-z0-9]+_)*[A-Za-z0-9]*(?:password|passwd|secret|token|api_?key|access_?key|private_?key))\\\\"\\s*:\\s*\\\\"${NO_TAPADO}${NO_VARIABLE}[^"\\\\\\n]+\\\\"`, 'gi');
// una clave corta: no un valor de verdad o mentira (password: false), ni el comienzo de un objeto o una variable
const SHORT_SECRET_RE = new RegExp(`${INICIO}${NOMBRE('(?:password|passwd|secret)')}\\s*[:=]\\s*${NO_TAPADO}(?![{(\\[<$\\\\])(?!(?:true|false|null|none)(?![^\\s"'&;,]))[^\\s"'&;,]{4,7}(?=[\\s"'&;,]|$)`, 'gi');
// el nombre pegado a otra palabra (accessToken, DBPassword, JWTSecret) o que es justo uno de estos (secretKey, privateKey)
const CAMEL = '(Token|Secret|Password|Passwd|Pwd|ApiKey|AccessKey|AccountKey|PrivateKey|SecretKey)';
const EXACTO = '(secretKey|privateKey|apiKey|accessKey)';
const CAMEL_VALOR = `(?:["']?\\s*[:=]\\s*${ENTRE_COMILLAS}|["']?\\s*[:=]\\s*["']?${NO_TAPADO}${NO_VARIABLE}${NO_COMANDO}[^\\s"'&;,]{8,})`;
const CAMEL_SECRET_RE = new RegExp(`(?<=[A-Za-z0-9])${CAMEL}${CAMEL_VALOR}|(?<![A-Za-z0-9])${EXACTO}${CAMEL_VALOR}|(?<=--[a-z][A-Za-z0-9]*)${CAMEL}\\s+${NO_TAPADO}${NO_VARIABLE}(?!-)[^\\s"'&;,]{8,}|(?<=--)${EXACTO}\\s+${NO_TAPADO}${NO_VARIABLE}(?!-)[^\\s"'&;,]{8,}`, 'g');
const SK_RE = /\b(sk-[A-Za-z0-9_-]{16,})/g;
const GHP_RE = new RegExp(`${INICIO_DE_TOKEN}((?:gh[pousr]_|github_pat_)[A-Za-z0-9_-]{16,})`, 'g');
// los permisos de Azure DevOps: los de 52 letras de base32 y los de 84 con la marca AZDO
const ADO_RE = new RegExp(`${INICIO_DE_TOKEN}(?:[A-Za-z0-9]{76}AZDO[A-Za-z0-9]{4}|[a-z2-7]{52})(?![A-Za-z0-9])`, 'g');
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/g;
const AKIA_RE = /\bAKIA[0-9A-Z]{16}\b/g;

// en el piso, el valor de una opción entre comillas simples tampoco es una variable, y un valor de nombre en mayúsculas
// corta en la comilla como los demás
const VALOR_DE_OPCION_CORTO = `("${NO_VARIABLE}[^"\\n]*"|'${NO_VARIABLE}[^'\\n]*'|${NO_VARIABLE}${NO_TAPADO}(?!-)[^\\s"';|&]+)`;
const UPPER_SECRET_CORTO_RE = new RegExp(`${INICIO}((?:[A-Z0-9]+_)*(?:[A-Z0-9]*(?:PASSWORD|PASSWD|SECRET|TOKEN|APIKEY)|[A-Z0-9]*(?<!BY|COM|SUR|TRES)PASS(?![A-Z0-9_]))(?:_[A-Z0-9]+)*)\\s*=\\s*["']?${NO_TAPADO}${NO_VARIABLE}[^\\s"'&;,]{4,}`, 'g');
// el piso: las reglas de valor corto, solas y en este orden. Sin comillas cortan la clave en el primer «&», «,», «;» o
// blanco y no saben de cadenas de conexión ni de asignaciones dentro de comillas, pero tampoco dependen de lo que las
// reglas largas tapan antes que ellas. Lo que el piso quita se tapa siempre: si una regla larga se come el nombre de otra clave, o su
// marca deja a una regla corta sin su valor, la clave igual queda tapada. Cada regla trae lo que deja a la vista (el nombre
// o la opción del principio, el grupo 1) y lo que pone en lugar del valor
const PISO = [
  [AUTH_RE, '$1: [REDACTED]'], [SIG_RE, '$1[REDACTED]'], [URL_CRED_RE, '$1[REDACTED]@'], [URL_USER_RE, '$1[REDACTED]@'],
  [URL_EMPTY_USER_RE, '$1:[REDACTED]@'], [DASH_U_RE, '$1[REDACTED]'], [DASH_U_KEY_RE, '$1[REDACTED]:'],
  ...CLAVE_DE_HERRAMIENTA(VALOR_DE_OPCION_CORTO).map((re) => [re, '$1[REDACTED]']),
  [SECURE_STRING_RE, "$1'[REDACTED]'"], [OPTION_QUOTED_SECRET_RE, '$1 [REDACTED]'], [ESCAPED_JSON_SECRET_RE, '$1\\":\\"[REDACTED]\\"'],
  [QUOTED_SECRET_RE, '$1=[REDACTED]'], [SECRET_RE, '$1=[REDACTED]'], [SHORT_SECRET_RE, '$1=[REDACTED]'], [UPPER_SECRET_CORTO_RE, '$1=[REDACTED]'],
  [CAMEL_SECRET_RE, null], [SK_RE, '[REDACTED-SK]'], [GHP_RE, '[REDACTED-GHP]'], [ADO_RE, '[REDACTED-ADO]'],
  [JWT_RE, '[REDACTED-JWT]'], [AKIA_RE, '[REDACTED-AKIA]'],
];
const MARCA_RE = /\[REDACTED[A-Z-]*\]/g;
// el trozo más corto que el piso hace cumplir: la clave corta de siempre tiene 4 caracteres
const TROZO = 4;

/** Los valores que el piso quita de `texto`, sin las marcas y sin los signos de los bordes. */
function quitadosPorElPiso(texto) {
  const quitados = [];
  let t = texto;
  for (const [re, plantilla] of PISO) {
    t = t.replace(re, (m, ...resto) => {
      const grupos = resto.slice(0, resto.findIndex((x) => typeof x === 'number'));
      const nombre = plantilla === null ? grupos.find(Boolean) || '' : plantilla.startsWith('$1') ? grupos[0] || '' : '';
      for (const trozo of m.slice(nombre.length).split(MARCA_RE)) {
        const limpio = trozo.replace(/^[\s"'`:=]+|[\s"'`:=]+$/g, '');
        if (limpio.length >= TROZO) quitados.push(limpio);
      }
      return plantilla === null ? `${nombre}=[REDACTED]` : plantilla.split('$1').join(nombre);
    });
  }
  return quitados;
}

/** Tapa en `out` cada tramo de 4 o más caracteres que es parte de un valor que el piso quitó (fuera de las marcas). */
function taparLoDelPiso(out, quitados) {
  if (!quitados.length) return out;
  const tramos = new Set();
  for (const q of quitados) for (let i = 0; i + TROZO <= q.length; i++) tramos.add(q.slice(i, i + TROZO));
  const tapar = new Uint8Array(out.length);
  const enMarca = new Uint8Array(out.length);
  for (const m of out.matchAll(MARCA_RE)) enMarca.fill(1, m.index, m.index + m[0].length);
  let alguno = false;
  for (let i = 0; i + TROZO <= out.length; i++) {
    if (!tramos.has(out.slice(i, i + TROZO))) continue;
    let libre = true;
    for (let k = i; k < i + TROZO; k++) if (enMarca[k]) { libre = false; break; }
    if (libre) { tapar.fill(1, i, i + TROZO); alguno = true; }
  }
  if (!alguno) return out;
  let r = '';
  for (let i = 0; i < out.length; i++) {
    if (!tapar[i]) { r += out[i]; continue; }
    r += '[REDACTED]';
    while (i + 1 < out.length && tapar[i + 1]) i++;
  }
  return r;
}

/** Una vuelta de las reglas, de las largas a las de forma propia (ConvertTo-SecureString antes que todas). */
function aplicarReglas(texto) {
  let out = texto;
  // primero la de ConvertTo-SecureString: si corre después, la cadena de conexión o la asignación toman el comando como
  // valor y su argumento queda a la vista, y una clave de menos de 4 caracteres no la tapa el piso
  out = out.replace(SECURE_STRING_RE, "$1'[REDACTED]'");
  out = out.replace(AUTH_RE, '$1: [REDACTED]');
  out = out.replace(SIG_RE, '$1[REDACTED]');
  out = out.replace(URL_CRED_RE, '$1[REDACTED]@');
  out = out.replace(URL_USER_RE, '$1[REDACTED]@');
  out = out.replace(URL_EMPTY_USER_RE, '$1:[REDACTED]@');
  out = out.replace(DASH_U_RE, '$1[REDACTED]');
  out = out.replace(DASH_U_KEY_RE, '$1[REDACTED]:');
  for (const re of CLAVE_DE_HERRAMIENTA_RES) out = out.replace(re, '$1[REDACTED]');
  out = out.replace(CONEXION_RE, (m, a, b) => `${a || b}=[REDACTED]`);
  out = out.replace(TEXTO_ENTRE_COMILLAS_RE, (t) => t[0] + t.slice(1, -1).replace(ASIGNACION_EN_COMILLAS_RE, (m, a, b) => `${a || b}=[REDACTED]`) + t[0]);
  out = out.replace(OPTION_QUOTED_SECRET_RE, '$1 [REDACTED]');
  out = out.replace(ESCAPED_JSON_SECRET_RE, '$1\\":\\"[REDACTED]\\"');
  out = out.replace(QUOTED_SECRET_RE, '$1=[REDACTED]');
  out = out.replace(QUOTED_WEAK_SECRET_RE, '$1=[REDACTED]');
  out = out.replace(QUOTED_PWD_RE, '$1=[REDACTED]');
  out = out.replace(COMMA_SECRET_RE, '$1=[REDACTED]');
  out = out.replace(PASS_OPTION_RE, '$1[REDACTED]');
  out = out.replace(PASS_RE, '$1=[REDACTED]');
  out = out.replace(SECRET_RE, '$1=[REDACTED]');
  out = out.replace(SHORT_SECRET_RE, '$1=[REDACTED]');
  out = out.replace(UPPER_SECRET_RE, '$1=[REDACTED]');
  out = out.replace(CAMEL_SECRET_RE, (m, a, b, c, d) => `${a || b || c || d}=[REDACTED]`);
  out = out.replace(SK_RE, '[REDACTED-SK]');
  out = out.replace(GHP_RE, '[REDACTED-GHP]');
  out = out.replace(ADO_RE, '[REDACTED-ADO]');
  out = out.replace(JWT_RE, '[REDACTED-JWT]');
  out = out.replace(AKIA_RE, '[REDACTED-AKIA]');
  return out;
}

// El tope de largo (A319). Un tramo largo sin espacios con una palabra de clave repetida («key_key_key_…») hacía lento el
// saneado: las reglas lo recorren de muchas maneras, y el tiempo crecía ocho veces cada vez que el largo se duplicaba
// (9,7 s con 4.000 caracteres). Un tramo de más de TRAMO_MAX caracteres sin espacios se tapa entero antes de las reglas:
// en un resumen de 500 no aporta nada legible, y puede ser una clave. Quedan el nombre de la opción (`--token=`) y las
// comillas de los bordes, para que las reglas sigan leyendo lo de alrededor. Lo que el piso necesita del tramo —el valor
// de cada `nombre=valor` cuyo nombre es de clave y los tokens con forma propia— se saca con una pasada lineal.
const TRAMO_MAX = 200;
const TRAMO_LARGO_RE = new RegExp(`\\S{${TRAMO_MAX + 1},}`, 'g');
const NOMBRE_DE_CLAVE_RE = /(?:key|token|pass|pwd|secret|bearer|pat|sig|auth|cred)/i;
const TOKENS_RE = [SK_RE, GHP_RE, ADO_RE, JWT_RE, AKIA_RE];
const SIN_COMILLAS = (x) => x.replace(/^["'`]+|["'`]+$/g, '');

/** El texto con cada tramo largo tapado, y lo que el piso tiene que tapar en el resto: `{ texto, quitados }`. */
function taparTramosLargos(texto) {
  const quitados = [];
  const out = texto.replace(TRAMO_LARGO_RE, (tramo) => {
    for (const re of TOKENS_RE) for (const m of tramo.matchAll(re)) if (m[0].length >= TROZO) quitados.push(m[0]);
    for (const pieza of tramo.split(/[&?;,|]+/)) {
      const k = pieza.search(/[=:]/);
      if (k <= 0 || k > 64) continue;
      const valor = SIN_COMILLAS(pieza.slice(k + 1).replace(/^[=:]+/, ''));
      if (NOMBRE_DE_CLAVE_RE.test(pieza.slice(0, k)) && valor.length >= TROZO) quitados.push(valor);
    }
    const abre = /^["'`(]*/.exec(tramo)[0];
    const cierra = /["'`)]*$/.exec(tramo.slice(abre.length))[0];
    const medio = tramo.slice(abre.length, tramo.length - cierra.length);
    // el nombre de la opción, si es corto y de letras: `--token=`, `password:`
    const nombre = /^-{0,2}[A-Za-z_][\w.-]{0,63}[=:]/.exec(medio);
    return `${abre}${nombre ? nombre[0] : ''}[REDACTED-LARGO]${cierra}`;
  });
  return { texto: out, quitados };
}

function sanitize(s, home) {
  if (!s) return s;
  // del resumen quedan 500 caracteres: de un comando enorme se sanea un tramo de sobra, y el saneado no se vuelve lento
  let out = String(s).slice(0, 8 * MAX_SUMMARY);
  if (home) out = out.split(home).join('$HOME');
  const largos = taparTramosLargos(out);
  out = largos.texto;
  // vueltas hasta que otra no cambie nada (a lo sumo cuatro): una marca puede dejar a la vista de otra regla un valor que
  // antes no veía, y sanear dos veces tiene que dar lo mismo. En cada vuelta el piso mira el texto que entra, y lo que
  // tenían adentro los tramos largos
  for (let vuelta = 0; vuelta < 4; vuelta++) {
    const antes = out;
    out = taparLoDelPiso(aplicarReglas(out), [...quitadosPorElPiso(out), ...largos.quitados]);
    if (out === antes) break;
  }
  if (out.length > MAX_SUMMARY) {
    // el corte no parte una marca: una a medias («[REDACTE») se lee como un valor y se volvería a tapar
    let corte = out.slice(0, MAX_SUMMARY - 3);
    const marca = /\[[A-Z-]*$/.exec(corte);
    if (marca && ('[REDACTED'.startsWith(marca[0]) || marca[0].startsWith('[REDACTED'))) corte = corte.slice(0, marca.index);
    out = `${corte}...`;
  }
  return out;
}

/** Lo que se graba de cada herramienta; de las que no están en la lista (las MCP incluidas), sólo el nombre. */
function summarize(tool, input) {
  const i = input && typeof input === 'object' ? input : {};
  if (tool === 'Read' || tool === 'Edit' || tool === 'Write') return i.file_path || '';
  if (tool === 'Bash' || tool === 'PowerShell') return i.command || '';
  if (tool === 'Grep' || tool === 'Glob') return i.pattern || '';
  if (tool === 'Task' || tool === 'Agent') return i.description || '';
  if (tool === 'Skill') return i.skill || '';
  return null;
}

// ── el repo y su remoto, leídos de .git sin lanzar git ────────────────────────────────────────────────────────────
// las barras repetidas se juntan (salvo al principio, la de una ruta de red): `$TMPDIR` en la Mac termina en `/` y un
// cwd armado con él trae `//`, que si no nunca empieza con la raíz de repos
const toSlash = (p) => String(p).replace(/\\/g, '/').replace(/(?!^)\/{2,}/g, '/');

/** La carpeta del repo que contiene `cwd` y la carpeta `.git` común (la que tiene el `config`). */
function findRepo(cwd) {
  let dir = path.resolve(cwd);
  for (;;) {
    const dotGit = path.join(dir, '.git');
    let st = null;
    try { st = fs.statSync(dotGit); } catch (_) { st = null; }
    if (st && st.isDirectory()) return { root: dir, common: dotGit };
    if (st && st.isFile()) {
      const m = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(dotGit, 'utf8'));
      if (!m) return { root: dir, common: null };
      const gitdir = path.resolve(dir, m[1].trim());
      let common;
      try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); } catch (_) { common = gitdir; }
      return { root: dir, common };
    }
    const up = path.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

/** El host y la organización del remoto, en minúsculas; lo que no se reconoce, null. */
function canonOrigin(url) {
  const u = String(url || '').trim();
  let m = /^https?:\/\/(?:[^@/]+@)?dev\.azure\.com\/([^/]+)/i.exec(u)
    || /^(?:ssh:\/\/)?git@ssh\.dev\.azure\.com:v3\/([^/]+)/i.exec(u)
    || /^(?:ssh:\/\/)?([^@/]+)@vs-ssh\.visualstudio\.com/i.exec(u)
    || /^https?:\/\/(?:[^@/]+@)?([^./]+)\.visualstudio\.com\//i.exec(u);
  if (m) return `dev.azure.com/${m[1].toLowerCase()}`;
  m = /^https?:\/\/(?:[^@/]+@)?github\.com\/([^/]+)/i.exec(u) || /^(?:ssh:\/\/)?git@github\.com[:/]([^/]+)/i.exec(u);
  if (m) return `github.com/${m[1].toLowerCase()}`;
  return null;
}

/** La URL del remoto `origin` en un `.git/config`, o null. */
function originUrl(configText) {
  const m = /\[remote\s+"origin"\]([\s\S]*?)(?=\n\s*\[|$)/.exec(configText);
  if (!m) return null;
  const u = /^\s*url\s*=\s*(.+)$/m.exec(m[1]);
  return u ? u[1].trim() : null;
}

/** `{ repo, origin }` de la carpeta donde corre la herramienta. */
function repoAndOrigin(cwd, { reposRoot, home }, logError) {
  const found = cwd ? findRepo(cwd) : null;
  if (!found) return { repo: null, origin: null };
  const base = reposRoot && toSlash(found.root).startsWith(`${toSlash(path.resolve(reposRoot))}/`) ? reposRoot : home;
  const rel = base ? toSlash(path.relative(base, found.root)) : null;
  const repo = rel && !rel.startsWith('..') ? rel : toSlash(path.basename(found.root));
  let origin = null;
  if (found.common) {
    try { origin = canonOrigin(originUrl(fs.readFileSync(path.join(found.common, 'config'), 'utf8'))); } catch (e) { logError(`config ilegible (${e.code || e.message})`); }
  }
  return { repo, origin };
}

/** La carpeta de primer nivel bajo la raíz de repos (o bajo una carpeta de primer nivel del home), como siempre. */
function projectOf(cwd, { reposRoot, home }) {
  const c = toSlash(cwd || '');
  if (reposRoot) {
    const r = toSlash(path.resolve(reposRoot));
    const m = c.startsWith(`${r}/`) ? /^([^/]+)/.exec(c.slice(r.length + 1)) : null;
    if (m) return m[1];
  } else if (home) {
    const m = new RegExp(`^${toSlash(home).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^/.][^/]*/([^/]+)`).exec(c);
    if (m) return m[1];
  }
  return path.basename(c) || 'unknown';
}

// ── el registro de fallas ──────────────────────────────────────────────────────────────────────────────────────────
function errorLogger(obsDir, now) {
  return (motivo) => {
    try {
      fs.mkdirSync(obsDir, { recursive: true });
      const file = path.join(obsDir, 'instinct-observe.errors.log');
      fs.appendFileSync(file, `${now.toISOString()} ${motivo}\n`);
      const size = fs.statSync(file).size;
      if (size > MAX_ERRORS_LOG) {
        const text = fs.readFileSync(file, 'utf8');
        const tail = text.slice(text.length - Math.floor(MAX_ERRORS_LOG / 2));
        fs.writeFileSync(file, tail.slice(tail.indexOf('\n') + 1));
      }
    } catch (_) { /* sin dónde anotarlo: el gancho sigue callado */ }
  };
}

/**
 * Graba la línea del evento. `ctx`: `{ home, reposRoot, obsDir, enabled, now }`. Devuelve el código de salida (0).
 */
function run(input, ctx) {
  const now = ctx.now || new Date();
  const logError = errorLogger(ctx.obsDir, now);
  try {
    if (!ctx.enabled) return 0;
    let ev;
    try { ev = JSON.parse(input); } catch (_) { logError('evento ilegible'); return 0; }
    if (!ev || typeof ev !== 'object') { logError('evento ilegible'); return 0; }
    // `apply_patch` de Codex da un evento por archivo, como Edit o Write: una línea por cada uno
    const lines = [];
    for (const one of editEventsFrom(ev)) {
      const toolInput = (one && one.tool_input) || {};
      // en Windows la ruta trae `\`, que en el JSON aparece escapada: vale cualquiera de las dos barras
      if (/[\\/]clients[\\/]/i.test(JSON.stringify(toolInput))) return 0;
      const cwd = one.cwd || process.cwd();
      const tool = one.tool_name || 'unknown';
      const raw = summarize(tool, toolInput);
      const resp = one.tool_response;
      const status = resp && typeof resp === 'object' && (resp.is_error || resp.error) ? 'error' : 'ok';
      const { repo, origin } = repoAndOrigin(cwd, ctx, logError);
      lines.push(JSON.stringify({
        ts: Math.floor(now.getTime() / 1000),
        session_id: String(one.session_id || '').slice(0, 8),
        tool,
        project: projectOf(cwd, ctx),
        summary: raw === null ? null : sanitize(raw, ctx.home),
        status,
        repo,
        origin,
      }));
    }
    fs.mkdirSync(ctx.obsDir, { recursive: true });
    fs.appendFileSync(path.join(ctx.obsDir, `${now.toISOString().slice(0, 7)}.jsonl`), lines.map((l) => `${l}\n`).join(''));
  } catch (e) {
    logError(`no pude grabar (${e.code || e.message})`);
  }
  return 0;
}

/** `tycon-observations` en la carpeta de los registros sueltos de `home`, o null si no se puede saber. */
function defaultObsDir(home) {
  try {
    const dir = require('../../../scripts/lib/loose-logs.js').looseLogsDir(home);
    return dir ? path.join(dir, 'tycon-observations') : null;
  } catch (_) { return null; }
}

/** Lo que el gancho necesita de la configuración, sin tirar nunca: integración apagada o rota es «no grabar». */
function contextFromConfig(env, home) {
  const ctx = { home, reposRoot: null, obsDir: env.TYCON_INSTINCT_OBS_DIR || defaultObsDir(home), enabled: false };
  // sin dónde grabar (un árbol sin tycon-home.js) no graba
  if (!ctx.obsDir) return ctx;
  try {
    const cfg = require('../../../scripts/lib/tycon-config.js');
    const r = cfg.integracionParaHook('instincts', { env, home });
    ctx.enabled = !!(r && r.ok && r.prendida);
    if (r && r.ok === false) errorLogger(ctx.obsDir, new Date())(`la configuración está rota: no graba (${r.aviso || 'sin detalle'})`);
    const leida = ctx.enabled ? cfg.leerParaHook({ env, home }) : null;
    if (leida && leida.ok) {
      const repos = cfg.valor(leida.config, 'rutas.repos');
      ctx.reposRoot = Array.isArray(repos) ? repos[0] || null : repos || null;
    }
  } catch (e) {
    // no poder leer la configuración no es «apagada»: queda anotado, para que una máquina que dejó de grabar se vea
    ctx.enabled = false;
    errorLogger(ctx.obsDir, new Date())(`no pude leer la configuración (${e.code || e.message})`);
  }
  return ctx;
}

module.exports = { sanitize, summarize, canonOrigin, originUrl, findRepo, repoAndOrigin, projectOf, toSlash, run, contextFromConfig };

if (require.main === module) {
  let input = '';
  try { input = fs.readFileSync(0, 'utf8'); } catch (_) { input = ''; }
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  process.exitCode = run(input, contextFromConfig(process.env, home));
}
