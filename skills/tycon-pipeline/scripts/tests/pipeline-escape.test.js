'use strict';
// sin el perfil del equipo: la prueba fija su ambiente (scripts/tests/lib/without-team-profile.js)
require('../../../../scripts/tests/lib/without-team-profile.js');
// Los escapes del pipeline que fabrican evidencia o una exención los autoriza una persona, con la firma de la ventana
// sobre ese archivo (`marker.js sign-file`). Sin ella, el guardián de la evidencia no consume el permiso y el hook del
// encabezado frena la exención de la prueba en vivo; la frase en la conversación ya no firma. Los avisos e
// instrucciones no le dan al agente la receta de estos escapes.
//
// Los hooks corren como los corre Claude Code: un proceso aparte, el evento por la entrada y una HOME de juguete.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const GUARDIAN = path.join(SCRIPTS, 'on-dod-evidence-guard.js');
const ENCABEZADO = path.join(SCRIPTS, 'on-frontmatter-write.js');
const SID = 's-b2';
const TUID = 'toolu_escritura';

// stable-data: la ventana de 30 minutos se mide contra el reloj real; la conversación y el registro quedan cerca de él
const hace = (min) => new Date(Date.now() - min * 60000).toISOString();
const deLaPersona = (texto, min = 2) => ({ type: 'user', timestamp: hace(min), message: { role: 'user', content: texto } });

/** Una HOME con la conversación de la sesión (null = sin registro, como Codex) y el pedido que se juzga al final. */
function nuevaHome(conversacion = [], herramienta = 'Write') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pipeline-escape-'));
  if (conversacion) {
    const dir = path.join(home, '.claude', 'projects', '-repo');
    fs.mkdirSync(dir, { recursive: true });
    let padre = null;
    const out = conversacion.map((r, i) => { const u = `u-${i}`; const x = { ...r, uuid: u, parentUuid: padre }; padre = u; return x; });
    out.push({ type: 'assistant', timestamp: hace(0), uuid: 'u-pedido', parentUuid: padre,
      message: { role: 'assistant', content: [{ type: 'tool_use', id: TUID, name: herramienta, input: {} }] } });
    fs.writeFileSync(path.join(dir, `${SID}.jsonl`), out.map((r) => JSON.stringify(r)).join('\n') + '\n');
  }
  return home;
}
const estado = (home) => path.join(home, '.claude', '.tycon-pipeline');

function correr(hook, home, evento) {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  for (const k of Object.keys(env)) if (/^TYCON_|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete env[k];
  // la biblioteca del registro de frenos es la de este árbol (en la HOME de juguete no hay arnés instalado)
  env.TYCON_GUIDES_DIR = RAIZ;
  const r = spawnSync(process.execPath, [hook], {
    input: JSON.stringify({ session_id: SID, tool_use_id: TUID, ...evento }), env, encoding: 'utf8',
  });
  return { status: r.status, stderr: r.stderr || '', stdout: r.stdout || '' };
}

// ── El guardián de la evidencia ───────────────────────────────────────────────────────────────────────────────────────

/** El permiso creado hace `min` minutos y, si viene, la línea de `frenos.jsonl`. */
function conPermiso(home, { minPermiso = 1, constancia } = {}) {
  const dir = estado(home);
  fs.mkdirSync(dir, { recursive: true });
  const flag = path.join(dir, 'ALLOW_DOD_EVIDENCE_WRITE');
  fs.writeFileSync(flag, '');
  const t = new Date(Date.now() - minPermiso * 60000);
  fs.utimesSync(flag, t, t);
  if (constancia) fs.appendFileSync(path.join(dir, 'frenos.jsonl'), JSON.stringify(constancia) + '\n');
  return flag;
}
const LINEA = (extra = {}) => ({ ts: hace(2), freno: 'safety-guard', regla: 'ESC-C5', veredicto: 'escape', sha256: null,
  via: 'persona', sesion: SID, escape: 'ALLOW_DOD_EVIDENCE_WRITE', ...extra });
const escribirEvidencia = (home) => correr(GUARDIAN, home, {
  tool_name: 'Write', tool_input: { file_path: path.join(home, 'repo', '.advisors', 'dod-runtime', '9.9-20261022.md'), content: '# x' },
});

test('T5 EvidenceGuard_PermisoSinConstancia_Frena @story-8.96 — el permiso solo, o con una constancia que no es de este freno, esta sesión y esta ventana', () => {
  const casos = [
    ['sin constancia', undefined],
    ['de otra sesión', LINEA({ sesion: 'otra-sesion' })],
    ['de más de 30 minutos antes del permiso', LINEA({ ts: hace(45) })],
    ['de otra regla', LINEA({ regla: 'ESC-C1' })],
    ['de otro freno (una línea imitada)', LINEA({ freno: 'on-pre-commit' })],
    ['de otro escape', LINEA({ escape: 'dod_runtime_exempt' })],
    ['que no es un escape', LINEA({ veredicto: 'bloqueo' })],
  ];
  for (const [que, constancia] of casos) {
    const home = nuevaHome([deLaPersona('escribí la evidencia')]);
    const flag = conPermiso(home, { constancia });
    const r = escribirEvidencia(home);
    assert.strictEqual(r.status, 2, `${que}: ${r.stderr}`);
    assert.match(r.stderr, /lo decide la persona/, que);
    assert.ok(fs.existsSync(flag), `${que}: el permiso no se consume`);
  }
});

// el permiso lo consume sólo la firma de la ventana sobre ese archivo (`marker.js sign-file`, en la casa de la cuenta:
// la prueba en proceso es SignFile_ConLaVentana_ElArchivoPasa de owner-window.test.js). La línea del freno y la frase no.
test('T6 EvidenceGuard_ConstanciaViejaOFrase_YaNoPasa @story-8.96 @story-8.139 — ni la línea del freno de esta sesión ni la frase de la persona consumen el permiso', () => {
  const conConstancia = nuevaHome([deLaPersona('escribí la evidencia')]);
  const flag = conPermiso(conConstancia, { constancia: LINEA() });
  const r = escribirEvidencia(conConstancia);
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /marker\.js"? sign-file ALLOW_DOD_EVIDENCE_WRITE/);
  assert.ok(fs.existsSync(flag), 'el permiso no se consume');

  const conFrase = nuevaHome([deLaPersona('lo creé yo: autorizo ALLOW_DOD_EVIDENCE_WRITE')]);
  const flagFrase = conPermiso(conFrase);
  assert.strictEqual(escribirEvidencia(conFrase).status, 2, 'la frase de la persona no firma');
  assert.ok(fs.existsSync(flagFrase), 'con la frase, el permiso tampoco se consume');
});

// ── La exención de la prueba en vivo ──────────────────────────────────────────────────────────────────────────────────

function historia(home, status, extra = '') {
  const dir = path.join(home, 'repo', 'specs');
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, 'story-9.9-algo.md');
  fs.writeFileSync(f, `---\nepic: 9\nstory: "9.9"\ntitle: "Algo"\nstatus: ${status}\n${extra}qa_guide: off\n---\n\n# Story 9.9\n\nStatus: ${status}\n\n## Story\n\nTexto.\n`);
  return f;
}
const agregarExencion = (f, valor = 'true') => ({ tool_name: 'Edit',
  tool_input: { file_path: f, old_string: 'qa_guide: off\n', new_string: `dod_runtime_exempt: ${valor}\ndod_runtime_exempt_reason: "nada que correr"\nqa_guide: off\n` } });

test('T9 FrontmatterWrite_ExencionNueva_PideLaFrase @story-8.96 — agregarla a una historia en implementación pide la frase', () => {
  const home = nuevaHome([deLaPersona('seguí')], 'Edit');
  const f = historia(home, 'in-progress');
  const r = correr(ENCABEZADO, home, agregarExencion(f));
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /lo decide la persona/);
  assert.match(r.stderr, /marker\.js"? sign-file dod_runtime_exempt /);
  // un Write que reescribe una historia en review con la exención
  const enReview = historia(home, 'review');
  const contenido = fs.readFileSync(enReview, 'utf8').replace('qa_guide: off\n', 'dod_runtime_exempt: true\nqa_guide: off\n');
  assert.strictEqual(correr(ENCABEZADO, home, { tool_name: 'Write', tool_input: { file_path: enReview, content: contenido } }).status, 2);
  // con la frase de la persona no pasa, y no queda como escape
  const conFrase = nuevaHome([deLaPersona('Es puro texto. Autorizo dod_runtime_exempt')], 'Edit');
  const no = correr(ENCABEZADO, conFrase, agregarExencion(historia(conFrase, 'in-progress')));
  assert.strictEqual(no.status, 2, no.stderr);
  const registro = path.join(estado(conFrase), 'frenos.jsonl');
  const lineas = fs.existsSync(registro) ? fs.readFileSync(registro, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  assert.ok(!lineas.some((l) => l.freno === 'on-frontmatter-write' && l.veredicto === 'escape'), 'la frase no deja un escape');
});

test('T10 FrontmatterWrite_ExencionQueYaEstaba_Pasa @story-8.96 — la que ya estaba pasa; la de una historia que se escribe y entre comillas no', () => {
  const home = nuevaHome([deLaPersona('seguí')], 'Edit');
  // ya la tenía: se edita otra parte
  const ya = historia(home, 'in-progress', 'dod_runtime_exempt: true\n');
  const otra = correr(ENCABEZADO, home, { tool_name: 'Edit', tool_input: { file_path: ya, old_string: 'Texto.', new_string: 'Texto nuevo.' } });
  assert.strictEqual(otra.status, 0, otra.stderr);
  // mientras se escribe la historia también la pide: el agente que la escribe no se exime solo
  for (const s of ['draft', 'ready-for-dev']) {
    assert.strictEqual(correr(ENCABEZADO, home, agregarExencion(historia(home, s))).status, 2, s);
  }
  const nueva = path.join(home, 'repo', 'specs', 'story-9.10-nueva.md');
  const contenido = '---\nepic: 9\nstory: "9.10"\ntitle: "Nueva"\nstatus: draft\ndod_runtime_exempt: true\n---\n\n# Story 9.10\n';
  const crear = { tool_name: 'Write', tool_input: { file_path: nueva, content: contenido } };
  const r = correr(ENCABEZADO, home, crear);
  assert.strictEqual(r.status, 2, r.stderr);
  assert.match(r.stderr, /marker\.js"? sign-file dod_runtime_exempt /);
  // con la frase de la persona, crearla exenta no pasa
  const conFrase = nuevaHome([deLaPersona('Es puro texto. Autorizo dod_runtime_exempt')], 'Write');
  const nuevaNo = path.join(conFrase, 'repo', 'specs', 'story-9.10-nueva.md');
  fs.mkdirSync(path.dirname(nuevaNo), { recursive: true });
  assert.strictEqual(correr(ENCABEZADO, conFrase, { tool_name: 'Write', tool_input: { file_path: nuevaNo, content: contenido } }).status, 2);
  // un .md que no es una historia (una guía que la nombra) no la pide
  const guia = path.join(home, 'repo', 'guia.md');
  assert.strictEqual(correr(ENCABEZADO, home, { tool_name: 'Write', tool_input: { file_path: guia, content: '# Guía\n\ndod_runtime_exempt: true\n' } }).status, 0);
  // con comillas también la pide
  for (const v of ['"true"', "'true'"]) {
    assert.strictEqual(correr(ENCABEZADO, home, agregarExencion(historia(home, 'in-progress'), v)).status, 2, v);
  }
  // de false a true, y pasarla a implementación en la misma escritura, también la piden
  const conFalse = historia(home, 'in-progress', 'dod_runtime_exempt: false\n');
  const deFalse = correr(ENCABEZADO, home, { tool_name: 'Edit', tool_input: { file_path: conFalse, old_string: 'dod_runtime_exempt: false', new_string: 'dod_runtime_exempt: true' } });
  assert.strictEqual(deFalse.status, 2, deFalse.stderr);
  // las formas que los lectores conceden (pase adversarial): con comentario, sangrada, en el cuerpo, con CRLF o con el
  // estado entre comillas simples
  const formas = [
    ['con comentario', (s) => s.replace('qa_guide: off\n', 'dod_runtime_exempt: true # sin UI\nqa_guide: off\n')],
    ['sangrada', (s) => s.replace('qa_guide: off\n', '  dod_runtime_exempt: true\nqa_guide: off\n')],
    ['en el cuerpo', (s) => s.replace('Texto.\n', 'Texto.\ndod_runtime_exempt: true\n')],
    ['con CRLF', (s) => s.replace('qa_guide: off\n', 'dod_runtime_exempt: true\nqa_guide: off\n').replace(/\n/g, '\r\n')],
  ];
  for (const [que, cambiar] of formas) {
    const f = historia(home, 'in-progress');
    assert.strictEqual(correr(ENCABEZADO, home, { tool_name: 'Write', tool_input: { file_path: f, content: cambiar(fs.readFileSync(f, 'utf8')) } }).status, 2, que);
  }
  const comillas = historia(home, 'in-progress');
  fs.writeFileSync(comillas, fs.readFileSync(comillas, 'utf8').replace('status: in-progress', "status: 'in-progress'"));
  assert.strictEqual(correr(ENCABEZADO, home, agregarExencion(comillas)).status, 2, 'estado con comillas simples');
  const borrador = historia(home, 'ready-for-dev');
  const juntas = fs.readFileSync(borrador, 'utf8').replace(/status: ready-for-dev/g, 'status: in-progress').replace('qa_guide: off\n', 'dod_runtime_exempt: true\nqa_guide: off\n');
  assert.strictEqual(correr(ENCABEZADO, home, { tool_name: 'Write', tool_input: { file_path: borrador, content: juntas } }).status, 2);
});

// ── La exención de los revisores ──────────────────────────────────────────────────────────────────────────────────────

// FrontmatterWrite_ExencionDeRevisores_PideLaFirma: `advisors_exempt` saltea los revisores al cerrar la historia, como
// `dod_runtime_exempt` saltea la prueba en vivo. Agregarla, también al crearla, la decide el dueño con su firma sobre esa
// historia; la que ya estaba y una guía que la nombra pasan
test('T90 FrontmatterWrite_ExencionDeRevisores_PideLaFirma: agregar advisors_exempt pide la firma del dueño sobre la historia', () => {
  const home = nuevaHome([deLaPersona('seguí')], 'Edit');
  const agregar = (f, linea = 'advisors_exempt: true') => ({ tool_name: 'Edit',
    tool_input: { file_path: f, old_string: 'qa_guide: off\n', new_string: `${linea}\nadvisors_exempt_reason: "modo ágil"\nqa_guide: off\n` } });
  for (const st of ['draft', 'in-progress', 'review']) {
    const r = correr(ENCABEZADO, home, agregar(historia(home, st)));
    assert.strictEqual(r.status, 2, `${st}: ${r.stderr}`);
    assert.match(r.stderr, /la exime de los revisores/);
    assert.match(r.stderr, /marker\.js"? sign-file advisors_exempt /);
  }
  for (const forma of ['advisors_exempt: "true"', '  advisors_exempt: true', 'advisors_exempt: true # ágil']) {
    assert.strictEqual(correr(ENCABEZADO, home, agregar(historia(home, 'in-progress'), forma)).status, 2, forma);
  }
  // al crearla
  const nueva = path.join(home, 'repo', 'specs', 'story-9.11-nueva.md');
  const crear = correr(ENCABEZADO, home, { tool_name: 'Write', tool_input: { file_path: nueva, content: '---\nepic: 9\nstory: "9.11"\ntitle: "Nueva"\nstatus: done\nadvisors_exempt: true\n---\n\n# Story 9.11\n' } });
  assert.strictEqual(crear.status, 2, crear.stderr);
  // con la frase de la persona no pasa
  const conFrase = nuevaHome([deLaPersona('Autorizo advisors_exempt')], 'Edit');
  assert.strictEqual(correr(ENCABEZADO, conFrase, agregar(historia(conFrase, 'in-progress'))).status, 2);
  // la que ya estaba pasa; una guía que la nombra, también
  const ya = historia(home, 'in-progress', 'advisors_exempt: true\n');
  assert.strictEqual(correr(ENCABEZADO, home, { tool_name: 'Edit', tool_input: { file_path: ya, old_string: 'Texto.', new_string: 'Texto nuevo.' } }).status, 0);
  const guia = path.join(home, 'repo', 'guia.md');
  assert.strictEqual(correr(ENCABEZADO, home, { tool_name: 'Write', tool_input: { file_path: guia, content: '# Guía\n\nadvisors_exempt: true\n' } }).status, 0);
  // la exención de la prueba en vivo sigue pidiendo la suya
  assert.match(correr(ENCABEZADO, home, agregarExencion(historia(home, 'in-progress'))).stderr, /sign-file dod_runtime_exempt /);
});

// Firmas_ExencionDeRevisores_SoloDelDueno: la firma está en el catálogo, sobre un archivo, y no se delega aunque el perfil
// la liste: saltear los revisores es una excepción, y las excepciones pasan por el click del dueño
test('T91 Firmas_ExencionDeRevisores_SoloDelDueno: escape:advisors_exempt en el catálogo, sobre un archivo y nunca delegada', () => {
  const sig = require(path.join(RAIZ, 'scripts', 'lib', 'signatures.js'));
  const e = sig.SIGNATURES.find((x) => x.id === 'escape:advisors_exempt');
  assert.ok(e, 'está en el catálogo');
  assert.match(e.command, /marker\.js sign-file advisors_exempt <archivo>/);
  const del = require(path.join(RAIZ, 'scripts', 'lib', 'delegated-signing.js'));
  assert.ok(del.NUNCA_DELEGABLES.has('escape:advisors_exempt'), 'nunca delegable');
  assert.match(del.NUNCA_DELEGABLES.get('escape:advisors_exempt'), /sólo del dueño/);
});

// FrontmatterWrite_ExencionNueva_LoQueLosLectoresVen (pase adversarial): la exención es nueva si algún lector que la
// concede pasa de no verla a verla. «Ya estaba» no cuenta en un archivo que no era historia, ni en un renglón que ningún
// lector concede (sangrado en el cuerpo, entre comillas). El encabezado se lee como el portón de CI (con un espacio
// después de las rayas o la marca de orden de bytes), un Edit con renglones de Windows se aplica como lo aplica la
// herramienta, y un parche de Codex que no se puede reconstruir igual cuenta la exención que agrega
test('T92 FrontmatterWrite_ExencionNueva_LoQueLosLectoresVen: dos pasos, cuerpo, comillas, encabezado ancho, Windows y Codex', () => {
  for (const campo of ['advisors_exempt', 'dod_runtime_exempt']) {
    const home = nuevaHome([deLaPersona('seguí')], 'Edit');
    const dir = path.join(home, 'repo', 'specs');
    const frena = (evento, que) => { const r = correr(ENCABEZADO, home, evento); assert.strictEqual(r.status, 2, `${campo}, ${que}: ${r.stderr}`); };
    const pasa = (evento, que) => { const r = correr(ENCABEZADO, home, evento); assert.strictEqual(r.status, 0, `${campo}, ${que}: ${r.stderr}`); };
    const editar = (file, de, a2) => ({ tool_name: 'Edit', tool_input: { file_path: file, old_string: de, new_string: a2 } });
    // en dos pasos: primero sin story ni status (no es historia), después se le agregan
    const dos = path.join(dir, 'story-9.50-dos.md');
    fs.mkdirSync(dir, { recursive: true });
    const sinHistoria = `---\nepic: 9\ntitle: "Dos"\n${campo}: true\n---\n\n# Dos\n`;
    pasa({ tool_name: 'Write', tool_input: { file_path: dos, content: sinHistoria } }, 'un archivo que no es historia');
    fs.writeFileSync(dos, sinHistoria);
    frena(editar(dos, 'title: "Dos"\n', 'story: "9.50"\nstatus: in-progress\ntitle: "Dos"\n'), 'en dos pasos');
    // un ejemplo sangrado en el cuerpo no es la exención: agregarla al encabezado la pide; editar otra parte, no
    const conEjemplo = historia(home, 'in-progress');
    fs.writeFileSync(conEjemplo, fs.readFileSync(conEjemplo, 'utf8').replace('Texto.\n', `Texto.\n\n    ${campo}: true\n`));
    frena(editar(conEjemplo, 'qa_guide: off\n', `${campo}: true\nqa_guide: off\n`), 'con un ejemplo en el cuerpo');
    pasa(editar(conEjemplo, '## Story', '## La historia'), 'editar otra parte de una historia con el ejemplo');
    // de entre comillas a sin comillas
    const comillas = historia(home, 'in-progress', `${campo}: "true"\n`);
    frena(editar(comillas, `${campo}: "true"`, `${campo}: true`), 'de entre comillas a sin comillas');
    // el encabezado con un espacio después de las rayas, o con la marca de orden de bytes
    for (const [que, cambiar] of [['rayas con espacio', (t) => t.replace(/^---\n/, '--- \n')], ['marca de orden de bytes', (t) => '\uFEFF' + t]]) {
      const h = historia(home, 'in-progress');
      fs.writeFileSync(h, cambiar(fs.readFileSync(h, 'utf8')));
      frena(editar(h, 'qa_guide: off\n', `${campo}: true\nqa_guide: off\n`), que);
    }
    // una historia con renglones de Windows y un Edit de varios renglones con \n
    const crlf = historia(home, 'in-progress');
    fs.writeFileSync(crlf, fs.readFileSync(crlf, 'utf8').replace(/\n/g, '\r\n'));
    frena(editar(crlf, 'status: in-progress\nqa_guide: off\n', `status: in-progress\n${campo}: true\nqa_guide: off\n`), 'renglones de Windows');
    // parches de Codex que no se reconstruyen igual: un tramo sólo con lo agregado, y el primero sin @@
    for (const [que, cuerpo] of [['sólo agregado', `@@\n+${campo}: true`], ['sin @@', ` status: in-progress\n+${campo}: true\n qa_guide: off`]]) {
      const h = historia(home, 'in-progress');
      frena({ tool_name: 'Edit', tool_name_raw: 'apply_patch', tool_input: { file_path: h, command: `*** Begin Patch\n*** Update File: ${h}\n${cuerpo}\n*** End Patch\n` } }, `Codex, ${que}`);
    }
  }
});

// FrontmatterWrite_ComillasCurvasYMoveTo (pase adversarial del #1577): la herramienta Edit encuentra el texto aunque la
// historia traiga comillas curvas y old_string rectas, y un parche de Codex con «Move to» escribe el destino. El freno los
// juzga igual que la herramienta: la exención y el paso a done siguen pidiendo su firma
test('T93 FrontmatterWrite_ComillasCurvasYMoveTo: el Edit con comillas rectas y el parche que mueve a la historia se juzgan', () => {
  const home = nuevaHome([deLaPersona('seguí')], 'Edit');
  const frena = (evento, que) => { const r = correr(ENCABEZADO, home, evento); assert.strictEqual(r.status, 2, `${que}: ${r.stderr}`); };
  const pasa = (evento, que) => { const r = correr(ENCABEZADO, home, evento); assert.strictEqual(r.status, 0, `${que}: ${r.stderr}`); };
  const curvas = () => {
    const h = historia(home, 'in-progress');
    fs.writeFileSync(h, fs.readFileSync(h, 'utf8').replace(/^title: .*$/m, 'title: “Algo”').replace('Texto.', 'Texto ‘citado’.'));
    return h;
  };
  const editar = (file, de, a2) => ({ tool_name: 'Edit', tool_input: { file_path: file, old_string: de, new_string: a2 } });
  for (const campo of ['advisors_exempt', 'dod_runtime_exempt']) {
    frena(editar(curvas(), 'title: "Algo"', `title: "Algo"\n${campo}: true`), `${campo} con comillas rectas sobre curvas`);
  }
  frena(editar(curvas(), 'title: "Algo"\nstatus: in-progress', 'title: "Algo"\nstatus: done'), 'el paso a done con comillas rectas sobre curvas');
  // un cambio cualquiera con comillas rectas sobre curvas sigue pasando, y uno que no encuentra nada también (el Edit falla)
  pasa(editar(curvas(), "Texto 'citado'.", "Texto 'citado' de nuevo."), 'un cambio del cuerpo con comillas rectas');
  pasa(editar(curvas(), 'no está', `advisors_exempt: true`), 'un Edit que no encuentra el texto');
  // Codex: un borrador que no es .md, movido a la historia con «Move to»
  const dir = path.join(home, 'repo', 'specs');
  const borrador = path.join(dir, 'borrador.txt');
  fs.writeFileSync(borrador, '---\nepic: 9\nstory: "9.9"\ntitle: "Algo"\nstatus: in-progress\nadvisors_exempt: true\n---\n\nTexto.\n');
  const destino = path.join(dir, 'story-9.9-movida.md');
  const mover = { tool_name: 'Edit', tool_name_raw: 'apply_patch', cwd: dir, tool_input: { file_path: borrador,
    command: '*** Begin Patch\n*** Update File: borrador.txt\n*** Move to: story-9.9-movida.md\n@@\n-Texto.\n+Texto ok.\n*** End Patch\n' } };
  frena(mover, 'Codex: Move to desde un .txt hacia la historia');
  // el mismo parche sin la exención en el borrador pasa: mover no es eximirse
  fs.writeFileSync(borrador, fs.readFileSync(borrador, 'utf8').replace('advisors_exempt: true\n', ''));
  pasa(mover, 'Codex: Move to sin exención');
  assert.ok(!fs.existsSync(destino), 'el freno no escribe el destino');
});

// ── Los avisos no recetan los escapes ─────────────────────────────────────────────────────────────────────────────────

// Lo que le da al agente el escape como salida: el comando o el renglón que lo activa.
const RECETAS = [
  /--force-manual\b/,
  /--trust-ran\b/,
  /DOD_BYPASS=1/,
  /touch\b[^\n]*ALLOW_DOD_EVIDENCE_WRITE/,
  /dod_runtime_exempt: true/,
  /advisors_exempt: true/,
];
// Un renglón que nombra el escape y dice que lo decide la persona, con su frase, no es una receta.
const DE_LA_PERSONA = /autorizo|la persona|lo decide (?:el dev|la persona)/i;
// En el código, sólo cuentan los textos que se le muestran al agente; en las instrucciones, todo renglón.
// (cualquier `.push(` de renglones de un aviso, no sólo `lines`: el validador encontró uno en `pl.push`)
const EMISOR = /console\.(?:error|log|warn)\(|\.push\(|stderr\.write\(|estricto\(|mensaje:|^\s*(?:[:?+]\s*)?['"`]/;
const AVISOS = [
  'skills/tycon-pipeline/scripts/marker.js',
  // pipeline.js con sus partes de lib/
  ...require(path.join(__dirname, 'lib', 'pipeline-source.js')).files().map((f) => path.relative(RAIZ, f)),
  'skills/tycon-pipeline/scripts/on-frontmatter-write.js',
  'skills/tycon-pipeline/scripts/on-pre-commit.js',
  'skills/tycon-pipeline/scripts/on-dod-evidence-guard.js',
  'scripts/ci/tycon-ci-gate.js',
];
const INSTRUCCIONES = [
  'skills/tycon-pipeline/SKILL.md',
  'skills/tycon-pipeline/steps/step-06-run-tests.md',
  'skills/tycon-pipeline/steps/step-07-reviewers.md',
  'skills/tycon-pipeline/steps/step-10-live-check.md',
  'guides/ci-gate.md',
];

test('T16 Avisos_NoRecetanLosEscapes @story-8.96 — los avisos y las instrucciones dicen que lo decide la persona y no dan el comando', () => {
  const malos = [];
  for (const [lista, esCodigo] of [[AVISOS, true], [INSTRUCCIONES, false]]) {
    for (const rel of lista) {
      const lineas = fs.readFileSync(path.join(RAIZ, rel), 'utf8').split('\n');
      lineas.forEach((l, i) => {
        if (!RECETAS.some((re) => re.test(l))) return;
        if (esCodigo && !EMISOR.test(l)) return;
        // la frase puede venir en el renglón de al lado del mismo aviso
        const cerca = lineas.slice(Math.max(0, i - 1), i + 2).join('\n');
        if (!DE_LA_PERSONA.test(cerca)) malos.push(`${rel}:${i + 1}: ${l.trim().slice(0, 120)}`);
      });
    }
  }
  assert.deepStrictEqual(malos, []);
});

// ── La coordinadora corre el guion de firma para otra sesión ──────────────────────────────────────────────────────────
//
// El guion de verdad, por subproceso, con una HOME de juguete. El pedido lo arma `decidir` de verdad, con el evento de
// la sesión que pide (ses-coord); el guion lo verifica de verdad, con el árbol de procesos que dice la prueba
// (window-passed.js con `arbol`): nada se da por pasado.

const { execFileSync } = require('child_process');
const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
// Estos casos corren el guion como si lo hubiera lanzado la ventana de Mac o Linux. En Windows la ventana pide que al guion
// lo lance la consola de la herramienta, y en un Windows de verdad el arnés no deja fingir otro sistema (runtime-waiver.js);
// tampoco se delega (firman el click o el «aprobado»). En Windows quedan sin medir, con el motivo a la vista: esa ventana la
// miden windows-control-signature.test.js y runtime-waiver-windows.test.js
const SIN_VENTANA = process.platform === 'win32'
  && 'NO MEDIDO en Windows: la ventana de Windows pide que al guion lo lance la consola de la herramienta, y en Windows no se delega; la prueba imita la ventana de Mac y Linux (la de Windows la miden windows-control-signature y runtime-waiver-windows)';
const DS = require(path.join(RAIZ, 'scripts', 'lib', 'delegated-signing.js'));
const { conVentana, arbolDelFreno, arbolDelGuion } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'window-passed.js'));
// los guiones van dentro del texto de los comandos: en Windows, con `/` (lib/shell-path.js); node los corre igual
const { shellPath } = require(path.join(RAIZ, 'scripts', 'tests', 'lib', 'shell-path.js'));
const MARKER = shellPath(path.join(SCRIPTS, 'marker.js'));
const COORD = 'ses-coord';
const DESTINO = 'ses-a';
// stable-data: el registro del pedido se escribe con esta hora y el guion lo verifica un minuto después
const AHORA = Date.now();
const HUELLA = 'a1b2c3d4e5f60718';
// la coordinadora firma por el dueño sólo con approvals.relay_session en el perfil
const PERFIL = { relay_session: 'coordinadora', delegated_signing: ['plan-approval'], owner_only: [], delegated_machines: [{ id: HUELLA, label: 'Mac de prueba' }] };

const comillas = (a) => { const v = shellPath(a); return /[\s"]/.test(v) ? `"${v}"` : v; };

/** El repo con dos stories, la HOME de juguete y las corridas de ses-a (9.91, en «Aprobar el plan») y de ses-coord (9.92). */
function laboratorioOtraSesion(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'otra-sesion-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const repo = path.join(base, 'repo');
  const home = path.join(base, 'home');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  fs.mkdirSync(home);
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...a], { stdio: 'ignore' });
  git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
  const historia = (n) => {
    const f = path.join(repo, 'specs', `story-${n}-juguete.md`);
    fs.writeFileSync(f, ['---', `story: "${n}"`, 'title: "juguete"', 'status: in-progress', 'files_to_modify:', '  - README.md', '---', '', `# Story ${n}`, ''].join('\n'));
    return f;
  };
  const stories = { [DESTINO]: historia('9.91'), [COORD]: historia('9.92') };
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git('add', '.'); git('commit', '-qm', 'base');
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_LANE_LLM: '0', TYCON_PROFILE: '0' };
  for (const k of ['TYCON_HOME', 'CLAUDE_CODE_SESSION_ID', 'TYCON_SESSION_ID', 'CODEX_SESSION_ID', 'NODE_OPTIONS']) delete env[k];
  const estadoDir = path.join(home, '.claude', '.tycon-pipeline');
  const lab = { base, repo, home, env, estadoDir, stories };
  /** marker.js como lo corre `sid`; `ventana` = las opciones de window-passed.js (sin ellas, sin ventana). */
  lab.marker = (sid, args, ventana) => spawnSync(process.execPath, [MARKER, ...args], { cwd: repo, encoding: 'utf8',
    env: ventana ? conVentana({ ...env, CLAUDE_CODE_SESSION_ID: sid }, ventana) : { ...env, CLAUDE_CODE_SESSION_ID: sid } });
  lab.marcador = (sid) => path.join(estadoDir, 'active', `${sid}.json`);
  lab.leer = (sid) => { try { return fs.readFileSync(lab.marcador(sid), 'utf8'); } catch (_) { return null; } };
  for (const [sid, storyId] of [[DESTINO, '9.91'], [COORD, '9.92']]) {
    const set = lab.marker(sid, ['set', JSON.stringify({ storyId, storyPath: stories[sid], repoPath: repo })]);
    assert.strictEqual(set.status, 0, set.stderr);
    for (const n of ['0', '1', '2']) lab.marker(sid, ['complete-step', n], {});
  }
  /** El pedido de la ventana, como lo arma el freno ante el comando de ses-coord; `tramite`: qué firmas da el arnés solo. */
  lab.pedir = (cmd, { delegacion = () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite = null } = {}) => ow.decidir({
    evento: { session_id: COORD, tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: cmd } },
    escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: home, ahora: AHORA, delegacion, clasificar: () => null,
    ...(tramite ? { tramite, huellaDeLaMaquina: () => ({ huella: HUELLA }) } : {}) });
  /** El guion que corre ses-coord con la ventana aprobada (el árbol del comando); `sesionEn`: su variable de sesión al salir. */
  lab.correr = (args) => {
    const cmd = `node ${MARKER} ${args.map(comillas).join(' ')}`;
    const sesionEn = path.join(base, `sesion-${Math.random().toString(36).slice(2)}`);
    const r = lab.marker(COORD, args.map((a) => shellPath(a)), { arbol: { arbol: arbolDelGuion(home, cmd), pid: 301, ahora: AHORA + 60000 }, sesionEn });
    let sesion = null;
    try { sesion = fs.readFileSync(sesionEn, 'utf8'); } catch (_) { sesion = null; }
    return { ...r, cmd, sesion };
  };
  lab.comando = (args) => `node ${MARKER} ${args.map(comillas).join(' ')}`;
  lab.vigentes = () => { try { return fs.readdirSync(ow.carpeta(home)).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };
  lab.gates = () => { try { return fs.readFileSync(path.join(estadoDir, 'gates.log'), 'utf8').split('\n').filter(Boolean).map(JSON.parse); } catch (_) { return []; } };
  lab.aprobaciones = (sid) => {
    const runDir = require(path.join(SCRIPTS, 'pipeline.js')).resolveRunDir(repo, sid === DESTINO ? '9.91' : '9.92', false, stories[sid]);
    try { return fs.readFileSync(path.join(runDir, 'approvals.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse); } catch (_) { return []; }
  };
  return lab;
}

const APROBAR = ['complete-step', 'approve-plan', '--for-session', DESTINO, '--approved', 'dale, seguí'];
const EXIMIR = ['waive-critical', '--rule', 'SEC-C1', '--reason', 'lo cubre otra capa', '--for-session', DESTINO];

test('Guion_ForSession_EscribeElMarcadorDestino (T5) @story-8.142 @ac-2 @ac-3', { skip: SIN_VENTANA }, (t) => {
  const lab = laboratorioOtraSesion(t);
  const deCoord = lab.leer(COORD);
  // el plan de ses-a, aprobado en la ventana de ses-coord
  assert.strictEqual(lab.pedir(lab.comando(APROBAR)).decision, 'ask');
  let r = lab.correr(APROBAR);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const destino = JSON.parse(lab.leer(DESTINO));
  assert.strictEqual(destino.planApproval.via, 'ventana');
  assert.strictEqual(destino.planApproval.por, COORD, 'la constancia dice quién la pidió');
  assert.ok((destino.stepsCompleted || []).some((s) => String(s) === 'approve-plan' || String(s) === '3'), 'el paso quedó completo en ses-a');
  assert.strictEqual(lab.leer(COORD), deCoord, 'el marcador de ses-coord quedó igual byte a byte');
  assert.strictEqual(r.sesion, DESTINO, 'después de la firma la variable de sesión del proceso dice ses-a');
  const firmado = lab.gates().filter((g) => g.name === 'plan-approval-signed');
  assert.strictEqual(firmado.length, 1);
  assert.deepStrictEqual([firmado[0].sesion, firmado[0].destino, firmado[0].via], [COORD, DESTINO, 'ventana']);
  // la exención de un crítico de ses-a: la aprobación queda en la corrida de ses-a, con quién la pidió
  assert.strictEqual(lab.pedir(lab.comando(EXIMIR)).decision, 'ask');
  r = lab.correr(EXIMIR);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const exencion = lab.aprobaciones(DESTINO).find((l) => /exencion SEC-C1/.test(l.que));
  assert.ok(exencion, 'la exención quedó en la corrida de ses-a');
  assert.strictEqual(exencion.por, COORD);
  assert.ok(!lab.aprobaciones(COORD).some((l) => /exencion/.test(l.que)), 'nada en la corrida de ses-coord');
  assert.strictEqual(lab.leer(COORD), deCoord);
  assert.strictEqual(r.sesion, DESTINO);
});

test('Guion_ForSession_DestinoSinMarcador_Sale2 (T6) @story-8.142 @ac-2', (t) => {
  const lab = laboratorioOtraSesion(t);
  const antes = { [DESTINO]: lab.leer(DESTINO), [COORD]: lab.leer(COORD) };
  // una sesión sin marcador abierto: el chequeo antes de la ventana no la abre, y el guion sale 2 antes de la firma
  const sinMarcador = ['complete-step', 'approve-plan', '--for-session', 'ses-z', '--approved', 'dale'];
  const p = lab.pedir(lab.comando(sinMarcador));
  assert.strictEqual(p.decision, 'deny', p.texto);
  assert.match(p.texto, /No abrí la ventana[\s\S]*ses-z/);
  let r = lab.correr(sinMarcador);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /ses-z/);
  assert.strictEqual(lab.vigentes().length, 0, 'sin pedido');
  assert.strictEqual(lab.leer('ses-z'), null, 'no creó el marcador de ses-z');
  // un subcomando que no es una firma, para otra sesión
  r = lab.correr(['set-check', 'dod', 'green', '--manual', '--for-session', DESTINO]);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  // la salida de una ejecución perdida nombra otra sesión que la de --for-session: la ventana no la pide, y el guion
  // sale 2
  const ajena = ['clear-session', 'ses-x', '--lost', '--for-session', DESTINO];
  assert.strictEqual(lab.pedir(lab.comando(ajena)).decision, 'deny');
  r = lab.correr(ajena);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.strictEqual(lab.vigentes().length, 0, 'ningún registro pedido');
  // sin variable de sesión y sin --terminal: sale 2 sin pasar por la firma
  r = lab.marker('', APROBAR, {});
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /--terminal/);
  // sin variable de sesión, con --terminal: un subcomando que no es firma no escribe el marcador nombrado, y la salida
  // de una ejecución perdida tiene que nombrar esa misma sesión
  r = lab.marker('', ['set-check', 'dod', 'green', '--manual', '--terminal', '--for-session', DESTINO], {});
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  r = lab.marker('', ['clear-session', 'ses-x', '--lost', '--terminal', '--for-session', DESTINO], {});
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /ses-x/);
  // un marcador que no se puede leer no es «sin ejecución abierta»
  fs.writeFileSync(lab.marcador('ses-rota'), '{ no es json');
  const rota = ['complete-step', 'approve-plan', '--for-session', 'ses-rota', '--approved', 'dale'];
  const pr = lab.pedir(lab.comando(rota));
  assert.strictEqual(pr.decision, 'deny', pr.texto);
  assert.match(pr.texto, /no pude leer/);
  r = lab.correr(rota);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /no pude leer/);
  assert.strictEqual(lab.vigentes().length, 0, 'ningún registro pedido');
  // el plan con la regla de riesgo bajo no pide firma: para otra sesión sale 2 sin anotar nada en su corrida
  const aprobacionesAntes = lab.aprobaciones(DESTINO).length;
  const gatesAntes = lab.gates().length;
  r = lab.correr(['complete-step', 'approve-plan', '--auto-approved', 'riesgo bajo', '--for-session', DESTINO]);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /falta la cita de la persona/);
  assert.strictEqual(lab.aprobaciones(DESTINO).length, aprobacionesAntes, 'ninguna aprobación en la corrida de ses-a');
  assert.strictEqual(lab.gates().length, gatesAntes, 'ningún renglón en gates.log');
  assert.deepStrictEqual({ [DESTINO]: lab.leer(DESTINO), [COORD]: lab.leer(COORD) }, antes, 'nada escrito');
  assert.ok(!lab.gates().some((g) => /-signed$/.test(g.name)), 'nada firmado');
  // el plan con el número del marcador viejo es la misma firma que reconoce el freno: el guion no lo rechaza por eso
  const viejo = ['complete-step', '3', '--for-session', DESTINO, '--approved', 'dale'];
  assert.deepStrictEqual(ow.firmasDelComando(lab.comando(viejo)), ['plan-approval']);
  r = lab.correr(viejo);
  assert.doesNotMatch(r.stderr, /no es una firma que se pida/);
});

test('Guion_ForSession_PlanSinCita_DiceQueFaltaYElComando: el plan de otra sesión sin --approved dice qué falta, no que no es una firma', (t) => {
  const lab = laboratorioOtraSesion(t);
  const antes = { [DESTINO]: lab.leer(DESTINO), [COORD]: lab.leer(COORD) };
  const gatesAntes = lab.gates().length;
  // el plan con su nombre y con el número viejo: es la firma que se pide para otra sesión, sólo le falta la cita
  // la ruta, como la da el aviso: en Windows con «/», para el bash de Git (T-1121)
  const cli = require('../lib/portable-tools.js').consolePath(MARKER);
  for (const paso of ['approve-plan', '3']) {
    const r = lab.correr(['complete-step', paso, '--for-session', DESTINO]);
    assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stderr, /no es una firma que se pida/);
    assert.match(r.stderr, /falta la cita de la persona/);
    // el comando exacto: con la cita para que el freno arme el cuadro, o con --terminal en la terminal de la persona
    assert.ok(r.stderr.includes(`node ${cli} complete-step ${paso} --approved '<la cita de la persona>' --for-session ${DESTINO}`), r.stderr);
    assert.ok(r.stderr.includes(`node ${cli} complete-step ${paso} --terminal --for-session ${DESTINO}`), r.stderr);
    assert.match(r.stderr, /No se escribió nada\./);
  }
  // sin la cita sigue sin firmarse: nada escrito en ninguna de las dos corridas, ni en gates.log, ni un pedido de ventana
  assert.deepStrictEqual({ [DESTINO]: lab.leer(DESTINO), [COORD]: lab.leer(COORD) }, antes, 'nada escrito');
  assert.strictEqual(lab.gates().length, gatesAntes, 'ningún renglón en gates.log');
  assert.strictEqual(lab.vigentes().length, 0, 'ningún pedido de ventana');
  // el freno tampoco lo toma por firma: no arma un cuadro sin la cita
  assert.deepStrictEqual(ow.firmasDelComando(lab.comando(['complete-step', 'approve-plan', '--for-session', DESTINO])), []);
});

test('Guion_ForSession_EjecucionPerdida_DiceQuienPidio (T5) @story-8.142 @ac-3', { skip: SIN_VENTANA }, (t) => {
  // la apertura de la ejecución de ses-a en el registro, como la deja el arranque del pipeline
  const abrir = (lab) => require(path.join(SCRIPTS, 'lib', 'open-runs.js')).abrir({ sid: DESTINO, story: '9.91', storyPath: lab.stories[DESTINO], repo: lab.repo,
    runDir: JSON.parse(lab.leer(DESTINO)).runDir || path.join(lab.repo, '.advisors', 'pipeline-runs', '9.91-juguete'), home: lab.home });
  // cerrar como perdida la ejecución de ses-a, pedido desde ses-coord: el cierre dice que lo pidió ses-coord
  let lab = laboratorioOtraSesion(t);
  abrir(lab);
  const perdida = ['clear-session', DESTINO, '--lost', '--for-session', DESTINO];
  assert.strictEqual(lab.pedir(lab.comando(perdida)).decision, 'ask');
  let r = lab.correr(perdida);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  let cierre = lab.gates().filter((g) => g.name === 'run-close' && g.sesion === DESTINO).pop();
  assert.ok(cierre, 'quedó el cierre de la ejecución de ses-a');
  assert.strictEqual(cierre.por, COORD);
  assert.match(cierre.motivo, new RegExp(COORD));
  // rearmarla: el marcador de ses-a y el cierre dicen quién lo pidió
  lab = laboratorioOtraSesion(t);
  abrir(lab);
  const rearmar = ['restore', DESTINO, '--for-session', DESTINO];
  assert.strictEqual(lab.pedir(lab.comando(rearmar)).decision, 'ask');
  r = lab.correr(rearmar);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.strictEqual(JSON.parse(lab.leer(DESTINO)).por, COORD);
  // cada cierre que deja el rearmado (la perdida y, si la había, la propia reemplazada) dice quién lo pidió
  const cierres = lab.gates().filter((g) => g.name === 'run-close' && g.sesion === DESTINO);
  assert.ok(cierres.length >= 1);
  for (const c of cierres) assert.strictEqual(c.por, COORD, c.motivo);
});

test('Guion_ForSession_SalidaDeOtraSesion_PorDelegacionYSinFirma', { skip: SIN_VENTANA }, (t) => {
  const abrir = (lab) => require(path.join(SCRIPTS, 'lib', 'open-runs.js')).abrir({ sid: DESTINO, story: '9.91', storyPath: lab.stories[DESTINO], repo: lab.repo,
    runDir: JSON.parse(lab.leer(DESTINO)).runDir || path.join(lab.repo, '.advisors', 'pipeline-runs', '9.91-juguete'), home: lab.home });
  const designar = (lab) => {
    const d = { name: 'relay-designation', status: 'ok', ts: new Date(AHORA - 3600000).toISOString(), sesion: COORD, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
    fs.appendFileSync(path.join(lab.estadoDir, 'gates.log'), `${[d, DS.confirmationRecord(d, new Date(AHORA - 3500000).toISOString())].map((l) => JSON.stringify(l)).join('\n')}\n`);
  };
  const delegacion = (perfil) => (o) => DS.delegaSinVentana({ ...o, perfil: () => perfil, huella: () => ({ huella: HUELLA }) });
  const DELEGA = { ...PERFIL, delegated_signing: ['lost-run'] };
  // la ejecución perdida de ses-a, cerrada o rearmada desde la designada: lost-run la firma la coordinadora por
  // delegación (con el perfil que la nombra y, desde T-949, también sin nombrarla); owner_only la devuelve al dueño
  for (const args of [['clear-session', DESTINO, '--lost', '--for-session', DESTINO], ['restore', DESTINO, '--for-session', DESTINO]]) {
    const lab = laboratorioOtraSesion(t);
    designar(lab);
    abrir(lab);
    const p = lab.pedir(lab.comando(args), { delegacion: delegacion(DELEGA) });
    assert.strictEqual(p.decision, 'allow', `${args[0]}: ${p.texto}`);
    const r = lab.correr(args);
    assert.strictEqual(r.status, 0, `${args[0]}: ${r.stdout}${r.stderr}`);
    const firmadas = lab.gates().filter((g) => g.name === 'lost-run-signed');
    assert.deepStrictEqual(firmadas.map((g) => g.via), ['delegacion'], args[0]);
    assert.strictEqual(lab.vigentes().length, 0, `${args[0]}: el pedido se gasta`);
    // sin nombrarla en el perfil, la delega igual (T-949)
    const sinNombrar = laboratorioOtraSesion(t);
    designar(sinNombrar);
    abrir(sinNombrar);
    assert.strictEqual(sinNombrar.pedir(sinNombrar.comando(args), { delegacion: delegacion(PERFIL) }).decision, 'allow', `${args[0]} sin nombrarla`);
    // con lost-run en owner_only, la misma salida pide la ventana del dueño
    const otro = laboratorioOtraSesion(t);
    designar(otro);
    abrir(otro);
    const q = otro.pedir(otro.comando(args), { delegacion: delegacion({ ...PERFIL, owner_only: ['lost-run'] }) });
    assert.strictEqual(q.decision, 'ask', `${args[0]} sólo del dueño`);
    assert.match(q.texto, new RegExp(`sesión ${DESTINO}`));
  }
  // la ejecución vieja que no está perdida (el marcador está): la designada la cierra sin firma, y el cierre lo dice
  const lab = laboratorioOtraSesion(t);
  const r = lab.marker(COORD, ['clear-session', DESTINO]);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.strictEqual(lab.leer(DESTINO), null, 'el marcador de ses-a ya no está');
  assert.strictEqual(lab.pedir(lab.comando(['clear-session', DESTINO])).decision, 'none', 'no es una firma');
  // `clear` es de la propia sesión: para otra sesión sale 2 y nombra el comando que sí la cierra
  const otra = laboratorioOtraSesion(t);
  const antes = otra.leer(DESTINO);
  const c = otra.marker(COORD, ['clear', '--for-session', DESTINO]);
  assert.strictEqual(c.status, 2, `${c.stdout}${c.stderr}`);
  assert.match(c.stderr, new RegExp(`clear-session ${DESTINO}`));
  assert.strictEqual(otra.leer(DESTINO), antes, 'no tocó el marcador de ses-a');
});

// 🔴 Falla con: el freno deja pasar una excepción de trámite delegada y su guion la niega («no trae el control previo»):
// owner-next la daría por delegada y la coordinadora no la podría firmar.
test('ExcepcionesDeTramite_ForSession_ElGuionFirmaPorDelegacion', { skip: SIN_VENTANA }, (t) => {
  const designar = (lab) => {
    const d = { name: 'relay-designation', status: 'ok', ts: new Date(AHORA - 3600000).toISOString(), sesion: COORD, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
    fs.appendFileSync(path.join(lab.estadoDir, 'gates.log'), `${[d, DS.confirmationRecord(d, new Date(AHORA - 3500000).toISOString())].map((l) => JSON.stringify(l)).join('\n')}\n`);
  };
  const delegacion = (perfil) => (o) => DS.delegaSinVentana({ ...o, perfil: () => perfil, huella: () => ({ huella: HUELLA }) });
  const casos = [
    ['escape:force-manual', (lab) => ['set-check', 'tests', 'green', '--force-manual', '--for-session', DESTINO]],
    ['escape:ALLOW_DOD_EVIDENCE_WRITE', (lab) => ['sign-file', 'ALLOW_DOD_EVIDENCE_WRITE', path.join(lab.repo, '.advisors', 'dod.md'), '--for-session', DESTINO]],
    ['escape:red-control-test-edit', (lab) => ['sign-file', 'red-control-test-edit', path.join(lab.repo, 'scripts', 'tests', 'x.test.js'), '--for-session', DESTINO]],
  ];
  for (const [firma, armar] of casos) {
    const lab = laboratorioOtraSesion(t);
    designar(lab);
    const args = armar(lab);
    const p = lab.pedir(lab.comando(args), { delegacion: delegacion({ ...PERFIL, delegated_signing: [firma] }) });
    assert.deepStrictEqual([p.decision, p.via], ['allow', 'delegacion'], `${firma}: ${p.texto}`);
    const r = lab.correr(args);
    assert.strictEqual(r.status, 0, `${firma}: ${r.stdout}${r.stderr}`);
    const firmadas = lab.gates().filter((g) => g.name === `${firma}-signed`);
    assert.deepStrictEqual(firmadas.map((g) => g.via), ['delegacion'], firma);
    assert.strictEqual(lab.vigentes().length, 0, `${firma}: el pedido se gasta`);
    // sin su nombre en el perfil, la misma firma pide la ventana del dueño
    const otro = laboratorioOtraSesion(t);
    designar(otro);
    assert.strictEqual(otro.pedir(otro.comando(armar(otro)), { delegacion: delegacion(PERFIL) }).decision, 'ask', `${firma} sin delegar`);
  }
});

// 🔴 Falla con: cerrar como deuda, el rojo esperado de la matriz y apagar el modo autónomo, delegados en el perfil, no
// se pueden correr para otra sesión (los pedía el freno de seguridad en la sesión propia): le llegaban al dueño.
test('TresFirmasDelFreno_ForSession_LaCoordinadoraLasFirmaPorDelegacion', { skip: SIN_VENTANA }, (t) => {
  const designar = (lab) => {
    const d = { name: 'relay-designation', status: 'ok', ts: new Date(AHORA - 3600000).toISOString(), sesion: COORD, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
    fs.appendFileSync(path.join(lab.estadoDir, 'gates.log'), `${[d, DS.confirmationRecord(d, new Date(AHORA - 3500000).toISOString())].map((l) => JSON.stringify(l)).join('\n')}\n`);
  };
  const delegacion = (perfil) => (o) => DS.delegaSinVentana({ ...o, perfil: () => perfil, huella: () => ({ huella: HUELLA }) });
  const destino = (lab) => JSON.parse(lab.leer(DESTINO));
  const cambiar = (lab, f) => { const m = destino(lab); f(m); fs.writeFileSync(lab.marcador(DESTINO), JSON.stringify(m)); };
  // la historia de ses-a con un criterio, su prueba y su deuda anotada
  const conDeuda = (lab) => fs.appendFileSync(lab.stories[DESTINO], ['## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado uno.', '',
    '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| T1 | `a.uno` | 1 | integration | x | y |', '',
    '## Dev Agent Record', '', '- Deuda: DEF-9.91-juguete — falta la librería', ''].join('\n'));
  const d = new Date();
  const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const casos = [
    ['escape:set-autonomous', (lab) => cambiar(lab, (m) => { m.autonomous = true; }), ['set-autonomous', 'false', '--for-session', DESTINO],
      (m) => assert.strictEqual(m.autonomous, false)],
    ['escape:cerrar-como-deuda', (lab) => conDeuda(lab), ['close-as-debt', '--reason', 'falta la librería', '--debt', 'DEF-9.91-juguete', '--for-session', DESTINO],
      (m) => assert.deepStrictEqual([m.cierre.estado, m.cierre.deuda, m.cierre.via, m.cierre.por], ['deuda', 'DEF-9.91-juguete', 'delegacion', COORD])],
    ['escape:rojo-esperado-de-la-matriz', (lab) => { conDeuda(lab); cambiar(lab, (m) => { m.cierre = { estado: 'deuda', deuda: 'DEF-9.91-juguete', motivo: 'x', via: 'ventana', at: new Date().toISOString() }; m.checks = { acmatrix: 'red:exit=1' }; }); },
      ['expect-red', 'acmatrix', '--tests', 'T1', '--until', hoy, '--for-session', DESTINO],
      (m) => assert.deepStrictEqual([m.checks.acmatrix, m.expectedRed.acmatrix.until, m.expectedRed.acmatrix.via], ['rojo-esperado:exit=1', hoy, 'delegacion'])],
  ];
  for (const [firma, preparar, args, comprobar] of casos) {
    const lab = laboratorioOtraSesion(t);
    designar(lab);
    preparar(lab);
    const p = lab.pedir(lab.comando(args), { delegacion: delegacion({ ...PERFIL, delegated_signing: [firma] }) });
    assert.deepStrictEqual([p.decision, p.via], ['allow', 'delegacion'], `${firma}: ${p.texto}`);
    const r = lab.correr(args);
    assert.strictEqual(r.status, 0, `${firma}: ${r.stdout}${r.stderr}`);
    comprobar(destino(lab));
    assert.deepStrictEqual(lab.gates().filter((g) => g.name === `${firma}-signed`).map((g) => g.via), ['delegacion'], firma);
    assert.strictEqual(lab.vigentes().length, 0, `${firma}: el pedido se gasta`);
    // sin su nombre en el perfil, la misma firma pide la ventana del dueño
    const otro = laboratorioOtraSesion(t);
    designar(otro);
    preparar(otro);
    assert.strictEqual(otro.pedir(otro.comando(args), { delegacion: delegacion(PERFIL) }).decision, 'ask', `${firma} sin delegar`);
  }
});

// 🔴 Falla con: el rojo esperado de un control bajo la firma de la matriz, que el perfil da por trámite: el arnés deja
// solo las pruebas o la compilación en rojo hasta el commit; o una sesión cualquiera que, por trámite, le apaga el modo
// autónomo a otra (hallazgos del pase adversarial de la 8.323).
test('TresFirmasDelFreno_ConElTramiteDelPerfil_NiElRojoDeUnControlNiOtraSesion', (t) => {
  // el perfil vivo: la firma de la matriz y la de apagar el lazo son de trámite; la de cerrar como deuda, no
  const tramite = (ids) => (ids.every((id) => ['escape:rojo-esperado-de-la-matriz', 'escape:set-autonomous'].includes(id)) ? { ok: true } : { ok: false, motivo: 'no es de trámite' });
  const cambiar = (lab, sid, f) => { const m = JSON.parse(lab.leer(sid)); f(m); fs.writeFileSync(lab.marcador(sid), JSON.stringify(m)); };
  // el rojo esperado de un control, en la propia sesión y en deuda: pide la firma de cerrar como deuda, que no es de trámite
  const lab = laboratorioOtraSesion(t);
  cambiar(lab, COORD, (m) => { m.cierre = { estado: 'deuda', deuda: 'DEF-9.92-juguete', motivo: 'x', via: 'ventana', at: new Date().toISOString() }; m.checks = { tests: 'red:exit=1' }; });
  const control = lab.pedir(lab.comando(['expect-red', 'tests', '--tests', 'T2']), { tramite });
  assert.deepStrictEqual(control.firmas, ['escape:cerrar-como-deuda'], control.texto);
  assert.notStrictEqual(control.via, 'automatica', `el rojo de un control no sale por trámite: ${control.texto}`);
  assert.notStrictEqual(control.decision, 'allow', control.texto);
  // apagar el modo autónomo de otra sesión, sin coordinadora designada: tampoco sale por trámite
  const otra = laboratorioOtraSesion(t);
  for (const sid of [COORD, DESTINO]) cambiar(otra, sid, (m) => { m.autonomous = true; });
  const apagar = otra.pedir(otra.comando(['set-autonomous', 'false', '--for-session', DESTINO]), { tramite });
  assert.deepStrictEqual(apagar.firmas, ['escape:set-autonomous'], apagar.texto);
  assert.notStrictEqual(apagar.via, 'automatica', `apagarle el lazo a otra sesión no sale por trámite: ${apagar.texto}`);
  assert.notStrictEqual(apagar.decision, 'allow', apagar.texto);
  // la propia sesión sí: apagar su lazo sigue siendo de trámite si el perfil lo dice
  const propia = otra.pedir(otra.comando(['set-autonomous', 'false']), { tramite });
  assert.deepStrictEqual([propia.decision, propia.via], ['allow', 'automatica'], propia.texto);
  // el rojo esperado de la matriz para otra sesión, con su deuda y su criterio: tampoco sale por trámite
  const matriz = laboratorioOtraSesion(t);
  fs.appendFileSync(matriz.stories[DESTINO], ['## Acceptance Criteria', '', '1. **Given** algo, **Then** resultado uno.', '',
    '### Tests', '', '| ID | Test | AC | Nivel | Escenario | Esperado |', '|---|---|---|---|---|---|', '| T1 | `a.uno` | 1 | integration | x | y |', '',
    '## Dev Agent Record', '', '- Deuda: DEF-9.91-juguete — falta la librería', ''].join('\n'));
  cambiar(matriz, DESTINO, (m) => { m.cierre = { estado: 'deuda', deuda: 'DEF-9.91-juguete', motivo: 'x', via: 'ventana', at: new Date().toISOString() }; m.checks = { acmatrix: 'red:exit=1' }; });
  const d = new Date();
  const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const rojo = matriz.pedir(matriz.comando(['expect-red', 'acmatrix', '--tests', 'T1', '--until', hoy, '--for-session', DESTINO]), { tramite });
  assert.deepStrictEqual(rojo.firmas, ['escape:rojo-esperado-de-la-matriz'], rojo.texto);
  assert.notStrictEqual(rojo.via, 'automatica', `el rojo de la matriz de otra sesión no sale por trámite: ${rojo.texto}`);
  assert.notStrictEqual(rojo.decision, 'allow', rojo.texto);
});

test('Guion_ForSession_Delegada_SeisLlaves (T7) @story-8.142 @ac-4', { skip: SIN_VENTANA }, (t) => {
  const designar = (lab, { sesion = COORD, confirmada = true } = {}) => {
    const d = { name: 'relay-designation', status: 'ok', ts: new Date(AHORA - 3600000).toISOString(), sesion, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
    const lineas = [d, ...(confirmada ? [DS.confirmationRecord(d, new Date(AHORA - 3500000).toISOString())] : [])];
    fs.appendFileSync(path.join(lab.estadoDir, 'gates.log'), `${lineas.map((l) => JSON.stringify(l)).join('\n')}\n`);
  };
  const delegacion = ({ perfil = PERFIL, huella = HUELLA } = {}) => (o) => DS.delegaSinVentana({ ...o, perfil: () => perfil, huella: () => ({ huella }) });
  // con las seis llaves el freno no pide ventana; el plan, además, sólo con el «aprobado» de la revisión automática que
  // lanzó la coordinadora: sin ella sale 2 y el pedido no se gasta
  // por la revisión, --approved sólo dice «revisión»: el texto de la aprobación lo arma el arnés
  const APROBAR_POR_REVISION = ['complete-step', 'approve-plan', '--for-session', DESTINO, '--approved', 'revisión'];
  let lab = laboratorioOtraSesion(t);
  designar(lab);
  const p = lab.pedir(lab.comando(APROBAR_POR_REVISION), { delegacion: delegacion() });
  assert.strictEqual(p.decision, 'allow', p.texto);
  let r = lab.correr(APROBAR_POR_REVISION);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /revisión automática/);
  assert.strictEqual(lab.vigentes().length, 1, 'el pedido sigue sin gastar');
  const PR = require(path.join(SCRIPTS, 'lib', 'plan-review.js'));
  const runDir = require(path.join(SCRIPTS, 'pipeline.js')).resolveRunDir(lab.repo, '9.91', true, lab.stories[DESTINO]);
  fs.writeFileSync(path.join(runDir, 'step-02-bmad-plan.md'), '1. Cambiar el README.\n');
  const preparado = PR.preparar({ lanza: COORD, destino: DESTINO, estado: lab.estadoDir, home: lab.home, delegacion: delegacion() });
  assert.strictEqual(preparado.codigo, 0);
  PR.anotar({ lanza: COORD, destino: DESTINO, estado: lab.estadoDir, resultado: { pedido: preparado.args.pedido, modo: 'plan', medido: true, confirmed: [], hallazgos_sin_veredicto: 0, a_verificar_aparte: 0, lentes_sin_medir: [] } });
  r = lab.correr(APROBAR_POR_REVISION);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const destino = JSON.parse(lab.leer(DESTINO));
  assert.strictEqual(destino.planApproval.via, 'revision');
  assert.strictEqual(destino.planApproval.por, COORD);
  // sin cada llave, por vez: pide la ventana y el registro no dice delegación
  const sinUna = [
    ['la designada es otra sesión', { sesion: 'ses-otra' }, {}],
    ['la designación sin confirmar', { confirmada: false }, {}],
    ['la máquina fuera de la lista', {}, { huella: 'ffffffffffffffff' }],
    ['el perfil no la delega', {}, { perfil: { ...PERFIL, delegated_signing: [] } }],
    ['la firma es sólo del dueño', {}, { perfil: { ...PERFIL, owner_only: ['plan-approval'] } }],
  ];
  for (const [que, designacion, llaves] of sinUna) {
    lab = laboratorioOtraSesion(t);
    designar(lab, designacion);
    const q = lab.pedir(lab.comando(APROBAR), { delegacion: delegacion(llaves) });
    assert.strictEqual(q.decision, 'ask', que);
    const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(lab.home), lab.vigentes()[0]), 'utf8'));
    assert.notStrictEqual(reg.via, 'delegacion', que);
  }
  // la misma story en las dos sesiones: no se delega
  lab = laboratorioOtraSesion(t);
  designar(lab);
  const misma = JSON.parse(lab.leer(COORD));
  fs.writeFileSync(lab.marcador(COORD), JSON.stringify({ ...misma, storyId: '9.91', storyPath: lab.stories[DESTINO] }));
  assert.strictEqual(lab.pedir(lab.comando(APROBAR), { delegacion: delegacion() }).decision, 'ask', 'la misma story');
});

test('Guion_ForSession_OtraCorridaEnElMedio_Sale2 (T16) @story-8.142 @ac-2', { skip: SIN_VENTANA }, (t) => {
  const lab = laboratorioOtraSesion(t);
  assert.strictEqual(lab.pedir(lab.comando(APROBAR)).decision, 'ask');
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(lab.home), lab.vigentes()[0]), 'utf8'));
  assert.strictEqual(reg.corrida && reg.corrida.storyId, '9.91', 'el registro guarda la corrida que vio el dueño');
  // ses-a pasa a otra story antes de que corra el guion
  const m = JSON.parse(lab.leer(DESTINO));
  fs.writeFileSync(lab.marcador(DESTINO), JSON.stringify({ ...m, storyId: '9.93' }, null, 2));
  const antes = lab.leer(DESTINO);
  const r = lab.correr(APROBAR);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /9\.93|otra corrida|cambi/);
  assert.strictEqual(lab.leer(DESTINO), antes, 'no escribió el marcador de ses-a');
});

// ── Las tres firmas que la coordinadora pide para otra sesión ─────────────────────────────────────────────────────────

const PIPELINE = shellPath(path.join(SCRIPTS, 'pipeline.js'));

/** `guion` (marker.js o pipeline.js) como lo corre ses-coord con la ventana aprobada, sobre el pedido que armó `decidir`. */
function correrGuion(lab, guion, args, sid = COORD) {
  const cmd = `node ${guion} ${args.map(comillas).join(' ')}`;
  const sesionEn = path.join(lab.base, `sesion-${Math.random().toString(36).slice(2)}`);
  const r = spawnSync(process.execPath, [guion, ...args.map((a) => shellPath(a))], { cwd: lab.repo, encoding: 'utf8',
    env: conVentana({ ...lab.env, CLAUDE_CODE_SESSION_ID: sid }, { arbol: { arbol: arbolDelGuion(lab.home, cmd), pid: 301, ahora: AHORA + 60000 }, sesionEn }) });
  return { ...r, cmd };
}
const comandoDe = (guion, args) => `node ${guion} ${args.map(comillas).join(' ')}`;
const pedirDe = (lab, guion, args, sid = COORD) => ow.decidir({
  evento: { session_id: sid, tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', permission_mode: 'default', tool_input: { command: comandoDe(guion, args) }, cwd: lab.repo },
  escapes: [], arbol: arbolDelFreno(), plataforma: 'darwin', pid: 201, casa: lab.home, ahora: AHORA, delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), clasificar: () => null });

test('ForceManual_Canonica_PideFirma (T8) @story-8.142 @ac-5 @ac-8', { skip: SIN_VENTANA }, (t) => {
  const lab = laboratorioOtraSesion(t);
  const deCoord = lab.leer(COORD);
  const paraD = ['set-check', 'dod', 'green', '--force-manual', '--for-session', DESTINO];
  // la forma canónica la pide la ventana: no la niega como «una firma y un escape»
  const p = lab.pedir(lab.comando(paraD));
  assert.strictEqual(p.decision, 'ask', p.texto);
  assert.deepStrictEqual(p.firmas, ['escape:force-manual']);
  assert.match(p.texto, new RegExp(DESTINO));
  // sin la ventana no escribe, tampoco en la propia sesión
  let r = lab.marker(COORD, ['set-check', 'tests', 'red:x', '--force-manual']);
  assert.notStrictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.strictEqual(lab.leer(COORD), deCoord, 'sin firma no se escribe el marcador propio');
  // con la ventana, el control queda declarado a mano en el marcador de ses-a, y el de ses-coord igual
  r = correrGuion(lab, MARKER, paraD);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const d = JSON.parse(lab.leer(DESTINO));
  assert.deepStrictEqual([d.checks.dod, d.checksProvenance.dod], ['green', 'manual-forced']);
  assert.strictEqual(lab.leer(COORD), deCoord, 'el marcador de ses-coord quedó igual byte a byte');
  const firmado = lab.gates().filter((g) => g.name === 'escape:force-manual-signed');
  assert.deepStrictEqual(firmado.map((g) => [g.sesion, g.destino]), [[COORD, DESTINO]]);
  // en la propia sesión, con cualquier estado
  const propio = ['set-check', 'tests', 'red:x', '--force-manual'];
  assert.strictEqual(lab.pedir(lab.comando(propio)).decision, 'ask');
  r = correrGuion(lab, MARKER, propio);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const c = JSON.parse(lab.leer(COORD));
  assert.deepStrictEqual([c.checks.tests, c.checksProvenance.tests], ['red:x', 'manual-forced']);
  // otra sesión sin ejecución abierta: la ventana no se abre, y el guion sale 2 igual
  const sinMarcador = ['set-check', 'dod', 'green', '--force-manual', '--for-session', 'ses-z'];
  const negada = lab.pedir(lab.comando(sinMarcador));
  assert.strictEqual(negada.decision, 'deny', negada.texto);
  assert.match(negada.texto, /ses-z/);
  assert.strictEqual(lab.vigentes().length, 0, 'la ventana no dejó registro');
  r = correrGuion(lab, MARKER, sinMarcador);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /ses-z/);
  // la propia sesión sin ejecución abierta: sale 2 (no 0 callado) y no firma
  r = correrGuion(lab, MARKER, ['set-check', 'dod', 'green', '--force-manual'], 'ses-sin');
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /ejecución abierta/);
  assert.strictEqual(lab.leer('ses-sin'), null);
  // --manual sigue como siempre: sin firma
  r = lab.marker(COORD, ['set-check', 'build', 'green', '--manual']);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
});

/** El registro de revisores de `sid`: la vuelta que abrió `advisors`, sin ningún revisor lanzado. */
function vueltaSinRevisores(lab, sid) {
  const dir = path.join(lab.estadoDir, 'advisor-runs');
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(path.join(dir, `${sid}.jsonl`), `${JSON.stringify({ ts: new Date(AHORA - 120000).toISOString(), event: 'step5-start', expected: ['rev-a'] })}\n`);
}

test('TrustRan_Canonica_PideFirma (T9) @story-8.142 @ac-6 @ac-8', { skip: SIN_VENTANA }, (t) => {
  const lab = laboratorioOtraSesion(t);
  vueltaSinRevisores(lab, DESTINO);
  const contar = (extra) => ['check-count', '--repo', lab.repo, '--story', lab.stories[DESTINO], '--ran', 'rev-a', ...extra];
  const paraD = contar(['--trust-ran', '--for-session', DESTINO]);
  const p = pedirDe(lab, PIPELINE, paraD);
  assert.strictEqual(p.decision, 'ask', p.texto);
  assert.deepStrictEqual(p.firmas, ['escape:trust-ran']);
  // sin la ventana no cuenta
  let r = spawnSync(process.execPath, [PIPELINE, ...contar(['--trust-ran'])], { cwd: lab.repo, encoding: 'utf8', env: { ...lab.env, CLAUDE_CODE_SESSION_ID: DESTINO } });
  assert.notStrictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /check-count OK/);
  // con la ventana, cuenta con el registro de revisores de ses-a (ses-coord no tiene ninguno)
  r = correrGuion(lab, PIPELINE, paraD);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /check-count OK/);
  assert.match(r.stdout, /no registró spawns/, 'contó con la vuelta de ses-a');
  assert.ok(lab.gates().some((g) => g.name === 'escape:trust-ran-signed' && g.sesion === COORD && g.destino === DESTINO));
  assert.strictEqual(lab.vigentes().length, 0, 'el pedido se gastó');
  // los casos que salen 2 antes de la firma, sin contar ni gastar el registro
  const antes = lab.vigentes().length;
  for (const [que, args] of [
    ['sesión sin marcador', contar(['--trust-ran', '--for-session', 'ses-z'])],
    ['--story de otra historia', ['check-count', '--repo', lab.repo, '--story', lab.stories[COORD], '--ran', 'rev-a', '--trust-ran', '--for-session', DESTINO]],
    ['--for-session sin --trust-ran', contar(['--for-session', DESTINO])],
  ]) {
    pedirDe(lab, PIPELINE, args);
    r = correrGuion(lab, PIPELINE, args);
    assert.strictEqual(r.status, 2, `${que}: ${r.stdout}${r.stderr}`);
    assert.doesNotMatch(r.stdout, /check-count OK/, que);
  }
  // los dos que piden firma no abren la ventana (el chequeo los niega antes): no queda registro
  assert.strictEqual(lab.vigentes().length, antes, 'ninguna ventana abierta para un comando que se niega');
  assert.strictEqual(lab.gates().filter((g) => g.name === 'escape:trust-ran-signed').length, 1, 'ninguna firma nueva');
  // la corrida de ses-a cambia entre el pedido y el guion: sale 2 sin contar
  const otra = laboratorioOtraSesion(t);
  vueltaSinRevisores(otra, DESTINO);
  const args = ['check-count', '--repo', otra.repo, '--story', otra.stories[DESTINO], '--ran', 'rev-a', '--trust-ran', '--for-session', DESTINO];
  assert.strictEqual(pedirDe(otra, PIPELINE, args).decision, 'ask');
  const m = JSON.parse(otra.leer(DESTINO));
  fs.writeFileSync(otra.marcador(DESTINO), JSON.stringify({ ...m, startedAt: new Date(AHORA + 1000).toISOString() }));
  r = correrGuion(otra, PIPELINE, args);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /check-count OK/);
});

/** La historia de ses-a con un criterio declarado imposible de probar en vivo, cuya prueba corrió en verde. */
function conCriterio(lab) {
  fs.writeFileSync(lab.stories[DESTINO], ['---', 'story: "9.91"', 'title: "juguete"', 'status: in-progress', 'files_to_modify:', '  - README.md',
    'runtime_not_verifiable:', '  - ac: 1', '    reason: "el servicio externo no tiene ambiente de prueba"', '    covered_by: T1', '---', '', '# Story 9.91', '',
    '## Acceptance Criteria', '', '1. **Given** un pedido **Then** el aviso queda en el servicio externo.', '',
    '### Tests', '', '| # | Test | AC | Nivel | Escenario | Resultado esperado |', '|---|---|---|---|---|---|', '| T1 | `Aviso_QuedaRegistrado` | 1 | unit | x | y |', ''].join('\n'));
  fs.mkdirSync(path.join(lab.repo, '.advisors'), { recursive: true });
  fs.writeFileSync(path.join(lab.repo, '.advisors', 'tests-result.json'), JSON.stringify({ ts: new Date().toISOString(), story_id: '9.91', suite_green: true }));
  lab.env.TYCON_WAIVER_LOG = path.join(lab.base, 'home-waivers.jsonl');
}

test('RuntimeWaiver_ForSession_HistoriaDelDestino (T11) @story-8.142 @ac-7', { skip: SIN_VENTANA }, (t) => {
  const lab = laboratorioOtraSesion(t);
  conCriterio(lab);
  const wd = require(path.join(SCRIPTS, 'lib', 'waiver-display.js'));
  const paraD = ['runtime-waiver', lab.stories[DESTINO], '--acs', '1', '--for-session', DESTINO];
  // la muestra de criterios es la de ses-a: una registrada para ses-coord no vale
  const { sha } = wd.criteriosDe(lab.stories[DESTINO], [1]).lista[0];
  fs.appendFileSync(path.join(lab.estadoDir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), sessionId: COORD, name: 'ac-shown', status: 'ok', story: '9.91', ac: 1, sha })}\n`);
  const muestra = wd.paraMostrar({ command: lab.comando(paraD), sessionId: COORD, stateDir: lab.estadoDir });
  assert.ok(muestra && /AC 1/.test(muestra.systemMessage), 'se muestra el criterio de ses-a');
  muestra.anotar();
  const anotada = lab.gates().filter((g) => g.name === 'ac-shown').pop();
  assert.strictEqual(anotada.sessionId, DESTINO);
  assert.strictEqual(wd.paraMostrar({ command: lab.comando(paraD), sessionId: COORD, stateDir: lab.estadoDir }), null, 'ya mostrado para ses-a');
  // el cartel trae los criterios de la historia de ses-a, y el guion la firma sobre su corrida
  const p = lab.pedir(lab.comando(paraD));
  assert.strictEqual(p.decision, 'ask', p.texto);
  assert.match(p.texto, /AC 1: .*el criterio: Given un pedido/);
  let r = lab.correr(paraD);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.ok(lab.aprobaciones(DESTINO).some((l) => /AC 1 imposible/.test(l.que)), 'la aprobación quedó en la corrida de ses-a');
  assert.ok(!lab.aprobaciones(COORD).some((l) => /AC 1 imposible/.test(l.que)));
  // la historia de ses-coord pedida para ses-a: el cartel la niega y el guion sale 2
  const ajena = ['runtime-waiver', lab.stories[COORD], '--acs', '1', '--for-session', DESTINO];
  assert.strictEqual(lab.pedir(lab.comando(ajena)).decision, 'deny');
  r = lab.correr(ajena);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /no es la historia de la corrida/);
});

test('OtraSesion_SinSesion_NoEsDestino (T21) @story-8.142 @ac-5 @ac-6', (t) => {
  const lab = laboratorioOtraSesion(t);
  // un marcador guardado bajo el nombre de «sin sesión», con su corrida
  fs.writeFileSync(lab.marcador('_nosession'), lab.leer(DESTINO));
  vueltaSinRevisores(lab, '_nosession');
  const antes = lab.leer('_nosession');
  const fm = ['set-check', 'dod', 'green', '--force-manual', '--for-session', '_nosession'];
  const p = lab.pedir(lab.comando(fm));
  assert.strictEqual(p.decision, 'deny', p.texto);
  assert.match(p.texto, /sin sesión/);
  let r = correrGuion(lab, MARKER, fm);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stderr, /sin sesión/);
  assert.strictEqual(lab.leer('_nosession'), antes, 'no escribió el marcador');
  const cc = ['check-count', '--repo', lab.repo, '--story', lab.stories[DESTINO], '--ran', 'rev-a', '--trust-ran', '--for-session', '_nosession'];
  assert.strictEqual(pedirDe(lab, PIPELINE, cc).decision, 'deny');
  r = correrGuion(lab, PIPELINE, cc);
  assert.notStrictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.doesNotMatch(r.stdout, /check-count OK/);
  // los dos pasos de la ventana que leen el destino tampoco lo toman como sesión
  const ex = ow.exigir({ firma: 'escape:force-manual', argv: ['marker.js', ...fm], propia: COORD, casa: lab.home });
  assert.strictEqual(ex.codigo, 1);
  assert.match(ex.motivo, /sin sesión/);
  assert.strictEqual(ow.fijarDestino({ r: { destino: '_nosession', via: 'ventana' }, casa: lab.home }).codigo, 2);
  assert.strictEqual(lab.gates().filter((g) => /-signed$/.test(g.name)).length, 0, 'ninguna firma');
});

test('OtraSesion_HistoriaDelDestino_PorSuRepoYSuArchivo (T22) @story-8.142 @ac-6 @ac-7', (t) => {
  const lab = laboratorioOtraSesion(t);
  conCriterio(lab);
  const wd = require(path.join(SCRIPTS, 'lib', 'waiver-display.js'));
  // la ruta relativa se lee desde el repo de la sesión destino, no desde la carpeta de quien pide
  // con `/`, como la escribe un agente: en Windows, la `\` dentro del comando la come la consola
  const relativa = path.relative(lab.repo, lab.stories[DESTINO]).split(path.sep).join('/');
  const paraD = ['runtime-waiver', relativa, '--acs', '1', '--for-session', DESTINO];
  const muestra = wd.paraMostrar({ command: lab.comando(paraD), sessionId: COORD, stateDir: lab.estadoDir });
  assert.ok(muestra && /AC 1/.test(muestra.systemMessage), 'se muestra el criterio de ses-a');
  muestra.anotar();
  assert.notStrictEqual(path.resolve(relativa), lab.stories[DESTINO], 'la prueba corre fuera del repo de ses-a');
  const p = lab.pedir(lab.comando(paraD));
  assert.strictEqual(p.decision, 'ask', p.texto);
  assert.match(p.texto, /AC 1: .*el criterio: Given un pedido/);
  // check-count: otra historia con el mismo número, en otro archivo, no es la de la corrida
  vueltaSinRevisores(lab, DESTINO);
  const copia = path.join(lab.repo, 'specs', 'story-9.91-copia.md');
  fs.writeFileSync(copia, fs.readFileSync(lab.stories[DESTINO], 'utf8'));
  const cc = ['check-count', '--repo', lab.repo, '--story', copia, '--ran', 'rev-a', '--trust-ran', '--for-session', DESTINO];
  pedirDe(lab, PIPELINE, cc);
  const r = correrGuion(lab, PIPELINE, cc);
  assert.strictEqual(r.status, 2, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout + r.stderr, /no es el archivo de la historia de la corrida/);
  assert.strictEqual(lab.gates().filter((g) => g.name === 'escape:trust-ran-signed').length, 0, 'ninguna firma');
});

// la coordinadora designada (vigente), con su confirmación del dueño o sin ella
function designarCoordinadora(lab, sesion = COORD, { confirmada = true } = {}) {
  const d = { name: 'relay-designation', status: 'ok', ts: new Date(AHORA - 3600000).toISOString(), sesion, rol: 'coordinadora', quien: 'dueño', cita: 'Esta sesión es la coordinadora' };
  const renglones = confirmada ? [d, DS.confirmationRecord(d, new Date(AHORA - 3500000).toISOString())] : [d];
  fs.appendFileSync(path.join(lab.estadoDir, 'gates.log'), `${renglones.map((l) => JSON.stringify(l)).join('\n')}\n`);
}
const delegacionDe = (perfil) => (o) => DS.delegaSinVentana({ ...o, perfil: () => perfil, huella: () => ({ huella: HUELLA }) });

// 🔴 Falla con: la coordinadora corre `sign-file` sin --for-session (o con el suyo) y la firma queda a su nombre: la
// coordinadora no escribe en los repos, así que no le sirve a nadie, y el dueño tiene que ir a la pestaña de la sesión
// que escribe. El freno y el guion la niegan antes del cuadro, con la sesión de esa copia y el comando exacto.
test('CoordinadoraSinForSession_SignFile_SeNiegaConElComandoExacto', (t) => {
  const firmas = (lab) => lab.gates().filter((g) => g.name === 'escape:cambiar-el-estado-signed');
  const NIEGA = /no le serviría a nadie/;
  for (const [perfil, confirmada] of [[{ ...PERFIL, delegated_signing: ['escape:cambiar-el-estado'] }, true], [PERFIL, true], [PERFIL, false]]) {
    const lab = laboratorioOtraSesion(t);
    designarCoordinadora(lab, COORD, { confirmada });
    for (const args of [['sign-file', 'cambiar-el-estado', lab.stories[DESTINO]], ['sign-file', 'cambiar-el-estado', lab.stories[DESTINO], '--for-session', COORD]]) {
      const p = lab.pedir(lab.comando(args), { delegacion: delegacionDe(perfil) });
      assert.strictEqual(p.decision, 'deny', `${args.join(' ')}: ${p.texto}`);
      assert.match(p.texto, NIEGA);
      // ses-a tiene su ejecución abierta en esa copia: el aviso la nombra con el comando entero
      assert.match(p.texto, new RegExp(`sign-file cambiar-el-estado .*story-9\\.91-juguete\\.md"? --for-session ${DESTINO}`));
      const r = lab.correr(args);
      assert.strictEqual(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
      assert.match(r.stderr, NIEGA);
      assert.match(r.stderr, new RegExp(`--for-session ${DESTINO}`));
    }
    // con la ruta relativa a la carpeta del comando, el guion la resuelve igual
    const relativa = lab.correr(['sign-file', 'cambiar-el-estado', 'specs/story-9.91-juguete.md']);
    assert.strictEqual(relativa.status, 2, `${relativa.stdout}${relativa.stderr}`);
    assert.match(relativa.stderr, NIEGA);
    assert.deepStrictEqual(firmas(lab), [], 'no se firmó nada');
  }
  // con --for-session de otra sesión, la misma firma delegada sigue saliendo, a nombre de ses-a
  const lab = laboratorioOtraSesion(t);
  designarCoordinadora(lab);
  const conDestino = ['sign-file', 'cambiar-el-estado', lab.stories[DESTINO], '--for-session', DESTINO];
  const p = lab.pedir(lab.comando(conDestino), { delegacion: delegacionDe({ ...PERFIL, delegated_signing: ['escape:cambiar-el-estado'] }) });
  assert.deepStrictEqual([p.decision, p.via], ['allow', 'delegacion'], p.texto);
  const r = lab.correr(conDestino);
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, new RegExp(`de la sesión ${DESTINO} sobre ese archivo`));
  // un archivo fuera de un repo: la coordinadora sí escribe ahí, y la firma no se niega por esto
  const fuera = path.join(lab.base, 'notas', 'story-9.93.md');
  fs.mkdirSync(path.dirname(fuera), { recursive: true });
  fs.writeFileSync(fuera, 'x\n');
  assert.doesNotMatch(lab.pedir(lab.comando(['sign-file', 'cambiar-el-estado', fuera])).texto || '', NIEGA);
  // otra sesión es la coordinadora, o no hay ninguna: ses-coord es una sesión más y la firma pide la ventana como siempre
  for (const designar of [(l) => designarCoordinadora(l, 'ses-otra'), () => {}]) {
    const otro = laboratorioOtraSesion(t);
    designar(otro);
    const q = otro.pedir(otro.comando(['sign-file', 'cambiar-el-estado', otro.stories[COORD]]));
    assert.strictEqual(q.decision, 'ask', q.texto);
  }
});

// 🔴 Falla con: las otras firmas que la coordinadora pide para una sesión (la exención de la prueba en vivo, marcar
// probado, eximir un crítico), corridas por ella sin --for-session, firman a su nombre o tocan la ejecución de otra
// sesión. Hoy no lo hacen: la coordinadora no tiene una ejecución abierta y no firman. La prueba lo deja fijo.
test('CoordinadoraSinForSession_FirmasDeLaEjecucion_FallanSinFirmar', (t) => {
  const casos = [
    ['runtime-waiver', ['runtime-waiver', '--acs', '1']],
    ['manual-test', ['mark-tested', '--acs', '1', '--evidence', 'lo probé a mano']],
    ['critical-waiver', ['waive-critical', '--rule', 'SEC-C1', '--reason', 'lo cubre otra capa']],
  ];
  for (const [firma, args] of casos) {
    const lab = laboratorioOtraSesion(t);
    designarCoordinadora(lab);
    fs.rmSync(lab.marcador(COORD));
    const antes = lab.leer(DESTINO);
    const r = lab.correr(args);
    // (marcar probado sale 0 sin anotar nada si la organización no pide la marca a mano: lo que cuenta es que no firma)
    if (firma !== 'manual-test') assert.notStrictEqual(r.status, 0, `${firma}: ${r.stdout}${r.stderr}`);
    assert.deepStrictEqual(lab.gates().filter((g) => g.name === `${firma}-signed`), [], `${firma}: no se firmó ${r.stdout}${r.stderr}`);
    assert.strictEqual(lab.leer(DESTINO), antes, `${firma}: la ejecución de ses-a quedó igual`);
    assert.strictEqual(lab.leer(COORD), null, `${firma}: no se abrió una ejecución a nombre de la coordinadora`);
  }
});
