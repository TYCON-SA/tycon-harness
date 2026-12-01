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
 * Lo que no pudo medir (sin red, el tope, un error) lo dice en un renglón y deja salir. Tope: 10 s para el remoto y 40 s
 * para `pending`. Sale siempre 0.
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const TAG = '[firma y main]';
const ZERO = /^0+$/;
const TOPE_REMOTO_MS = 10000;
const TOPE_PENDING_MS = 40000;
const decir = (texto) => console.error(`${TAG} ${texto}`);

/** El entorno sin las variables que git le pone al gancho ni las del arnés: los guiones leen el repo de su carpeta. */
function entornoLimpio() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(GIT_|TYCON_)/.test(k)) delete env[k];
  return env;
}
function git(cwd, args, timeout = 15000) {
  return spawnSync('git', args, { cwd, env: entornoLimpio(), encoding: 'utf8', windowsHide: true, timeout });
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

/** El remoto para mostrar: un nombre tal cual; una dirección, sin el usuario ni la clave que puede traer. */
function paraMostrar(remoto) {
  return String(remoto).replace(/^([a-z][a-z0-9+.-]*:\/\/)[^@/]*@/i, '$1');
}

function main(argv, entrada) {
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
  try { main(process.argv.slice(2), entrada); } catch (e) { decir(`no pude mirar la firma ni main: ${e.message}`); }
  process.exitCode = 0;
}
module.exports = { main, ramasQueViajan };
