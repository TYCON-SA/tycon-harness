'use strict';
/**
 * prod-guard-reassigned-variable.test.js — una variable con un servidor de producción, usada y después reasignada.
 *
 * El freno juzga cada uso de una variable con el valor que tiene en ese momento, no con el último que el comando le
 * da. `H=<prod>; sqlcmd -S "$H"; H=otro` corre contra producción: la reasignación del final no cambia lo que ya
 * corrió. Cuando no puede saber qué valor ve un uso (una función, un bucle, una variable exportada, eval), juzga con
 * todos los valores que tuvo la variable: frena si alguno es de producción.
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

const PROD = 'acme-sql.database.windows.net';

function mundo(t) {
  const c = casaDePrueba('prod-reasignada');
  t.after(() => c.limpiar());
  const { dir: raiz, home: casa, repos } = c;
  const repo = path.join(repos, 'backend-acme');
  fs.mkdirSync(path.join(casa, '.claude', 'shell-snapshots'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, '.tycon'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.tycon', 'production.json'), JSON.stringify({
    servers: [{ host: PROD, environment: 'production', keychain: 'tycon-prod-acme' }],
  }));
  return { raiz, env: c.env };
}

function decide(m, command) {
  const ev = JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: m.raiz, session_id: 'reasignada' });
  const env = { ...m.env, TYCON_PROD_SESSION_SINCE: '0' };
  const r = spawnSync(process.execPath, [GUARD], { input: ev, env, encoding: 'utf8', timeout: 20000 });
  return { frena: r.status === 2, status: r.status, err: (r.stderr || '').split('\n').slice(0, 3).join('\n') };
}

test('VariableReasignada_UsoConProduccion — frena el uso que ve el host de producción aunque después cambie', (t) => {
  const m = mundo(t);
  const mal = [];
  for (const cmd of [
    `H=${PROD}; dotnet ef database update --connection "Server=$H" ; H=staging-sql.example.com`,
    `H=${PROD}; sqlcmd -S "$H" -Q "select 1"; H=otro-host`,
    `H=${PROD}; sqlcmd -S "$H" -Q "select 1"; H=otro.example.com`,
    `H=${PROD}; dotnet ef database update --connection "Server=$H;Database=a"; export H=otro-host`,
    `H=${PROD}; sqlcmd -S "$H" -Q "select 1" && H=a.example.com && H=b.example.com`,
    `H=a.example.com; H=${PROD}; sqlcmd -S "\${H}" -Q "select 1"; H=b.example.com`,
    // el valor vigente lo ve otra variable armada con él
    `H=${PROD}; C="Server=$H"; H=x.example.com; dotnet ef database update --connection "$C"`,
    // no se sabe qué valor ve el uso: una función, un bucle, una variable exportada, eval
    `f() { sqlcmd -S "$H" -Q "select 1"; }; H=${PROD}; f; H=x.example.com`,
    `for i in 1 2; do sqlcmd -S "$H" -Q "select 1"; H=x.example.com; H=${PROD}; true; done; H=y.example.com`,
    `export SQLCMDSERVER=${PROD}; sqlcmd -Q "select 1"; SQLCMDSERVER=x.example.com`,
    `H=${PROD}; eval 'sqlcmd -S "$H" -Q "select 1"'; H=x.example.com`,
    `H=${PROD}; A=1 eval 'sqlcmd -S "$H" -Q "select 1"'; H=x.example.com`,
    `H=${PROD}; sudo -u root eval 'sqlcmd -S "$H" -Q "select 1"'; H=x.example.com`,
    `H=${PROD}; env eval 'sqlcmd -S "$H" -Q "select 1"'; H=x.example.com`,
    `H=${PROD}; nice -n 5 eval 'sqlcmd -S "$H" -Q "select 1"'; H=x.example.com`,
    `H=${PROD}; nice -n -5 eval 'sqlcmd -S "$H" -Q "select 1"'; H=x.example.com`,    // una barra escapada al final del renglón no lo une con el siguiente: el salto sigue separando
    `H=localhost; echo \\\\\nfor i in 1 2 \\\\\ndo sqlcmd -S "$H" -Q "select 1"; H=${PROD}; echo \\\\\ndone; H=localhost`,
    // `select` y la asignación por defecto también asignan (hallazgos del segundo pase)
    `select H in ${PROD}; do sqlcmd -S "$H" -Q "select 1"; done; H=otro.example.com`,
    `: \${H:=${PROD}}; sqlcmd -S "$H" -Q "select 1"; H=otro.example.com`,
    `: \${H=${PROD}}; sqlcmd -S "$H" -Q "select 1"; H=otro.example.com`,
    `Y=${PROD}; : \${H:=\${Y}}; Y=b.example.com; sqlcmd -S "$H" -Q "select 1"; H=otro.example.com`,
    // `${H:=x}` no toca una H con valor, y lo armado con una H dudosa ve también el valor de antes
    `H=${PROD}; : \${H:=localhost}; S=$H; sqlcmd -S "$S" -Q "select 1"; S=localhost; H=localhost`,
    `H=${PROD}; false && H=localhost; S=$H; sqlcmd -S "$S" -Q "select 1"; S=localhost; H=localhost`,
    // un primer valor que puede no quedar (`H=x cmd`, un subshell): `${H:=…}` igual puede asignar
    `H=localhost true; : \${H:=${PROD}}; sqlcmd -S "$H" -Q "select 1"; H=localhost`,
    `(H=localhost); : \${H:=${PROD}}; sqlcmd -S "$H" -Q "select 1"; H=localhost`,
    // lo armado dentro de un bucle ve cada valor anterior, también el de producción del medio
    `for H in ${Array.from({ length: 9 }, (_, i) => `h${i}.example.com`).join(' ')} ${PROD} h10.example.com; do :; done; S=$H; sqlcmd -S "$S" -Q "select 1"; S=localhost`,
    // con un CR entre la barra y el salto, la barra escapa el CR y el salto sigue separando
    `H=localhost; echo \\\r\nfor i in 1 2 \\\r\ndo sqlcmd -S "$H" -Q "select 1"; H=${PROD}; echo \\\r\ndone; H=localhost`,
    // la barra al final de un comentario tampoco une renglones
    `H=localhost\n# a \\\nfor i in 1 2\n# b \\\ndo sqlcmd -S "$H" -Q "select 1"; H=${PROD}\n# c \\\ndone; H=localhost`,
    // un bucle escrito con barras de fin de renglón
    `H=localhost; \\\nfor i in 1 2; \\\ndo sqlcmd -S "$H" -Q "select 1"; H=${PROD}; \\\ndone; H=localhost`,
    `f() { sqlcmd -S "$H" -Q "select 1"; }; H=${PROD}; sudo -E true; f; H=x.example.com`,
    // una reasignación que puede no ocurrir, o que no cambia el H de lo que sigue
    `H=${PROD}; test -n "$Z" && H=x.example.com; sqlcmd -S "$H" -Q "select 1"`,
    `H=${PROD}; (H=x.example.com); sqlcmd -S "$H" -Q "select 1"`,
    `H=${PROD}; H=x.example.com | cat; sqlcmd -S "$H" -Q "select 1"`,
    `H=${PROD}; H=x.example.com & sqlcmd -S "$H" -Q "select 1"`,
    `H=${PROD}; H=x.example.com sqlcmd -S "$H" -Q "select 1"`,
    // la estructura, no los caracteres vecinos: un subshell, unas llaves condicionales, una asignación entre comillas
    `H=${PROD}; (cd /tmp; H=localhost); sqlcmd -S "$H" -Q "select 1"`,
    `H=${PROD}; [ -n "$Z" ] && { echo x; H=localhost; }; sqlcmd -S "$H" -Q "select 1"`,
    `H=${PROD}; echo "listo; H=localhost"; sqlcmd -S "$H" -Q "select 1"`,
    // asignaciones tras una palabra del shell o con declare, y los bucles de zsh
    `H=localhost; if true; then H=${PROD}; fi; sqlcmd -S "$H" -Q "select 1"`,
    `H=localhost; declare H=${PROD}; sqlcmd -S "$H" -Q "select 1"`,
    `H=localhost; repeat 2 { sqlcmd -S "$H" -Q "select 1"; H=${PROD}; }; H=localhost`,
    // un uso antes de toda asignación ve el valor del entorno, que no se conoce
    'sqlcmd -S "$H" -Q "select 1"; H=localhost',
    // lo que el comando le pasa a otro programa ve el valor de ese momento
    `H=${PROD}; ssh jump "sqlcmd -S $H -Q 'select 1'"; H=localhost`,
    // un apóstrofo en un comentario no abre comillas, y una asignación en el cuerpo de un heredoc no asigna nada
    `# it's prod\nH=${PROD}\nsqlcmd -S "$H" -Q "select 1"\nH=localhost`,
    `H=${PROD}; cat <<EOF\nH=localhost\nEOF\nsqlcmd -S "$H" -Q "select 1"`,
    // otras formas de asignar: pegada a otra, un for, un read
    `H=localhost; A=1 H=${PROD}; sqlcmd -S "$H" -Q "select 1"`,
    `H=localhost; for H in ${PROD}; do sqlcmd -S "$H" -Q "select 1"; done`,
    `H=localhost; read H <<< ${PROD}; sqlcmd -S "$H" -Q "select 1"`,
    `H=localhost; printf -v H %s ${PROD}; sqlcmd -S "$H" -Q "select 1"`,
    `H=localhost; for H (${PROD}) sqlcmd -S "$H" -Q "select 1"`,
    `H=localhost; declare "H=${PROD}"; sqlcmd -S "$H" -Q "select 1"`,
    // el texto que corre aparte (un heredoc a un shell, lo que se le pasa a ssh) con su propia reasignación
    `bash <<'EOF'\nH=${PROD}\nsqlcmd -S "$H" -Q "select 1"\nH=localhost\nEOF`,
    `ssh jump 'cd /x; H=${PROD}; sqlcmd -S "$H" -Q "select 1"; H=localhost'`,
    // una asignación que se leyó como texto pero corre: la de un eval, la que sigue a un # que no es comentario
    `eval "true; H=${PROD}"; sqlcmd -S "$H" -Q "select 1"; H=localhost`,
    `echo x\\ # ; H=${PROD}; sqlcmd -S "$H" -Q "select 1" | cat\nH=localhost`,
    // un renglón que sigue a un && sigue siendo condicional
    `H=${PROD}; test -n "$Z" &&\nH=localhost; sqlcmd -S "$H" -Q "select 1"`,
    // el texto crudo no nombra el cliente, pero la lectura sí lo ve: el tope frena igual
    `H=${PROD}; sq""lcmd -S "$H" -Q "select 1"; ${Array.from({ length: 65 }, (_, i) => `H=${i + 1};`).join(' ')} H=localhost; if :; then :; fi`,
    // con muchos renglones vacíos entre el && y la asignación
    `H=${PROD}; test -n "$Z" &&${'\n'.repeat(201)}H=localhost; sqlcmd -S "$H" -Q "select 1"`,
    // pasado el tope, sin nada de bases a la vista con el último valor: cada valor se juzga de a uno
    `K=Ser; C="\${K}ver=${PROD}"; dotnet ef database update --connection "$C"; ${Array.from({ length: 65 }, (_, i) => `C=${i + 1};`).join(' ')} C=x; if :; then :; fi`,
    // un << de una cuenta no es un heredoc
    `N=$((1<<2))\nH=${PROD}\nsqlcmd -S "$H" -Q "select 1"\nH=localhost`,
  ]) {
    const r = decide(m, cmd);
    if (!r.frena) mal.push(`tenía que frenar: ${cmd}\n(status ${r.status}) ${r.err}`);
  }
  assert.deepStrictEqual(mal, []);
});

test('VariableReasignada_DemasiadosValores — más valores de los que se juzgan uno por uno, con una base nombrada: frena ante la duda', (t) => {
  const m = mundo(t);
  // un condicional vuelve incierto el uso: cada valor se juzga con el comando entero, y son más que el tope
  const cmd = `if :; then :; fi; ${Array.from({ length: 70 }, (_, i) => `H=h${i}.example.com;`).join(' ')} sqlcmd -S "$H" -Q "select 1"`;
  const r = decide(m, cmd);
  assert.ok(r.frena, `tenía que frenar (status ${r.status}) ${r.err}`);
  assert.match(r.err, /más valores de los que puedo juzgar/);
});

test('VariableReasignada_SinProduccion — una variable que nunca tuvo un host de producción sigue pasando', (t) => {
  const m = mundo(t);
  const mal = [];
  for (const cmd of [
    'H=staging-sql.example.com; sqlcmd -S "$H" -Q "select 1"; H=otro.example.com',
    'H=a.example.com; sqlcmd -S "$H" -Q "select 1"; H=b.example.com; sqlcmd -S "$H" -Q "select 1"',
    'H=a.example.com; dotnet ef database update --connection "Server=$H"; export H=b.example.com',
    // lo armado con una variable de valor condicional, sin producción en ninguno
    'H=a.example.com; [ -z "$Z" ] && H=localhost; S=$H; sqlcmd -S "$S" -Q "select 1"; S=b.example.com',
    // el host de producción se asignó, pero ningún uso lo ve: se reemplaza antes de usarse
    `H=${PROD}; H=staging-sql.example.com; sqlcmd -S "$H" -Q "select 1"`,
    // las palabras del shell dentro de una consulta (set, case, if, while) no vuelven incierto el uso
    `H=${PROD}; H=staging-sql.example.com; sqlcmd -S "$H" -Q "update t set a = case when 1=1 then 2 else 3 end; if 1=1 select 1"`,
    // cada uso se juzga en su tramo: el host de producción lo ve un ping, no el cliente de base
    `H=${PROD}; ping -c1 "$H"; H=localhost; sqlcmd -S "$H" -Q "select 1"`,
    // un host que empieza con una palabra del shell (local, for, set) no vuelve incierto el uso
    `H=${PROD}; echo "$H"; H=local.example.com; sqlcmd -S "$H" -Q "select 1"`,
    `H=${PROD}; ping -c1 "$H"; H=for.example.com; sqlcmd -S "$H" -Q "select 1"`,
    // muchos valores en un comando que no nombra bases: no hay nada que frenar
    `${Array.from({ length: 66 }, (_, i) => `X=${i + 1};`).join(' ')} if true; then :; fi`,
    `${Array.from({ length: 300 }, (_, i) => `X=${i + 1};`).join(' ')} if true; then :; fi`,
    // un archivo escrito por heredoc con cientos de atributos distintos: ninguno llega a un cliente
    `cat > /tmp/x.html <<'EOF'\n<a\n${Array.from({ length: 300 }, (_, i) => `  href="${i}"`).join('\n')}\n/>\nEOF`,
  ]) {
    const r = decide(m, cmd);
    if (r.frena) mal.push(`tenía que pasar: ${cmd}\n(status ${r.status}) ${r.err}`);
  }
  assert.deepStrictEqual(mal, []);
});

test('VariableReasignada_Control — sin la reasignación o con el host de producción al final, frena como antes', (t) => {
  const m = mundo(t);
  const mal = [];
  for (const cmd of [
    `H=${PROD}; sqlcmd -S "$H" -Q "select 1"`,
    `H=x.example.com; sqlcmd -S "$H" -Q "select 1"; H=${PROD}`,
    `H=x.example.com; H=${PROD}; sqlcmd -S "$H" -Q "select 1"`,
  ]) {
    const r = decide(m, cmd);
    if (!r.frena) mal.push(`tenía que frenar: ${cmd}\n(status ${r.status}) ${r.err}`);
  }
  assert.deepStrictEqual(mal, []);
});
