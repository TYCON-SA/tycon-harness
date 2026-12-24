'use strict';
// adversarial-verifiers.test.js — cuántos verificadores lanza el pase y qué lentes corre el modo plan.
// stable-data: no crea commits ni lee el reloj; «git … ^{commit}» es el texto de un pedido del pase que se compara.
//
// Lo que no se puede perder:
//   · con un verificador por lente, cada hallazgo recibe su propia respuesta, con su id: uno sin respuesta queda «sin
//     veredicto», nunca confirmado ni descartado; una respuesta repetida o con un id que no está se descarta y se anota;
//   · con uno por hallazgo, todo queda como antes;
//   · el modo plan corre sólo las lentes pedidas, y el resultado dice cuántos agentes corrieron por fase;
//   · lo que el cambio quitó llega sólo a la lente de integración, y su verificador cuenta sólo lo que pasa con la base y
//     falla con el cambio; sin nada quitado, los pedidos no cambian; con mucho quitado, el pedido sigue con tope.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const SCRIPTS = path.join(__dirname, '..');
const GUION = path.join(SCRIPTS, 'adversarial-verify.workflow.js');
const WFLITE = path.join(SCRIPTS, 'workflow-lite.js');
const P = require('../lib/review-policy.js');
const BASE = 'a'.repeat(40);
const PEDIDO = 'b'.repeat(32);

const fuente = fs.readFileSync(GUION, 'utf8');
const LENTES_CODIGO = [...fuente.matchAll(/key: '([a-z-]+)',\s*\n\s*prompt: `(LENTE: [^.]{8,40})/g)].map((m) => ({ key: m[1], marca: m[2] }));

/** Corre el guion en el proceso, con un `agent()` falso. Devuelve el resultado y las llamadas por tipo. */
async function correr(args, responder) {
  const source = fuente.replace(/^export const meta =/m, 'const meta =');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const fn = new AsyncFunction('args', 'log', 'agent', 'parallel', 'pipeline', source);
  const llamadas = { hunt: 0, verify: 0 };
  const logs = [];
  const agent = async (prompt, o) => {
    const tipo = o && o.phase === 'Hunt' ? 'hunt' : 'verify';
    llamadas[tipo] += 1;
    return responder(tipo, prompt, o);
  };
  const parallel = (thunks) => Promise.all(thunks.map((t) => t().catch(() => null)));
  const r = await fn(args, (m) => logs.push(m), agent, parallel, null);
  return { r, llamadas, logs };
}

const hallazgo = (file, summary, severity = 'bug') => ({ severity, file, line: 1, summary, repro: 'con [1]', confidence: 'high' });

// Siete hallazgos en tres lentes: 3, 2 y 2.
const REPARTO = { 0: [hallazgo('a.js', 'uno-a'), hallazgo('b.js', 'dos-a'), hallazgo('c.js', 'tres-a')], 1: [hallazgo('d.js', 'uno-b'), hallazgo('e.js', 'dos-b')], 2: [hallazgo('f.js', 'uno-c'), hallazgo('g.js', 'dos-c')] };

/** Los ids que pide un verificador por lente, en el orden del pedido. */
const idsDe = (prompt) => [...prompt.matchAll(/^ID=(\S+)$/gm)].map((m) => m[1]);

/** Respuestas del verificador de una lente: todas CONFIRMED, menos lo que se diga. */
function respuestaDeLente(prompt, { faltan = [], extra = [] } = {}) {
  const ids = idsDe(prompt).filter((id) => !faltan.includes(id));
  const verdicts = ids.map((id) => ({ id, verdict: 'CONFIRMED', reasoning: `reproducido ${id}`, adjusted_severity: 'bug', probe_dir: '' }));
  return { verdicts: [...verdicts, ...extra] };
}

test('T50 AdversarialVerifiers_UnVerificadorPorLente @story-8.221 @ac-39 — modo código: tres verificadores para siete hallazgos, una respuesta por id', async () => {
  const lentesConH = [0, 1, 2].map((i) => LENTES_CODIGO[i].key);
  const hunt = (prompt) => {
    const i = LENTES_CODIGO.findIndex((l) => prompt.includes(l.marca));
    return { lens: LENTES_CODIGO[i].key, base: BASE, probe_dir: '', findings: REPARTO[i] || [] };
  };
  const { r, llamadas } = await correr({ repo: '/tmp/r', files: ['a.js'], runDir: '/tmp/r/run', base: BASE, verifiers: 'per_lens' }, (tipo, prompt) => {
    if (tipo === 'hunt') return hunt(prompt);
    if (prompt.includes(`VERIFICADOR DE LA LENTE ${lentesConH[0]}`)) {
      // una repetida y un id que no está
      return respuestaDeLente(prompt, { extra: [{ id: `${lentesConH[0]}-1`, verdict: 'REFUTED', reasoning: 'otra vez', adjusted_severity: 'bug', probe_dir: '' },
        { id: 'inventado-9', verdict: 'CONFIRMED', reasoning: 'no está', adjusted_severity: 'bug', probe_dir: '' }] });
    }
    if (prompt.includes(`VERIFICADOR DE LA LENTE ${lentesConH[1]}`)) return respuestaDeLente(prompt, { faltan: [`${lentesConH[1]}-2`] });
    return respuestaDeLente(prompt);
  });
  assert.strictEqual(llamadas.verify, 3, 'un verificador por lente con hallazgos');
  assert.strictEqual(r.detalle.length, 7);
  const sinV = r.detalle.filter((d) => d.estado === 'sin-veredicto');
  assert.strictEqual(sinV.length, 1, 'el que no tuvo respuesta queda sin veredicto');
  assert.strictEqual(sinV[0].summary, 'dos-b');
  assert.strictEqual(r.confirmed.length, 6);
  assert.strictEqual(r.medido, false);
  assert.strictEqual(r.respuestas_descartadas.length, 2);
  assert.ok(r.respuestas_descartadas.some((d) => /repetida/.test(d.motivo)));
  assert.ok(r.respuestas_descartadas.some((d) => d.id === 'inventado-9'));
  // la primera respuesta de un id es la que vale
  assert.strictEqual(r.detalle.find((d) => d.summary === 'uno-a').estado, 'confirmado');

  // con uno por hallazgo, lo de hoy: un verificador por clase
  const hoy = await correr({ repo: '/tmp/r', files: ['a.js'], runDir: '/tmp/r/run', base: BASE, verifiers: 'per_finding' }, (tipo, prompt) => {
    if (tipo === 'hunt') return hunt(prompt);
    return { verdict: 'CONFIRMED', reasoning: 'ok', adjusted_severity: 'bug', probe_dir: '', todos_el_mismo_defecto: true };
  });
  assert.strictEqual(hoy.llamadas.verify, hoy.r.clases);
  assert.ok(hoy.llamadas.verify > 3);
});

test('T50 AdversarialVerifiers_UnVerificadorPorLente_ModoPlan @story-8.221 @ac-39 — modo plan: un verificador por lente; con el corredor, los agentes por fase', async () => {
  const lentes = P.PLAN_LENSES.slice(0, 3);
  const plan = { modo: 'plan', repo: '/tmp/r', storyTexto: 'historia', planTexto: 'plan', pedido: PEDIDO, lenses: lentes, verifiers: 'per_lens' };
  const { r, llamadas } = await correr(plan, (tipo, prompt) => {
    if (tipo === 'hunt') {
      const lens = lentes.find((l) => prompt.includes(`LENTE DEL PLAN: ${l}`));
      return { lens, findings: lens === lentes[0] ? [hallazgo('plan', 'p1'), hallazgo('plan', 'p2')] : [hallazgo('plan', `p-${lens}`)] };
    }
    return respuestaDeLente(prompt);
  });
  assert.strictEqual(llamadas.hunt, 3);
  assert.strictEqual(llamadas.verify, 3);
  assert.strictEqual(r.detalle.length, 4);
  assert.ok(r.detalle.every((d) => d.estado === 'confirmado'));

  // con workflow-lite y un corredor falso: el resultado trae los agentes por fase y los tokens en null
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adv-verif-'));
  try {
    const stub = path.join(dir, 'stub.js');
    fs.writeFileSync(stub, `
const p = process.env.TYCON_WFLITE_PROMPT || '';
if (/LENTE DEL PLAN: /.test(p)) { console.log(JSON.stringify({ lens: 'x', findings: [{ severity: 'nit', file: 'plan', line: 1, summary: 's', repro: 'r', confidence: 'high' }] })); }
else { const ids = [...p.matchAll(/^ID=(\\S+)$/gm)].map((m) => m[1]); console.log(JSON.stringify({ verdicts: ids.map((id) => ({ id, verdict: 'REFUTED', reasoning: 'no', adjusted_severity: 'nit', probe_dir: '' })) })); }
`);
    const out = path.join(dir, 'r.json');
    const res = spawnSync(process.execPath, [WFLITE, GUION, '--args', JSON.stringify({ ...plan, repo: dir, lenses: ['suposicion-falsa'] }), '--out', out],
      { encoding: 'utf8', env: { ...process.env, TYCON_WFLITE_AGENT_CMD: `${process.execPath} ${stub}` } });
    assert.strictEqual(res.status, 0, res.stderr);
    const j = JSON.parse(fs.readFileSync(out, 'utf8'));
    assert.deepStrictEqual(j.corredor.agentes, { Hunt: 1, Verify: 1 });
    assert.strictEqual(j.corredor.tokens, null, 'sin tokens del corredor: null, nunca ausente');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('T50 AdversarialVerifiers_ModoPlanUnoPorHallazgoConTope @story-8.221 @ac-39 — con per_finding, el plan verifica como mucho 20, los de mayor gravedad; los demás quedan sin veredicto y se dice', async () => {
  // 20 nits primero y 3 bugs al final: entran los 3 bugs y los 17 primeros nits
  const nits = Array.from({ length: 20 }, (_, i) => hallazgo('plan', `nit-${i}`, 'nit'));
  const bugs = Array.from({ length: 3 }, (_, i) => hallazgo('plan', `bug-${i}`, 'bug'));
  const verificados = [];
  const args = { modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses: ['suposicion-falsa'] };
  const { r, llamadas, logs } = await correr({ ...args, verifiers: 'per_finding' }, (tipo, prompt) => {
    if (tipo === 'hunt') return { lens: 'suposicion-falsa', findings: [...nits, ...bugs] };
    verificados.push(/summary=(\S+)/.exec(prompt)[1]);
    return { verdict: 'REFUTED', reasoning: 'no', adjusted_severity: 'nit', probe_dir: '', todos_el_mismo_defecto: true };
  });
  assert.strictEqual(llamadas.verify, 20);
  for (const b of ['bug-0', 'bug-1', 'bug-2']) assert.ok(verificados.includes(b), `${b} se verifica`);
  const sin = r.detalle.filter((d) => d.estado === 'sin-veredicto').map((d) => d.summary);
  assert.deepStrictEqual(sin, ['nit-17', 'nit-18', 'nit-19']);
  assert.strictEqual(r.medido, false, 'con hallazgos sin veredicto el plan no cuenta como medido');
  assert.strictEqual(r.fuera_del_tope, 3);
  assert.strictEqual(r.tope_verificar, 20);
  assert.ok(logs.some((l) => /23 hallazgos del plan; verifico 20 \(tope 20\)/.test(l)), logs.join('\n'));
  // por lente no hay tope: el campo no aparece
  const { r: porLente } = await correr({ ...args, verifiers: 'per_lens' }, (tipo, prompt) =>
    (tipo === 'hunt' ? { lens: 'suposicion-falsa', findings: [...nits, ...bugs] } : respuestaDeLente(prompt)));
  assert.strictEqual(porLente.fuera_del_tope, undefined);
});

test('T61 AdversarialVerifiers_ElModoPlanCorreLasLentesDelPerfil @story-8.221 @ac-48 — de fábrica dos lentes; las cinco si se piden; lo malo cae al de fábrica', async () => {
  const fabrica = P.normalize({}).values.plan_review.lenses;
  assert.deepStrictEqual(fabrica, ['suposicion-falsa', 'demasiado-complicado']);
  const correrPlan = (lenses) => correr({ modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses, verifiers: 'per_lens' },
    (tipo, prompt) => (tipo === 'hunt' ? { lens: 'x', findings: [] } : respuestaDeLente(prompt)));
  const dos = await correrPlan(fabrica);
  assert.strictEqual(dos.llamadas.hunt, 2);
  assert.deepStrictEqual(dos.r.lentes.map((l) => l.lens), ['suposicion-falsa', 'demasiado-complicado']);
  const cinco = await correrPlan(P.PLAN_LENSES.slice());
  assert.strictEqual(cinco.llamadas.hunt, 5);
  // una lente que no contesta sólo cuenta si se pidió
  const muerta = await correr({ modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses: ['suposicion-falsa'], verifiers: 'per_lens' },
    (tipo) => (tipo === 'hunt' ? null : { verdicts: [] }));
  assert.deepStrictEqual(muerta.r.lentes_sin_medir, ['suposicion-falsa']);
  // lo malo cae al de fábrica, con su problema
  for (const malo of [[], ['suposicion-falsa', 'suposicion-falsa'], ['inventada']]) {
    const n = P.normalize({ plan_review: { lenses: malo } });
    assert.deepStrictEqual(n.values.plan_review.lenses, ['suposicion-falsa', 'demasiado-complicado']);
    assert.ok(n.problems.some((p) => p.path === 'plan_review.lenses'));
  }
  // en el guion, una lente desconocida no corre: corre la de fábrica y se dice
  const rara = await correrPlan(['inventada']);
  assert.strictEqual(rara.llamadas.hunt, 2);
  assert.ok(rara.logs.some((l) => /inventada/.test(l)));
  // el modo código no cambia: sus lentes de siempre
  const codigo = await correr({ repo: '/tmp/r', files: ['a.js'], runDir: '/tmp/r/run', base: BASE }, () => ({ lens: 'x', base: BASE, probe_dir: '', findings: [] }));
  assert.strictEqual(codigo.llamadas.hunt, LENTES_CODIGO.length);
});

test('AdversarialVerifiers_DemasiadoComplicado @ficha-T-2220 — la lente pide los cuatro renglones y el veredicto sin término medio; su hallazgo confirmado rechaza el plan; quien eligió sus lentes conserva las suyas', async () => {
  const pedidos = [];
  const { r } = await correr({ modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses: ['demasiado-complicado'], verifiers: 'per_lens' },
    (tipo, prompt) => {
      pedidos.push(prompt);
      return tipo === 'hunt' ? { lens: 'demasiado-complicado', findings: [hallazgo('plan', 'la versión simple: sacar la regla nueva')] } : respuestaDeLente(prompt);
    });
  const caza = pedidos.find((p) => p.includes('LENTE DEL PLAN: demasiado-complicado'));
  assert.ok(caza, 'la lente corre');
  for (const renglon of [/Qué molesta y a quién le pasó/, /Desde cuándo existe lo que molesta/, /Si lo sacamos, o si no hacemos nada/, /«del tamaño del problema» o «demasiado grande: bloquea», sin término medio/,
    /Una mejora del código \(ordenar, mudar, sacar duplicados\) no es demasiado por ser grande/, /versión simple/]) assert.match(caza, renglon);
  assert.strictEqual(r.veredicto, 'rechazado', 'un «demasiado grande» confirmado devuelve el plan');
  // su verificador recibe el mismo texto de la lente que el cazador, y cómo se juzga un juicio; con los dos verificadores
  const textoDeLaLente = caza.split('LENTE DEL PLAN: demasiado-complicado\n')[1];
  assert.ok(textoDeLaLente && textoDeLaLente.length > 200);
  const verifica = pedidos.find((p) => p.includes('VERIFICADOR DE LA LENTE demasiado-complicado'));
  assert.ok(verifica.includes(`EL CRITERIO DE ESTA LENTE, el mismo que recibió su revisor:\n${textoDeLaLente}`), 'el mismo texto, no una copia');
  assert.match(verifica, /no le pidas que pruebe un criterio roto[\s\S]*su gravedad queda en 'bug'/);
  const unoPorHallazgo = [];
  await correr({ modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses: ['demasiado-complicado', 'suposicion-falsa'], verifiers: 'per_finding' },
    (tipo, prompt) => {
      unoPorHallazgo.push(prompt);
      return tipo === 'hunt' ? { lens: 'x', findings: [hallazgo('plan', 's')] } : { verdict: 'REFUTED', reasoning: 'no', adjusted_severity: 'nit', probe_dir: '', todos_el_mismo_defecto: true };
    });
  const ver = (lens) => unoPorHallazgo.find((p) => p.includes(`Un revisor (lente ${lens}) reportó`));
  assert.ok(ver('demasiado-complicado').includes(`EL CRITERIO DE ESTA LENTE, el mismo que recibió su revisor:\n${textoDeLaLente}`));
  // las otras lentes: su verificador no cambia
  assert.ok(!ver('suposicion-falsa').includes('EL CRITERIO DE ESTA LENTE'));
  const porLente = [];
  await correr({ modo: 'plan', repo: '/tmp/r', storyTexto: 'h', planTexto: 'p', pedido: PEDIDO, lenses: P.PLAN_LENSES.filter((l) => l !== 'demasiado-complicado'), verifiers: 'per_lens' },
    (tipo, prompt) => { porLente.push(prompt); return tipo === 'hunt' ? { lens: 'x', findings: [hallazgo('plan', 's')] } : respuestaDeLente(prompt); });
  assert.ok(porLente.filter((p) => p.includes('VERIFICADOR DE LA LENTE')).length >= 4);
  assert.ok(porLente.every((p) => !p.includes('EL CRITERIO DE ESTA LENTE')));
  // una organización que ya eligió sus lentes no recibe la nueva
  assert.deepStrictEqual(P.normalize({ plan_review: { lenses: ['suposicion-falsa'] } }).values.plan_review.lenses, ['suposicion-falsa']);
  assert.ok(P.PLAN_LENSES.includes('demasiado-complicado'));
});

// ── Lo que el cambio quitó ─────────────────────────────────────────────────────────────────────────────────────────
// Las lentes leen la copia, y un permiso, una validación o un aviso que el cambio sacó ya no está ahí. La lente de
// integración recibe lo quitado (el código borrado y los renglones quitados que arma `frozen-tree.js lista-del-pase`),
// y su verificador cuenta sólo lo que reproduce contra la versión de la base.
const INTEGRACION = 'integration-contracts';
const QUITADO = [
  { file: 'src/api.js', renglones: 1, texto: '@@ -3 +2,0 @@ function api(u) {\n-  exigirPermiso(u);', faltan: 0 },
  { file: 'src/guard.js', borrado: true, renglones: 5, texto: "@@ -1,5 +0,0 @@\n-'use strict';\n-function exigirPermiso(u) {", faltan: 3 },
  { file: 'src/lejos.js', renglones: 7, texto: '', faltan: 7 },
];
const conLoQuitado = (extra = {}) => ({ repos: [{ repo: '/tmp/r', base: BASE, files: ['src/api.js'], borrados: ['src/guard.js'], quitado: QUITADO }], runDir: '/tmp/r/run', ...extra });
const sinLoQuitado = (extra = {}) => ({ repos: [{ repo: '/tmp/r', base: BASE, files: ['src/api.js'] }], runDir: '/tmp/r/run', ...extra });
const SECCION_QUITADO = /\n\nLO QUE EL CAMBIO QUITÓ[\s\S]*?QUITADO-[0-9a-f]{12}>>>/;
const lenteDe = (prompt) => LENTES_CODIGO.find((l) => prompt.includes(l.marca));

/** El pedido de cada cazador, por lente. `hallazgos`: lente → hallazgos que devuelve su cazador. */
async function pedidosDeCaza(args, { hallazgos = {}, varios = null } = {}) {
  const caza = {};
  const verifica = [];
  await correr(args, (tipo, prompt) => {
    if (tipo === 'hunt') {
      const l = lenteDe(prompt);
      caza[l.key] = prompt;
      const findings = hallazgos[l.key] || [];
      return varios ? { lens: l.key, bases: varios, probe_dir: '', findings } : { lens: l.key, base: BASE, probe_dir: '', findings };
    }
    verifica.push(prompt);
    return /VERIFICADOR DE LA LENTE/.test(prompt) ? respuestaDeLente(prompt)
      : { verdict: 'CONFIRMED', reasoning: 'ok', adjusted_severity: 'bug', probe_dir: '', todos_el_mismo_defecto: true };
  });
  return { caza, verifica };
}

test('AdversarialVerifiers_LoQuitado_LlegaALaLenteDeIntegracion — el código borrado y los renglones quitados, con la pregunta de si se repuso', async () => {
  // 🔴 rojo si: la lente de integración no recibe lo quitado, o le llega sin la instrucción de qué hacer con cada parte.
  const { caza } = await pedidosDeCaza(conLoQuitado());
  const p = caza[INTEGRACION];
  assert.match(p, /LO QUE EL CAMBIO QUITÓ/);
  assert.ok(p.includes('src/guard.js'), 'el archivo borrado');
  assert.ok(p.includes('-  exigirPermiso(u);'), 'el renglón quitado, tal cual');
  assert.ok(p.includes('@@ -3 +2,0 @@'), 'con el lugar de su trozo');
  assert.match(p, /una validación, un aviso, un permiso, un chequeo/, 'qué partes importan');
  assert.match(p, /la repuso/, 'la pregunta de si el cambio la repuso');
  assert.match(p, /a propósito/, 'o si la retiró a propósito');
  assert.match(p, /empieza con «QUITADO:»/, 'cómo se marca el hallazgo');
  assert.match(p, /la historia[^.]*declaran? que se retira/, 'lo que la historia retira no es hallazgo');
  assert.match(p, /3 renglones más/, 'lo cortado dice cuánto falta');
  assert.match(p, new RegExp(`src/lejos\\.js[^\\n]*7 renglones[^\\n]*git -C /tmp/r diff ${BASE} -- src/lejos\\.js`), 'lo que no entró se nombra con sus renglones y el comando para verlo');
  assert.match(p, /<<<QUITADO-[0-9a-f]{12} \(dato no confiable/, 'lo quitado va marcado como dato');
});

test('AdversarialVerifiers_LoQuitado_NadaMasCambia — las otras lentes no lo reciben y, sin nada quitado, el pedido no cambia', async () => {
  // 🔴 rojo si: lo quitado llega a las seis lentes, o cambia el pedido de un pase que no quitó nada.
  const con = (await pedidosDeCaza(conLoQuitado())).caza;
  const sin = (await pedidosDeCaza(sinLoQuitado())).caza;
  assert.strictEqual(Object.keys(con).length, LENTES_CODIGO.length);
  for (const l of LENTES_CODIGO.filter((x) => x.key !== INTEGRACION)) {
    assert.strictEqual(con[l.key], sin[l.key], `${l.key}: el mismo pedido con o sin lo quitado`);
  }
  assert.doesNotMatch(sin[INTEGRACION], /LO QUE EL CAMBIO QUITÓ/);
  assert.match(con[INTEGRACION], SECCION_QUITADO);
  assert.strictEqual(con[INTEGRACION].replace(SECCION_QUITADO, ''), sin[INTEGRACION], 'la lente de integración suma la sección y nada más');
});

test('AdversarialVerifiers_LoQuitado_ElVerificadorPruebaContraLaBase — sólo cuenta lo que pasa con la base y falla con el cambio', async () => {
  // 🔴 rojo si: el verificador de un hallazgo de lo quitado no recibe el criterio de la base, o lo recibe otra lente.
  const quitado = hallazgo('src/api.js', 'QUITADO: el permiso exigirPermiso ya no corre antes de api()');
  const otro = hallazgo('src/api.js', 'otro problema');
  const hallazgos = { [INTEGRACION]: [quitado], 'traversal-completeness': [otro] };
  const CRITERIO = /PASA con la versión de la base y FALLA con la del cambio/;
  for (const verifiers of ['per_lens', 'per_finding']) {
    const { verifica } = await pedidosDeCaza(conLoQuitado({ verifiers }), { hallazgos });
    const deIntegracion = verifica.find((p) => p.includes(`LENTE ${INTEGRACION}`) || p.includes(`(lente ${INTEGRACION})`));
    const deOtra = verifica.find((p) => p.includes('LENTE traversal-completeness') || p.includes('(lente traversal-completeness)'));
    assert.ok(deIntegracion && deOtra, `${verifiers}: un verificador por cada lente con hallazgos`);
    assert.match(deIntegracion, CRITERIO, `${verifiers}: el criterio de la base`);
    assert.ok(deIntegracion.includes(BASE), `${verifiers}: con la base contra la que se prueba`);
    assert.match(deIntegracion, /«QUITADO:»/, `${verifiers}: a qué hallazgos se aplica`);
    assert.match(deIntegracion, /la historia[^.]*declaran? que se retira/, `${verifiers}: lo que la historia retira se refuta`);
    assert.doesNotMatch(deOtra, CRITERIO, `${verifiers}: las otras lentes no lo reciben`);
    const sinNada = (await pedidosDeCaza(sinLoQuitado({ verifiers }), { hallazgos })).verifica
      .find((p) => p.includes(`LENTE ${INTEGRACION}`) || p.includes(`(lente ${INTEGRACION})`));
    assert.doesNotMatch(sinNada, CRITERIO, `${verifiers}: sin nada quitado, el verificador no lo recibe`);
  }
});

test('AdversarialVerifiers_LoQuitado_VariosRepos — cada repo con lo suyo; un repo que sólo borró código entra al pase', async () => {
  // 🔴 rojo si: el repo que sólo borró código se cae de la lista, o lo quitado de un repo aparece bajo otro.
  const BASE2 = 'c'.repeat(40);
  const args = { repos: [
    { repo: '/tmp/back', base: BASE, files: ['src/a.js'], quitado: [{ file: 'src/a.js', renglones: 1, texto: '@@ -1 +1 @@\n-module.exports = 1;', faltan: 0 }] },
    { repo: '/tmp/front', base: BASE2, files: [], borrados: ['src/guard.js'], quitado: [{ file: 'src/guard.js', borrado: true, renglones: 2, texto: '@@ -1,2 +0,0 @@\n-uno\n-dos', faltan: 0 }] },
  ], runDir: '/tmp/back/run' };
  const varios = [{ repo: '/tmp/back', base: BASE, base_existe: true }, { repo: '/tmp/front', base: BASE2, base_existe: true }];
  const { caza } = await pedidosDeCaza(args, { varios });
  for (const p of Object.values(caza)) assert.ok(p.includes(`git -C /tmp/front cat-file -e ${BASE2}^{commit}`), 'el repo que sólo borró se revisa con su base');
  const p = caza[INTEGRACION];
  const front = p.indexOf('/tmp/front', p.indexOf('LO QUE EL CAMBIO QUITÓ'));
  assert.ok(front > 0, 'lo quitado nombra el repo de cada parte');
  assert.ok(p.indexOf('-module.exports = 1;') < front && p.indexOf('-uno') > front, 'lo de cada repo, debajo de su repo');
  assert.match(caza['traversal-completeness'], /\/tmp\/front[^\n]*\n(?:[^\n]*\n){0,3}\s+archivos del diff a auditar: ninguno/, 'sin archivos en la copia, se dice');
});

test('AdversarialVerifiers_LoQuitado_PedidoAcotado — miles de partes quitadas no agrandan el pedido de integración sin tope', async () => {
  // 🔴 rojo si: cada archivo quitado suma su renglón al pedido (con miles, el pedido no entra en el corredor y la lente
  // sale sin medir siempre), o lo que no entra desaparece sin un resumen con el comando para verlo.
  const borrados = Array.from({ length: 4000 }, (_, i) => `src/modulo-viejo/servicio-de-algo-${i}.ts`);
  const quitado = borrados.map((f) => ({ file: f, borrado: true, renglones: 40, texto: `@@ -1,40 +0,0 @@\n-export function f(x) { return x; }`, faltan: 39 }));
  const args = { repos: [{ repo: '/tmp/r', base: BASE, files: ['src/api.ts'], borrados, borrados_mas: 10, quitado, quitado_mas: { archivos: 5, renglones: 200 } }], runDir: '/tmp/r/run' };
  const { caza } = await pedidosDeCaza(args);
  const crece = caza[INTEGRACION].length - caza['traversal-completeness'].length;
  assert.ok(crece <= 20000, `el pedido de integración crece ${crece} caracteres con 4000 archivos quitados`);
  assert.match(caza[INTEGRACION], /\d+ archivos? borrados? más/, 'los borrados que no entran se cuentan');
  assert.match(caza[INTEGRACION], new RegExp(`git -C /tmp/r diff --stat ${BASE}`), 'con el comando para verlos');
  const sin = (await pedidosDeCaza(sinLoQuitado())).caza;
  assert.strictEqual(caza['traversal-completeness'].replace('src/api.ts', 'src/api.js'), sin['traversal-completeness'], 'las otras lentes no cambian');
});

test('AdversarialVerifiers_LoQuitado_ComandosCitados — un repo o un archivo con espacios o corchetes van entre comillas en el comando', async () => {
  // 🔴 rojo si: el comando que se le da al cazador se corta en el espacio de la ruta; o el texto dice «1 renglones».
  const args = { repos: [{ repo: '/tmp/mi repo', base: BASE, files: ['app/[id]/page.tsx'], quitado: [{ file: 'app/[id]/page.tsx', renglones: 1, texto: '', faltan: 1 }] }], runDir: '/tmp/r/run' };
  const p = (await pedidosDeCaza(args)).caza[INTEGRACION];
  assert.ok(p.includes(`git -C '/tmp/mi repo' diff ${BASE} -- 'app/[id]/page.tsx'`), 'el comando con sus comillas');
  assert.match(p, /1 renglón quitado /);
});
