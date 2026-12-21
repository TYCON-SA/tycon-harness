'use strict';
/**
 * prod-guard-unknown-and-heredoc.test.js — tres lecturas del freno de producción que fallaban, con las parecidas que no
 * tienen que cambiar.
 *
 *  - T-1756: una variable sin valor conocido pegada a un nombre protegido (`rm -rf ${P}.tycon`). Vacía, el shell arma
 *    `.tycon`; el freno la leía como el comodín `*.tycon`, que no casa con un nombre que empieza con punto, y pasaba.
 *  - T-1757: una consulta escrita en un guion y corrida en el mismo comando dejaba de verse si después corría un
 *    intérprete con un archivo que no se sabe (`python3 $X`): la marca de código tapaba la de shell.
 *  - T-1763: el freno tomaba como servidor un pedazo de texto: el `||` de un heredoc con un `$(…)` adentro (el lector no
 *    encontraba el cierre de la sustitución) o el código de un intérprete (`if 'sqlcmd' in l: print(l)`).
 *
 * stable-data: una casa y una raíz de repos de juguete en la carpeta temporal; HOME falso. Ningún comando corre: el
 * freno sólo juzga el texto.
 * tmp-de-la-maquina: los `/tmp/…` son texto de los comandos que el freno juzga; ninguno se corre ni escribe ahí.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const GUARD = path.join(ROOT, 'scripts', 'hooks', 'prod-access-guard.js');
const sp = require(path.join(ROOT, 'scripts', 'lib', 'shell-parse.js'));
const { casaDePrueba } = require(path.join(ROOT, 'scripts', 'lib', 'lab-home.js'));

const PROD = 'acme-sql.database.windows.net';

function mundo(t) {
  const c = casaDePrueba('prod-desconocido-heredoc');
  t.after(() => c.limpiar());
  const repo = path.join(c.repos, 'backend-acme');
  for (const d of [path.join(c.home, '.claude', 'shell-snapshots'), path.join(repo, '.git'), path.join(repo, '.tycon')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [{ host: PROD, environment: 'production', keychain: 'tycon-prod-acme' }],
  }));
  const temporal = os.tmpdir();
  return { env: { ...c.env, TMPDIR: temporal, TEMP: temporal, TMP: temporal }, repo };
}

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.repo, session_id: 'desconocido-heredoc' });
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env: { ...m.env, TYCON_PROD_SESSION_SINCE: '0' }, encoding: 'utf8', timeout: 20000 });
  return { status: r.status, err: (r.stderr || '').split('\n').slice(0, 3).join('\n') };
}

function todos(m, casos, esperado) {
  const mal = casos.map((cmd) => {
    const r = decide(m, cmd);
    return r.status === esperado ? null : { cmd, ...r };
  }).filter(Boolean);
  assert.deepStrictEqual(mal, [], `tenían que salir ${esperado}`);
}

const nl = (...l) => l.join('\n');

// ── T-1756: la variable pegada a un nombre protegido ──────────────────────────────────────────

test('VariablePegadaANombreProtegido_Frena — vacía, el shell borra la carpeta protegida', (t) => {
  const m = mundo(t);
  todos(m, [
    'rm -rf ${P}.tycon',
    'rm -rf $P.tycon',
    'rm -rf "${P}.tycon-pipeline"',
    // un valor hecho sólo de lo que no se sabe
    'P="$A$B"; rm -rf ${P}.tycon',
    // las que ya frenaban
    'rm -rf .tycon',
    'rm -rf ${P}/.tycon',
    // mover o redirigir también escribe
    'mv ${P}.tycon /tmp/x',
    'echo x > ${P}.tycon/production.json',
  ], 2);
});

test('VariablePegadaANombreProtegido_LoQueNoPuedeSerlo_Pasa', (t) => {
  const m = mundo(t);
  todos(m, [
    'P=/tmp/x-; rm -rf ${P}.tycon',
    'rm -rf ${P}.tycon-old',
    'rm -rf ${OUT}build',
    'rm -rf "$TMPDIR"/foo',
    'cp a ${D}.tycon.bak',
    // lo desconocido detrás de un punto no es «cualquier carpeta que empieza con punto» (medido con los comandos reales)
    'D=/tmp/m && for n in a b; do cp x $D/mio-$n.$ext; done',
    'rm -rf /tmp/x.tycon',
  ], 0);
});

test('Lector_LecturasDeLoDesconocido — vacío y terminado en barra, aparte de los patrones', () => {
  const r = sp.expandWord('${P}.tycon', {});
  assert.deepStrictEqual(r.patterns, ['*.tycon']);
  assert.deepStrictEqual(r.unknownReadings.sort(), ['.tycon', '/.tycon']);
  assert.strictEqual(sp.expandWord('.tycon', {}).unknownReadings, undefined);
});

// ── T-1757: la consulta en un guion, tapada por un intérprete ─────────────────────────────────

const GUION = `echo 'bash -c "sqlcmd -S ${PROD} -Q x"' > /tmp/a.sh`;

test('ConsultaEnGuion_ConUnInterpreteQueNoSeSabe_SigueFrenando', (t) => {
  const m = mundo(t);
  todos(m, [
    `${GUION}; bash /tmp/a.sh`,
    `${GUION}; bash /tmp/a.sh; python3 $X`,
    `${GUION}; bash /tmp/a.sh; node $X`,
    `python3 $X; ${GUION}; bash /tmp/a.sh`,
    `${GUION}; python3 $X; bash /tmp/a.sh`,
    `printf '%s\\n' 'sqlcmd -S ${PROD} -Q x' > /tmp/a.sh; bash /tmp/a.sh; node $X`,
    `${GUION}; bash /tmp/a.sh; perl $X`,
  ], 2);
});

test('ConsultaEnGuion_ContraUnServidorLocal_ConUnInterprete_Pasa', (t) => {
  const m = mundo(t);
  todos(m, [`echo 'bash -c "sqlcmd -S localhost,1433 -Q x"' > /tmp/a.sh; bash /tmp/a.sh; python3 $X`], 0);
});

// ── T-1763: un pedazo de texto tomado como servidor ───────────────────────────────────────────

const conFecha = (...l) => nl("cat > /tmp/t.sh <<'EOF'", 'D=$(date +%F)', ...l, 'EOF');
const LISTA = ['for l in open(\'/tmp/reg\'):', "    if 'sqlcmd' in l: print(l)"];

test('TextoComoServidor_HeredocsYCodigo_Pasan', (t) => {
  const m = mundo(t);
  todos(m, [
    conFecha('sqlcmd -S localhost,1433 -Q x > /tmp/o.log || exit 1'),
    nl(conFecha('sqlcmd -S localhost,1433 -Q x > /tmp/o.log || exit 1'), 'bash /tmp/t.sh'),
    nl("bash <<'EOF'", 'sqlcmd -S localhost,1433 -Q x > >(tee /tmp/o) || exit 1', 'EOF'),
    conFecha('sqlcmd -S localhost,1433 -Q x | head'),
    nl("python3 - <<'EOF'", ...LISTA, 'EOF'),
    nl("python3 - <<'EOF'", 'import re', "if 'sqlcmd' in l and re.search(r'x', l): print(l)", 'EOF'),
    nl("cat > /tmp/l.py <<'EOF'", ...LISTA, 'EOF', 'python3 /tmp/l.py'),
    // anidado: el heredoc con la sustitución va adentro de lo que corre un shell
    nl("bash <<'X'", "cat > /tmp/a <<'EOF'", 'D=$(date)', 'sqlcmd -S localhost,1433 -Q x || exit 1', 'EOF', 'X'),
  ], 0);
});

test('TextoComoServidor_LoQueSiNombraUnServidor_SigueFrenando', (t) => {
  const m = mundo(t);
  const esc = `sqlcmd -S localhost $E-S ${PROD} -Q x`;
  todos(m, [
    nl("bash <<'EOF'", 'sqlcmd -S "$X" -Q x', 'EOF'),
    nl("bash <<'EOF'", esc, 'EOF'),
    nl("bash <<'EOF'", 'D=$(date)', `${esc} || exit 1`, 'EOF'),
    nl('bash <<EOF', `sqlcmd -S localhost -{S,Q} ${PROD} -Q x`, 'EOF'),
    nl("cat > /tmp/t.sh <<'EOF'", esc, 'EOF', 'bash /tmp/t.sh'),
    nl("cat <<'EOF' | sh -s", esc, 'EOF'),
    nl("ssh maq <<'EOF'", esc, 'EOF'),
    nl(`${esc}; cat > /tmp/n.md <<'EOF'`, 'nota', 'EOF'),
    nl("cat > /tmp/n.md <<'EOF'", 'nota', 'EOF', esc),
    nl(`sqlcmd -S localhost $E-S ${PROD} <<'SQL'`, 'select 1', 'SQL'),
    nl("bash <<'EOF'", 'D=$(date)', `sqlcmd -S ${PROD} -Q x || exit 1`, 'EOF'),
    nl(conFecha(`sqlcmd -S ${PROD} -Q x || exit 1`), 'bash /tmp/t.sh'),
    nl(conFecha('sqlcmd -S localhost,1433 -Q x || exit 1'), `sqlcmd -S ${PROD} -Q x`),
    nl("bash <<'X'", "cat > /tmp/a <<'EOF'", 'D=$(date)', 'sqlcmd -S localhost,1433 -Q x || exit 1', 'EOF', 'bash /tmp/a', `sqlcmd -S ${PROD} -Q y`, 'X'),
    nl("python3 - <<'EOF'", 'import os', `os.system('sqlcmd -S ${PROD} -Q x')`, 'EOF'),
    nl("python3 - <<'EOF'", 'import os', `os.system('${esc}')`, 'EOF'),
    nl("python3 - <<'EOF'", 'import subprocess', `subprocess.run(['sqlcmd', '-S', '${PROD}', '-Q', 'x'])`, 'EOF'),
    nl("python3 - <<'EOF'", 'import subprocess, os', "subprocess.run(['sqlcmd', '-S', os.environ['H'], '-Q', 'x'])", 'EOF'),
    nl("python3 - <<'EOF'", 'import subprocess, sys', "f = '-S'", "subprocess.run(['sqlcmd', f, h, '-Q', 'x'])", 'EOF'),
    nl("node - <<'EOF'", `require('child_process').execSync('${esc}')`, 'EOF'),
    nl("node - <<'EOF'", "require('child_process').execSync(`sqlcmd -S ${h} -Q x`)", 'EOF'),
    nl("python3 - <<'EOF'", 'import os', "os.system(f'sqlcmd -S {h} -Q x')", 'EOF'),
    `node -e "require('child_process').execSync('sqlcmd -S localhost \\$E-S ${PROD} -Q x')"`,
    // un guion de PowerShell: el código de un intérprete donde el cliente va suelto, como en la consola
    nl("pwsh <<'EOF'", esc, 'EOF'),
    nl("powershell <<'EOF'", esc, 'EOF'),
    nl("pwsh -Command - <<'EOF'", esc, 'EOF'),
    nl("cat > /tmp/a.ps1 <<'EOF'", esc, 'EOF', 'pwsh /tmp/a.ps1'),
    // …y el cliente no va primero
    nl("pwsh <<'EOF'", `$r = ${esc}`, 'EOF'),
    nl("pwsh <<'EOF'", `& "sqlcmd" -S localhost $E-S ${PROD} -Q x`, 'EOF'),
    nl("pwsh <<'EOF'", `try { ${esc} } catch { }`, 'EOF'),
    nl("cat > /tmp/a.ps1 <<'EOF'", `$r = ${esc}`, 'EOF', 'pwsh /tmp/a.ps1'),
    nl("cat > /tmp/a <<'EOF'", `$r = ${esc}`, 'EOF', 'pwsh -File /tmp/a'),
    nl("cat > /tmp/a.ps1 <<'EOF'", `$r = ${esc}`, 'EOF', 'pwsh "$X"'),
    // lo corre PowerShell aunque la extensión sea de otro intérprete
    nl("cat > /tmp/a.py <<'EOF'", `$r = ${esc}`, 'EOF', 'pwsh /tmp/a.py'),
    // el mismo archivo, corrido por python y por PowerShell: manda el que no es claro
    nl("cat > /tmp/a <<'EOF'", `$r = ${esc}`, 'EOF', 'python3 /tmp/a; pwsh /tmp/a'),
    nl("cat > /tmp/a <<'EOF'", `$r = ${esc}`, 'EOF', 'pwsh /tmp/a; python3 /tmp/a'),
    // el corte del renglón no sabe de barras: quien lee el cuerpo es pwsh
    nl("pwsh - a\\;python3 <<'EOF'", `$r = ${esc}`, 'EOF'),
    nl("perl - a\\;node <<'EOF'", `my $r = \`sqlcmd -S ${PROD} -Q x\`;`, 'EOF'),
    // el renglón anterior sigue en éste: quien lee el cuerpo es pwsh
    nl('pwsh - \\', "python3 <<'EOF'", `$r = ${esc}`, 'EOF'),
    // lo que imprime el código lo corre un shell
    nl("python3 - <<'EOF' | sh", `print("sqlcmd -S ${PROD} -Q x")`, 'EOF'),
    // el cuerpo es la entrada de un guion, no el programa
    nl("python3 f.py <<'EOF'", `nohup ${esc}`, 'EOF'),
    nl("python3 -c 'import sys; exec(sys.stdin.read())' <<'EOF'", `nohup ${esc}`, 'EOF'),
    nl("node -e 'x' <<'EOF'", `nohup ${esc}`, 'EOF'),
    // perl, ruby y php corren la consola con una comilla invertida
    nl("perl - <<'EOF'", `my $r = \`sqlcmd -S ${PROD} -Q x\`;`, 'EOF'),
    nl("ruby - <<'EOF'", `r = \`${esc}\``, 'EOF'),
    // un heredoc de código sin comillas recibe lo del shell de afuera
    nl(`H=${PROD}; python3 - <<EOF`, 'import os', "os.system('sqlcmd -S $H -Q x')", 'EOF'),
    // lo que el comando define afuera llega al cuerpo que corre un shell
    nl(`set -- -S ${PROD}; ssh maq <<EOF`, 'sqlcmd -S localhost $* -Q x', 'EOF'),
    nl(`a=(-S ${PROD}); ssh maq <<EOF`, 'sqlcmd -S localhost ${a[*]} -Q x', 'EOF'),
    nl(`a=(-S ${PROD}); source /dev/stdin <<'EOF'`, 'sqlcmd -S localhost "${a[@]}" -Q x', 'EOF'),
    nl(`set -- -S ${PROD}; bash -s "$@" <<'EOF'`, 'sqlcmd -S localhost "$@" -Q x', 'EOF'),
  ], 2);
});

test('Lector_SustitucionEnUnHeredoc_CierraEnSuParentesis — el resto no queda pegado en una palabra', () => {
  const texto = nl("cat > t <<'EOF'", 'D=$(date)', 'sqlcmd -S x || exit 1', 'EOF', 'echo fin');
  const tramos = sp.lex(texto, { keepSubst: true }).map((s) => s.texto);
  assert.ok(tramos.includes('D=$(date)'), JSON.stringify(tramos));
  assert.ok(tramos.includes('echo fin'), JSON.stringify(tramos));
  // una sustitución que de verdad no cierra sigue llegando al final
  assert.deepStrictEqual(sp.lex('echo $(date', { keepSubst: true }).map((s) => s.texto), ['echo $(date']);
});
