'use strict';
/**
 * plan-review-convergence.test.js — la revisión del plan converge: cada hallazgo lleva un número estable entre vueltas,
 * la vuelta siguiente dice cuáles quedaron resueltos, cuáles siguen y cuáles son nuevos, y si a la 3.ª vuelta aparecen
 * hallazgos nuevos propone partir la historia en vez de seguir rechazando.
 *
 * Por qué: la 8.341 se rechazó 8 veces. Cada vuelta traía su lista sin relación con la anterior: no se podía saber si el
 * plan mejoraba o si cada revisión encontraba otra cosa. En las corridas guardadas de esta máquina (5/12), 37 de 129
 * historias se rechazaron 3 veces o más, y de 221 hallazgos confirmados en historias con 2+ resultados guardados casi
 * ninguno repetía uno anterior: no converge porque cada vuelta trae hallazgos nuevos.
 *
 * Arma lo mínimo que lee `anotar`: el pedido, el plan, la historia, el renglón de lanzamiento en gates.log y el resultado
 * del corredor, en una carpeta de estado temporal. Nada lee la casa real.
 *
 * Correr: node --test skills/tycon-pipeline/scripts/tests/plan-review-convergence.test.js < /dev/null
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PR = require(path.join(__dirname, '..', 'lib', 'plan-review.js'));
const LANZA = 'ses-coord';
const DESTINO = 'ses-a';
const STORY = '9.92';
const CORRIDA = { storyId: STORY, startedAt: '2026-12-05T10:00:00.000Z' };

function estado(t) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'plan-review-convergence-')));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

const hallazgo = (lens, file, summary, extra = {}) => ({ severity: 'bug', adjusted_severity: 'bug', file, line: 1, summary, repro: 'r', confidence: 'high', lens, ...extra });

/** Una vuelta entera: lanza (renglón en gates.log), deja el pedido y el resultado, y anota. Devuelve la constancia. */
let reloj = Date.parse('2026-12-05T11:00:00Z');
function vuelta(dir, n, confirmados) {
  const numero = String(n).repeat(32).slice(0, 32).replace(/[^0-9a-f]/g, 'a');
  const carpeta = path.join(dir, PR.CARPETA, LANZA);
  fs.mkdirSync(carpeta, { recursive: true });
  const plan = `## Plan, versión ${n}\n1. Un paso.\n`;
  const planFile = path.join(dir, 'plan.md');
  fs.writeFileSync(planFile, plan);
  const storyFile = path.join(dir, `story-${STORY}-converge.md`);
  fs.writeFileSync(storyFile, '# Historia\n');
  fs.appendFileSync(path.join(dir, 'gates.log'), `${JSON.stringify({ ts: new Date(reloj).toISOString(), name: 'plan-review-launch', status: 'ok', sesion: LANZA,
    destino: DESTINO, story: STORY, historia: path.basename(storyFile), corrida: CORRIDA, pedido: numero })}\n`);
  fs.writeFileSync(path.join(carpeta, `${DESTINO}.pending.json`), JSON.stringify({ numero, lanzo: LANZA, destino: DESTINO, informativa: false,
    corte: 'all', corrida: CORRIDA, storyId: STORY, planFile, storyFile, huellas: { plan: PR.sha(plan) }, delicate: { value: false } }));
  const resultado = { modo: 'plan', pedido: numero, confirmed: confirmados, medido: true, lentes_sin_medir: [], hallazgos_sin_veredicto: 0, a_verificar_aparte: 0 };
  reloj += 60000;
  return PR.anotar({ lanza: LANZA, destino: DESTINO, estado: dir, resultado, ahora: reloj });
}

const numeros = (hs) => hs.map((h) => h.numero);

test('T1 PlanReview_FindingsKeepTheirNumberAcrossRounds @T-514 — el mismo hallazgo conserva su número; uno distinto toma el siguiente', (t) => {
  const dir = estado(t);
  const a = hallazgo('suposicion-falsa', 'lib/a.js', 'La función leerConfig no existe en lib/a.js: el plan la llama en el paso 2');
  const b = hallazgo('prueba-que-falta', 'plan', 'El plan no prueba el caso del archivo vacío que pide el AC 3');
  const v1 = vuelta(dir, 1, [a, b]);
  assert.strictEqual(v1.veredicto, 'rechazado');
  assert.deepStrictEqual(numeros(v1.hallazgos), ['H1', 'H2']);
  // b reaparece con otras palabras pero el mismo problema; c es nuevo
  const b2 = hallazgo('prueba-que-falta', 'plan', 'Sigue sin probarse el caso del archivo vacío del AC 3 en el plan');
  const c = hallazgo('riesgo-sin-defensa', 'scripts/borrar.sh', 'El paso 4 borra la carpeta de estado sin copia ni vuelta atrás');
  const v2 = vuelta(dir, 2, [b2, c]);
  assert.deepStrictEqual(numeros(v2.hallazgos), ['H2', 'H3']);
});

test('T2 PlanReview_NextRoundSaysResolvedAndNew @T-514 — la vuelta siguiente dice cuáles quedaron resueltos, cuáles siguen y cuáles son nuevos', (t) => {
  const dir = estado(t);
  vuelta(dir, 1, [hallazgo('suposicion-falsa', 'lib/a.js', 'La función leerConfig no existe en lib/a.js'), hallazgo('prueba-que-falta', 'plan', 'Falta probar el archivo vacío del AC 3')]);
  const v2 = vuelta(dir, 2, [hallazgo('prueba-que-falta', 'plan', 'Falta probar el archivo vacío del AC 3'), hallazgo('ac-sin-cubrir', 'plan', 'El AC 5 no tiene ningún paso que lo implemente')]);
  assert.ok(v2.convergencia, 'la constancia trae la convergencia');
  assert.strictEqual(v2.convergencia.vuelta, 2);
  assert.deepStrictEqual(v2.convergencia.resueltos, ['H1']);
  assert.deepStrictEqual(v2.convergencia.siguen, ['H2']);
  assert.deepStrictEqual(v2.convergencia.nuevos, ['H3']);
  assert.strictEqual(v2.convergencia.partir, false, 'a la 2.ª vuelta todavía no se propone partir');
  const texto = PR.textoDeConvergencia(v2.convergencia);
  assert.match(texto, /resueltos H1/);
  assert.match(texto, /siguen H2/);
  assert.match(texto, /nuevos H3/);
});

test('T3 PlanReview_ThirdRoundWithNewFindings_ProposesSplit @T-514 — a la 3.ª vuelta con hallazgos nuevos propone partir la historia', (t) => {
  const dir = estado(t);
  vuelta(dir, 1, [hallazgo('suposicion-falsa', 'lib/a.js', 'La función leerConfig no existe en lib/a.js')]);
  vuelta(dir, 2, [hallazgo('ac-sin-cubrir', 'plan', 'El AC 5 no tiene ningún paso que lo implemente')]);
  const v3 = vuelta(dir, 3, [hallazgo('riesgo-sin-defensa', 'scripts/borrar.sh', 'El paso 4 borra la carpeta de estado sin copia')]);
  assert.strictEqual(v3.veredicto, 'rechazado');
  assert.strictEqual(v3.convergencia.vuelta, 3);
  assert.deepStrictEqual(v3.convergencia.nuevos, ['H3']);
  assert.strictEqual(v3.convergencia.partir, true);
  assert.match(PR.textoDeConvergencia(v3.convergencia), /partir la historia/);
  // el renglón de gates.log lo dice, para medirlo después
  const renglon = fs.readFileSync(path.join(dir, 'gates.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((j) => j.name === 'plan-review').pop();
  assert.strictEqual(renglon.vuelta, 3);
  assert.strictEqual(renglon.nuevos, 1);
  assert.strictEqual(renglon.partir, true);
});

test('T4 PlanReview_ThirdRoundOnlyRepeated_DoesNotProposeSplit @T-514 — a la 3.ª vuelta sin hallazgos nuevos no se propone partir', (t) => {
  const dir = estado(t);
  const a = hallazgo('suposicion-falsa', 'lib/a.js', 'La función leerConfig no existe en lib/a.js');
  vuelta(dir, 1, [a, hallazgo('ac-sin-cubrir', 'plan', 'El AC 5 no tiene ningún paso que lo implemente')]);
  vuelta(dir, 2, [a]);
  const v3 = vuelta(dir, 3, [a]);
  assert.deepStrictEqual(v3.convergencia.nuevos, []);
  assert.deepStrictEqual(v3.convergencia.siguen, ['H1']);
  assert.strictEqual(v3.convergencia.partir, false);
});

test('T5 PlanReview_HunterTagWins_InvalidTagIgnored @T-514 — el número que pone el revisor manda; uno que no existe no se toma', (t) => {
  const dir = estado(t);
  vuelta(dir, 1, [hallazgo('suposicion-falsa', 'lib/a.js', 'La función leerConfig no existe en lib/a.js')]);
  // con otras palabras y otro archivo, pero el revisor dice que es el H1; el otro inventa un H9
  const v2 = vuelta(dir, 2, [hallazgo('suposicion-falsa', 'lib/b.js', 'El plan sigue llamando algo que no está', { previo: 'H1' }),
    hallazgo('ac-sin-cubrir', 'plan', 'El AC 5 no tiene ningún paso', { previo: 'H9' })]);
  assert.deepStrictEqual(numeros(v2.hallazgos), ['H1', 'H2']);
});

test('T6 PlanReview_SplitReachesAPersonWithTheProposal @T-514 — el motivo del cuadro propone partir en vez de «corregí el plan»', () => {
  const conv = { vuelta: 3, resueltos: ['H1'], siguen: [], nuevos: ['H4', 'H5'], partir: true };
  const t = PR.textoDeConvergencia(conv);
  assert.match(t, /3\.ª vuelta/);
  assert.match(t, /H4, H5/);
  assert.doesNotMatch(t, /corregí el plan/);
  // la primera vuelta no tiene con qué comparar: no dice nada
  assert.strictEqual(PR.textoDeConvergencia({ vuelta: 1, resueltos: [], siguen: [], nuevos: ['H1'], partir: false }), null);
});

/** Corre el guion del pase en el proceso, con un `agent()` falso (como adversarial-verifiers.test.js). */
async function correrPase(args, responder) {
  const fuente = fs.readFileSync(path.join(__dirname, '..', 'adversarial-verify.workflow.js'), 'utf8').replace(/^export const meta =/m, 'const meta =');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction('args', 'log', 'agent', 'parallel', 'pipeline', fuente);
  const pedidos = [];
  const agent = async (prompt, o) => { pedidos.push({ prompt, o }); return responder(o && o.phase === 'Hunt' ? 'hunt' : 'verify', prompt, o); };
  const parallel = (thunks) => Promise.all(thunks.map((th) => th().catch(() => null)));
  return { r: await fn(args, () => {}, agent, parallel, null), pedidos };
}

test('T7 PlanReview_HunterSeesPreviousNumbers_AndTagsSurvive @T-514 — el revisor ve los hallazgos anteriores con su número, y el que pone vuelve en el resultado', async () => {
  const PEDIDO = 'c'.repeat(32);
  const previos = [{ numero: 'H1', lente: 'suposicion-falsa', archivo: 'lib/a.js', resumen: 'La función leerConfig no existe' }];
  const { r, pedidos } = await correrPase({ modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses: ['suposicion-falsa'], verifiers: 'per_lens', previos },
    (tipo, prompt) => (tipo === 'hunt'
      ? { lens: 'suposicion-falsa', findings: [{ severity: 'bug', file: 'lib/a.js', summary: 'sigue sin existir', repro: 'r', confidence: 'high', previo: 'H1' }] }
      : { verdicts: [...prompt.matchAll(/^ID=(\S+)$/gm)].map((m) => ({ id: m[1], verdict: 'CONFIRMED', reasoning: 'ok', adjusted_severity: 'bug', probe_dir: '' })) }));
  const caza = pedidos.find((p) => p.o.phase === 'Hunt');
  assert.match(caza.prompt, /H1 \[suposicion-falsa\] lib\/a\.js — La función leerConfig no existe/);
  assert.ok(caza.o.schema.properties.findings.items.properties.previo, 'el cazador del plan puede devolver el número anterior');
  assert.strictEqual(r.confirmed[0].previo, 'H1');
  // sin vueltas anteriores, el pedido no cambia
  const { pedidos: sin } = await correrPase({ modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses: ['suposicion-falsa'], verifiers: 'per_lens' },
    (tipo) => (tipo === 'hunt' ? { lens: 'suposicion-falsa', findings: [] } : { verdicts: [] }));
  assert.doesNotMatch(sin[0].prompt, /VUELTAS ANTERIORES/);
});
