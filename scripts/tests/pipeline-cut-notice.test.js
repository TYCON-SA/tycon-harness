'use strict';
/**
 * pipeline-cut-notice.test.js — el aviso a la sesión nueva que arranca después de un corte de sesión del pipeline:
 * qué adoptar, qué releer y las condiciones y órdenes del dueño; cuándo un registro ya no vale; y cuándo calla.
 *
 * stable-data: los registros y marcadores llevan horas relativas al momento de la prueba (vigente, 25 h atrás).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const HOOK = path.join(__dirname, '..', 'hooks', 'pipeline-cut-notice.js');
const VIEJA = 'sess-vieja-1';
const hace = (min) => new Date(Date.now() - min * 60000).toISOString();

function casa(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'cut-notice-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const estado = path.join(home, '.claude', '.tycon-pipeline');
  fs.mkdirSync(path.join(estado, 'active'), { recursive: true });
  fs.mkdirSync(path.join(estado, 'cuts'), { recursive: true });
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(repo, 'sub'), { recursive: true });
  return { home, estado, repo };
}
/** Un corte de la sesión `sid` en `repo`, con su marcador vivo (salvo `sinMarcador`). */
function corte(c, { sid = VIEJA, story = '9.1', paso = 'approve-plan', at = hace(5), marcador = {}, sinMarcador = false, cwd = c.repo } = {}) {
  const reg = { story, storyPath: path.join(cwd, 'specs', `story-${story}.md`), paso, sesion: sid, cwd, startedAt: hace(90), at };
  fs.writeFileSync(path.join(c.estado, 'cuts', `${sid}.json`), JSON.stringify(reg));
  if (!sinMarcador) {
    fs.writeFileSync(path.join(c.estado, 'active', `${sid}.json`), JSON.stringify({ sessionId: sid, storyId: story, repoPath: cwd,
      stepScheme: 2, stepsCompleted: ['start', 'validate-story', 'plan'], stepsPending: [paso], cut: { paso, at },
      requestConditions: { texto: 'no abras pedidos', at: hace(100) },
      ownerOrders: [{ texto: 'no toques el instalador', paso: 'plan', at: hace(80) }, { texto: 'pruebas sólo de lo tocado', paso: 'plan', at: hace(70) }],
      ...marcador }));
  }
  return reg;
}
function correr(c, evento, env = {}) {
  return spawnSync(process.execPath, [HOOK], { input: typeof evento === 'string' ? evento : JSON.stringify(evento), encoding: 'utf8', timeout: 30000,
    env: { ...process.env, HOME: c.home, USERPROFILE: c.home, TYCON_PIPELINE_CUT_NOTICE: '', TYCON_EVAL_SANDBOX: '', ...env } });
}
const ev = (c, { sid = 'sess-nueva', source = 'startup', cwd = c.repo } = {}) => ({ session_id: sid, cwd, source, hook_event_name: 'SessionStart' });

// T11 SesionNueva_RecibeElAviso
// 🔴 Falla con: la sesión nueva no sabe qué ejecución adoptar ni qué releer, o recibe un aviso de una carpeta de abajo.
test('T11 SesionNueva_RecibeElAviso @story-7.57 @ac-11 @ac-17', (t) => {
  const c = casa(t);
  corte(c);
  for (const [source, cwd] of [['startup', c.repo], ['clear', c.repo], ['startup', path.join(c.repo, 'sub')], ['clear', path.join(c.repo, 'sub')]]) {
    const r = correr(c, ev(c, { source, cwd }));
    assert.strictEqual(r.status, 0, r.stderr);
    const o = r.stdout;
    assert.match(o, /^<system-reminder>/, `${source} ${cwd}`);
    assert.match(o, /9\.1/);
    assert.match(o, /Aprobar el plan/);
    assert.ok(o.includes(`marker.js adopt-session ${VIEJA}`), o);
    assert.match(o, /SKILL\.md/);
    assert.match(o, /steps[\\/]step-04-approve-plan\.md/);
    assert.match(o, /no abras pedidos/);
    assert.ok(o.indexOf('no toques el instalador') < o.indexOf('pruebas sólo de lo tocado'), 'las órdenes en orden');
    // cada orden con el paso en que llegó (criterio 17)
    assert.match(o, /1\) \[en «[^»]+»\] no toques el instalador/, o);
  }
  // una sesión en la carpeta de arriba no recibe nada
  const arriba = correr(c, ev(c, { cwd: c.home }));
  assert.strictEqual(arriba.status, 0);
  assert.strictEqual(arriba.stdout, '');
  // en «Hallazgos», el paso 9
  const c2 = casa(t);
  corte(c2, { paso: 'findings' });
  assert.match(correr(c2, ev(c2)).stdout, /steps[\\/]step-09-findings\.md/);
});

// T13 RegistroNoVigente_CallaYVariosElMasNuevo
// 🔴 Falla con: un registro que ya no vale avisa, o el corte se invalida solo, o con dos registros avisa el viejo.
test('T13 RegistroNoVigente_CallaYVariosElMasNuevo @story-7.57 @ac-13', (t) => {
  const casos = [
    { nombre: 'sin marcador viejo', opts: { sinMarcador: true } },
    { nombre: 'la sesión vieja completó un paso', opts: { marcador: { stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement'] } } },
    { nombre: 'paso completado después del corte', opts: { marcador: { stepTimings: { plan: { completedAt: new Date(Date.now() + 1000).toISOString() } } } } },
    { nombre: 'archivo editado después del corte', opts: { marcador: { fileEvents: [{ path: '/x.js', ts: new Date(Date.now() + 1000).toISOString() }] } } },
    { nombre: 'de 25 h', opts: { at: hace(25 * 60) } },
  ];
  for (const k of casos) {
    const c = casa(t);
    const at = k.opts.at || hace(5);
    corte(c, { ...k.opts, at, marcador: { ...(k.opts.marcador || {}), cut: { paso: 'approve-plan', at } } });
    if (k.nombre === 'de 25 h') { /* el marcador lo trae igual */ }
    const r = correr(c, ev(c));
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(r.stdout, '', `${k.nombre}: calla`);
    assert.ok(!fs.existsSync(path.join(c.estado, 'cuts', `${VIEJA}.json`)), `${k.nombre}: borra el registro`);
  }
  // cut + next en la sesión vieja (escriben el marcador: lastTouch, el arranque del paso) no lo invalidan
  const c = casa(t);
  const at = hace(5);
  corte(c, { at, marcador: { lastTouch: new Date().toISOString(), stepTimings: { 'approve-plan': { startedAt: new Date().toISOString() } } } });
  assert.match(correr(c, ev(c)).stdout, /adopt-session/);
  // dos vigentes: el más nuevo, y la línea del otro
  const d = casa(t);
  corte(d, { sid: 'sess-a', story: '9.1', at: hace(30) });
  corte(d, { sid: 'sess-b', story: '9.2', at: hace(3) });
  const o = correr(d, ev(d)).stdout;
  assert.ok(o.includes('adopt-session sess-b'), o);
  assert.ok(!o.includes('adopt-session sess-a'), o);
  assert.match(o, /1 corte más/);
  assert.match(o, /9\.1/);
});

// T15 SinRegistroOApagado_Calla
// 🔴 Falla con: el gancho habla sin un corte, al retomar o compactar, sin id o apagado; o un error suyo frena.
test('T15 SinRegistroOApagado_Calla @story-7.57 @ac-15', (t) => {
  const vacia = casa(t);
  for (const [nombre, c, e, env] of [
    ['sin registro', vacia, ev(vacia), {}],
  ]) {
    const r = correr(c, e, env);
    assert.deepStrictEqual([r.status, r.stdout], [0, ''], nombre);
  }
  const c = casa(t);
  corte(c);
  for (const [nombre, e, env] of [
    ['resume', ev(c, { source: 'resume' }), {}],
    ['compact', ev(c, { source: 'compact' }), {}],
    ['sin session_id', { cwd: c.repo, source: 'startup' }, {}],
    ['entrada rota', '{roto', {}],
    ['apagado', ev(c), { TYCON_PIPELINE_CUT_NOTICE: '0' }],
  ]) {
    const r = correr(c, e, env);
    assert.deepStrictEqual([r.status, r.stdout], [0, ''], nombre);
  }
  assert.ok(fs.existsSync(path.join(c.estado, 'cuts', `${VIEJA}.json`)), 'callar no borra un registro vigente');
  // un error propio: la carpeta de cortes que no es carpeta
  const x = casa(t);
  fs.rmSync(path.join(x.estado, 'cuts'), { recursive: true });
  fs.writeFileSync(path.join(x.estado, 'cuts'), 'no es una carpeta');
  const r = correr(x, ev(x));
  assert.deepStrictEqual([r.status, r.stdout], [0, '']);
  assert.strictEqual(r.stderr.trim().split('\n').length, 1, r.stderr);
  assert.match(r.stderr, /pipeline-cut-notice/);
});
