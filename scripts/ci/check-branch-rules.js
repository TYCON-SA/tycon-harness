#!/usr/bin/env node
'use strict';
/**
 * scripts/ci/check-branch-rules.js — ¿la regla de la rama principal del repo del arnés sigue exigiendo lo declarado?
 *
 * POR QUÉ EXISTE. La cola de merge deja entrar lo que la regla de la rama exige y nada más. Si alguien saca un control
 * requerido o la herramienta de análisis de la regla, los pedidos siguen entrando en verde sin que ese control los mire, y
 * nadie se entera (caso 45 de la auditoría del 8/12: un pedido entró sin ningún control de CodeQL). Este guion compara la
 * regla de verdad, leída por la capa de plataforma (`branch-rules.read` con `checks: true`), con la lista declarada
 * (scripts/ci/branch-rules.json). Exigir más no es rojo; exigir menos sí, y nombra lo que falta.
 *
 * QUIÉN LO CORRE: la lectura de fondo del aviso de arranque (scripts/hooks/stuck-pr-notice.js), una vez por día, con
 * `comparar`; el arranque siguiente dice el rojo o el «no medido». A mano:
 *   node scripts/ci/check-branch-rules.js [--json]
 * Sale 0 si la regla exige todo lo declarado, 1 si falta algo, 3 «no medido» (la regla no se pudo leer, o la lista no se
 * lee) y 0 callado si no hay nada que mirar (la plataforma del repo del arnés no dice los controles de la rama, o el
 * árbol no trae la lista).
 */
if (require.main === module) try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const LISTA = path.join(ROOT, 'scripts', 'ci', 'branch-rules.json');
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);

/** La lista declarada: `{ value }` o `{ problema }`. Sin el archivo, `{ value: null }` (nada que mirar). */
function leerLista(archivo = LISTA) {
  let t;
  try { t = fs.readFileSync(archivo, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? { value: null } : { problema: `no pude leer ${path.basename(archivo)} (${e.code})` }; }
  let d;
  try { d = JSON.parse(t); } catch { return { problema: `${path.basename(archivo)} no es JSON` }; }
  const lista = (x) => Array.isArray(x) && x.every((v) => typeof v === 'string' && v);
  if (!d || typeof d.branch !== 'string' || !d.branch || !lista(d.requiredChecks) || !lista(d.codeScanningTools) || typeof d.mergeQueue !== 'boolean') {
    return { problema: `${path.basename(archivo)} no tiene la forma: branch, requiredChecks, codeScanningTools y mergeQueue` };
  }
  return { value: d };
}

/**
 * Compara la regla leída con la declarada: `{ resultado: 'verde' | 'rojo' | 'no-medido', faltan: [texto], motivo }`.
 * `leida` es la respuesta de `branch-rules.read`.
 */
function juzgar(declarada, leida) {
  if (!leida || !leida.ok || !leida.value) return { resultado: 'no-medido', faltan: [], motivo: limpio((leida && (leida.detail || leida.reason)) || 'la lectura no contestó', 200) };
  const v = leida.value;
  if (!Array.isArray(v.requiredChecks) || !Array.isArray(v.codeScanningTools) || typeof v.mergeQueue !== 'boolean') return { resultado: 'no-medido', faltan: [], motivo: 'la plataforma no dijo los controles que exige la rama' };
  const faltan = [];
  for (const c of declarada.requiredChecks) if (!v.requiredChecks.includes(c)) faltan.push(`el control requerido «${limpio(c, 60)}»`);
  for (const t of declarada.codeScanningTools) if (!v.codeScanningTools.includes(t)) faltan.push(`los resultados de la herramienta de análisis «${limpio(t, 60)}»`);
  if (declarada.mergeQueue && !v.mergeQueue) faltan.push('la cola de merge');
  return { resultado: faltan.length ? 'rojo' : 'verde', faltan, motivo: null };
}

/**
 * La comparación del repo del arnés: `{ resultado, faltan, motivo, repo, branch }`, o `{ resultado: 'nada' }` si no hay
 * nada que mirar. `publico` es el repo de rol `public` de team-repos.json; `run(op, args, repo)` es la capa.
 */
async function comparar({ publico, run, archivo = LISTA }) {
  if (!publico) return { resultado: 'nada' };
  const lista = leerLista(archivo);
  if (lista.problema) return { resultado: 'no-medido', faltan: [], motivo: lista.problema };
  // la lista viaja con el arnés: si falta, el control se apagó sin que nadie lo diga
  if (!lista.value) return { resultado: 'no-medido', faltan: [], motivo: `falta ${path.basename(archivo)}` };
  let leida;
  try { leida = await run('branch-rules.read', { checks: true, branch: lista.value.branch }, publico); } catch (e) { leida = { ok: false, detail: e.message }; }
  // una plataforma que no dice los controles que exige la rama: nada que mirar
  if (leida && leida.ok === false && (leida.reason === 'no_soportado' || leida.reason === 'sin_plataforma')) return { resultado: 'nada' };
  const repo = limpio(`${publico.org}/${publico.repo}`, 80);
  return { ...juzgar(lista.value, leida), repo, branch: lista.value.branch };
}

/** El renglón del arranque para una comparación, o null si no hay nada que decir (verde o nada que mirar). */
function linea(r) {
  if (!r || r.resultado === 'verde' || r.resultado === 'nada') return null;
  if (r.resultado === 'no-medido') return `reglas de la rama: no medido${r.repo ? ` en ${r.repo}` : ''} (${limpio(r.motivo, 200)})`;
  return `🔴 la regla de ${limpio(r.branch, 40)} de ${r.repo} dejó de exigir ${r.faltan.join(', ')}: un pedido entra sin que eso lo mire. Cambiar la regla de la rama es del dueño: avisale (lo declarado: scripts/ci/branch-rules.json).`;
}

async function main(argv, { run, publico } = {}) {
  const json = argv.includes('--json');
  let correr = run;
  let repo = publico;
  if (!correr || repo === undefined) {
    try {
      const platform = require(path.join(ROOT, 'scripts', 'lib', 'platform', 'platform.js'));
      const tree = platform.teamTree({ env: process.env });
      correr = correr || ((op, args, r) => platform.run(op, args, { env: process.env, repo: r, tree }));
      if (repo === undefined) {
        const TR = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
        const archivo = path.join(tree, 'team-repos.json');
        const t = fs.existsSync(archivo) ? TR.load(archivo) : { ok: true, data: {} };
        if (!t.ok) throw new Error('team-repos.json no se lee');
        repo = t.data.public || null;
      }
    } catch (e) {
      const r = { resultado: 'no-medido', faltan: [], motivo: limpio(e.message, 200) };
      return { code: 3, out: json ? JSON.stringify(r) : linea(r) };
    }
  }
  const r = await comparar({ publico: repo, run: correr });
  const code = r.resultado === 'rojo' ? 1 : r.resultado === 'no-medido' ? 3 : 0;
  const texto = linea(r) || (r.resultado === 'nada' ? 'reglas de la rama: nada que mirar (la plataforma no dice los controles de la rama, o no hay lista declarada)' : `reglas de la rama: ${r.branch} de ${r.repo} exige todo lo declarado`);
  return { code, out: json ? JSON.stringify(r) : texto };
}

if (require.main === module) {
  main(process.argv.slice(2)).then((r) => { console.log(r.out); process.exit(r.code); }, (e) => { console.log(`reglas de la rama: no medido (${limpio(e.message, 200)})`); process.exit(3); });
}

module.exports = { leerLista, juzgar, comparar, linea, main, LISTA };
