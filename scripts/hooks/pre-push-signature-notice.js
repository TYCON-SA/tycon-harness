#!/usr/bin/env node
/**
 * pre-push-signature-notice.js — antes de empujar, avisa lo que la revisión del pedido va a pedir: la firma de un
 * cambio de control y main al día. Avisa, nunca frena.
 *
 * POR QUÉ EXISTE. Un pedido que cambia un archivo de control sin su constancia sale rojo en la CI, y recién ahí se ve el
 * comando de la firma: firma, otro empuje y otra corrida entera. Lo mismo con una rama que no trae main: la CI la mide
 * mezclada con main, y lo que main cambió después se ve en otra vuelta. Cada corrida son unos 16 trabajos en la cola de
 * la plataforma, que comparten todos los pedidos.
 *
 * QUÉ HACE. Lo llama `git-pre-push-global.sh` después de las reglas del repo, parado en el repo, con los argumentos y la
 * entrada que git le da al gancho. Mira sólo el empuje de una rama (no una marca ni un borrado) cuya punta es el HEAD
 * del árbol, en un repo que trae `scripts/ci/run-base-controls.sh`:
 *   · main al día: le pregunta al remoto por su main (`git ls-remote`) y avisa si la punta no la trae;
 *   · la firma: corre `run-base-controls.sh pending` del propio repo, el mismo que se corre a mano, contra la main del
 *     remoto si la tiene, y si la revisión la va a pedir (o la puede pedir), imprime lo que imprime `pending`, con el
 *     comando de la firma.
 *   · la CI en curso: le pregunta a la plataforma del remoto (`ci.read` de la capa de plataforma, con la rama que viaja)
 *     si la CI de esa rama todavía está corriendo. Si corre, lo dice: el empuje arranca otra entera, y la de ahora puede
 *     cancelarse. Una noche con la cola llena, los empujes sobre una CI en marcha tiraron el 21 % de los minutos de la
 *     CI pública. Un remoto local o de una plataforma que el arnés no conoce no se pregunta.
 * Lo que no pudo medir (sin red, el tope, un error) lo dice en un renglón y deja salir. Tope: 10 s para el remoto, 15 s
 * para la CI y 40 s para `pending`. Sale siempre 0.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TAG = '[firma y main]';
const ZERO = /^0+$/;
const TOPE_REMOTO_MS = 10000;
const TOPE_PENDING_MS = 40000;
const decir = (texto) => console.error(`${TAG} ${texto}`);
const TAG_CI = '[ci en curso]';
const TOPE_CI_MS = 15000;
const RAIZ = path.join(__dirname, '..', '..');

/** El entorno sin las variables que git le pone al gancho ni las del arnés: los guiones leen el repo de su carpeta. */
function entornoLimpio() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(GIT_|TYCON_)/.test(k)) delete env[k];
  return env;
}
function git(cwd, args, timeout = 15000) {
  return require('../lib/clean-git-env.js').spawnGit(cwd, args, { env: entornoLimpio(), timeout, maxBuffer: 1024 * 1024 });
}

/** Las ramas que viajan, de la entrada de git: `<ref local> <sha local> <ref remota> <sha remoto>` por renglón. */
function ramasQueViajan(entrada) {
  return String(entrada || '').split('\n').map((l) => l.trim().split(/\s+/)).filter((p) => p.length >= 4)
    .filter(([, sha, ref]) => !ZERO.test(sha) && /^refs\/heads\//.test(ref))
    .map(([, sha, ref]) => ({ sha, ref }));
}

/** El commit de main en el remoto, o null si no se pudo saber (sin red, sin main, el tope). */
function mainDelRemoto(top, remoto) {
  const r = git(top, ['ls-remote', '--heads', remoto, 'refs/heads/main'], TOPE_REMOTO_MS);
  if (r.status !== 0 || r.error) return null;
  const m = /^([0-9a-f]{40,64})\s+refs\/heads\/main$/m.exec(r.stdout || '');
  return m ? m[1] : null;
}

/**
 * Los renglones del aviso de la CI en curso, de una lectura de `ci.read` (`leer()`, que devuelve su respuesta): uno si
 * corre, uno si no se pudo leer, ninguno si terminó, no hay o el remoto no es de una plataforma (`sin_plataforma`).
 */
async function avisoCi({ rama, leer }) {
  let r;
  try { r = await leer(); } catch (e) { return [`${TAG_CI} no pude ver si la CI de la rama ${rama} ya corre (${e.message}).`]; }
  if (r && r.ok === false && r.reason === 'sin_plataforma') return [];
  const { verdictOf } = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'contract.js'));
  const v = verdictOf(r);
  if (v === 'no_medido') return [`${TAG_CI} no pude ver si la CI de la rama ${rama} ya corre (${(r && (r.detail || r.reason)) || 'sin respuesta'}).`];
  if (v !== 'corriendo') return [];
  const etapas = Array.isArray(r.value.stages) ? r.value.stages : [];
  const sinTerminar = etapas.filter((e) => e && e.result === null).length;
  const cuantas = etapas.length ? ` (${sinTerminar} de ${etapas.length} controles sin terminar)` : '';
  return [`${TAG_CI} ⚠️ la CI de la rama ${rama} todavía está corriendo${cuantas}.`,
    `${TAG_CI}    Este empuje arranca otra entera, y la de ahora puede cancelarse: se pierde lo que ya corrió, en la cola que`,
    `${TAG_CI}    comparten todos los pedidos. Si podés, esperá a que termine o juntá los commits. No frena: el empuje sale igual.`];
}

/** El lector de verdad: la identidad del repo por su remoto y `ci.read` por la capa de plataforma. */
function lectorReal(top, rama) {
  return async () => {
    const { hostOf } = require(path.join(RAIZ, 'scripts', 'tools', 'merge-pr.js'));
    const platform = require(path.join(RAIZ, 'scripts', 'lib', 'platform', 'platform.js'));
    const where = hostOf(top);
    if (where.problem) return { ok: false, reason: 'no_medido', detail: where.problem };
    const repo = platform.identityFromRemote(where);
    if (!repo) return { ok: false, reason: 'sin_plataforma', detail: 'el remoto no es de una plataforma conocida' };
    return platform.run('ci.read', { branch: rama, deadlineMs: Date.now() + TOPE_CI_MS }, { env: entornoLimpio(), repo, tree: RAIZ });
  };
}

/** ¿El remoto es una carpeta de esta máquina? (ahí no hay CI que preguntar) */
function remotoLocal(top, remoto) {
  const url = /^[\w.-]+$/.test(remoto) ? (git(top, ['remote', 'get-url', remoto]).stdout || '').trim() : remoto;
  if (/^file:\/\//i.test(url)) return true;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) || /^[^/\\]+@[^:]+:/.test(url)) return false;
  return url !== '' && fs.existsSync(path.resolve(top, url));
}

/** El remoto para mostrar: un nombre tal cual; una dirección, sin el usuario ni la clave que puede traer. */
function paraMostrar(remoto) {
  return String(remoto).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1');
}

async function main(argv, entrada) {
  const [remoto = 'origin'] = argv;
  const nombre = paraMostrar(remoto);
  // el comando para traer main nombra el remoto: con una dirección, sólo si no trae usuario ni clave
  const paraTraer = nombre === remoto ? remoto : '<el remoto>';
  const top = (git(process.cwd(), ['rev-parse', '--show-toplevel']).stdout || '').trim();
  if (!top) return 0;
  const guion = path.join(top, 'scripts', 'ci', 'run-base-controls.sh');
  if (!fs.existsSync(guion)) return 0;
  const head = (git(top, ['rev-parse', 'HEAD']).stdout || '').trim();
  const rama = ramasQueViajan(entrada).find((x) => x.sha === head && x.ref !== 'refs/heads/main');
  if (!rama) return 0;

  // main al día
  const enRemoto = mainDelRemoto(top, remoto);
  let base = 'origin/main';
  if (!enRemoto) {
    decir(`no pude preguntarle a ${nombre} por su main: no sé si la rama la trae al día.`);
  } else if (git(top, ['cat-file', '-e', `${enRemoto}^{commit}`]).status !== 0
    || git(top, ['merge-base', '--is-ancestor', enRemoto, head]).status !== 0) {
    decir(`⚠️ la rama no trae main al día (main en ${nombre}: ${enRemoto.slice(0, 9)}). La CI la mide mezclada con esa main:`);
    decir(`   si algo de main la cambia, se ve en otra vuelta. Traela antes: git fetch ${paraTraer} main && git merge FETCH_HEAD`);
  }
  if (enRemoto && git(top, ['cat-file', '-e', `${enRemoto}^{commit}`]).status === 0) base = enRemoto;

  // la CI en curso de la rama que viaja, por la plataforma del remoto
  if (!remotoLocal(top, remoto)) {
    const nombreRama = rama.ref.replace(/^refs\/heads\//, '');
    for (const l of await avisoCi({ rama: nombreRama, leer: lectorReal(top, nombreRama) })) console.error(l);
  }

  // la firma
  const r = spawnSync('bash', [guion, 'pending', '--root', top, '--base', base, '--range', `${base}...HEAD`], {
    cwd: top, env: entornoLimpio(), encoding: 'utf8', windowsHide: true, timeout: TOPE_PENDING_MS, killSignal: 'SIGKILL',
  });
  if (r.error || r.signal) { decir(`no pude ver si el pedido pide la firma de un cambio de control (${r.error ? r.error.message : r.signal}).`); return 0; }
  const salida = String(r.stdout || '');
  if (r.status !== 0) { decir(`no pude ver si el pedido pide la firma de un cambio de control (pending salió ${r.status}).`); return 0; }
  if (/no hay nada que firmar/.test(salida)) return 0;
  if (/no hace falta firmar/.test(salida)) { decir('el cambio de control ya trae la firma del dueño.'); return 0; }
  if (!/^hash: /m.test(salida)) { decir('el pedido cambia un control y pending no dio su huella:'); }
  else if (/va a exigir la constancia/.test(salida)) decir('⚠️ el pedido cambia un control y no trae su firma: la revisión la va a exigir. Pedila antes de empujar:');
  else decir('⚠️ el pedido cambia un control y no trae su firma: la revisión la pide si los controles de la base dan rojo. Por si la pide:');
  for (const l of salida.trimEnd().split('\n')) console.error(`   ${l}`);
  return 0;
}

if (require.main === module) {
  let entrada = '';
  try { entrada = fs.readFileSync(0, 'utf8'); } catch (_) { /* sin entrada no viaja ninguna rama que mirar */ }
  main(process.argv.slice(2), entrada)
    .catch((e) => decir(`no pude mirar la firma ni main: ${e.message}`))
    .finally(() => { process.exitCode = 0; });
}
module.exports = { main, ramasQueViajan, avisoCi, remotoLocal };
