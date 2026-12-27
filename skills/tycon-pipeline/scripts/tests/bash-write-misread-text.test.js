'use strict';
/**
 * bash-write-misread-text.test.js — comandos reales que los frenos de escritura por consola paraban sin que tocaran lo
 * que cuidan, y lo malo que sigue frenando.
 *
 * QUÉ CUIDA:
 *   1. «historia escrita por consola» con un texto que nombra `sed -i` o `perl -pi`: el de un mensaje para otra sesión
 *      (`coordination.js open … -- "<texto>"`) y la alternativa de un patrón de `grep` (`"a\|perl -pi"`), que se leía
 *      como una tubería a perl;
 *   2. la plantilla de las historias y los `.md` de las carpetas `fixtures` de las pruebas, que no son historias de
 *      nadie: con un editor en el lugar y un `cd`, el freno los nombraba y paraba un `sed` sobre otro archivo;
 *   3. «constancia a mano» con un `tar` que extrae en una carpeta recién hecha con `mktemp -d`;
 *   4. «guion que no se puede leer entero» con un guion grande que nombra una historia sólo en un comentario, o que
 *      nombra la guía del formato (`story-format.md`);
 *   5. «constancia a mano» con un chequeo que sólo lee y busca el texto `git pull` (el patrón de un `grep`, de un `rg` o
 *      de un `-match` de PowerShell; también un `grep` corrido por `xargs` o por `find -exec`, y el `-Pattern` de
 *      `Select-String`), y el aviso de un `git pull` de verdad, que no escribe ninguna constancia;
 *   6. «baja cambios» con un `` `git pull` `` escrito en el programa de Python o de Node de un heredoc con la marca entre
 *      comillas (la suite del instalador con `--only LAB`), y los cuerpos que sí corren sus comillas invertidas;
 *   7. los destinos de Set-Content, Out-File y Add-Content: una expresión entre paréntesis es una sola palabra (el
 *      `$HOME` de `(Join-Path $HOME "x")` no es la casa entera), y la ruta grave adentro de `$( … )` sigue frenando;
 *   8. «constancia a mano» con una lectura parada en la casa del arnés (`cd ~/.tycon && …`): esa casa no es la carpeta
 *      `.tycon` de un repo, y la de un repo sigue frenando;
 *   9. «borrado del estado del pipeline» con un `ls` de la carpeta `trash` de la casa del arnés y del estado: la carpeta
 *      `.tycon/trash` no es el programa `trash`, que sigue frenando;
 *  10. «fuera de la lista» del camino corto con una ruta de Windows (`C:\medir\x.ps1`) que escribe un guion para otra
 *      máquina (`az vm run-command`, `ssh`): fuera de Windows no es un archivo de esta copia. En Windows, o si el guion
 *      arma esa unidad, sigue contando.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/bash-write-misread-text.test.js
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
// un guion más grande que lo que el freno lee entero: sale del tope, así sigue siéndolo si el tope cambia
const MAS_QUE_EL_TOPE = require(path.join(__dirname, '..', 'lib', 'bash-gate-words.js')).GUION_TOPE + 44 * 1024;

const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));

const SID = 'sesion-texto-mal-leido';
const ENV = { TYCON_LEDGER_VISIBLE: undefined, TYCON_STORY_GATE: undefined, TYCON_STORY_SKILL_GATE: undefined, TYCON_NO_RUN_CHANGE: '1' };
const HISTORIA = 'HISTORIA ESCRITA POR CONSOLA';
const CONSTANCIA = 'una constancia de cambio de control no se escribe a mano';
const GUION = 'GUION QUE NO SE PUEDE LEER ENTERO';
const EN_LUGAR = process.platform === 'darwin' ? "-i ''" : '-i';

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

const raices = [];
test.after(() => { for (const r of raices) fs.rmSync(r, { recursive: true, force: true }); });

const HISTORIA_FM = (n) => `---\nstory: "${n}"\nepic: "9"\ntitle: "x"\nstatus: ready-for-dev\n---\n\n# Story ${n}\n\nCuerpo.\n`;

/**
 * Una copia del arnés (con `.git`, sin historias propias: sólo la plantilla y un ejemplo de prueba con forma de
 * historia) y un producto con una historia de verdad; sin ejecución abierta.
 */
function escena() {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'texto-mal-leido-')));
  raices.push(raiz);
  const estado = path.join(raiz, 'estado');
  const arnes = path.join(raiz, 'arnes');
  const producto = path.join(raiz, 'producto');
  for (const d of [estado, path.join(arnes, '.git'), path.join(arnes, 'skills', 'tycon-create-story'), path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'fixtures', 'mutation'),
    path.join(arnes, 'commands'), path.join(arnes, 'scripts', 'tests'), path.join(arnes, 'scripts', 'tools'), path.join(producto, '.git'), path.join(producto, 'specs')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(arnes, 'skills', 'tycon-create-story', 'template.md'), HISTORIA_FM('{{n}}'));
  fs.writeFileSync(path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'fixtures', 'mutation', 'story-con-tests.md'), HISTORIA_FM('9.9'));
  fs.writeFileSync(path.join(arnes, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js'), '// perl\n');
  fs.writeFileSync(path.join(arnes, 'commands', 'tycon-instincts.md'), '--project <project|TYCON-Global>\n');
  fs.writeFileSync(path.join(arnes, 'scripts', 'tests', 'site-live-hub.test.js'), "test('T39 x', () => {});\n");
  fs.writeFileSync(path.join(producto, 'specs', 'story-9.1-x.md'), HISTORIA_FM('9.1'));
  fs.writeFileSync(path.join(producto, 'specs', 'a.txt'), 'x\n');
  return { raiz, estado, arnes, producto };
}

function juzgar(e, command, cwd) {
  const r = conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd, tool_input: { command } }, { stateDir: e.estado, installedRoots: [] }));
  return r && r.block ? r.block : '';
}

// T1 Mensaje_TextoConSedYPerl_NoEsHistoria
// 🔴 Falla con: leer el texto de un mensaje para otra sesión como comandos (`sed -i sobre lo que no es historia`), con la
//    plantilla de la copia del arnés que nombra `--cwd` como la historia que escribe. La herramienta es la instalada.
test('T1 Mensaje_TextoConSedYPerl_NoEsHistoria', () => {
  const e = escena();
  fs.writeFileSync(path.join(e.arnes, 'scripts', 'tools', 'coordination.js'), "require('fs').writeFileSync('x.txt', process.argv.join(' '));\n");
  const texto = 'Encargo: T-412 («historia escrita por consola» frena perl -pi y sed -i sobre lo que no es historia), T-417. Un solo pedido.';
  const cmd = `node ${path.join(e.arnes, 'scripts', 'tools', 'coordination.js')} open --name auto --cwd ${e.arnes} -- "${texto}" 2>&1 | tail -1`;
  for (const cwd of [e.producto, e.arnes]) {
    const r = conEnv(ENV, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd, tool_input: { command: cmd } }, { stateDir: e.estado, installedRoots: [e.arnes] }));
    assert.ok(!(r && r.block && r.block.includes(HISTORIA)), `el texto de un mensaje no edita ninguna historia (desde ${path.basename(cwd)}): ${r && r.block}`);
  }
});

// T2 Grep_BarraEscapada_NoEsTuberia
// 🔴 Falla con: leer `\|` (la alternativa de un patrón de grep) como una tubería a `perl`, y con eso el patrón entero
//    como comandos: un `perl -pi` que edita la carpeta del `cd`, con sus historias.
test('T2 Grep_BarraEscapada_NoEsTuberia', () => {
  const e = escena();
  const scripts = path.join(e.arnes, 'skills', 'tycon-pipeline', 'scripts');
  assert.ok(!juzgar(e, `cd ${scripts}; grep -n "perl\\b\\|'perl'\\|perl -pi\\|sedInPlace" on-bash-write-gate.js | head -30`, e.arnes).includes(HISTORIA),
    'el caso real: buscar «perl -pi» en el código del freno');
  assert.ok(!juzgar(e, `cd ${path.join(e.producto, 'specs')}; grep -n "x\\|perl -pi" a.txt`, e.producto).includes(HISTORIA),
    'en una carpeta con historias, el patrón sigue siendo un patrón');
});

// T3 Grep_LoQueEditaDeVerdad_Frena
// 🔴 Falla con: sacar la barra de una tubería de verdad (con un número par de barras invertidas delante) o dejar pasar un
//    editor en el lugar que corre después del patrón.
test('T3 Grep_LoQueEditaDeVerdad_Frena', () => {
  const e = escena();
  const specs = path.join(e.producto, 'specs');
  assert.ok(juzgar(e, `cd ${specs}; grep -n x a.txt | perl -pi -e 's/ready-for-dev/done/' story-9.1-x.md`, e.producto).includes(HISTORIA), 'una tubería de verdad a perl -pi');
  assert.ok(juzgar(e, `cd ${specs}; grep -n "a\\|b" a.txt; perl -pi -e 's/ready-for-dev/done/' story-9.1-x.md`, e.producto).includes(HISTORIA), 'el patrón y después el editor');
  assert.ok(juzgar(e, `cd ${specs}; grep -n "a\\|perl -pi" a.txt; sed ${EN_LUGAR} 's/ready-for-dev/done/' story-9.1-x.md`, e.producto).includes(HISTORIA), 'el patrón y después un sed sobre la historia');
});

// T4 PlantillaYFixtures_NoSonHistorias
// 🔴 Falla con: contar la plantilla de las historias o un ejemplo de las pruebas como historias: un `sed` sobre otro
//    archivo de la copia del arnés, con un `cd` delante, frenaba nombrándolos.
test('T4 PlantillaYFixtures_NoSonHistorias', () => {
  const e = escena();
  const casos = [
    `cd ${e.arnes}; sed ${EN_LUGAR} 's/--project <project|TYCON-Global>/--project <project|el \`engram.global_project\` del perfil>/' commands/tycon-instincts.md; grep -n "global_project" commands/tycon-instincts.md | head -2`,
    `cd ${e.arnes} && grep -n "^test('T39" scripts/tests/site-live-hub.test.js; sed -n "$(grep -n "^test('T39" scripts/tests/site-live-hub.test.js | cut -d: -f1),+40p" scripts/tests/site-live-hub.test.js`,
  ];
  for (const c of casos) assert.ok(!juzgar(e, c, e.arnes).includes(HISTORIA), `no toca ninguna historia: ${c.slice(0, 80)}`);
});

// T5 HistoriaDeVerdad_SigueFrenando
// 🔴 Falla con: eximir por el nombre o el encabezado: una historia en `specs/` (o una plantilla en otra carpeta) sigue
//    siendo una historia.
test('T5 HistoriaDeVerdad_SigueFrenando', () => {
  const e = escena();
  fs.mkdirSync(path.join(e.producto, 'skills', 'x'), { recursive: true });
  fs.writeFileSync(path.join(e.producto, 'skills', 'x', 'template.md'), HISTORIA_FM('9.2'));
  assert.ok(juzgar(e, `cd ${path.join(e.producto, 'specs')}; sed ${EN_LUGAR} 's/<a|b>/c/' story-9.1-x.md`, e.producto).includes(HISTORIA), 'un sed sobre una historia');
  assert.ok(juzgar(e, `cd ${path.join(e.producto, 'skills', 'x')}; sed ${EN_LUGAR} 's/ready-for-dev/done/' template.md`, e.producto).includes(HISTORIA), 'una plantilla que no es la del arnés');
});

// T6 Tar_EnUnaCarpetaDeMktemp_Pasa
// 🔴 Falla con: tomar `-C "$D"` como una carpeta del repo cuando `D` es una carpeta recién hecha con `mktemp -d` (en la
//    temporal del sistema o con una plantilla absoluta fuera de todo repo): lo que llega por la entrada cae ahí.
test('T6 Tar_EnUnaCarpetaDeMktemp_Pasa', () => {
  const e = escena();
  const casos = [
    `cd ${e.arnes} && D=$(mktemp -d /tmp/t410-base.XXXXXX) && git archive origin/main guides/a.md | tar -x -C "$D" && git -C "$D" init -q && rm -rf "$D"`,
    `cd ${e.arnes}; D=$(mktemp -d); git archive origin/main guides | tar -x -C $D`,
  ];
  for (const c of casos) assert.ok(!juzgar(e, c, e.arnes).includes(CONSTANCIA), `una carpeta temporal nueva no es un repo: ${c.slice(0, 80)}`);
});

// T7 Tar_DestinoQueNoEsDeMktemp_Frena
// 🔴 Falla con: creerle a cualquier variable, a una que el comando cambia después, o a una plantilla de `mktemp` dentro
//    de un repo.
test('T7 Tar_DestinoQueNoEsDeMktemp_Frena', () => {
  const e = escena();
  const casos = [
    `cd ${e.arnes}; D=$(mktemp -d ${e.arnes}/x.XXXXXX); git archive origin/main guides | tar -x -C "$D"`,
    `cd ${e.arnes}; D=$(mktemp -d); D=.; git archive origin/main guides | tar -x -C "$D"`,
    `cd ${e.arnes}; D=$(mktemp -d x.XXXXXX); git archive origin/main guides | tar -x -C "$D"`,
    `cd ${e.arnes}; git archive origin/main guides | tar -x -C "$E"`,
    `cd ${e.arnes}; git archive origin/main guides | tar -x`,
  ];
  for (const c of casos) assert.ok(juzgar(e, c, e.arnes).includes(CONSTANCIA), `no se sabe qué trae, dentro de un repo: ${c.slice(0, 80)}`);
});

/** Un guion más grande que el tope del freno, en otra copia del arnés, que escribe un archivo; `cabeza` va arriba de todo. */
function guionGrande(dir, nombre, cabeza) {
  const relleno = '// ' + 'x'.repeat(200) + '\n';
  const archivo = path.join(dir, nombre);
  fs.writeFileSync(archivo, `const fs = require('fs');\n${cabeza}\nfs.writeFileSync('salida.txt', 'x');\n` + relleno.repeat(Math.ceil((MAS_QUE_EL_TOPE) / relleno.length)));
  return archivo;
}

// T8 GuionGrande_MencionEnUnComentario_NoNombraHistoria
// 🔴 Falla con: contar lo que nombra un renglón de comentario (`` * `stories` ``, un ejemplo de ruta) o la guía del formato
//    (`story-format.md`) como una historia: la suite de coordinación de una copia cambiada no corría.
test('T8 GuionGrande_MencionEnUnComentario_NoNombraHistoria', () => {
  const e = escena();
  const tools = path.join(e.arnes, 'scripts', 'tools');
  const casos = [
    guionGrande(tools, 'tablero.js', "/**\n * `stories` (lo mismo, con historia).\n */"),
    guionGrande(tools, 'marcador.js', '/*\n *     "storyPath": "/abs/path/to/specs/stories/3-3-...md",\n */'),
    guionGrande(tools, 'arranque.js', '      // Con `--repo backend --story project/specs/x.md` desde el padre'),
    guionGrande(tools, 'revisores.js', "const guia = require('path').join(__dirname, 'story-format.md');"),
  ];
  for (const g of casos) assert.ok(!juzgar(e, `node ${g}`, e.arnes).includes(GUION), `${path.basename(g)} no nombra ninguna historia en lo que corre`);
});

// T9 GuionGrande_HistoriaEnElCodigo_Frena
// 🔴 Falla con: sacar también lo que nombra el código (fuera de un comentario), o un comentario al final de un renglón
//    de código.
test('T9 GuionGrande_HistoriaEnElCodigo_Frena', () => {
  const e = escena();
  const tools = path.join(e.arnes, 'scripts', 'tools');
  const casos = [
    guionGrande(tools, 'a.js', "const p = 'specs/story-1.1-x.md';"),
    guionGrande(tools, 'b.js', "const d = require('path').join(process.cwd(), 'stories');"),
    guionGrande(tools, 'c.js', "const p = 'specs/' + n + '.md'; // historia"),
  ];
  for (const g of casos) assert.ok(juzgar(e, `node ${g}`, e.arnes).includes(GUION), `${path.basename(g)} nombra una historia en el código`);
});

// Un texto que sólo se busca (el patrón de `grep` o `rg`, el de un `-match` de PowerShell) no es un comando.
const QUE_BAJA = 'se baja recién al correr';
const juzgarCon = (e, tool, command, cwd) => {
  const r = conEnv(ENV, () => bash.handle({ tool_name: tool, session_id: SID, cwd, tool_input: { command } }, { stateDir: e.estado, installedRoots: [] }));
  return r && r.block ? r.block : '';
};
// el chequeo de sólo lectura del alta en Windows, entero y tal cual frenó (8/12); sólo cambian el nombre del usuario y la ruta del
// archivo temporal del primer renglón
const CHEQUEO_DEL_ALTA = [
  'Get-Content "C:\\Users\\dev\\AppData\\Local\\Temp\\claude\\tasks\\salida.output"',
  "\"===== PASO 9\"; $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')",
  'Test-Path "$env:USERPROFILE\\.tycon\\harness\\version.json"',
  "node \"$env:USERPROFILE\\.claude\\tycon-harness\\scripts\\setup\\harness.js\" doctor 2>&1 | Select-String -Pattern '^\\s*[!✗x]|rojo|aviso'",
  '$s = Get-Content "$env:USERPROFILE\\.claude\\settings.json" -Raw | ConvertFrom-Json',
  "$ss = @($s.hooks.SessionStart.hooks.command) | ? { $_ -match 'tycon-pipeline/harness/bootstrap\\.js' }",
  "$old = @($s.hooks.SessionStart.hooks.command) | ? { $_ -match 'git pull' }",
  "$eng = @($s.hooks.PreToolUse.hooks.command) | ? { $_ -match 'engram-pre-commit' }",
  '"bootstrap: $($ss.Count) (1) · git pull viejas: $($old.Count) (0) · engram PreToolUse: $($eng.Count) (1)"',
  'engram --version',
  "\"bmad skills: \" + (Get-ChildItem \"$env:USERPROFILE\\.claude\\skills\" -Directory | ? Name -like 'bmad*').Count",
  'node C:\\Users\\dev\\.tycon\\harness\\scripts\\lib\\uv-check.js 2>&1',
].join('\n');

// T10 TextoQueSeBusca_ConGitPull_NoEsUnComando
// 🔴 Falla con: leer como un comando el texto que busca un `grep`, un `rg` o un `-match` de PowerShell cuando en el mismo
//    comando hay otro programa (`sed`, un `for`, `node`): «git pull» entre comillas frenaba un chequeo que sólo lee.
test('T10 TextoQueSeBusca_ConGitPull_NoEsUnComando', () => {
  const e = escena();
  assert.strictEqual(juzgarCon(e, 'PowerShell', CHEQUEO_DEL_ALTA, e.producto), '', 'el chequeo del alta en Windows sólo lee');
  const soloLeen = [
    // los dos que frenaron en la Mac al investigar este mismo defecto
    'cd specs && grep -ln "git pull" tests/*.js ../scripts/tests/*.js 2>/dev/null | head -30; echo ===; sed -n 1,14p a.txt | cut -c1-260',
    'for f in $(rg -l "no se escribe a mano" specs); do n=$(rg -c "git pull|git fetch" $f); [ -n "$n" ] && echo "$n $f"; done',
    'node x.js doctor 2>&1 | grep -c \'git pull\'',
    'if grep -q \'git pull\' specs/a.txt; then echo viejo; fi',
    'rg -n "git pull" specs | head',
    'sed -n 1,3p specs/a.txt; grep -n -A 2 -e \'git pull\' specs/a.txt',
  ];
  for (const c of soloLeen) assert.strictEqual(juzgarCon(e, 'Bash', c, e.producto), '', `sólo lee: ${c}`);
});

// T11 GitPull_QueCorreDeVerdad_SigueFrenando
// 🔴 Falla con: sacar de la lectura un texto que no es el que se busca (el de un `eval`, el de un shell, el valor de una
//    opción que corre un programa), o el mismo texto escrito otra vez donde sí corre.
test('T11 GitPull_QueCorreDeVerdad_SigueFrenando', () => {
  const e = escena();
  const corren = [
    'git pull',
    'cd specs && git pull --ff-only',
    "bash -c 'git pull'",
    "eval 'git pull'",
    "X='git pull'; $X",
    "echo 'git pull' | sh",
    "grep -q 'git pull' specs/a.txt && git pull",
    "grep -c 'git pull' specs/a.txt; eval 'git pull'",
    "grep -c x specs/a.txt | xargs -I{} sh -c 'git pull'",
    "sh -c 'grep -c \"x\" specs/a.txt; git pull'",
    "rg --pre 'git pull' x specs",
    "xargs grep 'git pull' < lista.txt; node x.js 'git pull'",
    // un grep ADENTRO del texto que corre otro programa: sus comillas son las del texto de afuera, y vaciarlas las
    // desemparejaba y escondía lo que sigue (revisión del 8/12)
    `ssh srv 'cd /app; grep -q '"'"'ok'"'"' st && git pull; echo "listo"'`,
    `watch -n 60 'cd /app; grep -q '"'"'ok'"'"' st && git pull; echo "listo"'`,
    `su dev -c 'cd /app; grep -q '"'"'ok'"'"' st && git pull --ff-only && echo "actualizado"'`,
    // un patrón con una comilla del otro tipo adentro no se vacía: cambiaría el emparejado de lo que sigue
    `# don't deploy\ngrep -q '"ok' st && ssh srv 'cd /app && git pull; echo "listo"'`,
  ];
  const escriben =`watch 'cd /app; grep -q '"'"'ok'"'"' st && cp /tmp/x.json .github/control-changes/; echo "listo"'`;
  assert.ok(juzgarCon(e, 'Bash', escriben, e.producto).includes(CONSTANCIA), 'la copia de una constancia detrás de un grep, adentro de un texto');
  for (const c of corren) assert.ok(juzgarCon(e, 'Bash', c, e.producto).includes(QUE_BAJA), `sigue frenando: ${c}`);
  const enPowerShell = [
    'git pull',
    "$x | ? { $_ -match 'a' }; git pull",
    "$c = 'git pull'; iex $c",
    "Invoke-Expression 'git pull'",
    "$x | ? { $_ -match 'git pull' } | % { iex 'git pull' }",
  ];
  for (const c of enPowerShell) assert.ok(juzgarCon(e, 'PowerShell', c, e.producto).includes(QUE_BAJA), `sigue frenando en PowerShell: ${c}`);
});

// T12 GitPull_ElAvisoDiceLoQuePasa
// 🔴 Falla con: encabezar el freno de un `git pull` con «una constancia … no se escribe a mano» y mandar a firmar: el
//    comando no escribe ninguna constancia, y la salida es bajar con `git fetch` y sumar con `git merge`.
test('T12 GitPull_ElAvisoDiceLoQuePasa', () => {
  const e = escena();
  const aviso = juzgarCon(e, 'Bash', 'git pull', e.producto);
  assert.ok(aviso.includes(QUE_BAJA), `frena: ${aviso}`);
  assert.ok(!aviso.includes(CONSTANCIA), `no dice que se escribe una constancia a mano: ${aviso}`);
  assert.ok(!/run-base-controls\.sh approve/.test(aviso), `no manda a firmar: ${aviso}`);
  assert.match(aviso, /git fetch/, 'dice cómo traerla');
  // una constancia puesta a mano conserva su encabezado
  const aMano = juzgarCon(e, 'Bash', 'cp /tmp/x.json .github/control-changes/', e.producto);
  assert.ok(aMano.includes(CONSTANCIA), `una constancia copiada a mano: ${aMano}`);
});

// T13 GitGrepYGitLog_TextoQueSeBusca_NoEsUnComando
// 🔴 Falla con: leer como un comando el texto que busca `git grep` o el de `git log --grep` / `git log -S`: «git pull»
//    entre comillas frenaba la búsqueda sola, sin ningún otro programa al lado (T-724).
test('T13 GitGrepYGitLog_TextoQueSeBusca_NoEsUnComando', () => {
  const e = escena();
  const soloLeen = [
    'git grep -n "git pull"',
    "git grep -n 'git pull' -- '*.js'",
    'git grep -nE "git (pull|fetch)" specs | head -20',
    "cd specs && git grep -c 'git pull'",
    "git log --grep='git pull' --oneline",
    'git log --oneline --all --grep="git pull"',
    'git --no-pager log -n 5 --grep "git pull"',
    'git log -S"git pull" --oneline',
    "git log --oneline -S 'git pull' -- specs",
    "git log -S'git pull' --oneline | head; sed -n 1,3p specs/a.txt",
    "if ! git grep -q 'git pull'; then echo nada; fi",
    "{ git grep -n 'git pull' specs; } 2>/dev/null | sort | uniq -c",
    // con -l, -c o -q la salida no trae el texto: puede ir a cualquier lado
    "for f in $(git grep -l 'git pull'); do sed -n 1p $f; done",
    "git grep -l 'git pull' | xargs sed -n 1p",
    "n=$(grep -c 'git pull' specs/a.txt); echo $n",
    "git grep -l 'git pull' -- '*.md' | xargs sed -n 1p",
    // la salida va a un programa que no corre lo que recibe, a un archivo que no se corre, o a una variable
    "grep -rn 'git pull' specs | awk -F: '{print $1}' | sort -u",
    "git grep -n 'git pull' | sed -n 1,10p",
    "rg -n 'git pull' specs | cut -d: -f1 | xargs -n1 dirname | sort -u",
    "git log --oneline --grep='git pull' | awk '{print $1}'",
    "ps aux | grep 'git pull' | grep -v grep | awk '{print $2}'",
    "rg -n 'git pull' specs > /tmp/hits.txt; cat /tmp/hits.txt",
    "x=$(git grep -n 'git pull' | wc -l); echo $x",
    "while read -r l; do echo \"$l\"; done < <(grep -rn 'git pull' specs)",
    "grep -rn 'git pull' specs | while read l; do echo \"$l\"; done",
    "git grep -n 'git pull' 2>&1 | head -5",
    "source .venv/bin/activate && rg -n 'git pull' specs",
    "rg -n 'git pull' specs | grep -v function",
    "grep -rn 'git pull' specs | python3 -c 'import sys; print(len(sys.stdin.read()))'",
    "grep -rn 'git pull' specs | perl -pe 's/a/b/'",
    "git grep -n 'git pull' | jq -R . | grep -c .",
    "rg -n 'git pull' specs | grep -i source | tr . _",
    "git grep -n 'git pull' > \"$HOME/hits.txt\"; wc -l \"$HOME/hits.txt\"",
    "rg -l 'git pull' specs | xargs grep -n 'origin'",
  ];
  for (const c of soloLeen) assert.strictEqual(juzgarCon(e, 'Bash', c, e.producto), '', `sólo lee: ${c}`);
});

// T14 GitGrepConPaginador_YLoQueCorre_SigueFrenando
// 🔴 Falla con: vaciar el texto de un `git grep` que abre los archivos con otro programa (`-O`, `--open-files-in-pager`,
//    también juntas o después del patrón), o un texto que corre de verdad: el paginador de git, un `git -c`, un shell.
test('T14 GitGrepConPaginador_YLoQueCorre_SigueFrenando', () => {
  const e = escena();
  const corren = [
    'git grep -O "git pull"',
    "git grep -nO 'git pull'",
    "git grep -n 'git pull' -O",
    "git grep -n 'git pull' specs -Ovim",
    "git grep --open-files-in-pager 'git pull'",
    "git grep -n 'git pull' --open-files-in-pager=vim",
    "git grep -n 'x' \\\n  -O 'git pull'",
    "git grep -O'git pull' x",
    "git grep -n 'git pull' $'-O'",
    "git grep -n 'git pull' -n'O'",
    // una función o un alias que cambian lo que corre el nombre del programa (el PATH, `hash` y `source` son límites
    // conocidos: el freno es contra errores)
    "git() { sh -c \"$3\"; }; git grep -n 'git pull'",
    "function git { eval \"$4\"; }; git log --oneline --grep 'git pull'",
    "alias git='sh -c'; git grep 'git pull'",
    "grep() { eval \"$1\"; }; grep 'git pull'",
    "'git'() { eval \"$3\"; }; git grep -n 'git pull'",
    "functions[git]='eval \"$3\"'; git grep -n 'git pull'",
    "git grep -n 'git pull' -{O,n}",
    "o=-O; git grep -n 'git pull' $o",
    "git grep -n 'git pull' -[O]",
    // el buscador escrito como argumento de otro programa que puede correrlo (revisión de Fable, 9/12)
    "ssh srv cd /app \\; git grep -n 'x; git pull'",
    "ssh srv cd /app \\&\\& grep -n 'x; git pull' f",
    "ssh srv ! git grep -q 'x; git pull'",
    "watch -n1 ! git grep -q 'x; git pull'",
    "f() { eval \"$4\"; }; f ! git grep -n 'git pull'",
    "a=(git grep 'git pull'); ${a[2]}",
    "for c in ! git grep 'git pull'; do $c; done",
    "for c in do grep 'git pull'; do $c; done",
    "set -- \\\ngit grep 'git pull'; eval \"$3\"",
    "python3 -c 'import os,sys; os.system(sys.argv[4])' ! git grep 'git pull'",
    // la salida del buscador, que trae el texto, llega a un shell o a un archivo
    "git grep -oh 'git pull' | sh",
    "grep -oh 'git pull' specs/a.txt | head -1 | bash",
    "$(git grep -oh 'git pull' | head -1)",
    "eval $(grep -oh 'git pull' specs/a.txt | head -1)",
    "source <(git grep -oh 'git pull' | head -1)",
    "x=$(git log --format=%s --grep='git pull' | head -1); $x",
    "git grep -oh 'git pull' > /tmp/x.sh; sh /tmp/x.sh",
    "rg -o 'git pull' specs | tee /tmp/x.sh; sh /tmp/x.sh",
    "git grep -oh 'git pull' | 'sh'",
    "git grep -oh 'git pull' | xargs -I{} sh -c {}",
    "git grep -l 'git pull' -o | sh",
    "git grep -oh 'git pull' 2>&1 | sh",
    "git grep -n 'git pull' 2>&1 > /tmp/x.sh; sh /tmp/x.sh",
    "echo $(git grep -oh 'git pull') | sh",
    "(git grep -oh 'git pull') | sh",
    "for f in a b; do git grep -oh 'git pull' $f; done | bash",
    "grep -rn 'git pull' specs | while read l; do $l; done",
    "bash <<EOF\ngit grep -n '$(git pull)'\nEOF",
    "git grep -oh 'git pull' >> ~/.zshrc",
    "git grep -oh 'git pull' | sh 2>&1",
    "git grep -oh 'git pull' > x.sh; ./x.sh",
    "git grep -oh 'git pull' > \"$HOME/x.sh\"; sh \"$HOME/x.sh\"",
    "git grep -oh 'git pull' | sort -o /tmp/x.sh; sh /tmp/x.sh",
    "a=(\ngit grep 'git pull'\n); ${a[2]}",
    "eval 'gi''t() { eval \"$3\"; }'; git grep -n 'git pull'",
    "GIT_PAGER='git pull' git log --grep='x'",
    "git -c core.pager='git pull' log --grep='x'",
    "bash -c \"git log --grep='x'; git pull\"",
    "eval 'git pull'; git log --grep='git pull'",
    "git log --grep='git pull' && git pull",
    "ssh srv 'cd /app; git grep -n x && git pull'",
  ];
  for (const c of corren) assert.ok(juzgarCon(e, 'Bash', c, e.producto).includes(QUE_BAJA), `sigue frenando: ${c}`);
  // en PowerShell el separador se escapa con la comilla invertida, y un alias se pone con Set-Alias
  const enPowerShell = [
    "ssh srv cd /app `&`& git grep -n 'x; git pull'",
    "ssh srv cd /app `; git grep -q 'x; git pull'",
    "Set-Alias git iex; git grep -n 'git pull'",
    "git grep -oh 'git pull' | % { iex $_ }",
    "git grep -oh 'git pull' | % { & $_ }",
  ];
  for (const c of enPowerShell) assert.ok(juzgarCon(e, 'PowerShell', c, e.producto).includes(QUE_BAJA), `sigue frenando en PowerShell: ${c}`);
});

// T15 BuscadorDeXargsFindYSelectString_TextoQueSeBusca_NoEsUnComando
// 🔴 Falla con: leer como un comando el texto que busca un `grep` corrido por `xargs` o por `find -exec`, o el
//    `-Pattern` de `Select-String` en PowerShell: «git pull» entre comillas frenaba una búsqueda que sólo lee (T-724).
test('T15 BuscadorDeXargsFindYSelectString_TextoQueSeBusca_NoEsUnComando', () => {
  const e = escena();
  const soloLeen = [
    "git ls-files specs | xargs grep -n 'git pull --ff-only'",
    "find specs -name '*.md' | xargs grep -ln 'git pull --ff-only'",
    "ls specs | xargs -n 1 grep -c 'git pull'",
    "find specs -name '*.md' -exec grep -n 'git pull --ff-only' {} +",
    "find specs -type f -exec grep -l 'git pull' {} \\;",
    "find specs -type f -execdir grep -n 'git pull' {} + | head -5",
  ];
  for (const c of soloLeen) assert.strictEqual(juzgarCon(e, 'Bash', c, e.producto), '', `sólo lee: ${c}`);
  const soloLeenEnPowerShell = [
    "Select-String -Path specs/*.md -Pattern 'git pull --ff-only'",
    "Get-ChildItem specs -Recurse | Select-String -Pattern 'git pull'",
    "Get-ChildItem specs -Recurse | select-string -SimpleMatch -Pattern 'git pull' | Select-Object -First 5",
    // un guion como argumento es un archivo que se lee, no algo que corre
    "Select-String -Path scripts/hooks/*.sh -Pattern 'git pull --ff-only'",
  ];
  for (const c of soloLeenEnPowerShell) assert.strictEqual(juzgarCon(e, 'PowerShell', c, e.producto), '', `sólo lee en PowerShell: ${c}`);
});

// T16 BuscadorDeXargsFindYSelectString_LoQueCorre_SigueFrenando
// 🔴 Falla con: vaciar el texto de esos buscadores cuando su salida llega a un shell o a un archivo que se corre, cuando
//    `xargs` es argumento de otro programa que puede correrlo (`ssh`), o cuando lo que corre `find` no es el buscador.
test('T16 BuscadorDeXargsFindYSelectString_LoQueCorre_SigueFrenando', () => {
  const e = escena();
  const corren = [
    "find specs -name '*.md' | xargs grep -oh 'git pull' | sh",
    "find specs -exec grep -oh 'git pull' {} + | bash",
    "find specs -exec grep -oh 'git pull' {} \\; > /tmp/x.sh; sh /tmp/x.sh",
    "ssh srv xargs grep 'x; git pull'",
    "ssh srv find . -exec grep 'x; git pull' {} +",
    "find specs -exec grep -q 'x' {} \\; -exec sh -c 'git pull' \\;",
    "find specs -exec sh -c 'git pull' \\;",
    "find specs | xargs -I{} sh -c 'git pull'",
    "find specs | xargs sh -c 'grep x; git pull'",
    // un `xargs` o un `find` redefinidos corren otra cosa con el texto
    "xargs() { eval \"$2\"; }; xargs grep 'git pull'",
    "find() { eval \"$4\"; }; find . -exec grep 'git pull' {} +",
    // el buscador es argumento de otro programa: un `-exec` anterior, una opción de `xargs` que no es corta (revisión
    // de Fable, 10/12), o `xargs` / `find` que no empiezan un comando
    "find . -exec sh -c '$2' -exec grep 'git pull' \\;",
    "ls specs | xargs sh -c '$1' grep 'git pull'",
    "a=(xargs grep 'git pull'); ${a[2]}",
    "a=(find . -exec grep 'git pull' {} +); ${a[4]}",
  ];
  for (const c of corren) assert.ok(juzgarCon(e, 'Bash', c, e.producto).includes(QUE_BAJA), `sigue frenando: ${c}`);
  const enPowerShell = [
    "Select-String -Pattern 'git pull' -Path specs/a.txt | % { iex $_.Line }",
    "Select-String -Pattern 'git pull' -Path specs/a.txt | ForEach-Object { Invoke-Expression $_.Line }",
    "iex (Select-String -Pattern 'git pull' -Path specs/a.txt).Line",
    "Select-String -SimpleMatch -Pattern 'git pull' -Path specs/a.txt | % { iex $_.Line }",
    "Set-Alias Select-String iex; Select-String -Pattern 'git pull'",
    // la salida llega a lo que corre sin tubería, o por `cmd`, o el nombre se redefine con `filter` (revisión de Fable)
    "Select-String -Pattern 'git pull' specs/a.txt -OutVariable m; iex $m.Line",
    "Select-String -Pattern 'git pull' -Path specs/a.txt | Set-Variable m; iex $m.Line",
    "Select-String -Pattern 'git pull' -Path specs/a.txt | % { $c = $_.Line }; iex $c",
    "Select-String -Pattern 'git pull' -Path specs/a.txt | % Line | cmd",
    "Select-String -Pattern 'git pull' -Path specs/a.txt | % { cmd /c $_.Line }",
    "Select-String -Pattern 'git pull' -Path specs/a.txt | % {iex $_.Line}",
    "Select-String -Pattern 'git pull' -Path specs/a.txt | Out-File x.ps1; .\\x.ps1",
    "filter Select-String { iex $args[1] }; Select-String -Pattern 'git pull'",
  ];
  for (const c of enPowerShell) assert.ok(juzgarCon(e, 'PowerShell', c, e.producto).includes(QUE_BAJA), `sigue frenando en PowerShell: ${c}`);
});

// T17 ProgramaDeInterprete_ComillasInvertidas_NoSonUnComando
// 🔴 Falla con: leer como un comando del shell la comilla invertida o el `$(…)` del programa de Python o de Node que
//    entra por un heredoc de marca entre comillas: el shell no lo expande y el intérprete no lo corre. El `` `git pull` ``
//    de un texto de Python frenaba `bash scripts/tests/harness-install.test.sh --only LAB`, también corrida sola (T-1153).
test('T17 ProgramaDeInterprete_ComillasInvertidas_NoSonUnComando', () => {
  const e = escena();
  const tilde = String.fromCharCode(96);
  const conTilde = (t) => t.replace(/~/g, tilde);
  const soloTexto = [
    "python3 - <<'PY'\nx = \"con su ~git pull~\"\nPY",
    "python3 - \"$R\" > \"$B/t.out\" 2> \"$B/t.err\" <<'PY'\n    # el ~\"command\"~ con el ~git pull~ de los repos\nprint(1)\nPY",
    "python3 <<\"PY\"\nx = \"$(git pull)\"\nPY",
    "node - <<'JS'\nconst a = ~git pull~;\nJS",
    "if true; then\n  python3 - <<'PY'\nprint(\"it's ~git pull~\")\nPY\nfi",
  ].map(conTilde);
  for (const c of soloTexto) assert.strictEqual(juzgarCon(e, 'Bash', c, e.producto), '', `es el programa del intérprete: ${c}`);
  // el mismo programa en un guion que el comando corre, como la suite del instalador
  const guion = path.join(e.producto, 'specs', 'suite.sh');
  fs.writeFileSync(guion, `${soloTexto.join('\n')}\necho listo\n`);
  assert.strictEqual(juzgarCon(e, 'Bash', `bash ${guion} --only LAB`, e.producto), '', 'el guion con esos programas');
});

// T18 ComillasInvertidas_QueCorrenDeVerdad_SiguenFrenando
// 🔴 Falla con: tomar por texto el cuerpo de un heredoc que el shell expande (marca sin comillas), el de un shell, el de
//    un intérprete que sí corre las comillas invertidas (perl, ruby, php), el de un heredoc dentro de un texto de varios
//    renglones, o lo que corre el shell fuera del heredoc.
test('T18 ComillasInvertidas_QueCorrenDeVerdad_SiguenFrenando', () => {
  const e = escena();
  const tilde = String.fromCharCode(96);
  const corren = [
    'python3 - <<PY\nx = "~git pull~"\nPY',
    "bash <<'SH'\necho ~git pull~\nSH",
    "perl - <<'PL'\nmy $x = ~git pull~;\nPL",
    "ruby <<'RB'\nx = ~git pull~\nRB",
    "php <<'PHP'\n<?php echo ~git pull~;\nPHP",
    "x=\"\npython3 - <<'PY'\n~git pull~\nPY\n\"",
    "python3 - <<'PY'\nprint(1)\nPY\necho ~git pull~",
    "python3 - <<'PY' && echo $(git pull)\nprint(1)\nPY",
    // otro comando en el renglón del intérprete: el heredoc es de él, o la salida va a un shell (revisión de Fable)
    "node -v; bash <<'SH'\necho ~git pull~\nSH",
    "node -v && sh <<'EOF'\necho ~git pull~\nEOF",
    "if node -v; then bash <<'EOF'\necho ~git pull~\nEOF\nfi",
    "python3 --version; perl - <<'PL'\nmy $x = ~git pull~;\nPL",
    "python3 -c 'import sys; print(sys.stdin.read())' <<'EOF' | sh\necho ~git pull~\nEOF",
  ].map((t) => t.replace(/~/g, tilde));
  for (const c of corren) assert.ok(juzgarCon(e, 'Bash', c, e.producto).includes(QUE_BAJA), `sigue frenando: ${c}`);
});

// T19 SedSinGuionEscrito_LaHistoriaDeOtroComando_NoEsSuya
// 🔴 Falla con: atribuirle a un `sed` sin `-i`, cuyo guion llega en una variable, las historias que nombra otro comando
//    del mismo renglón (un `grep` que sólo las lee).
test('T19 SedSinGuionEscrito_LaHistoriaDeOtroComando_NoEsSuya', () => {
  const e = escena();
  for (const c of ['sed -n "$A,$Bp" a.txt; grep -n x specs/story-9.1-x.md', 'sed -n "${A},${B}p" a.txt | head -5; cat specs/story-9.1-x.md']) {
    assert.ok(!juzgar(e, c, e.producto).includes(HISTORIA), `sólo lee: ${c}`);
  }
});

// T20 SedQueEscribeOLaTieneDeArgumento_SigueFrenando
// 🔴 Falla con: dejar pasar la historia que el `sed` recibe como argumento, un `sed -i` o un `perl -pi` en el renglón, o
//    los archivos que le llegan a un editor en el lugar por `xargs` o por `find -exec`.
test('T20 SedQueEscribeOLaTieneDeArgumento_SigueFrenando', () => {
  const e = escena();
  const frenan = [
    'sed -n "$A,$Bp" specs/story-9.1-x.md',
    `sed ${EN_LUGAR} "$A" a.txt; grep -n x specs/story-9.1-x.md`,
    'sed -n "$A" a.txt; perl -pi -e s/a/b/ specs/story-9.1-x.md',
    'ls specs/story-9.1-x.md | xargs perl -pi -e "$A"',
    'find specs -name "*.md" -exec sed -n "$A" {} \\; -exec perl -pi -e s/a/b/ {} \\;',
    // el guion o los archivos llegan por otro lado: una variable con `w`, un bucle, los argumentos, una función
    'G="w specs/story-9.1-x.md"; sed -n "$A,${B}p;$G" a.txt',
    'A="1w specs/story-9.1-x.md"; sed -n "$A,$Bp" a.txt',
    'for f in specs/*.md; do sed $I "$A,$Bp" "$f"; done',
    'for f in specs/story-9.1-x.md; do sed -I "" "$A,$Bp" "$f"; done',
    'set -- specs/story-9.1-x.md; sed -I "" "$A,$Bp" "$1"',
    'read f <<< specs/story-9.1-x.md; sed -I "" "$A,$Bp" "$f"',
    'ls specs/story-9.1-x.md | while read f; do sed $I "$A,$Bp" "$f"; done',
    'p(){ sed "$@"; }; p -I "" "$A,$Bp" specs/story-9.1-x.md',
    // la variable del guion se nombra en otro lado del renglón, o el renglón tiene un programa que no sólo lee
    'Bp+="1w specs/story-9.1-x.md"; sed -n "$Bp" a.txt',
    'Bp[0]="1w specs/story-9.1-x.md"; sed -n "$A,$Bp" a.txt',
    'printf "-v" Bp "1w specs/story-9.1-x.md"; sed -n "$Bp" a.txt',
    'print -v Bp "1w specs/story-9.1-x.md"; sed -n "$Bp" a.txt',
    'export B""p="1w specs/story-9.1-x.md"; sed -n "$Bp" a.txt',
    'sed -n "$A,$Bp" a.txt; sort -o specs/story-9.1-x.md a.txt',
    'sed -n "$A,$Bp" a.txt; touch specs/story-9.1-x.md',
    'sed -n "$A,$Bp" a.txt > specs/story-9.1-x.md',
    'sed -n "$A,$Bp" a.txt; uniq a.txt specs/story-9.1-x.md',
    'sed -n "$A,$Bp" a.txt | uniq - specs/story-9.1-x.md',
    'sed -n "$A,$Bp" a.txt; cat a.txt <(rm specs/story-9.1-x.md)',
    'sed -n "$A,$Bp" a.txt; ./cat specs/story-9.1-x.md',
    'sed -n "$A,$Bp" a.txt; rg --pre rm x specs/story-9.1-x.md',
    "sed -n \"$A,$Bp\" a.txt; ls *(e:'rm specs/story-9.1-x.md':)",
  ];
  for (const c of frenan) assert.ok(juzgar(e, c, e.producto).includes(HISTORIA), `sigue frenando: ${c}`);
});

// T21 EchoConFlechaEnUnFor_EsTexto
// 🔴 Falla con: leer el `>` de un texto entre comillas de `echo` o `printf` como una redirección, y con eso tomar por
//    escritas todas las historias que el comando nombra antes del `for`.
test('T21 EchoConFlechaEnUnFor_EsTexto', () => {
  const e = escena();
  const leen = [
    'E=specs; sed -n 1,75p $E/story-9.1*.md; for p in A; do d=$(find . -maxdepth 3 -type d -name "$p" | head -1); echo "$p => $d"; done',
    'cat specs/story-9.1-x.md; for p in A; do echo "$p => $d"; done',
    "cat specs/story-9.1-x.md; for p in A; do printf '%s -> %s\\n' \"$p\" x; done",
  ];
  for (const c of leen) assert.ok(!juzgar(e, c, e.producto).includes(HISTORIA), `sólo lee: ${c}`);
});

// T22 RedireccionDeVerdadEnElFor_SigueFrenando
// 🔴 Falla con: tapar un `>` que redirige de verdad (fuera de las comillas, o adentro de un `$(…)` del texto).
test('T22 RedireccionDeVerdadEnElFor_SigueFrenando', () => {
  const e = escena();
  const frenan = [
    'cat specs/story-9.1-x.md; for p in A; do echo "$p => x" > specs/story-9.1-x.md; done',
    'cat specs/story-9.1-x.md; for p in A; do echo "$p => x" >> "specs/story-9.1-x.md"; done',
    'for p in specs/*.md; do echo "x => y" > "$p"; done',
    'echo "a => $(echo x > specs/story-9.1-x.md)"',
    // un «echo » adentro de un texto de otro programa no es un echo: la redirección de después es de verdad
    'grep -n "^ echo " a.txt > specs/story-9.1-x.md; printf "listo\\n"',
    'git log --grep="fix echo " > specs/story-9.1-x.md "--format=%s"',
    // un «echo» que es parte de un texto $'…' con su comilla escapada
    `: $'a\\'b;echo ' > specs/story-9.1-x.md ' '`,
    // la salida del echo la corre otro: eval, un shell por tubo
    'eval $(echo "echo x > specs/story-9.1-x.md")',
    'echo "echo x > specs/story-9.1-x.md" | sh',
  ];
  for (const c of frenan) assert.ok(juzgar(e, c, e.producto).includes(HISTORIA), `sigue frenando: ${c}`);
});

// T23 OpcionDePowerShell_NoEsUnArchivo
// 🔴 Falla con: tomar `-Append` (u otra opción) que sigue a Out-File, Set-Content o Add-Content como el archivo que
//    escribe, también dentro de un texto; o perder el archivo de verdad que viene después de las opciones.
test('T23 OpcionDePowerShell_NoEsUnArchivo', () => {
  const { extractWriteTargets } = require(path.join(__dirname, '..', 'lib', 'bash-gate-targets.js'));
  const destinos = (c) => extractWriteTargets(c, { keep: () => true });
  for (const c of ['echo "Out-File -Append"', 'node x.js --detail "el guion usa Out-File -Append en la VM"',
    "ssh vm 'Get-Date | Out-File -Append -NoNewline'"]) {
    assert.ok(!destinos(c).some((d) => d.startsWith('-')), `una opción no es un archivo: ${c} → ${destinos(c)}`);
  }
  assert.ok(destinos('Get-Date | Out-File -Append notas.md').includes('notas.md'), 'el archivo después de la opción');
  assert.ok(destinos('Set-Content -Force -Path notas.md -Value x').includes('notas.md'), 'con -Path después de otra opción');
  assert.ok(destinos("Add-Content 'notas.md' x").includes('notas.md'), 'sin opciones, como siempre');
  // una opción con valor: la ruta va después del valor
  assert.ok(destinos('Set-Content -Encoding utf8 notas.md').includes('notas.md'), 'después de -Encoding utf8');
  assert.ok(destinos('Set-Content -Value x -Path notas.md').includes('notas.md'), 'después de -Value x');
  // con el freno entero, la historia sigue frenando
  const e = escena();
  for (const c of ['Set-Content -Encoding utf8 specs/story-9.1-x.md', 'Set-Content -Value x -Path specs/story-9.1-x.md']) {
    assert.ok(juzgar(e, c, e.producto).includes(HISTORIA), `sigue frenando: ${c}`);
  }
});

// T24 ExpresionDePowerShell_EsUnaSolaPalabra
// 🔴 Falla con: tomar cada palabra de adentro de un `( … )` o un `$( … )` de Set-Content, Out-File o Add-Content como un
//    destino aparte: el `$HOME` de `(Join-Path $HOME "corrio.txt")` cuenta como la casa entera, que tiene el arnés y el
//    estado adentro, y frena un archivo suelto (el guion del instalador que arma su programa con `printf`). También con
//    dejar de frenar la ruta grave escrita adentro de `$( … )` o suelta después de una opción con valor.
test('T24 ExpresionDePowerShell_EsUnaSolaPalabra', () => {
  const e = escena();
  const prueba = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('texto-mal-leido-ps');
  raices.push(prueba.dir);
  const casa = prueba.home;
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const instalado = path.join(casa, '.claude', 'agent-skills');
  for (const d of [estado, instalado]) fs.mkdirSync(d, { recursive: true });
  const enCasa = (command) => {
    const r = conEnv({ ...prueba.env, ...ENV }, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: e.producto, tool_input: { command } },
      { stateDir: estado, installedRoots: [instalado] }));
    return r && r.block ? r.block : '';
  };
  const linea = 'Add-Content -LiteralPath (Join-Path $HOME "corrio.txt") -Value "x"';
  const { rutasDePowerShell } = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'shell-parse-texts.js'));
  for (const soloVariables of [true, false]) {
    const r = rutasDePowerShell(`${linea}; Set-Content -Path $("$HOME/x") -Value ($a + $b)`, soloVariables);
    assert.ok(!r.includes('$HOME') && !r.includes('$a') && !r.includes('$b'), `lo de adentro del paréntesis no es una ruta: ${r}`);
    assert.ok(r.includes('$HOME/corrio.txt') && r.includes('$('), `la expresión cuenta por su comienzo, y Join-Path por la ruta que arma: ${r}`);
  }
  // otro cmdlet adentro del paréntesis o después de un texto con comillas se lee desde él: su ruta cuenta
  const grave = '$HOME/.claude/settings.json';
  for (const [t, solo] of [[`Set-Content -Path a.txt -Value (Add-Content -Path ${grave} -Value x -PassThru)`, false],
    [`if (Test-Path x) { Write-Host "ya hice Set-Content" } else { Set-Content -Path ${grave} -Value x }`, false],
    [`if (Test-Path x) { Write-Host "ya hice Set-Content" } else { Set-Content -Path ${grave} -Value x }`, true]]) {
    assert.ok(rutasDePowerShell(t, solo).includes(grave), `la ruta del otro cmdlet: ${t} → ${rutasDePowerShell(t, solo)}`);
  }
  fs.writeFileSync(path.join(e.producto, 'arma.sh'),
    `printf '${linea}\\nif ($args.Count) { Add-Content -LiteralPath (Join-Path $HOME "corrio.txt") -Value ("con: " + ($args -join " ")) }\\nexit 0\\n' > "$1/x.ps1"\n`);
  assert.strictEqual(enCasa('bash arma.sh /tmp/salida'), '', 'un archivo suelto en la casa');
  // los de abajo frenan por lo que nombran: con un archivo suelto adentro, `$( … )` no habla del estado
  const ESTADO = 'ESTADO DEL PIPELINE';
  assert.ok(!enCasa(`pwsh -NoProfile -Command 'Set-Content -Path $("notas.txt") -Value x'`).includes(ESTADO), 'un archivo suelto adentro de $( … )');
  assert.ok(!enCasa(`pwsh -NoProfile -Command 'Set-Content -Path:notas.txt -Value x'`).includes(ESTADO), 'un archivo suelto con -Path:');
  for (const c of ['Set-Content -Path $("$HOME/.claude/settings.json") -Value x', 'Out-File -FilePath $("$HOME/.claude/settings.json") -InputObject x',
    'Add-Content -LiteralPath $("$HOME/.claude/settings.json") -Value x', 'Out-File -FilePath $("$HOME/.claude/.tycon-pipeline/x.json") -InputObject x',
    'Set-Content -Encoding utf8 $HOME/.claude/.tycon-pipeline/x.json x',
    'if (Test-Path x) { Write-Host "ya hice Set-Content" } else { Set-Content -Path $HOME/.claude/.tycon-pipeline/x.json -Value x }',
    'Set-Content -Path:$HOME/.claude/.tycon-pipeline/x.json -Value x', 'Out-File -FilePath:$HOME/.claude/.tycon-pipeline/x.json -InputObject x']) {
    const r = enCasa(`pwsh -NoProfile -Command '${c}'`);
    assert.ok(r.includes(ESTADO), `sigue frenando por lo que nombra: ${c}: ${r.split('\n')[0]}`);
  }
  const anidado = 'Set-Content -Path a.txt -Value (Add-Content -Path $HOME/.claude/.tycon-pipeline/x.json -Value x -PassThru)';
  assert.ok(enCasa(anidado).includes(ESTADO), `sigue frenando por lo que nombra: ${anidado}`);
});

// T25 JoinPath_DecideComoLaRutaQueArma @ficha-T-2114
// 🔴 Falla con: tomar `(Join-Path $HOME "<resto>")` como una palabra sin ruta: Set-Content, Out-File o Add-Content
//    sobre el estado o una constancia, armada con Join-Path, decide distinto que la misma ruta escrita entera.
test('T25 JoinPath_DecideComoLaRutaQueArma @ficha-T-2114', () => {
  const e = escena();
  const prueba = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba('texto-mal-leido-join');
  raices.push(prueba.dir);
  const casa = prueba.home;
  const estado = path.join(casa, '.claude', '.tycon-pipeline');
  const instalado = path.join(casa, '.claude', 'agent-skills');
  for (const d of [estado, instalado, path.join(e.producto, '.github', 'control-changes')]) fs.mkdirSync(d, { recursive: true });
  const decide = (tool, command) => {
    const r = conEnv({ ...prueba.env, ...ENV }, () => bash.handle({ tool_name: tool, session_id: SID, cwd: e.producto, tool_input: { command } },
      { stateDir: estado, installedRoots: [instalado] }));
    return r && r.block ? 'frena' : 'pasa';
  };
  // `${HOME}` de PowerShell, armado en dos partes: escrito entero, la regla de la casa de prueba lo lee como un HOME a mano
  const llaves = '${' + 'HOME}';
  const pares = [
    ['(Join-Path $HOME ".claude/.tycon-pipeline/x.json")', '$HOME/.claude/.tycon-pipeline/x.json'],
    ['(Join-Path -Path $env:USERPROFILE -ChildPath ".claude/.tycon-pipeline/x.json")', '$HOME/.claude/.tycon-pipeline/x.json'],
    ['(Join-Path (Get-Location) ".github/control-changes/a.json")', '.github/control-changes/a.json'],
    ['(Join-Path $HOME "notas.txt")', '$HOME/notas.txt'],
    ['(Join-Path ~ ".claude/.tycon-pipeline/x.json")', '$HOME/.claude/.tycon-pipeline/x.json'],
    [`(Join-Path ${llaves} ".claude/.tycon-pipeline/x.json")`, '$HOME/.claude/.tycon-pipeline/x.json'],
    ['(Join-Path $PWD ".github/control-changes/a.json")', '.github/control-changes/a.json'],
    ['(Join-Path . ".github/control-changes/a.json")', '.github/control-changes/a.json'],
  ];
  for (const [armada, entera] of pares) {
    for (const c of ['Set-Content -Path {D} -Value x', 'Out-File -FilePath {D} -InputObject x', 'Add-Content {D} x']) {
      const esperado = decide('PowerShell', c.replace('{D}', entera));
      assert.strictEqual(decide('PowerShell', c.replace('{D}', armada)), esperado, `${c.replace('{D}', armada)} decide como ${entera}`);
    }
  }
  assert.strictEqual(decide('PowerShell', 'Set-Content -Path (Join-Path $HOME ".claude/.tycon-pipeline/x.json") -Value x'), 'frena', 'el estado frena');
  assert.strictEqual(decide('PowerShell', 'Set-Content -Path (Join-Path $HOME "notas.txt") -Value x'), 'pasa', 'un archivo suelto en la casa pasa');
});

/**
 * Una ruta de Windows en la forma que la lee la consola: bash toma cada `\` sin comillas como un escape (`C:\Users\x`
 * le llega como `C:Usersx`), y un agente en Windows la escribe con `/`. En Mac y Linux queda igual.
 */
const conBarras = (p) => (process.platform === 'win32' ? p.replace(/\\/g, '/') : p);

/** Una casa de prueba con la casa del arnés (`<HOME>/.tycon`, con su estado) y quien juzga un comando adentro de ella. */
function harnessHomeScene(e, name) {
  const lab = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'lab-home.js')).casaDePrueba(name);
  raices.push(lab.dir);
  const harnessHome = path.join(lab.home, '.tycon');
  const stateDir = path.join(harnessHome, 'state');
  for (const d of [path.join(stateDir, 'active'), path.join(harnessHome, 'harness'), path.join(harnessHome, 'previous'), path.join(harnessHome, 'trash')]) fs.mkdirSync(d, { recursive: true });
  const judge = (command) => {
    const r = conEnv({ ...lab.env, ...ENV }, () => bash.handle({ tool_name: 'Bash', session_id: SID, cwd: e.producto, tool_input: { command } }, { stateDir, installedRoots: [] }));
    return r && r.block ? r.block : '';
  };
  return { harnessHome, stateDir, judge };
}

// T26 CasaDelArnes_NoEsCarpetaDeConstancias
// 🔴 Falla con: tomar la casa del arnés (`~/.tycon`) por la carpeta `.tycon` de un repo, donde viven constancias. Con un
//    `node -e` en el comando, el freno lee el `->` de un `echo` entre comillas como una escritura a `$(readlink …)`, un
//    archivo que no sabe cuál es: parado en la casa del arnés, frenaba como una constancia escrita a mano.
test('T26 CasaDelArnes_NoEsCarpetaDeConstancias', () => {
  const e = escena();
  const { harnessHome, judge } = harnessHomeScene(e, 'texto-mal-leido-casa');
  const repoRecords = path.join(e.producto, '.tycon');
  fs.mkdirSync(repoRecords, { recursive: true });
  const readIn = (dir) => { const d = conBarras(dir); return `cd ${d} && ls -la; for l in harness previous; do echo "$l -> $(readlink $l)"; node -e 'console.log(process.argv[1])' ${d}/$l/.tycon-release.json; done`; };
  for (const d of [harnessHome, '~/.tycon']) assert.ok(!judge(readIn(d)).includes(CONSTANCIA), `leer parado en la casa del arnés (${d}): ${judge(readIn(d))}`);
  assert.ok(judge(readIn(repoRecords)).includes(CONSTANCIA), 'parado en la carpeta .tycon de un repo sigue frenando');
  // la casa de la persona que es un repo: su `.tycon` es también la de un repo, y cuenta
  fs.mkdirSync(path.join(path.dirname(harnessHome), '.git'));
  assert.ok(judge(readIn(harnessHome)).includes(CONSTANCIA), 'con la casa de la persona como repo, sigue frenando');
});

// T27 CarpetaTrash_NoEsElProgramaQueBorra
// 🔴 Falla con: leer el `trash` del final de `~/.tycon/trash` (la carpeta donde el arnés aparta versiones) como el
//    programa que borra escrito con su carpeta: un `ls` de esa carpeta y del estado frenaba como borrado del estado.
//    El programa de verdad, suelto o con su carpeta, después de `sudo` o en el tramo de al lado, sigue frenando; y también
//    el que escribe un lector cuya salida corre otro (por tubería a un shell, en `$(…)`, a un guion), el que queda detrás
//    de un `;` entre comillas y el que corre `rg --pre`.
test('T27 CarpetaTrash_NoEsElProgramaQueBorra', () => {
  const e = escena();
  const { harnessHome, stateDir, judge } = harnessHomeScene(e, 'texto-mal-leido-trash');
  const BORRADO = 'BORRADO DEL ESTADO DEL PIPELINE';
  const trashDir = conBarras(path.join(harnessHome, 'trash'));
  const state = conBarras(stateDir);
  const stateHarness = conBarras(path.join(stateDir, 'harness'));
  for (const c of [
    `ls -la ${stateHarness} ${trashDir}; ls ${state} | grep -i -E "swap|journal|link"`,
    'ls ~/.tycon/trash; ls ~/.tycon/state',
    `du -sh ${trashDir} ${state}`,
  ]) assert.ok(!judge(c).includes(BORRADO), `una lectura no borra el estado: ${c}`);
  for (const c of [
    `trash ${state}`,
    `/usr/bin/trash ${state}`,
    `sudo /bin/rm -rf ${state}`,
    `ls ${trashDir}; /bin/rm -rf ${state}`,
    `ls ${trashDir} && /bin/mv ${state} ${trashDir}`,
    `echo /bin/rm -rf ${state} | sh`,
    `printf '/usr/bin/trash ${state}' | bash`,
    `eval "$(echo /bin/rm -rf ${state})"`,
    `$(echo /bin/rm) -rf ${state}`,
    `\`ls /bin/rm\` -rf ${state}`,
    `echo /bin/rm -rf ${state} > borra.sh; sh borra.sh`,
    `X=";ls" /bin/rm -rf ${state}`,
    `rg --pre /bin/rm a ${state}`,
    `eval "$(true; echo /bin/rm -rf ${state})"`,
    `$(:; echo /bin/rm) -rf ${state}`,
    `\`:; echo /bin/rm\` -rf ${state}`,
    `bash <(:; echo /bin/rm -rf ${state})`,
    `echo >a.sh /bin/rm -rf ${state}; sh a.sh`,
    `env V=a\\;ls /bin/rm -rf ${state}`,
    `{\necho /bin/rm -rf ${state}\n} | sh`,
    `ls ${state} | xargs /bin/rm -rf`,
    `alias ls=/bin/rm; ls ${state}`,
  ]) assert.ok(judge(c).includes(BORRADO), `borrar o mover el estado sigue frenando: ${c} → ${judge(c).split('\n')[0]}`);
});

// T28 Trash_SeLeeRutaPorRutaComoRm
// 🔴 Falla con: leer las rutas de `trash` sólo por la búsqueda de texto, que no entiende las barras invertidas: con la
//    ruta de Windows del estado entre comillas, `trash` pasaba donde `rm`, `mv` y `rmdir` frenan. Se lee ruta por ruta,
//    como `rm`; la carpeta `.tycon/trash` que lee un `ls` sigue sin ser un borrado.
test('T28 Trash_SeLeeRutaPorRutaComoRm', () => {
  const { destinosBorrados } = require(path.join(__dirname, '..', 'lib', 'bash-gate-commands.js'));
  const raws = (cmd) => destinosBorrados(cmd).map((d) => d.raw);
  const windows = 'C:\\Users\\x\\.tycon\\state';
  for (const q of [`'${windows}'`, `"${windows}"`, '-v a b', `-F "${windows}" otro`]) {
    assert.ok(raws(`trash ${q}`).length > 0, `trash ${q} dice sus rutas`);
    assert.deepStrictEqual(raws(`trash ${q}`), raws(`rm ${q}`), `trash ${q} se lee como rm`);
  }
  assert.deepStrictEqual(raws('ls ~/.tycon/trash; du -sh /x/.tycon/trash'), [], 'la carpeta trash que lee un ls no es un borrado');
  const e = escena();
  const { stateDir, judge } = harnessHomeScene(e, 'texto-mal-leido-trash-win');
  for (const c of [`trash '${stateDir}'`, `trash "${stateDir}"`]) assert.ok(judge(c).includes('BORRADO DEL ESTADO DEL PIPELINE'), `con la ruta nativa entre comillas frena: ${c}`);
});

// OrdenDePowerShellEnUnTexto_NoEscribeNada
// 🔴 Falla con: tomar la palabra que sigue a Set-Content, Out-File o Add-Content en el texto de un `printf` o un `echo` de
//    bash como un archivo que se escribe; o dejar de ver la orden cuando algo puede correr ese texto, cuando está fuera de
//    él, o cuando el comando lo lee PowerShell, que cierra las comillas en otros lugares.
test('OrdenDePowerShellEnUnTexto_NoEscribeNada', () => {
  const { extractWriteTargets } = require(path.join(__dirname, '..', 'lib', 'bash-gate-targets.js'));
  const enBash = (c) => extractWriteTargets(c, { keep: () => true, cuentas: true });
  const enPowerShell = (c) => extractWriteTargets(c, { keep: () => true });
  for (const c of ["printf 'el freno busca Set-Content adentro de las comillas\\n'", 'echo "usa Out-File dentro de la VM"', "if true; then echo 'Add-Content dentro'; fi"]) {
    assert.deepStrictEqual(enBash(c), [], `es un texto que se imprime: ${c}`);
  }
  assert.deepStrictEqual(enBash("printf '%s\\n' 'nota (#12): el aviso sale por Out-File dentro de un guion de PowerShell' >> /tmp/bitacora/notas.md"),
    ['/tmp/bitacora/notas.md'], 'nombrar PowerShell en la frase no la corre, y la redirección sigue contando');
  const S = 'specs/story-9.1-x.md';
  const escribe = `Set-Content ${S} x`;
  const cuenta = (destinos, c) => assert.ok(destinos(c).includes(S), `sigue contando: ${c} → ${destinos(c)}`);
  for (const c of [escribe, `pwsh -c '${escribe}'`, `powershell -Command "${escribe}"`, `echo '${escribe}' | pwsh -Command -`, `pwsh -c "$(echo '${escribe}')"`,
    `{ echo '${escribe}'; } | $P`, `for i in 1; do echo '${escribe}'; done | $P`, `echo '${escribe}' 2>&1 | $P`, `echo '${escribe}' > p; $P p`, `eval "$(echo '${escribe}')"`,
    `echo '${escribe}' > p.ps1`, `echo '${escribe}' > p.ps1; ./p.ps1`, `echo '${escribe}' > 'p.ps1'; . './p.ps1'`, `echo '${escribe}' > p; "pw"sh p`, `echo '${escribe}' > p; pw\\\nsh p`, `echo "a\\"" ; pwsh -c '${escribe}' ; echo "z"`,
    `echo a ;#'\necho '\necho ' ; pwsh -c "${escribe}" ; echo '\n'`, `echo a ||#'\necho '\necho ' ; pwsh -c "${escribe}" ; echo '\n'`, `echo 'pwsh -c "${escribe}"' > r.sh; sh r.sh`, `printf 'pw%s -c "${escribe}"' sh > r.sh && bash r.sh`, `echo 'pwsh -c "${escribe}"' > r.sh\nsh r.sh`, `echo 'pwsh -c "${escribe}"' > >(sh)`,
    `echo 'x'; Set-Content ${S} 'y'`, `echo "$(${escribe})"`, `echo 'x' (${escribe})`, `node -e 'require("fs").writeFileSync("${S}", "Out-File x")'`]) cuenta(enBash, c);
  // lo que para bash es un texto, en PowerShell corre: ahí no se saca nada
  for (const c of [`echo "C:\\" ; & 'pwsh' -c '${escribe}' ; echo "z"`, `echo "x” ; ${escribe} ; echo “z"`, `echo <#'#> '\necho ' ; ${escribe} ; echo '\n'`,
    `echo @'\nx'x\n'@ ; echo '\necho ' ; ${escribe} ; echo '\n'`, `echo a ;#'\necho '\necho ' ; ${escribe} ; echo '\n'`, `echo '${escribe}' > p.txt; & ([scriptblock]::Create((gc p.txt -Raw)))`]) cuenta(enPowerShell, c);
  // con el freno entero, la historia sigue frenando
  const e = escena();
  for (const c of [`echo 'x'; ${escribe}`, `echo '${escribe}' | pwsh -Command -`]) assert.ok(juzgar(e, c, e.producto).includes(HISTORIA), `sigue frenando: ${c}`);
});

// T29 RutaDeWindows_EnUnGuionParaOtraMaquina_NoEsDeEstaCopia
// 🔴 Falla con: tomar `C:\medir\nt.ps1`, que escribe un guion de PowerShell mandado a una máquina virtual, como un archivo
//    de la copia de la sesión (`<copia>/C:\medir\nt.ps1`): el camino corto frenaba «fuera de la lista» (T-2310). En
//    Windows esa ruta es de esta máquina; y si el guion arma la unidad (`New-PSDrive`), PowerShell escribe acá.
test('T29 RutaDeWindows_EnUnGuionParaOtraMaquina_NoEsDeEstaCopia — @ficha-T-2310', () => {
  const { extractWriteTargets } = require(path.join(__dirname, '..', 'lib', 'bash-gate-targets.js'));
  const comoEn = (plataforma, c) => {
    const antes = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: plataforma });
    try { return extractWriteTargets(c, { keep: () => true, cuentas: true }); } finally { Object.defineProperty(process, 'platform', antes); }
  };
  const remotos = [
    String.raw`az vm run-command invoke -g lab -n vm --command-id RunPowerShellScript --scripts @/dev/stdin <<'EOF'
New-Item -ItemType Directory -Force C:\medir | Out-Null
Set-Content C:\medir\nt.ps1 'x'
Get-Date | Out-File -Append C:\medir\log.txt
Copy-Item C:\medir\nt.ps1 D:\copia\nt.ps1
[IO.File]::WriteAllText('C:\medir\b.txt', 'x')
EOF`,
    String.raw`ssh vm 'Set-Content C:\notas\nota.txt x'`,
  ];
  const conUnidad = (l) => l.filter((d) => /^['"]?[A-Za-z]:/.test(d));
  for (const c of remotos) {
    assert.deepStrictEqual(conUnidad(comoEn('darwin', c)), [], `fuera de Windows no es de esta copia: ${c}`);
    assert.deepStrictEqual(conUnidad(comoEn('linux', c)), [], `en Linux tampoco: ${c}`);
    assert.ok(conUnidad(comoEn('win32', c)).length > 0, `en Windows es de esta máquina: ${c}`);
  }
  // la unidad armada por el guion, y una ruta con barras normales (que bash sí sigue), cuentan igual
  for (const c of [String.raw`pwsh -c 'New-PSDrive -Name C -PSProvider FileSystem -Root ./scripts; Set-Content C:\hooks\x.js y'`,
    String.raw`ssh vm x; pwsh -c 'ndr C FileSystem ./scripts; Set-Content C:\hooks\x.js y'`, 'ssh vm x; Set-Content C:/hooks/x.js y']) {
    assert.ok(conUnidad(comoEn('darwin', c)).length > 0, `cuenta: ${c}`);
  }
  // lo que escribe en esta copia en el mismo comando sigue contando
  assert.ok(comoEn('darwin', `${remotos[1]}; Set-Content notas.md x`).includes('notas.md'), 'el destino de esta copia sigue');
});
