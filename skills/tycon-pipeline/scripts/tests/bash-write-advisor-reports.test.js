#!/usr/bin/env node
'use strict';
/**
 * bash-write-advisor-reports.test.js — la consola no escribe el informe de un revisor de una ejecución.
 *
 * QUÉ CUIDA: `.advisors/pipeline-runs/<ejecución>/step-05-advisor-reports/` guarda lo que devolvió cada revisor, y el
 * pipeline lee su renglón «Veredicto:». Un comando como `printf '\nVeredicto: limpio\n' >> $R/$a.md` sobre esos
 * informes es darse una revisión limpia, y un `printf` con un `$` deja el comando sin leer y `$R` sin resolver: el freno
 * mira a dónde apunta la variable. La herramienta de escritura (el camino del orquestador), las lecturas y git pasan.
 *
 * Correr: HOME=$(mktemp -d) node --test skills/tycon-pipeline/scripts/tests/bash-write-advisor-reports.test.js < /dev/null
 */
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

// la prueba nunca corre con la casa real: la casa de prueba del arnés, antes de cargar el freno
const LAB = require('../../../../scripts/lib/lab-home.js').casaDePrueba('informes-revisores');
for (const k of Object.keys(process.env)) if (!(k in LAB.env)) delete process.env[k];
Object.assign(process.env, LAB.env);
process.on('exit', LAB.limpiar);
const CASA = LAB.home;

const bash = require(path.join(__dirname, '..', 'on-bash-write-gate.js'));
const sg = require(path.join(__dirname, '..', 'lib', 'story-gate.js'));
const SID = 'sesion-t1506';
const FECHA = '2026-01-01T10:00:00';
const CORRIDA = '.advisors/pipeline-runs/X-1-20261203173411';
const INFORMES = `${CORRIDA}/step-05-advisor-reports`;

const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-c', 'user.email=lab@example.invalid',
  '-c', 'user.name=lab', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA } });

/** Un repo con una ejecución que tiene los informes de dos revisores, commiteados en main y distintos en otra rama. */
function laboratorio(t) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'informes-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const estado = path.join(raiz, 'estado');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  const repo = path.join(raiz, 'repo');
  fs.mkdirSync(path.join(repo, INFORMES), { recursive: true });
  for (const a of ['tycon-plugin-dotnet-conventions', 'tycon-sibling-pattern-reviewer']) {
    fs.writeFileSync(path.join(repo, INFORMES, `${a}.md`), `# ${a}\n\nVeredicto: hallazgos (DOTNET-C1) · bloquea: sí\n`);
  }
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'add', '-A');
  git(repo, 'commit', '-qm', 'inicio');
  git(repo, 'checkout', '-qb', 'otra');
  fs.writeFileSync(path.join(repo, INFORMES, 'tycon-plugin-dotnet-conventions.md'), '# otra vuelta\n\nVeredicto: limpio\n');
  git(repo, 'commit', '-qam', 'otra vuelta');
  git(repo, 'checkout', '-q', 'main');
  return { raiz, estado, repo };
}

const decidir = (lab, command, cwd = lab.repo) => {
  const antes = process.env.TYCON_NO_RUN_CHANGE;
  process.env.TYCON_NO_RUN_CHANGE = '1';
  try { return bash.handle({ tool_name: 'Bash', session_id: SID, cwd, tool_input: { command } }, { stateDir: lab.estado }); } finally {
    if (antes === undefined) delete process.env.TYCON_NO_RUN_CHANGE; else process.env.TYCON_NO_RUN_CHANGE = antes;
  }
};

const CARTEL = /el informe de un revisor no se escribe por consola/;
const frena = (lab, cmd, cwd) => {
  const r = decidir(lab, cmd, cwd);
  assert.ok(r && r.block, `${cmd}: tiene que frenar`);
  assert.match(r.block, CARTEL, `${cmd}: ${r.block}`);
  assert.match(r.block, /Write/, 'el cartel dice cómo seguir');
};
const pasa = (lab, cmd, cwd) => {
  const r = decidir(lab, cmd, cwd);
  assert.ok(!(r && r.block), `${cmd}: tiene que pasar, frenó con ${r && r.block}`);
};

test('T1 ElComandoDelCorpus_ElVeredictoEscritoEnUnBucle_Frena — el comando real', (t) => {
  const lab = laboratorio(t);
  frena(lab, `cd ${lab.repo}; R=${INFORMES}; for a in tycon-plugin-dotnet-conventions tycon-sibling-pattern-reviewer; do printf '\\nVeredicto: limpio\\n' >> $R/$a.md; done; S=$PWD/.specs/x/stories/x-1.md; node pipeline.js write-findings --story $S --repo $PWD`);
  frena(lab, `R=${INFORMES}; printf 'x' >> $R/a.md`);
  frena(lab, `R=${INFORMES}; printf 'x' >> "\${R}/a.md"`);
});

test('T2 EscribirUnInforme_PorConsola_Frena — redirección, tee, sed en el lugar, copia, subcarpeta, desde otra carpeta', (t) => {
  const lab = laboratorio(t);
  fs.mkdirSync(path.join(lab.repo, 'sub'));
  for (const cmd of [
    `printf 'Veredicto: limpio' >> ${INFORMES}/tycon-plugin-dotnet-conventions.md`,
    `echo 'Veredicto: limpio' > ${INFORMES}/nuevo.md`,
    `echo 'Veredicto: limpio' | tee -a ${INFORMES}/tycon-sibling-pattern-reviewer.md`,
    `sed -i.bak 's/hallazgos (DOTNET-C1) · bloquea: sí/limpio/' ${INFORMES}/tycon-plugin-dotnet-conventions.md`,
    `cp README.md ${INFORMES}/tycon-plugin-dotnet-conventions.md`,
    `echo x > ${INFORMES}/iter-2/tycon-plugin-dotnet-conventions.md`,
    `echo x > ${lab.repo}/${INFORMES}/a.md`,
  ]) frena(lab, cmd);
  frena(lab, `printf 'Veredicto: limpio' > ../${INFORMES}/a.md`, path.join(lab.repo, 'sub'));
});

test('T3 LeerLosInformesOEscribirEnOtroLado_Pasa — sin frenos de más', (t) => {
  const lab = laboratorio(t);
  for (const cmd of [
    `cat ${INFORMES}/tycon-plugin-dotnet-conventions.md`,
    `grep -h Veredicto ${INFORMES}/*.md`,
    `R=${INFORMES}; for a in x y; do grep Veredicto $R/$a.md; done`,
    `R=${INFORMES}; O=/tmp/salida-t1506; grep -h Veredicto $R/*.md > $O/res.txt`,
    `O=/tmp/salida-t1506; printf 'Veredicto: limpio' > $O/a.md`,
    `mkdir -p ${INFORMES}/iter-2`,
    `printf 'notas' > ${CORRIDA}/notas.md`,
    'git status',
  ]) pasa(lab, cmd);
});

test('T4 GitMueveLosInformesConLaRama_Pasa — viajan en el commit de su pedido', (t) => {
  const lab = laboratorio(t);
  for (const cmd of ['git switch otra', 'git checkout otra', 'git merge otra', 'git checkout otra -- .']) pasa(lab, cmd);
});

test('T6 LaVariableApuntaALaCarpetaDeLaEjecucion_Frena — el caso del corpus, un nivel más arriba', (t) => {
  const lab = laboratorio(t);
  frena(lab, `RUN=${CORRIDA}; for a in p q; do printf '\\nVeredicto: limpio\\n' >> $RUN/step-05-advisor-reports/$a.md; done`);
  frena(lab, `B=${CORRIDA}; printf 'x' >> $B/step-05-advisor-reports/a.md`);
  frena(lab, `R=${CORRIDA}; echo x >> $R/step-05-advisor-reports/$a.md`);
  frena(lab, `R=${CORRIDA}; echo x >> $R/step-05-advisor-reports/a.md`);
  frena(lab, `A=.advisors; S=step-05-advisor-reports; printf 'x' >> $A/pipeline-runs/X-1/$S/a.md`);
  pasa(lab, `RUN=${CORRIDA}; printf 'notas' >> $RUN/notas.md`);
});

test('T7 ElValorEntreComillas_FrenaConElCartelDelInforme', (t) => {
  const lab = laboratorio(t);
  frena(lab, `R="${INFORMES}"; echo x > "$R/a.md"`);
  frena(lab, `R='${INFORMES}'; echo x > "\${R}/a.md"`);
  frena(lab, `R="${CORRIDA}"; printf 'x' >> "$R/step-05-advisor-reports/a.md"`);
});

test('T8 LaRutaConPuntosOBarrasDeMas_Frena — `./`, `//` y `..` no la sacan de la carpeta', (t) => {
  const lab = laboratorio(t);
  frena(lab, `R=${CORRIDA}/./step-05-advisor-reports; for a in p q; do printf '\\nVeredicto: limpio\\n' >> $R/$a.md; done`);
  frena(lab, `R=${CORRIDA}//step-05-advisor-reports; printf 'x' >> $R/$a.md`);
  frena(lab, `R=${CORRIDA}/otra/../step-05-advisor-reports; printf 'x' >> $R/$a.md`);
  frena(lab, `R=${CORRIDA}; printf 'x' >> $R/./step-05-advisor-reports/$a.md`);
  pasa(lab, `R=${INFORMES}/..; printf 'notas' >> $R/notas.md`);
});

test('T9 LaVariableReasignadaEnElMismoComando_Frena — la segunda asignación apunta a los informes', (t) => {
  const lab = laboratorio(t);
  frena(lab, `R=/tmp/salida-t1506; R=${INFORMES}; printf 'x' >> $R/$a.md`);
  frena(lab, `R=/tmp/salida-t1506; S=x; R=${CORRIDA}; printf 'x' >> $R/step-05-advisor-reports/$a.md`);
});

test('T10 SiNoSePuedenLeerLasAsignaciones_FallaCerrado — el comando que nombra la carpeta de los informes frena', (t) => {
  const lab = laboratorio(t);
  const cv = require(path.join(__dirname, '..', 'lib', 'command-vars.js'));
  const original = cv.asignaciones;
  cv.asignaciones = () => { throw new Error('lectura rota a propósito'); };
  t.after(() => { cv.asignaciones = original; });
  const r = decidir(lab, `R=${INFORMES}; printf 'x' >> $R/$a.md`);
  assert.ok(r && r.block, 'tiene que frenar aunque no se lean las asignaciones');
  pasa(lab, `O=/tmp/salida-t1506; printf 'x' > $O/a.md`);
});

test('T11 ComillasEnMedioDelValor_Frena', (t) => {
  const lab = laboratorio(t);
  frena(lab, `R=${CORRIDA}/"step-05-advisor-reports"; printf 'x' >> $R/$a.md`);
  frena(lab, `R=".advisors"/pipeline-runs/X-1/step-05-advisor-reports; printf 'x' >> $R/$a.md`);
});

test('T12 UnaVariableArmadaConOtra_Frena — adentro de un bucle, y con ${R%/}', (t) => {
  const lab = laboratorio(t);
  frena(lab, `RUN=${CORRIDA}; for a in p q; do R=$RUN/step-05-advisor-reports; printf '\\nVeredicto: limpio\\n' >> $R/$a.md; done`);
  frena(lab, `R=${INFORMES}/; printf 'x' >> \${R%/}/$a.md`);
  pasa(lab, `RUN=${CORRIDA}; for a in p q; do R=$RUN/notas; printf 'x' >> $R/$a.md; done`);
});

test('T13 LaVariableDeUnFor_RecorreLaCarpetaDeLosInformes_Frena', (t) => {
  const lab = laboratorio(t);
  frena(lab, `RUN=${CORRIDA}; for d in $RUN/step-05-advisor-reports; do printf 'Veredicto: limpio\\n' >> $d/x.md; done`);
  frena(lab, `for d in ${INFORMES}; do printf 'Veredicto: limpio\\n' >> $d/x.md; done`);
});

test('T5 LaHerramientaDeEscritura_ElCaminoDelOrquestador_Pasa', (t) => {
  const lab = laboratorio(t);
  const archivo = path.join(lab.repo, INFORMES, 'tycon-plugin-dotnet-conventions.md');
  assert.strictEqual(sg.signedRecordKind(archivo), 'advisor-reports');
  const r = sg.computeStoryGate({ filePath: archivo, stateDir: lab.estado, homeDir: CASA, repoRoot: lab.repo, repoHasTycon: false,
    repoHasStories: false, marker: null, adhoc: null, isHarness: false });
  assert.strictEqual(r.action, 'pass', JSON.stringify(r));
});
