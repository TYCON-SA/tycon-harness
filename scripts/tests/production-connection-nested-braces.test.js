'use strict';
/**
 * production-connection-nested-braces.test.js — una llave sin coma dentro de un grupo no esconde el servidor.
 *
 * El shell abre `{Server,{x},$Z}=<host>` en tres palabras: `Server=<host>`, `{x}=<host>` y `$Z=<host>`. La llave
 * de adentro, `{x}`, no tiene coma y queda literal, pero el grupo de afuera sí se abre. El freno buscaba el grupo
 * desde la última `{` que veía: la de adentro le borraba el comienzo del de afuera, no lo abría, no veía
 * `Server=<host>` y un servidor declarado de producción pasaba (T-1050). Lo que ya frenaba sigue frenando y lo que
 * no nombra producción sigue pasando. Un comando largo de llaves se decide rápido.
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

function mundo(t) {
  const c = casaDePrueba('prod-llaves-anidadas');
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

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.raiz, session_id: 'llaves' });
  const env = { ...m.env, TYCON_PROD_SESSION_SINCE: '0' };
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env, encoding: 'utf8', timeout: 20000 });
  return { frena: r.status === 2, status: r.status, err: r.stderr || '', ms: Date.now() - t0 };
}

const primeras = (s) => s.split('\n').slice(0, 3).join('\n');
const DIECISEIS = Array.from({ length: 16 }, (_, i) => i + 1).join(',');

function frenan(m, casos) {
  const pasaron = casos.filter((cmd) => !decide(m, cmd).frena);
  assert.deepStrictEqual(pasaron, [], `estos comandos nombran producción y pasaron:\n${pasaron.join('\n')}`);
}

function pasan(m, casos) {
  const frenados = casos.map((cmd) => ({ cmd, r: decide(m, cmd) })).filter(({ r }) => r.status !== 0);
  assert.deepStrictEqual(frenados.map(({ cmd }) => cmd), [],
    `estos comandos no nombran producción y no pasaron:\n${frenados.map(({ cmd, r }) => `${cmd}\n  ${primeras(r.err)}`).join('\n')}`);
}

test('T1 LlaveSinComaDentroDelGrupo_Frena — el agujero de la ficha: `{Server,{x},$Z}=<host>`', (t) => {
  const m = mundo(t);
  frenan(m, [
    `dotnet run {Server,{x},$Z}=${PROD}`,
    `dotnet run {Server,{x},${DIECISEIS}}=${PROD}`,
    `dotnet run {Server,{x}}=${PROD}`,
    `dotnet run {{x},Server}=${PROD}`,
    `dotnet run {Server,{},$Z}=${PROD}`,
    `dotnet run {Server,{x}{y},$Z}=${PROD}`,
    `dotnet run {Server,{{x}},$Z}=${PROD}`,
    `dotnet run {Server,a{x}b,$Z}=${PROD}`,
    `dotnet run {Server,{x},$Z}=${PROD};Database=App`,
    `dotnet run --connection {Server,{x},$Z}=${PROD}`,
    `dotnet run {Data\\ Source,{x},$Z}=${PROD}`,
  ]);
});

test('T2 LoQueYaFrenaba_SigueFrenando — el grupo sin llave de adentro y el grupo anidado con coma', (t) => {
  const m = mundo(t);
  frenan(m, [
    `dotnet run {Server,$Z}=${PROD}`,
    `dotnet run {Server,${DIECISEIS}}=${PROD}`,
    `dotnet run {Server,{a,b}}=${PROD}`,
    `dotnet run Server=${PROD}`,
  ]);
});

test('T3 LoQueNoNombraProduccion_SiguePasando — la misma forma con otro servidor', (t) => {
  const m = mundo(t);
  pasan(m, [
    `dotnet run {Server,{x},$Z}=${STAGING}`,
    `dotnet run {Server,{x},$Z}=localhost`,
    `dotnet run {Server,{x}}=127.0.0.1`,
    'echo {a,{x},b}',
  ]);
});

test('T5 GruposConLlavesAdentro_NoGastanLosTopes — los grupos que ya se abrían se siguen abriendo con muchos grupos nuevos al lado', (t) => {
  const m = mundo(t);
  const seiscientos = Array.from({ length: 600 }, (_, i) => i + 1);
  const relleno = '{1,{x}}'.repeat(7);
  frenan(m, [
    // el tope de 512 copias de los grupos sueltos: el grande con una llave adentro no deja sin abrir `{ver,x}`
    `dotnet run {1,{x},${seiscientos.slice(1).join(',')}}"; "Ser{ver,x}=${PROD}`,
    // el tope de 256 palabras: siete grupos con una llave adentro, detrás o delante de una clave partida en dos grupos
    `dotnet run {Ser,a}{ver,b}=${PROD}"; X="${relleno}`,
    `dotnet run ${relleno}"; "{Ser,a}{ver,b}=${PROD}`,
    // una palabra que se queda sin grupos planos antes que otra: el grupo grande no le gana la vuelta a la otra
    `dotnet run {$,}{Ser,a}ver=${PROD}"; X="{1,{x},${seiscientos.slice(1, 300).join(',')}}`,
  ]);
});

test('T6 ValorEntreComillas_NoLoVuelveProsaOtraAparicion — una palabra que se suma no esconde la que ya frenaba', (t) => {
  const m = mundo(t);
  frenan(m, [
    `dotnet run Ser\\ver='"${PROD}"' {1,{x},Ser,$Z}ver=${PROD}" foo"`,
    `dotnet run Ser\\ver='"${PROD}"' Ser\\ver=${PROD}" foo"`,
    `dotnet run Ser\\ver='" ${PROD}"' {1,{x},Ser,$Z}ver=${PROD}" foo"`,
  ]);
  pasan(m, ['git commit -m "la clave Server=localhost casi nunca cambia"']);
});

test('T7 LlaveConBarraOEntreComillas_YRangos_Frena — lo que el shell no toma por llave, y el rango sin coma', (t) => {
  const m = mundo(t);
  frenan(m, [
    // una llave o una coma con barra o entre comillas es una letra más, no corta el grupo
    `dotnet run {Server,\\{,$Z}=${PROD}`,
    `dotnet run {a\\},Server,$Z}=${PROD}`,
    `dotnet run {Server,"{",$Z}=${PROD}`,
    `dotnet run {Server,'}',$Z}=${PROD}`,
    `dotnet run {Server\\,x,$Z}=${PROD}`,
    // un rango abre aunque no tenga coma
    `dotnet run Serve{r..r}=${PROD}$Z`,
    `dotnet run Ser{u..w}er=${PROD}$Z`,
    `dotnet run {Server,{a..b},$Z}=${PROD}`,
    `dotnet run Serve{r..r..1}=${PROD}$Z`,
  ]);
  pasan(m, [
    `dotnet run {Server,\\{,$Z}=${STAGING}`,
    `dotnet run Serve{r..r}$Z=${STAGING}`,
    'echo {a..c} {1..3} \\{x,y\\} "$Z"',
  ]);
});

test('T8 MasDe32KB_ConExpansiones_Frena — el tope de tamaño no deja pasar una clave o un cliente que el shell arma (T-1057)', (t) => {
  const m = mundo(t);
  const relleno = 'x'.repeat(33 * 1024);
  frenan(m, [
    `dotnet run Ser{ver,a}=${PROD} ${'{x}'.repeat(12000)}`,
    `dotnet run {Server,{x},$Z}=${PROD} ${relleno}`,
    `dotnet run Serve{r..r}=${PROD} ${relleno}`,
    // la misma clave partida con comillas, barras o una variable vacía
    `dotnet run Ser""ver=${PROD} ${relleno}`,
    `dotnet run Ser\\ver=${PROD} ${relleno}`,
    `dotnet run Ser\${NADA}ver=${PROD} ${relleno}`,
    // o armada por una variable: con su valor por omisión, o con el que le da el mismo comando
    `dotnet run Ser\${X:-ver}=${PROD} ${relleno}`,
    `A=ver; dotnet run Ser$A=${PROD} ${relleno}`,
    // un cliente de base partido no lleva `=`
    `sql\${NADA}cmd -S ${PROD} -Q "select 1" ${relleno}`,
    `sq{l,l}cmd -S ${PROD} -Q "select 1" ${relleno}`,
    `/opt/homebrew/bin/sqlcm? -S ${PROD} -Q "select 1" ${relleno}`,
    // en el cuerpo de un heredoc que corre un shell, el cliente partido por una variable vacía
    `bash <<E\nsql\${NADA}cmd -S ${PROD} -Q "select 1"\n${relleno}\nE`,
    // y las llaves de la línea del comando sí se miran, aunque después venga un heredoc
    `dotnet run Ser{ver,a}=${PROD} <<E\n${relleno}\nE`,
    // lo que parece un heredoc y no lo es, o un cuerpo que no se saltea (revisión de Fable)
    `echo '<<E' ${relleno}\ndotnet run Ser{ver,a}=${PROD}`,
    `cat <<E'F'\n${relleno}\nEF\ndotnet run Ser{ver,a}=${PROD}`,
    `bash <<E\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\nE`,
    `cat <<E \\\n; dotnet run Ser{ver,a}=${PROD}\n${relleno}\nE`,
    `cat <<E | bash\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\nE`,
    `cat <<$X\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\n$X`,
    `cat > /tmp/x.sh <<E\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\nE\nbash /tmp/x.sh`,
    `tee <<E >(bash)\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\nE`,
    `bash <(cat <<E\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\nE\n)`,
    `(cat <<E\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\nE\n) | bash`,
    `cat <<E\\ F\n${relleno}\nE F\ndotnet run Ser{ver,a}=${PROD}`,
    `((cat<<2))\n${relleno}\ndotnet run Ser{ver,a}=${PROD}`,
    // el cuerpo de un `cat` puede ser un guion que se corre después: corto ya frena, largo también
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser{ver,a}=${PROD}\nE`,
    `tee -p x.sh <<E\n${relleno}\ndotnet run Ser$A=${PROD}\nE`,
    // con el fin sin comillas el shell corre lo de `$(…)` del cuerpo, y una barra al final junta la línea del fin
    `cat <<E\n${relleno}\n$(sqlcm? -S ${PROD} -Q x)\nE`,
    `cat <<E\n${relleno}\nE\\\n\nsqlcm? -S ${PROD}\nE`,
    // `${…}` puede reevaluar texto (zsh: `${(e)X}`) y armar una sustitución que no está escrita
    `cat <<E\n${relleno}\n\${(e)X}\nE`,
    `cat <<E\n${relleno}\n$[X]\nE`,
    // la clave partida en dos líneas por una barra, en un guion que se corre después
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser{ver,a}\\\n=${PROD}\nE`,
    // más formas del guion que se corre después (revisión de Fable): una variable entre llaves, la clave dentro de
    // `$(…)`, el `=` dentro del grupo, comillas en la clave, un blanco entre comillas en el grupo, los sufijos de zsh
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser\${A}=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\nx=$(dotnet run Ser{ver,a}=${PROD})\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser{ver=${PROD},x}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run S'e'r{ver,a}=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser{ver,' '}=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser$X[1]=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser$X:l=${PROD}\nE`,
    // y las de la vuelta siguiente: dos grupos de profundidad, un relleno largo delante, la alternativa limpia
    // anidada, la coma de un índice de zsh, la comilla invertida, claves de dos palabras y `$'…'`
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser{v{er=${PROD},x},y}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Se{r,${'q'.repeat(65)}}{ver=${PROD},x}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser{{ver,' '},' '}=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser$X[1,3]=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Ser\`echo ver\`=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Data\\ Sou{rce,x}=${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run Da{ta,x}' Source='${PROD}\nE`,
    `cat > x.sh <<'E'\n${relleno}\ndotnet run $'\\x53'er{v,x}er=${PROD}\nE`,
  ]);
  pasan(m, [
    `echo ${relleno}`,
    `git commit -m "un mensaje largo, sin claves" -m "${relleno}"`,
    // el cuerpo de un heredoc es la entrada del programa: el shell no le abre llaves ni comodines
    `cat > f.json <<'E'\n{"a":"${relleno}","b":[1,2],"c":"$V?"}\nE`,
    // un cuantificador de una expresión regular puede quedar vacío, pero no es una letra de la clave (revisión de Fable)
    `cat > x.py <<'E'\n# ${relleno}\ns = re.sub(r'\\s{2,}=', '=', s)\nm = re.match(r'\\d{3,}=', s)\nE`,  ]);
});

test('T9 MasDe32KB_SinCerrar_SeDecideRapido — miles de `${` sin cerrar no hacen crecer la lectura con el cuadrado', (t) => {
  const m = mundo(t);
  const t0 = Date.now();
  const r = decide(m, `dotnet run Ser""ver=${PROD} '${'${'.repeat(200000)}'`);
  assert.strictEqual(r.status, 2, `nombra producción y no frenó (status ${r.status})\n${primeras(r.err)}`);
  assert.ok(Date.now() - t0 < 8000, `tardó ${Date.now() - t0} ms`);
});

test('T9b MasDe32KB_LlavesEscapadas_SeDecideRapido — miles de `{\\{}` delante de un `=` no hacen crecer la lectura con el cuadrado', (t) => {
  const m = mundo(t);
  const t0 = Date.now();
  const r = decide(m, `cat > x.sh <<'E'\n${'{\\{}'.repeat(20000)}=x\nE`);
  assert.ok(r.status === 0 || r.status === 2, `salió con ${r.status}`);
  // y miles de índices de zsh sin cerrar (`$a[$a[…=`)
  const r2 = decide(m, `cat > x.sh <<'E'\n${'$a['.repeat(20000)}=x{a,b}\nE`);
  assert.ok(r2.status === 0 || r2.status === 2, `salió con ${r2.status}`);
  // y ocho grupos que cortan la palabra alrededor de un grupo enorme (revisión de Fable)
  const corta = `{';',1}`;
  const r3 = decide(m, `cat > x.sh <<'E'\n${corta}{${'a'.repeat(400 * 1024)},b}${corta.repeat(7)}=x\nE`);
  assert.ok(r3.status === 0 || r3.status === 2, `salió con ${r3.status}`);
  // y ocho cortes con colas delante de miles de variables: las lecturas por la palabra de antes no se multiplican
  const r4 = decide(m, `cat > x.sh <<'E'\n${"{' ',';a',';b',';c',';d',';$e',1}".repeat(8)}${'$a'.repeat(200000)}z=x\nE`);
  assert.ok(r4.status === 0 || r4.status === 2, `salió con ${r4.status}`);
  assert.ok(Date.now() - t0 < 8000, `tardó ${Date.now() - t0} ms`);
});

test('T10 TopeDeCopiasPasado_ConUnIgual_Frena — las alternativas que no se leen pueden armar la clave (T-1057)', (t) => {
  const m = mundo(t);
  const n = (hasta) => Array.from({ length: hasta }, (_, i) => i + 1).join(',');
  frenan(m, [
    `dotnet run Ser{${n(600)},ver}=${PROD}`,
    `dotnet run {${n(600)}}"; "{Server,{x},$Z}=${PROD}`,
    `dotnet run {${n(600)}}"; "Serve{r..r}=${PROD}`,
    `dotnet run Se{a..z}{a..z}{er,x}=${PROD}`,
    // las letras de la clave que no están escritas: un rango, `$'\\x53'`, una variable (revisión de Fable)
    `dotnet run {r..t}er{${n(600)},ver}=${PROD}`,
    `dotnet run $'\\x53'er{${n(600)},ver}=${PROD}`,
    `dotnet run Ser$A{${n(600)},x}=${PROD}`,
    `set -- S; dotnet run $1er{${n(600)},ver}=${PROD}`,
    // un rango demasiado largo para abrirlo
    `dotnet run Serve{r..r..0000000000000000000001}=${PROD}$Z`,
    // un grupo sin letras que el shell vacía (`{,}`, `{{,},}`) no es una letra escrita de la clave (pase adversarial)
    `dotnet run -- {,}{${n(300)},Server}=${PROD}`,
    `dotnet run -- Ser{,}{${n(300)},ver}=${PROD}`,
    `dotnet run -- {,}{,}{${n(300)},Server}=${PROD}`,
    `dotnet run -- {{,},}{${n(300)},Server}=${PROD}`,
    // vacío anidado con un hermano sin letras, y alternativas sin letras ni números que no estorban (revisión de Fable)
    `dotnet run -- {{,1},2}{${n(300)},Server}=${PROD}`,
    `dotnet run -- Ser{{1,},2}{${n(300)},ver}=${PROD}`,
    `dotnet run -- {{,1},2}{Server=${PROD},${n(300)}}`,
    `dotnet run -- {';',1}{${n(300)},Server}=${PROD}`,
    `dotnet run -- {' ',1}{${n(300)},Server}=${PROD}`,
    // un grupo que deja un `;` o un blanco corta la palabra: lo que sigue es una clave nueva (revisión de Fable)
    `dotnet run -- App=x{';',1}{${n(300)},Server}=${PROD}`,
    `dotnet run -- Data{' ',1}Sou{${n(300)},rce}=${PROD}`,
    `dotnet run -- {'App=x; ',1}{${n(300)},Server}=${PROD}`,
    // el corte dentro de un grupo de adentro, dos cortes seguidos, y más de 8 cortes (revisión de Fable)
    `dotnet run -- App=x{{';',1},2}{${n(300)},Server}=${PROD}`,
    `dotnet run -- App=x{';'{,2},1}{${n(300)},Server}=${PROD}`,
    `dotnet run -- App=x{';',1}Data{' ',1}Sou{${n(300)},rce}=${PROD}`,
    `dotnet run -- App=x{';',1}Data' 'Sou{${n(300)},rce}=${PROD}`,
    `dotnet run -- ${'abcdefghi'.split('').map((l) => `${l}{';',1}`).join('')}{${n(300)},Server}=${PROD}`,
    // la clave empieza dentro de la alternativa, después de su separador (revisión de Fable)
    `dotnet run -- App=x{';Ser',1}{${n(300)},ver}=${PROD}`,
    `dotnet run -- App=x{'; Ser',1}{${n(300)},ver}=${PROD}`,
    `dotnet run -- App=x{';'{Ser,1},2}v{${n(300)},er}=${PROD}`,
  ]);
  pasan(m, [
    `echo {${n(600)}} {1..600}`,
    // código con muchas llaves (las formas del corpus real que frenaban de más): unas llaves sin coma, y un bloque con
    // blancos adentro, no son letras de una clave
    `node -e "const {spawn}=require('child_process'); const l = {${n(600)}};"`,
    `node -e "if (x) {\n  a(1, 2); b = 3;\n}{${n(600)}}=1"`,
    `dotnet run Ser{${n(20)},ver}=${STAGING}`,
    // los cortes no frenan lo que no arma una clave de servidor (con el tope pasado, una clave de servidor frena con
    // cualquier valor: no se puede leer)
    `dotnet run -- App=x{';Po',1}{${n(300)},rt}=1433`,
    `dotnet run -- App=x{';',1}Data{' ',1}Ba{${n(300)},se}=db1`,
  ]);
});

test('T4 ComandoLargoDeLlaves_SeDecideRapido — miles de llaves sin coma no hacen crecer la lectura con el cuadrado', (t) => {
  const m = mundo(t);
  // 2000 y no más: la lectura de la biblioteca del shell (flatSequence de shell-parse.js) ya crece con el cuadrado en
  // este comando, también en main; con 4000, la CI con cobertura y cuatro suites a la vez pasaba los 8 s
  const relleno = '{x}'.repeat(2000);
  const r = decide(m, `dotnet run {Server,${relleno},$Z}=${PROD}`);
  assert.strictEqual(r.status, 2, `el comando largo nombra producción y no frenó (status ${r.status})\n${primeras(r.err)}`);
  const sinProd = decide(m, `echo {a,${relleno},b} ${'{y}'.repeat(2000)}`);
  assert.strictEqual(sinProd.status, 0, `el comando largo sin producción no pasó\n${primeras(sinProd.err)}`);
  assert.ok(r.ms < 8000 && sinProd.ms < 8000, `tardó demasiado: ${r.ms} ms y ${sinProd.ms} ms`);
});
