'use strict';
// check-branch-rules.test.js — la regla de la rama principal del repo del arnés comparada con lo declarado (historia 10.9,
// R2.6): verde con todo (o más), rojo nombrando lo que falta, «no medido» si no se lee, y callado sin nada que mirar. La
// lectura de GitHub, con un `gh` de mentira; la comparación diaria del aviso de arranque, con una carpeta de estado.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const CBR = require(path.join(ROOT, 'scripts', 'ci', 'check-branch-rules.js'));
const GHR = require(path.join(ROOT, 'integrations', 'github', 'scripts', 'branch-rules.js'));
const SPN = require(path.join(ROOT, 'scripts', 'hooks', 'stuck-pr-notice.js'));

const PUBLICO = { platform: 'github', org: 'acme', repo: 'harness' };
const TODO = { branch: 'main', requiredChecks: ['public-ci'], codeScanningTools: ['CodeQL'], mergeQueue: true };
const leida = (v) => async () => ({ ok: true, value: { ...TODO, ...v } });
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));

test('T6 BranchRules_AllDeclared_Green — exige todo lo declarado, o más: sale 0 @story-10.9 @ac-8', async () => {
  let pedido;
  const run = async (op, args, repo) => { pedido = { op, args, repo }; return { ok: true, value: TODO }; };
  let r = await CBR.main([], { run, publico: PUBLICO });
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(pedido, { op: 'branch-rules.read', args: { checks: true, branch: 'main' }, repo: PUBLICO });
  r = await CBR.main(['--json'], { run: leida({ requiredChecks: ['public-ci', 'otro'], codeScanningTools: ['CodeQL', 'Otra'] }), publico: PUBLICO });
  assert.strictEqual(r.code, 0);
  assert.strictEqual(JSON.parse(r.out).resultado, 'verde');
});

test('T7 BranchRules_MissingCheck_RedNamesIt — sin el control, sin la herramienta o sin la cola: sale 1 y lo nombra @story-10.9 @ac-8', async () => {
  for (const [falta, nombre] of [[{ requiredChecks: [] }, /el control requerido «public-ci»/], [{ codeScanningTools: [] }, /la herramienta de análisis «CodeQL»/], [{ mergeQueue: false }, /la cola de merge/]]) {
    const r = await CBR.main([], { run: leida(falta), publico: PUBLICO });
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, nombre);
    assert.match(r.out, /^🔴 la regla de main de acme\/harness dejó de exigir .*Cambiar la regla de la rama es del dueño/);
  }
});

test('T8 BranchRules_Unreadable_NotMeasured — la lectura falla: 3 con el motivo; otra plataforma: calla; sin lista: no medido @story-10.9 @ac-8 @ac-10', async () => {
  const r = await CBR.main([], { run: async () => ({ ok: false, reason: 'sin_credencial', detail: 'gh no tiene sesión' }), publico: PUBLICO });
  assert.strictEqual(r.code, 3, r.out);
  assert.match(r.out, /^reglas de la rama: no medido en acme\/harness \(gh no tiene sesión\)/);
  // la plataforma contesta algo sin la forma: tampoco es verde
  const forma = await CBR.main([], { run: async () => ({ ok: true, value: { branch: 'main', approval: null } }), publico: PUBLICO });
  assert.strictEqual(forma.code, 3, forma.out);
  // una plataforma que no dice los controles de la rama: nada que mirar
  const otra = await CBR.main(['--json'], { run: async () => ({ ok: false, reason: 'no_soportado', detail: 'no atiende' }), publico: { platform: 'otra', org: 'acme', repo: 'harness' } });
  assert.deepStrictEqual([otra.code, JSON.parse(otra.out).resultado], [0, 'nada']);
  assert.strictEqual(CBR.linea(await CBR.comparar({ publico: null, run: async () => ({}) })), null);
  let llamada = false;
  // sin lista en el árbol: el control se apagó, no medido y sin preguntarle a la plataforma
  const sinLista = await CBR.comparar({ publico: PUBLICO, run: async () => { llamada = true; return {}; }, archivo: path.join(tmp('cbr-'), 'no-esta.json') });
  assert.deepStrictEqual([sinLista.resultado, sinLista.motivo, llamada], ['no-medido', 'falta no-esta.json', false]);
  // una lista rota sí es «no medido»
  const rota = path.join(tmp('cbr-'), 'branch-rules.json');
  fs.writeFileSync(rota, '{"branch":"main"}');
  assert.strictEqual((await CBR.comparar({ publico: PUBLICO, run: async () => ({}), archivo: rota })).resultado, 'no-medido');
});

test('T9 BranchRules_StartupLine_DailyAndRed — compara una vez por día y el arranque dice el rojo o el no medido @story-10.9 @ac-9', async () => {
  const dir = tmp('cbr-estado-');
  const ahora = Date.parse('2026-12-16T15:00:00Z');
  const HORA = 3600000;
  let llamadas = 0;
  const run = async () => { llamadas += 1; return { ok: true, value: { ...TODO, mergeQueue: false } }; };
  // sin foto: compara y la deja
  await SPN.compararReglas(dir, PUBLICO, '/no', { ahora, run });
  assert.strictEqual(llamadas, 1);
  // con una foto de hace 1 h no vuelve a comparar
  await SPN.compararReglas(dir, PUBLICO, '/no', { ahora: ahora + HORA, run });
  assert.strictEqual(llamadas, 1);
  assert.match(SPN.lineaDeReglas(dir, ahora + HORA), /^🔴 la regla de main de acme\/harness dejó de exigir la cola de merge/);
  // con una de hace 25 h, compara otra vez
  await SPN.compararReglas(dir, PUBLICO, '/no', { ahora: ahora + 25 * HORA, run });
  assert.strictEqual(llamadas, 2);
  // verde: calla
  const verde = tmp('cbr-estado-');
  await SPN.compararReglas(verde, PUBLICO, '/no', { ahora, run: async () => ({ ok: true, value: TODO }) });
  assert.strictEqual(SPN.lineaDeReglas(verde, ahora), null);
  // la lectura falla: «no medido» con el motivo
  const falla = tmp('cbr-estado-');
  await SPN.compararReglas(falla, PUBLICO, '/no', { ahora, run: async () => ({ ok: false, reason: 'red', detail: 'sin red' }) });
  assert.match(SPN.lineaDeReglas(falla, ahora), /^reglas de la rama: no medido en acme\/harness \(sin red\)/);
  // una foto de más de dos días: la comparación dejó de correr
  assert.match(SPN.lineaDeReglas(dir, ahora + 80 * HORA), /^reglas de la rama: no medido \(la última comparación es de hace/);
  // una foto que no dice cuándo: no medido
  fs.writeFileSync(path.join(falla, 'branch-rules-check.json'), JSON.stringify({ at: 'x', r: { resultado: 'verde', faltan: [] } }));
  assert.match(SPN.lineaDeReglas(falla, ahora), /no medido \(la última comparación no dice cuándo fue\)/);
  // sin foto todavía: calla
  assert.strictEqual(SPN.lineaDeReglas(tmp('cbr-estado-'), ahora), null);
});

test('T16 BranchRules_DeclaredList_Shape — la lista del repo trae las tres reglas y ningún repo @story-10.9 @ac-7', () => {
  const l = CBR.leerLista();
  assert.ok(l.value, l.problema);
  assert.deepStrictEqual({ branch: l.value.branch, requiredChecks: l.value.requiredChecks, codeScanningTools: l.value.codeScanningTools, mergeQueue: l.value.mergeQueue }, TODO);
  const texto = fs.readFileSync(CBR.LISTA, 'utf8');
  assert.ok(!/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\.git|github\.com|dev\.azure/i.test(texto), 'la lista no nombra repos');
});

test('BranchRules_GitHubRead_JoinsRulesets — la lectura de GitHub junta las reglas y la protección clásica @story-10.9 @ac-8', () => {
  const ctx = { env: {}, repo: PUBLICO };
  const rutas = [];
  const respuestas = {
    'repos/acme/harness': { value: { default_branch: 'main' } },
    'repos/acme/harness/rules/branches/main?per_page=100': { value: [
      { type: 'merge_queue', parameters: {} },
      { type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'public-ci' }] } },
      { type: 'code_scanning', parameters: { code_scanning_tools: [{ tool: 'CodeQL' }] } },
    ] },
    'repos/acme/harness/branches/main/protection/required_status_checks': { value: { contexts: ['viejo'] } },
  };
  const llamar = (c, m, ruta) => { rutas.push(ruta); return respuestas[ruta] || { problem: { ok: false, reason: 'no_encontrado', detail: 'HTTP 404' } }; };
  let r = GHR.leerReglas({ checks: true }, ctx, llamar);
  assert.deepStrictEqual(r, { ok: true, value: { branch: 'main', requiredChecks: ['public-ci', 'viejo'], codeScanningTools: ['CodeQL'], mergeQueue: true } });
  // sin protección clásica (404): sólo las reglas
  delete respuestas['repos/acme/harness/branches/main/protection/required_status_checks'];
  r = GHR.leerReglas({ checks: true, branch: 'main' }, ctx, llamar);
  assert.deepStrictEqual(r.value.requiredChecks, ['public-ci']);
  // sin permiso para la protección clásica: no medido, nunca «no exige nada»
  respuestas['repos/acme/harness/branches/main/protection/required_status_checks'] = { problem: { ok: false, reason: 'rechazado', detail: 'HTTP 403' } };
  assert.strictEqual(GHR.leerReglas({ checks: true, branch: 'main' }, ctx, llamar).reason, 'no_medido');
  // sin checks: true sigue sin atender la regla de aprobación, como antes
  assert.strictEqual(GHR.leerReglas({}, ctx, llamar).reason, 'no_soportado');
  assert.strictEqual(GHR.leerReglas({ checks: true, branch: '--x' }, ctx, llamar).reason, 'rechazado');
});
