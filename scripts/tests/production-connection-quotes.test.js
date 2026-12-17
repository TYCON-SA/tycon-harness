'use strict';
/**
 * production-connection-quotes.test.js — la cadena de conexión se lee como la arma el shell.
 *
 * El shell junta en una sola palabra los pedazos pegados de una cadena: `Server=""<host>` le llega al programa como
 * `Server=<host>`, igual que `Server=''<host>`, `"Server="<host>`, `Server=<ho>""<st>` o `Server=\<host>`. El freno
 * leía el texto crudo: veía el valor vacío de las comillas, o sólo el primer pedazo, y un servidor declarado de
 * producción pasaba (T-1040). Lo mismo con la clave del servidor que la cadena acepta con otro nombre
 * (`Failover Partner`, al que el cliente se conecta si el principal no contesta, y los nombres sin el espacio).
 * Lo que ya frenaba sigue frenando y lo que ya pasaba (localhost, un archivo de SQLite, un servidor de no producción)
 * sigue pasando.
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

// armados por partes: el control de publicación lee el texto entero
const AZURE = (delante) => [delante, 'database', 'windows', 'net'].join('.');
const PROD = AZURE('acme-sql');
const STAGING = AZURE('acme-sql-staging');
const [P1, P2] = [PROD.slice(0, 4), PROD.slice(4)];   // `acme` y `-sql.database…`

function mundo(t) {
  const c = casaDePrueba('prod-comillas');
  t.after(() => c.limpiar());
  const { dir: raiz, home: casa, repos } = c;
  const repo = path.join(repos, 'backend-acme');
  fs.mkdirSync(path.join(casa, '.claude', 'shell-snapshots'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [
      { host: PROD, environment: 'production', keychain: 'tycon-prod-acme' },
      { host: STAGING, environment: 'no-produccion' },
    ],
  }));
  return { raiz, env: c.env };
}

function decide(m, command, antes = [], masEnv = {}) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.raiz, session_id: 'comillas' });
  const env = { ...m.env, TYCON_PROD_SESSION_SINCE: '0', ...masEnv };
  const r = spawnSync(process.execPath, [...antes, GUARD], { input: ev, env, encoding: 'utf8', timeout: 20000 });
  return { frena: r.status === 2, status: r.status, err: r.stderr || '' };
}

const primeras = (s) => s.split('\n').slice(0, 3).join('\n');
const EF = 'dotnet ef database update --connection ';

function frenan(m, casos) {
  const pasaron = casos.filter((cmd) => !decide(m, cmd).frena);
  assert.deepStrictEqual(pasaron, [], `estos comandos nombran producción y pasaron:\n${pasaron.join('\n')}`);
}

function pasan(m, casos) {
  const frenados = casos.map((cmd) => ({ cmd, r: decide(m, cmd) })).filter(({ r }) => r.status !== 0);
  assert.deepStrictEqual(frenados.map(({ cmd }) => cmd), [],
    `estos comandos no nombran producción y no pasaron:\n${frenados.map(({ cmd, r }) => `${cmd}\n  ${primeras(r.err)}`).join('\n')}`);
}

test('T1 ComillasVacias_DelanteDelHost_Frena — el agujero de la ficha: `Server=""<host>` sin comillas de afuera', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}Server=""${PROD}`,
    `${EF}Server=""${PROD};Database=App`,
    `${EF}Server=''${PROD}`,
    `${EF}Server=""""${PROD}`,
    `${EF}Server=""''${PROD}`,
    `${EF}Data\\ Source=""${PROD}`,
    `${EF}Address=""${PROD}`,
    `${EF}Addr=''${PROD}`,
    `${EF}--connection=Server=""${PROD}`,
    `sqlcmd -C Server=""${PROD} -Q "select 1"`,
    `CONN=Server=""${PROD} dotnet run`,
    `CONN="Database=App; Server=${PROD}" dotnet run`,
  ]);
});

test('T2 ComillasEnOtrasPosiciones_Frena — las comillas del medio, del final y las de un solo lado', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}Server=${P1}""${P2}`,
    `${EF}Server=${P1}''${P2}`,
    `${EF}Server=${P1}"${P2}"`,
    `${EF}Server=${P1}'${P2}'`,
    `${EF}Server="${P1}"${P2}`,
    `${EF}Server='${P1}'${P2}`,
    `${EF}"Server="${PROD}`,
    `${EF}'Server='${PROD}`,
    `${EF}"Server"=${PROD}`,
    `${EF}Ser""ver=${PROD}`,
    `${EF}Server""=${PROD}`,
    `${EF}"Server=""${PROD}"`,
    `${EF}"Server="'${PROD}'`,
    `${EF}Server=$''${PROD}`,
    `${EF}Server=$""${PROD}`,
    `${EF}"Database=App;Server="${PROD}`,
  ]);
});

test('T3 Escapes_Frena — la barra que el shell se come delante o en el medio del host', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}Server=\\${PROD}`,
    `${EF}Server=${P1}\\${P2}`,
    `${EF}Ser\\ver=${PROD}`,
    `${EF}Server\\=${PROD}`,
  ]);
});

test('T4 OtrosNombresDeLaClave_Frena — Failover Partner, el servidor al que el cliente se conecta si el principal no contesta', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"Server=localhost;Failover Partner=${PROD};Database=App"`,
    `${EF}"Failover Partner=${PROD}"`,
    `${EF}"FAILOVER PARTNER=${PROD}"`,
    `${EF}"Server=localhost;Failover Partner=""${PROD}"`,
  ]);
});

test('T4b OtrasFormasDeEsconderElHost_Frena — espacios, tabs, mayúsculas, claves repetidas, corchetes y puerto', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"Server = ""${PROD}"`,
    `${EF}"Server\t=\t${PROD}"`,
    `${EF}SERVER=""${PROD}`,
    `${EF}sErVeR=''${PROD}`,
    `${EF}"Server=localhost;Server=""${PROD}"`,
    `${EF}"Server=localhost;Data Source="${PROD}`,
    `${EF}Server=""${PROD},1433`,
    `${EF}Server=""tcp:${PROD},1433`,
    `${EF}Server=""[${PROD}]`,
    `${EF}Server=${P1}""${P2}""`,
    `${EF}"Server="${P1}'${P2}'""`,
  ]);
});

test('T4c MuchasAlternativas_Frena — una palabra con llaves que se abre en más alternativas de las que se leen', (t) => {
  const m = mundo(t);
  // el relleno tiene que pasar solo (local): uno sin declarar ya frena por desconocido. Y distinto: la expansión junta
  // las alternativas repetidas. `localhost` con las mayúsculas de cada número del 1 al 20
  const casing = (n) => [...'localhost'].map((c, k) => ((n >> k) & 1 ? c.toUpperCase() : c)).join('');
  const relleno = Array.from({ length: 20 }, (_, i) => casing(i + 1)).join(',');
  frenan(m, [
    `${EF}Server=""{${relleno},${PROD}}`,
    `${EF}"Server="{${relleno},${PROD}}`,
  ]);
  // con 16 alternativas locales o menos, se juzga cada una y pasa: lo de arriba frena por el host del final o por no
  // poder leer las alternativas, nunca por el relleno
  const dieciseis = Array.from({ length: 16 }, (_, i) => casing(i + 1)).join(',');
  pasan(m, [`${EF}Server=""{${dieciseis}}`]);
  frenan(m, [`${EF}Server=""{${dieciseis},${PROD}}`]);
});

test('T4d AsignacionDelPrincipio_Frena — la clave con su espacio entre comillas y el nombre de la variable que parece clave', (t) => {
  const m = mundo(t);
  frenan(m, [
    // el pase adversarial: el quitador de asignaciones cortaba la palabra en el espacio entre comillas
    `CONN=Failover' 'Partner=${PROD} dotnet run`,
    `CONN='Failover Partner'=${PROD} dotnet run`,
    `CONN=''Failover" "Partner=${PROD} dotnet run`,
    `CONN=Data' 'Source=""${PROD} dotnet run`,
    // la variable que se llama como una clave lleva la cadena adentro
    `SERVER=Server=${PROD} dotnet run`,
    `SERVER="Server=${PROD};Database=App" dotnet run`,
    `ADDRESS=Server=""${PROD} dotnet run`,
  ]);
});

test('T4e LoQueElLectorNoDejaLiteral_Frena — comodines de zsh, llaves sin comillas, variables y $\'…\'', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}Server=""${PROD}\\;Database=App#1`,
    `${EF}Server=""${PROD}\\;Database=App^x`,
    `${EF}Server=""${PROD}\\;Database=App~`,
    `${EF}{Server=${PROD},-v}`,
    `${EF}Ser\${NADA}ver=${PROD}`,
    `${EF}"Ser\${NADA}ver="${PROD}`,
    `${EF}$'\\x53erver='${PROD}\\;$Z`,
    // Fable: el NUL de $'…' (T-1051) — bash corta sólo el pedazo y la palabra sigue: `Ser$'\0'ver=` es `Server=`
    `dotnet run Ser$'\\0'ver=${PROD}$Z`,
    `dotnet run Ser$'\\0x'ver=${PROD}$Z`,
    `dotnet run Ser$'\\x00'ver=${PROD}$Z`,
    // y sin cortar: el bash 3.2 de macOS no conoce `\u`, y lo que sigue al «NUL» le llega al programa
    `dotnet run $'Database=\\u0000;Ser\\x76er=${PROD}'$Z`,
    // una letra que en minúscula cambia de largo (`İ`): la clave se busca en la palabra pasada letra por letra
    `${EF}"İ;Server=${PROD};Database=a"`,
    `${EF}"İ SERVER=${PROD};Database=a" --x`,
    `dotnet run İ\\;"Ser""ver="${PROD}$Z`,
  ]);
});

test('T4f LecturaDeRespaldo_Frena — llaves con una variable al lado, el presupuesto gastado y $\'…\' como zsh', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}{Server=${PROD},$X}`,
    `${EF}{Server=${PROD},a,b,c,d,e,f,g,h,i,j,k,l,m,n,o,p}`,
    `${EF}{1..65} {Server=${PROD},-v}`,
    `${EF}$'\\Server='${PROD}$Z`,
  ]);
});

test('T4g VariablesEnLaClave_Frena — posicionales, especiales, con valor por omisión y definidas en otro lado', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}Ser\${X:-}ver=${PROD}`,
    `${EF}Ser$@ver=${PROD}`,
    `${EF}"Ser\${1}ver=${PROD}"`,
    `${EF}"Ser$1ver=${PROD}"`,
    `${EF}Ser\${X}ver=${PROD}; X=q`,
    `X=q true; ${EF}Ser\${X}ver=${PROD}`,
    `${EF}"\${X:-Server}=${PROD}"`,
    `${EF}"\${X-Server}=${PROD}"`,
  ]);
});

test('T4i VariasExpansionesYLlavesEnLaClave_Frena — dos variables, anidadas, :+, posicional de dos cifras, llaves y \\c de zsh', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}Ser\${X}v\${Y}er=${PROD}`,
    `A=Ser; B=ver; ${EF}"$A$B=${PROD}"`,
    `${EF}Ser$10ver=${PROD}`,
    `${EF}"\${LANG:+Server}=${PROD}"`,
    `${EF}"\${X:-\${Y:-Server}}=${PROD}"`,
    `${EF}Ser{ver,a,b,c,d,e,f,g,h,i,j,k,l,m,n,o,p}=${PROD}`,
    `${EF}Ser{ver,ver}=${PROD}$X`,
    `${EF}$'Data Sour\\ce='${PROD}$Z`,
  ]);
});

test('T6b ComasSinLlaves_SiguenPasando — una coma delante de la clave fuera de unas llaves no es una cadena', (t) => {
  const m = mundo(t);
  pasan(m, [
    'java -agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=*:$PORT -jar app.jar',
    'mitool --opts a=1,server=$H',
    // la llave de `${…}` no es una llave sin abrir
    'java -agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=*:${PORT} -jar app.jar',
    'mitool --opts a=1,server=${H}',
    'mitool x{a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}{o,p}{q,r}=1',
    // más de 256 alternativas de llaves, un igual y una variable, sin clave: el código de un heredoc (la forma de dos
    // comandos del corpus real que el freno frenaba de más con un tope que juzgaba desconocida la palabra entera)
    "python3 - <<'E'\np='x.js';s=open(p).read()\na=\"\"\"o = {a:1,b:2}; p = {c:3,d:4}; q = {e:5,f:6}; r = {g:7,h:8}; "
      + 's = {i:9,j:1}; t = {k:1,l:2}; u = {m:3,n:4}; v = {o:5,p:6}; w = {q:7,r:8}; x = `${story}`;"""\n'
      + "open(p,'w').write(s.replace(a,a))\nE",
  ]);
});

test('T4j MasDe256Alternativas_UnGrupoEnLaClave_Frena — pasado el tope, cada grupo de llaves se abre solo', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}x{a,b}{c,d}{e,f}{g,h}{i,j}{k,l}{m,n}{o,p}{q,r}"; "Ser{ver,x}=${PROD}`,
  ]);
});

test('T4h TextoLargo_ContestaATiempo — muchas claves en una palabra sin punto y coma', (t) => {
  const m = mundo(t);
  const largo = 'Server=a b '.repeat(2000);
  const ini = Date.now();
  const r = decide(m, `sqlcmd -C "${largo}" -Q "select 1"`);
  const ms = Date.now() - ini;
  assert.ok(ms < 15000, `tardó ${ms} ms`);
  assert.strictEqual(r.status, 2, `frena (el servidor «a» no está declarado): ${primeras(r.err)}`);
});

test('T4k JsonLargoEnUnHeredoc_ContestaATiempo — un grupo de llaves con miles de comas no hace miles de copias', (t) => {
  const m = mundo(t);
  const json = '{' + Array.from({ length: 8000 }, (_, i) => `"k${i}":"$V"`).join(',') + '}';
  const ini = Date.now();
  const r = decide(m, `cat > f.json <<E\n${json}\nE`);
  const ms = Date.now() - ini;
  assert.ok(ms < 15000, `tardó ${ms} ms`);
  assert.strictEqual(r.status, 0, `pasa (no nombra servidor): ${primeras(r.err)}`);
});

test('T4l MuchasVariablesSeguidas_ContestaATiempo — el lugar de la clave se mira de una vez, no por cada variable', (t) => {
  // Nandu3: releer el resto de la palabra por cada variable crecía con el cuadrado del largo; con ~30 KB pasaba el
  // reloj de 5 s del freno, que frena sin juzgar. Por debajo de los 32 KB: más largo, el freno frena de entrada por el
  // largo y no se mide nada (antes: ~4 s cada uno).
  // Lo que se mide es cómo crece el tiempo, no cuánto tarda: un tope fijo en milisegundos depende de la máquina (la CI
  // combinada de un pedido tardó 2,8 s en un caso que acá tarda 0,8 s). Cada caso se arma con un cuarto de las
  // repeticiones y entero, y se comparan los dos tiempos en la misma ejecución, sin lo que cuesta arrancar el proceso:
  // con el largo por cuatro, lo que crece con el largo tarda unas 4 veces más (medido de 1,7 a 4,1) y lo que crece
  // con su cuadrado, unas 16. El tiempo es el de procesador del freno, no el del reloj: con la
  // máquina ocupada por otras pruebas, el del reloj suma las esperas y la proporción llegó a 9,4 con el freno sano
  const m = mundo(t);
  const sonda = path.join(m.raiz, 'cpu-sonda.js');   // el freno anota al salir cuánto procesador usó
  fs.writeFileSync(sonda, "process.on('exit', () => { const u = process.cpuUsage(); "
    + "require('fs').writeSync(2, '\\ncpu-us=' + (u.user + u.system) + '\\n'); });\n");
  const D = '$';
  const comandos = [
    (n) => `dotnet run --x "x=1;${`${D}a`.repeat(14000 * n)}=;Server=${PROD}"`,
    (n) => `dotnet run --x "x=1;${`${D}a=`.repeat(9000 * n)}" --y "Server=${PROD}"`,
    (n) => `dotnet run --x "x=1;${`${D}{a}=`.repeat(6000 * n)}" --y "Server=${PROD}"`,
    // Fable: cientos de copias que abren las llaves, con miles de claves cada una; mirar si cada clave estaba en prosa
    // recorría todas las copias (antes ~4 s; con más alternativas también tarda main, por el lector de llaves)
    (n) => `dotnet run {${'a,'.repeat(127)}a}";${'Server=a;'.repeat(3000 * n)}Server=${PROD}"`,
    // Fable: cientos de copias sin la clave y miles de valores distintos en otra palabra; buscar la clave de nuevo por
    // cada valor releía enteras las copias que no la tienen
    // (antes ~10 s con 128 alternativas; con 512 también tarda main, por el lector de llaves)
    (n) => `dotnet run {${Array.from({ length: 128 }, (_, i) => 'x' + i).join(',')}}${'add'.repeat(4000 * n)} "${Array.from({ length: 1400 * n }, (_, i) => `Addr=v${i};`).join('')}Server=${PROD}"`,
  ];
  // a mitad de camino entre las 4 veces de lo que crece con el largo y las 16 de lo que crece con su cuadrado, con el
  // doble de lo medido con el freno sano; también falla un freno que sólo en parte crece con el cuadrado (Fable: 600 ms
  // que crecen con el largo y 2000 que crecen con su cuadrado dan 9,5)
  const TOPE_PROPORCION = 8;
  // La sonda va por NODE_OPTIONS y no por -r: un comando que nombra un servidor se juzga en un proceso hijo
  // (`--under-watch`) que hereda el entorno y no las opciones del padre. Con -r se medía sólo al padre, que espera, y una
  // regresión del juicio no movía la proporción. Se suma lo que anotó cada proceso; un hijo cortado por el tope del
  // padre no llega a anotar, y por eso se cuentan los procesos
  const medir = (cmd) => {
    const ini = process.hrtime.bigint();
    const r = decide(m, cmd, [], { NODE_OPTIONS: `-r ${JSON.stringify(sonda)}` });
    const reloj = Number(process.hrtime.bigint() - ini) / 1e6;
    const cpus = [...r.err.matchAll(/\ncpu-us=(\d+)\n/g)].map((x) => Number(x[1]));
    assert.ok(cpus.length, `el freno no anotó su tiempo de procesador: ${primeras(r.err)}`);
    return { ...r, reloj, procesos: cpus.length, ms: cpus.reduce((a, b) => a + b, 0) / 1000 };
  };
  // el menor de tres: una demora suelta de la máquina sólo puede alargar una medición, nunca acortarla
  const menor = (cmd) => Math.min(...[0, 1, 2].map(() => medir(cmd).ms));
  // El reloj del freno es de pared (5 s): con la máquina cargada se vence esperando, no calculando (en la cola de la CI,
  // 5,4 s de reloj con el procesador del freno igual que el de main). Si se venció con el freno usando menos de 3 s de
  // procesador, fue la máquina y se mide otra vez; falla si se venció calculando o si se venció en las tres mediciones
  const RELOJ_FRENO_MS = 5000;
  const medirJuzgando = (cmd) => {
    let r;
    for (let intento = 1; intento <= 3; intento++) {
      r = medir(cmd);
      if (!/sin tiempo/.test(r.err)) return r;
      assert.ok(r.ms < RELOJ_FRENO_MS * 0.6,
        `frenó porque se le acabó el reloj calculando (${Math.round(r.ms)} ms de procesador en ${r.procesos} proceso(s), ${Math.round(r.reloj)} de reloj): ${primeras(r.err)}`);
      t.diagnostic(`intento ${intento}: el reloj se venció con ${Math.round(r.ms)} ms de procesador en ${r.procesos} proceso(s) (${Math.round(r.reloj)} de reloj)${r.procesos < 2 ? ': el juicio no llegó a anotar el suyo' : ': la máquina estaba cargada'}`);
    }
    assert.fail(`frenó porque se le acabó el reloj, sin juzgar, en las tres mediciones (${Math.round(r.reloj)} ms, ${r.procesos} proceso(s) medidos): ${primeras(r.err)}`);
  };
  // lo que cuesta arrancar, con un comando corto que también se juzga en el proceso hijo: los dos procesos, como el largo
  const arranque = menor(`dotnet run --x "Server=${PROD}"`);
  for (const armar of comandos) {
    const corto = armar(1 / 4);
    const largo = armar(1);
    assert.ok(largo.length < 32 * 1024, `el caso tiene que medir menos de 32 KB (${largo.length})`);
    const r = medirJuzgando(largo);
    assert.strictEqual(r.status, 2, `frena por el servidor de producción del final: ${primeras(r.err)}`);
    // el juicio corre en el hijo: si sólo anotó el padre, la proporción mediría la espera y no el juicio
    assert.ok(r.procesos >= 2, `sólo anotó su procesador ${r.procesos} proceso: el juicio vigilado no quedó medido`);
    // sin lo que cuesta arrancar, y nunca menos de 50 ms en el corto: en Windows el tiempo de procesador avanza de a
    // ~15 ms (Fable), y con un corto de pocos milisegundos un error de un paso duplica la proporción. Lo cuadrático
    // no se esconde detrás del piso: el largo pasa los 4 s
    const proporcion = (largoMs, cortoMs) => (largoMs - arranque) / Math.max(cortoMs - arranque, 50);
    const cortoMs = menor(corto);
    let p = proporcion(r.ms, cortoMs);
    // pasado el tope se mide otra vez: una demora de la máquina en la única medición del largo no alcanza para fallar
    if (p >= TOPE_PROPORCION) p = Math.min(p, proporcion(menor(largo), menor(corto)));
    t.diagnostic(`${largo.length} caracteres: ${Math.round(r.reloj)} ms de reloj, ${Math.round(r.ms)} de procesador en ${r.procesos} procesos (un cuarto: ${Math.round(cortoMs)}; arrancar: ${Math.round(arranque)}), ${p.toFixed(1)} veces el de un cuarto`);
    assert.ok(p < TOPE_PROPORCION,
      `con el largo por cuatro (${corto.length} → ${largo.length} caracteres) tardó ${p.toFixed(1)} veces más: crece con el cuadrado del largo`);
  }
});

test('T5 LoQueYaFrenaba_SigueFrenando — las formas enteras de siempre', (t) => {
  const m = mundo(t);
  frenan(m, [
    `${EF}"Server=${PROD}"`,
    `${EF}"Server=${PROD};Database=App"`,
    `${EF}Server=${PROD}`,
    `${EF}'Data Source=${PROD}'`,
  ]);
});

test('T6 LoQueNoEsProduccion_SiguePasando — local, archivos y no producción, también con comillas pegadas', (t) => {
  const m = mundo(t);
  pasan(m, [
    `${EF}Server=""localhost`,
    `${EF}"Server=localhost;Database=App"`,
    `${EF}Server=''${STAGING}`,
    `${EF}"Server=${STAGING};Failover Partner=localhost"`,
    `${EF}"Data Source=app.db"`,
    `${EF}Data\\ Source=""app.db`,
    `${EF}"DataSource=app.db"`,
    `${EF}"Data Source=data\\my app.db"`,
    `${EF}"Database=App;Server=localhost" --project "My App"`,
    `SERVER=localhost dotnet run`,
    // Fable: un identificador de código no es una clave (los nombres juntos no se suman)
    `node -e "const dataSource = new DataSource(o); dataSource.initialize()"`,
    `node -e "const failoverPartner = new Partner(o); failoverPartner.go()"`,
    // la variable conocida se resuelve, no se vacía
    `H=localhost; ${EF}"Server=$H,1433"`,
    `H=localhost; ${EF}Server=""$H`,
  ]);
});

test('T6c ServidorLocalEnUnaAsignacion_SiguePasando — LocalDB, (local) y el punto, como el caso G1 de prod-access-guard', (t) => {
  const m = mundo(t);
  // la lectura como la arma el shell corta el valor en el `)` (`(localdb`) y lo juzgaba desconocido
  const LOCALDB = '(local' + 'db)';
  pasan(m, [
    `CONN="Server=${LOCALDB}\\\\MSSQLLocalDB;Database=a" dotnet test`,
    `CONN="Server=${LOCALDB}\\MSSQLLocalDB;Database=a" dotnet test`,
    `CONN="Server=""${LOCALDB}\\MSSQLLocalDB;Database=a" dotnet test`,
    `CONN="Server=(local);Database=a" dotnet test`,
    `CONN="Server=.;Database=a" dotnet test`,
    `CONN="Server=tcp:.,1433;Database=a" dotnet test`,
    `CONN="Server=.\\SQLEXPRESS,1433;Database=a" dotnet test`,
    `CONN="Server=[::1],1433;Database=a" dotnet test`,
  ]);
  // Fable: unas llaves que no se abren dejan el resto de la palabra en el valor (`.,{x},Server=<host>,…`), y el
  // prefijo de protocolo delante del paréntesis
  const catorce = Array.from({ length: 14 }, (_, i) => i + 1).join(',');
  frenan(m, [
    `dotnet run {Server=.,{x},Server=${PROD},$Z}`,
    `dotnet run {Server=.,{x},Server=${PROD},${catorce}}`,
    `CONN="Server=""tcp:${LOCALDB}.${PROD}" dotnet test`,
    `CONN="Server=""np:${LOCALDB}.${PROD}" dotnet test`,
    `CONN="Server=""lpc:(local).${PROD}" dotnet test`,
  ]);
  // lo local se saltea sólo si es el servidor entero, y no tapa a otra clave de la misma cadena
  frenan(m, [
    `CONN="Server=${LOCALDB}\\MSSQLLocalDB;Server=""${PROD}" dotnet test`,
    `CONN="Server=.;Failover Partner=""${PROD}" dotnet test`,
    `CONN="Server=""${LOCALDB}.${PROD}" dotnet test`,
    `CONN="Server=""${P1}""${P2}" dotnet test`,
  ]);
});
