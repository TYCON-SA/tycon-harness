'use strict';
/**
 * remote-add-test-repos.test.js — `git remote add origin` en un repo de juguete que el mismo comando acaba de crear no
 * cambia a dónde apunta el origin de un repo de verdad, y el freno de escrituras por consola lo deja pasar: es la forma
 * de los guiones de prueba (`git init repo && cd repo && … && git remote add origin ../remoto.git`). Sin esto, el freno
 * no deja correr esos guiones. Cambiar el origin de un repo de verdad sigue frenando.
 *
 * stable-data: repos de juguete en la carpeta temporal; el freno se llama como módulo, con su estado en el repo de prueba.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const SCRIPTS = path.resolve(__dirname, '..');
const GATE = path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const { sinGitDelPadre } = require(path.join(SCRIPTS, 'lib', 'clean-git-env.js'));

/** Un repo «de verdad»: con commits y la copia de su origin. */
function repoDeVerdad(t) {
  const repo = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'remote-add-')));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...a) => execFileSync('git', ['-c', 'maintenance.auto=false', ...a], { cwd: repo, env: sinGitDelPadre({}), stdio: 'ignore' });
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=prueba@ejemplo.test', '-c', 'user.name=prueba', 'commit', '-q', '--allow-empty', '-m', 'inicio');
  git('remote', 'add', 'origin', 'https://example.invalid/de-verdad.git');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return repo;
}

const correrEn = (repo) => (command) => require(GATE).handle({ tool_name: 'Bash', tool_input: { command }, cwd: repo, session_id: 'prueba' },
  { stateDir: path.join(repo, 'estado'), installedRoots: [] });

const CAMBIA_ORIGIN = /cambiar a dónde apunta origin/;

test('RemoteAdd_EnUnRepoRecienCreado_Pasa — la forma de los guiones de prueba', (t) => {
  const repo = repoDeVerdad(t);
  const correr = correrEn(repo);
  const pasan = [
    '( cd "${J}" && git init -q --bare remoto.git && git init -q -b main repo && cd repo && echo x > a.txt && git add -A '
      + '&& git -c user.email=t@t -c user.name=t commit -q -m base && git remote add origin ../remoto.git && git push -q origin main )',
    'cd "${L}/temporal" && git init -q -b main juguete && git -C juguete remote add origin https://github.com/acme-pruebas/juguete.git',
    'O20="${T20}/otro"; git init -q -b main "${O20}"; git -C "${O20}" remote add origin https://github.com/acme/otro.git',
    'cd "${L}/repos/producto" && git init -q -b main . && git remote add origin https://dev.azure.com/acme/Producto/_git/Producto',
  ];
  // el primero, suelto, deja `J` sin valor: el commit dentro de esa carpeta lo frena otra regla (no sabe qué repo
  // commitea), y eso está bien. Acá se mira que la regla del origin no lo frene; el guion entero, con `J`, pasa todo
  for (const c of pasan) {
    const r = correr(c) || {};
    assert.doesNotMatch(String(r.block || ''), CAMBIA_ORIGIN, `la regla del origin no frena: ${c}`);
    if (c !== pasan[0]) assert.ok(!r.block, `pasa: ${c}\n${r.block || ''}`);
  }
  // el guion entero, como lo corre la persona
  fs.writeFileSync(path.join(repo, 'guion.sh'), `#!/bin/bash\nset -e\nJ=$(mktemp -d)\n${pasan[0]}\n`);
  const r = correr('bash guion.sh');
  assert.ok(!(r || {}).block, `pasa el guion: ${(r || {}).block || ''}`);
});

test('RemoteAdd_SobreElRepoDeVerdad_SigueFrenando — sin un git init de ese mismo repo antes', (t) => {
  const correr = correrEn(repoDeVerdad(t));
  const frenan = [
    'git remote add origin https://example.invalid/otro.git',
    'cd repo && git remote add origin https://example.invalid/otro.git',
    'git init -q otro && cd repo && git remote add origin https://example.invalid/otro.git',
    'git init -q juguete && git -C . remote add origin https://example.invalid/otro.git',
    'git init -q -b main repo && cd repo && git remote set-url origin https://example.invalid/otro.git',
    'git init -q -b main repo && cd repo && cd .. && git remote add origin https://example.invalid/otro.git',
  ];
  for (const c of frenan) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, CAMBIA_ORIGIN, c);
  }
});

// 🔴 Falla con: el freno que niega cambiar a dónde apunta origin cae en el mensaje de las constancias de cambio de control
// y manda a pedir `run-base-controls.sh approve` / `pending`, una firma que no habilita este comando. El dueño eligió en un
// cuadro cambiar el origin y no hubo forma de dárselo (T-546, la MacBook del 5/12). Ahora el `set-url` de origin escrito
// solo y a la vista lo decide la firma GIT-C8 del freno de seguridad; las demás formas siguen frenando acá, y dicen cómo.
test('RemoteSetUrl_ALaVista_VaALaFirma_Escondido_FrenaYDiceComo @T-546', (t) => {
  const correr = correrEn(repoDeVerdad(t));
  const aLaVista = 'git remote set-url origin https://example.invalid/de-verdad.git';
  const r0 = correr(aLaVista) || {};
  assert.doesNotMatch(String(r0.block || ''), CAMBIA_ORIGIN, `la forma a la vista la decide la firma: ${r0.block || ''}`);
  const escondidas = [
    'git config remote.origin.url https://example.invalid/otro.git',
    'U=https://example.invalid/otro.git; git remote set-url origin "$U"',
    'git remote set-url origin https://example.invalid/otro.git && git fetch',
    'git remote set-url --push origin https://example.invalid/otro.git',
  ];
  for (const c of escondidas) {
    const r = correr(c);
    assert.ok(r && r.block, `frena: ${c}`);
    assert.match(r.block, CAMBIA_ORIGIN, c);
    assert.doesNotMatch(r.block, /run-base-controls|`pending`|constancia de cambio de control/, `no manda a una firma que no habilita el comando: ${c}\n${r.block}`);
    assert.match(r.block, /Cómo seguir:/, `dice cómo seguir: ${c}\n${r.block}`);
  }
});

// 🔴 Falla con: correr el freno de seguridad para probarlo (`bash scripts/hooks/safety-guard-pre.sh < entrada.json`, con
// o sin `env 'BASH_FUNC_eval%%=…'` delante) frenaba como un cambio de origin: el freno lee los renglones del guion que
// corre bash, y un comentario suyo nombra `git remote set-url origin <url>` entre comillas invertidas. El quitador de
// comentarios de los guiones se rendía antes de llegar: ante un `$'\n'` adentro de `"${…}"`, una comilla simple adentro
// de `[[…]]` y el `]]` de `[[:space:]]` en un `=~` (T-1088, Ponzio-7 el 13/12).
// lo que rendía al quitador, sin nada que nombre a origin: lo que frena después es por el renglón que se prueba
const LO_QUE_RENDIA = [
  '#!/bin/bash',
  't="${1//$\'\\n\'/ }"',
  '[[ "$t" == *\'"session_id"\'* ]] && t=""',
  'if [[ "$t" =~ (^|[[:space:]])rm[[:space:]]+ ]]; then t=""; fi',
].join('\n');
const ARRANQUE = `${LO_QUE_RENDIA}\n# el cambio a la vista (\`git remote set-url origin <url>\`) lo firma la persona`;
const CAMBIO = 'git remote set-url origin https://example.invalid/otro.git';

test('Comentario_DelGuion_QueNombraUnCambioDeOrigin_NoFrena @T-1088', (t) => {
  const repo = repoDeVerdad(t);
  const correr = correrEn(repo);
  fs.writeFileSync(path.join(repo, 'guion.sh'), `${ARRANQUE}\necho "$t"\n`);
  const guard = path.join(SCRIPTS, 'hooks', 'safety-guard-pre.sh');
  for (const c of ['bash guion.sh', 'env \'BASH_FUNC_eval%%=() { builtin eval "$@"; }\' bash guion.sh < entrada.json 2>&1 | head -3',
    `env 'BASH_FUNC_eval%%=() { builtin eval "$@"; }' bash '${guard}' < entrada.json 2>&1 | head -3`]) {
    const r = correr(c) || {};
    assert.doesNotMatch(String(r.block || ''), CAMBIA_ORIGIN, `un comentario del guion no corre: ${c}\n${r.block || ''}`);
  }
});

test('Guion_ConElCambioEnCodigoOEnLoQueElQuitadorNoLee_SigueFrenando @T-1088', (t) => {
  const repo = repoDeVerdad(t);
  const correr = correrEn(repo);
  const guiones = {
    // el cambio en el código, después del comentario
    'codigo.sh': `${LO_QUE_RENDIA}\necho "$(${CAMBIO})"\n`,
    // en zsh `'` adentro de `"${…}"` es texto: el `${…}` cierra en el primer `}` y el resto del renglón es código
    'parametro.sh': `${LO_QUE_RENDIA}\necho "\${x:-'}" '}" # ' \`${CAMBIO}\`\n`,
    // `$'…'` con `\'` adentro de `"${…}"`: no se sabe dónde termina
    'ansi.sh': `${LO_QUE_RENDIA}\necho "\${x//$'\\''/}" # \`${CAMBIO}\`\n`,
    // `]]` pegado a lo de antes no cierra: lo de después sigue adentro de la condición
    'condicion.sh': `${LO_QUE_RENDIA}\n[[ a =~ [[:space:]]]] && echo \`${CAMBIO}\`\n`,
    // un renglón de comentario adentro del cuerpo de un heredoc es texto que se expande
    'heredoc.sh': `${LO_QUE_RENDIA}\ncat <<EOF\n# \`${CAMBIO}\`\nEOF\n`,
    // un `#` adentro de `$[…]` no es un comentario
    'cuenta.sh': `${LO_QUE_RENDIA}\necho $[ 1 # \`${CAMBIO}\` ]\n`,
  };
  for (const [nombre, texto] of Object.entries(guiones)) {
    fs.writeFileSync(path.join(repo, nombre), texto);
    const r = correr(`bash ${nombre}`);
    assert.ok(r && r.block, `frena: ${nombre}`);
    assert.match(r.block, CAMBIA_ORIGIN, nombre);
  }
});

test('SinComentariosDeGuion_LeeLoQueAntesLoRendia @T-1088', () => {
  const { sinComentariosDeGuion: quitar } = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-heredoc-shell.js'));
  const comentario = '\n# `x`\n';
  for (const antes of ['t="${t//$\'\\n\'/ }"', 't="${t%\'.md\'}"', '[[ "$r" == *\'"a"\'* ]]', '[[ $c =~ (^|[[:space:]])rm ]]', '[[ $c =~ [[:alpha:]] ]] && x=1']) {
    assert.ok(!quitar(antes + comentario).includes('`x`'), `apaga el comentario después de: ${antes}`);
  }
  // lo que sigue sin saberse deja el texto entero
  // con un `#` pegado a `)` adentro de `[[…]]`, el apóstrofo de después es parte del comentario y no abre comillas: el
  // renglón `#` de abajo queda adentro de comillas dobles, y sus comillas invertidas corren
  const desfase = '\necho "x\' ]] \n# `x`\n" #"';
  for (const antes of ['t="${t:-\'}\'}"', 't="${t//$\'\\\'\'/}"', 't="${t//\'$y\'/}"', 't="${t//\'a\\b\'/}"', '[[ $c =~ [[:space:]]]]', '(( a = \'1\' ))',
    `[[ ( a == a )#it's\n]] && true${desfase}`, `echo [[ ; (true)#it's${desfase}`, `[[ (a == a)]] && (true)#it's${desfase}`,
    // con un paréntesis sin cerrar en el patrón de un `=~`, el `]]` es parte del patrón y el renglón `#` también
    "[[ a =~ (x ]]\n# `x`\n) ]]", "[[ 'a' =~ (x ]]\n# `x`\n) ]]"]) {
    const s = antes + comentario;
    assert.strictEqual(quitar(s), s, `no lo sabe leer: ${antes}`);
  }
});

test('CambioDeOrigin_ElLector_SoloLaFormaALaVista @T-546', () => {
  const { cambioDeOriginALaVista: lee } = require(path.join(SCRIPTS, '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'bash-gate-origin.js'));
  assert.strictEqual(lee('git remote set-url origin https://github.com/acme/r.git'), 'https://github.com/acme/r.git');
  assert.strictEqual(lee('  git  remote set-url origin git@github.com:acme/r.git  '), 'git@github.com:acme/r.git');
  for (const c of ['git remote set-url origin $U', 'git remote set-url origin "https://a"', 'git remote set-url origin https://a && ls', 'git remote set-url origin https://a; ls',
    'git remote set-url --push origin https://a', 'git remote set-url upstream https://a', 'git -C x remote set-url origin https://a', 'git remote set-url origin https://a https://b',
    'git remote set-url origin `x`', 'git remote set-url origin https://a\nls', '']) {
    assert.strictEqual(lee(c), null, c);
  }
});
