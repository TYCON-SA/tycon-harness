'use strict';
// planning-controls.test.js — los controles de planificación sin BMAD (historia 8.324): un PRD no se aprueba sin la
// validación de otro agente, y cada documento de planificación dice en su cabecera su método y su proceso.
// Cada caso arma un repo de juguete en una carpeta temporal (con una carpeta .git, que es lo que busca la raíz) y llama al
// handler como lo llama el despachador. Nada lee la casa real.
// Correr: cd skills/tycon-pipeline/scripts/tests && HOME=$(mktemp -d) node --test planning-controls.test.js < /dev/null

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { handle } = require(path.join(__dirname, '..', 'on-planning-artifact.js'));

function repo(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'planning-controls-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  fs.mkdirSync(path.join(d, '.git'));
  fs.mkdirSync(path.join(d, 'specs', 'planning-artifacts'), { recursive: true });
  return d;
}
const cabecera = (campos) => `---\n${Object.entries(campos).map(([k, v]) => `${k}: ${v}`).join('\n')}\n---\n\n# Documento\n`;
const escribir = (archivo, contenido) => { fs.mkdirSync(path.dirname(archivo), { recursive: true }); fs.writeFileSync(archivo, contenido); };
const write = (file_path, content) => handle({ tool_name: 'Write', tool_input: { file_path, content } });
// la huella del flujo de validación de BMAD que traen sus informes (A318)
const HUELLA = { validationStepsCompleted: "['step-v-01-discovery', 'step-v-02-format-detection']" };
const COMPLETA = { metodo: 'sin-bmad', proceso: 'relevamiento, borrador y validación' };

test('T1 PrdAprobado_SinValidacion_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  for (const estado of [{ estado: 'aprobado' }, { status: 'approved' }]) {
    const r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', ...estado }));
    assert.ok(r && r.block, JSON.stringify(r));
    assert.match(r.block, /validacion:/);
  }
  escribir(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a' }));
  const r = handle({ tool_name: 'Edit', tool_input: { file_path: prd, old_string: 'escrito_por: agente-a', new_string: 'escrito_por: agente-a\nestado: aprobado' } });
  assert.ok(r && r.block, 'una edición que lo aprueba también frena');
});

test('T2 PrdAprobado_InformeQueNoVale_Frena @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  const informe = path.join(d, 'specs', 'planning-artifacts', 'prd-validacion.md');
  const aprobado = (extra) => write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', ...extra }));
  assert.match(aprobado({ validacion: 'specs/planning-artifacts/no-existe.md' }).block, /no existe/);
  assert.match(aprobado({ validacion: '../afuera.md' }).block, /sale del repo/);
  escribir(informe, cabecera({ fecha: '2026-11-21' }));
  assert.match(aprobado({ validacion: 'specs/planning-artifacts/prd-validacion.md' }).block, /validado_por:/);
  escribir(informe, cabecera({ validado_por: ' Agente-A ' }));
  assert.match(aprobado({ validacion: 'specs/planning-artifacts/prd-validacion.md' }).block, /el mismo que lo escribió/);
  escribir(informe, cabecera({ validado_por: 'agente-b' }));
  const sinAutor = write(prd, cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validacion.md' }));
  assert.match(sinAutor.block, /falta escrito_por:/);
  const fuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'planning-sin-repo-')));
  t.after(() => fs.rmSync(fuera, { recursive: true, force: true }));
  const r = write(path.join(fuera, 'specs', 'planning-artifacts', 'prd.md'), cabecera({ ...COMPLETA, escrito_por: 'a', estado: 'aprobado', validacion: 'x.md' }));
  assert.match(r.block, /raíz del repo/);
});

test('T3 PrdAprobado_InformeDeOtroOBmad_Pasa @story-8.324 @ac-3', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  escribir(path.join(d, 'specs', 'planning-artifacts', 'prd-validacion.md'), cabecera({ validado_por: 'agente-b' }));
  let r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validacion.md' }));
  assert.ok(!r || !r.block, JSON.stringify(r));
  escribir(path.join(d, 'specs', 'planning-artifacts', 'prd-validation-report.md'), cabecera({ validationTarget: "'_bmad-output/planning-artifacts/prd.md'", validationDate: "'2026-03-14'", ...HUELLA }));
  r = write(prd, cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validation-report.md' }));
  assert.ok(!r || !r.block, `el informe de BMAD vale sin escrito_por: ${JSON.stringify(r)}`);
  escribir(path.join(d, 'specs', 'planning-artifacts', 'otro-report.md'), cabecera({ validationTarget: "'planning-artifacts/architecture.md'", ...HUELLA }));
  r = write(prd, cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/otro-report.md' }));
  assert.match(r.block, /otro documento/);
  r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a' }));
  assert.ok(!r || !r.block, 'sin estado: aprobado, el freno no actúa');
});

test('T4 Cabecera_SinMetodoOProceso_Avisa @story-8.324 @ac-4', (t) => {
  const d = repo(t);
  const doc = path.join(d, 'specs', 'planning-artifacts', 'notas-de-relevamiento.md');
  let r = write(doc, cabecera({ fecha: '2026-11-21' }));
  assert.ok(r && r.reminder && !r.block);
  assert.match(r.reminder, /metodo:/);
  assert.match(r.reminder, /proceso:/);
  r = write(doc, cabecera({ stepsCompleted: '[step-01]' }));
  assert.ok(r && r.reminder);
  assert.match(r.reminder, /proceso:/);
  assert.doesNotMatch(r.reminder, /falta[^\n]*metodo:/, 'la cabecera de BMAD cuenta como método');
  r = write(doc, cabecera(COMPLETA));
  assert.ok(!r || !r.reminder || !/metodo:|proceso:/.test(r.reminder), JSON.stringify(r));
});

test('T5 FueraDePlanificacion_NoActua @story-8.324 @ac-5', (t) => {
  const d = repo(t);
  assert.strictEqual(write(path.join(d, 'specs', 'otra', 'prd.md'), cabecera({ estado: 'aprobado' })), null);
  assert.strictEqual(write(path.join(d, 'specs', 'planning-artifacts', 'x.html'), '<p>estado: aprobado</p>'), null);
});

test('T6 Regla121_SigueIgual @story-8.324 @ac-5', (t) => {
  const d = repo(t);
  const r = write(path.join(d, 'specs', 'planning-artifacts', 'ux-design-specification.md'), cabecera(COMPLETA));
  assert.ok(r && r.reminder);
  assert.match(r.reminder, /Regla 12\.1/);
  const ok = write(path.join(d, 'specs', 'planning-artifacts', 'ux-design-specification.md'), cabecera({ ...COMPLETA, reconciles: '[]' }));
  assert.strictEqual(ok, null, 'con reconciles: y la cabecera completa, nada');
});

test('T11 Guia_DiceLaRegla124 @story-8.324 @ac-9', () => {
  const guia = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'guides', 'workflow-orchestration.md'), 'utf8');
  const regla = (/### Regla 12\.4[\s\S]*?(?=\n### |\n## |$)/.exec(guia) || [''])[0];
  for (const palabra of ['estado: aprobado', 'validacion:', 'validado_por:', 'escrito_por:', 'metodo:', 'proceso:', 'suggestion-choices.js', 'template:', 'status: final', 'subcarpeta']) {
    assert.ok(regla.includes(palabra), `la regla 12.4 nombra ${palabra}`);
  }
  const en = fs.readFileSync(path.join(__dirname, '..', '..', '..', '..', 'guides', 'workflow-orchestration.en.md'), 'utf8');
  const rule = (/### Rule 12\.4[\s\S]*?(?=\n### |\n## |$)/.exec(en) || [''])[0];
  for (const palabra of ['estado: aprobado', 'validado_por:', 'template:', 'status: final', 'subfolder', '_bmad-output', 'tickets/']) {
    assert.ok(rule.includes(palabra), `la regla 12.4 en inglés nombra ${palabra}`);
  }
  for (const palabra of ['_bmad-output', 'tickets/', '_bmad/config.toml', 'config.user.toml', 'status:', 'validationTarget:', 'no sabe leer', 'ruta exacta']) assert.ok(regla.includes(palabra), `la regla 12.4 nombra ${palabra}`);
  for (const palabra of ['_bmad/config.toml', 'config.user.toml', 'validationTarget:', 'cannot read', 'exact path']) assert.ok(rule.includes(palabra), `la regla 12.4 en inglés nombra ${palabra}`);
});

// Pase adversarial (21/11): en Codex un parche llega como Edit sin old_string; un comentario al final del valor y un
// BOM al comienzo no cambian lo que dice la cabecera; el informe no puede ser el mismo PRD.
test('T12 PrdAprobado_ParcheDeCodexComentariosYElMismoPrd @story-8.324 @ac-1 @ac-2', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  escribir(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'borrador' }));
  const parche = `*** Begin Patch\n*** Update File: ${prd}\n@@\n-estado: borrador\n+estado: aprobado\n*** End Patch`;
  const r = handle({ tool_name: 'Edit', tool_name_raw: 'apply_patch', tool_input: { file_path: prd, command: parche } });
  assert.ok(r && r.block, `el parche de Codex que lo aprueba frena: ${JSON.stringify(r)}`);
  const otro = `*** Begin Patch\n*** Update File: ${prd}\n@@\n-no está así\n+estado: aprobado\n*** End Patch`;
  assert.ok((handle({ tool_name: 'Edit', tool_input: { file_path: prd, command: otro } }) || {}).block, 'un parche que no aplica: se ven sus renglones nuevos');
  assert.ok(write(prd, `﻿${cabecera({ ...COMPLETA, escrito_por: 'a' })}`.replace('escrito_por: a', 'escrito_por: a\nestado: aprobado  # por la persona')).block, 'el comentario no esconde la aprobación');
  escribir(path.join(d, 'specs', 'planning-artifacts', 'informe.md'), cabecera({ validado_por: 'agente-b' }));
  const ok = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/informe.md  # el de b' }));
  assert.ok(!ok || !ok.block, `un comentario en validacion: no la rompe: ${JSON.stringify(ok)}`);
  escribir(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', validado_por: 'otro' }));
  const mismo = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', validado_por: 'otro', estado: 'aprobado', validacion: 'specs/planning-artifacts/prd.md' }));
  assert.match(mismo.block, /mismo PRD/);
});

// Pase adversarial, segunda vuelta (21/11): el parche que además renombra (`*** Move to:`), el que borra el PRD junto a
// otro archivo, el informe que llega en el mismo parche, las listas en bloque de YAML, el mismo PRD con otras
// mayúsculas y una carpeta que empieza con «..».
test('T13 PrdAprobado_ParchesDeVariosArchivosYListasDeYaml @story-8.324 @ac-1 @ac-2 @ac-4', (t) => {
  const d = repo(t);
  const dir = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(dir, 'prd.md');
  const edit = (command) => handle({ tool_name: 'Edit', tool_input: { file_path: prd, command } });
  escribir(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'borrador' }));
  assert.ok((edit(`*** Begin Patch\n*** Update File: ${prd}\n*** Move to: ${dir}/prd-v2.md\n@@\n-estado: borrador\n+estado: aprobado\n*** End Patch`) || {}).block, 'renombrar y aprobar frena');
  assert.strictEqual(edit(`*** Begin Patch\n*** Delete File: ${prd}\n*** Add File: ${d}/docs/otro.md\n+---\n+status: approved\n+---\n*** End Patch`), null, 'borrar no aprueba, y lo de otro archivo no cuenta');
  const conInforme = `*** Begin Patch\n*** Add File: ${dir}/prd-validacion.md\n+---\n+validado_por: agente-b\n+---\n*** Update File: ${prd}\n@@\n-estado: borrador\n+estado: aprobado\n+validacion: specs/planning-artifacts/prd-validacion.md\n*** End Patch`;
  const r = edit(conInforme);
  assert.ok(!r || !r.block, `el informe que llega en el mismo parche vale: ${JSON.stringify(r)}`);
  const bmad = write(path.join(dir, 'epics.md'), '---\nstepsCompleted:\n  - step-01-init\n  - step-02\nproceso:\n  - relevamiento\n  - revisión\n---\n');
  assert.ok(!bmad || !/metodo:|proceso:/.test(bmad.reminder || ''), `las listas en bloque cuentan: ${JSON.stringify(bmad)}`);
  escribir(path.join(d, '..informes', 'inf.md'), cabecera({ validado_por: 'agente-b' }));
  const puntos = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: '..informes/inf.md' }));
  assert.ok(!puntos || !puntos.block, `una carpeta que empieza con «..» está adentro: ${JSON.stringify(puntos)}`);
  escribir(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', validado_por: 'otro' }));
  const mayus = path.join(dir, 'PRD.md');
  if (fs.existsSync(mayus)) {
    const m = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', validado_por: 'otro', estado: 'aprobado', validacion: 'specs/planning-artifacts/PRD.md' }));
    assert.match(m.block, /mismo PRD/);
  }
});

// ── BMAD 7: escribe cada documento en su subcarpeta (`prd-x/prd-x.md`, con la iniciativa en dos niveles), marca
//    `status: final` cuando lo termina y se reconoce por `template:` ─────────────────────────────────────────────────
const V7 = { title: 'Turnos', template: 'prd', agents: '[bmad-agent-pm]', status: 'final', mode: 'fast' };

test('T14 Bmad7_PrdEnSubcarpeta_AprobadoSinValidacion_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  for (const rel of ['prd-turnos/prd-turnos.md', 'initiative-turnos/prd-turnos/prd-turnos.md']) {
    const prd = path.join(d, 'specs', 'planning-artifacts', rel);
    const r = write(prd, cabecera({ ...V7, ...COMPLETA, estado: 'aprobado' }));
    assert.ok(r && r.block, `${rel}: ${JSON.stringify(r)}`);
    assert.match(r.block, /validacion:/);
  }
});

test('T15 Bmad7_StatusFinal_NoEsAprobado @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd-turnos', 'prd-turnos.md');
  const r = write(prd, cabecera({ ...V7, ...COMPLETA }));
  assert.ok(!r || !r.block, `«final» en la 7 es documento terminado, no aprobado por otro: ${JSON.stringify(r)}`);
});

test('T16 Bmad7_SeReconocePorTemplate_ElPrdAunqueElNombreNoLoDiga @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const doc = path.join(d, 'specs', 'planning-artifacts', 'turnos', 'turnos.md');
  const r = write(doc, cabecera({ ...V7, ...COMPLETA, estado: 'aprobado' }));
  assert.ok(r && r.block, `un documento con template: prd es un PRD: ${JSON.stringify(r)}`);
  const arq = write(path.join(d, 'specs', 'planning-artifacts', 'arch-turnos', 'arch-turnos.md'), cabecera({ template: 'arch-spine', ...COMPLETA, estado: 'aprobado' }));
  assert.ok(!arq || !arq.block, 'una arquitectura aprobada no pide la validación del PRD');
});

test('T17 Bmad7_InformeDeLaPropia7SinCabecera_NoVale_YElDeOtroAgenteSi @story-8.324 @ac-2 @ac-3', (t) => {
  const d = repo(t);
  const carpeta = path.join(d, 'specs', 'planning-artifacts', 'prd-turnos');
  const prd = path.join(carpeta, 'prd-turnos.md');
  // el informe que deja la 7: sin cabecera y del mismo agente
  escribir(path.join(carpeta, 'review-rubric.md'), '# Informe de validación — PRD Turnos\n\nVeredicto: listo.\n');
  const r = write(prd, cabecera({ ...V7, ...COMPLETA, escrito_por: 'bmad-agent-pm', estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-turnos/review-rubric.md' }));
  assert.match(r.block, /validado_por:/);
  escribir(path.join(carpeta, 'validacion-propia.md'), cabecera({ validado_por: 'bmad-agent-pm' }));
  const propia = write(prd, cabecera({ ...V7, ...COMPLETA, escrito_por: 'bmad-agent-pm', estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-turnos/validacion-propia.md' }));
  assert.match(propia.block, /el mismo que lo escribió/);
  escribir(path.join(carpeta, 'validacion-otro.md'), cabecera({ validado_por: 'bmad-agent-architect' }));
  const ok = write(prd, cabecera({ ...V7, ...COMPLETA, escrito_por: 'bmad-agent-pm', estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-turnos/validacion-otro.md' }));
  assert.ok(!ok || !ok.block, JSON.stringify(ok));
});

test('T18 Bmad7_TemplateCuentaComoMetodo @story-8.324 @ac-4', (t) => {
  const d = repo(t);
  const r = write(path.join(d, 'specs', 'planning-artifacts', 'ux-turnos', 'EXPERIENCE.md'), cabecera({ template: 'ux-quick', status: 'final' }));
  assert.ok(r && r.reminder, JSON.stringify(r));
  assert.match(r.reminder, /proceso:/);
  assert.doesNotMatch(r.reminder, /falta[^\n]*metodo:/, 'la cabecera de BMAD 7 cuenta como método');
});

test('T19 Bmad7_FueraDePlanificacion_SigueSinActuar @story-8.324 @ac-5', (t) => {
  const d = repo(t);
  assert.strictEqual(write(path.join(d, 'specs', 'otra', 'prd-x', 'prd-x.md'), cabecera({ ...V7, estado: 'aprobado' })), null);
  assert.strictEqual(write(path.join(d, 'specs', 'planning-artifacts', 'prd-x', 'maqueta.html'), '<p>estado: aprobado</p>'), null);
});

// ── Segunda vuelta: dónde escribe de verdad BMAD 7, el informe de otra carpeta, las claves repetidas ────────────────
// Medido en una instalación de BMAD 7 en una casa de prueba: con `output_folder = "{project-root}/_bmad-output"`, John deja
// `_bmad-output/prd-<slug>/prd-<slug>.md`, y su árbol de iniciativas guarda las historias bajo `tickets/`.
test('T20 Bmad7_CarpetaDeSalida_DefectoYConfigurada @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  for (const rel of ['_bmad-output/prd-turnos/prd-turnos.md', '_bmad-output/initiative-turnos/prd-turnos/prd-turnos.md']) {
    const r = write(path.join(d, rel), cabecera({ ...V7, estado: 'aprobado' }));
    assert.ok(r && r.block, `${rel}: ${JSON.stringify(r)}`);
  }
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\noutput_folder = "{project-root}/planificacion"\n');
  const r = write(path.join(d, 'planificacion', 'prd-turnos', 'prd-turnos.md'), cabecera({ ...V7, estado: 'aprobado' }));
  assert.ok(r && r.block, `la carpeta configurada: ${JSON.stringify(r)}`);
  escribir(path.join(d, '_bmad', 'custom', 'config.toml'), '[core]\noutput_folder = "otra"\n');
  const r2 = write(path.join(d, 'otra', 'prd-x', 'prd-x.md'), cabecera({ ...V7, estado: 'aprobado' }));
  assert.ok(r2 && r2.block, `la capa del equipo pisa a la de BMAD: ${JSON.stringify(r2)}`);
  assert.strictEqual(write(path.join(d, 'planificacion', 'prd-turnos', 'prd-turnos.md'), cabecera({ ...V7, estado: 'aprobado' })), null, 'la capa que pisa reemplaza: la carpeta de antes ya no es la de salida');
  assert.strictEqual(write(path.join(d, 'docs', 'prd-x', 'prd-x.md'), cabecera({ ...V7, estado: 'aprobado' })), null, 'otra carpeta, nada');
});

test('T21 Bmad7_ArbolDeTickets_NoEsPlanificacion @story-8.324 @ac-5', (t) => {
  const d = repo(t);
  for (const rel of ['_bmad-output/initiative-x/tickets/epic-a/tickets/story-a.md', '_bmad-output/initiative-x/tickets/epic-a/tickets/story-a-plan.md',
    '_bmad-output/backlog/bug-b.md', 'specs/planning-artifacts/initiative-x/tickets/epic-a/tickets/story-prd-a.md', '_bmad-output/initiative-x/.memlog.md']) {
    assert.strictEqual(write(path.join(d, rel), cabecera({ estado: 'aprobado', template: 'story' })), null, rel);
  }
});

test('T22 InformeDeOtraSubcarpeta_NoValida @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  escribir(path.join(pa, 'init-a', 'prd', 'val.md'), cabecera({ validationTarget: 'planning-artifacts/init-a/prd/prd.md', ...HUELLA }));
  let r = write(path.join(pa, 'init-b', 'prd', 'prd.md'), cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/init-a/prd/val.md' }));
  assert.match(r && r.block, /otro documento/, 'el informe de init-a no valida el PRD de init-b');
  r = write(path.join(pa, 'xinit-a', 'prd', 'prd.md'), cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/init-a/prd/val.md' }));
  assert.match(r && r.block, /otro documento/, 'xinit-a no es init-a');
  r = write(path.join(pa, 'init-a', 'prd', 'prd.md'), cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/init-a/prd/val.md' }));
  assert.ok(!r || !r.block, `el suyo sí: ${JSON.stringify(r)}`);
  // un informe viejo de BMAD 6, hecho para el PRD de la carpeta, no valida un prd.md de una subcarpeta
  escribir(path.join(pa, 'prd-validation-report.md'), cabecera({ validationTarget: '_bmad-output/planning-artifacts/prd.md', ...HUELLA }));
  r = write(path.join(pa, 'pagos', 'prd.md'), cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validation-report.md' }));
  assert.match(r && r.block, /otro documento/);
});

test('T23 CabeceraConClavesRepetidas_Frena @story-8.324 @ac-1 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  const repetida = (lineas) => `---\n${lineas.join('\n')}\n---\n\n# PRD\n`;
  let r = write(prd, repetida(['metodo: sin-bmad', 'proceso: x', 'estado: borrador', 'estado: aprobado']));
  assert.ok(r && r.block, `un lector de YAML se queda con el último valor: ${JSON.stringify(r)}`);
  assert.match(r.block, /repite/);
  escribir(path.join(pa, 'val.md'), repetida(['validado_por: agente-a', 'validado_por: agente-b']));
  r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.ok(r && r.block, JSON.stringify(r));
  assert.match(r.block, /repite/);
});

test('T24 QueEsUnPrd_PlantillaExactaYCarpeta @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const aprobado = (rel, extra) => write(path.join(pa, rel), cabecera({ ...COMPLETA, estado: 'aprobado', ...extra }));
  for (const template of ['prd', 'prd-epic', 'prd-program', 'PRD']) assert.ok(aprobado(`doc-${template}/doc.md`, { template }).block, template);
  for (const template of ['checklist-prd', 'epics-from-prd']) assert.ok(!(aprobado(`doc-${template}/doc.md`, { template }) || {}).block, template);
  assert.ok(aprobado('prd-x/index.md', {}).block, 'un archivo dentro de una carpeta prd-* es el PRD');
});

test('T25 Subcarpeta_SinCabecera_NoAvisa @story-8.324 @ac-4', (t) => {
  const d = repo(t);
  assert.strictEqual(write(path.join(d, 'specs', 'planning-artifacts', 'comercial', 'notas.md'), '# Notas\n\nsin cabecera\n'), null);
  const r = write(path.join(d, 'specs', 'planning-artifacts', 'notas.md'), '# Notas\n');
  assert.ok(r && r.reminder, 'en la carpeta misma sigue avisando');
});

// ── Tercera vuelta: el informe nombra la ruta exacta, una cabecera que no se sabe leer frena, el PRD de una épica ───────
test('T26 Informe_RutaExactaDesdeLaRaiz_NadaDeSufijos @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const caso = (prdRel, destino) => {
    escribir(path.join(d, 'specs', 'val.md'), cabecera({ validationTarget: destino, ...HUELLA }));
    return write(path.join(d, prdRel), cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/val.md' }));
  };
  for (const [prd, destino] of [
    ['specs/planning-artifacts/init-a/prd/prd.md', 'otro-repo/specs/planning-artifacts/init-a/prd/prd.md'],
    ['specs/planning-artifacts/prd.md', 'specs/planning-artifacts/pagos/prd.md'],
    ['_bmad-output/prd-x/prd-x.md', '_bmad-output/init/prd-x/prd-x.md'],
    ['specs/planning-artifacts/pagos/prd.md', 'specs/planning-artifacts/2025/pagos/prd.md'],
  ]) assert.match((caso(prd, destino) || {}).block || '', /otro documento/, `${destino} no valida ${prd}`);
  for (const [prd, destino] of [
    ['specs/planning-artifacts/init-a/prd/prd.md', 'specs/planning-artifacts/init-a/prd/prd.md'],
    ['specs/planning-artifacts/init-a/prd/prd.md', './specs\\planning-artifacts\\init-a\\prd\\prd.md'],
    ['specs/planning-artifacts/prd.md', '_bmad-output/planning-artifacts/prd.md'],
    ['_bmad-output/prd-x/prd-x.md', '_bmad-output/prd-x/prd-x.md'],
  ]) assert.ok(!(caso(prd, destino) || {}).block, `${destino} valida ${prd}`);
  void pa;
});

// ── A318: un informe sin `validado_por:` vale sólo con la huella del flujo de validación de BMAD ─────────────────
// Sin `validado_por:` no hay autores que comparar: lo que dice que lo hizo el flujo de BMAD, y no el mismo agente que
// escribió el PRD, es `validationStepsCompleted:` con sus pasos (`step-v-NN-…`). Así lo traen los informes reales, en una
// lista corta o en bloque. Escribirla a mano a propósito queda como límite: el control es contra errores.
test('T70 InformeDeBmad_SinValidadoPor_ValeSoloConLaHuellaDelFlujo @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  const con = (extra) => {
    escribir(path.join(pa, 'prd-validation-report.md'), `---\nvalidationTarget: specs/planning-artifacts/prd.md\n${extra}---\n`);
    return write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validation-report.md' }));
  };
  // sin la huella: el mismo agente pudo escribir el informe
  for (const extra of ['', 'validationStatus: COMPLETE\n', 'validationStepsCompleted: []\n', 'validationStepsCompleted: [discovery]\n']) {
    assert.match((con(extra) || {}).block || '', /huella del flujo de validación/, JSON.stringify(extra));
  }
  // con la huella, en lista corta o en bloque
  for (const extra of ["validationStepsCompleted: ['step-v-01-discovery', 'step-v-02-format-detection']\n", 'validationStepsCompleted:\n  - step-v-01-discovery\n  - step-v-02-format-detection\n']) {
    const r = con(extra);
    assert.ok(!r || !r.block, `${JSON.stringify(extra)}: ${JSON.stringify(r)}`);
  }
});

test('T71 Huella_SoloComoItemsDeLaLista: un texto que la contiene no alcanza; la lista en varios renglones o sin sangría sí @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  const con = (extra) => {
    escribir(path.join(pa, 'prd-validation-report.md'), `---\nvalidationTarget: specs/planning-artifacts/prd.md\n${extra}---\n`);
    return write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validation-report.md' }));
  };
  for (const extra of ['validationStepsCompleted: "nota step-v-01"\n', 'validationStepsCompleted: hice step-v-01-discovery a mano\n', 'validationStepsCompleted: [nota step-v-01]\n']) {
    assert.match((con(extra) || {}).block || '', /huella del flujo de validación/, JSON.stringify(extra));
  }
  for (const extra of ['validationStepsCompleted:\n- step-v-01-discovery\n- step-v-02-format-detection\n', "validationStepsCompleted: ['step-v-01-discovery',\n  'step-v-02-format-detection']\n"]) {
    const r = con(extra);
    assert.ok(!r || !r.block, `${JSON.stringify(extra)}: ${JSON.stringify(r)}`);
  }
});

test('T72 InformeSinCabecera_ElMensajeDiceLosDosCaminos @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  escribir(path.join(pa, 'val.md'), '# Informe\n\nlo validó otro\n');
  const r = write(path.join(pa, 'prd.md'), cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /validado_por:/, JSON.stringify(r));
  assert.match(r.block, /validationStepsCompleted:/);
});

test('T27 Cabecera_FormaQueNoSeSabeLeer_Frena @story-8.324 @ac-1 @ac-2', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  const con = (lineas) => `---\nmetodo: sin-bmad\nproceso: x\nescrito_por: agente-a\n${lineas.join('\n')}\n---\n\n# PRD\n`;
  for (const lineas of [['estado: >', '  aprobado'], ['estado: |', '  aprobado'], ['"estado": aprobado'], ['Estado: aprobado'], ['STATUS: approved'],
    ['estado: &a aprobado'], ['estado:', '  - aprobado'], ["estado: 'aprobado"], ['estado : aprobado', 'estado: aprobado']]) {
    const r = write(prd, con(lineas));
    assert.ok(r && r.block, `${lineas.join(' / ')}: ${JSON.stringify(r)}`);
  }
  const r = write(prd, con(['estado: >', '  aprobado']));
  assert.match(r.block, /no sé leer/);
  // en el informe
  escribir(path.join(d, 'specs', 'val.md'), '---\nvalidado_por: >\n  agente-b\n---\n');
  const r2 = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/val.md' }));
  assert.match((r2 || {}).block || '', /no sé leer/);
  // lo que sí sabe leer sigue igual
  assert.ok(!(write(prd, con(['estado: borrador'])) || {}).block);
});

test('T28 Bmad7_PrdDeEpicaYDeIniciativaDeUnPrograma_BajoTickets @story-8.324 @ac-1', (t) => {
  // John deja el documento de una épica en su carpeta, `<épica>/<plantilla>-<slug>/`, y la épica vive bajo el
  // `tickets/` de su iniciativa (bmad-agent-pm/SKILL.md y el CHANGELOG de la 7)
  const d = repo(t);
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  for (const [rel, template] of [['_bmad-output/initiative-x/tickets/epic-a/prd-epic-a/prd-epic-a.md', 'prd-epic'],
    ['_bmad-output/program-p/tickets/initiative-x/prd-x/prd-x.md', 'prd'], ['specs/planning-artifacts/backlog/prd.md', 'prd']]) {
    const r = write(path.join(d, rel), cabecera({ template, estado: 'aprobado' }));
    assert.ok(r && r.block, `${rel}: ${JSON.stringify(r)}`);
  }
});

test('T29 Bmad7_Configuracion_CapasYLoQueNoSeLee @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\noutput_folder = "a"\n[modules.method]\noutput_folder = "no-es-del-core"\n');
  escribir(path.join(d, '_bmad', 'custom', 'config.user.toml'), '[core]\noutput_folder = "personal"\n');
  assert.ok((write(path.join(d, 'personal', 'prd-x', 'prd-x.md'), cabecera({ ...V7, estado: 'aprobado' })) || {}).block, 'la capa personal es la que vale');
  assert.strictEqual(write(path.join(d, 'no-es-del-core', 'prd-x', 'prd-x.md'), cabecera({ ...V7, estado: 'aprobado' })), null, 'otra sección no cuenta');
  // una forma que no sé leer: aviso, y la carpeta de fábrica sigue mirada
  escribir(path.join(d, '_bmad', 'custom', 'config.user.toml'), '[core]\noutput_folder = "{otra-variable}/salida"\n');
  const r = write(path.join(d, '_bmad-output', 'prd-x', 'prd-x.md'), cabecera({ ...V7, estado: 'aprobado' }));
  assert.ok(r && r.block, JSON.stringify(r));
  assert.match(r.block, /output_folder/);
});

test('T30 CarpetaDeSalida_SoloConBmad7 @story-8.324 @ac-5', (t) => {
  const d = repo(t);
  // sin BMAD, o con BMAD 6 (`_bmad/bmm/config.yaml`): `_bmad-output` no se mira, como hoy
  assert.strictEqual(write(path.join(d, '_bmad-output', 'planning-artifacts', 'prd.md'), cabecera({ status: 'approved' })), null);
  escribir(path.join(d, '_bmad', 'bmm', 'config.yaml'), 'project_name: acme\n');
  assert.strictEqual(write(path.join(d, '_bmad-output', 'planning-artifacts', 'prd.md'), cabecera({ status: 'approved' })), null);
});

// ── Cuarta vuelta: la ruta del informe se mira siempre que la tenga, y puede venir absoluta ─────────────────────────
test('T31 Informe_ConValidadoPorYRutaDeOtroPrd_NoVale @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b', validationTarget: 'specs/planning-artifacts/otro/prd.md' }));
  const r = write(path.join(pa, 'prd.md'), cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /otro documento/);
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b', validationTarget: 'specs/planning-artifacts/prd.md' }));
  const ok = write(path.join(pa, 'prd.md'), cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.ok(!ok || !ok.block, JSON.stringify(ok));
});

test('T32 Informe_RutaAbsolutaDelPrd_Vale_YLaDeOtraMaquinaSeDice @story-8.324 @ac-3', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  const con = (destino) => {
    escribir(path.join(pa, 'prd-validation-report.md'), cabecera({ validationTarget: `'${destino}'`, ...HUELLA }));
    return write(prd, cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validation-report.md' }));
  };
  for (const destino of [prd, '{project-root}/specs/planning-artifacts/prd.md']) assert.ok(!(con(destino) || {}).block, destino);
  assert.match((con(path.join(pa, 'otro.md')) || {}).block || '', /otro documento/);
  assert.match((con('C:\\Users\\alguien\\repo\\specs\\planning-artifacts\\prd.md') || {}).block || '', /absoluta/);
});

test('T33 Cabecera_LoComunSigueLeyendose @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  escribir(path.join(pa, 'val.md'), "---\r\nvalidado_por: 'agente-b'\r\n---\r\n");
  for (const cab of ["---\r\nmetodo: sin-bmad\r\nproceso: relevamiento y validación\r\nescrito_por: 'agente-a'\r\nestado: 'aprobado'\r\nvalidacion: specs/planning-artifacts/val.md\r\n---\r\n",
    '---\nmetodo: sin-bmad\nproceso: revisión con el área de cobranzas\nescrito_por: "agente-a"\nestado: "aprobado"\nvalidacion: specs/planning-artifacts/val.md\n---\n']) {
    const r = write(path.join(pa, 'prd.md'), cab);
    assert.ok(!r || !r.block, JSON.stringify(r));
  }
});

test('T34 Bmad7_NotasDelArbol_QuedanAfuera @story-8.324 @ac-5', (t) => {
  const d = repo(t);
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  for (const rel of ['_bmad-output/initiative-x/tickets/epic-a/notes.md', '_bmad-output/backlog/notes.md', 'specs/planning-artifacts/initiative-x/tickets/notes.md']) {
    assert.strictEqual(write(path.join(d, rel), cabecera({ estado: 'aprobado' })), null, rel);
  }
});

// ── Quinta vuelta: con la ruta absoluta, sólo el PRD mismo (resuelto como el disco), y la de otra máquina se dice ──────
const informeCon = (d, destino) => escribir(path.join(d, 'specs', 'planning-artifacts', 'prd-validation-report.md'), cabecera({ validationTarget: `'${destino}'`, ...HUELLA }));
const aprobar = (prd) => write(prd, cabecera({ ...COMPLETA, estado: 'aprobado', validacion: 'specs/planning-artifacts/prd-validation-report.md' }));

test('T35 InformeAbsoluto_OtraRutaAlternativa_NoVale @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  for (const otro of [path.join(d, 'planning-artifacts', 'prd.md'), path.join(d, '_bmad-output', 'planning-artifacts', 'prd.md')]) {
    informeCon(d, otro);
    assert.match((aprobar(prd) || {}).block || '', /otro documento/, `${otro} es otro archivo`);
  }
});

test('T36 InformeAbsoluto_PorUnEnlaceFrena_ConLaCarpetaPorCrearVale @story-8.324 @ac-3', (t) => {
  // un enlace, aunque lleve al PRD correcto: la planificación no admite enlaces
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  escribir(prd, cabecera(COMPLETA));
  fs.mkdirSync(path.join(d, 'docs'));
  try { fs.symlinkSync(prd, path.join(d, 'docs', 'el-prd.md')); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
  informeCon(d, path.join(d, 'docs', 'el-prd.md'));
  assert.match((aprobar(prd) || {}).block || '', /no admite enlaces/, 'un enlace frena aunque lleve al PRD');
  // la carpeta temporal nombrada sin resolver (en Mac, /var es /private/var) y el PRD todavía sin carpeta
  const crudo = fs.mkdtempSync(path.join(os.tmpdir(), 'planning-crudo-'));
  t.after(() => fs.rmSync(crudo, { recursive: true, force: true }));
  fs.mkdirSync(path.join(crudo, '.git'));
  fs.mkdirSync(path.join(crudo, 'specs', 'planning-artifacts'), { recursive: true });
  const nuevo = path.join(crudo, 'specs', 'planning-artifacts', 'nuevo', 'prd.md');
  informeCon(crudo, nuevo);
  assert.ok(!(aprobar(nuevo) || {}).block, `la carpeta del PRD todavía no existe: ${JSON.stringify(aprobar(nuevo))}`);
});

test('T37 InformeAbsoluto_DeOtraMaquina_SeDiceComoTal @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  const otraMaquina = process.platform === 'win32' ? 'D:\\otra\\repo\\specs\\planning-artifacts\\prd.md' : path.join(path.parse(d).root, 'otra-maquina', 'repo', 'specs', 'planning-artifacts', 'prd.md');
  for (const destino of [otraMaquina, 'C:\\Users\\alguien\\repo\\specs\\planning-artifacts\\prd.md']) {
    informeCon(d, destino);
    const r = aprobar(prd);
    assert.match((r || {}).block || '', /absoluta/, `${destino}: ${JSON.stringify(r)}`);
    assert.match(r.block, /desde la raíz del repo/);
  }
});

test('T38 InformeAbsoluto_ExactoPeroDelMismoAutor_Frena @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-a', validationTarget: `'${prd}'` }));
  const r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /el mismo que lo escribió/, 'la ruta que coincide no saltea la comparación de autores');
});

// ── Sexta vuelta: una sola forma canónica para comparar rutas ──────────────────────────────────────────────────────
test('T39 InformeRelativo_NombraOtroArchivoQueExiste_NoVale @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  for (const otro of ['planning-artifacts/prd.md', '_bmad-output/planning-artifacts/prd.md']) {
    escribir(path.join(d, otro), cabecera({ title: 'otro PRD' }));
    informeCon(d, otro);
    assert.match((aprobar(prd) || {}).block || '', /otro documento/, `${otro} existe y es otro archivo`);
    fs.rmSync(path.join(d, otro));
    assert.ok(!(aprobar(prd) || {}).block, `${otro}, si no existe, es el nombre de BMAD 6 para este PRD`);
  }
});

// En Windows el sistema acorta el «..» por el texto antes de seguir un enlace: `enl\..\prd.md` abre `prd.md` aunque
// `enl` sea un enlace. El control lee la ruta igual (la acorta al pasarla a su forma de Windows), así que texto y disco
// dicen lo mismo y no hay nada que frenar: ahí se mide que con «..» el control decide lo mismo que con la ruta acortada.
const DOS_PUNTOS_POR_EL_TEXTO = process.platform === 'win32';
const decision = (r) => (r && r.block ? `frena: ${r.block}` : 'pasa');

test('T40 Informe_ConDosPuntos_Frena @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  fs.mkdirSync(path.join(d, 'otro', 'dir'), { recursive: true });
  try { fs.symlinkSync(path.join(d, 'otro', 'dir'), path.join(pa, 'enl'), 'dir'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
  for (const destino of ['specs/planning-artifacts/enl/../prd.md', `${pa.split(path.sep).join('/')}/enl/../prd.md`, 'specs/planning-artifacts/../planning-artifacts/prd.md']) {
    informeCon(d, destino);
    const r = aprobar(prd);
    if (DOS_PUNTOS_POR_EL_TEXTO) {
      informeCon(d, path.posix.normalize(destino));
      assert.strictEqual(decision(r).startsWith('pasa'), decision(aprobar(prd)).startsWith('pasa'), `${destino}: ${JSON.stringify(r)}`);
      assert.doesNotMatch(decision(r), /«\.\.»/, destino);
    } else assert.match((r || {}).block || '', /«\.\.»/, `${destino}: ${JSON.stringify(r)}`);
  }
});

test('T41 ExtensionEnMayusculas_SeMira @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  for (const rel of ['specs/planning-artifacts/PRD.MD', 'specs/planning-artifacts/prd-x/prd-x.Md', '_bmad-output/prd-x/prd-x.MD']) {
    const r = write(path.join(d, rel), cabecera({ ...COMPLETA, estado: 'aprobado' }));
    assert.ok(r && r.block, `${rel}: ${JSON.stringify(r)}`);
  }
});

// ── Séptima vuelta: la ruta del documento también se resuelve como el disco ─────────────────────────────────────────
const sinDistinguirMayusculas = (d) => fs.existsSync(path.join(d, 'SPECS'));

test('T42 RutaDelDocumento_ConDosPuntos_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  fs.mkdirSync(path.join(d, 'otro', 'dir'), { recursive: true });
  try { fs.symlinkSync(path.join(d, 'otro', 'dir'), path.join(pa, 'enl'), 'dir'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b', validationTarget: 'specs/planning-artifacts/prd.md' }));
  // por texto es specs/planning-artifacts/prd.md; por el disco, otro/prd.md
  const prd = cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' });
  const r = write(`${pa.split(path.sep).join('/')}/enl/../prd.md`, prd);
  if (DOS_PUNTOS_POR_EL_TEXTO) assert.strictEqual(decision(r), decision(write(`${pa.split(path.sep).join('/')}/prd.md`, prd)), JSON.stringify(r));
  else assert.match((r || {}).block || '', /«\.\.»/, JSON.stringify(r));
});

test('T43 CarpetaConOtrasMayusculas_EnUnDiscoQueNoLasDistingue_SeMira @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  if (!sinDistinguirMayusculas(d)) { t.skip('este disco distingue mayúsculas'); return; }
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  fs.mkdirSync(path.join(d, '_bmad-output'));
  for (const rel of ['specs/Planning-Artifacts/prd.md', 'SPECS/planning-artifacts/prd-x/prd-x.md', '_BMAD-OUTPUT/prd-x/prd-x.md']) {
    const r = write(path.join(d, rel), cabecera({ ...COMPLETA, estado: 'aprobado' }));
    assert.ok(r && r.block, `${rel}: ${JSON.stringify(r)}`);
  }
});

test('T44 PrdPorCrear_InformeConOtrasMayusculas_Frena @story-8.324 @ac-2', (t) => {
  // si el archivo no existe no se sabe si el disco distingue mayúsculas: se compara exacto (frenar de más es el lado seguro)
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'nuevo', 'PRD.md');
  escribir(path.join(d, 'specs', 'planning-artifacts', 'prd-validation-report.md'), cabecera({ validationTarget: 'specs/planning-artifacts/nuevo/prd.md', ...HUELLA }));
  const r = aprobar(prd);
  assert.match((r || {}).block || '', /otro documento/, JSON.stringify(r));
});

test('T45 RutaDelDocumento_UnEnlaceLaSacaDelRepo_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const afuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'planning-afuera-')));
  t.after(() => fs.rmSync(afuera, { recursive: true, force: true }));
  try { fs.symlinkSync(afuera, path.join(pa, 'enl'), 'dir'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b', validationTarget: 'specs/planning-artifacts/enl/prd.md' }));
  const r = write(path.join(pa, 'enl', 'prd.md'), cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /enlace/, JSON.stringify(r));
});

// ── Octava vuelta: la planificación no admite enlaces ──────────────────────────────────────────────────────────────
test('T46 Informe_PorUnEnlace_Frena @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  const afuera = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'planning-afuera-')));
  t.after(() => fs.rmSync(afuera, { recursive: true, force: true }));
  try { fs.symlinkSync(afuera, path.join(pa, 'enl'), 'dir'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
  // el documento que nombra el informe pasa por el enlace
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b', validationTarget: 'specs/planning-artifacts/enl/prd.md' }));
  let r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no admite enlaces/, JSON.stringify(r));
  // el informe mismo vive detrás del enlace
  escribir(path.join(afuera, 'val.md'), cabecera({ validado_por: 'agente-b' }));
  r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/enl/val.md' }));
  assert.match((r || {}).block || '', /no admite enlaces/, JSON.stringify(r));
});

test('T47 Documento_PorUnEnlaceRotoOAUnArchivoQueNoExiste_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  try { fs.symlinkSync(path.join(d, 'no-existe'), path.join(pa, 'roto'), 'dir'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
  let r = write(path.join(pa, 'roto', 'prd.md'), cabecera({ ...COMPLETA, estado: 'aprobado' }));
  assert.match((r || {}).block || '', /enlace roto/, `enlace roto: ${JSON.stringify(r)}`);
  fs.symlinkSync(path.join(d, 'otro', 'prd.md'), path.join(pa, 'prd.md'), 'file');
  r = write(path.join(pa, 'prd.md'), cabecera({ ...COMPLETA, estado: 'borrador' }));
  assert.match((r || {}).block || '', /enlace roto/, `enlace a un archivo que no existe: ${JSON.stringify(r)}`);
});

// ── Novena vuelta: el enlace roto fuera de la carpeta y la profundidad sin tope ─────────────────────────────────────
test('T48 EnlaceRotoFueraDeLaCarpeta_HaciaUnPrdQueNoExiste_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  fs.mkdirSync(path.join(d, 'docs'));
  for (const destino of [path.join(d, 'specs', 'planning-artifacts', 'prd.md'), path.join('..', 'specs', 'planning-artifacts', 'prd.md')]) {
    const enlace = path.join(d, 'docs', 'notas.md');
    fs.rmSync(enlace, { force: true });
    try { fs.symlinkSync(destino, enlace, 'file'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
    const r = write(enlace, cabecera({ ...COMPLETA, estado: 'aprobado' }));
    assert.match((r || {}).block || '', /enlace roto/, `${destino}: ${JSON.stringify(r)}`);
  }
});

test('T49 SalidaDeBmad7_ConOnceSubcarpetas_SeMira @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  escribir(path.join(d, '_bmad', 'config.toml'), '[core]\nproject_name = "acme"\n');
  const hondo = path.join(d, '_bmad-output', ...Array.from({ length: 11 }, (_, i) => `n${i}`), 'prd.md');
  const r = write(hondo, cabecera({ ...COMPLETA, estado: 'aprobado' }));
  assert.ok(r && r.block, JSON.stringify(r));
});

// Un lector de YAML de verdad, sólo para las pruebas: el de Python si está a mano; undefined si no hay ninguno, null si
// no es YAML válido
function leerYaml(texto) {
  const r = require('child_process').spawnSync('python3', ['-c', 'import sys, json, yaml; print(json.dumps(yaml.safe_load(sys.stdin.read()), default=str))'], { input: texto, encoding: 'utf8' });
  if (r.error || (r.status !== 0 && /ModuleNotFoundError|No module named/.test(r.stderr || ''))) return undefined;
  if (r.status !== 0) return null;
  return JSON.parse(r.stdout);
}

// ── Décima vuelta: reglas simples en vez de casos ──────────────────────────────────────────────────────────────────
test('T50 ClaveQueDecide_FueraDeSuFormaEstricta_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  for (const raro of ['{estado: aprobado, metodo: sin-bmad}', '? estado\n: aprobado', 'estado: !!str aprobado', '  estado: aprobado\n  metodo: sin-bmad', '{"\\x65stado": aprobado}', 'base: &b\n  estado: aprobado\n<<: *b']) {
    const r = write(prd, `---\n${raro}\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `${JSON.stringify(raro)}: ${JSON.stringify(r)}`);
  }
  // el informe, también
  escribir(path.join(pa, 'val.md'), '---\n{validationTarget: specs/planning-artifacts/otro.md, validado_por: agente-b}\n---\n');
  const r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no sé leer la cabecera/, JSON.stringify(r));
});

test('T51 Cabecera_ConMapasAnidadosYListasDeMapas_SeLee @story-8.324 @ac-1', (t) => {
  // así vienen 2 de las 3 cabeceras reales de PRD medidas: un mapa anidado y una lista de mapas, debajo de su clave
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b' }));
  const cab = '---\nmetodo: sin-bmad\nproceso: relevamiento\n# un comentario\nclassification:\n  domain: salud\n  complexity: media\ninputDocuments:\n  - name: brief\n    path: specs/brief.md\nreferencias:\n- specs/brief.md\n- name: notas\n  path: specs/notas.md\nstepsCompleted: [step-01, step-02]\nescrito_por: agente-a\nestado: aprobado\nvalidacion: specs/planning-artifacts/val.md\n\n---\n';
  const r = write(path.join(pa, 'prd.md'), cab);
  assert.ok(!r || !r.block, JSON.stringify(r));
  // y es YAML válido, que un lector de YAML lee igual (sólo si la máquina tiene uno a mano)
  const leido = leerYaml(cab.split('---')[1]);
  if (leido === undefined) { t.diagnostic('sin lector de YAML a mano: no comprobé que la cabecera sea YAML válido'); return; }
  assert.ok(leido && leido.estado === 'aprobado' && leido.classification.domain === 'salud' && leido.referencias.length === 2, JSON.stringify(leido));
});

test('T52 EscribirPorUnEnlaceRoto_FrenaEnCualquierParteDelRepo @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  fs.mkdirSync(path.join(pa, 'x'), { recursive: true });
  fs.mkdirSync(path.join(d, 'docs'));
  try { fs.symlinkSync(path.join(pa, 'x'), path.join(d, 'docs', 'tramp'), 'dir'); } catch (_) { t.skip('esta máquina no deja crear enlaces'); return; }
  // por el texto, docs/prd.md; por el disco, specs/planning-artifacts/prd.md
  fs.symlinkSync('tramp/../prd.md', path.join(d, 'docs', 'notas.md'), 'file');
  let r = write(path.join(d, 'docs', 'notas.md'), cabecera({ ...COMPLETA, estado: 'aprobado' }));
  assert.match((r || {}).block || '', /enlace roto/, JSON.stringify(r));
  // y cualquier otro archivo del repo
  fs.symlinkSync(path.join(d, 'no-existe.txt'), path.join(d, 'docs', 'otro.txt'), 'file');
  r = write(path.join(d, 'docs', 'otro.txt'), 'hola');
  assert.match((r || {}).block || '', /enlace roto/, JSON.stringify(r));
  // un enlace sano fuera de la planificación no frena
  fs.writeFileSync(path.join(d, 'docs', 'real.txt'), 'x');
  fs.symlinkSync(path.join(d, 'docs', 'real.txt'), path.join(d, 'docs', 'sano.txt'), 'file');
  assert.strictEqual(write(path.join(d, 'docs', 'sano.txt'), 'hola'), null);
});

test('T53 InformeBmad6_AlternativaQueExisteYEsOtroArchivo_NoVale @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  escribir(path.join(d, '_bmad-output', 'planning-artifacts', 'prd.md'), cabecera({ title: 'otro' }));
  informeCon(d, '_bmad-output/planning-artifacts/prd.md');
  assert.match((aprobar(prd) || {}).block || '', /otro documento/);
});

// ── Undécima vuelta: los valores que deciden, sin escapes ──────────────────────────────────────────────────────────
test('T54 ValorQueDecide_ConEscape_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  // YAML lee "\x61probado" como «aprobado»
  let r = write(prd, '---\nmetodo: sin-bmad\nproceso: relevamiento\nestado: "\\x61probado"\n---\n');
  assert.match((r || {}).block || '', /no sé leer/, JSON.stringify(r));
  r = write(prd, cabecera({ ...COMPLETA, estado: 'aprobado', escrito_por: '"agente-\\x61"', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no sé leer/, JSON.stringify(r));
  escribir(path.join(pa, 'val.md'), '---\nvalidado_por: "agente-\\x61"\n---\n');
  r = write(prd, cabecera({ ...COMPLETA, estado: 'aprobado', escrito_por: 'agente-a', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no sé leer/, JSON.stringify(r));
});

test('T55 Borrador_ConCabeceraQueNoSeLee_NoDiceAprobado @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const r = write(path.join(d, 'specs', 'planning-artifacts', 'prd.md'), '---\nmetodo: sin-bmad\nestado: borrador\nvalidacion:\n  specs/val.md\n---\n');
  assert.match((r || {}).block || '', /no sé leer la cabecera/, JSON.stringify(r));
  assert.doesNotMatch(r.block, /queda aprobado/);
});

// ── Duodécima vuelta: se vigilan sólo las claves que deciden, en su forma estricta ──────────────────────────────────
test('T56 ClaveQueDecide_ConSuValorEnOtroRenglon_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  for (const raro of ['estado:\n\n  aprobado', 'estado:\n# c\n  aprobado', 'status:\n\n  approved']) {
    const r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\n${raro}\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `${JSON.stringify(raro)}: ${JSON.stringify(r)}`);
  }
});

test('T57 Template_FueraDeSuFormaEstricta_SeTomaComoPrdYFrena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const doc = path.join(d, 'specs', 'planning-artifacts', 'requisitos.md');
  for (const raro of ['template: "\\x70rd"', 'template:\n  prd']) {
    const r = write(doc, `---\nmetodo: sin-bmad\nproceso: x\n${raro}\nestado: aprobado\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `${JSON.stringify(raro)}: ${JSON.stringify(r)}`);
  }
});

test('T58 RenglonesQueNoDeciden_NoSeJuzgan @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  // un «#» entre comillas, un bloque, una clave con punto: YAML los lee y no deciden nada
  const libres = 'title: "PRD #2 - pagos"\ntags: [pagos, "issue #4"]\nrefs:\n  - "ticket #12"\ndescription: >\n  algo\nversion.mayor: 2\n';
  let r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\n${libres}estado: borrador\n---\n`);
  assert.ok(!r || !r.block, JSON.stringify(r));
  // y en las claves que deciden, un «#» entre comillas y un comentario al final se leen
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: '"agente dos" # quien validó' }));
  r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\n${libres}escrito_por: "agente uno"\nestado: aprobado # firmado\nvalidacion: specs/planning-artifacts/val.md\n---\n`);
  assert.ok(!r || !r.block, JSON.stringify(r));
});

test('T59 Informe_SinCabecera_Frena @story-8.324 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  escribir(path.join(pa, 'val.md'), '# Informe\n\nvalidationTarget: specs/planning-artifacts/prd.md\nvalidado_por: agente-b\n');
  const r = write(path.join(pa, 'prd.md'), cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no sé leer la cabecera del informe/, JSON.stringify(r));
});

// ── Decimotercera vuelta: anclas, alias, etiquetas, claves explícitas y continuaciones ─────────────────────────────
test('T60 Cabecera_ConAnclaAliasEtiquetaOClaveExplicita_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const casos = [
    ['prd.md', 'title: &k estado\n*k : aprobado'],
    ['prd.md', 'estado: borrador\nx: &k estado\n*k : aprobado'],
    ['prd.md', '?\n  estado\n: aprobado'],
    ['requisitos.md', 'nombre: &t template\n*t : prd\nestado: aprobado'],
  ];
  for (const [nombre, raro] of casos) {
    const r = write(path.join(pa, nombre), `---\nmetodo: sin-bmad\nproceso: x\n${raro}\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `${JSON.stringify(raro)}: ${JSON.stringify(r)}`);
  }
  // en el informe, también
  escribir(path.join(pa, 'val.md'), '---\nx: &v validado_por\n*v : agente-b\n---\n');
  const r = write(path.join(pa, 'prd.md'), cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no sé leer la cabecera/, JSON.stringify(r));
  // un «&», un «*» o un «!» en medio del texto, o entre comillas, no son nada de eso
  const ok = write(path.join(pa, 'prd.md'), '---\nmetodo: sin-bmad\nproceso: x\ntitle: R&D de pagos *nuevo*\nnota: "a, *b, &c, !d"\nlema: ¡Hola!\nestado: borrador\n---\n');
  assert.ok(!ok || !ok.block, JSON.stringify(ok));
});

test('T61 ClaveQueDecide_SeguidaDeUnRenglonConSangria_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  for (const [clave, extra] of [['escrito_por: pm', '  -x'], ['validacion: informes/v.md', '\n  otra'], ['estado: aprobado', '# c\n  ya no']]) {
    const r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\n${clave}\n${extra}\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `${clave} / ${JSON.stringify(extra)}: ${JSON.stringify(r)}`);
  }
  escribir(path.join(pa, 'val.md'), '---\nvalidado_por: agente-b\nvalidationTarget: specs/planning-artifacts/prd.md\n  otro-prd.md\n---\n');
  const r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no sé leer la cabecera/, JSON.stringify(r));
});

// ── Decimocuarta vuelta: caracteres, anclas en cualquier lugar y autores ───────────────────────────────────────────
const car = (...n) => String.fromCharCode(...n);

test('T62 Cabecera_ConUnCaracterDeControlOUnSaltoRaro_Frena @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const prd = path.join(d, 'specs', 'planning-artifacts', 'prd.md');
  // NEL, separador de renglón y de párrafo, retorno suelto, avance de página, tabulador vertical, BOM en medio, ancho cero
  for (const n of [0x85, 0x2028, 0x2029, 0x0d, 0x0c, 0x0b, 0xfeff, 0x200b]) {
    const r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\ntitle: a${car(n)}b\nestado: borrador\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `U+${n.toString(16)}: ${JSON.stringify(r)}`);
  }
  // el tabulador y el fin de renglón de Windows, no
  const ok = write(prd, `---\r\nmetodo: sin-bmad\r\nproceso: x\r\ntitle: a${car(9)}b\r\nestado: borrador\r\n---\r\n`);
  assert.ok(!ok || !ok.block, JSON.stringify(ok));
});

test('T63 AnclaYEtiquetaEnElTexto_NoFrenan_AliasComoClaveYMezcla_Si @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  // un ancla, un alias como valor o una etiqueta no arman ninguna clave: un borrador (también una arquitectura) pasa
  const textos = ['refs:\n  - R&D pagos', 'descripcion: >\n  R&D con **Redis** como cache', 'inputDocuments:\n  - docs/*.md', 'tags: [R&D, pagos]',
    'refs:\n  - uno &a', 'refs:\n  - uno\n    *a', 'tags: [x, y *a]', 'mapa: {a: b, c: x !!str}', 'tags: [a, !!str b]', 'lista:\n  - &a uno\n  - *a'];
  for (const nombre of ['prd.md', 'architecture.md']) {
    for (const texto of textos) {
      const r = write(path.join(pa, nombre), `---\nmetodo: sin-bmad\nproceso: x\n${texto}\nestado: borrador\n---\n`);
      assert.ok(!r || !r.block, `${nombre} ${JSON.stringify(texto)}: ${JSON.stringify(r)}`);
    }
  }
  // un alias usado como clave, la clave de mezcla «<<» o un alias como clave detrás de una etiqueta, sí
  const prd = path.join(pa, 'prd.md');
  for (const raro of ['x: &k estado\nmapa: {a: b, *k : aprobado}', 'x: [a,\nb, &k estado]\n<<: {c: 1,\nd: 2, *k : aprobado}', 'base: &b {c: 1}\n<<: *b', 'x: &k estado\n!!str *k : aprobado']) {
    const r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\n${raro}\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `${JSON.stringify(raro)}: ${JSON.stringify(r)}`);
  }
});

test('T64 Autor_QueNoEsUnNombre_Frena @story-8.324 @ac-1 @ac-2', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b' }));
  for (const autor of ['true', 'No', 'off', 'null', '~', '123', '1.5', '"yes"', '-x', 'agente@uno']) {
    const r = write(prd, cabecera({ ...COMPLETA, escrito_por: autor, estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `escrito_por: ${autor}: ${JSON.stringify(r)}`);
  }
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'false' }));
  const r = write(prd, cabecera({ ...COMPLETA, escrito_por: 'agente-a', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.match((r || {}).block || '', /no sé leer la cabecera/, JSON.stringify(r));
  // un nombre de verdad pasa
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'Revisora Dos' }));
  const ok = write(prd, cabecera({ ...COMPLETA, escrito_por: 'pm.bmad_7', estado: 'aprobado', validacion: 'specs/planning-artifacts/val.md' }));
  assert.ok(!ok || !ok.block, JSON.stringify(ok));
});

// ── Decimoquinta vuelta: una clave anidada no es una de arriba ─────────────────────────────────────────────────────
test('T65 ClaveQueDecide_Anidada_NoFrenaUnBorrador @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  const prd = path.join(pa, 'prd.md');
  const anidado = 'classification:\n  status: activo\n  estado: x\n  template: interno\n';
  let r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\n${anidado}estado: borrador\n---\n`);
  assert.ok(!r || !r.block, JSON.stringify(r));
  escribir(path.join(pa, 'val.md'), cabecera({ validado_por: 'agente-b' }));
  r = write(prd, `---\nmetodo: sin-bmad\nproceso: x\n${anidado}escrito_por: agente-a\nestado: aprobado\nvalidacion: specs/planning-artifacts/val.md\n---\n`);
  assert.ok(!r || !r.block, JSON.stringify(r));
  // sin una clave en la columna 0 al comienzo, una clave con sangría puede ser de arriba: frena
  for (const raro of ['  metodo: sin-bmad\n  estado: aprobado', '{metodo: sin-bmad,\n  estado: aprobado}']) {
    r = write(prd, `---\n${raro}\n---\n`);
    assert.match((r || {}).block || '', /no sé leer la cabecera/, `${JSON.stringify(raro)}: ${JSON.stringify(r)}`);
  }
});

// ── A317: el `*** Move to:` de Codex escribe el destino, y el destino se juzga ─────────────────────────────────────
// hook-io convierte el parche en un evento por archivo: el del origen y, para el mover, otro del destino con `move_from`.
// El destino es un documento nuevo con el texto del origen después del parche: si cae en la planificación, se mira.
const { editEventsFrom } = require(path.resolve(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'hook-io.js'));
const porParche = (cwd, parche) => editEventsFrom({ tool_name: 'apply_patch', cwd, tool_input: { command: parche } }).map((e) => handle(e));

test('T66 MoverDeCodex_AlaPlanificacionAprobado_SeJuzgaElDestino @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const borrador = '---\nmetodo: sin-bmad\nproceso: x\nescrito_por: agente-a\nestado: borrador\n---\n\n# PRD\n';
  // desde fuera de la planificación
  escribir(path.join(d, 'docs', 'borrador.md'), borrador);
  let r = porParche(d, '*** Begin Patch\n*** Update File: docs/borrador.md\n*** Move to: specs/planning-artifacts/prd.md\n@@\n-estado: borrador\n+estado: aprobado\n*** End Patch');
  assert.ok(r.some((x) => x && x.block), `afuera → prd.md: ${JSON.stringify(r)}`);
  // desde una nota de la planificación (que no es un PRD) a un PRD
  escribir(path.join(d, 'specs', 'planning-artifacts', 'notas.md'), borrador.replace('borrador\n---', 'aprobado\n---'));
  r = porParche(d, '*** Begin Patch\n*** Update File: specs/planning-artifacts/notas.md\n*** Move to: specs/planning-artifacts/prd.md\n*** End Patch');
  assert.ok(r.some((x) => x && x.block), `notas.md → prd.md: ${JSON.stringify(r)}`);
});

test('T67 MoverDeCodex_QueNoApruebaOQueValida_Pasa @story-8.324 @ac-1', (t) => {
  const d = repo(t);
  const pa = path.join(d, 'specs', 'planning-artifacts');
  escribir(path.join(d, 'docs', 'borrador.md'), '---\nmetodo: sin-bmad\nproceso: x\nescrito_por: agente-a\nestado: borrador\n---\n');
  let r = porParche(d, '*** Begin Patch\n*** Update File: docs/borrador.md\n*** Move to: specs/planning-artifacts/prd.md\n@@\n-proceso: x\n+proceso: y\n*** End Patch');
  assert.ok(!r.some((x) => x && x.block), `un borrador que se muda: ${JSON.stringify(r)}`);
  // aprobado con la validación de otro agente, que llega en el mismo parche
  r = porParche(d, '*** Begin Patch\n*** Add File: specs/planning-artifacts/val.md\n+---\n+validado_por: agente-b\n+---\n*** Update File: docs/borrador.md\n*** Move to: specs/planning-artifacts/prd.md\n@@\n-estado: borrador\n+estado: aprobado\n+validacion: specs/planning-artifacts/val.md\n*** End Patch');
  assert.ok(!r.some((x) => x && x.block), `aprobado con su validación: ${JSON.stringify(r)}`);
  void pa;
});

// ── A317, vuelta 1 de la revisión ─────────────────────────────────────────────────────────────────────────────────
test('T68 MoverDeCodex_RutasRelativasALaCarpetaDelParche: el informe del mismo parche se encuentra aunque el gancho corra desde otra carpeta', (t) => {
  const d = repo(t);
  const sub = path.join(d, 'sub');
  fs.mkdirSync(sub);
  escribir(path.join(d, 'docs', 'borrador.md'), '---\nmetodo: sin-bmad\nproceso: x\nescrito_por: agente-a\nestado: borrador\n---\n');
  const r = porParche(sub, '*** Begin Patch\n*** Add File: ../specs/planning-artifacts/val.md\n+---\n+validado_por: agente-b\n+---\n*** Update File: ../docs/borrador.md\n*** Move to: ../specs/planning-artifacts/prd.md\n@@\n-estado: borrador\n+estado: aprobado\n+validacion: specs/planning-artifacts/val.md\n*** End Patch');
  assert.ok(!r.some((x) => x && x.block), JSON.stringify(r));
  // y sin el informe, la misma mudanza frena: el texto del origen se arma con su sección del parche
  const s = porParche(sub, '*** Begin Patch\n*** Update File: ../docs/borrador.md\n*** Move to: ../specs/planning-artifacts/prd.md\n@@\n-estado: borrador\n+estado: aprobado\n*** End Patch');
  assert.ok(s.some((x) => x && x.block), JSON.stringify(s));
});

test('T69 MoverDeCodex_DeLaSalidaDeBmad6ASpecs_ConElInformeQueNombraElOrigen_Pasa', (t) => {
  const d = repo(t);
  const prd = '---\nmetodo: bmad\nproceso: x\nescrito_por: agente-a\nestado: aprobado\nvalidacion: specs/planning-artifacts/prd-validation-report.md\n---\n';
  escribir(path.join(d, '_bmad-output', 'planning-artifacts', 'prd.md'), prd);
  escribir(path.join(d, 'specs', 'planning-artifacts', 'prd-validation-report.md'), cabecera({ validationTarget: '_bmad-output/planning-artifacts/prd.md', ...HUELLA }));
  const r = porParche(d, '*** Begin Patch\n*** Update File: _bmad-output/planning-artifacts/prd.md\n*** Move to: specs/planning-artifacts/prd.md\n*** End Patch');
  assert.ok(!r.some((x) => x && x.block), JSON.stringify(r));
  // un informe de otro documento sigue frenando
  escribir(path.join(d, 'specs', 'planning-artifacts', 'prd-validation-report.md'), cabecera({ validationTarget: '_bmad-output/planning-artifacts/otro.md', ...HUELLA }));
  const s = porParche(d, '*** Begin Patch\n*** Update File: _bmad-output/planning-artifacts/prd.md\n*** Move to: specs/planning-artifacts/prd.md\n*** End Patch');
  assert.ok(s.some((x) => x && x.block && /otro documento/.test(x.block)), JSON.stringify(s));
});
