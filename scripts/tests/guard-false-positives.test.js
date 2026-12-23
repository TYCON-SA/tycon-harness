#!/usr/bin/env node
/**
 * guard-false-positives.test.js — los falsos positivos del freno de escritura por consola vistos el 3/12, cada uno con
 * lo malo que tiene que seguir frenando.
 *
 * Criterio del dueño: el freno es contra errores, no contra atacantes. Se afloja sólo lo que apareció en un comando real
 * de una sesión, y cada caso trae al lado la forma que sigue frenando. Las tarjetas del tablero: T-411 (borrado del
 * estado) y T-412 (historia escrita por consola).
 *
 * Todo corre con una casa de prueba (HOME de mkdtemp) cuyo estado vive en `<casa>/.tycon/state`, la forma de esta Mac.
 * Correr: node --test scripts/tests/guard-false-positives.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { sh } = require('./lib/shell-path.js');

const ROOT = path.resolve(__dirname, '..', '..');
const GATE = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'on-bash-write-gate.js');
const HISTORIA = '---\nstory: "2.3"\nstatus: ready-for-dev\n---\n# Historia\n';

/**
 * Una casa de prueba con el estado en `<padre>/state` (por defecto `.tycon/state`, con una ejecución abierta), un repo con
 * una historia y un laboratorio.
 */
function lugar(padre = '.tycon') {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'frenos-fp-')));
  const casa = path.join(base, 'casa');
  const estado = path.join(casa, padre, 'state');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.writeFileSync(path.join(estado, 'active', 'otra.json'), '{}');
  const repo = path.join(base, 'repo');
  fs.mkdirSync(path.join(repo, '.git'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'specs', 'story-2.3.md'), HISTORIA);
  fs.writeFileSync(path.join(repo, 'scripts', 'a.js'), 'const x = 1;\n');
  fs.writeFileSync(path.join(repo, 'notas.txt'), 'x = 1\n');
  fs.writeFileSync(path.join(repo, 'informe.md'), '# informe\nla línea A487\n');
  const lab = path.join(base, 'lab');
  fs.mkdirSync(lab);
  return { base, casa, estado, repo, lab };
}

/** El freno de escritura por consola con la casa de prueba: true si frena. */
function frena(l, command, cwd) {
  const antes = process.env.HOME;
  process.env.HOME = l.casa;
  try {
    const gate = require(GATE);
    const r = gate.handle({ tool_name: 'Bash', tool_input: { command }, cwd, session_id: 'prueba' }, { stateDir: l.estado, installedRoots: [] });
    return !!(r && r.block);
  } finally { process.env.HOME = antes; }
}

// ── T-411: el borrado del estado ─────────────────────────────────────────────────────────────────────────────────────

// 🔴 Falla con el freno de antes: con el estado en `~/.tycon/state`, el nombre que buscaba en los textos era `state`, una
// palabra común (`preserve.*state` en un `git grep`, `$J/ensayo/state` en un laboratorio); y `texto.replace(viejo,
// nuevo)` de python contaba como mover un archivo, como `os.replace`.
test('T1 BorradoDelEstado_LecturasYLaboratorios_Pasan', () => {
  const l = lugar();
  try {
    for (const c of [
      // Fable (A9): buscar en el código cómo se borra el estado
      'git grep -n -e "rmSync(.*stateDir" -e "rm -rf.*tycon-pipeline" -e "STATE_KEEP\\|preserve.*state" HEAD -- scripts',
      // Riquelme2: un ensayo del tablero en una carpeta temporal con su propio estado
      `J=${l.lab}; rm -rf $J/ensayo && mkdir -p $J/ensayo/state/coordination && node board.js check --state-dir $J/ensayo/state`,
      // Aimar2: leer un registro del estado con python
      `cd ${l.estado}; grep "BMAD-C1" frenos.jsonl | python3 -c "import sys,json; print(sum(1 for _ in sys.stdin))"`,
      // Gallardo: un heredoc a python que reemplaza un texto en una guía que nombra la carpeta del estado
      "python3 - <<'EOF'\np='guia.md'; s=open(p).read(); s=s.replace('<carpeta del estado>/engram-backups', 'la carpeta del estado'); open(p,'w').write(s)\nEOF",
    ]) assert.strictEqual(frena(l, c, l.repo), false, c);
  } finally { fs.rmSync(l.base, { recursive: true, force: true }); }
});

test('T2 BorradoDelEstado_LoQueBorraOMueveElEstado_SigueFrenando', () => {
  const l = lugar();
  try {
    for (const c of [
      `rm -rf ${l.estado}/active`,
      `rm -rf ${l.estado}`,
      `mv ${l.estado}/active /tmp/otro`,
      'rm -rf ~/.tycon/state/active',
      `cd ${path.dirname(l.estado)} && rm -rf state`,
      `python3 -c "import os; os.replace('${l.estado}/active/otra.json', '/tmp/x.json')"`,
      `python3 -c "import shutil; shutil.rmtree('${l.estado}/active')"`,
      // la revisión de Fable: con la carpeta de arriba nombrada, `state` suelto sigue siendo la carpeta del estado
      'cd ~/.tycon\nrm -rf state',
      'cd ~/.tycon || exit 1; rm -rf state',
      '(cd ~/.tycon && mv state state.old)',
      'pushd ~/.tycon; rm -rf state',
      "bash -c 'cd ~/.tycon && rm -rf state'",
      `python3 -c "import os,shutil; shutil.rmtree(os.path.join(os.environ['HOME'], '.tycon', 'state', 'active'))"`,
      `node -e "require('fs').rmSync(require('path').join(require('os').homedir(), '.tycon', 'state'), {recursive: true})"`,
    ]) assert.strictEqual(frena(l, c, l.repo), true, c);
  } finally { fs.rmSync(l.base, { recursive: true, force: true }); }
});

// ── T-412: una historia no se escribe por consola ────────────────────────────────────────────────────────────────────

// 🔴 Falla con el freno de antes: (1) `sed -n "$(…)p"` (imprimir el renglón que encuentra un grep) no se leía, se tomaba
// como un guion que podía escribir y frenaba por las historias de la carpeta; (2) un `for` en cualquier lugar del comando
// descartaba la forma «un sed que nombra su archivo», aunque el sed no tuviera nada del `for`.
test('T3 HistoriaPorConsola_LecturasYEdicionesQueNombranSuArchivo_Pasan', () => {
  const l = lugar();
  try {
    for (const c of [
      // Sabella: imprimir la fila que encuentra un grep, en una carpeta con historias
      `cd ${l.repo}/specs; sed -n "$(grep -n '^# Historia' story-2.3.md | cut -d: -f1)p" story-2.3.md | cut -c1-60`,
      'sed -n "$(grep -n A487 informe.md | cut -d: -f1),$(grep -c . informe.md)p" informe.md',
      // Aimar2: un sed -i sobre un archivo que no es una historia, y en el mismo comando un for que mide
      `cd ${l.repo}; sed -i.bak "s/x = 1/x = 2/" notas.txt; for i in $(seq 1 3); do echo $i; done`,
    ]) assert.strictEqual(frena(l, c, l.repo), false, c);
  } finally { fs.rmSync(l.base, { recursive: true, force: true }); }
});

// ── T-416: una constancia no se escribe a mano ──────────────────────────────────────────────────────────────────────

// 🔴 Falla con el freno de antes: copiar un repo entero a un laboratorio en la carpeta temporal (`cp -R repo mut` en
// /private/tmp, la revisión de Fable de la A9) frenaba porque la copia trae sus constancias. El dueño decidió el 4/12
// eximir las carpetas temporales fuera de todo repo (cambia la A358, que eximía sólo la Papelera). Adentro de un repo,
// o con un destino armado que no se puede leer tal cual, sigue frenando.
test('T5 Constancias_CopiaDeUnRepoAUnLaboratorio_PasaYAdentroFrena', () => {
  const l = lugar();
  try {
    const fuente = path.join(l.lab, 'repo');
    fs.mkdirSync(path.join(fuente, '.git'), { recursive: true });
    fs.mkdirSync(path.join(fuente, '.github', 'control-changes'), { recursive: true });
    fs.writeFileSync(path.join(fuente, '.github', 'control-changes', 'abc.json'), '{}');
    // las rutas, como las escribe un agente en un comando (`sh`): en Windows, con `/`
    assert.strictEqual(frena(l, sh`cd ${l.lab} && cp -R repo mut`, l.repo), false, 'copia a un laboratorio');
    assert.strictEqual(frena(l, sh`rsync -a ${fuente}/ ${l.lab}/otra/`, l.repo), false, 'rsync a un laboratorio');
    assert.strictEqual(frena(l, sh`cp -R ${fuente}/. .`, l.repo), true, 'lo de adentro de la copia, a la raíz de un repo');
    assert.strictEqual(frena(l, sh`cp -R ${fuente}/.github .`, l.repo), true, 'su carpeta .github, a un repo');
    assert.strictEqual(frena(l, sh`cp -R ${fuente} ${l.repo}/sub`, l.repo), true, 'la copia entera, adentro de un repo');
    assert.strictEqual(frena(l, sh`cp -R ${fuente} ${l.repo}/$(echo sub)`, l.repo), true, 'a un destino armado');
    // la revisión de Fable: pasar por /tmp y, en el mismo comando, traer lo copiado a un repo
    const m = path.join(l.lab, 'm');
    assert.strictEqual(frena(l, sh`cp -R ${fuente} ${m} && cp -R ${m}/. .`, l.repo), true, 'por /tmp y de vuelta a un repo');
    assert.strictEqual(frena(l, sh`cp -R ${fuente} ${m}; rsync -a ${m}/.github ${l.repo}/`, l.repo), true, 'por /tmp y rsync a un repo');
    assert.strictEqual(frena(l, sh`cp -R ${fuente} ${m} && ls ${m}`, l.repo), false, 'por /tmp y después sólo lo mira');
  } finally { fs.rmSync(l.base, { recursive: true, force: true }); }
});

test('T4 HistoriaPorConsola_LoQueEscribeUnaHistoria_SigueFrenando', () => {
  const l = lugar();
  try {
    for (const c of [
      `cd ${l.repo}/specs; sed -n "$(echo 1)w story-2.3.md" informe.md`,
      `cd ${l.repo}/specs; sed -i.bak "s/ready-for-dev/done/" story-2.3.md`,
      `cd ${l.repo}; for f in specs/*.md; do sed -i.bak "s/ready-for-dev/done/" "$f"; done`,
      `cd ${l.repo}; sed -i.bak "s/a/b/" scripts/a.js; for f in specs/story-2.3.md; do perl -pi -e "s/ready-for-dev/done/" $f; done`,
    ]) assert.strictEqual(frena(l, c, l.repo), true, c);
  } finally { fs.rmSync(l.base, { recursive: true, force: true }); }
});

// T6 BorradoDelEstado_CarpetaDeArribaConSignosDeExpresion_SigueFrenando
// 🔴 Falla con el freno de antes: el nombre de la carpeta de arriba del estado entraba a una expresión con sólo los
// puntos escapados (CodeQL js/incomplete-sanitization). Con un paréntesis la expresión no se armaba, y con una barra
// invertida o un más buscaba otro nombre: `state` suelto, con esa carpeta nombrada, dejaba de frenar.
test('T6 BorradoDelEstado_CarpetaDeArribaConSignosDeExpresion_SigueFrenando', () => {
  for (const padre of ['.ty(con', 'mi\\yo', 'a+b']) {
    const l = lugar(padre);
    try {
      for (const c of [`cd ~/'${padre}'\nrm -rf state`, `bash -c "cd ~/'${padre}' && rm -rf state"`]) {
        assert.strictEqual(frena(l, c, l.repo), true, `${padre}: ${c}`);
      }
      // un nombre parecido no es esa carpeta: `state` suelto es de otra
      const otro = padre.replace(/[^a-z]/g, '');
      assert.strictEqual(frena(l, `cd /tmp/${otro} && rm -rf state`, l.repo), false, `${padre}: otra carpeta`);
    } finally { fs.rmSync(l.base, { recursive: true, force: true }); }
  }
});
