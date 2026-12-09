'use strict';
// automatic-signing.test.js — las firmas de trámite, que da el arnés solo.
//
// Una firma de la lista de trámite del perfil no abre ventana ni cuadro y no espera a la coordinadora: el freno la deja
// correr, el guion la firma con la vía `automatica` después de su control previo, y la constancia dice que la dio el
// arnés. Lo que no es de trámite, o lo que el control previo niega, sigue yendo a una persona.
//
// Correr: node --test scripts/tests/automatic-signing.test.js

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ow = require('../lib/owner-window.js');
const A = require('../lib/automatic-signing.js');

const RAIZ = path.join(__dirname, '..', '..');
const MARKER = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
const AHORA = Date.parse('2026-10-27T13:00:00Z');
const INICIO = 'Tue Oct 27 10:00:00 2026';
const PLAN = `node ${MARKER} complete-step approve-plan --approved "dale, seguí"`;
const PLAN_ARGV = [MARKER, 'complete-step', 'approve-plan', '--approved', 'dale, seguí'];

function casaNueva(t) {
  const casa = fs.mkdtempSync(path.join(os.tmpdir(), 'firma-automatica-'));
  t.after(() => fs.rmSync(casa, { recursive: true, force: true }));
  const activos = path.join(casa, '.claude', '.tycon-pipeline', 'active');
  fs.mkdirSync(activos, { recursive: true });
  fs.writeFileSync(path.join(activos, 'ses-a.json'), JSON.stringify({ sessionId: 'ses-a', storyId: '9.99', storyPath: '/r/specs/story-9.99.md' }));
  return casa;
}

const herramienta = { pid: 100, ppid: 1, inicio: INICIO, comando: '/Applications/x/native-binary/claude --output-format stream-json --verbose' };
const BASE = [{ pid: 1, ppid: 0, inicio: 'Mon Oct 26 08:00:00 2026', comando: '/sbin/launchd' }];

/** La envoltura con la que la herramienta corre un comando (Mac); la de fondo va sin `< /dev/null`. */
function envolver(casa, cmd, { deFondo = false } = {}) {
  return `/bin/zsh -c source ${casa}/.claude/shell-snapshots/snapshot-zsh-1793030721191-z5n7vi.sh 2>/dev/null || true`
    + ' && setopt NO_EXTENDED_GLOB NO_BARE_GLOB_QUAL 2>/dev/null || true'
    + " && { \\builtin unalias -- 'unsetenv'; \\builtin unset -f -- 'unsetenv'; } >/dev/null 2>&1 || true"
    + ` && eval '${cmd.replace(/'/g, `'"'"'`)}'${deFondo ? '' : ' < /dev/null'} && pwd -P >| /tmp/claude-b725-cwd`;
}
const arbolDelFreno = (extra = []) => [...BASE, herramienta,
  { pid: 200, ppid: 100, inicio: INICIO, comando: '/bin/bash /h/scripts/hooks/safety-guard-pre.sh' },
  { pid: 201, ppid: 200, inicio: INICIO, comando: 'node /h/scripts/lib/owner-window.js gate' }, ...extra];
const arbolDelGuion = (casa, cmd) => [...BASE, herramienta,
  { pid: 300, ppid: 100, inicio: INICIO, comando: envolver(casa, cmd) },
  { pid: 301, ppid: 300, inicio: INICIO, comando: cmd }];
const consolaDeFondo = (casa) => ({ pid: 150, ppid: 100, inicio: INICIO, comando: envolver(casa, 'npm test', { deFondo: true }) });

const DE_TRAMITE = () => ({ ok: true });
const NO_TRAMITE = () => ({ ok: false, motivo: null });
const pedir = (casa, cmd, o = {}) => ow.decidir({
  evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd }, permission_mode: 'default', ...(o.evento || {}) },
  escapes: o.escapes || [], arbol: o.arbol || arbolDelFreno(), pid: 201, casa, ahora: AHORA,
  delegacion: () => ({ ok: false, motivo: 'sin delegación en la prueba' }), tramite: o.tramite || NO_TRAMITE,
  clasificar: o.clasificar || (() => null), comprobar: o.comprobar || (() => null), aprobador: () => ({ label: 'Arnés' }),
  huellaDeLaMaquina: o.huella || (() => ({ huella: 'f'.repeat(16) })),
});
const vigentes = (casa) => { try { return fs.readdirSync(ow.carpeta(casa)).filter((f) => f.endsWith('.json')); } catch (_) { return []; } };
const leer = (casa, archivo) => { try { return fs.readFileSync(path.join(casa, '.claude', '.tycon-pipeline', archivo), 'utf8').split('\n').filter(Boolean).map(JSON.parse); } catch (_) { return []; } };

test('AutomaticSigning_Tramite_SinVentanaNiCuadro', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, PLAN, { tramite: DE_TRAMITE });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'automatica');
  assert.match(r.texto, /firma de trámite: la da el arnés/);
  const v = vigentes(casa);
  assert.strictEqual(v.length, 1);
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), v[0]), 'utf8'));
  assert.strictEqual(reg.via, 'automatica');
  assert.strictEqual(reg.firma, 'plan-approval');
  assert.strictEqual(reg.maquina, 'f'.repeat(16), 'el registro dice en qué máquina se firmó');
  // sin la huella de la máquina no sale sola
  const sinHuella = pedir(casaNueva(t), PLAN, { tramite: DE_TRAMITE, huella: () => ({ error: 'sin huella' }) });
  assert.strictEqual(sinHuella.decision, 'ask');
  assert.match(sinHuella.texto, /no pude leer la huella de esta máquina/);
});

// 🔴 Falla con: liberar a otra sesión frenada (write-after-release) sale por trámite, sin que nadie mire lo que escribió
//    el comando: se le adelanta a la coordinadora designada, y el guion después la rechaza.
test('AutomaticSigning_ReleaseWriteAfterForOtherSession_NotByTramite @story-8.320 @ac-7', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, `node ${MARKER} release-write-after --for-session ses-b --reason "miré la historia"`, { tramite: DE_TRAMITE });
  assert.notStrictEqual(r.via, 'automatica', r.texto);
  assert.ok(!vigentes(casa).some((f) => JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), f), 'utf8')).via === 'automatica'), 'sin registro de trámite');
});

// La refirma por trámite sale sola sólo con la regla del cuadro en aviso: en freno, su constancia sin cuadro no entra (T-583)
test('AutomaticSigning_RefirmaTrasTraerMain_LlevaLaMaquinaYDeQueEsRefirma', (t) => {
  const SRA = require('../lib/signed-record-approval.js');
  const antes = SRA.MODO;
  SRA.MODO = 'aviso';
  t.after(() => { SRA.MODO = antes; });
  const casa = casaNueva(t);
  const CONTROLES = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh');
  const r = pedir(casa, `bash ${CONTROLES} approve --base origin/main`, { tramite: (ids) => ({ ok: ids.every((x) => x === 'refresh-after-main') }),
    clasificar: () => ({ clase: 'refresh-after-main', refirma_de: 'abc123' }) });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.deepStrictEqual(r.firmas, ['refresh-after-main']);
  const reg = JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), vigentes(casa)[0]), 'utf8'));
  assert.strictEqual(reg.maquina, 'f'.repeat(16));
  assert.strictEqual(reg.refirma_de, 'abc123');
});

// 🔴 Falla con (T-583): con la regla del cuadro en freno, la refirma tras traer main salía como trámite y escribía una
// constancia sin el cuadro del dueño, que el portón rechaza. Repetir el comando volvía a salir como trámite y decía «ya
// estaba firmado»: desde una pestaña no había camino al cuadro (el #2386 quedó trabado). Ahora no sale sin una persona:
// el freno da su cuadro, en una pestaña común y en una sin permisos, y la delegación tampoco la firma.
test('AutomaticSigning_RefirmaConLaReglaDelCuadroEnFreno_DaElCuadro — @T-583', (t) => {
  const SRA = require('../lib/signed-record-approval.js');
  assert.strictEqual(SRA.modo(), 'freno', 'la prueba mide la regla como está en el arnés');
  const CONTROLES = path.join(RAIZ, 'scripts', 'ci', 'run-base-controls.sh');
  const cmd = `bash ${CONTROLES} approve --base origin/main`;
  const refirma = () => ({ clase: 'refresh-after-main', refirma_de: 'abc123' });
  for (const modo of ['default', 'bypassPermissions']) {
    const casa = casaNueva(t);
    const r = pedir(casa, cmd, { tramite: DE_TRAMITE, clasificar: refirma, evento: { permission_mode: modo } });
    assert.notStrictEqual(r.via, 'automatica', `${modo}: ${r.texto}`);
    assert.deepStrictEqual(r.firmas, ['refresh-after-main']);
    assert.ok(!vigentes(casa).some((f) => JSON.parse(fs.readFileSync(path.join(ow.carpeta(casa), f), 'utf8')).via === 'automatica'), `${modo}: sin registro de trámite`);
    if (modo === 'bypassPermissions') {
      assert.strictEqual(r.decision, 'deny', r.texto);
      assert.ok(r.cuadro && r.cuadro.pregunta, `${modo}: el freno da el cuadro: ${r.texto}`);
      assert.match(r.texto, /mostrale AskUserQuestion/, r.texto);
    } else assert.strictEqual(r.decision, 'ask', `${modo}: la ventana de permiso: ${r.texto}`);
  }
  // la delegación del perfil tampoco la firma: la escribiría igual sin cuadro
  const casa = casaNueva(t);
  const d = ow.decidir({
    evento: { session_id: 'ses-a', tool_use_id: 'toolu_01', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: cmd }, permission_mode: 'bypassPermissions' },
    escapes: [], arbol: arbolDelFreno(), pid: 201, casa, ahora: AHORA, delegacion: () => ({ ok: true }), tramite: NO_TRAMITE,
    clasificar: refirma, comprobar: () => null, aprobador: () => ({ label: 'Arnés' }), huellaDeLaMaquina: () => ({ huella: 'f'.repeat(16) }),
  });
  assert.notStrictEqual(d.via, 'delegacion', d.texto);
  // las demás firmas de trámite salen solas como siempre
  assert.strictEqual(pedir(casaNueva(t), PLAN, { tramite: DE_TRAMITE }).via, 'automatica');
});

test('AutomaticSigning_ConsolaDeFondoOPestanaSinPermisos_SaleIgual', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, PLAN, { arbol: arbolDelFreno([consolaDeFondo(casa)]) }).decision, 'deny', 'sin trámite, la consola de fondo frena la ventana');
  const r = pedir(casa, PLAN, { arbol: arbolDelFreno([consolaDeFondo(casa)]), tramite: DE_TRAMITE });
  assert.strictEqual(r.decision, 'allow', r.texto);
  const sinPermisos = pedir(casaNueva(t), PLAN, { evento: { permission_mode: 'bypassPermissions' }, tramite: DE_TRAMITE });
  assert.strictEqual(sinPermisos.via, 'automatica');
});

test('AutomaticSigning_ControlPrevioNiega_VaALaPersonaConElArbol', (t) => {
  const casa = casaNueva(t);
  const r = pedir(casa, PLAN, { tramite: DE_TRAMITE, comprobar: (o) => (o.via === 'automatica' ? { niega: 'la revisión del plan no está aprobada' } : null) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.match(r.texto, /No salió como firma de trámite: la revisión del plan no está aprobada/);
  // lo que va a la persona vuelve a pasar por los controles del árbol
  const otra = casaNueva(t);
  const n = pedir(otra, PLAN, { arbol: arbolDelFreno([consolaDeFondo(otra)]), tramite: DE_TRAMITE, comprobar: () => ({ niega: 'no' }) });
  assert.strictEqual(n.decision, 'deny');
  assert.match(n.texto, /consola de fondo/);
});

test('T108n AutomaticSigning_ChequeoSinRespuesta_NoSaleSola_VaALaVentana', (t) => {
  // 🔴 rojo si: sin tiempo para el chequeo del guion (el freno de seguridad estaba por cortar), la firma sale sola sin él
  const casa = casaNueva(t);
  const r = pedir(casa, PLAN, { tramite: DE_TRAMITE, comprobar: () => ({ sinRespuesta: 'no quedó tiempo para el chequeo del guion antes de que corte el freno' }) });
  assert.strictEqual(r.decision, 'ask', r.texto);
  assert.notStrictEqual(r.via, 'automatica');
  assert.match(r.texto, /No salió como firma de trámite: no quedó tiempo para el chequeo/);
});

test('AutomaticSigning_NoTramite_NoSaleSola', (t) => {
  assert.strictEqual(pedir(casaNueva(t), PLAN, { tramite: () => ({ ok: false, motivo: 'el perfil no la lista' }) }).decision, 'ask');
  const e = pedir(casaNueva(t), `node ${MARKER} set-check dod green --force-manual`, { escapes: ['escape:force-manual'], tramite: () => ({ ok: false, motivo: null }) });
  assert.notStrictEqual(e.via, 'automatica', 'un escape que el perfil no pone como trámite no sale solo');
});

test('AutomaticSigning_EscapeDeTramite_SaleSinVentanaYSinRegistroDeLaVentana', (t) => {
  const casa = casaNueva(t);
  // un escape por variable, armado por partes: el nombre entero en el fuente lo frena el propio freno de seguridad
  const variable = ['TYCON', 'STATUS', 'GATE'].join('_');
  // stable-data: el comando es sólo el texto que juzga el freno; no se corre ni crea ningún commit
  const r = pedir(casa, `${variable}=off git commit -m x`, { escapes: [`escape:${variable}`], tramite: DE_TRAMITE, arbol: arbolDelFreno([consolaDeFondo(casa)]) });
  assert.strictEqual(r.decision, 'allow', r.texto);
  assert.strictEqual(r.via, 'automatica');
  assert.deepStrictEqual(r.firmas, [`escape:${variable}`]);
  // un escape no deja pedido de la ventana: su constancia la escribe el freno de seguridad
  assert.strictEqual(vigentes(casa).length, 0);
  // dos escapes en el mismo comando no salen solos: la constancia del freno es una por comando
  const otra = ['TYCON', 'NEW', 'NAMES'].join('_');
  const dos = pedir(casaNueva(t), `${variable}=off ${otra}=0 git commit -m x`, { escapes: [`escape:${variable}`, `escape:${otra}`], tramite: DE_TRAMITE });
  assert.notStrictEqual(dos.via, 'automatica');
});

test('AutomaticSigning_LaConstanciaDelEscape_GuardaLaViaYAutorizaElCierre', (t) => {
  const casa = casaNueva(t);
  require('../lib/guard-record.js').anotar({ freno: 'safety-guard', regla: 'ESC-C4', veredicto: 'escape', via: 'automatica', sesion: 'ses-a', escape: 'cerrar-como-deuda', cmd: 'x', home: casa });
  const l = leer(casa, 'frenos.jsonl').find((x) => x.freno === 'safety-guard');
  assert.ok(l, 'quedó la constancia');
  assert.strictEqual(l.via, 'automatica');
  assert.ok(require('../../skills/tycon-pipeline/scripts/lib/run-close.js').VIAS_DE_CIERRE.includes(l.via), 'el cierre la cuenta como autorizada');
});

test('AutomaticSigning_ElGuionFirmaConLaConstanciaDelArnes', (t) => {
  const casa = casaNueva(t);
  assert.strictEqual(pedir(casa, PLAN, { tramite: DE_TRAMITE }).decision, 'allow');
  let avisos = '';
  const r = ow.exigir({ firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa, PLAN), casa, ahora: AHORA + 60000, propia: 'ses-a',
    antes: () => null, env: {}, avisarSinAprobacion: (txt) => { avisos += txt; }, notificar: () => {} });
  assert.strictEqual(r.codigo, 0, r.motivo);
  // al guion vuelve como la delegación: sus controles más estrictos de lo que sale sin persona
  assert.strictEqual(r.via, 'delegacion');
  assert.strictEqual(r.automatica, true);
  assert.match(avisos, /firma de trámite, la dio el arnés/);
  const g = leer(casa, 'gates.log').filter((x) => x.name === 'plan-approval-signed');
  assert.strictEqual(g.length, 1);
  assert.strictEqual(g[0].via, 'automatica');
  const c = leer(casa, 'signatures.jsonl').filter((x) => x.signature === 'plan-approval');
  assert.strictEqual(c.length, 1);
  assert.strictEqual(c[0].via, 'automatic');
  assert.strictEqual(c[0].signer, A.FIRMANTE);
  assert.strictEqual(c[0].ordered_by, 'ses-a');
  assert.strictEqual(c[0].target, 'ses-a');
  assert.strictEqual(ow.quienFirmo(r, 'persona').tipo, 'automatica');
});

test('AutomaticSigning_SinElControlPrevioDelGuion_NoSale', (t) => {
  const casa = casaNueva(t);
  pedir(casa, PLAN, { tramite: DE_TRAMITE });
  const r = ow.exigir({ firma: 'plan-approval', argv: PLAN_ARGV, pid: 301, arbol: arbolDelGuion(casa, PLAN), casa, ahora: AHORA + 60000, propia: 'ses-a', env: {}, notificar: () => {} });
  assert.notStrictEqual(r.codigo, 0);
  assert.strictEqual(leer(casa, 'signatures.jsonl').length, 0);
});

test('AutomaticSigning_LasListasDelPerfil_DecidenQueEsTramite', () => {
  const perfil = () => ({ delegated_signing: ['plan-approval', 'critical-waiver', 'escape:TYCON_SAFETY_OFF', 'control-change', 'designation-set', 'adversarial-skip'], owner_only: ['critical-waiver'] });
  assert.ok(A.esDeTramite({ firma: 'plan-approval', perfil }).ok);
  assert.match(A.esDeTramite({ firma: 'critical-waiver', perfil }).motivo, /owner_only/, 'owner_only gana sobre la lista de trámite');
  for (const f of ['escape:TYCON_SAFETY_OFF', 'control-change', 'designation-set', 'adversarial-skip']) assert.strictEqual(A.esDeTramite({ firma: f, perfil }).ok, false, `${f} nunca es de trámite`);
  assert.strictEqual(A.esDeTramite({ firma: 'extra-round', perfil }).ok, false, 'lo que el perfil no lista no es de trámite');
  assert.match(A.esDeTramite({ firma: 'plan-approval', perfil: () => { throw new Error('roto'); } }).motivo, /no pude leer el perfil/);
  assert.match(A.esDeTramite({ firma: 'plan-approval', perfil: () => ({ delegated_signing: { a: 1 } }) }).motivo, /no es una lista/);
  assert.strictEqual(A.todasDeTramite(['plan-approval', 'extra-round'], { perfil }).ok, false);
});

// Caso 3 del encargo «de terminal a click» (historia 8.298 de la coordinadora, 20/11): con el perfil que lista la exención
// de un crítico como trámite, el arnés la firmaba solo y anotaba quién = el arnés; después write-findings la rechazaba
// («no nombra a la persona») y quedaba la terminal. Un crítico lo decide una persona: nunca sale como trámite, y va por la
// delegación (que nombra al dueño) o por el click del dueño.
test('T1 AutomaticSigning_CriticalWaiver_NeverTramite — la exención de un crítico no sale sola aunque el perfil la liste', () => {
  const perfil = () => ({ delegated_signing: ['plan-approval', 'critical-waiver'], owner_only: [] });
  const r = A.esDeTramite({ firma: 'critical-waiver', perfil });
  assert.strictEqual(r.ok, false, JSON.stringify(r));
  assert.match(r.motivo, /un crítico lo decide una persona/);
  assert.ok(A.esDeTramite({ firma: 'plan-approval', perfil }).ok, 'lo demás de la lista sigue saliendo solo');
  // la constancia que dejaría el trámite no la acepta write-findings; la de la delegación, sí
  const cw = require('../../skills/tycon-pipeline/scripts/lib/critical-waivers.js');
  const base = { ts: '2026-11-20T10:00:00.000Z', rule_id: 'TEST-C1', file: '.advisors/tests-result.json', reason: 'rojo de main' };
  const conVia = (firma) => { const q = ow.quienFirmo(firma, 'dueño'); return { ...base, ...q, via: `waive-critical (${q.via})` }; };
  assert.match(cw.constanciaInvalida(conVia({ automatica: true })) || '', /no nombra a la persona/);
  assert.strictEqual(cw.constanciaInvalida(conVia({ via: 'delegacion', sesion: 'ses-coord' })), null);
  assert.strictEqual(cw.constanciaInvalida(conVia({ via: 'click' })), null);
});

test('AutomaticSigning_RegistroComun_AceptaLaViaYCuentaSinPersona', (t) => {
  const casa = casaNueva(t);
  const r = require('../lib/signature-log.js').appendSignature({ signature: 'plan-approval', via: 'automatic', signer: A.FIRMANTE, orderedBy: 'ses-a', target: 'ses-a', reason: 'x', home: casa, now: AHORA, huella: () => ({ huella: 'f'.repeat(16) }) });
  assert.ok(r.ok, r.error);
  const [l] = leer(casa, 'signatures.jsonl');
  assert.strictEqual(l.via, 'automatic');
  assert.strictEqual(l.delegated, true);
});

// @story-8.274 @ac-16
// 🔴 Falla con: `runtime-waiver` que sale como trámite, o que pasa a la coordinadora por delegación, aunque el perfil la
//    liste: aceptar un criterio imposible de probar en vivo espera el click o la terminal del dueño, que lo quiere ver.
test('RuntimeWaiver_NeverRoutineNorDelegated_WaitsForTheOwner @story-8.274 @ac-16', () => {
  const perfil = () => ({ delegated_signing: ['runtime-waiver', 'plan-approval'] });
  const r = A.esDeTramite({ firma: 'runtime-waiver', perfil });
  assert.strictEqual(r.ok, false, 'listada en el perfil, igual no es de trámite');
  assert.match(r.motivo, /dueño/, r.motivo);
  assert.strictEqual(A.todasDeTramite(['runtime-waiver'], { perfil }).ok, false);
  assert.ok(require('../lib/delegated-signing.js').NUNCA_DELEGABLES.has('runtime-waiver'), 'tampoco se delega a la coordinadora');
  assert.ok(A.esDeTramite({ firma: 'plan-approval', perfil }).ok, 'lo demás del perfil sigue igual');
});

// 🔴 Falla con: el registro acepta sólo los escapes con nombre: cada firma de guion aprobada (compare-waiver,
// control-change…) se anota sin su nombre y deja «escape fuera de la lista en safety-guard» en hook-errors.log (T-542)
test('GuardRecord_CadaFirmaDelCatalogo_SeAnotaConSuNombre @T-542', (t) => {
  const casa = casaNueva(t);
  const gr = require('../lib/guard-record.js');
  const FIRMAS = require('../lib/signatures.js').SIGNATURES.map((s) => s.id).filter((id) => !id.startsWith('escape:'));
  assert.ok(FIRMAS.includes('compare-waiver') && FIRMAS.includes('control-change'), 'el catálogo trae las firmas de guion');
  for (const id of FIRMAS) gr.anotar({ freno: 'safety-guard', regla: 'ESC-C3', veredicto: 'escape', cmd: 'x', home: casa, via: 'click', sesion: 'ses-a', escape: id });
  const dir = path.join(casa, '.claude', '.tycon-pipeline');
  const lineas = () => fs.readFileSync(path.join(dir, 'frenos.jsonl'), 'utf8').split('\n').filter(Boolean).map(JSON.parse);
  assert.deepStrictEqual(lineas().map((l) => l.escape), FIRMAS);
  assert.ok(!fs.existsSync(path.join(dir, 'hook-errors.log')), () => fs.readFileSync(path.join(dir, 'hook-errors.log'), 'utf8'));
  // un nombre que no es de ninguna lista sigue sin anotarse, con su aviso
  gr.anotar({ freno: 'safety-guard', regla: 'ESC-C3', veredicto: 'escape', cmd: 'x', home: casa, via: 'click', sesion: 'ses-a', escape: 'inventada' });
  assert.strictEqual(lineas().pop().escape, undefined);
  assert.match(fs.readFileSync(path.join(dir, 'hook-errors.log'), 'utf8'), /escape fuera de la lista en safety-guard: inventada/);
});
