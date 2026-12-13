'use strict';
/**
 * failed-query-connectors.test.js — el aviso de consultas fallidas (scripts/hooks/failed-query-notice.js) es neutro: qué
 * comando de una plataforma es una consulta, y su aviso propio, los trae el conector en `scripts/query-notice.js`.
 * Sin red: sólo textos y una casa de juguete.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const HOOK = path.join(ROOT, 'scripts', 'hooks', 'failed-query-notice.js');

// 🔴 Falla con: el gancho del núcleo escribe qué comando de cada plataforma es una consulta (`az … list`, `gh pr list`) y
// el aviso del proyecto de una de ellas, en vez de leerlo de su conector
test('FailedQuery_LoDeCadaPlataformaLoTraeSuConector: el gancho no nombra ninguna plataforma y clasifica igual', () => {
  const fuente = fs.readFileSync(HOOK, 'utf8');
  assert.doesNotMatch(fuente, /cmd === 'az'|cmd === 'gh'|AZ_LEE|GH_LEE|devops|'az-projects\.json'/, 'el gancho no escribe lo de una plataforma');
  for (const c of ['azure-devops', 'github']) assert.ok(fs.existsSync(path.join(ROOT, 'integrations', c, 'scripts', 'query-notice.js')), `${c} trae su query-notice.js`);
  const H = require(HOOK);
  const clase = (s) => H.clasificar(s).clase;
  assert.strictEqual(clase('az repos pr list --project X'), 'consulta');
  assert.strictEqual(clase('az repos pr create --title t'), 'otro');
  assert.strictEqual(clase('az devops invoke --area git'), 'consulta');
  assert.strictEqual(clase('gh pr list'), 'consulta');
  assert.strictEqual(clase('gh api repos/acme/x'), 'consulta');
  assert.strictEqual(clase('gh api -X POST repos/acme/x'), 'otro');
  assert.strictEqual(clase('curl https://acme.invalid/x'), 'consulta');
  // las opciones se saltean sólo en los programas de un conector, que dice cuáles llevan valor: en los demás, el valor
  // de una opción que el gancho no conoce no se toma por el verbo
  assert.strictEqual(clase('npm --prefix list install foo'), 'otro');
  assert.strictEqual(clase('npm view foo'), 'consulta');
});

test('FailedQuery_ElAvisoDelProyectoYElRefrescoSiguenAndando: con la lista guardada, el proyecto que no existe se avisa', () => {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-conectores-'));
  const estado = require(path.join(ROOT, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(casa);
  fs.mkdirSync(estado, { recursive: true });
  // stable-data: la lista vale 30 días contados con el reloj del gancho, que corre en otro proceso: se guarda con la de hoy
  fs.writeFileSync(path.join(estado, 'az-projects.json'), JSON.stringify({ org: 'https://acme.invalid', fecha: new Date().toISOString(), proyectos: ['Acme Logistica', 'Otro'] }));
  const correr = (command) => spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: '', stderr: '' } }), encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa } });
  const r = correr('az repos pr list --project Acme | sed 1d');
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /no existe en la organización/);
  assert.match(r.stderr, /Acme Logistica/);
  assert.strictEqual(correr('az repos pr list --project "Acme Logistica" --output table').status, 0);
  // el refresco que lanza el instalador: `--refresh` lo corre el conector que sabe hacerlo, con el `az` que encuentra (acá
  // uno de mentira), y la lista que queda es la que devolvió, no la guardada a mano
  if (process.platform !== 'win32') {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-az-'));
    fs.writeFileSync(path.join(bin, 'az'), '#!/bin/sh\ncase "$*" in *"project list"*) echo \'[{"name":"Recien Creado"}]\' ;; *) exit 1 ;; esac\n', { mode: 0o755 });
    const ref = spawnSync(process.execPath, [HOOK, '--refresh', '--org', 'https://acme.invalid'], { encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
    assert.strictEqual(ref.status, 0, ref.stderr);
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(estado, 'az-projects.json'), 'utf8')).proyectos, ['Recien Creado'], 'el refresco no dejó la lista del az');
  }
  // sin conectores al lado (el gancho suelto), lo de la plataforma no se juzga y el resto sigue
  const suelto = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-suelto-'));
  fs.mkdirSync(path.join(suelto, 'scripts', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(suelto, 'scripts', 'lib'), { recursive: true });
  fs.copyFileSync(HOOK, path.join(suelto, 'scripts', 'hooks', 'failed-query-notice.js'));
  fs.copyFileSync(path.join(ROOT, 'scripts', 'lib', 'shell-parse.js'), path.join(suelto, 'scripts', 'lib', 'shell-parse.js'));
  const S = require(path.join(suelto, 'scripts', 'hooks', 'failed-query-notice.js'));
  assert.strictEqual(S.clasificar('az repos pr list').clase, 'otro');
  assert.strictEqual(S.clasificar('curl https://acme.invalid/x').clase, 'consulta');
});

// 🔴 Falla con: la lista de palabras del comando se corta en la primera opción (`gh -R o/r pr list`, `az --only-show-errors
// repos …` no son consultas), `gh search` y `az rest` no están, el proyecto de `az.cmd`/`az.exe` no se mira, y un método de
// escritura pegado a su opción (`--method=POST`, `-XPOST`) pasa por lectura
test('FailedQuery_FormasQueNoSeVeian: opción antes del subcomando, search, rest, az.cmd y método con «=»', () => {
  const H = require(HOOK);
  const clase = (s) => H.clasificar(s).clase;
  for (const c of ['gh -R o/r pr list', 'gh --repo o/r pr view 3', 'gh search prs foo', 'gh search issues --owner acme x',
    'az --only-show-errors repos pr list', 'az -o json repos pr list', 'az rest --url https://x', 'az rest --method get --url https://x',
    'az rest -m GET --url https://x', 'AZ.CMD repos pr list']) assert.strictEqual(clase(c), 'consulta', c);
  for (const c of ['gh api repos/x --method=POST', 'gh api -XPOST x', 'gh api -X post x', 'gh -R o/r pr create --title t',
    'az devops invoke --area wit --http-method=POST', 'az rest --method post --url https://x', 'az rest --method=PUT --url https://x',
    'az rest -m delete --url https://x', 'gh api repos/x -X=POST', 'gh api x -fname=v', 'gh api x -Fa=b', 'az rest -mput --url u',
    'az rest -m=patch --url u']) assert.strictEqual(clase(c), 'otro', c);
  // las de siempre no cambian
  for (const c of ['gh pr list -R o/r', 'gh api repos/x --method GET', 'gh api -XGET x', 'gh api x -X=GET', 'az rest -mget --url u',
    'az repos pr list --project X']) assert.strictEqual(clase(c), 'consulta', c);
  const A = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'query-notice.js'));
  const AY = H.AYUDA;
  for (const c of ['az repos pr list --project Inexistente', 'az.cmd repos pr list --project Inexistente', 'C:\\x\\az.exe repos pr list --project Inexistente',
    'az --only-show-errors repos pr list --project Inexistente']) assert.deepStrictEqual(A.proyectos(c, AY), ['Inexistente'], c);
});

// 🔴 Falla con: las palabras se cortan en la primera opción después del grupo, y `gh pr -R o/r list` queda en «pr»
test('FailedQuery_OpcionEntreElGrupoYElVerbo: una opción con valor del conector entre el grupo y el verbo no corta la consulta', () => {
  const H = require(HOOK);
  const clase = (s) => H.clasificar(s).clase;
  for (const c of ['gh pr -R o/r list', 'gh pr --repo o/r view 3', 'gh pr --repo=o/r list', 'gh issue -R o/r list --state all',
    'az repos pr --org https://dev.azure.com/acme list', 'az repos pr --project X list', 'az repos pr -p X show --id 3',
    'az repos pr --organization=https://dev.azure.com/acme list', 'az pipelines runs -o json list']) assert.strictEqual(clase(c), 'consulta', c);
  // una opción que no es del conector sigue cortando: su valor no se lee como verbo
  for (const c of ['gh pr create --title list', 'gh pr create -R o/r --title list', 'gh pr --web list',
    'az repos pr create --title list', 'az repos pr create --org u --title show', 'az repos pr --description list create']) assert.strictEqual(clase(c), 'otro', c);
  const A = require(path.join(ROOT, 'integrations', 'azure-devops', 'scripts', 'query-notice.js'));
  assert.deepStrictEqual(A.proyectos('az repos pr --org https://dev.azure.com/acme list --project Inexistente', H.AYUDA), ['Inexistente']);
});

// 🔴 Falla con: después de saltear una opción del conector, la redirección (`2>&1`, `2>/dev/null`) se juntaba como una
// palabra más, y el conector de Azure, que decide por la última, perdía el verbo (los casos del banco con `-o tsv 2>&1`)
test('FailedQuery_RedireccionNoEsPalabra: una redirección corta las palabras, con o sin una opción del conector antes', () => {
  const H = require(HOOK);
  const clase = (s) => H.clasificar(s).clase;
  for (const c of ['az pipelines runs list -o tsv 2>&1', 'az pipelines runs list --project P -o tsv 2>/dev/null', 'az repos pr --org u list 2>&1',
    'az pipelines runs list 2>&1', 'gh pr -R o/r list 2>&1']) assert.strictEqual(clase(c), 'consulta', c);
  for (const c of ['az repos pr create --org u 2>&1', 'gh pr create -R o/r 2>&1']) assert.strictEqual(clase(c), 'otro', c);
  // y el gancho entero avisa la consulta enmascarada, como fijan los casos del banco (39-consulta-fallida-notice.json)
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-redir-'));
  for (const command of ['az pipelines runs list --project P -o tsv 2>&1 | head -3', 'az pipelines runs list --project P -o tsv 2>&1 || true',
    'cd /repo\nfor p in a b; do az pipelines runs list --project $p -o tsv 2>/dev/null | head -3; done', 'az repos pr --org u list 2>&1 | head -3']) {
    const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command }, tool_response: { stdout: '', stderr: '' } });
    const r = spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', env: { ...process.env, HOME: casa, USERPROFILE: casa } });
    assert.strictEqual(r.status, 2, `${command}: ${r.stderr}`);
    assert.match(r.stderr, /VACÍO/, command);
  }
});

// 🔴 Falla con: ya visto el verbo, una opción del conector se salteaba igual y la palabra suelta que venía después (una
// variable, un número) pasaba a ser la última, que es la que mira el conector de Azure; una redirección antes del verbo
// cortaba las palabras; y una escritura con `-p x show` detrás se leía como consulta (la vuelta corta del 24/11)
test('FailedQuery_VerboYaVisto_LaOpcionCorta: la opción del conector se saltea sólo antes del verbo, y la redirección no corta', () => {
  const H = require(HOOK);
  const clase = (s) => H.clasificar(s).clase;
  for (const c of ['az repos pr list --project p $X', 'az repos pr list --org u "$@"', 'az repos pr list -p p 5', 'az repos pr list --org=u ~/x',
    'az repos pr 2>&1 list', 'az repos pr 2>/dev/null list', 'az 2>&1 repos pr list', 'az repos pr 2> err.txt list',
    'az repos pr --org u list', 'gh pr -R o/r list']) assert.strictEqual(clase(c), 'consulta', c);
  for (const c of ['az repos pr set-vote -p x show', 'az repos pr create --org u list', 'gh pr create -R o/r list']) assert.strictEqual(clase(c), 'otro', c);
});

// Corre el gancho entero como lo corre Claude Code, con el comando y lo que imprimió
const runHook = (command, stdout) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'fq-for-'));
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command }, tool_response: { stdout, stderr: '' } });
  return spawnSync(process.execPath, [HOOK], { input, encoding: 'utf8', windowsHide: true, env: { ...process.env, HOME: home, USERPROFILE: home } });
};
const FOR_WITH_QUERY = 'for n in 2740 2742 2743; do echo $n $(gh pr view $n --repo o/r --json state --jq .state); done';

// 🔴 Falla con: el `echo $n` que imprime el `$(…)` quedaba como cabecera, su variable cubría el renglón entero y los
// renglones con datos se descontaban como «del echo»: el aviso de vacío salía igual (T-1041)
test('FailedQuery_ForConSubstitucionQueImprimeDatos_NoAvisa: el for que imprime «$n $(consulta)» con datos calla', () => {
  for (const command of [FOR_WITH_QUERY, FOR_WITH_QUERY.replace('; do ', '; do\n  ').replace('; done', '\ndone'),
    'for n in 2740 2742; do echo "$n" $(gh pr view $n --json state --jq .state 2>/dev/null); done']) {
    const r = runHook(command, '2740 MERGED\n2742 MERGED\n2743 OPEN\n');
    assert.strictEqual(r.status, 0, `${command}: ${r.stderr}`);
  }
  assert.strictEqual(runHook(FOR_WITH_QUERY, '2740\n2742 OPEN\n2743\n').status, 0, 'con un renglón con datos ya no es vacío');
  // la misma causa con la consulta en una variable, con la lista del for de otra consulta, y con palabras entre comillas
  for (const [command, stdout] of [
    ['for n in 2740 2742; do s=$(gh pr view $n --json state --jq .state); echo "$n $s"; done', '2740 MERGED\n2742 OPEN\n'],
    ['for n in $(cat list); do echo $n $(gh pr view $n --json state --jq .state); done', '2740 MERGED\n'],
    ['for t in "a b" "c d"; do echo $t $(gh pr list --search "$t" --jq .x); done', 'a b 12\nc d\n'],
  ]) assert.strictEqual(runHook(command, stdout).status, 0, command);
});

// 🔴 Falla con: el arreglo de T-1041 tomaba cualquier renglón del echo como dato y dejaba de avisar el vacío de verdad
test('FailedQuery_SubstitucionVaciaConCodigoTapado_SigueAvisando: si el $(…) no trajo nada, avisa', () => {
  for (const stdout of ['2740\n2742\n2743\n', '2740 \n2742 \n2743 \n']) {
    const r = runHook(FOR_WITH_QUERY, stdout);
    assert.strictEqual(r.status, 2, JSON.stringify(stdout));
    assert.match(r.stderr, /VACÍO/);
    assert.match(r.stderr, /dentro de un \$\(…\)/);
  }
  const alone = runHook('echo $(gh pr list --json number --jq .[].number)', '\n');
  assert.strictEqual(alone.status, 2, alone.stderr);
  // cuando no se sabe cuánto ocupa la variable del echo (`echo -n` pega las vueltas, `read` trae varias palabras, la
  // palabra del for lleva espacios), el renglón entero sigue siendo del echo: el vacío se avisa
  for (const [command, stdout] of [
    ['for n in 2740 2742; do echo -n $n $(gh pr view $n --json state --jq .state); done', '2740 2742 '],
    ['while read n t; do echo $n $t $(gh pr view $n --json state --jq .state); done < f', '2740 arreglo del lector\n2742 otra cosa\n'],
    ['for t in "a b" "c d"; do echo $t $(gh pr list --search "$t" --jq .x); done', 'a b\nc d\n'],
    ['for n in 2740 2742; do s=$(gh pr view $n --json state --jq .state); echo "$n $s"; done', '2740\n2742\n'],
  ]) assert.strictEqual(runHook(command, stdout).status, 2, command);
});
