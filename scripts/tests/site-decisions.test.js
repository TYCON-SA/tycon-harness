'use strict';
/*
 * site-decisions.test.js — «dónde se decide»: cada tarjeta de «Qué decidir hoy» lleva a la lista exacta de lo que hay
 * que decidir, una ficha por renglón con el enlace a SU pedido, y nunca a la portada del repo de operaciones.
 *
 * Decisiones_PorFicha_EnlaceAlPedidoExacto     Decisiones_FichaSinPr_ApareceConElPorQue
 * Decisiones_FuenteAbierta_SeListaIgual        Inicio_NingunaTarjetaALaPortada
 * Inicio_SinRepoNavegable_LaListaLoDice        Inicio_Declarados_DicenDondeSeDecidenSinEnlace
 * Fuentes_LeeElPedidoDeCadaFicha               Decisiones_PrCerradoSinTarea_NadieLoSigueYVaPrimero
 * Decisiones_PrCerradoConTarea_SeSigueEnSuTarea Decisiones_Orden_NadieGravedadNoches
 * Fuentes_LeeElSeguimientoDeLaFicha             Inicio_CadaFilaDiceSuGravedadYSusNoches
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SITE = path.join(__dirname, '..', 'site');
const decisions = require(path.join(SITE, 'decisions.js'));
const views = require(path.join(SITE, 'views.js'));
const sources = require(path.join(SITE, 'sources.js'));

const HOY = '2026-10-22';
const AHORA = Date.parse(`${HOY}T12:00:00Z`);
const ADO = 'https://dev.azure.com/acme/arnes/_git/operaciones';
const GH = 'https://github.com/acme/operaciones';
const medida = (extra) => ({ estado: 'medido', codigo: null, motivo: null, fecha: HOY, ...extra });

/** Un modelo con las dos colas y sus fichas, como lo arma sources.js. */
function modelo() {
  return {
    dependencias: medida({ rubros: { nuevos: 2, aceptadas_sin_resolver: 0, rechazadas_sin_deuda: 0, pedidos_cerrados_con_vivas: 0 } }),
    vigilante: medida({ pendientes: 1, aceptadas_sin_story: 0, productos: [] }),
    declarados: medida({ lista: [{ id: 'GHSA-xxxx', review_before: '2026-10-25' }] }),
    decisiones: medida({
      items: [
        { fuente: 'dependencias', rubro: 'nuevos', id: '0da8b2f2', titulo: 'paquete-a', pr: 5255 },
        { fuente: 'dependencias', rubro: 'nuevos', id: '171bed99', titulo: 'paquete-b', pr: null },
        { fuente: 'vigilante', rubro: 'pendientes', id: '2026-10-16-tienda-58d02289', titulo: 'tienda · deriva', pr: 4669 },
      ],
    }),
  };
}

test('Decisiones_PorFicha_EnlaceAlPedidoExacto', () => {
  const ado = decisions.decisiones(modelo(), { operationsRepo: `${ADO}.git` });
  const una = ado.find((d) => d.id === '0da8b2f2');
  assert.strictEqual(una.enlace, `${ADO}/pullrequest/5255`, 'Azure DevOps: el pedido de esa ficha');
  assert.strictEqual(una.fuente, 'dependencias');
  assert.strictEqual(una.sinLugar, null);
  const gh = decisions.decisiones(modelo(), { operationsRepo: GH });
  assert.strictEqual(gh.find((d) => d.id === '2026-10-16-tienda-58d02289').enlace, `${GH}/pull/4669`, 'GitHub: /pull/<n>');
});

test('Decisiones_FichaSinPr_ApareceConElPorQue', () => {
  const ds = decisions.decisiones(modelo(), { operationsRepo: ADO });
  const sin = ds.find((d) => d.id === '171bed99');
  assert.ok(sin, 'la ficha sin pedido se lista igual');
  assert.strictEqual(sin.enlace, null);
  assert.strictEqual(sin.sinLugar, 'sin_pedido');
  // sin una dirección https del repo de operaciones, ninguna lleva enlace y todas dicen por qué
  for (const d of decisions.decisiones(modelo(), { operationsRepo: 'ssh://ssh.dev.azure.com/v3/acme/arnes/operaciones' })) {
    assert.strictEqual(d.enlace, null);
    assert.ok(d.sinLugar, d.id);
  }
  assert.strictEqual(decisions.decisiones(modelo(), { operationsRepo: 'https://git.example.com/acme/operaciones' })[0].sinLugar, 'plataforma_desconocida');
  assert.match(decisions.fraseSinLugar('sin_pedido', 'es'), /pull request/);
});

// una aceptada ya se decidió y la noche no le abre otro pedido: no dice «la noche lo abre», lleva a su tarea
test('Decisiones_AceptadaSinPr_SeSigueEnSuTarea', () => {
  const m = modelo();
  m.dependencias.rubros.aceptadas_sin_resolver = 1;
  m.decisiones.items.push({ fuente: 'dependencias', rubro: 'aceptadas_sin_resolver', id: '9abc1234', titulo: 'paquete-c', pr: null });
  // 🔴 Falla con: una aceptada sin tarea que dice «se sigue en su tarea», o una con tarea que no dice cuál
  let d = decisions.decisiones(m, { operationsRepo: ADO }).find((x) => x.id === '9abc1234');
  assert.deepStrictEqual([d.enlace, d.sinLugar], [null, 'decidida_sin_tarea']);
  m.decisiones.items.at(-1).conTarea = true;
  m.decisiones.items.at(-1).tareas = [5593];
  d = decisions.decisiones(m, { operationsRepo: ADO }).find((x) => x.id === '9abc1234');
  assert.deepStrictEqual([d.enlace, d.sinLugar, d.tareas], [null, 'en_su_tarea', [5593]]);
  const lista = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA });
  assert.match(lista, /se sigue en la tarea 5593/, 'dice en qué tarea');
  // todas las aceptadas ya decididas: la ficha es de seguimiento, no pide decidir
  const fila = views.filasInicioMantenedor(m, { ahora: AHORA, enlaceOperaciones: ADO }).find((f) => f.clave === 'dependencias_aceptadas_sin_resolver');
  assert.strictEqual(fila.seguimiento, true);
  // sin repo navegable también: el lugar es Mantenimiento, no el repo de operaciones
  assert.strictEqual(decisions.decisiones(m, { operationsRepo: null }).find((x) => x.id === '9abc1234').sinLugar, 'en_su_tarea');
  // una nueva sin pedido sigue esperando a la noche
  assert.strictEqual(decisions.decisiones(m, { operationsRepo: ADO }).find((x) => x.id === '171bed99').sinLugar, 'sin_pedido');
  const html = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA });
  const seccion = html.split('id="decidir-dependencias_aceptadas_sin_resolver"')[1].split('</section>')[0];
  // la fila en dos partes, para que la grilla alinee todas: el enlace adelante y el texto después
  // la forma de todas las listas: el seguimiento adelante, después el id de la ficha y el paquete
  assert.match(seccion, /<li><a href="\/mantenimiento">[^<]+<\/a><span>9abc1234 · paquete-c<\/span><\/li>/);
  assert.doesNotMatch(seccion, /la noche lo abre/);
});

// 🔴 Falla con (F21-alto-5, recorrido del sitio real 3/12): Inicio pedía decidir 2 del vigilante que ya tenían su
//    decisión en main (Mantenimiento: «Te toca decidir (0)»), y la de un pull request cerrado decía «la noche lo abre en
//    su próxima vuelta» desde hacía 10 semanas: la noche no reabre un pedido cerrado; esa ficha se decide en Mantenimiento.
test('F21-5 Inicio_VigilanteDecididoEnMain_NoSeCuentaNiSeLista', (t) => {
  const clon = fs.mkdtempSync(path.join(os.tmpdir(), 'decisiones-'));
  t.after(() => fs.rmSync(clon, { recursive: true, force: true }));
  const escribir = (rel, cont) => { const p = path.join(clon, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof cont === 'string' ? cont : JSON.stringify(cont)); };
  escribir(`.dashboard/vigilante/vigilante-${HOY}.json`, { resumen: { rubros: { pendientes: { valor: [
    { id: 'v-decidida', producto: 'tienda', regla: 'deriva' }, { id: 'v-cerrado', producto: 'tienda', regla: 'deriva' }, { id: 'v-abierto', producto: 'caja', regla: 'goteo' }] },
  aceptadas_sin_story: { valor: [] } } } });
  escribir('inbox/watcher/pending/v-decidida.yaml', 'id: v-decidida\nveredicto: pendiente\n');
  escribir('inbox/watcher/decisions/v-decidida.json', { fuente: 'vigilante', id: 'v-decidida', accion: 'arreglar', quien: 'lead@acme.example', el: HOY });
  escribir('inbox/watcher/pending/v-cerrado.yaml', 'id: v-cerrado\nveredicto: pendiente\npr_cerrado: 2026-09-30\n');
  escribir('inbox/watcher/pending/v-abierto.yaml', 'id: v-abierto\nveredicto: pendiente\npr: 4669\n');
  const m = sources.construirDesdeClon(clon, { ahora: AHORA });
  assert.strictEqual(m.vigilante.pendientes, 2, 'la decidida en main ya no espera a nadie');
  const ds = decisions.decisiones(m, { operationsRepo: ADO }).filter((d) => d.fuente === 'vigilante');
  assert.deepStrictEqual(ds.map((d) => `${d.id}:${d.sinLugar}`).sort(), ['v-abierto:null', 'v-cerrado:en_mantenimiento']);
  const seccion = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA }).split('id="decidir-vigilante_pendientes"')[1].split('</section>')[0];
  assert.match(seccion, /<li><a href="\/mantenimiento">se decide en Mantenimiento<\/a><span>v-cerrado · tienda · deriva<\/span><\/li>/);
  assert.doesNotMatch(seccion, /la noche lo abre|v-decidida/);
});

test('Decisiones_FuenteAbierta_SeListaIgual', () => {
  const m = modelo();
  m.decisiones.items.push({ fuente: 'ejecuciones', rubro: 'pendientes', id: 'e-1', titulo: 'una ejecución', pr: 77 });
  const e = decisions.decisiones(m, { operationsRepo: ADO }).find((d) => d.id === 'e-1');
  assert.ok(e, 'una fuente que el sitio todavía no dibuja se devuelve igual');
  assert.strictEqual(e.enlace, `${ADO}/pullrequest/77`);
  // sin la lista medida: nada, nunca un renglón inventado
  assert.deepStrictEqual(decisions.decisiones({ decisiones: { estado: 'no_medido', codigo: 'sin_foto' } }, { operationsRepo: ADO }), []);
});

test('Inicio_NingunaTarjetaALaPortada', () => {
  const filas = views.filasInicioMantenedor(modelo(), { ahora: AHORA, enlaceOperaciones: ADO });
  for (const f of filas) assert.notStrictEqual(f.enlace, ADO, `${f.clave} no lleva a la portada`);
  const dep = filas.find((f) => f.clave === 'dependencias_por_decidir');
  // las dependencias se deciden en Mantenimiento, una fila por ficha con Aceptar o Rechazar
  assert.strictEqual(dep.enlace, '/mantenimiento');
  assert.strictEqual(filas.find((f) => f.clave === 'vigilante_pendientes').enlace, '#decidir-vigilante_pendientes');
  // la lista a la que lleva: un renglón por ficha, con el enlace a su pedido o el motivo
  const html = views.listasDeDecision(modelo(), { enlaceOperaciones: ADO });
  // las nuevas de anoche no tienen lista propia: todas las que esperan están en Mantenimiento
  assert.doesNotMatch(html, /id="decidir-dependencias_nuevas"/);
  assert.match(html, /id="decidir-vigilante_pendientes"[\s\S]*pullrequest\/4669/);
});

test('Inicio_SinRepoNavegable_LaListaLoDice', () => {
  const html = views.listasDeDecision(modelo(), { enlaceOperaciones: null });
  assert.doesNotMatch(html, /href=/, 'sin dirección navegable no se inventa un enlace');
  assert.match(html, /no tiene una dirección https/i);
});

test('Inicio_Declarados_DicenDondeSeDecidenSinEnlace', () => {
  const filas = views.filasInicioMantenedor(modelo(), { ahora: AHORA, enlaceOperaciones: ADO });
  const dec = filas.find((f) => f.clave === 'declarados_por_vencer');
  assert.strictEqual(dec.enlace, '#decidir-declarados_por_vencer');
  // 🔴 Falla con: un dato declarado ya vencido que dice «vence el», o el texto que manda al archivo de deudas de
  //    vulnerabilidades: los datos declarados viven en scripts/nightly/dashboard/declared.json del repo de operaciones.
  const m = modelo();
  m.declarados.lista.push({ id: 'incidentes-por-maquina', review_before: '2026-10-19' });
  const html = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA });
  const seccion = html.split('id="decidir-declarados_por_vencer"')[1].split('</section>')[0];
  assert.match(seccion, /scripts\/nightly\/dashboard\/declared\.json/, 'dice dónde se decide');
  assert.doesNotMatch(seccion, /pending-vulnerabilities/);
  assert.match(seccion, /GHSA-xxxx · vence el 2026-10-25/, 'y lista lo que vence');
  assert.match(seccion, /incidentes-por-maquina · venció el 2026-10-19/, 'lo vencido dice que venció');
  assert.doesNotMatch(seccion, /href=/, 'sin enlace: no hay un pedido');
});

test('Fuentes_LeeElPedidoDeCadaFicha', (t) => {
  const clon = fs.mkdtempSync(path.join(os.tmpdir(), 'decisiones-'));
  t.after(() => fs.rmSync(clon, { recursive: true, force: true }));
  const escribir = (rel, cont) => { const p = path.join(clon, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof cont === 'string' ? cont : JSON.stringify(cont)); };
  escribir(`.dashboard/dependencias/dependencias-${HOY}.json`, { resumen: { rubros: {
    nuevos: { valor: [{ id: '0da8b2f2', paquete: 'paquete-a' }, { id: '171bed99', paquete: 'paquete-b' }, { id: '../afuera', paquete: 'x' }] },
    aceptadas_sin_resolver: { valor: [] }, rechazadas_sin_deuda: { valor: [] }, pedidos_cerrados_con_vivas: { valor: [] } } } });
  escribir(`.dashboard/vigilante/vigilante-${HOY}.json`, { resumen: { rubros: { pendientes: { valor: [{ id: '2026-10-16-tienda-58d02289', producto: 'tienda', regla: 'deriva' }] }, aceptadas_sin_story: { valor: [] } } } });
  escribir('inbox/dependencies/pending/0da8b2f2.yaml', 'id: 0da8b2f2\nveredicto: pendiente\npr: 5255\n');
  escribir('inbox/dependencies/pending/171bed99.yaml', 'id: 171bed99\nveredicto: pendiente\n');
  escribir('inbox/watcher/pending/2026-10-16-tienda-58d02289.yaml', 'id: x\npr: 4669\n');
  const m = sources.construirDesdeClon(clon, { ahora: AHORA });
  assert.strictEqual(m.decisiones.estado, 'medido');
  const por = Object.fromEntries(m.decisiones.items.map((d) => [d.id, d]));
  assert.strictEqual(por['0da8b2f2'].pr, 5255);
  assert.strictEqual(por['0da8b2f2'].titulo, 'paquete-a');
  assert.strictEqual(por['171bed99'].pr, null, 'sin pr: en la ficha');
  assert.strictEqual(por['2026-10-16-tienda-58d02289'].pr, 4669);
  assert.strictEqual(por['2026-10-16-tienda-58d02289'].fuente, 'vigilante');
  assert.ok(!por['../afuera'], 'un id con forma de ruta no se lee');
  // el conteo de siempre no cambia
  assert.strictEqual(m.dependencias.rubros.nuevos, 3);
});

test('8.101-Decisiones_SinRemotoComoHoy_ConRemotoEnlaza', () => {
  const resumen = (ds) => ds.map((d) => `${d.id}:${d.enlace}:${d.sinLugar}`);
  // sin `remoto`, y con `remoto: null`, exactamente lo de hoy en cada caso
  for (const operationsRepo of [`${ADO}.git`, GH, 'https://git.example.com/acme/operaciones', 'ssh://ssh.dev.azure.com/v3/acme/arnes/operaciones', null]) {
    assert.deepStrictEqual(resumen(decisions.decisiones(modelo(), { operationsRepo, remoto: null })), resumen(decisions.decisiones(modelo(), { operationsRepo })), String(operationsRepo));
  }
  assert.strictEqual(decisions.decisiones(modelo(), { operationsRepo: 'https://dev.azure.example/acme/Producto%20X/_git/operaciones' })[0].sinLugar, 'plataforma_desconocida');
  // con el remoto ya resuelto (el que declara la plataforma de ejemplo), cada renglón con su pedido
  const remoto = { platform: 'azure', web: 'https://dev.azure.example/acme/Producto%20X/_git/operaciones' };
  const ds = decisions.decisiones(modelo(), { operationsRepo: remoto.web, remoto });
  assert.strictEqual(ds.find((d) => d.id === '0da8b2f2').enlace, `${remoto.web}/pullrequest/5255`);
  assert.strictEqual(ds.find((d) => d.id === '171bed99').sinLugar, 'sin_pedido', 'una ficha sin pedido sigue diciendo por qué');
  const gh = decisions.decisiones(modelo(), { operationsRepo: GH, remoto: { platform: 'github', web: `${GH}.git` } });
  assert.strictEqual(gh.find((d) => d.id === '2026-10-16-tienda-58d02289').enlace, `${GH}/pull/4669`);
  // un remoto sin plataforma no inventa un enlace
  assert.strictEqual(decisions.decisiones(modelo(), { operationsRepo: remoto.web, remoto: { platform: null, web: remoto.web } })[0].sinLugar, 'plataforma_desconocida');
});

/** Una aceptada como la arma sources.js, con lo que anota su ficha. */
const aceptada = (id, extra) => ({ fuente: 'dependencias', rubro: 'aceptadas_sin_resolver', id, titulo: `paquete-${id}`, pr: null, prCerrado: false, conTarea: false, severidad: 'high', noches: 1, ...extra });
const conAceptadas = (...items) => { const m = modelo(); m.decisiones.items = items; return m; };

// el pull request se abandonó y nadie le creó una tarea: no se muestra como su seguimiento
test('Decisiones_PrCerradoSinTarea_NadieLoSigueYVaPrimero', () => {
  const m = conAceptadas(aceptada('aaaa0001', { severidad: 'critical', noches: 7, conTarea: true }), aceptada('ffff0002', { pr: 42, prCerrado: true, severidad: 'low' }));
  const ds = decisions.decisiones(m, { operationsRepo: ADO });
  assert.deepStrictEqual(ds.map((d) => `${d.id}:${d.sinLugar}:${d.enlace}`), ['ffff0002:nadie_lo_sigue:null', 'aaaa0001:en_su_tarea:null'], 'sale primero aunque sea baja');
  const html = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA });
  const seccion = html.split('id="decidir-dependencias_aceptadas_sin_resolver"')[1].split('</section>')[0];
  assert.match(seccion, /<li><span class="li-marca"><\/span><span>ffff0002 · paquete-ffff0002 · baja · 1 noche · pull request #42 cerrado sin resolver: nadie lo sigue<\/span><\/li>/);
  assert.doesNotMatch(seccion, /pullrequest\/42/, 'el pull request cerrado no es un enlace a su seguimiento');
  assert.ok(seccion.indexOf('ffff0002') < seccion.indexOf('aaaa0001'), 'en la página también va primero');
  assert.match(decisions.fraseSinLugar('nadie_lo_sigue', 'en', { n: 42 }), /#42 closed without a fix: nobody follows it/);
});

// la noche anota el pull request cerrado y crea las tareas en el mismo paso: la ficha se sigue en sus tareas
test('Decisiones_PrCerradoConTarea_SeSigueEnSuTarea', () => {
  const m = conAceptadas(aceptada('dddd0005', { pr: 42, prCerrado: true, conTarea: true }), aceptada('bbbb0003', { pr: 57 }));
  const ds = decisions.decisiones(m, { operationsRepo: ADO });
  assert.deepStrictEqual([ds.find((d) => d.id === 'dddd0005').sinLugar, ds.find((d) => d.id === 'dddd0005').enlace], ['en_su_tarea', null]);
  // un pull request todavía abierto sigue siendo su lugar
  assert.strictEqual(ds.find((d) => d.id === 'bbbb0003').enlace, `${ADO}/pullrequest/57`);
  const html = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA });
  assert.match(html, /<li><a href="\/mantenimiento">[^<]+<\/a><span>dddd0005 · paquete-dddd0005 · alta · 1 noche<\/span><\/li>/);
  assert.doesNotMatch(html, /pull request #42/);
  // las otras colas no cambian: un pull request cerrado de otra lista no se reinterpreta
  const nueva = decisions.decisiones(conAceptadas({ ...aceptada('cccc0004', { pr: 43, prCerrado: true }), rubro: 'nuevos' }), { operationsRepo: ADO })[0];
  assert.strictEqual(nueva.enlace, `${ADO}/pullrequest/43`);
});

test('Decisiones_Orden_NadieGravedadNoches', () => {
  const m = conAceptadas(
    aceptada('a-baja', { severidad: 'low', noches: 9, conTarea: true }),
    aceptada('a-media', { severidad: 'moderate', noches: 9, conTarea: true }),
    aceptada('a-alta-1', { severidad: 'high', noches: 1, conTarea: true }),
    aceptada('a-alta-7', { severidad: 'high', noches: 7, conTarea: true }),
    aceptada('a-critica', { severidad: 'critical', noches: 2, conTarea: true }),
    aceptada('a-sin-gravedad', { severidad: null, noches: 30, conTarea: true }),
    aceptada('z-nadie-alta', { pr: 1, prCerrado: true, severidad: 'high', noches: 1 }),
    aceptada('y-nadie-critica', { pr: 2, prCerrado: true, severidad: 'critical', noches: 1 }),
  );
  assert.deepStrictEqual(decisions.decisiones(m, { operationsRepo: ADO }).map((d) => d.id),
    ['y-nadie-critica', 'z-nadie-alta', 'a-critica', 'a-alta-7', 'a-alta-1', 'a-media', 'a-baja', 'a-sin-gravedad']);
  // a igualdad de todo, por id: el orden no depende del orden de la foto
  const iguales = [aceptada('b2'), aceptada('b1')];
  assert.deepStrictEqual(decisions.decisiones(conAceptadas(...iguales), {}).map((d) => d.id), ['b1', 'b2']);
  assert.deepStrictEqual(decisions.decisiones(conAceptadas(...iguales.reverse()), {}).map((d) => d.id), ['b1', 'b2']);
});

test('Fuentes_LeeElSeguimientoDeLaFicha', (t) => {
  const clon = fs.mkdtempSync(path.join(os.tmpdir(), 'decisiones-'));
  t.after(() => fs.rmSync(clon, { recursive: true, force: true }));
  const escribir = (rel, cont) => { const p = path.join(clon, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof cont === 'string' ? cont : JSON.stringify(cont)); };
  escribir(`.dashboard/dependencias/dependencias-${HOY}.json`, { resumen: { rubros: {
    nuevos: { valor: [] }, rechazadas_sin_deuda: { valor: [] }, pedidos_cerrados_con_vivas: { valor: [] },
    aceptadas_sin_resolver: { valor: [{ id: 'dddd0005', paquete: 'paquete-d' }, { id: 'eeee0006', paquete: 'paquete-e' }, { id: '9abc1234', paquete: 'otro' }] } } } });
  // como la ficha real: pull request cerrado y sus tareas por proyecto
  escribir('inbox/dependencies/promoted/dddd0005.yaml', 'id: dddd0005\npaquete: paquete-d\nseveridad: high\nnoches: 7\npr: 42\npr_cerrado: 2026-10-29\nrepos:\n  - A/b\npedidos:\n  - Proyecto A: 11\n  - Proyecto B: 12\nasignados:\n  - 11: alguien\n');
  // pull request cerrado y la lista de tareas vacía
  escribir('inbox/dependencies/promoted/eeee0006.yaml', 'id: eeee0006\nseveridad: critical\nnoches: 3\npr: 31\npr_cerrado: 2026-10-29\npedidos:\nasignados:\n  - 31: alguien\n');
  escribir('inbox/dependencies/promoted/9abc1234.yaml', 'id: 9abc1234\nseveridad: low\n');
  const m = sources.construirDesdeClon(clon, { ahora: AHORA });
  const por = Object.fromEntries(m.decisiones.items.map((d) => [d.id, d]));
  assert.deepStrictEqual([por['dddd0005'].pr, por['dddd0005'].prCerrado, por['dddd0005'].conTarea, por['dddd0005'].severidad, por['dddd0005'].noches], [42, true, true, 'high', 7]);
  assert.deepStrictEqual([por['eeee0006'].prCerrado, por['eeee0006'].conTarea], [true, false], 'los asignados no son tareas');
  assert.deepStrictEqual([por['9abc1234'].pr, por['9abc1234'].prCerrado, por['9abc1234'].conTarea, por['9abc1234'].noches], [null, false, false, null]);
  const ds = decisions.decisiones(m, { operationsRepo: ADO });
  assert.deepStrictEqual(ds.map((d) => `${d.id}:${d.sinLugar}`), ['eeee0006:nadie_lo_sigue', 'dddd0005:en_su_tarea', '9abc1234:decidida_sin_tarea']);
  // las tareas de la ficha, por número
  assert.deepStrictEqual(ds.find((d) => d.id === 'dddd0005').tareas, [11, 12]);
});

// el orden se entiende al leer: cada fila dice su gravedad y cuántas noches lleva
test('Inicio_CadaFilaDiceSuGravedadYSusNoches', () => {
  const m = conAceptadas(
    aceptada('a1', { severidad: 'critical', noches: 7, conTarea: true }),
    aceptada('a2', { severidad: 'moderate', noches: 1, conTarea: true }),
    aceptada('a3', { severidad: 'rara', noches: null, conTarea: true }),
  );
  const seccion = (idioma) => views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA, idioma })
    .split('id="decidir-dependencias_aceptadas_sin_resolver"')[1].split('</section>')[0];
  const es = seccion('es');
  assert.match(es, /<a href="\/mantenimiento">[^<]+<\/a><span>a1 · paquete-a1 · crítica · 7 noches<\/span>/);
  assert.match(es, /<span>a2 · paquete-a2 · media · 1 noche<\/span>/,'una noche, en singular; «moderate» es media');
  assert.match(es, /<span>a3 · paquete-a3<\/span>/, 'sin gravedad reconocida ni noches, no se inventan');
  assert.match(seccion('en'), /<a href="\/mantenimiento">[^<]+<\/a><span>a1 · paquete-a1 · critical · 7 nights<\/span>/);
  assert.deepStrictEqual(['critical', 'CRÍTICA', 'high', 'moderate', 'baja', 'rara', null].map(decisions.gravedadNormal), ['critical', 'critical', 'high', 'medium', 'low', null, null]);
});

// 🔴 Falla con: la ficha «Tareas cerradas con la vulnerabilidad viva» enlazaba el pull request de la ficha (el que abrió
//    la noche al detectarla), no la tarea que se cerró. Habla de una tarea y lleva a otra cosa (A91, recorrido F21).
test('A91 Decisiones_TareaCerradaConVivas_NombraLaTareaYNoElPullRequest', (t) => {
  const clon = fs.mkdtempSync(path.join(os.tmpdir(), 'decisiones-'));
  t.after(() => fs.rmSync(clon, { recursive: true, force: true }));
  const escribir = (rel, cont) => { const p = path.join(clon, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, typeof cont === 'string' ? cont : JSON.stringify(cont)); };
  // la forma con que la escribe la noche (daily-summary.js: ficha, proyecto, pedido, clase)
  escribir(`.dashboard/dependencias/dependencias-${HOY}.json`, { resumen: { rubros: {
    nuevos: { valor: [] }, aceptadas_sin_resolver: { valor: [] }, rechazadas_sin_deuda: { valor: [] },
    pedidos_cerrados_con_vivas: { valor: [{ ficha: 'aa11bb22', proyecto: 'Producto X', pedido: 4321, clase: 'arreglado' }] } } } });
  escribir('inbox/dependencies/promoted/aa11bb22.yaml', 'id: aa11bb22\nveredicto: util\npaquete: pkg-cuatro\nseveridad: high\nnoches: 6\npr: 204\npedidos:\n  - Producto X: 4321\n');
  const m = sources.construirDesdeClon(clon, { ahora: AHORA });
  const d = decisions.decisiones(m, { operationsRepo: ADO }).find((x) => x.rubro === 'pedidos_cerrados_con_vivas');
  assert.ok(d, 'la ficha está en la lista');
  assert.strictEqual(d.enlace, null, 'no lleva al pull request de la ficha');
  assert.strictEqual(d.sinLugar, 'tarea_cerrada');
  const html = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA });
  const seccion = html.split('id="decidir-pedidos_cerrados_con_vivas"')[1].split('</section>')[0];
  assert.doesNotMatch(seccion, /pull request/i, 'no habla de un pull request');
  assert.match(seccion, /4321/, 'nombra la tarea que se cerró');
  assert.match(seccion, /Producto X/, 'con su proyecto');
});

// 🔴 Falla con (A121, recorrido F21): en el Inicio, la lista de dependencias aceptadas se armaba distinto que las demás
//    —«pkg-dos · media · 5 noches — pull request #202» con el id suelto a la derecha— y las otras empiezan con el enlace
//    y llevan el id adelante («f3 · pkg-tres…»). Decisión del dueño: la misma forma en todas las listas.
test('A121 Inicio_LasAceptadasConLaFormaDeLasDemasListas', () => {
  const m = conAceptadas(aceptada('f2', { pr: 202, severidad: 'medium', noches: 5, titulo: 'pkg-dos' }), aceptada('f5', { conTarea: true, titulo: 'pkg-cinco' }));
  m.decisiones.items.push({ fuente: 'dependencias', rubro: 'rechazadas_sin_deuda', id: 'f3', titulo: 'pkg-tres', pr: 203, severidad: 'low', noches: 8 });
  m.dependencias.rubros.rechazadas_sin_deuda = 1;
  const html = views.listasDeDecision(m, { enlaceOperaciones: ADO, ahora: AHORA });
  const de = (clave) => html.split(`id="decidir-dependencias_${clave}"`)[1].split('</section>')[0];
  const forma = (li) => li.replace(/>[^<]+</g, '><').replace(/href="[^"]*"/g, 'href');
  const aceptadas = de('aceptadas_sin_resolver').match(/<li>.*?<\/li>/g) || [];
  const nuevos = de('rechazadas_sin_deuda').match(/<li>.*?<\/li>/g) || [];
  assert.ok(aceptadas.length === 2 && nuevos.length === 1, 'hay de las dos listas');
  const conPedido = aceptadas.find((li) => li.includes('#202'));
  assert.strictEqual(forma(conPedido), forma(nuevos[0]), `la aceptada con pedido tiene la forma de las demás: ${conPedido}`);
  assert.match(conPedido, /<span>f2 · pkg-dos · /, 'el id adelante, como en las demás');
  assert.doesNotMatch(de('aceptadas_sin_resolver'), /class="muted">f2</, 'el id no queda suelto a la derecha');
});

// 🔴 Falla con: el mismo paquete aceptado dos veces («cross-spawn» y «cross-spawn»), sin decir de qué repo es cada uno
test('F21-b Decisiones_MismoPaquete_ConSuRepo', () => {
  const D = require(path.join(__dirname, '..', 'site', 'decisions.js'));
  const titulo = D._tituloDe || D.tituloDe;
  assert.strictEqual(typeof titulo, 'function', 'decisions.js exporta tituloDe');
  assert.strictEqual(titulo('dependencias', { paquete: 'cross-spawn', repos: ['acme/api', 'acme/web'] }), 'cross-spawn (api, web)');
  assert.strictEqual(titulo('dependencias', { paquete: 'cross-spawn' }), 'cross-spawn', 'una foto de antes, sin repos');
  assert.strictEqual(titulo('dependencias', { paquete: 'x', repos: ['a', 'b', 'c', 'd', 'e'] }), 'x (a, b, c y 2 más)');
});
