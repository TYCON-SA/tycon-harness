'use strict';
/**
 * signed-record-approval-ci.test.js — la regla `constancia-sin-cuadro` del portón de CI.
 *
 * Cada línea nueva de una constancia que firma una persona trae el registro del cuadro con que el dueño la aprobó: su
 * firma vale en ese archivo, su vía es de una persona, su huella es la de esa línea y su aprobación no se usó antes en
 * el historial de la base. El modo lo fija la biblioteca (`aviso` la lista y pasa; `freno` frena), y las pruebas lo
 * fijan dentro del proceso. Antes de frenar (T26-T29): al cerrar a mano un merge, lo que trae el otro padre no es nuevo;
 * firmar de nuevo reescribe la constancia del pedido sin cuadro; y la revisión del pedido corre la regla desde la base en
 * una pasada que ninguna constancia tapa; esa pasada frena también el pedido que borra o cambia un registro del modo de
 * trabajo que la base ya tiene, aunque sólo traiga código (T31). Repos de git de juguete en carpetas temporales, casa temporal, sin red.
 */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { spawnSync, execFileSync } = require('child_process');

// la casa es temporal antes de cargar nada del arnés: ninguna prueba lee ni escribe la de la persona
const CASA = fs.mkdtempSync(path.join(os.tmpdir(), 'cuadro-ci-casa-'));
process.env.HOME = CASA;
process.env.USERPROFILE = CASA;
for (const v of ['TYCON_HOME', 'XDG_CONFIG_HOME', 'GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'TYCON_CI_BASE']) delete process.env[v];
process.on('exit', () => fs.rmSync(CASA, { recursive: true, force: true }));

const RAIZ = path.join(__dirname, '..', '..');
const LIB = path.join(RAIZ, 'scripts', 'lib', 'signed-record-approval.js');
const GATE = path.join(RAIZ, 'scripts', 'ci', 'tycon-ci-gate.js');
const SRA = require(LIB);
const gate = require(GATE);
const { llave, withModes, repoDePrueba, elegir, tmp, limpiar } = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'tests', 'lib', 'mode-run.js'));
const WMC = require(path.join(RAIZ, 'scripts', 'lib', 'work-mode-choice.js'));
test.after(limpiar);
const MODO_DE_FABRICA = SRA.MODO;

const FECHA = '2026-11-25T10:00:00Z';
const SID = 's-cuadro';
const hex = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const EXENCIONES = '.tycon/exemptions.jsonl';
const EN_VIVO = '.tycon/runtime-waivers.jsonl';
const CAMBIOS_TYCON = '.tycon/control-changes.jsonl';
const CAMBIOS_GITHUB = '.github/control-changes.jsonl';
const MODOS = '.tycon/work-mode-choices';
const APROBACIONES = '.advisors/pipeline-runs/9.9-20261125100000/approvals.jsonl';
const APROBACIONES_SUB = 'app/.advisors/pipeline-runs/9.9-20261125100000/approvals.jsonl';

// las líneas como las escriben los comandos de cada constancia
const exencion = (n = 1, campo = 'advisors_exempt') => ({ story: `9.${n}`, campo, archivo: `specs/story-9.${n}-algo.md`, via: 'ventana', sesion: SID, ts: FECHA });
const enVivo = (n = 1) => ({ ts: FECHA, story: `9.${n}`, acs: [3], matrixHash: hex(`matriz-${n}`), approvedBy: 'persona', chain: hex(`cadena-${n}`) });
const cambio = (n = 1) => ({ hash: hex(`cambio-${n}`), rules: [{ path: 'scripts/ci/x.js', blob: hex(`blob-${n}`).slice(0, 40) }], at: FECHA, by: 'persona' });
const manual = (que = 'plan', via = 'click') => ({ que, cuando: FECHA, commit: null, tipo: 'manual', quien: 'persona', via });
const automatica = () => ({ que: 'plan', cuando: FECHA, commit: null, tipo: 'automatica', quien: 'sin nombrar', via: 'complete-step approve-plan' });
const jsonl = (...ls) => ls.map((l) => `${typeof l === 'string' ? l : JSON.stringify(l)}\n`).join('');

// lo que devuelve `exigir` (owner-window.js) cuando la persona aprueba, simulado por vía; cada uno es otra aprobación
let aprobaciones = 0;
function registro(via) {
  aprobaciones += 1;
  const reg = via === 'ventana'
    ? { firma: 'x', sesion: SID, sha256: hex(`pedido-${aprobaciones}`), comando: 'c', ts: FECHA }
    : { aprobacion: hex(`aprobacion-${via}-${aprobaciones}`), aprobada_en: FECHA };
  return { codigo: 0, via, registro: reg };
}
/** La línea como la escribe el escritor con la aprobación de la persona: con su cuadro. */
const firmada = (linea, firma, via = 'click') => SRA.conCuadro(linea, SRA.aprobacionDe(registro(via), firma));

const ENV = () => ({ ...process.env, GIT_AUTHOR_DATE: FECHA, GIT_COMMITTER_DATE: FECHA, GIT_CONFIG_NOSYSTEM: '1' });

/** Un repo con `base` commiteado; `commit(archivos)` agrega el pedido (`null` borra). */
function repo(t, base = {}) {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), 'cuadro-ci-'));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const dir = path.join(raiz, 'repo');
  fs.mkdirSync(dir, { recursive: true });
  const git = (...a) => execFileSync('git', ['-c', 'user.email=lab@example.invalid', '-c', 'user.name=lab', '-c', 'maintenance.auto=false',
    '-c', 'gc.auto=0', ...a], { cwd: dir, stdio: 'pipe', encoding: 'utf8', env: ENV() });
  const escribir = (archivos) => {
    for (const [rel, txt] of Object.entries(archivos)) {
      const f = path.join(dir, rel);
      if (txt === null) { fs.rmSync(f, { force: true }); continue; }
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, txt);
    }
  };
  git('init', '-q', '-b', 'main', '.');
  escribir({ 'README.md': 'x\n', ...base });
  git('add', '-A'); git('commit', '-q', '-m', 'base');
  const commit = (archivos, msg = 'pedido') => {
    if (archivos) escribir(archivos);
    git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', msg);
    return git('rev-parse', 'HEAD').trim();
  };
  return { raiz, dir, base: git('rev-parse', 'HEAD').trim(), git, escribir, commit };
}

/** El portón en el proceso, con el modo fijado como lo fijan las pruebas. */
function conModo(modo, fn) {
  const antes = SRA.MODO;
  SRA.MODO = modo;
  try { return fn(); } finally { SRA.MODO = antes; }
}
const porton = (modo, r, base = r.base) => conModo(modo, () => gate.revisar({ repo: r.dir, base, staged: false, hoy: '2026-11-25' }));
const esAviso = (m) => m === 'aviso';
const delCuadro = (lista) => (lista || []).filter((h) => h.regla === gate.REGLA_DEL_CUADRO);
const nivelDe = (res) => (res.verificacion || []).find((v) => v.chequeo === 'constancias-con-cuadro');

/** El portón por la consola: el modo lo fija un módulo que se carga antes, dentro del proceso del portón. */
function consola(r, modo, args, env = {}) {
  const antes = [];
  if (modo) {
    const fijar = path.join(r.raiz, `modo-${modo}.js`);
    fs.writeFileSync(fijar, `require(${JSON.stringify(LIB)}).MODO = ${JSON.stringify(modo)};\n`);
    antes.push('-r', fijar);
  }
  const p = spawnSync(process.execPath, [...antes, GATE, '--repo', r.dir, ...args], { encoding: 'utf8', env: { ...ENV(), ...env } });
  let j = null;
  try { j = JSON.parse(p.stdout); } catch (_) { j = null; }
  return { code: p.status, j, salida: `${p.stdout}${p.stderr}` };
}

test('T15 CI_LineaConCuadro_Pasa: una línea escrita con el registro de la aprobación pasa, en cada archivo del catálogo', (t) => {
  const r = repo(t);
  const h1 = hex('carpeta-1');
  const h2 = hex('carpeta-2');
  r.commit({
    [EXENCIONES]: jsonl(firmada(exencion(1), 'advisors_exempt', 'ventana'), firmada(exencion(2, 'dod_runtime_exempt'), 'dod_runtime_exempt', 'mensaje')),
    [EN_VIVO]: jsonl(firmada(enVivo(), 'runtime-waiver', 'terminal')),
    [CAMBIOS_TYCON]: jsonl(firmada(cambio(1), 'control-change', 'click')),
    [CAMBIOS_GITHUB]: jsonl(firmada(cambio(2), 'control-change', 'mensaje')),
    [`.tycon/control-changes/${h1}.json`]: `${JSON.stringify(firmada(cambio(3), 'control-change'), null, 2)}\n`,
    [`.github/control-changes/${h2}.json`]: `${JSON.stringify(firmada(cambio(4), 'control-change', 'ventana'), null, 2)}\n`,
    // la automática no lleva cuadro y no se mira; la manual sí, en la raíz y en una subcarpeta
    [APROBACIONES]: jsonl(automatica(), firmada(manual(), 'plan-approval')),
    [APROBACIONES_SUB]: jsonl(firmada(manual('AC 3 imposible de verificar en vivo', 'runtime-waiver (terminal)'), 'runtime-waiver', 'terminal')),
  });
  for (const modo of ['aviso', 'freno']) {
    const res = porton(modo, r);
    assert.deepStrictEqual(delCuadro(res.hallazgos), [], `${modo}: ${JSON.stringify(res.hallazgos)}`);
    assert.deepStrictEqual(delCuadro(res.avisos), [], `${modo}: ${JSON.stringify(res.avisos)}`);
    const n = nivelDe(res);
    assert.ok(n && n.nivel === gate.NIVELES.REGISTRO, JSON.stringify(res.verificacion));
    assert.match(n.detalle, new RegExp(`^9 constancias nuevas, en ${modo}$`));
  }
  const c = consola(r, 'freno', ['--base', r.base, '--json']);
  assert.strictEqual(c.code, 0, c.salida);
  assert.deepStrictEqual(delCuadro(c.j.hallazgos), []);
});

test('T16 CI_SinCuadro_AvisoYFreno: en aviso la lista y pasa; en freno frena', (t) => {
  const r = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  r.commit({ [EXENCIONES]: jsonl(exencion(1), exencion(2)) });

  const aviso = porton('aviso', r);
  assert.deepStrictEqual(delCuadro(aviso.hallazgos), []);
  const [a] = delCuadro(aviso.avisos);
  assert.ok(a, JSON.stringify(aviso.avisos));
  assert.strictEqual(delCuadro(aviso.avisos).length, 1, 'la línea de la base no se mira');
  assert.strictEqual(a.archivo, EXENCIONES);
  assert.strictEqual(a.linea, 2);
  assert.match(a.mensaje, /la línea 2: no trae el cuadro del dueño/);
  assert.match(a.mensaje, /Hoy avisa/);

  const freno = porton('freno', r);
  assert.deepStrictEqual(delCuadro(freno.avisos), []);
  assert.strictEqual(delCuadro(freno.hallazgos).length, 1, JSON.stringify(freno.hallazgos));
  assert.doesNotMatch(delCuadro(freno.hallazgos)[0].mensaje, /Hoy avisa/);

  // por la consola: en aviso la lista en su propio bloque y sale 0; en freno sale distinto de 0
  const ca = consola(r, 'aviso', ['--base', r.base]);
  assert.strictEqual(ca.code, 0, ca.salida);
  assert.match(ca.salida, /AVISO — constancias nuevas que no corresponden a un cuadro del dueño/);
  assert.match(ca.salida, /\[constancia-sin-cuadro\] \.tycon\/exemptions\.jsonl: la línea 2/);
  const cf = consola(r, 'freno', ['--base', r.base, '--json']);
  assert.notStrictEqual(cf.code, 0, cf.salida);
  assert.deepStrictEqual(delCuadro(cf.j.hallazgos).map((h) => h.archivo), [EXENCIONES]);
  const ct = consola(r, 'freno', ['--base', r.base]);
  assert.strictEqual(ct.code, 1, ct.salida);
  assert.match(ct.salida, /❌ tycon-ci-gate — 1 problema\(s\)/);

  // el pre-commit del arnés corre el portón con --staged también cuando el commit sólo trae una constancia: así lo corre
  // la revisión de la base en la CI, con el pre-commit de la base
  const st = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  st.escribir({ [EXENCIONES]: jsonl(exencion(1), exencion(2)) });
  st.git('add', '-A');
  const pa = preCommit(st, 'aviso');
  assert.strictEqual(pa.code, 0, pa.salida);
  assert.match(pa.salida, /\[constancia-sin-cuadro\] \.tycon\/exemptions\.jsonl: la línea 2/);
  const pf = preCommit(st, 'freno');
  assert.strictEqual(pf.code, 1, pf.salida);
  assert.match(pf.salida, /COMMIT RECHAZADO — el portón del arnés/);
  assert.match(pf.salida, /\[constancia-sin-cuadro\]/);
  // con la constancia en el índice con su cuadro, pasa; un commit sin constancias ni historias no llama al portón
  st.escribir({ [EXENCIONES]: jsonl(exencion(1), firmada(exencion(2), 'advisors_exempt')) });
  st.git('add', '-A');
  assert.strictEqual(preCommit(st, 'freno').code, 0);
  const otro = repo(t);
  otro.escribir({ 'notas.txt': 'y\n' });
  otro.git('add', '-A');
  const sinNada = preCommit(otro, 'freno');
  assert.strictEqual(sinNada.code, 0, sinNada.salida);
  assert.doesNotMatch(sinNada.salida, /tycon-ci-gate:|constancia-sin-cuadro/);
});

/** El pre-commit del arnés sobre un repo de juguete, sólo con el tramo del portón, y el modo fijado en el proceso de node. */
function preCommit(r, modo) {
  const fijar = path.join(r.raiz, `modo-${modo}.js`);
  fs.writeFileSync(fijar, `require(${JSON.stringify(LIB)}).MODO = ${JSON.stringify(modo)};\n`);
  const env = { ...ENV(), TYCON_CHECKS_ONLY: 'scripts/ci/tycon-ci-gate.js', TYCON_CHECKS_CODE_ROOT: RAIZ, NODE_OPTIONS: `--require ${fijar}` };
  // el gancho del arnés público, también en el árbol armado de la noche, donde .githooks/pre-commit-checks es la copia
  // propia del privado (lib/pre-commit-hook.js publicHarnessHook)
  const p = spawnSync('bash', [require('./lib/pre-commit-hook.js').publicHarnessHook(RAIZ)], { cwd: r.dir, encoding: 'utf8', env });
  return { code: p.status, salida: `${p.stdout}${p.stderr}` };
}

test('T17 CI_FirmaQueNoCorresponde: una firma que no es la del archivo, o una vía que no es de una persona, no corresponde', (t) => {
  const ap = { aprobacion: hex('a17'), via: 'click', aprobada_en: FECHA };
  const otraFirma = SRA.conCuadro(exencion(1), { ...ap, firma: 'control-change' });
  const v1 = SRA.verificar({ ruta: EXENCIONES, texto: JSON.stringify(otraFirma) });
  assert.strictEqual(v1.ok, false);
  assert.match(v1.motivo, /la firma «control-change» no es la de este archivo/);
  // la exención de la prueba en vivo no vale con la firma de la de revisores
  const otraExencion = SRA.conCuadro(exencion(2, 'dod_runtime_exempt'), { ...ap, firma: 'advisors_exempt' });
  assert.strictEqual(SRA.verificar({ ruta: EXENCIONES, texto: JSON.stringify(otraExencion) }).ok, false);
  const delegada = SRA.conCuadro(cambio(1), { ...ap, firma: 'control-change', via: 'delegacion' });
  const v2 = SRA.verificar({ ruta: CAMBIOS_TYCON, texto: JSON.stringify(delegada) });
  assert.strictEqual(v2.ok, false);
  assert.match(v2.motivo, /no es una vía de una persona/);
  // con su firma y una vía de una persona, sí
  assert.deepStrictEqual(SRA.verificar({ ruta: EXENCIONES, texto: JSON.stringify(SRA.conCuadro(exencion(3), { ...ap, aprobacion: hex('a17b'), firma: 'advisors_exempt' })) }), { ok: true });

  // en el portón, las dos frenan
  const r = repo(t);
  r.commit({ [EXENCIONES]: jsonl(otraFirma), [CAMBIOS_TYCON]: jsonl(delegada) });
  const res = porton('freno', r);
  assert.deepStrictEqual(delCuadro(res.hallazgos).map((h) => h.archivo).sort(), [CAMBIOS_TYCON, EXENCIONES]);
});

/** El mismo objeto con las claves al revés, en todos los niveles. */
const alReves = (x) => (Array.isArray(x) ? x.map(alReves)
  : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).reverse().map((k) => [k, alReves(x[k])])) : x);

test('T18 CI_HuellaQueNoCalza: un cuadro copiado a otra línea o una línea cambiada no calzan; el .json reformateado sí', (t) => {
  const a = firmada(exencion(1), 'advisors_exempt');
  const copiado = { ...exencion(2), cuadro: a.cuadro };
  const vc = SRA.verificar({ ruta: EXENCIONES, texto: JSON.stringify(copiado) });
  assert.strictEqual(vc.ok, false);
  assert.match(vc.motivo, /la huella del cuadro no es la de esta línea/);
  const cambiada = { ...a, archivo: 'specs/story-otra.md' };
  assert.strictEqual(SRA.verificar({ ruta: EXENCIONES, texto: JSON.stringify(cambiada) }).ok, false);

  const obj = firmada(cambio(5), 'control-change');
  const reformateado = `${JSON.stringify(alReves(obj), null, 4).replace(/\n/g, '\r\n')}\r\n`;
  const carpeta = `.tycon/control-changes/${obj.hash}.json`;
  assert.deepStrictEqual(SRA.verificar({ ruta: carpeta, texto: reformateado }), { ok: true });

  // en el portón: las dos primeras frenan, el .json reformateado pasa
  const r = repo(t);
  r.commit({ [EXENCIONES]: jsonl(copiado, cambiada), [carpeta]: reformateado });
  const res = porton('freno', r);
  const dichos = delCuadro(res.hallazgos);
  assert.deepStrictEqual(dichos.map((h) => [h.archivo, h.linea]), [[EXENCIONES, 1], [EXENCIONES, 2]], JSON.stringify(dichos));
});

test('T19 CI_AprobacionRepetida: una aprobación del historial de la base, o con otra firma en el pedido, no corresponde', (t) => {
  // está en una línea de la base
  const vieja = firmada(exencion(1), 'advisors_exempt');
  const reusar = (linea, firma, de) => SRA.conCuadro(linea, { aprobacion: de.cuadro.aprobacion, firma, via: 'click', aprobada_en: de.cuadro.aprobada_en });
  const r1 = repo(t, { [EXENCIONES]: jsonl(vieja) });
  r1.commit({ [EXENCIONES]: jsonl(vieja, reusar(exencion(2), 'advisors_exempt', vieja)) });
  const d1 = delCuadro(porton('freno', r1).hallazgos);
  assert.deepStrictEqual(d1.map((h) => h.linea), [2], JSON.stringify(d1));
  assert.match(d1[0].mensaje, /esa aprobación ya se usó/);

  // estuvo en la base, en otro archivo del catálogo, y se sacó antes del pedido
  const sacada = firmada(enVivo(1), 'runtime-waiver', 'terminal');
  const r2 = repo(t, { [EN_VIVO]: jsonl(sacada) });
  const base2 = r2.commit({ [EN_VIVO]: '' }, 'saca la línea');
  r2.commit({ [EXENCIONES]: jsonl(reusar(exencion(3), 'advisors_exempt', sacada)) });
  const d2 = delCuadro(porton('freno', r2, base2).hallazgos);
  assert.deepStrictEqual(d2.map((h) => h.archivo), [EXENCIONES], JSON.stringify(d2));
  assert.match(d2[0].mensaje, /esa aprobación ya se usó/);

  // la misma aprobación en dos líneas del pedido con otra firma
  const r3 = repo(t);
  const comun = { aprobacion: hex('a19-3'), via: 'click', aprobada_en: FECHA };
  r3.commit({
    [EXENCIONES]: jsonl(SRA.conCuadro(exencion(4), { ...comun, firma: 'advisors_exempt' })),
    [EN_VIVO]: jsonl(SRA.conCuadro(enVivo(4), { ...comun, firma: 'runtime-waiver' })),
  });
  const d3 = delCuadro(porton('freno', r3).hallazgos);
  assert.deepStrictEqual(d3.map((h) => h.archivo).sort(), [EN_VIVO, EXENCIONES].sort());
  assert.ok(d3.every((h) => /la misma aprobación aparece en otra firma del pedido/.test(h.mensaje)));

  // la exención en vivo y sus tres líneas manuales comparten la aprobación: corresponden
  const r4 = repo(t);
  const enVivoAp = SRA.aprobacionDe(registro('terminal'), 'runtime-waiver');
  const manuales = [1, 2, 3].map((n) => SRA.conCuadro(manual(`AC ${n} imposible de verificar en vivo`, 'runtime-waiver (terminal)'), enVivoAp));
  r4.commit({ [EN_VIVO]: jsonl(SRA.conCuadro(enVivo(5), enVivoAp)), [APROBACIONES]: jsonl(automatica(), ...manuales) });
  const res4 = porton('freno', r4);
  assert.deepStrictEqual(delCuadro(res4.hallazgos), [], JSON.stringify(res4.hallazgos));
  assert.match(nivelDe(res4).detalle, /^4 constancias nuevas/);

  // mover con git una constancia vieja de una carpeta no es nueva; un archivo agregado distinto sí
  const viejo = cambio(6);
  const r5 = repo(t, { [`.tycon/control-changes/${viejo.hash}.json`]: `${JSON.stringify(viejo)}\n` });
  fs.mkdirSync(path.join(r5.dir, '.github', 'control-changes'), { recursive: true });
  r5.git('mv', `.tycon/control-changes/${viejo.hash}.json`, `.github/control-changes/${viejo.hash}.json`);
  r5.commit();
  assert.deepStrictEqual(delCuadro(porton('freno', r5).hallazgos), []);
  assert.strictEqual(nivelDe(porton('freno', r5)), undefined, 'el movimiento no es una constancia nueva');
  r5.commit({ [`.github/control-changes/${hex('otro')}.json`]: `${JSON.stringify(cambio(7))}\n` });
  assert.strictEqual(delCuadro(porton('freno', r5, r5.base).hallazgos).length, 1);

  // el historial se busca en cada archivo del catálogo, sin distinguir mayúsculas, y en ninguno más
  const r6 = repo(t);
  const rutas = [
    `.tycon/control-changes/${hex('x')}.json`, `.GITHUB/Control-Changes/${hex('y')}.JSON`, '.github/control-changes.jsonl',
    '.Tycon/control-changes.jsonl', '.tycon/EXEMPTIONS.jsonl', '.tycon/runtime-waivers.jsonl',
    '.advisors/pipeline-runs/r1/approvals.jsonl', 'app/sub/.advisors/pipeline-runs/r2/approvals.jsonl',
    // el registro del modo de trabajo: del catálogo con el portón del modo en aviso o en freno
    `.tycon/work-mode-choices/${hex('m')}.json`, `.TYCON/Work-Mode-Choices/${hex('n')}.JSON`,
    // fuera del catálogo
    '.tycon/work-mode-choices/sub/m.json', '.tycon/work-mode-choices.jsonl',
    'tasks/pending-approvals.jsonl', 'tasks/pending-approvals/p1.json', 'docs/exemptions.jsonl', '.tycon/control-changes/sub/z.json',
    '.advisors/pipeline-runs/r1/sub/approvals.jsonl', '.tycon/exemptions.jsonl.bak', '.advisors/dod-runtime/approvals.jsonl',
  ];
  // en el índice y no en el disco, sin plegar mayúsculas: así da igual el sistema de archivos
  // la entrada va sólo al que la lee (`hash-object --stdin`): a un git que no lee su entrada y termina antes, escribirle
  // da EPIPE de a ratos (la CI lo vio en pedidos distintos el 26/11)
  const indice = (a, input) => execFileSync('git', ['-c', 'core.ignorecase=false', ...a], { cwd: r6.dir, encoding: 'utf8', env: ENV(), ...(input === undefined ? { stdio: ['ignore', 'pipe', 'pipe'] } : { input }) });
  const blob = indice(['hash-object', '-w', '--stdin'], '{}\n').trim();
  for (const p of rutas) indice(['update-index', '--add', '--cacheinfo', `100644,${blob},${p}`]);
  const halladas = indice(['ls-files', '--', ...gate.RUTAS_DEL_CATALOGO]).split('\n').filter(Boolean).sort();
  // con el portón del modo en aviso: la carpeta del modo es del catálogo, y las dos listas la encuentran igual
  assert.deepStrictEqual(halladas, rutas.filter((p) => SRA.entradaDe(p, { fase: 'aviso' })).sort());
});

test('T20 CI_LineaQueNoEsJson: una línea que no es JSON no corresponde, y se nombra', (t) => {
  const v = SRA.verificar({ ruta: EXENCIONES, texto: '{roto' });
  assert.strictEqual(v.ok, false);
  assert.match(v.motivo, /no es JSON/);
  const r = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  r.commit({ [EXENCIONES]: jsonl(exencion(1), '{roto') });
  const [h] = delCuadro(porton('freno', r).hallazgos);
  assert.ok(h);
  assert.strictEqual(h.linea, 2);
  assert.match(h.mensaje, /la línea 2 \("\{roto"\): no es JSON/);
});

test('T22 CI_BaseIlegibleOSuperficial: sin la base, o con el historial cortado, lo dice', (t) => {
  const NADA = '0'.repeat(40);
  const con = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  con.commit({ 'README.md': 'y\n' });
  const sin = repo(t);
  sin.commit({ 'README.md': 'y\n' });
  for (const modo of ['aviso', 'freno']) {
    const a = porton(modo, con, NADA);
    assert.ok(a.error, 'el portón ya no revisa nada sin la base');
    const dichos = delCuadro(esAviso(modo) ? a.avisos : a.hallazgos);
    assert.strictEqual(dichos.length, 1, `${modo}: ${JSON.stringify(a)}`);
    assert.match(dichos[0].mensaje, /^no se pudo leer la base: las constancias no se miraron/);
    assert.deepStrictEqual(delCuadro(esAviso(modo) ? a.hallazgos : a.avisos), []);
    const b = porton(modo, sin, NADA);
    assert.deepStrictEqual([...delCuadro(b.hallazgos), ...delCuadro(b.avisos)], [], `${modo} sin archivos del catálogo`);
  }
  const cli = consola(con, 'freno', ['--base', NADA]);
  assert.strictEqual(cli.code, 1);
  assert.match(cli.salida, /\[constancia-sin-cuadro\] \.tycon\/exemptions\.jsonl: no se pudo leer la base/);

  // un clon superficial: lo dice sólo si el pedido trae líneas nuevas del catálogo
  const clonar = (r) => {
    const clon = path.join(r.raiz, 'clon');
    execFileSync('git', ['clone', '-q', '--depth', '2', pathToFileURL(r.dir).href, clon], { stdio: 'pipe', env: ENV() });
    assert.strictEqual(execFileSync('git', ['-C', clon, 'rev-parse', '--is-shallow-repository'], { encoding: 'utf8', env: ENV() }).trim(), 'true');
    return { ...r, dir: clon };
  };
  const conLinea = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  const base = conLinea.commit({ 'README.md': 'y\n' }, 'medio');
  conLinea.commit({ [EXENCIONES]: jsonl(exencion(1), firmada(exencion(2), 'advisors_exempt')) });
  const sinLinea = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  const base2 = sinLinea.commit({ 'README.md': 'y\n' }, 'medio');
  sinLinea.commit({ 'README.md': 'z\n' });
  for (const modo of ['aviso', 'freno']) {
    const s = porton(modo, clonar(conLinea), base);
    const dichos = delCuadro(esAviso(modo) ? s.avisos : s.hallazgos);
    assert.strictEqual(dichos.length, 1, `${modo}: ${JSON.stringify(s)}`);
    assert.match(dichos[0].mensaje, /^no se pudo leer la base: las constancias no se miraron: el clon es superficial/);
    assert.strictEqual(nivelDe(s).nivel, gate.NIVELES.NO_MEDIDO);
    fs.rmSync(path.join(conLinea.raiz, 'clon'), { recursive: true, force: true });
    const n = porton(modo, clonar(sinLinea), base2);
    assert.deepStrictEqual([...delCuadro(n.hallazgos), ...delCuadro(n.avisos)], [], `${modo} sin líneas nuevas`);
    fs.rmSync(path.join(sinLinea.raiz, 'clon'), { recursive: true, force: true });
  }
});

test('T23 CI_ComoHoy: las líneas de la base no se miran ni se reescriben; sin archivos del catálogo, lo de siempre', (t) => {
  const viejas = jsonl(exencion(1), exencion(2));
  const carpeta = `.tycon/control-changes/${hex('vieja')}.json`;
  const base = { [EXENCIONES]: viejas, [CAMBIOS_TYCON]: jsonl(cambio(1)), [carpeta]: `${JSON.stringify(cambio(9))}\n`, [APROBACIONES]: jsonl(manual()) };
  const r = repo(t, base);
  r.commit({ 'README.md': 'y\n' });
  const sinCatalogo = repo(t);
  sinCatalogo.commit({ 'README.md': 'y\n' });
  const sinRepo = (j) => { const { repo: _r, base: _b, ...resto } = j; return resto; };
  // con los modos de trabajo apagados y prendidos, sea cual sea el día: prendidos, el portón suma `modo` y nada más
  for (const [modo, prendida] of [['aviso', false], ['freno', false], ['aviso', true], ['freno', true]]) {
    const fechas = llave({ dir: r.raiz, prendida });
    const res = withModes(() => porton(modo, r), prendida);
    assert.deepStrictEqual([...delCuadro(res.hallazgos), ...delCuadro(res.avisos)], []);
    assert.strictEqual(nivelDe(res), undefined, 'un pedido que no trae constancias no suma nada');
    // la salida es la misma que en un repo sin archivos del catálogo
    const j1 = consola(r, modo, ['--base', r.base, '--json'], fechas);
    const j2 = consola(sinCatalogo, modo, ['--base', sinCatalogo.base, '--json'], fechas);
    assert.strictEqual(j1.code, 0, j1.salida);
    assert.deepStrictEqual(sinRepo(j1.j), sinRepo(j2.j));
    assert.deepStrictEqual(Object.keys(j2.j).sort(), ['aprobaciones', 'archivos', 'avisos', 'base', 'exenciones', 'hallazgos', ...(prendida ? ['modo'] : []), 'repo', 'revisadas', 'staged', 'verificacion']);
    // antes del pedido (la base contra sí misma), tampoco
    const antes = consola(r, modo, ['--base', 'HEAD', '--json'], fechas);
    assert.strictEqual(antes.code, 0, antes.salida);
    assert.deepStrictEqual(delCuadro(antes.j.avisos), []);
  }
  // un pedido que suma una línea con su cuadro después de las viejas: sólo se mira la nueva
  r.commit({ [EXENCIONES]: viejas + jsonl(firmada(exencion(3), 'advisors_exempt')) });
  const res = porton('freno', r);
  assert.deepStrictEqual(delCuadro(res.hallazgos), []);
  assert.match(nivelDe(res).detalle, /^1 constancia nueva/);
  // el portón no escribe: ninguna línea vieja cambia
  for (const [rel, txt] of Object.entries(base)) assert.strictEqual(rel === EXENCIONES ? fs.readFileSync(path.join(r.dir, rel), 'utf8').slice(0, viejas.length) : fs.readFileSync(path.join(r.dir, rel), 'utf8'), txt, rel);
  assert.strictEqual(r.git('status', '--porcelain'), '');
});

test('T24 Modo_FijoEnElCodigo: un valor desconocido frena; ninguna variable ni opción lo cambia', (t) => {
  for (const v of ['bloquear', '', undefined, null, 'AVISO', 'freno']) assert.strictEqual(conModo(v, () => SRA.modo()), 'freno', String(v));
  assert.strictEqual(conModo('aviso', () => SRA.modo()), 'aviso');

  const r = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  r.commit({ [EXENCIONES]: jsonl(exencion(1), exencion(2)) });
  assert.strictEqual(delCuadro(porton('bloquear', r).hallazgos).length, 1, 'un valor desconocido cuenta como freno');

  // una variable de ambiente y una opción con el nombre del modo no cambian nada, para ningún lado
  const variables = (m) => ({ MODO: m, MODE: m, TYCON_MODE: m, SIGNED_RECORD_MODE: m, TYCON_SIGNED_RECORD_MODE: m });
  const opciones = (m) => ['--mode', m, `--signed-record-mode=${m}`];
  assert.strictEqual(consola(r, 'freno', ['--base', r.base, ...opciones('aviso')], variables('aviso')).code, 1);
  assert.strictEqual(consola(r, 'aviso', ['--base', r.base, ...opciones('freno')], variables('freno')).code, 0);
  // sin fijarlo, rige el de fábrica, diga lo que diga el ambiente
  const deFabrica = consola(r, null, ['--base', r.base, ...opciones(esAviso(MODO_DE_FABRICA) ? 'freno' : 'aviso')], variables(esAviso(MODO_DE_FABRICA) ? 'freno' : 'aviso'));
  assert.strictEqual(deFabrica.code, esAviso(MODO_DE_FABRICA) ? 0 : 1, deFabrica.salida);

  // la biblioteca no lee el modo de una variable, una opción ni un archivo
  const texto = fs.readFileSync(LIB, 'utf8');
  assert.doesNotMatch(texto, /process\.env/);
  assert.doesNotMatch(texto, /\bargv\b/);
  assert.doesNotMatch(texto, /require\(\s*['"](?:node:)?fs['"]\s*\)/);
  // el modo cambia con un commit y su constancia: la revisión pide la firma del dueño en cada cambio de la biblioteca
  const inventario = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const reglas = inventario.controls.find((c) => c.name === 'base-controls').rules;
  assert.ok(reglas.some((x) => x && x.path === 'scripts/lib/signed-record-approval.js' && x.sign_on_change === true));
});

test('T25 Guias_DicenLaRegla: las dos guías nombran el cuadro, la regla, los modos, qué se mira y lo que no protege', () => {
  const pide = ['cuadro', 'constancia-sin-cuadro', '`aviso`', '`freno`', 'MODO', 'Lo que no protege',
    '.tycon/exemptions.jsonl', '.tycon/runtime-waivers.jsonl', 'approvals.jsonl', 'control-changes',
    'delegación', 'refresh-after-main', 'huella', 'aprobada_en'];
  for (const guia of ['guides/owner-signatures.md', 'guides/ci-gate.md']) {
    const texto = fs.readFileSync(path.join(RAIZ, guia), 'utf8');
    for (const s of pide) assert.ok(texto.includes(s), `${guia} no nombra ${s}`);
  }
});

test('T26 CI_MergeCerradoAMano: en el commit de un merge, lo que trae el otro padre no cuenta como nuevo', (t) => {
  const r = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  r.git('checkout', '-q', '-b', 'rama');
  const propia = firmada(exencion(3), 'advisors_exempt');
  r.commit({ [EXENCIONES]: jsonl(exencion(1), propia) }, 'la rama firma');
  r.git('checkout', '-q', 'main');
  // main trae una línea sin cuadro (de cuando la regla avisaba), una constancia de carpeta y otra en un .jsonl nuevo
  const carpeta = `.github/control-changes/${hex('de-main')}.json`;
  r.commit({ [EXENCIONES]: jsonl(exencion(1), exencion(2)), [carpeta]: `${JSON.stringify(cambio(8))}\n`, [CAMBIOS_TYCON]: jsonl(cambio(9)) }, 'main');
  r.git('checkout', '-q', 'rama');
  // el merge choca en el archivo de las exenciones y se cierra a mano, con las dos líneas
  assert.throws(() => r.git('merge', '-q', '--no-edit', 'main'), 'el merge tiene que chocar');
  r.escribir({ [EXENCIONES]: jsonl(exencion(1), exencion(2), propia) });
  r.git('add', '-A');
  const enMerge = (modo) => conModo(modo, () => gate.revisar({ repo: r.dir, staged: true, hoy: '2026-11-25' }));
  const freno = enMerge('freno');
  assert.deepStrictEqual(delCuadro(freno.hallazgos), [], 'lo que trajo main no es del commit');
  assert.deepStrictEqual(delCuadro(freno.avisos), []);
  const pf = preCommit(r, 'freno');
  assert.strictEqual(pf.code, 0, pf.salida);
  assert.doesNotMatch(pf.salida, /constancia-sin-cuadro/);

  // lo que se escribe a mano al cerrar el merge sí es nuevo: la línea, y la constancia de main cambiada en la resolución
  const cambiada = { ...cambio(8), by: 'otra persona' };
  r.escribir({ [EXENCIONES]: jsonl(exencion(1), exencion(2), propia, exencion(4)), [carpeta]: `${JSON.stringify(cambiada)}\n` });
  r.git('add', '-A');
  const conMano = enMerge('freno');
  assert.deepStrictEqual(delCuadro(conMano.hallazgos).map((h) => `${h.archivo}:${h.linea || ''}`).sort(), [`${carpeta}:`, `${EXENCIONES}:4`]);
  assert.strictEqual(preCommit(r, 'freno').code, 1);

  // fuera de un merge, todo lo que el índice agrega contra HEAD sigue contando, como antes
  const sin = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  sin.escribir({ [EXENCIONES]: jsonl(exencion(1), exencion(2)) });
  sin.git('add', '-A');
  assert.strictEqual(delCuadro(conModo('freno', () => gate.revisar({ repo: sin.dir, staged: true, hoy: '2026-11-25' })).hallazgos).length, 1);
});

/**
 * `run-base-controls.sh approve` con una ventana de prueba al lado: una copia de scripts/ y de las bibliotecas de la skill
 * donde lib/owner-window.js contesta el click de la persona con su registro, como la de verdad (y mira antes, como ella,
 * si la firma no escribiría nada).
 */
function ventanaDePrueba(t) {
  const v = fs.mkdtempSync(path.join(os.tmpdir(), 'cuadro-ventana-'));
  t.after(() => fs.rmSync(v, { recursive: true, force: true }));
  for (const rel of ['scripts/ci', 'scripts/lib', 'scripts/setup', 'skills/tycon-pipeline/scripts/lib']) {
    fs.mkdirSync(path.dirname(path.join(v, rel)), { recursive: true });
    fs.cpSync(path.join(RAIZ, rel), path.join(v, rel), { recursive: true });
  }
  fs.writeFileSync(path.join(v, 'scripts', 'lib', 'owner-window.js'), `module.exports = { exigir: (o) => {
  const a = o.antes && o.antes(); if (a) return a;
  const c = require('crypto'); const ts = '2026-11-25T12:00:05.000Z';
  return { codigo: 0, via: 'click', registro: { aprobacion: c.createHash('sha256').update(c.randomBytes(16).toString('hex')).digest('hex'), aprobada_en: 'sesion-del-dueno', ts } };
} };\n`);
  return (r, args) => spawnSync('bash', [path.join(v, 'scripts', 'ci', 'run-base-controls.sh'), 'approve', '--root', r.dir, ...args], { encoding: 'utf8', env: ENV() });
}
const hashDe = (entries) => crypto.createHash('sha256').update(entries.map((e) => `${e.path}\t${e.blob}\n`).sort().join('')).digest('hex');

test('T27 Approve_ReescribeLaConstanciaSinCuadro: firmar de nuevo pone el cuadro en la constancia del pedido, sin sumar otra', (t) => {
  const aprobar = ventanaDePrueba(t);
  for (const destino of ['.tycon/control-changes.jsonl', '.tycon/control-changes/']) {
    const r = repo(t, { 'scripts/ci/toy.json': '{"modo":"block"}\n', [CAMBIOS_TYCON]: jsonl(cambio(1), cambio(2)) });
    r.git('checkout', '-q', '-b', 'pedido');
    r.commit({ 'scripts/ci/toy.json': '{"modo":"warn"}\n' }, 'afloja');
    const entries = [{ path: 'scripts/ci/toy.json', blob: r.git('rev-parse', 'HEAD:scripts/ci/toy.json').trim() }];
    const hash = hashDe(entries);
    // la constancia del pedido, escrita sin cuadro (por delegación, o con una firma que todavía no registraba el cuadro)
    const sinCuadro = { hash, rules: entries, at: '2026-11-25', by: 'dueño' };
    const enCarpeta = destino.endsWith('/');
    const rel = enCarpeta ? `${destino}${hash}.json` : destino;
    r.commit(enCarpeta ? { [rel]: `${JSON.stringify(sinCuadro)}\n` } : { [rel]: jsonl(cambio(1), sinCuadro, cambio(2)) }, 'constancia sin cuadro');
    assert.strictEqual(delCuadro(porton('freno', r).hallazgos).length, 1, `${destino}: sin cuadro, frena`);

    if (enCarpeta) {
      // con la huella de esa constancia anotada en la máquina, la firma de antes contestaba «ya trae esta misma firma»
      const huellas = require(path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'control-change-prints.js'));
      const stateDir = require(path.join(RAIZ, 'scripts', 'setup', 'harness', 'tycon-home.js')).stateDir(CASA);
      huellas.anotar({ stateDir, repo: r.dir, archivo: rel, texto: fs.readFileSync(path.join(r.dir, rel), 'utf8') });
    }
    const p = aprobar(r, ['--base', 'main', '--entries', JSON.stringify(entries), '--out', destino]);
    assert.strictEqual(p.status, 0, `${destino}: ${p.stdout}${p.stderr}`);
    assert.match(`${p.stdout}${p.stderr}`, /reescrita con el cuadro del dueño/);
    const texto = fs.readFileSync(path.join(r.dir, rel), 'utf8');
    const conHash = renglonesDe(texto).filter((l) => JSON.parse(l).hash === hash);
    assert.strictEqual(conHash.length, 1, `${destino}: una sola constancia para ese cambio\n${texto}`);
    assert.ok(JSON.parse(conHash[0]).cuadro, `${destino}: con su cuadro`);
    if (!enCarpeta) {
      // en su lugar, y las demás líneas tal cual
      const ls = renglonesDe(texto);
      assert.deepStrictEqual([ls[0], ls[2]], [JSON.stringify(cambio(1)), JSON.stringify(cambio(2))]);
      assert.strictEqual(JSON.parse(ls[1]).hash, hash);
    }
    r.commit(null, 'con el cuadro');
    if (enCarpeta) {
      // ya con su cuadro y su huella en la máquina, firmar otra vez se niega como siempre, sin tocar el archivo
      const otra = aprobar(r, ['--base', 'main', '--entries', JSON.stringify(entries), '--out', destino]);
      assert.strictEqual(otra.status, 1, `${otra.stdout}${otra.stderr}`);
      assert.match(`${otra.stdout}${otra.stderr}`, /ya trae esta misma firma: no hace falta firmar de nuevo/);
      assert.strictEqual(fs.readFileSync(path.join(r.dir, rel), 'utf8'), texto);
    }
    const freno = porton('freno', r);
    assert.deepStrictEqual(delCuadro(freno.hallazgos), [], `${destino}: con el cuadro, pasa`);
  }

  // una constancia sin cuadro que ya está en la base no se toca: la regla no la mira, y cambiarla pediría otra firma
  const b = repo(t, { 'scripts/ci/toy.json': '{"modo":"block"}\n' });
  const entriesB = [{ path: 'scripts/ci/toy.json', blob: b.git('rev-parse', 'HEAD:scripts/ci/toy.json').trim() }];
  const enLaBase = jsonl({ hash: hashDe(entriesB), rules: entriesB, at: '2026-11-20', by: 'dueño' });
  const baseB = b.commit({ [CAMBIOS_TYCON]: enLaBase }, 'la base');
  b.git('checkout', '-q', '-b', 'pedido');
  const pb = aprobar(b, ['--base', baseB, '--entries', JSON.stringify(entriesB), '--out', CAMBIOS_TYCON]);
  assert.strictEqual(pb.status, 0, `${pb.stdout}${pb.stderr}`);
  assert.doesNotMatch(`${pb.stdout}${pb.stderr}`, /reescrita/);
  assert.ok(fs.readFileSync(path.join(b.dir, CAMBIOS_TYCON), 'utf8').startsWith(enLaBase), 'la línea de la base queda como estaba');
});
const renglonesDe = (texto) => String(texto).split('\n').filter((l) => l.trim());

const RBC = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh');
// un control de juguete con la forma de la regla del cuadro: frena una línea nueva sin `cuadro` si su biblioteca está en freno
const TOY_CUADRO = `const { execFileSync } = require('child_process');
const lib = require('../lib/toy-cuadro-lib.js');
const f = '.tycon/control-changes.jsonl';
const g = (a) => { try { return execFileSync('git', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); } catch (_) { return ''; } };
const antes = new Set(g(['show', 'HEAD:' + f]).split('\\n'));
const malas = g(['show', ':' + f]).split('\\n').filter((l) => l.trim() && !antes.has(l) && !l.includes('"cuadro"'));
if (malas.length) console.log('toy-cuadro: ' + malas.length + ' constancia(s) sin cuadro');
process.exit(malas.length && lib.MODO === 'freno' ? 1 : 0);
`;
function repoConRevision(t) {
  const inventario = {
    hook: '.githooks/pre-commit-checks',
    passes: [
      { name: 'pre-commit', mode: 'index', cmd: ['bash', '.githooks/pre-commit-checks'] },
      { name: 'cuadro', mode: 'index', cmd: ['node', 'scripts/ci/toy-cuadro.js'], not_covered_by_approval: true },
    ],
    controls: [
      { name: 'cuadro', script: 'scripts/ci/toy-cuadro.js', rules: [] },
      { name: 'base-controls', script: 'scripts/ci/run-base-controls.sh', rules: ['scripts/ci/controls-from-base.json'] },
    ],
    content: [],
    workflows: [],
    approvals: '.tycon/control-changes.jsonl',
  };
  const r = repo(t, {
    '.githooks/pre-commit-checks': '#!/usr/bin/env bash\nexit 0\n',
    'scripts/ci/toy-cuadro.js': TOY_CUADRO,
    'scripts/lib/toy-cuadro-lib.js': "module.exports = { MODO: 'freno' };\n",
    'scripts/ci/controls-from-base.json': `${JSON.stringify(inventario, null, 2)}\n`,
    'scripts/ci/run-base-controls.sh': fs.readFileSync(RBC, 'utf8'),
    [CAMBIOS_TYCON]: '',
  });
  r.git('checkout', '-q', '-b', 'pedido');
  return r;
}
const revision = (r, env = {}) => {
  const p = spawnSync('bash', [RBC, 'run', '--root', r.dir, '--base', 'main', '--range', 'main...pedido'], { encoding: 'utf8', env: { ...ENV(), ...env } });
  return { code: p.status, salida: `${p.stdout}${p.stderr}` };
};

test('T28 Revision_LaReglaDelCuadroCorreConLaBase: una constancia no tapa el rojo de la pasada que mira las constancias', (t) => {
  // el pedido afloja la biblioteca del cuadro y trae, escrita a mano, la constancia de ese mismo cambio: con el código
  // del pedido pasa, y la constancia cuadra con su hash. La pasada de la base la frena, y ninguna constancia lo tapa
  const r = repoConRevision(t);
  r.commit({ 'scripts/lib/toy-cuadro-lib.js': "module.exports = { MODO: 'aviso' };\n" }, 'afloja');
  const entries = [{ path: 'scripts/lib/toy-cuadro-lib.js', blob: r.git('rev-parse', 'HEAD:scripts/lib/toy-cuadro-lib.js').trim() }];
  r.commit({ [CAMBIOS_TYCON]: jsonl({ hash: hashDe(entries), rules: entries, at: '2026-11-25', by: 'dueño' }) }, 'constancia a mano');
  const mano = revision(r);
  assert.strictEqual(mano.code, 1, mano.salida);
  assert.match(mano.salida, /cuadro — rojo \(base/);
  assert.match(mano.salida, /ninguna constancia la tapa/);

  // la misma constancia con su cuadro: la pasada de la base pasa, y la regla no traba el pedido
  const s = repoConRevision(t);
  s.commit({ 'scripts/lib/toy-cuadro-lib.js': "module.exports = { MODO: 'aviso' };\n" }, 'afloja');
  const entriesS = [{ path: 'scripts/lib/toy-cuadro-lib.js', blob: s.git('rev-parse', 'HEAD:scripts/lib/toy-cuadro-lib.js').trim() }];
  s.commit({ [CAMBIOS_TYCON]: jsonl({ hash: hashDe(entriesS), rules: entriesS, at: '2026-11-25', by: 'dueño', cuadro: { via: 'click' } }) }, 'constancia firmada');
  const firmada2 = revision(s);
  assert.strictEqual(firmada2.code, 0, firmada2.salida);
  assert.match(firmada2.salida, /✅ base-controls: cuadro \(base/);
  assert.doesNotMatch(firmada2.salida, /ninguna constancia la tapa/);

  // el inventario del arnés corre la regla así: una pasada propia, con el portón sólo en las constancias
  const inv = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const pasada = inv.passes.find((p) => p.not_covered_by_approval === true);
  assert.ok(pasada, 'una pasada que ninguna constancia tapa');
  assert.strictEqual(pasada.mode, 'index');
  assert.deepStrictEqual(pasada.cmd, ['node', 'scripts/ci/tycon-ci-gate.js', '--staged', '--only-signed-records']);
});

/** Un registro del modo de verdad, en un repo de borrador: `[ruta, texto]`. El de un click, o el de un proceso sin persona. */
function registroDelModo({ sinPersona = false } = {}) {
  const casa = tmp('cuadro-modo-casa-');
  const { dir, rama } = repoDePrueba();
  if (sinPersona) assert.strictEqual(WMC.record({ live: true, casa, repo: dir, sesion: null, cambio: rama, tanda: null, presencia: { causa: 'proceso' } }).ok, true);
  else elegir({ casa, dir, tree: null, nombre: 'Mejora' });
  const [nombre] = fs.readdirSync(path.join(dir, MODOS)).filter((f) => f.endsWith('.json'));
  return [`${MODOS}/${nombre}`, fs.readFileSync(path.join(dir, MODOS, nombre), 'utf8')];
}

test('T31 Revision_BorrarOCambiarUnRegistroDelModo_FrenaAunqueElPedidoTraigaSoloCodigo', (t) => {
  const click = registroDelModo();
  const proceso = registroDelModo({ sinPersona: true });
  // la base trae sólo la pasada de las constancias del inventario de verdad, y su guion llama al portón de este árbol: con el
  // arnés entero en el repo de juguete, armar la lista de reglas tarda minutos
  const inv = JSON.parse(fs.readFileSync(path.join(RAIZ, 'scripts', 'ci', 'controls-from-base.json'), 'utf8'));
  const r = repo(t, { 'src/a.js': 'module.exports = 1;\n' });
  const viejo = r.base;
  r.commit({
    '.githooks/pre-commit-checks': '#!/usr/bin/env bash\nexit 0\n',
    'scripts/ci/tycon-ci-gate.js': "const p = require('child_process').spawnSync(process.execPath, [process.env.REAL_GATE].concat(process.argv.slice(2)), { stdio: 'inherit' });\nprocess.exit(p.status === null ? 2 : p.status);\n",
    'scripts/lib/signed-record-approval.js': '// la pasada sólo pide que esté\n',
    'scripts/ci/run-base-controls.sh': fs.readFileSync(RBC, 'utf8'),
    'scripts/ci/controls-from-base.json': `${JSON.stringify({ hook: '.githooks/pre-commit-checks', passes: inv.passes.filter((p) => p.name === 'signed-records'),
      controls: [{ name: 'ci-gate', script: 'scripts/ci/tycon-ci-gate.js', rules: [] }], content: [], workflows: [], approvals: CAMBIOS_TYCON })}\n`,
    [CAMBIOS_TYCON]: '', [proceso[0]]: proceso[1],
  }, 'main con el registro de un proceso');
  r.git('update-ref', 'refs/remotes/origin/main', 'main');
  const trabajo = r.commit({ 'src/a.js': 'module.exports = 2;\n', [click[0]]: click[1] }, 'un trabajo, con el modo que eligió una persona');
  const revisar = (prendida = true) => revision(r, { REAL_GATE: GATE, ...llave({ dir: r.raiz, prendida }) });
  const rama = (desde) => r.git('checkout', '-q', '-B', 'pedido', desde);
  const frena = (que, [ruta], frase) => {
    const p = revisar();
    assert.strictEqual(p.code, 1, `${que}: ${p.salida}`);
    assert.match(p.salida, /signed-records — rojo \(base/, que);
    assert.match(p.salida, /ninguna constancia la tapa/, que);
    assert.ok(p.salida.includes(`[modo-registro-cambiado] ${ruta}`), `${que}: ${p.salida}`);
    assert.match(p.salida, frase, que);
    // el comando que da para seguir, tal como lo copiaría una persona
    const [, comando] = p.salida.match(/corré `git (checkout origin\/main -- \S+)`/) || [];
    assert.strictEqual(comando, `checkout origin/main -- ${ruta}`, `${que}: ${p.salida}`);
    return comando.split(' ');
  };
  const pasa = (que, p) => assert.strictEqual(p.code, 0, `${que}: ${p.salida}`);
  // revertir un trabajo saca también su registro: frena y dice cómo seguir; con el registro repuesto, pasa
  rama('main');
  r.git('revert', '--no-edit', trabajo);
  // la base del pedido tiene el registro y origin/main todavía no: en la cola, o contra otra rama. También frena
  const enLaCola = revisar();
  assert.strictEqual(enLaCola.code, 1, enLaCola.salida);
  assert.ok(enLaCola.salida.includes(`[modo-registro-cambiado] ${click[0]}`), enLaCola.salida);
  r.git('update-ref', 'refs/remotes/origin/main', 'main');
  const comando = frena('la reversión sin el registro', click, /no se borra, tampoco al revertir un pedido/);
  pasa('con los modos apagados la carpeta no se mira', revisar(false));
  r.git(...comando);
  r.commit(null, 'repone el registro');
  assert.strictEqual(fs.readFileSync(path.join(r.dir, 'src', 'a.js'), 'utf8'), 'module.exports = 1;\n', 'el código queda revertido');
  pasa('la reversión con el registro repuesto', revisar());
  // cambiarlo también frena, aunque sea el de un proceso
  rama('main');
  r.commit({ 'src/a.js': 'module.exports = 3;\n', [proceso[0]]: proceso[1].replace('"version":1', '"version": 1') });
  frena('cambiar el de un proceso', proceso, /se suma, nunca se reescribe/);
  // una rama de antes de que entraran a main no los borra, y la que saca uno suyo que no está en main tampoco
  const [, suyo] = registroDelModo();
  const propia = `${MODOS}/${hex(suyo).slice(0, 16)}.json`;
  rama(viejo);
  r.commit({ [propia]: suyo });
  r.commit({ [propia]: null, 'src/b.js': 'module.exports = 1;\n' });
  pasa('una rama atrasada', revisar());
});

test('T29 Porton_SoloLasConstancias: --only-signed-records mira sólo la regla del cuadro, y sale según el modo', (t) => {
  const r = repo(t, { [EXENCIONES]: jsonl(exencion(1)), 'specs/story-9.1-algo.md': '---\nstory: 9.1\nstatus: in-progress\n---\n# x\n' });
  // una historia que pasa a done sin evidencia: el portón entero la frena; la pasada de las constancias no la mira
  r.escribir({ [EXENCIONES]: jsonl(exencion(1), exencion(2)), 'specs/story-9.1-algo.md': '---\nstory: 9.1\nstatus: done\n---\n# x\n' });
  r.git('add', '-A');
  const f = consola(r, 'freno', ['--staged', '--only-signed-records']);
  assert.strictEqual(f.code, 1, f.salida);
  assert.match(f.salida, /\[constancia-sin-cuadro\] \.tycon\/exemptions\.jsonl: la línea 2/);
  assert.doesNotMatch(f.salida, /sin-evidencia-de-cierre/);
  const a = consola(r, 'aviso', ['--staged', '--only-signed-records']);
  assert.strictEqual(a.code, 0, a.salida);
  assert.match(a.salida, /AVISO — constancias nuevas que no corresponden a un cuadro del dueño/);
  const j = consola(r, 'freno', ['--staged', '--only-signed-records', '--json']);
  assert.deepStrictEqual(j.j.hallazgos.map((h) => h.regla), [gate.REGLA_DEL_CUADRO]);
  // sin constancias nuevas, verde
  r.escribir({ [EXENCIONES]: jsonl(exencion(1)) });
  r.git('add', '-A');
  const v = consola(r, 'freno', ['--staged', '--only-signed-records']);
  assert.strictEqual(v.code, 0, v.salida);
});

test('T30 Modo_DeFabricaEsFreno: la regla frena tal como viene, sin que nada la fije', (t) => {
  assert.strictEqual(MODO_DE_FABRICA, 'freno');
  assert.match(fs.readFileSync(LIB, 'utf8'), /^const MODO = 'freno';$/m);
  // por la consola, sin fijar el modo: una constancia nueva sin cuadro frena
  const r = repo(t, { [EXENCIONES]: jsonl(exencion(1)) });
  r.commit({ [EXENCIONES]: jsonl(exencion(1), exencion(2)) });
  const c = consola(r, null, ['--base', r.base]);
  assert.strictEqual(c.code, 1, c.salida);
  assert.match(c.salida, /\[constancia-sin-cuadro\] \.tycon\/exemptions\.jsonl: la línea 2/);
  assert.doesNotMatch(c.salida, /Hoy avisa/);
  // las guías ya no dicen que arranca en aviso
  for (const guia of ['guides/ci-gate.md', 'guides/owner-signatures.md']) {
    const texto = fs.readFileSync(path.join(RAIZ, guia), 'utf8');
    assert.doesNotMatch(texto, /Arranca en `aviso`|mientras el modo es `aviso`/, guia);
  }
});
