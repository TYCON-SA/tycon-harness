'use strict';
/**
 * exemptions-record.test.js — la exención de una historia viaja con la constancia del dueño en el repo.
 *
 * Una exención (`advisors_exempt`, `dod_runtime_exempt`) saltea un chequeo del cierre. El gancho del encabezado la pide
 * firmada al escribirla, pero una historia se puede escribir por otros caminos (la consola, un parche, otra herramienta).
 * Con la firma, el arnés anota un renglón en `<repo>/.tycon/exemptions.jsonl`; el portón del commit y el de CI frenan una
 * exención que el diff agrega sin su renglón, y el archivo no se escribe a mano. Repos de git en carpetas temporales,
 * HOME temporal, sin red: los ganchos y el portón corren como procesos, como los corre Claude Code.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const RAIZ = path.join(SCRIPTS, '..', '..', '..');
const EX = require(path.join(SCRIPTS, 'lib', 'exemptions.js'));
const PRE_COMMIT = path.join(SCRIPTS, 'on-pre-commit.js');
const ENCABEZADO = path.join(SCRIPTS, 'on-frontmatter-write.js');
const GATE = path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js');
const SID = 's-exenciones';

const historia = (status, extra = '') => `---\nstory: "9.9"\nepic: "9"\ntitle: "Algo"\nstatus: ${status}\n${extra}qa_guide: off\n---\n\n# Story 9.9\n\nTexto.\n`;
const exenta = (campo) => `${campo}: true\n${campo}_reason: "docs"\n`;
const constancia = (campo, story = '9.9') => `${JSON.stringify({ story, campo, archivo: 'specs/story-9.9-algo.md', via: 'ventana', sesion: SID, ts: '2026-11-24T00:00:00Z' })}\n`;
const REL = 'specs/story-9.9-algo.md';

/** Un repo con `base` commiteado y `cambios` en el índice; `null` borra. */
function repo(t, base, cambios = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exenciones-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const r = path.join(dir, 'repo');
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(r, { recursive: true });
  const fecha = '2026-11-24T00:00:00Z';
  const git = (...a) => execFileSync('git', ['-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'maintenance.auto=false',
    '-c', 'gc.auto=0', ...a], { cwd: r, stdio: 'pipe', encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: fecha, GIT_COMMITTER_DATE: fecha } });
  const escribir = (archivos) => {
    for (const [rel, txt] of Object.entries(archivos)) {
      const f = path.join(r, rel);
      if (txt === null) { fs.rmSync(f, { force: true }); continue; }
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, txt);
    }
  };
  git('init', '-q', '-b', 'main', '.');
  escribir({ 'README.md': 'x\n', ...base });
  git('add', '-A'); git('commit', '-q', '-m', 'base');
  const sha = git('rev-parse', 'HEAD').trim();
  escribir(cambios);
  git('add', '-A');
  return { dir: r, home, base: sha, git, escribir };
}

function preCommit({ dir, home }) {
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_CLOSURE_RECORD: 'off', TYCON_ADVISORS_GATE: 'off' };
  delete env.TYCON_HOME; delete env.NODE_TEST_CONTEXT; delete env.GIT_INDEX_FILE;
  const r = spawnSync(process.execPath, [PRE_COMMIT], { cwd: dir, env, encoding: 'utf8',
    input: JSON.stringify({ session_id: SID, cwd: dir, tool_name: 'Bash', tool_input: { command: 'git commit -m "x"' } }) });
  return { code: r.status, err: r.stderr || '' };
}

function portonCI(r, ...args) {
  const p = spawnSync(process.execPath, [GATE, '--repo', r.dir, ...args, '--json'], { encoding: 'utf8', env: { ...process.env, HOME: r.home, USERPROFILE: r.home } });
  let j = null;
  try { j = JSON.parse(p.stdout); } catch (_) { j = null; }
  return { code: p.status, j, salida: `${p.stdout}${p.stderr}` };
}
const reglas = (j) => (j && Array.isArray(j.hallazgos) ? j.hallazgos.map((h) => h.regla) : []);

test('T1 Exenciones_Faltan_LeeElArchivoSoloConUnaNueva', () => {
  let leidas = 0;
  const leer = (texto) => () => { leidas++; return texto; };
  // sin exención nueva no lee nada: un commit que no agrega una no paga
  assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: historia('in-progress'), nuevo: historia('done'), leer: leer('') }), []);
  assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: historia('in-progress', exenta('advisors_exempt')), nuevo: historia('done', exenta('advisors_exempt')), leer: leer('') }), []);
  assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: null, nuevo: '# una guía\n\nadvisors_exempt: true\n', leer: leer('') }), []);
  assert.strictEqual(leidas, 0, 'no leyó el archivo de constancias');
  // nueva, sin constancia; con la de otra historia o de la otra exención tampoco
  for (const campo of ['advisors_exempt', 'dod_runtime_exempt']) {
    const otro = campo === 'advisors_exempt' ? 'dod_runtime_exempt' : 'advisors_exempt';
    assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: historia('in-progress'), nuevo: historia('in-progress', exenta(campo)), leer: leer('') }), [campo]);
    assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: historia('in-progress'), nuevo: historia('in-progress', exenta(campo)), leer: leer(constancia(campo, '9.10')) }), [campo]);
    assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: historia('in-progress'), nuevo: historia('in-progress', exenta(campo)), leer: leer(constancia(otro)) }), [campo]);
    // con la suya, nada; también en una historia nueva, y con un renglón ilegible al lado
    assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: historia('in-progress'), nuevo: historia('in-progress', exenta(campo)), leer: leer(`no es json\n${constancia(campo)}`) }), []);
    assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: null, nuevo: historia('done', exenta(campo)), leer: leer(constancia(campo)) }), []);
  }
  // sin poder leer el archivo, ninguna tiene constancia
  assert.deepStrictEqual(EX.faltan({ archivo: REL, viejo: '', nuevo: historia('done', exenta('advisors_exempt')), leer: () => { throw new Error('no hay'); } }), ['advisors_exempt']);
});

test('T2 PreCommit_ExencionSinConstancia_Frena: en cualquier estado, se haya escrito por donde se haya escrito', (t) => {
  for (const campo of ['advisors_exempt', 'dod_runtime_exempt']) {
    for (const estado of ['in-progress', 'done']) {
      const r = preCommit(repo(t, { [REL]: historia('in-progress') }, { [REL]: historia(estado, exenta(campo)) }));
      assert.strictEqual(r.code, 2, `${campo}, ${estado}: ${r.err}`);
      assert.match(r.err, new RegExp(`agrega \`${campo}\``));
      assert.match(r.err, /\.tycon\/exemptions\.jsonl/);
    }
  }
  // con su constancia en el índice, el chequeo de la exención pasa (la historia en implementación no pide nada más)
  const con = preCommit(repo(t, { [REL]: historia('in-progress') }, { [REL]: historia('in-progress', exenta('advisors_exempt')), [EX.RUTA]: constancia('advisors_exempt') }));
  assert.strictEqual(con.code, 0, con.err);
  // una constancia que no está en el índice no cuenta: el portón lee lo que se commitea
  const r = repo(t, { [REL]: historia('in-progress') }, { [REL]: historia('in-progress', exenta('advisors_exempt')) });
  r.escribir({ [EX.RUTA]: constancia('advisors_exempt') });
  assert.strictEqual(preCommit(r).code, 2, 'la constancia sin agregar al índice no cuenta');
  // la que ya estaba no pide nada
  const ya = preCommit(repo(t, { [REL]: historia('in-progress', exenta('advisors_exempt')) }, { [REL]: historia('in-progress', exenta('advisors_exempt')).replace('Texto.', 'Texto nuevo.') }));
  assert.strictEqual(ya.code, 0, ya.err);
});

test('T3 PortonCI_ExencionSinConstancia_Frena: en cualquier estado del diff, no sólo al pasar a done', (t) => {
  for (const campo of ['advisors_exempt', 'dod_runtime_exempt']) {
    const r = repo(t, { [REL]: historia('in-progress') });
    r.escribir({ [REL]: historia('in-progress', exenta(campo)) });
    r.git('add', '-A'); r.git('commit', '-q', '-m', 'exime');
    const p = portonCI(r, '--base', r.base);
    assert.ok(reglas(p.j).includes('exencion-sin-constancia'), `${campo}: ${p.salida}`);
    assert.notStrictEqual(p.code, 0, 'frena');
    // con su constancia commiteada, no
    r.escribir({ [EX.RUTA]: constancia(campo) });
    r.git('add', '-A'); r.git('commit', '-q', '-m', 'constancia');
    assert.ok(!reglas(portonCI(r, '--base', r.base).j).includes('exencion-sin-constancia'), `${campo} con constancia`);
  }
  // una exención que ya estaba en la base no pide constancia aunque la historia cambie
  const ya = repo(t, { [REL]: historia('in-progress', exenta('advisors_exempt')) });
  ya.escribir({ [REL]: historia('in-progress', exenta('advisors_exempt')).replace('Texto.', 'Texto nuevo.') });
  ya.git('add', '-A'); ya.git('commit', '-q', '-m', 'texto');
  assert.ok(!reglas(portonCI(ya, '--base', ya.base).j).includes('exencion-sin-constancia'));
  // en el pre-commit del portón (--staged), igual
  const st = repo(t, { [REL]: historia('in-progress') }, { [REL]: historia('in-progress', exenta('advisors_exempt')) });
  assert.ok(reglas(portonCI(st, '--staged').j).includes('exencion-sin-constancia'), 'con --staged');
});

// La firma de la ventana se lee en la casa de la cuenta (la del sistema, no la de HOME): el gancho corre acá, con la casa
// de la prueba como parámetro, y HOME apunta a ella mientras tanto para que el registro de frenos no toque la de verdad
test('T4 Encabezado_ExencionFirmada_AnotaLaConstanciaEnElRepo; sin repo, frena', (t) => {
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const { handle } = require(ENCABEZADO);
  const correr = (home, evento) => {
    const antes = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TYCON_GUIDES_DIR: process.env.TYCON_GUIDES_DIR };
    Object.assign(process.env, { HOME: home, USERPROFILE: home, TYCON_GUIDES_DIR: RAIZ });
    try {
      const r = handle({ hook_event_name: 'PreToolUse', session_id: SID, tool_use_id: 'toolu_x', ...evento }, { casa: home });
      return { status: r && r.block ? 2 : 0, stderr: (r && r.block) || '' };
    } finally {
      for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
  };
  const agregar = (f, campo) => ({ tool_name: 'Edit', tool_input: { file_path: f, old_string: 'qa_guide: off\n', new_string: `${exenta(campo)}qa_guide: off\n` } });
  for (const campo of ['advisors_exempt', 'dod_runtime_exempt']) {
    const r = repo(t, { [REL]: historia('in-progress') });
    const f = path.join(r.dir, REL);
    ow.firmarArchivo({ firma: campo, via: 'ventana', sesion: SID, archivo: f, casa: r.home });
    const p = correr(r.home, agregar(f, campo));
    assert.strictEqual(p.status, 0, `${campo}: ${p.stderr}`);
    // el archivo viejo y cada firma de su carpeta (un archivo por firma, T-515)
    const texto = EX.leerConstancias(r.dir);
    assert.ok(EX.tieneConstancia(texto, '9.9', campo, REL), texto);
    const renglon = JSON.parse(texto.trim().split('\n').pop());
    assert.strictEqual(renglon.archivo, REL);
    assert.strictEqual(renglon.sesion, SID);
    // sin firma, frena y no anota nada
    const otro = repo(t, { [REL]: historia('in-progress') });
    assert.strictEqual(correr(otro.home, agregar(path.join(otro.dir, REL), campo)).status, 2);
    assert.strictEqual(EX.leerConstancias(otro.dir), '', 'sin firma no hay constancia');
  }
  // una historia fuera de un repo: la firma vale pero la constancia no se puede anotar, y frena diciéndolo
  const suelta = fs.mkdtempSync(path.join(os.tmpdir(), 'exenciones-suelta-'));
  t.after(() => fs.rmSync(suelta, { recursive: true, force: true }));
  const casa = path.join(suelta, 'home');
  fs.mkdirSync(casa);
  const f = path.join(suelta, 'specs', 'story-9.9-algo.md');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, historia('in-progress'));
  ow.firmarArchivo({ firma: 'advisors_exempt', via: 'ventana', sesion: SID, archivo: f, casa });
  const p = correr(casa, agregar(f, 'advisors_exempt'));
  assert.strictEqual(p.status, 2, p.stderr);
  assert.match(p.stderr, /no pude anotar su constancia/);
});

test('T5 Frenos_ArchivoDeConstancias_NoSeEscribeAMano', () => {
  const sg = require(path.join(SCRIPTS, 'lib', 'story-gate.js'));
  for (const p of ['/r/.tycon/exemptions.jsonl', 'r/.TYCON/Exemptions.jsonl', '.tycon/exemptions.jsonl']) assert.strictEqual(sg.signedRecordKind(p), 'exemptions', p);
  for (const p of ['/r/.tycon/exemptions.jsonl.bak', '/r/exemptions.jsonl', '/r/.tycon/otra.jsonl']) assert.strictEqual(sg.signedRecordKind(p), null, p);
  const r = sg.computeStoryGate({ filePath: '/r/.tycon/exemptions.jsonl', stateDir: '/estado', homeDir: '/casa', repoRoot: '/r', repoHasTycon: true, repoHasStories: true, marker: null, adhoc: null });
  assert.strictEqual(r.action, 'block');
  assert.strictEqual(r.kind, 'exemptions');
  assert.match(sg.blockMessage(r, { filePath: '/r/.tycon/exemptions.jsonl' }), /no se escribe a mano/);
});

test('T6 Consola_ArchivoDeConstancias_NoSeEscribe; leerlo, sí', (t) => {
  const r = repo(t, { [REL]: historia('in-progress'), [EX.RUTA]: constancia('advisors_exempt') });
  const consola = (command) => {
    const env = { ...process.env, HOME: r.home, USERPROFILE: r.home };
    for (const k of Object.keys(env)) if (/^TYCON_|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete env[k];
    return spawnSync(process.execPath, [path.join(SCRIPTS, 'on-bash-write-gate.js')], { cwd: r.dir, env, encoding: 'utf8',
      input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: SID, cwd: r.dir, tool_name: 'Bash', tool_input: { command } }) });
  };
  const fila = '{"story":"9.9","campo":"dod_runtime_exempt"}';
  for (const cmd of [`echo '${fila}' >> .tycon/exemptions.jsonl`, `printf '%s\\n' '${fila}' | tee -a .tycon/exemptions.jsonl`, 'cp /dev/null .tycon/exemptions.jsonl']) {
    const p = consola(cmd);
    assert.strictEqual(p.status, 2, `${cmd}: ${p.stderr}`);
  }
  assert.strictEqual(consola('cat .tycon/exemptions.jsonl').status, 0, 'leerlo pasa');
  // nombrada con una sustitución o con un comodín que la alcanza (pase adversarial de la fila 90)
  for (const cmd of [`echo '${fila}' >> $(echo .tycon)/exemptions.jsonl`, `echo '${fila}' >> .tycon/exempt*.jsonl`,
    `echo '${fila}' >> .tycon/exemptions.json[l]`, `cd .tycon && echo '${fila}' >> exemptions*`]) {
    const p = consola(cmd);
    assert.strictEqual(p.status, 2, `${cmd}: ${p.stderr}`);
  }
  // un comodín que no la alcanza pasa
  assert.strictEqual(consola('echo x >> .tycon/notas-*.txt').status, 0, 'otro archivo de .tycon con comodín');
});

// Pase adversarial de la fila 90: la constancia es de una historia en un archivo, y «ya estaba» es de la misma historia
test('T7 Constancia_DeLaHistoriaYSuArchivo: otro archivo con el mismo número, o un archivo exento que cambia de historia, la piden', (t) => {
  const OTRO = 'specs/story-9.9-otra.md';
  const historiaEn = (id, extra = '') => historia('in-progress', extra).replace('story: "9.9"', `story: "${id}"`);
  // la constancia de la historia en su archivo no le sirve a otro archivo con el mismo número
  const otro = { [REL]: historia('in-progress', exenta('advisors_exempt')), [EX.RUTA]: constancia('advisors_exempt') };
  const a = repo(t, otro, { [OTRO]: historia('in-progress', exenta('advisors_exempt')) });
  assert.strictEqual(preCommit(a).code, 2, 'pre-commit: otro archivo con el mismo número');
  a.git('commit', '-q', '--no-verify', '-m', 'otro');
  assert.ok(reglas(portonCI(a, '--base', a.base).j).includes('exencion-sin-constancia'), 'CI: otro archivo con el mismo número');
  // un archivo exento de antes que pasa a declarar otra historia no le pasa la exención
  const b = repo(t, { [REL]: historia('in-progress', exenta('advisors_exempt')) }, { [REL]: historiaEn('8.5', exenta('advisors_exempt')) });
  assert.strictEqual(preCommit(b).code, 2, 'pre-commit: cambia de historia');
  b.git('commit', '-q', '--no-verify', '-m', 'otra historia');
  assert.ok(reglas(portonCI(b, '--base', b.base).j).includes('exencion-sin-constancia'), 'CI: cambia de historia');
});

// ── La llave del dev (decisión 341): el renglón del repo que afloja un control lo escribe el asistente sólo con el click
// del dev; a mano no se frena, y el pedido dice qué se aflojó y quién lo decidió ──────────────────────────────────────
const YAML = '.tycon/advisors.yaml';
const correrEncabezado = (home, evento, opciones = {}) => {
  const { handle } = require(ENCABEZADO);
  const antes = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TYCON_GUIDES_DIR: process.env.TYCON_GUIDES_DIR };
  Object.assign(process.env, { HOME: home, USERPROFILE: home, TYCON_GUIDES_DIR: RAIZ });
  try {
    const r = handle({ hook_event_name: 'PreToolUse', session_id: SID, tool_use_id: 'toolu_x', ...evento }, { casa: home, ...opciones });
    return { status: r && r.block ? 2 : 0, stderr: (r && r.block) || '' };
  } finally {
    for (const [k, v] of Object.entries(antes)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
};
const deLaLlave = (texto) => String(texto || '').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } })
  .filter((o) => o && o.campo === 'aflojar-el-repo');

test('T9 Llave_ElAsistenteAfloja_PideElClickDelDev; con la firma, pasa y anota qué se aflojó', (t) => {
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const base = 'i18n:\n  required: false\n';
  const editar = (f) => ({ tool_name: 'Edit', tool_input: { file_path: f, old_string: base, new_string: `${base}pipeline:\n  story_gate: false\n` } });
  // sin firma, frena: dice qué afloja y qué firma lo destraba, y no anota nada
  const r = repo(t, { [YAML]: base });
  const f = path.join(r.dir, YAML);
  const sin = correrEncabezado(r.home, editar(f));
  assert.strictEqual(sin.status, 2, sin.stderr);
  assert.match(sin.stderr, /pipeline\.story_gate/);
  assert.match(sin.stderr, /aflojar-el-repo/);
  assert.match(sin.stderr, /dev/i, 'dice que lo decide el dev');
  assert.deepStrictEqual(deLaLlave(EX.leerConstancias(r.dir)), []);
  // con la firma del dev sobre el archivo, pasa y queda la constancia en el repo
  ow.firmarArchivo({ firma: 'aflojar-el-repo', via: 'click', sesion: SID, archivo: f, casa: r.home });
  const con = correrEncabezado(r.home, editar(f));
  assert.strictEqual(con.status, 0, con.stderr);
  const [c] = deLaLlave(EX.leerConstancias(r.dir));
  assert.ok(c, 'anotó la constancia');
  assert.strictEqual(c.archivo, YAML);
  assert.strictEqual(c.clave, 'pipeline.story_gate');
  assert.strictEqual(c.valor, 'false');
  assert.strictEqual(c.sesion, SID);
  // la firma se usa una vez: la siguiente escritura que afloja la vuelve a pedir
  const otra = { tool_name: 'Edit', tool_input: { file_path: f, old_string: base, new_string: `${base}deep_review: auto\n` } };
  assert.strictEqual(correrEncabezado(r.home, otra).status, 2, 'la firma no se reusa');
  // con Write, y en los dos archivos de una palabra, igual
  const w = repo(t, {});
  for (const [rel, contenido] of [[YAML, 'deep_review: auto\n'], ['.tycon/atdd-gate', 'off\n'], ['.tycon/story-evidence-gate', 'off\n']]) {
    const p = correrEncabezado(w.home, { tool_name: 'Write', tool_input: { file_path: path.join(w.dir, rel), content: contenido } });
    assert.strictEqual(p.status, 2, `${rel}: ${p.stderr}`);
    // 🔴 un Edit con old_string vacío crea el archivo que no existe: también pide la firma
    const e = correrEncabezado(w.home, { tool_name: 'Edit', tool_input: { file_path: path.join(w.dir, rel), old_string: '', new_string: contenido } });
    assert.strictEqual(e.status, 2, `Edit que crea ${rel}: ${e.stderr}`);
  }
  // sobre un archivo vacío, igual
  const vacio = repo(t, { '.tycon/atdd-gate': '' });
  const ev = correrEncabezado(vacio.home, { tool_name: 'Edit', tool_input: { file_path: path.join(vacio.dir, '.tycon/atdd-gate'), old_string: '', new_string: 'off\n' } });
  assert.strictEqual(ev.status, 2, ev.stderr);
  // 🔴 por un enlace con otro nombre que cae en la configuración, igual
  const enlace = path.join(vacio.dir, 'otro-nombre');
  let conEnlace = true;
  try { fs.symlinkSync(path.join(vacio.dir, '.tycon', 'atdd-gate'), enlace); } catch (_) { conEnlace = false; /* Windows sin permiso de enlaces */ }
  if (conEnlace) {
    const pe = correrEncabezado(vacio.home, { tool_name: 'Write', tool_input: { file_path: enlace, content: 'off\n' } });
    assert.strictEqual(pe.status, 2, `por el enlace: ${pe.stderr}`);
    // y por un enlace cuyo destino todavía no existe, también con nombre de historia
    for (const nombre of ['colgante', 'colgante.md']) {
      const colgante = path.join(vacio.dir, nombre);
      fs.symlinkSync(path.join(vacio.dir, '.tycon', 'story-evidence-gate'), colgante);
      const pc = correrEncabezado(vacio.home, { tool_name: 'Write', tool_input: { file_path: colgante, content: 'off\n' } });
      assert.strictEqual(pc.status, 2, `por el enlace colgante ${nombre}: ${pc.stderr}`);
    }
    // un enlace relativo dentro de una carpeta enlazada sube desde la carpeta real, y una carpeta enlazada cuyo destino
    // todavía no existe también cae en la configuración
    const r2 = repo(t, { '.tycon/hondo/.keep': '' });
    fs.symlinkSync(path.join(r2.dir, '.tycon', 'hondo'), path.join(r2.dir, 'd'));
    fs.symlinkSync(path.join('..', 'atdd-gate'), path.join(r2.dir, '.tycon', 'hondo', 'link'));
    fs.symlinkSync(path.join(r2.dir, 'nueva', '.tycon'), path.join(r2.dir, 'dl'));
    // fuera de Windows la barra invertida es parte del nombre del enlace
    const conBarra = process.platform === 'win32' ? [] : ['ln\\k'];
    for (const n of conBarra) fs.symlinkSync(path.join(r2.dir, '.tycon', 'story-evidence-gate'), path.join(r2.dir, n));
    for (const rel of [path.join('d', 'link'), path.join('dl', 'atdd-gate'), ...conBarra]) {
      const pr = correrEncabezado(r2.home, { tool_name: 'Write', tool_input: { file_path: path.join(r2.dir, rel), content: 'off\n' } });
      assert.strictEqual(pr.status, 2, `por ${rel}: ${pr.stderr}`);
    }
  }
});

// 🔴 Falla con: la firma por la terminal (donde no hay click que comprobar) que no deja su vía en la constancia, o una
// constancia que no se pudo anotar en el repo y deja pasar la escritura
test('T18 Llave_FirmaPorTerminal_SeAnotaConSuVia; sin repo donde anotarla, frena', (t) => {
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const r = repo(t, { '.tycon/atdd-gate': 'warn\n' });
  const f = path.join(r.dir, '.tycon', 'atdd-gate');
  const editar = (file) => ({ tool_name: 'Edit', tool_input: { file_path: file, old_string: 'warn', new_string: 'off' } });
  ow.firmarArchivo({ firma: 'aflojar-el-repo', via: 'terminal', sesion: SID, archivo: f, casa: r.home });
  const p = correrEncabezado(r.home, editar(f));
  assert.strictEqual(p.status, 0, p.stderr);
  assert.deepStrictEqual(deLaLlave(EX.leerConstancias(r.dir)).map((c) => [c.clave, c.via]), [['.tycon/atdd-gate', 'terminal']]);
  // fuera de un repo no hay dónde anotar la constancia: con la firma, igual frena
  const suelto = fs.mkdtempSync(path.join(os.tmpdir(), 'llave-sin-repo-'));
  t.after(() => fs.rmSync(suelto, { recursive: true, force: true }));
  fs.mkdirSync(path.join(suelto, '.tycon'));
  const fs2 = path.join(suelto, '.tycon', 'atdd-gate');
  fs.writeFileSync(fs2, 'warn\n');
  ow.firmarArchivo({ firma: 'aflojar-el-repo', via: 'click', sesion: SID, archivo: fs2, casa: r.home });
  const q = correrEncabezado(r.home, editar(fs2));
  assert.strictEqual(q.status, 2, q.stderr);
  assert.match(q.stderr, /no pude anotar en el repo/);
});

// 🔴 Falla con: el commit (lo preparado, `--staged`) que no mira lo que afloja
test('T19 Llave_LoPreparado_TambienLoDice', (t) => {
  const r = repo(t, { '.tycon/atdd-gate': 'warn\n' }, { '.tycon/atdd-gate': 'off\n' });
  const p = portonCI(r, '--staged');
  assert.strictEqual(p.code, 0, p.salida);
  assert.deepStrictEqual((p.j.aflojados || []).map((a) => [a.clave, a.decidio]), [['.tycon/atdd-gate', 'fuera-del-asistente']], p.salida);
});

// 🔴 Falla con: una carpeta con letras fuera de ASCII, que git da entre comillas, y la CI deja de nombrar lo que afloja
test('T20 Llave_CarpetaConTilde_TambienLoDice', (t) => {
  const rel = 'café/.tycon/atdd-gate';
  const r = repo(t, { [rel]: 'warn\n' }, { [rel]: 'off\n' });
  r.git('commit', '-q', '--no-verify', '-m', 'carpeta con tilde');
  for (const args of [['--base', r.base], ['--staged']]) {
    const p = portonCI(r, ...args);
    assert.strictEqual(p.code, 0, p.salida);
    if (args[0] === '--staged') continue;
    assert.deepStrictEqual((p.j.aflojados || []).map((a) => [a.archivo, a.decidio]), [[rel, 'fuera-del-asistente']], p.salida);
  }
});

test('T10 Llave_SumarSacarOLoQueYaEstaba_NoPregunta', (t) => {
  const charla = 'pipeline:\n  story_gate: false\n';
  const casos = [
    ['los repos de charlas: editar otra clave', { [YAML]: charla }, YAML, { old_string: charla, new_string: `${charla}i18n:\n  required: false\n` }],
    ['sacar el renglón que aflojaba', { [YAML]: `i18n:\n  required: false\n${charla}` }, YAML, { old_string: charla, new_string: '' }],
    ['sumar un control', { [YAML]: 'i18n:\n  required: false\n' }, YAML, { old_string: 'i18n:', new_string: 'deep_review: always\ni18n:' }],
    ['sacar lo que el repo sumaba', { [YAML]: 'deep_review: always\ni18n:\n  required: false\n' }, YAML, { old_string: 'deep_review: always\n', new_string: '' }],
    ['volver a fábrica el freno de una palabra', { '.tycon/atdd-gate': 'block\n' }, '.tycon/atdd-gate', { old_string: 'block', new_string: 'warn' }],
  ];
  for (const [nombre, base, rel, cambio] of casos) {
    const r = repo(t, base);
    const p = correrEncabezado(r.home, { tool_name: 'Edit', tool_input: { file_path: path.join(r.dir, rel), ...cambio } });
    assert.strictEqual(p.status, 0, `${nombre}: ${p.stderr}`);
    assert.deepStrictEqual(deLaLlave(EX.leerConstancias(r.dir)), [], `${nombre}: sin constancia`);
  }
});

test('T12 Llave_ElPedidoLoDice: con la constancia, «lo decidió el dev con su click»; sin ella, «fuera del asistente», sin frenar', (t) => {
  const base = { [YAML]: 'deep_review: always\ni18n:\n  required: false\n' };
  const afloja = 'deep_review: always\ni18n:\n  required: false\npipeline:\n  story_gate: false\n';
  // a mano: el commit no se frena, la CI tampoco, y el pedido lo dice
  const mano = repo(t, base, { [YAML]: afloja });
  assert.strictEqual(preCommit(mano).code, 0, 'el commit no frena lo que escribió el dev');
  mano.git('commit', '-q', '--no-verify', '-m', 'a mano');
  const pm = portonCI(mano, '--base', mano.base);
  assert.strictEqual(pm.code, 0, pm.salida);
  assert.deepStrictEqual((pm.j.aflojados || []).map((a) => [a.clave, a.tipo, a.decidio]), [['pipeline.story_gate', 'afloja', 'fuera-del-asistente']]);
  // con la constancia de la firma y su cuadro, lo decidió el dev
  const SRA = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
  const cuadro = { aprobacion: 'b'.repeat(64), firma: 'aflojar-el-repo', via: 'click', aprobada_en: '2026-12-28T00:00:00Z' };
  const linea = { campo: 'aflojar-el-repo', archivo: YAML, clave: 'pipeline.story_gate', valor: 'false', via: 'click', sesion: SID, ts: '2026-12-28T00:00:00Z' };
  const fila = JSON.stringify(SRA.conCuadro(linea, cuadro));
  const firmado = repo(t, base, { [YAML]: afloja, '.tycon/exemptions/llave.json': `${fila}\n` });
  firmado.git('commit', '-q', '--no-verify', '-m', 'con click');
  const pf = portonCI(firmado, '--base', firmado.base);
  assert.deepStrictEqual((pf.j.aflojados || []).map((a) => [a.clave, a.decidio]), [['pipeline.story_gate', 'click']], pf.salida);
  // 🔴 firmada por la terminal (donde no hay click que comprobar), también lo decidió el dev, y el pedido nombra la vía
  const porTerminal = JSON.stringify(SRA.conCuadro({ ...linea, via: 'terminal' }, { ...cuadro, via: 'terminal' }));
  const term = repo(t, base, { [YAML]: afloja, '.tycon/exemptions/llave.json': `${porTerminal}\n` });
  term.git('commit', '-q', '--no-verify', '-m', 'por terminal');
  const pt = portonCI(term, '--base', term.base);
  assert.deepStrictEqual((pt.j.aflojados || []).map((a) => [a.clave, a.decidio]), [['pipeline.story_gate', 'terminal']], pt.salida);
  const resumenT = path.join(term.home, 'resumen.md');
  spawnSync(process.execPath, [GATE, '--repo', term.dir, '--base', term.base, '--summary', resumenT], { encoding: 'utf8', env: { ...process.env, HOME: term.home, USERPROFILE: term.home } });
  assert.match(fs.readFileSync(resumenT, 'utf8'), /pipeline\.story_gate[^\n]*lo decidió el dev con su firma \(terminal\)/);
  // 🔴 una constancia sin el cuadro de la persona, o que no vino de un click, no dice «lo decidió el dev»; y lo que la
  // organización pide siempre es un valor fijo: el texto que trae la constancia no llega al pedido
  for (const [nombre, otra] of [['sin cuadro', linea], ['sin click', SRA.conCuadro({ ...linea, via: 'trámite' }, cuadro)],
    ['con texto propio', SRA.conCuadro({ ...linea, de_la_organizacion: 'x\n::error::y' }, cuadro)]]) {
    const r = repo(t, base, { [YAML]: afloja, '.tycon/exemptions/llave.json': `${JSON.stringify(otra)}\n` });
    r.git('commit', '-q', '--no-verify', '-m', nombre);
    const p = portonCI(r, '--base', r.base);
    const a = (p.j.aflojados || [])[0] || {};
    assert.strictEqual(a.decidio, nombre === 'con texto propio' ? 'click' : 'fuera-del-asistente', `${nombre}: ${p.salida}`);
    assert.strictEqual(a.de_la_organizacion, undefined, `${nombre}: ${p.salida}`);
  }
  // sacar lo que el repo sumaba también se dice, sin pedir nada
  const saca = repo(t, base, { [YAML]: 'i18n:\n  required: false\n' });
  saca.git('commit', '-q', '--no-verify', '-m', 'saca');
  const ps = portonCI(saca, '--base', saca.base);
  assert.strictEqual(ps.code, 0, ps.salida);
  assert.deepStrictEqual((ps.j.aflojados || []).map((a) => [a.clave, a.tipo]), [['deep_review', 'saca-lo-sumado']]);
  // la salida de la consola y el resumen del pedido lo dicen en palabras
  const resumen = path.join(mano.home, 'resumen.md');
  const texto = spawnSync(process.execPath, [GATE, '--repo', mano.dir, '--base', mano.base, '--summary', resumen], { encoding: 'utf8', env: { ...process.env, HOME: mano.home, USERPROFILE: mano.home } });
  assert.match(`${texto.stdout}${texto.stderr}`, /pipeline\.story_gate[^\n]*fuera del asistente/);
  assert.match(fs.readFileSync(resumen, 'utf8'), /pipeline\.story_gate[^\n]*fuera del asistente/);
  // nada que aflojar: ni la lista ni el resumen
  const nada = repo(t, base, { 'README.md': 'y\n' });
  nada.git('commit', '-q', '--no-verify', '-m', 'nada');
  assert.deepStrictEqual(portonCI(nada, '--base', nada.base).j.aflojados || [], []);
  // una constancia que ya estaba en la base no firma lo que el pedido suma ahora a mano
  const vieja = JSON.stringify({ campo: 'aflojar-el-repo', archivo: YAML, clave: 'auto_waive', valor: 'SEC-W1', via: 'click', sesion: SID, ts: '2026-12-01T00:00:00Z' });
  const conVieja = repo(t, { [YAML]: 'auto_waive:\n  - SEC-W1\n', '.tycon/exemptions/vieja.json': `${vieja}\n` }, { [YAML]: 'auto_waive:\n  - SEC-W1\n  - SEC-W2\n' });
  conVieja.git('commit', '-q', '--no-verify', '-m', 'a mano');
  const pv = portonCI(conVieja, '--base', conVieja.base);
  assert.deepStrictEqual((pv.j.aflojados || []).map((a) => [a.clave, a.valor, a.decidio]), [['auto_waive', 'SEC-W2', 'fuera-del-asistente']], pv.salida);
  // 🔴 git que no puede leer el archivo del pedido no es «el archivo no está»: el pedido avisa que no se midió entero, sin frenar
  const roto = repo(t, base, { [YAML]: afloja });
  roto.git('commit', '-q', '--no-verify', '-m', 'roto');
  const blob = roto.git('rev-parse', `HEAD:${YAML}`).trim();
  fs.rmSync(path.join(roto.dir, '.git', 'objects', blob.slice(0, 2), blob.slice(2)));
  const pr = portonCI(roto, '--base', roto.base);
  assert.ok(pr.j, pr.salida);
  assert.ok((pr.j.avisos || []).some((a) => a.regla === 'aflojados-no-medido' && /no pude leer/.test(a.mensaje)), pr.salida);
  assert.ok(!reglas(pr.j).includes('aflojados-no-medido'), 'avisa, no frena');
});

// El límite declarado: lo escrito por la consola no pide el click. La red es la CI, que nombra en el pedido lo aflojado
// como escrito fuera del asistente, sin firma.
test('T17 Llave_LoEscritoPorLaConsola_NoPideElClick_ElPedidoLoDiceSinFirma', (t) => {
  const base = { '.tycon/atdd-gate': 'warn\n' };
  const escrito = repo(t, base);
  const env = { ...process.env, HOME: escrito.home, USERPROFILE: escrito.home };
  for (const k of Object.keys(env)) if (/^TYCON_|^CLAUDE_CODE_SESSION_ID$/.test(k)) delete env[k];
  const consola = (command) => spawnSync(process.execPath, [path.join(SCRIPTS, 'on-bash-write-gate.js')], { cwd: escrito.dir, env, encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'PreToolUse', session_id: SID, cwd: escrito.dir, tool_name: 'Bash', tool_input: { command } }) });
  const porLaConsola = 'echo off > .tycon/atdd-gate';
  const p = consola(porLaConsola);
  assert.strictEqual(p.status, 0, `por la consola pasa: ${p.stderr}`);
  assert.doesNotMatch(p.stderr, /🔑|aflojar/);
  // escrito de verdad por la consola, y commiteado
  const corrida = spawnSync('bash', ['-c', porLaConsola], { cwd: escrito.dir, encoding: 'utf8' });
  assert.strictEqual(corrida.status, 0, corrida.stderr);
  escrito.git('add', '.tycon/atdd-gate');
  escrito.git('commit', '-q', '--no-verify', '-m', 'escrito por la consola');
  const pc = portonCI(escrito, '--base', escrito.base);
  assert.strictEqual(pc.code, 0, pc.salida);
  assert.deepStrictEqual((pc.j.aflojados || []).map((a) => [a.clave, a.tipo, a.decidio]), [['.tycon/atdd-gate', 'afloja', 'fuera-del-asistente']], pc.salida);
  const resumen = path.join(escrito.home, 'resumen.md');
  spawnSync(process.execPath, [GATE, '--repo', escrito.dir, '--base', escrito.base, '--summary', resumen], { encoding: 'utf8', env: { ...process.env, HOME: escrito.home, USERPROFILE: escrito.home } });
  assert.match(fs.readFileSync(resumen, 'utf8'), /\.tycon\/atdd-gate[^\n]*escrito fuera del asistente, sin firma/);
});

// 🔴 Falla con: la constancia que deja el click del dev, con su cuadro, rechazada por la CI («la firma no es la de este
// archivo»), o firmada sin una persona: con la regla del cuadro en freno, el pedido no entraría nunca
test('T14 Llave_LaConstanciaConSuCuadro_LaAceptaLaCI', () => {
  const SRA = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
  const linea = { campo: 'aflojar-el-repo', archivo: YAML, clave: 'pipeline.story_gate', valor: 'false', via: 'click', sesion: SID, ts: '2026-12-28T00:00:00Z' };
  const aprobacion = { aprobacion: 'a'.repeat(64), firma: 'aflojar-el-repo', via: 'click', aprobada_en: '2026-12-28T00:00:00Z' };
  const r = SRA.verificar({ ruta: '.tycon/exemptions/llave.json', texto: JSON.stringify(SRA.conCuadro(linea, aprobacion)) });
  assert.deepStrictEqual(r, { ok: true }, JSON.stringify(r));
  assert.strictEqual(SRA.verificar({ ruta: '.tycon/exemptions/llave.json', texto: JSON.stringify(linea) }).ok, false, 'sin el cuadro no entra');
  assert.strictEqual(SRA.FIRMAS_CON_CUADRO.includes('aflojar-el-repo'), true, 'ni el trámite ni la delegación la dan sin una persona');
});

// 🔴 Falla con: un valor del repo que trae saltos, comandos de la CI, enlaces o menciones llega tal cual al resumen del
// pedido, o imita «lo decidió el dev con su click» con los separadores del renglón
test('T15 Llave_ElRenglonDelPedido_SinMarcasDelRepo', () => {
  const { renglonDeAflojado } = require(GATE);
  const r = renglonDeAflojado({ tipo: 'afloja', clave: 'a\n::error::b', valor: '[x](https://e.invalid) @alguien · lo decidió el dev — sí', control: 'el pase', decidio: 'fuera-del-asistente' });
  assert.ok(!/[\r\n]|::/.test(r), r);
  assert.ok(r.includes('\\[x\\]\\(') && r.includes('\\@alguien'), r);
  assert.strictEqual((r.match(/ · /g) || []).length, 1, `sólo los separadores propios: ${r}`);
  assert.strictEqual((r.match(/ — /g) || []).length, 1, `sólo los separadores propios: ${r}`);
  assert.ok(r.endsWith('escrito fuera del asistente, sin firma'), r);
  // una dirección suelta y los asteriscos tampoco se vuelven enlace ni marca
  const s = renglonDeAflojado({ tipo: 'afloja', clave: 'k', valor: 'https://e.invalid/x www.e.invalid **negrita**', control: 'el pase', decidio: 'fuera-del-asistente' });
  assert.ok(!/https:\/\/|www\./.test(s) && s.includes('\\*\\*negrita\\*\\*'), s);
});

// 🔴 Falla con: sin el lector del cuadro, la constancia de la llave sale sin él y nadie lo dice
test('T16 Llave_SinElLectorDelCuadro_LoAvisa', (t) => {
  const Module = require('module');
  const cargar = Module._load;
  Module._load = function (pedido, ...resto) {
    if (/signed-record-approval\.js$/.test(String(pedido))) throw new Error('lector ausente de juguete');
    return cargar.call(this, pedido, ...resto);
  };
  t.after(() => { Module._load = cargar; });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'llave-sin-lector-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const avisos = [];
  EX.anotarAflojado(dir, { archivo: YAML, clave: 'deep_review', valor: 'auto', via: 'click', sesion: SID, aprobacion: { aprobacion: 'd'.repeat(64) }, avisar: (x) => avisos.push(x) });
  Module._load = cargar;
  assert.ok(avisos.some((a) => /va sin el cuadro del dev: no pude cargar su lector \(lector ausente de juguete\)/.test(a)), avisos.join(''));
  const texto = EX.leerConstancias(dir);
  assert.ok(texto.includes('"clave":"deep_review"') && !texto.includes('"cuadro"'), texto);
});

// 🔴 Falla con: la llave apaga el pase que la organización pide siempre sin que el cuadro, la constancia ni el pedido lo
// digan (decisión 354: la llave le gana a la organización, pero a la vista)
test('T13 Llave_LoQueLaOrganizacionPideSiempre_SeApagaALaVista', (t) => {
  const ow = require(path.join(RAIZ, 'scripts', 'lib', 'owner-window.js'));
  const siempre = { orgDeepReview: () => ({ value: 'always', problem: null }) };
  const r = repo(t, {});
  const f = path.join(r.dir, YAML);
  const escribir = { tool_name: 'Write', tool_input: { file_path: f, content: 'deep_review: auto\n' } };
  const sin = correrEncabezado(r.home, escribir, siempre);
  assert.strictEqual(sin.status, 2, sin.stderr);
  assert.match(sin.stderr, /deep_review: auto[^\n]*la organización pide siempre \(deep_review\.default: always\)/);
  // sin esa política, el cuadro no la nombra
  assert.doesNotMatch(correrEncabezado(r.home, escribir, { orgDeepReview: () => ({ value: 'auto' }) }).stderr, /la organización/);
  ow.firmarArchivo({ firma: 'aflojar-el-repo', via: 'click', sesion: SID, archivo: f, casa: r.home });
  assert.strictEqual(correrEncabezado(r.home, escribir, siempre).status, 0, 'con el click del dev, gana la llave');
  const [c] = deLaLlave(EX.leerConstancias(r.dir));
  assert.strictEqual(c.de_la_organizacion, 'deep_review.default: always', 'la constancia dice lo que la organización pedía');
  // el pedido lo dice, con la constancia
  const SRA = require(path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js'));
  const fila = JSON.stringify(SRA.conCuadro({ campo: 'aflojar-el-repo', archivo: YAML, clave: 'deep_review', valor: 'auto', via: 'click', sesion: SID, ts: '2026-12-28T00:00:00Z', de_la_organizacion: 'deep_review.default: always' },
    { aprobacion: 'c'.repeat(64), firma: 'aflojar-el-repo', via: 'click', aprobada_en: '2026-12-28T00:00:00Z' }));
  const p = repo(t, { [YAML]: 'i18n:\n  required: false\n' }, { [YAML]: 'deep_review: auto\ni18n:\n  required: false\n', '.tycon/exemptions/llave.json': `${fila}\n` });
  p.git('commit', '-q', '--no-verify', '-m', 'con click');
  const resumen = path.join(p.home, 'resumen.md');
  const texto = spawnSync(process.execPath, [GATE, '--repo', p.dir, '--base', p.base, '--summary', resumen], { encoding: 'utf8', env: { ...process.env, HOME: p.home, USERPROFILE: p.home } });
  // (la constancia escrita a mano, sin el cuadro, la frena otro control: acá se mira sólo lo que dice el pedido)
  assert.match(fs.readFileSync(resumen, 'utf8'), /deep_review: auto[^\n]*la organización pide siempre[^\n]*lo decidió el dev con su click/);
});

test('T8 Renombre_YComentario_NoFrenanDeMas: `git mv` de una exenta de antes, y `story:` con comentario', (t) => {
  // una historia exenta de antes del cambio (sin constancia) se mueve de carpeta: no agrega nada
  const r = repo(t, { [REL]: historia('in-progress', exenta('advisors_exempt')) });
  fs.mkdirSync(path.join(r.dir, 'specs', 'cerradas'), { recursive: true });
  r.git('mv', REL, 'specs/cerradas/story-9.9-algo.md');
  assert.strictEqual(preCommit(r).code, 0, 'pre-commit: git mv');
  r.git('commit', '-q', '--no-verify', '-m', 'mueve');
  assert.ok(!reglas(portonCI(r, '--base', r.base).j).includes('exencion-sin-constancia'), 'CI: git mv');
  // `story: 9.9 # tanda` con su constancia firmada (el gancho anota 9.9): pasa en el commit y en CI
  const conComentario = historia('in-progress', exenta('advisors_exempt')).replace('story: "9.9"', 'story: 9.9 # tanda');
  const c = repo(t, { [REL]: historia('in-progress') }, { [REL]: conComentario, [EX.RUTA]: constancia('advisors_exempt') });
  assert.strictEqual(preCommit(c).code, 0, 'pre-commit: comentario');
  c.git('commit', '-q', '--no-verify', '-m', 'comentario');
  assert.ok(!reglas(portonCI(c, '--base', c.base).j).includes('exencion-sin-constancia'), 'CI: comentario');
});
