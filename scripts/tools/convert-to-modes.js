#!/usr/bin/env node
'use strict';
// el piso de Node: con uno viejo, este guion se vuelve a lanzar con el Node del arnés o lo dice en una línea
if (require.main === module) { try { require('../lib/node-floor.js').guard(); } catch (e) { if (!e || e.code !== 'MODULE_NOT_FOUND') throw e; } }
/*
 * convert-to-modes.js — pasa las opciones viejas del perfil de una organización a sus modos de trabajo.
 *
 * Una corrida con modo toma del modo las vueltas, los niveles, los pasos y las casillas. Este programa escribe en
 * `work_modes` de `team-repos.json` lo que cada opción pedía, al lado de lo que hay: sólo el dato que cambia, porque
 * work-modes.js completa el resto con el modo de fábrica. Nunca borra, no guarda en git y no abre pedidos. Un dato que un
 * modo ya declara no se pisa: se muestra la diferencia. Lo que no tiene un destino igual se dice.
 *
 * Uso:  node scripts/tools/convert-to-modes.js --profile <clon del perfil> [--write]
 *   sin --write  muestra «opción: valor → en qué modo queda» y no toca nada
 *   con --write  escribe `work_modes` y, si hace falta, sube la versión del arnés que pide `team-layer.json`
 * Sale: 0 bien · 1 el perfil no está sano (no se escribió nada) o no se pudo escribir · 2 mal uso, o no hay `team-repos.json`.
 */
const fs = require('fs');
const path = require('path');
const TR = require('../lib/team-repos.js');
const ORG = require('../lib/org-config.js');
const WM = require('../lib/work-modes.js');
const M = require('../../skills/tycon-pipeline/scripts/lib/models.js');
const PR = require('../../skills/tycon-pipeline/scripts/lib/plan-review.js');
const SR = require('../../skills/tycon-pipeline/scripts/lib/step-runners.js');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const LEVEL_TEXT = { economy: 'económico', balanced: 'equilibrado', strong: 'potente', max: 'máximo' };
const levelText = (m) => `nivel ${LEVEL_TEXT[M.levelOf(m)]}`;
const CONVERTED = ['review', 'models', 'deep_review', 'plan_review', 'coverage'];
/** Las casillas de «Revisar el plan» que prenden una mirada; `lens` es su nombre en `plan_review.lenses`. */
const LENSES = WM.MODE_CHECKS.filter((c) => c.lens);
/** Cómo se dice el valor de cada dato de un paso. */
const SAY = { on: (v) => (v ? 'prendido' : 'apagado'), max_rounds: (v) => (v === 1 ? '1 vuelta' : `${v} vueltas`), level: levelText, manual_check: (v) => `prueba a mano ${v ? 'prendida' : 'apagada'}`,
  ...Object.fromEntries(LENSES.map((c) => [c.id, (v) => `${c.name}, ${v ? 'prendida' : 'apagada'}`])) };

/** Las opciones viejas del perfil: `data` es lo que el lector del arnés acepta hoy; `manual`, `qa.manual_check`. */
const optionsOf = (data, manual) => {
  const models = data.models || {};
  return { models, rounds: (data.review || {}).max_rounds, reviewers: models.reviewers, reviewer: models.reviewer || {}, reloop: models.reviewers_reloop, adversarial: models.adversarial || {},
    deep: (data.deep_review || {}).default, plan: data.plan_review || {}, coverage: (data.coverage || {}).min_touched_lines_pct, manual };
};

/**
 * Qué escribe cada opción: el paso, el dato (`key`; `check` si es una casilla), el valor y en qué modos. Primero lo que
 * prende un paso, porque las vueltas y el nivel van a los modos que lo tienen prendido.
 */
function rulesOf(o) {
  const has = (step) => (mode) => mode.steps[step].on === true;
  const withStory = (mode) => mode.story !== 'none';
  const level = (option, value, step, applies = has(step)) => ({ option, value, step, key: 'level', want: M.levelOf(value), applies });
  const asked = o.plan.lenses || [];
  // primero las que se prenden: apagando antes las otras, el modo quedaría sin ninguna mirada y no valdría
  const lenses = [true, false].flatMap((want) => LENSES.filter((c) => asked.includes(c.lens) === want)
    .map((c) => ({ option: 'plan_review.lenses', value: o.plan.lenses && asked.join(', '), step: c.step, key: c.id, check: true, want, applies: has(c.step) })));
  return [
    { option: 'deep_review.default', value: o.deep === 'always' ? o.deep : undefined, step: 'adversarial-pass', key: 'on', want: true, applies: withStory },
    { option: 'plan_review.routine', value: o.plan.routine === 'always' ? 'always' : undefined, step: 'plan-review', key: 'on', want: true, applies: withStory },
    ...lenses,
    ...['reviewers', 'plan-review'].map((step) => ({ option: 'review.max_rounds', value: o.rounds, step, key: 'max_rounds', want: o.rounds, applies: has(step) })),
    level('models.reviewers', o.reviewers, 'reviewers'),
    level('models.adversarial.model', o.adversarial.model, 'adversarial-pass'),
    // la opción es del revisor de la historia: sin su casilla, el nivel sólo le cambiaría el modelo al validador
    level('models.adversarial.story', o.adversarial.story, 'validate-story', (mode) => mode.steps['validate-story'].checks.story_review === true),
    { option: 'qa.manual_check', value: o.manual === 'required' ? o.manual : undefined, step: 'live-check', key: 'manual_check', check: true, want: true,
      applies: (mode) => has('live-check')(mode) && mode.steps['live-check'].checks.tester_guide === true },
  ].filter((r) => r.value !== undefined);
}

/**
 * Los niveles que cambian: lo que el arnés decide hoy contra lo que decide con cada modo ya convertido, con las mismas
 * funciones que usa una corrida (models.js, step-runners.js). Sólo de lo que la organización había elegido.
 */
function levelChanges(o, modes) {
  const org = M.toClaudeModels(o.models);
  const out = [];
  const compare = (what, step, decide, applies = () => true) => {
    const today = decide();
    const changes = modes.filter((m) => m.steps[step].on && applies(m)).map((m) => [m.name, decide(SR.modeLevel({ copia: m, step }).model)]).filter(([, then]) => then !== today);
    if (changes.length) out.push(`${what}: hoy en ${levelText(today)} → ${changes.map(([name, then]) => `«${name}», ${levelText(then)}`).join('; ')}`);
  };
  const own = Object.keys(o.reviewer).filter((r) => !r.startsWith('_'));
  if (o.reviewers || o.reloop || own.length) {
    for (const r of new Set(['los revisores', ...Object.keys(M.DEFAULTS.reviewer), ...own])) {
      for (const iter of [1, 2]) compare(`${r}${iter > 1 ? ', desde la segunda vuelta' : ''}`, 'reviewers', (modeModel) => M.resolveReviewers({ org, set: [r], iter, modeModel })[r].model);
    }
  }
  if (o.adversarial.model || o.adversarial.heavy || o.deep === 'always') {
    for (const heavy of [false, true]) compare(`la revisión a fondo de una historia ${heavy ? 'pesada' : 'común'}`, 'adversarial-pass', (modeModel) => M.resolveAdversarial({ org, heavy, modeModel }).model);
  }
  if (o.adversarial.story) compare('el revisor de la historia', 'validate-story', (modeModel) => M.resolveStoryReview({ org, modeModel }).model, (m) => m.steps['validate-story'].checks.story_review);
  // sin modo, la revisión del plan no mira ni la configuración ni el techo
  if (o.plan.routine === 'always') compare('la revisión del plan', 'plan-review', (modeModel) => (modeModel ? M.capAt(modeModel, M.ceilingOf(org)) : PR.modeloDeLaRevision(null).model));
  return out;
}

/** Lo que un modo no puede decir igual: un renglón por cosa que se pierde o cambia. `modes`, ya convertidos. */
function notesOf(o, modes) {
  const out = levelChanges(o, modes);
  const add = (option, value, why) => out.push(`${option}: ${value} → ${why}`);
  if (o.rounds !== undefined) {
    const later = modes.filter((m) => m.steps['plan-review'].on && m.steps['plan-review'].max_rounds !== PR.VUELTA_PARA_PARTIR);
    if (later.length) add('review.max_rounds', o.rounds, `el plan que no converge pasa a decidirlo una persona en otra vuelta: hoy en la vuelta ${PR.VUELTA_PARA_PARTIR}; ${later.map((m) => `«${m.name}», en la ${m.steps['plan-review'].max_rounds}`).join('; ')}`);
    add('review.max_rounds', o.rounds, 'con modo, el tope propio de un repo (.tycon/advisors.yaml) sigue mandando en las vueltas de revisores; sin él, mandan las del modo');
  }
  if (o.reloop) add('models.reviewers_reloop', o.reloop, 'un modo tiene un solo nivel para todas las vueltas de revisores');
  if (o.adversarial.heavy) add('models.adversarial.heavy', o.adversarial.heavy, 'un modo no distingue una historia pesada');
  if (o.adversarial.story) add('models.adversarial.story', o.adversarial.story, 'en un modo, el nivel de «Validar la historia» también lo usa el validador de la historia');
  if ([o.reviewers, o.adversarial.model, o.adversarial.story].some((m) => M.levelOf(m) === 'max')) out.push('nivel máximo → en un modo lo pide el dev cada vez; sin ese pedido, corre en potente');
  if (o.manual === 'required') add('qa.manual_check', o.manual, 'en un modo sin «Probar en vivo» o sin guía para el tester no se pide la prueba a mano');
  const asked = modes.filter((m) => m.steps['live-check'].on && m.steps['live-check'].checks.manual_check);
  if (o.manual === 'off' && asked.length) add('qa.manual_check', o.manual, `con modo sí se pide en ${asked.map((m) => `«${m.name}»`).join(', ')}: la casilla está prendida`);
  if (![undefined, 'off', 'required'].includes(o.manual)) add('qa.manual_check', o.manual, 'no es off ni required, y no se convierte');
  if (o.coverage !== undefined) add('coverage.min_touched_lines_pct', o.coverage, 'hoy sólo avisa y en un modo la casilla frena: no la prendo; si la querés, la prende quien edita el modo');
  if (o.plan.lenses !== undefined) add('plan_review.lenses', o.plan.lenses.join(', '), 'en un modo sin «Revisar el plan», la revisión que suma una regla sigue mirando lo que dice la opción');
  return out;
}

/**
 * Pasa las opciones a `doc.work_modes`: `{ doc, rows, writes, modes }`, con `doc` una copia y `modes` como quedan. `modes` son los activos de
 * readModes: cada uno se vuelve a completar sobre la copia, para ver lo que ya escribió una opción anterior.
 */
function convert(doc, options, modes) {
  let out = JSON.parse(JSON.stringify(doc));
  const rows = [];
  let writes = 0;
  for (const r of rulesOf(options)) {
    const place = WM.MODE_STEPS.find((s) => s.id === r.step).name;
    let found = false;
    for (const { id } of modes) {
      const raw = (out.work_modes || {})[id];
      const { mode } = WM.completeMode(raw || {}, { key: id });
      if (!r.applies(mode)) continue;
      found = true;
      const at = (m) => { const s = ((m || {}).steps || {})[r.step] || {}; return (r.check ? s.checks || {} : s)[r.key]; };
      const say = SAY[r.key];
      const row = (text) => rows.push(`${r.option}: ${r.value} → «${mode.name}» · ${place}: ${text}`);
      if (at(mode) === r.want) { row(`${say(r.want)}, ya está así`); continue; }
      if (at(raw) !== undefined) { row(`la opción dice ${say(r.want)} y el modo dice ${say(at(raw))}: manda el modo, no lo toco`); continue; }
      const next = JSON.parse(JSON.stringify(out));
      let target = next;
      for (const k of ['work_modes', id, 'steps', r.step, ...(r.check ? ['checks'] : [])]) target = target[k] === undefined ? (target[k] = {}) : target[k];
      target[r.key] = r.want;
      const { problems } = WM.completeMode(next.work_modes[id], { key: id });
      if (problems.length) { row(`no se puede: ${problems.join('; ')}`); continue; }
      row(`${say(r.want)} (hoy el modo dice ${say(at(mode))})`);
      out = next;
      writes += 1;
    }
    const nowhere = `${r.option}: ${r.value} → ningún modo tiene dónde ponerlo (${place})`;
    // una opción que va a varias casillas lo dice una vez
    if (!found && !rows.includes(nowhere)) rows.push(nowhere);
  }
  return { doc: out, rows, writes, modes: modes.map(({ id }) => WM.completeMode((out.work_modes || {})[id] || {}, { key: id }).mode) };
}

/** `{ text, version }` de team-layer.json con la versión que pide `doc`; `text` null si ya la pide; `{ problem }` si no se entiende. */
function layerFor(dir, doc) {
  const { doc: layer, ilegible } = ORG.estadoDelPerfil(path.join(dir, 'team-layer.json'));
  if (!isObject(layer)) return { problem: `team-layer.json ${ilegible || layer ? 'no se pudo leer' : 'no está: esta carpeta no es el clon del perfil del equipo'}` };
  const asks = isObject(layer.requires) ? layer.requires.harness : layer.requires;
  if (asks !== undefined && (!isObject(layer.requires) || !/^>=\s*\d{4}(\.\d+){3}$/.test(String(asks).trim()))) return { problem: `team-layer.json: requires.harness dice «${asks}», no «>= versión»` };
  if (!ORG.profileGateProblem(JSON.stringify(layer), doc)) return { text: null };
  const { version } = ORG.versionQuePide(doc);
  return { version, text: ORG.formatJson({ ...layer, requires: { ...layer.requires, harness: `>= ${version}` } }) };
}

function main(argv) {
  const say = (lines) => process.stdout.write(`${lines.join('\n')}\n`);
  const fail = (code, message) => { process.stderr.write(`convert-to-modes: ${message}\n`); return code; };
  const write = argv.includes('--write');
  const rest = argv.filter((a) => a !== '--write');
  if (rest.length !== 2 || rest[0] !== '--profile') return fail(2, 'uso: node scripts/tools/convert-to-modes.js --profile <clon del perfil> [--write]');
  const dir = path.resolve(rest[1]);
  const file = path.join(dir, 'team-repos.json');
  let text;
  try { text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { return fail(2, `no pude leer ${file} (${e.code || e.message})`); }
  const parsed = TR.parse(text);
  if (!parsed.ok) return fail(1, `team-repos.json tiene problemas, no escribo nada: ${parsed.problems.map((p) => `${p.path || 'el archivo'}: ${p.message}`).join('; ')}`);
  const { active, problems } = WM.readModes({ tree: dir });
  if (problems.length) return fail(1, `los modos del perfil tienen problemas, no escribo nada: ${problems.join('; ')}`);
  const current = ORG.estadoDelPerfil(path.join(dir, 'team-profile.json'));
  const team = current.doc || current.ilegible ? current : ORG.estadoDelPerfil(path.join(dir, 'perfil-equipo.json'));
  if (team.ilegible) return fail(1, 'no pude leer el perfil del equipo (team-profile.json), no escribo nada: no sé si pide la prueba a mano');

  const options = optionsOf(parsed.data, ((team.doc || {}).qa || {}).manual_check);
  const { doc, rows, writes, modes } = convert(JSON.parse(text), options, active);
  // un problema en `models` deja sin efecto la sección entera; en las demás cae sólo la clave mal escrita
  const invalid = CONVERTED.flatMap((k) => ((parsed.sectionProblems || {})[k] || []).map((p) => `${p.path}: ${p.message}: hoy no vale${k === 'models' ? ' nada de models' : ''}, y no se convierte`));
  const notes = [...notesOf(options, modes), ...invalid];
  if (rows.length) say(['Las opciones viejas y en qué modo quedan:', ...rows.map((l) => `  ${l}`)]);
  if (notes.length) say(['Lo que no tiene un destino igual:', ...notes.map((l) => `  ${l}`)]);
  // con los modos ya escritos también se mira la versión: una corrida cortada pudo dejarla sin subir
  const layer = writes || doc.work_modes ? layerFor(dir, doc) : { text: null };
  if (layer.problem) return fail(1, `${layer.problem}; no escribo nada`);
  if (!writes && !layer.text) { say(['No hay nada que escribir: los modos quedan como están.']); return 0; }
  const raises = layer.text ? ` y team-layer.json pasa a pedir el arnés ${layer.version}: una máquina con uno anterior sigue con la configuración que ya tenía` : '';
  if (!write) { say([`No toqué nada. Con --write escribo ${writes} dato(s) en work_modes de team-repos.json${raises}.`]); return 0; }
  // la versión, última: si algo falla antes, la corrida siguiente la sube
  try {
    if (writes) fs.writeFileSync(file, ORG.formatJson(doc));
    if (layer.text) fs.writeFileSync(path.join(dir, 'team-layer.json'), layer.text);
  } catch (e) { return fail(1, `no pude escribir (${e.code || e.message}): mirá qué cambió en el clon del perfil y volvé a correrlo`); }
  say([`Escribí ${writes} dato(s) en work_modes de team-repos.json${raises}.`, 'Las opciones viejas siguen como estaban. No guardé en git: el pedido al perfil lo abre quien lo mantiene.']);
  return 0;
}

module.exports = { convert, optionsOf, notesOf, main };

if (require.main === module) process.exitCode = main(process.argv.slice(2));
