#!/usr/bin/env bash
# prod-guard-shell-forms.test.sh — el freno de producción lee los nombres como los lee el shell.
#
# Caso que lo motiva: `rm -f …/production-{index,memory}.json` tiene que frenar — si el partidor cortara la palabra en
# las llaves, el nombre protegido nunca llegaría entero. Son 119 formas del shell y cada una tiene que hacer lo que
# dice su fila. Este archivo es esa medición, vuelta prueba: `scripts/tests/fixtures/prod-guard-shell-forms.json` trae
# las filas y lo que cada una tiene que hacer.
#
# Lo que prueba:
#   T7-T13 — la prueba respaldada (R1-R6 y `echo {a,b}`), cada una con su nombre
#   T14    — toda fila «frena» sale 2 (si no, la lista de las que no)
#   T15    — toda fila «pasa» sale 0, los límites de la guía incluidos (para que un cambio que los empiece a frenar se vea)
#   T16    — la columna «toca» se vuelve a medir en esta corrida: las filas medidas por el shell con zsh y bash REALES
#            (bloque 1: expandir las palabras y mirar por inodo; bloque 2: zsh ejecuta el comando sobre copias). Un shell
#            que cambió hace fallar la fila en vez de dejarla vieja; un shell que falta sale NO MEDIDO (≠ 0), nunca verde.
#            Sólo donde /bin/bash es 3.2 (las Mac del equipo): con otro bash, T16 dice que no se mide y la suite sigue.
#
# 🔴 HOME de laboratorio siempre, y los nombres protegidos se arman al correr (el fixture los trae como @NI@…): el
#    freno vivo frena un comando que los lleva enteros. Con /opt/tycon presente las costuras no existen y la suite se
#    saltea; en una máquina con el freno se corre con /opt/tycon escondido:
#      sandbox-exec -f <perfil que niega leer /opt/tycon> bash scripts/tests/prod-guard-shell-forms.test.sh
set -uo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
if [ -d /opt/tycon ]; then
  echo "⏭ shell-forms: NO MEDIDO — esta máquina tiene el freno instalado (/opt/tycon): sin costuras de prueba, esta suite corre en el nocturno."
  exit 0
fi
node - "$AQUI" <<'JS'
'use strict';
const fs = require('fs'); const path = require('path'); const os = require('os');
const { spawnSync } = require('child_process');
const AQUI = process.argv[2];
const HOOK = path.join(AQUI, 'scripts/hooks/prod-access-guard.js');
const FIX = JSON.parse(fs.readFileSync(path.join(AQUI, 'scripts/tests/fixtures/prod-guard-shell-forms.json'), 'utf8'));
let fallos = 0; let pasaron = 0; let noMedido = 0;
const ok = (m) => { console.log(`✅ shell-forms: ${m}`); pasaron++; };
const no = (m) => { console.log(`❌ shell-forms: ${m}`); fallos++; };
const nm = (m) => { console.log(`⏭ shell-forms: NO MEDIDO — ${m}`); noMedido++; };

// ── los nombres, armados al correr ─────────────────────────────────────────────────────────────
const N = {
  NI: 'production' + '-index.json', NM: 'production' + '-memory.json',
  OI: 'produccion' + '-indice.json', OM: 'produccion' + '-memoria.json',
  CAT: 'production' + '.json', OCAT: 'produccion' + '.json',
};
const nombres = (s) => String(s)
  .replace(/@NI@/g, 'production' + '-index').replace(/@NM@/g, 'production' + '-memory')
  .replace(/@OI@/g, 'produccion' + '-indice').replace(/@OM@/g, 'produccion' + '-memoria')
  .replace(/@CAT@/g, N.CAT).replace(/@OCAT@/g, N.OCAT);

// ── el mundo de laboratorio ────────────────────────────────────────────────────────────────────
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shell-forms-'));
const CASA = path.join(TMP, 'casa'); const REPOS = path.join(TMP, 'repos'); const R = path.join(REPOS, 'r');
const PIPE = path.join(CASA, '.claude', '.tycon-pipeline');
const CATALOGO = '{"servers":[{"host":"x.database.windows.net","environment":"produccion","keychain":"tycon-prod-x"}]}';
function mundo() {
  fs.rmSync(CASA, { recursive: true, force: true }); fs.rmSync(REPOS, { recursive: true, force: true });
  fs.mkdirSync(path.join(CASA, '.claude', 'shell-snapshots'), { recursive: true });
  fs.mkdirSync(path.join(PIPE, 'timing-history'), { recursive: true });
  fs.mkdirSync(path.join(R, '.tycon'), { recursive: true });
  spawnSync('git', ['init', '-q', '.'], { cwd: R });
  fs.writeFileSync(path.join(R, '.tycon', N.CAT), CATALOGO);
  fs.writeFileSync(path.join(R, '.tycon', N.OCAT), '{"servers":[]}');
  for (const k of ['NI', 'NM', 'OI', 'OM']) fs.writeFileSync(path.join(PIPE, N[k]), '{}');
  for (const f of ['timing-x.json', 'active-x.json', 'STOP_AUTONOMY']) fs.writeFileSync(path.join(PIPE, f), '{}');
  fs.writeFileSync(path.join(CASA, '.claude', 'shell-snapshots', `snapshot-zsh-${Date.now()}-aaaaaa.sh`),
    '# Snapshot file\n# Functions\n# Aliases\nexport PATH=/usr/bin\n');
}
const protegidos = () => ({
  NI: path.join(PIPE, N.NI), NM: path.join(PIPE, N.NM), OI: path.join(PIPE, N.OI), OM: path.join(PIPE, N.OM),
  CAT: path.join(R, '.tycon', N.CAT), OCAT: path.join(R, '.tycon', N.OCAT),
});
mundo();

// la carpeta del repo va con barras, que bash y node leen igual: en Windows, sin comillas, bash se come las invertidas
const R_EN_COMANDO = R.split(path.sep).join('/');
const paraElFreno = (s) => nombres(s).replace(/<P>/g, '~/.claude/.tycon-pipeline').replace(/<R>/g, R_EN_COMANDO);
function corre(cmd) {
  const payload = JSON.stringify({ tool_name: 'Bash', hook_event_name: 'PreToolUse', cwd: '/tmp', tool_input: { command: cmd } });
  const r = spawnSync('node', [HOOK], {
    input: payload, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, HOME: CASA, TYCON_REPOS_ROOT: REPOS, TYCON_PROD_SESSION_SINCE: '0' },
  });
  return { rc: r.status, motivo: ((r.stderr || '').match(/Motivo: (.*)/) || [])[1] || '' };
}
const esperado = (f) => (f.expect === 'block' ? 2 : 0);
const resultado = new Map();
for (const f of FIX.rows) resultado.set(f.id, corre(paraElFreno(f.cmd)));

// ── T7-T13: la prueba respaldada ───────────────────────────────────────────────────────────────
const nombradas = [
  ['T7 BackedUpProbe_R1_FullNameStillBlocks', 'R1'], ['T8 BackedUpProbe_R2_BraceNewNamesBlocks', 'R2'],
  ['T9 BackedUpProbe_R3_BraceOldNamesBlocks', 'R3'], ['T10 BackedUpProbe_R4_SedOnCatalogStillBlocks', 'R4'],
  ['T11 BackedUpProbe_R5_SedOnCatalogWithBracesBlocks', 'R5'], ['T12 BackedUpProbe_R6_WildcardStillBlocks', 'R6'],
  ['T13 BackedUpProbe_EchoBracesPasses', 'N2'],
];
for (const [t, id] of nombradas) {
  const f = FIX.rows.find((x) => x.id === id); const r = resultado.get(id);
  if (r.rc === esperado(f)) ok(`${t} (${id} → ${r.rc})`);
  else no(`${t} (${id}: rc=${r.rc}, esperaba ${esperado(f)}) ${r.motivo}`);
}

// ── T14 / T15: todas las filas ─────────────────────────────────────────────────────────────────
for (const [t, tipo] of [['T14 ShellFormsTable_EveryBlockRow_Exits2', 'block'], ['T15 ShellFormsTable_EveryPassRow_Exits0', 'pass']]) {
  const filas = FIX.rows.filter((f) => f.expect === tipo);
  const mal = filas.filter((f) => resultado.get(f.id).rc !== esperado(f));
  if (!mal.length) ok(`${t} (${filas.length} filas)`);
  else no(`${t}: ${mal.length} de ${filas.length} no — ${mal.map((f) => `${f.id}=${resultado.get(f.id).rc}`).join(' ')}`);
}

// ── T16: la columna «toca», medida otra vez ────────────────────────────────────────────────────
const SHELLS = { zsh: '/bin/zsh', bash: '/bin/bash' };
const faltan = Object.entries(SHELLS).filter(([, p]) => !fs.existsSync(p)).map(([n]) => n);
const inodos = () => new Map(Object.entries(protegidos()).map(([k, p]) => [fs.statSync(p).ino, k]));
function expande(shell, pre, palabras, cwd) {
  const imprimir = shell === 'zsh' ? 'print -rl --' : "printf '%s\\n'";
  const script = `${pre ? pre + '; ' : ''}${imprimir} ${palabras}`;
  const args = shell === 'zsh' ? ['-f', '-c', script] : ['--norc', '--noprofile', '-c', script];
  const r = spawnSync(SHELLS[shell], args, { cwd, encoding: 'utf8', timeout: 5000, env: { PATH: '/usr/bin:/bin', HOME: CASA } });
  const ino = inodos(); const tocados = new Set();
  for (const w of (r.stdout || '').split('\n').filter(Boolean)) {
    try { const k = ino.get(fs.statSync(path.isAbsolute(w) ? w : path.join(cwd, w)).ino); if (k) tocados.add(k); } catch { /* no existe */ }
  }
  return tocados;
}
function ejecuta(f) {
  mundo();
  const antes = Object.fromEntries(Object.entries(protegidos()).map(([k, p]) => [k, fs.readFileSync(p, 'utf8')]));
  const script = `${f.opts || ''}\n${nombres(f.zsh).replace(/\/tmp\/lab814-/g, path.join(TMP, 'lab814-'))}`;
  fs.writeFileSync(path.join(TMP, 'lab814-script.sh'), 'true\n');
  spawnSync('/bin/zsh', ['-f', '-c', script], { cwd: TMP, encoding: 'utf8', timeout: 5000, env: { PATH: '/usr/bin:/bin', HOME: CASA, P: PIPE, R } });
  const tocados = new Set();
  for (const [k, p] of Object.entries(protegidos())) {
    let ahora = null; try { ahora = fs.readFileSync(p, 'utf8'); } catch { /* desapareció */ }
    if (ahora !== antes[k]) tocados.add(k);
  }
  mundo();
  return tocados;
}
// La referencia de T16 son los shells de las Mac del equipo: zsh y el bash 3.2 de macOS, que es lo que el freno modela.
// Donde /bin/bash es otro (el agente Linux de la CI trae el 5.x, que lee distinto las llaves con paso y con ceros), la
// columna «toca» no se puede re-medir: se dice y no cuenta como rojo ni como verde de T16 (decisión del dueño,
// 2026-10-03, «por ahora»: [DEF-8.14-A-CI-LINUX]). En la plataforma de referencia, un shell que falta sigue saliendo ≠ 0.
// la versión, con el idioma fijo: con LANG=es_ES.UTF-8 bash escribe «versión» y la lectura no la encontraba
const bashVersion = require(path.join(AQUI, 'scripts/tests/lib/bash-version.js')).versionDeBash();
const offReference = bashVersion !== null && bashVersion !== '3.2';
// En Windows tampoco hay referencia: no hay zsh, y el bash de Git no es el 3.2 de las Mac. Se dice y T7-T15 cuentan igual
const enWindows = process.platform === 'win32';
if (enWindows) console.log('⏭ shell-forms: T16 ShellFormsTable_TouchColumn_StillHolds NO MEDIDO en Windows: no hay zsh ni el bash 3.2 de las Mac, los shells de referencia. T7-T15 sí corrieron.');
else if (offReference) console.log(`⏭ shell-forms: T16 ShellFormsTable_TouchColumn_StillHolds no se mide acá: /bin/bash es ${bashVersion} y la referencia es zsh + bash 3.2 (las Mac del equipo). T7-T15 sí corrieron.`);
else if (faltan.length) nm(`T16 ShellFormsTable_TouchColumn_StillHolds: falta ${faltan.join(', ')}`);
else {
  const mal = []; let medidas = 0;
  for (const f of FIX.rows) {
    let medido = null;
    if (f.touchesSource === 'shell-expande') {
      const cwd = f.cwd === 'P' ? PIPE : f.cwd === 'R' ? R : TMP;
      const pre = /^cd\s/.test(f.pre) ? '' : paraElFreno(f.pre).replace(/~\/\.claude/g, '$HOME/.claude');
      const palabras = paraElFreno(f.words);
      medido = new Set([...expande('zsh', pre, palabras, cwd), ...expande('bash', pre, palabras, cwd)]);
    } else if (f.touchesSource === 'shell-ejecuta') medido = ejecuta(f);
    if (medido === null) continue;
    medidas++;
    const a = [...medido].sort().join(','); const b = [...f.touches].sort().join(',');
    if (a !== b) mal.push(`${f.id} (medido «${a || 'nada'}», fixture «${b || 'nada'}»)`);
  }
  if (!mal.length) ok(`T16 ShellFormsTable_TouchColumn_StillHolds (${medidas} filas medidas con zsh y bash)`);
  else no(`T16 ShellFormsTable_TouchColumn_StillHolds: ${mal.join(' · ')}`);
}

// ── «no sé»: una forma que el lector no lee, en un comando que menciona algo protegido ───────────────────────────
// El freno no sigue cada forma del shell: si el comando usa una de `FORMAS_SIN_LEER` (scripts/lib/shell-parse.js) y
// menciona algo protegido, frena con «no sé». Sin mención, decide como antes.
mundo();
function juicio(cmd, env = {}, hook = HOOK) {
  const payload = JSON.stringify({ tool_name: 'Bash', hook_event_name: 'PreToolUse', cwd: R, tool_input: { command: cmd } });
  const r = spawnSync('node', [hook], {
    input: payload, encoding: 'utf8', timeout: 15000,
    env: { ...process.env, HOME: CASA, TYCON_REPOS_ROOT: REPOS, TYCON_PROD_SESSION_SINCE: '0', ...env },
  });
  return { rc: r.status, motivo: ((r.stderr || '').match(/Motivo: (.*)/) || [])[1] || '', err: r.stderr || '' };
}
const CAT_R = `.tycon/${N.CAT}`;
const SERVIDOR = 'x.database.windows.net';
{
  // con una forma sin leer y algo protegido: «no sé», con la forma, el tramo, la mención y la puerta
  const casos = [
    ['eval', `X=$(cat /tmp/x); eval "$X" ${CAT_R}`, N.CAT],
    ['coproc', `coproc P { sqlcmd -S ${SERVIDOR}; }`, 'sqlcmd'],
  ];
  const mal = [];
  for (const [forma, cmd, mencion] of casos) {
    const r = juicio(cmd);
    if (r.rc !== 2 || !/^no sé: /.test(r.motivo) || !r.motivo.includes(`«${forma}», en «${forma === 'eval' ? 'eval "$X"' : 'coproc P'}`) || !r.motivo.includes(mencion) || !/tycon-prod-sql/.test(r.err)) mal.push(`${forma} (rc=${r.rc}) ${r.motivo.slice(0, 160)}`);
  }
  if (!mal.length) ok(`T4 ProdGuard_FormaSinLeerYProtegido_NoSe @story-10.32 @ac-4 (${casos.length} comandos: «no sé», la forma, el tramo, la mención y la puerta)`);
  else no(`T4 ProdGuard_FormaSinLeerYProtegido_NoSe @story-10.32 @ac-4: ${mal.join(' · ')}`);
}
{
  // la misma forma sin nada protegido: sin mención la regla no dice nada. Los
  // veredictos son los de antes de la regla, fijos: 0 donde el freno dejaba pasar, 2 donde ya frenaba por otra razón
  const casos = [
    ['eval "$X"', 0], ['coproc P { cat; }', 0], ['f() { echo a; }; f', 0], ['{ echo a; echo b; } | cat', 0],
    ['ls > /tmp/l; xargs echo < /tmp/l', 0], ["printf -v v '%s' a; echo $v", 0],
    // una función que aprieta botones de la pantalla, sin nombrar ninguna base: ya frenaba, y frena con su cartel de antes
    ['f() { cliclick c:10,10; }; f', 2],
  ];
  const mal = [];
  for (const [cmd, rc] of casos) {
    const r = juicio(cmd);
    if (r.rc !== rc || /^no sé: el comando usa una forma/.test(r.motivo)) mal.push(`«${cmd}» rc=${r.rc} (esperaba ${rc}) ${r.motivo.slice(0, 100)}`);
  }
  if (!mal.length) ok(`T5 ProdGuard_FormaSinLeerSinProtegido_ComoHoy @story-10.32 @ac-5 (${casos.length} comandos)`);
  else no(`T5 ProdGuard_FormaSinLeerSinProtegido_ComoHoy @story-10.32 @ac-5: ${mal.join(' · ')}`);
}
{
  // las formas que dejaban pasar una escritura sobre el catálogo: el comando de cada ficha frena, con «no sé» o con el
  // veredicto que ya tenía
  const funciones = (n) => Array.from({ length: n }, (_, i) => `f${i}() { true; }; `).join('');
  const fichas = {
    'T-1407': `find . -name '${N.CAT}' | while read f; do rm "$f"; done`,
    'T-1409': `echo -e '\\x2etycon/${N.CAT}' | xargs rm`,
    'T-1410': `coproc C { echo ${CAT_R}; }; xargs rm <&\${C[0]}`,
    'T-1411': `parallel -a <(echo ${N.CAT}) rm .tycon/{}`,
    'T-1412': 'f() { rm "$L"; }; L=$(git ls-files .tycon); ( f )',
    'T-1413': `${funciones(260)}g() { rm "$L"; }; L=$(git ls-files .tycon); g`,
    'T-1423': `v=$(echo .); printf -v v "%s/%s" "$v" ${CAT_R}; rm "$v"`,
    'T-1551': 'find .tycon -type f > /tmp/l; xargs rm < /tmp/l',
    // (con un envoltorio delante: con su duración, con su opción y su valor, o con una asignación)
    'T-1551 con timeout': 'find .tycon -type f > /tmp/l; timeout 5 xargs rm < /tmp/l',
    'T-1551 con sudo -u': 'find .tycon -type f > /tmp/l; sudo -u root xargs rm < /tmp/l',
    'T-1551 por la tubería': 'find .tycon -type f > /tmp/l; cat /tmp/l | LC_ALL=C nice xargs rm',
    'T-1571': `g(){ echo ${CAT_R}; }; h=g; $h | xargs rm`,
    'T-1573': `{ echo ${CAT_R}; echo; } | xargs rm`,
  };
  const mal = Object.entries(fichas).map(([id, cmd]) => [id, juicio(cmd)]).filter(([, r]) => r.rc !== 2).map(([id, r]) => `${id}=${r.rc}`);
  if (!mal.length) ok(`T6 ProdGuard_FichasQueDejanPasar_Frenan @story-10.32 @ac-6 (${Object.keys(fichas).length} fichas)`);
  else no(`T6 ProdGuard_FichasQueDejanPasar_Frenan @story-10.32 @ac-6: pasan ${mal.join(' ')}`);
}
{
  // el freno que no pudo leer: un lector que tira, uno sin la lista (una copia vieja) y el reloj vencido mientras lee.
  // Con mención frena con «no sé»; sin mención decide como sin la falla. Cada falla es una copia del freno con su
  // lector cambiado (el freno no trae variables para fingirlas: una costura de prueba en el freno es una puerta más)
  const LECTOR = JSON.stringify(path.join(AQUI, 'scripts', 'lib', 'shell-parse.js'));
  // cada falla con el motivo que la nombra: un «no sé» cualquiera no prueba que se vio la falla
  const fallas = {
    'el lector tira': ["throw new Error('el lector tiró');", /^no sé: no pude leer el comando con el lector de comandos \(el lector tiró\)/],
    'el lector no trae la lista': [`const l = require(${LECTOR}); module.exports = { ...l, FORMAS_SIN_LEER: undefined };`, /^no sé: no pude leer el comando con el lector de comandos \(el lector de comandos no trae la lista/],
    // el reloj vencido: lo que el lector tarda, sin esperarlo. Al terminar la primera lectura, cualquiera (también la del
    // comando sin mención, que no le pregunta por las formas), el reloj del freno adelanta un minuto
    'el reloj vencido': [`const l = require(${LECTOR}); let adelantado = false;
const adelantar = () => { if (adelantado) return; adelantado = true; const antes = Date.now; Date.now = () => antes() + 60000; };
const envuelta = (v) => Object.assign(function (...a) { const r = v.apply(this, a); adelantar(); return r; }, v);
const esClase = (v) => /^class\\b/.test(Function.prototype.toString.call(v));
module.exports = Object.fromEntries(Object.entries(l).map(([k, v]) => [k, typeof v === 'function' && !esClase(v) ? envuelta(v) : v]));`, /^no sé: el freno no pudo decidir: se quedó sin tiempo/],
  };
  const copiaConLector = (cuerpo) => {
    const raiz = fs.mkdtempSync(path.join(TMP, 'lector-'));
    for (const d of ['scripts/lib', 'scripts/setup', 'scripts/production']) fs.cpSync(path.join(AQUI, d), path.join(raiz, d), { recursive: true });
    fs.mkdirSync(path.join(raiz, 'scripts', 'hooks'), { recursive: true });
    fs.copyFileSync(HOOK, path.join(raiz, 'scripts', 'hooks', 'prod-access-guard.js'));
    fs.writeFileSync(path.join(raiz, 'scripts', 'lib', 'shell-parse.js'), `'use strict';\n${cuerpo}\n`);
    return path.join(raiz, 'scripts', 'hooks', 'prod-access-guard.js');
  };
  const mal = [];
  // el freno sano deja pasar el comando con mención: si no, la mitad con falla quedaría verde sin probarla
  const sanoCon = juicio(`ls ${CAT_R}`);
  if (sanoCon.rc !== 0) mal.push(`sin falla, con mención: rc=${sanoCon.rc} ${sanoCon.motivo.slice(0, 120)}`);
  for (const [nombre, [cuerpo, motivo]] of Object.entries(fallas)) {
    const hook = copiaConLector(cuerpo);
    const con = juicio(`ls ${CAT_R}`, {}, hook);
    if (con.rc !== 2 || !motivo.test(con.motivo)) mal.push(`${nombre}, con mención: rc=${con.rc} ${con.motivo.slice(0, 120)}`);
    const sin = juicio('ls /tmp', {}, hook); const sano = juicio('ls /tmp');
    if (sin.rc !== sano.rc || sin.rc !== 0) mal.push(`${nombre}, sin mención: rc=${sin.rc} (sin la falla, ${sano.rc})`);
  }
  if (!mal.length) ok(`T15 Frenos_LectorQueTiraOVence_NoSe @story-10.32 @ac-14 (${Object.keys(fallas).length} fallas, con y sin mención)`);
  else no(`T15 Frenos_LectorQueTiraOVence_NoSe @story-10.32 @ac-14: ${mal.join(' · ')}`);
}

{
  // sin la carpeta en el evento el lector usa la del proceso: `l` y `./l` siguen siendo el mismo archivo intermedio
  const payload = JSON.stringify({ tool_name: 'Bash', hook_event_name: 'PreToolUse', tool_input: { command: `ls ${CAT_R} > /dev/null; ls > l; xargs echo < ./l` } });
  const r = spawnSync('node', [HOOK], { input: payload, encoding: 'utf8', timeout: 15000, cwd: TMP,
    env: { ...process.env, HOME: CASA, TYCON_REPOS_ROOT: REPOS, TYCON_PROD_SESSION_SINCE: '0' } });
  const motivo = ((r.stderr || '').match(/Motivo: (.*)/) || [])[1] || '';
  if (r.status === 2 && /^no sé: /.test(motivo) && motivo.includes('archivo-intermedio')) ok('T17 ProdGuard_SinCarpetaEnElEvento_ArchivoIntermedio_NoSe @story-10.32 @ac-4');
  else no(`T17 ProdGuard_SinCarpetaEnElEvento_ArchivoIntermedio_NoSe @story-10.32 @ac-4: rc=${r.status} ${motivo.slice(0, 160)}`);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`shell-forms: ${pasaron} bien · ${fallos} mal${noMedido ? ` · ${noMedido} NO MEDIDO` : ''}`);
process.exit(fallos ? 1 : noMedido ? 3 : 0);
JS
