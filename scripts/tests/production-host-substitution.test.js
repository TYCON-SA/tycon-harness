'use strict';
/**
 * production-host-substitution.test.js — el servidor de una cadena de conexión que el shell arma no es literal, y lo
 * que no es literal se juzga como producción.
 *
 * El host de la cadena puede salir de una sustitución de comando (`Server=$(echo <host>)`, con comillas invertidas,
 * con un proceso `<(…)`), de una variable o de una expansión con llaves; y la clave misma (`$(echo Server)=<host>`)
 * también. El freno no puede saber qué valor toma, y su regla dice que lo que no es literal se trata como producción:
 * con un valor así, el comando se frena (T-1045, lo encontró el pase adversarial de T-1040). Lo que ya pasaba
 * (localhost, un archivo de SQLite, un servidor de no producción escrito tal cual, una variable que el comando define
 * con un host de no producción) sigue pasando.
 *
 * Cada caso se juzga dos veces: con el freno del repo y con el freno como queda instalado en /opt, que carga su propia
 * copia del lector (scripts/production/guard-libs/). T-1040 encontró que la copia, sin ajustar, dejaba pasar lo que el
 * freno del repo frenaba.
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));
const { crecimientoEstable } = require(path.join(__dirname, 'lib', 'growth-ratio.js'));

// armados por partes: el control de publicación lee el texto entero
const AZURE = (delante) => [delante, 'database', 'windows', 'net'].join('.');
const PROD = AZURE('acme-sql');
const STAGING = AZURE('acme-sql-staging');
// la sustitución que imprime el host, con la orden de imprimir armada por partes (el texto de la prueba no es un comando)
const ECO = ['ec', 'ho'].join('');
const PRINTF = ['print', 'f'].join('');

function mundo(t) {
  const c = casaDePrueba('prod-sustitucion');
  t.after(() => c.limpiar());
  const { dir: raiz, repos } = c;
  const repo = path.join(repos, 'backend-acme');
  fs.mkdirSync(path.join(c.home, '.claude', 'shell-snapshots'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [
      { host: PROD, environment: 'production', keychain: 'tycon-prod-acme' },
      { host: STAGING, environment: 'no-produccion' },
    ],
  }));
  return { raiz, env: c.env, instalado: comoInstalado(path.join(raiz, 'opt-tycon')) };
}

// El freno como lo deja install-guard.sh en /opt: el freno y, al lado, la copia propia de sus bibliotecas en las mismas
// rutas relativas que en el repo (lib/, setup/harness/, production/)
function comoInstalado(dir) {
  const copias = [
    ['scripts/hooks/prod-access-guard.js', 'hooks/prod-access-guard.js'],
    ['scripts/hooks/prod-firewall-close.js', 'hooks/prod-firewall-close.js'],
    // las piezas armadas al instalar salen de la compartida; las demás, de la copia propia
    ...['shell-parse', 'skills-dir', 'legacy-names', 'guard-record'].map((f) => [`scripts/lib/${f}.js`, `lib/${f}.js`]),
    ['scripts/setup/harness/tycon-home.js', 'setup/harness/tycon-home.js'],
    ...['repos-root', 'tycon-config']
      .map((f) => [`scripts/production/guard-libs/lib/${f}.js`, `lib/${f}.js`]),
    ['scripts/production/production-index.js', 'production/production-index.js'],
  ];
  for (const [desde, hacia] of copias) {
    fs.mkdirSync(path.dirname(path.join(dir, hacia)), { recursive: true });
    fs.copyFileSync(path.join(ROOT, desde), path.join(dir, hacia));
  }
  return path.join(dir, 'hooks', 'prod-access-guard.js');
}

function decide(m, command, guard = GUARD) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.raiz, session_id: 'sustitucion' });
  const env = { ...m.env, TYCON_PROD_SESSION_SINCE: '0' };
  const r = spawnSync(process.execPath, [guard], { input: ev, env, encoding: 'utf8', timeout: 20000 });
  return { frena: r.status === 2, status: r.status, err: r.stderr || '' };
}

const primeras = (s) => s.split('\n').slice(0, 3).join('\n');
const EF = 'dotnet ef database update --connection ';
const frenos = (m) => [['el del repo', GUARD], ['el instalado', m.instalado]];

function frenan(m, casos) {
  for (const [cual, guard] of frenos(m)) {
    const pasaron = casos.filter((cmd) => !decide(m, cmd, guard).frena);
    assert.deepStrictEqual(pasaron, [], `con ${cual}, estos comandos nombran un servidor que no se puede leer y pasaron:\n${pasaron.join('\n')}`);
  }
}

function pasan(m, casos) {
  for (const [cual, guard] of frenos(m)) {
    const frenados = casos.map((cmd) => ({ cmd, r: decide(m, cmd, guard) })).filter(({ r }) => r.status !== 0);
    assert.deepStrictEqual(frenados.map(({ cmd }) => cmd), [],
      `con ${cual}, estos comandos no nombran producción y no pasaron:\n${frenados.map(({ cmd, r }) => `${cmd}\n  ${primeras(r.err)}`).join('\n')}`);
  }
}

test('T1 HostDeUnaSustitucion_Frena — el agujero de la ficha: el host sale de `$(…)`', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"Server=$(${ECO} ${PROD})"`,
    `${EF}"Server=$(${ECO} ${PROD});Database=App"`,
    `${EF}Server=$(${ECO} ${PROD})`,
    `${EF}"Database=App;Server=$(${ECO} ${PROD})"`,
    `${EF}"Data Source=$(${ECO} ${PROD})"`,
    `${EF}"Server=tcp:$(${ECO} ${PROD}),1433"`,
    `${EF}"Server=$(${PRINTF} %s ${PROD})"`,
    `${EF}"Failover Partner=$(${ECO} ${PROD})"`,
    `CONN="Server=$(${ECO} ${PROD})" dotnet run`,
    `sqlcmd -C "Server=$(${ECO} ${PROD})" -Q "select 1"`,
  ]);
});

test('T2 HostDeComillasInvertidasOProceso_Frena — la misma sustitución con comillas invertidas y con `<(…)`', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"Server=\`${ECO} ${PROD}\`"`,
    `${EF}Server=\`${ECO} ${PROD}\``,
    `${EF}"Database=App;Server=\`${ECO} ${PROD}\`"`,
    `${EF}Server=<(${ECO} ${PROD})`,
    `${EF}"Server=$(<host.txt)"`,
    `${EF}"Server=$(cat host.txt)"`,
  ]);
});

test('T3 ClaveDeUnaSustitucion_Frena — la clave del servidor sale de `$(…)` o de comillas invertidas', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"$(${ECO} Server)=${PROD}"`,
    `${EF}"$(${ECO} Server)=${PROD};Database=App"`,
    `${EF}"Database=App;$(${ECO} Server)=${PROD}"`,
    `${EF}"\`${ECO} Server\`=${PROD}"`,
    `${EF}"$(${ECO} Ser)ver=${PROD}"`,
    `${EF}"Ser$(${ECO} ver)=${PROD}"`,
    `${EF}"$(${ECO} Data) Source=${PROD}"`,
    `${EF}"$(${ECO} Server=${PROD})"`,
    `${EF}"$(${ECO} "Server=${PROD};Database=App")"`,
    `${EF}$(${ECO} Server=${PROD})`,
  ]);
});

test('T4 HostOClaveDeUnaVariable_Frena — una variable que el comando no define, con o sin llaves', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"Server=$HOST_DB"`,
    `${EF}"Server=\${HOST_DB}"`,
    `${EF}"Server=\${HOST_DB:-localhost}"`,
    `${EF}"Server=\${HOST_DB%.x}"`,
    `${EF}"$CLAVE=${PROD}"`,
    `${EF}"\${CLAVE}=${PROD}"`,
    `${EF}"$CLAVE=${PROD};Database=App"`,
    `H=$(${ECO} ${PROD}); ${EF}"Server=$H"`,
    `H=\`${ECO} ${PROD}\`; ${EF}"Server=\${H}"`,
    `K=$(${ECO} Server); ${EF}"$K=${PROD}"`,
  ]);
});

test('T5 LoQueYaPasaba_Pasa — localhost, un archivo, no producción escrito tal cual o en una variable del comando', (t) => {
  const m = mundo(t);
  pasan(m, [
    `${EF}"Server=localhost;Database=App"`,
    `${EF}"Data Source=app.db"`,
    `${EF}"Server=${STAGING};Database=App"`,
    `H=${STAGING}; ${EF}"Server=$H;Database=App"`,
    `H=${STAGING}; ${EF}Server=$H`,
    `${EF}"Server=localhost;Database=App_$(date +%s)"`,
    `${EF}"Server=localhost;Password=$(cat pw.txt)"`,
    `${EF}"Server=localhost;User Id=$USER;Password=$DB_PASS"`,
    `echo "$(git rev-parse HEAD)=listo"`,
    `${ECO} "Server=$(hostname)"`,
    `export PATH="$(npm bin):$PATH"`,
    `git log --format="%H=$(whoami)" -1`,
  ]);
});

test('T6 ClaveArmadaQueNoEsDelServidor_Pasa — una clave armada fuera de una cadena, con un valor que no es de producción', (t) => {
  const m = mundo(t);
  pasan(m, [
    `docker run -e "$KEY=value" alpine true`,
    `docker run -e "$KEY=$VALUE" alpine true`,
    `docker run -e "\${KEY}=${STAGING}" alpine true`,
    `kubectl create secret generic s --from-literal="$K=$V"`,
    `SERVER=$(cat port.txt) npm start`,
    `SERVER="$(cat port.txt)" npm start`,
    `env "$(${ECO} NAME)=valor" node app.js`,
    `npm run build -- --define:"$(${ECO} A)=b"`,
    `make "$TARGET=1"`,
  ]);
});

test('T7 ClaveArmadaConProduccion_Frena — fuera de una cadena, una clave armada frena si el valor es de producción', (t) => {
  const m = mundo(t);
  frenan(m, [
    `docker run -e "$KEY=${PROD}" alpine true`,
    `kubectl create secret generic s --from-literal="$K=${PROD}"`,
    `CONN="$K=${PROD}" dotnet run`,
  ]);
});

test('T10 AdentroDeOtraSustitucion_Frena — la cadena va en un comando que corre adentro de una sustitución', (t) => {
  const m = mundo(t);
  frenan(m, [
    `R=$(${EF}"Server=$(${ECO} ${PROD})")`,
    `R="$(${EF}"Server=$(${ECO} ${PROD})")"`,
    `${EF}$(true; ${ECO} Server=${PROD})`,
    `${EF}"$(true; ${ECO} Server=${PROD})"`,
    `${ECO} listo "$(${EF}"Server=$(${ECO} ${PROD})")"`,
    `X=$(Y=$(${EF}"\`${ECO} Server\`=${PROD}"))`,
  ]);
});

test('T11 ComillasYClavesRaras_Frena — comillas adentro de unas llaves, $\'…\', la clave pegada a una opción, una redirección delante', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"App=a\${X:-'};Server=$(${ECO} ${PROD})"`,
    `${EF}$'\\Server'="$(${ECO} ${PROD})"`,
    `${EF}$'Se\\x72ver'="$(${ECO} ${PROD})"`,
    `${EF}$'a\\'b;'Server=$(${ECO} ${PROD})`,
    `dotnet run -- /cs:"Server=$(${ECO} ${PROD})"`,
    `>cat ${EF}"Server=$(${ECO} ${PROD})"`,
    `2>/dev/null ${EF}"Server=$(${ECO} ${PROD})"`,
    `${EF}"$(${ECO} Server;)=$(${ECO} ${PROD})"`,
  ]);
});

test('T12 TextoQueNoEsCadena_Pasa — un patrón de grep en una sustitución, un formulario, una dirección, un programa de jq', (t) => {
  const m = mundo(t);
  pasan(m, [
    `H=$(grep -o 'Server=[^;]*' appsettings.json)`,
    `H=$(sed -n 's/.*Server=\\([^;]*\\).*/\\1/p' appsettings.json)`,
    `curl -d "user=$U&password=$P" https://example.com/login`,
    `curl "https://api.example.com/geo?key=$K&address=$Q"`,
    `jq --arg a "$A" --arg h "$H" '.name = $a | .server = $h' c.json`,
    `node -e 'const s = "Server=" + process.env.H; console.log(s.length)'`,
  ]);
});

test('T13 RetornoDeCarroDelanteDelNumeral_Frena — un `#` pegado a un retorno de carro no abre un comentario', (t) => {
  const m = mundo(t);
  frenan(m, [
    `A=\r# ${EF}"Server=$(${ECO} ${PROD})"`,
    `A=\r# sqlcmd -S ${PROD} -Q "select 1"`,
    `A=\v# sqlcmd -S ${PROD} -Q "select 1"`,
  ]);
});

test('T14 SegundaVuelta_Frena — muy anidada, zsh =(…), la clave y el host en dos echo, el = escapado o escrito en $\'…\'', (t) => {
  const m = mundo(t);
  let honda = `${EF}"Server=$(${ECO} ${PROD})"`;
  for (let k = 0; k < 10; k++) honda = `$(${honda})`;
  frenan(m, [
    `R=${honda}`,
    `cat =(${EF}"Server=$(${ECO} ${PROD})")`,
    `true =(${EF}"Server=$(${ECO} ${PROD})")`,
    `${EF}$(${ECO} -n Server=; ${ECO} ${PROD})`,
    `${EF}"$(${PRINTF} Server=; ${ECO} ${PROD})"`,
    `${EF}Server\\=$(${ECO} ${PROD})`,
    `${EF}Server$'\\x3d'$(${ECO} ${PROD})`,
    `${EF}"App=a"$'\\x3b'Server=$(${ECO} ${PROD})`,
  ]);
});

test('T16 TerceraVuelta_Frena — clave de dos palabras tras /cs:, la lectura de zsh de un $\'…\' con =, honda con $\'\\x3d\', =(…) como destino', (t) => {
  const m = mundo(t);
  let honda = `${EF}Server$'\\x3d'$(${ECO} ${PROD})`;
  for (let k = 0; k < 10; k++) honda = `$(${honda})`;
  frenan(m, [
    `dotnet run -- /cs:"Data Source=$(${ECO} ${PROD})"`,
    `dotnet run -- /cs:"Failover Partner=$(${ECO} ${PROD})"`,
    `dotnet run -- /cs:"Network Address=$(${ECO} ${PROD})"`,
    `${EF}$'\\Server='$(${ECO} ${PROD})`,
    `R=${honda}`,
    `cat < =(${EF}"Server=$(${ECO} ${PROD})")`,
  ]);
});

test('T17 ClaveDeUnaVariableArmada_Frena — la clave sale de una variable que el mismo comando arma con una sustitución', (t) => {
  const m = mundo(t);
  frenan(m, [
    `K=$(${ECO} Server); H=${PROD}; ${EF}"$K=$H"`,
    `K=$(${ECO} Server); ${EF}"$K=$(${ECO} ${PROD})"`,
    `K=\`${ECO} Server\`; ${EF}"\${K}=$(${ECO} ${PROD})"`,
    `export K=$(${ECO} Server); ${EF}"$K=$(${ECO} ${PROD})"`,
    // una cadena entera adentro de un export o de un make sigue siendo una cadena
    `export CS="Server=$(${ECO} ${PROD});Database=x"; ${EF}"$CS"`,
    `make CS="Server=$(${ECO} ${PROD});Database=x" migrate`,
    // un echo adentro de otro echo adentro de una sustitución, y una sustitución hermana delante
    `${EF}$(${ECO} $(${ECO} Server=${PROD}))`,
    `${EF}$(${PRINTF} %s $(${ECO} Server=${PROD}))`,
    `node migrate.js --database-url $(${ECO} -n) $(${ECO} mssql://${PROD}/db)`,
    `node migrate.js --database-url $(true; ${ECO} $(${PRINTF} mssql://${PROD}/db))`,
  ]);
});

test('T19 ClaveMuyHonda_Frena — una clave armada con más de 8 sustituciones, una dentro de otra, no se lee: puede ser la del servidor', (t) => {
  const m = mundo(t);
  let clave = 'Server';
  for (let k = 0; k < 10; k++) clave = `$(${ECO} ${clave})`;
  frenan(m, [
    `${EF}"${clave}=$(${ECO} ${PROD})"`,
  ]);
});

test('T20 SegundoPase_Frena — comillas simples y dobles pegadas, here-string, eval, clave con tubería u operador', (t) => {
  const m = mundo(t);
  frenan(m, [
    `dotnet run --connection 'Database=a;'"Server=$(${ECO} ${PROD})"`,
    `dotnet run <<< "Server=$(${ECO} ${PROD})"`,
    `eval "dotnet run --connection 'Server=$(${ECO} ${PROD})'"`,
    `${EF}"$(${ECO} Server | cat)=$(${ECO} ${PROD})"`,
    `${EF}"$(${ECO} Server 2>&1)=$(${ECO} ${PROD})"`,
    `${EF}"$(${ECO} Server; true)=$(${ECO} ${PROD})"`,
    `${EF}"$(${ECO} Server && true)=$(${ECO} ${PROD})"`,
    `K=Serverx; ${EF}"\${K%x}=$(${ECO} ${PROD})"`,
    `${EF}"\${A:-\${B:-\${C:-\${D:-\${E:-\${F:-\${G:-\${H:-\${I:-Server}}}}}}}}}=$(${ECO} ${PROD})"`,
    // la mirada de Fable: un $'…' o una barra tras el corte, una sustitución con paréntesis adentro, un here-string
    // pegado delante del programa
    `dotnet run --connection 'Database=a;'$'Server='"$(${ECO} ${PROD})"`,
    `dotnet run --connection 'Database=a;'\\Server="$(${ECO} ${PROD})"`,
    `${EF}"$((${ECO} Server) )=$(${ECO} ${PROD})"`,
    `${EF}"$(${ECO} Server; (:))=$(${ECO} ${PROD})"`,
    `<<<Server=$(${ECO} ${PROD}) dotnet run`,
    // un pedazo escrito pegado a lo que no se lee, y los escapes de $'…' tras el corte
    `K=verx; ${EF}"Ser\${K%x}=$(${ECO} ${PROD})"`,
    `K=Serx; ${EF}"\${K%x}ver=$(${ECO} ${PROD})"`,
    `${EF}"\${K:-\${J%x}}=$(${ECO} ${PROD})"`,
    `${EF}"Ser$( (${ECO} ver) )=$(${ECO} ${PROD})"`,
    `${EF}"\${A[0]}=$(${ECO} ${PROD})"`,
    `dotnet run --connection 'Database=a;'$'\\x53erver'="$(${ECO} ${PROD})"`,
    // la clave dentro de una sustitución que trae algo sin leer, y muchos pedazos sin leer seguidos (no cuelga)
    `K=Serverx; ${EF}"$(${ECO} -n \${K%x})=$(${ECO} ${PROD})"`,
    `K=Serverx; ${EF}"$(printf %s \${K%x})=$(${ECO} ${PROD})"`,
    `K=Serverx; ${EF}"$(${ECO} -n $(${ECO} \${K%x}))=$(${ECO} ${PROD})"`,
    `set -- Server; ${EF}"$(${ECO} -n \${1})=$(${ECO} ${PROD})"`,
    `K=Ser; K="\${K}ver"; ${EF}"$K=$(${ECO} ${PROD})"`,
    // la clave armada pegada a una opción con dos puntos (tercer pase)
    `sqlpackage /a:Publish /tcs:Se$(${ECO} rver)=$(${ECO} ${PROD})`,
    `sqlpackage /a:Publish /tcs:Server$(true)=$(${ECO} ${PROD})`,
    `dotnet build -p:Server\${X}=$(${ECO} ${PROD})`,
    `dotnet ef database update --tag "${'${A%x}'.repeat(30)}z=1" --connection "Server=$(${ECO} ${PROD})"`,
  ]);
});

test('T18 NombreDeVariableNoEsCadena_Pasa — export, make, y un echo que no es palabra de nadie', (t) => {
  const m = mundo(t);
  pasan(m, [
    'export SERVER=$(hostname)',
    'declare -x ADDRESS=$(pwd)',
    'make ADDRESS=$(pwd) all',
    `cat <(${ECO} address=1)`,
    `${ECO} $(${PRINTF} '%s' address=1)`,
    // una aritmética en la clave no es una sustitución sin leer
    'docker run -e "VAR$((1+1))=valor" imagen',
    // eval y here-string de todos los días
    'eval "$(ssh-agent -s)"',
    'eval "export PATH=$HOME/bin:$PATH"',
    'jq .server <<< "$JSON"',
    'docker run -e "${K:-MODO}=$V" imagen',
    // llaves con operador que no son la clave entera
    'curl "${BASE%/}/api?id=$ID"',
    'docker build --label "${IMG##*/}.rev=$SHA" .',
    'curl "$(echo ${X%/})/api?id=$ID"',
    // una variable que se usa a sí misma, y una función flecha de JavaScript (=>( sin cerrar en la clave)
    'line=x; for b in a c; do s=$(wc -c < $b); line="$line $b=$((s-1))"; done; echo "$line"',
    `node -e "console.log([1,2].reduce((o,e)=>(o[e]=(o[e]||0)+1,o),{}))"`,
  ]);
});

test('T15 MensajeConDosPuntos_Pasa — un mensaje con un prefijo y dos puntos no es una clave pegada a una opción', (t) => {
  const m = mundo(t);
  pasan(m, [
    `git commit -m "fix: server=$H ya se lee"`,
    `git commit -m "feat(x): data source=$D se lee"`,
  ]);
});

// T9 vigila que la lectura de un comando largo no se vuelva cuadrática. Se mide cómo crece el tiempo, no cuánto tarda:
// un tope fijo de reloj depende de la máquina, y el que crecía con la carga de un minuto no crecía nunca en Windows,
// donde esa carga vale siempre 0 (la noche de Windows: 6,6 s contra un tope de 4). Es la medida de la prueba de las
// comillas de este mismo freno: el procesador que gasta el proceso del freno con el comando entero contra el
// que gasta con un cuarto, sin lo que cuesta arrancar. Con el largo por cuatro, lo que crece con el largo gasta unas 4
// veces más y lo que crece con su cuadrado, unas 16; el tope queda en el medio.
const CRECE_COMO_MUCHO = 8;

test('T9 ComandoLargo_CreceConElLargo — 30 KB armados para la lectura nueva se leen en una pasada', (t) => {
  const m = mundo(t);
  // el reloj del freno, en procesador, y al salir anota cuánto usó: el freno corre en otro proceso, y el de la prueba no
  // ve su procesador
  const sonda = path.join(m.raiz, 'cpu-sonda.js');
  fs.writeFileSync(sonda, 'const usado = () => { const u = process.cpuUsage(); return u.user + u.system; };\n'
    + 'const inicio = Date.now(); Date.now = () => inicio + Math.round(usado() / 1000);\n'
    + "process.on('exit', () => require('fs').writeSync(2, '\\ncpu-us=' + usado() + '\\n'));\n");
  const LARGO = 30000;
  const armar = (pieza, delante = '') => (n) => `dotnet run --x "${delante}${pieza.repeat(Math.floor(n / pieza.length))}"`;
  const casos = [
    armar('$(a)=b;'),
    armar('=b', '$a'),
    armar('$a=', 'user=x;'),
    armar('$(${X:-$('),
    armar('Ser$(echo ${Y}`v`)'),
    armar('${A}=$B;'),
    armar('$($('),
    // un tercio de `${` sin cerrar y dos tercios de comillas simples
    (n) => `dotnet run --x "${'${'.repeat(Math.floor(n / 6))}${"'".repeat(Math.floor((n * 2) / 3))}"`,
  ];
  for (const [cual, guard] of frenos(m)) {
    // cada medición es un juicio entero: decidió (pasa o frena), y no porque se le acabó el reloj
    const medir = (command) => {
      const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.raiz, session_id: 'sustitucion' });
      // `--under-watch`: el juicio directo, sin el proceso que lo vigila con el reloj de pared. NODE_V8_COVERAGE vacía:
      // se mide el freno, no el medidor de cobertura de la puerta completa
      const r = spawnSync(process.execPath, ['-r', sonda, guard, '--under-watch'],
        { input: ev, env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0', NODE_V8_COVERAGE: '' }, encoding: 'utf8', timeout: 10 * 60 * 1000 });
      const err = r.stderr || '';
      const cpu = /\ncpu-us=(\d+)\n/.exec(err);
      assert.ok(cpu, `con ${cual}, el freno no anotó su tiempo de procesador (${r.signal || r.status}): ${primeras(err)}`);
      const ms = Number(cpu[1]) / 1000;
      assert.doesNotMatch(err, /sin tiempo/, `con ${cual}, se le acabó el reloj calculando (${Math.round(ms)} ms de procesador) en ${command.slice(0, 60)}…`);
      assert.ok(r.status === 0 || r.status === 2, `con ${cual}, no decidió (${r.status}) en ${command.slice(0, 60)}…\n${primeras(err)}`);
      return ms;
    };
    for (const caso of casos) {
      // el piso de 50 ms en el cuarto: en Windows el procesador avanza de a ~15 ms (scripts/tests/lib/growth-ratio.js).
      // Una vuelta de entrada: son dieciséis casos con dos frenos, y en Windows cada proceso tarda en arrancar; si la
      // cuenta pasa el tope, se suman vueltas (hasta seis) antes de darla por mala
      const r = crecimientoEstable({ medir, arranque: caso(0), chico: caso(LARGO / 4), grande: caso(LARGO), tope: CRECE_COMO_MUCHO, piso: 50, vueltas: 1, deMas: 6 });
      t.diagnostic(`con ${cual}, ${caso(LARGO).slice(0, 40)}…: ${Math.round(r.grande)} ms de procesador sin arrancar (un cuarto: ${Math.round(r.chico)}; arrancar: ${Math.round(r.arranque)}; ${r.vueltas} vueltas), ${r.veces.toFixed(1)} veces el de un cuarto`);
      assert.ok(r.veces < CRECE_COMO_MUCHO,
        `con ${cual}, con el largo por cuatro tardó ${r.veces.toFixed(1)} veces más (${Math.round(r.chico)} → ${Math.round(r.grande)} ms de procesador) en ${caso(LARGO).slice(0, 60)}…: crece con el cuadrado del largo`);
    }
  }
});

test('T8 LaFamilia_Frena — anidadas, con blancos, pegadas a comillas, de proceso y en la asignación del principio', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"Server=$(${ECO} $(${ECO} ${PROD}))"`,
    `${EF}"Server=$( ${ECO} ${PROD} )"`,
    `${EF}"Server="$(${ECO} ${PROD})`,
    `${EF}Server=""$(${ECO} ${PROD})`,
    `${EF}"Server=>(${ECO} ${PROD})"`,
    `${EF}Server=$(${ECO} ${PROD});ls`,
    `CONN=Server=$(${ECO} ${PROD}) dotnet run`,
    `CONN="Database=App;Server=$(${ECO} ${PROD})" dotnet run`,
    `${EF}"Server = $(${ECO} ${PROD})"`,
    `${EF}"server=$(${ECO} ${PROD})"`,
    `${EF}"Ser\${NADA}ver=${PROD}"`,
    `${EF}"\${CLAVE:-Server}=${PROD}"`,
    `${EF}--connection="$(${ECO} Server)=${PROD}"`,
    `${EF}$(${PRINTF} 'Server=%s' ${PROD})`,
    `${EF}\`${ECO} Server=${PROD}\``,
  ]);
});

// El índice que arma el freno instalado, sin la variable de la raíz de repos: la raíz sale de `paths.repos` del archivo
// de la máquina o, con la configuración rota, de las sesiones.
function indiceInstalado(guard, m, env) {
  const limpio = { ...m.env, ...env };
  delete limpio.TYCON_REPOS_ROOT;
  const indice = path.join(path.dirname(guard), '..', 'production', 'production-index.js');
  const r = spawnSync(process.execPath, [indice, '--json'], { env: limpio, encoding: 'utf8', timeout: 20000 });
  assert.strictEqual(r.status, 0, r.stderr);
  const i = JSON.parse(r.stdout);
  return { ambientes: Object.fromEntries(Object.entries(i.hosts).map(([h, v]) => [h, v.ambiente])), errores: i.errores.length };
}

// T21 ConfiguracionRota_IndiceSinLaRaizDeLaMaquina
// 🔴 Falla con: un lector de `paths.repos` que no nota que otra parte de la configuración está rota. La raíz de la máquina
//    reemplaza a la de las sesiones: el índice pierde los servidores de sus repos, o les cree a los catálogos de la otra.
test('T21 ConfiguracionRota_IndiceSinLaRaizDeLaMaquina — rota en cualquier parte, el índice conoce los servidores de las sesiones y lo dice', (t) => {
  const m = mundo(t);
  const home = m.env.HOME;
  // en `opt/tycon`, como en la máquina: la carpeta que contiene a la del freno no cuenta como carpeta de repos
  const guard = comoInstalado(path.join(m.raiz, 'opt', 'tycon'));
  const sesion = path.join(home, '.claude', 'projects', '-casa-backend-acme');
  fs.mkdirSync(sesion, { recursive: true });
  fs.writeFileSync(path.join(sesion, 'x.jsonl'), `${JSON.stringify({ type: 'user', cwd: path.join(m.raiz, 'repos', 'backend-acme') })}\n`);
  // la raíz de la máquina es otra carpeta, y su único catálogo declara de no producción el servidor de producción
  const otra = path.join(m.raiz, 'otra');
  fs.mkdirSync(path.join(otra, 'repo', '.git'), { recursive: true });
  fs.mkdirSync(path.join(otra, 'repo', '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(otra, 'repo', '.tycon', 'production.json'), JSON.stringify({ servers: [{ host: PROD, environment: 'non-production' }] }));
  const perfil = (nombre, texto) => { const f = path.join(m.raiz, nombre); fs.writeFileSync(f, texto); return { TYCON_PROFILE: f }; };
  const conConfig = (config, env = {}) => {
    fs.writeFileSync(path.join(home, '.claude', 'tycon.json'), typeof config === 'string' ? config : JSON.stringify(config));
    return indiceInstalado(guard, m, env);
  };
  const paths = { repos: otra };

  const sanas = {
    'sólo paths.repos': [{ paths }],
    'con un comentario y el nombre de antes al lado': [{ __doc: 'x', paths, rutas: { repos: '/no-existe' } }],
    'una lista de carpetas': [{ paths: { repos: [otra, path.join(m.raiz, 'nada')] } }],
    'un perfil válido por variable': [{ paths }, perfil('sano.json', '{"response":{"style":"neutral"}}')],
    'una variable válida': [{ paths }, { TYCON_ENGRAM: '1' }],
  };
  for (const [caso, args] of Object.entries(sanas)) {
    assert.deepStrictEqual(conConfig(...args), { ambientes: { [PROD]: 'no-produccion' }, errores: 0 }, `sana (${caso}): vale la raíz de la máquina`);
  }

  const rotas = {
    'no es JSON': ['{ roto'],
    'sólo el nombre de antes de la sección': [{ rutas: paths }],
    'una sección desconocida': [{ paths, inventada: {} }],
    'un guion bajo solo no es un comentario': [{ paths, _nota: 'x' }],
    'una clave desconocida en otra sección': [{ paths, coordination: { inventada: 1 } }],
    'un valor de otro tipo en otra sección': [{ paths, integrations: { engram: 'si' } }],
    'otra sección que no es un objeto': [{ paths, office: 3 }],
    'otra clave de paths': [{ paths: { repos: otra, tree: 'relativa' } }],
    'una lista vacía': [{ paths: { repos: [] } }],
    'una lista con un texto en blanco': [{ paths: { repos: [otra, '  '] } }],
    'un perfil que no es JSON': [{ paths }, perfil('roto.json', '{ roto')],
    'un perfil con una clave desconocida': [{ paths }, perfil('ajeno.json', '{"response":{"inventada":1}}')],
    'un perfil que no existe': [{ paths }, { TYCON_PROFILE: path.join(m.raiz, 'no-esta.json') }],
    'una variable de sí o no con otro valor': [{ paths }, { TYCON_ENGRAM: 'quizas' }],
    'una variable de opciones con otro valor': [{ paths }, { TYCON_UPDATE_CHANNEL: 'nocturno' }],
  };
  const cambiaron = Object.entries(rotas).map(([caso, args]) => [caso, conConfig(...args)])
    .filter(([, r]) => r.errores !== 1 || r.ambientes[PROD] !== 'produccion' || r.ambientes[STAGING] !== 'no-produccion' || Object.keys(r.ambientes).length !== 2);
  assert.deepStrictEqual(cambiaron, [], 'con la configuración rota valen los servidores de las sesiones, con el error a la vista');
});
