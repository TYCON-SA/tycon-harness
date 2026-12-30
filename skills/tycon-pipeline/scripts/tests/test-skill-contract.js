#!/usr/bin/env node
/**
 * test-skill-contract.js — el SKILL.md del pipeline se puede achicar, pero no puede perder nada.
 *
 * El SKILL.md se carga ENTERO en cada corrida y el hilo principal lo relee en cada respuesta: por eso
 * pesa menos de 25 KB, y la historia (casos, fechas, mediciones) queda en git. Recortar a
 * mano un archivo de reglas es exactamente cómo se pierde una en silencio, así que el recorte vive
 * detrás de esta guarda:
 *
 *   1. CONTRATO — cada id de regla, subcomando de marker.js/pipeline.js, flag y variable de entorno
 *      que nombraban el SKILL.md de la base y los step files sigue apareciendo en el SKILL.md nuevo o
 *      en algún step file, o está en `historicos` con su motivo. Si falta uno, falla nombrándolo.
 *   2. PÁRRAFOS — cada párrafo del SKILL.md de la base está, literal, en el SKILL.md nuevo, o el contrato declara por su
 *      huella que salió a propósito (`en_historia`: casos con nombres de productos, que quedan en la historia de git del
 *      repo de mantenimiento).
 *   3. FORMA — el SKILL.md pesa ≤ 25 KB, su frontmatter es el de la base, y trae las tres
 *      correcciones obligatorias (exit 4 del test-gate, cierre del Step 8 con
 *      `marker.js clear` + review, resumen de la matriz en el Step 7).
 *
 * La base es el SKILL.md del commit fijado en el contrato (`base`), no «el anterior»: después del
 * merge, HEAD~ deja de ser la versión grande.
 *
 * Uso:
 *   node test-skill-contract.js              verifica (exit 0 verde · 1 rojo)
 *   node test-skill-contract.js --generate   regenera fixtures/skill-contract.json desde la base
 *                                            (conserva `historicos`; pide git)
 *   --skill <ruta>                           verificar otro SKILL.md (para probar mutantes)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const SKILL_DIR = path.join(__dirname, '..', '..');
const REPO = path.join(SKILL_DIR, '..', '..');
const FIXTURE = path.join(__dirname, 'fixtures', 'skill-contract.json');
const STEPS = path.join(SKILL_DIR, 'steps');
const REL_SKILL = 'skills/tycon-pipeline/SKILL.md';
const TOPE_BYTES = 25 * 1024;

// ── Extracción ──────────────────────────────────────────────────────────────────────────────
// Ids de regla con número (PIPE-C0, DODRT-C5.1, SPEED-1, BUG-PIPELINE-006) y con ordinal romano
// (D.i.1, COMM.iii, I.i.c.1).
const RE_ID_NUM = /\b[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*-[A-Z]?\d+(?:\.\d+)?\b/g;
const RE_ID_ROM = /\b[A-Z]{1,5}\.[ivx]+(?:\.[a-z0-9]+)*\b/g;
const RE_CMD = /\b(marker|pipeline)\.js\s+([a-z][a-z0-9-]+)/g;
const RE_FLAG = /(?<![\w-])--[a-z][a-z0-9-]+/g;
const RE_ENV = /\b[A-Z][A-Z0-9]*_[A-Z0-9_]*[A-Z0-9]\b/g;

function sinFrontmatter(texto) {
  const m = /^---\n[\s\S]*?\n---\n/.exec(texto);
  return m ? texto.slice(m[0].length) : texto;
}

function frontmatter(texto) {
  const m = /^---\n[\s\S]*?\n---\n/.exec(texto);
  return m ? m[0] : '';
}

function extraer(texto) {
  const out = { regla: new Set(), comando: new Set(), flag: new Set(), env: new Set() };
  for (const m of texto.matchAll(RE_ID_NUM)) out.regla.add(m[0]);
  for (const m of texto.matchAll(RE_ID_ROM)) out.regla.add(m[0]);
  for (const m of texto.matchAll(RE_CMD)) out.comando.add(`${m[1]}.js ${m[2]}`);
  for (const m of texto.matchAll(RE_FLAG)) out.flag.add(m[0]);
  for (const m of texto.matchAll(RE_ENV)) out.env.add(m[0]);
  return out;
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ¿La entrada sigue nombrada? Ids, flags y env: con el MISMO extractor que armó el contrato — si
// presencia y extracción usaran reglas distintas, la base misma daría faltas falsas (por ejemplo, un id
// pegado a un guion, `#done-sin-advisors-S1-…`, se extraería y no se «encontraría»).
// Comandos: `marker.js X` literal, o X como token ENTERO en backticks (`X`, `X N`, `X|Y`) dentro de
// un bloque —viñeta o párrafo— que nombra el mismo script: así lista la referencia rápida,
// «**marker.js**: `get` · `set` …». 🔴 Sin esas dos condiciones un nombre de archivo o de otro
// script contaría como el comando: `adhoc.log` haría pasar a `marker.js adhoc`, y el `start` de
// otra skill a `pipeline.js start`.
function bloques(texto) {
  return texto.split(/\n(?=[ \t]*(?:[-*] |\d+\. |#)|[ \t]*\n)/);
}
function presente(tipo, entrada, texto, ex = extraer(texto)) {
  if (tipo === 'comando') {
    if (ex.comando.has(entrada)) return true;
    const [script, sub] = entrada.split(' ');
    const token = new RegExp('`' + esc(sub) + '(?=[`\\s|])');
    return bloques(texto).some((b) => b.includes(script) && token.test(b));
  }
  return ex[tipo].has(entrada);
}

// ── Párrafos ────────────────────────────────────────────────────────────────────────────────
// Párrafo = bloque entre líneas en blanco. Se compara normalizado (sin sangría ni espacios de más).
function parrafos(texto) {
  return sinFrontmatter(texto).split(/\n[ \t]*\n/).map((p) => p.split('\n').map((l) => l.trim()).join('\n').trim()).filter((p) => p.length > 3);
}
const hash = (p) => crypto.createHash('sha1').update(p.replace(/\s+/g, ' ')).digest('hex').slice(0, 16);

// ── Lectura ─────────────────────────────────────────────────────────────────────────────────
// Todo se lee con finales de línea LF: agent-skills no tiene .gitattributes, y un checkout de Git
// para Windows (autocrlf) trae CRLF — el frontmatter no matchearía y todos los párrafos saldrían
// «perdidos» sobre un SKILL.md sin cambios.
const lf = (t) => String(t).replace(/\r\n/g, '\n');
const leer = (p) => lf(fs.readFileSync(p, 'utf8'));
function leerBase(sha) {
  return lf(execFileSync('git', ['-C', REPO, 'show', `${sha}:${REL_SKILL}`], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
}
function textoSteps() {
  return fs.readdirSync(STEPS).filter((f) => f.endsWith('.md')).sort()
    .map((f) => leer(path.join(STEPS, f))).join('\n');
}

// ── Modos ───────────────────────────────────────────────────────────────────────────────────
function generar() {
  const previo = fs.existsSync(FIXTURE) ? JSON.parse(fs.readFileSync(FIXTURE, 'utf8')) : {};
  const base = previo.base;
  if (!base) throw new Error('el contrato no declara `base` (commit del SKILL.md de referencia)');
  const skillBase = leerBase(base);
  const ex = extraer(sinFrontmatter(skillBase) + '\n' + textoSteps());
  const contrato = {
    _por_que: previo._por_que,
    base,
    frontmatter: frontmatter(skillBase),
    entradas: Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, [...v].sort()])),
    historicos: previo.historicos || [],
    en_historia: previo.en_historia || [],
    parrafos: parrafos(skillBase).map((p) => ({ h: hash(p), inicio: p.slice(0, 70).replace(/\s+/g, " ") })),
  };
  fs.writeFileSync(FIXTURE, JSON.stringify(contrato, null, 1) + '\n');
  const n = Object.values(contrato.entradas).reduce((a, v) => a + v.length, 0);
  console.log(`contrato regenerado desde ${base}: ${n} entradas, ${contrato.parrafos.length} párrafos`);
}

// La guarda se prueba a sí misma antes de juzgar: si el criterio de «presente» se afloja, un
// comando puede desaparecer y T2 seguir verde. Cada caso es un fallo concreto.
function autoprueba() {
  const f = [];
  const esta = (e, t) => presente('comando', e, t);
  if (esta('marker.js adhoc', 'el registro va a `adhoc.log` (cupo 8)')) f.push('un nombre de archivo (`adhoc.log`) cuenta como `marker.js adhoc`');
  if (esta('pipeline.js advisor-runs', '| `advisor-runs/<sesión>.jsonl` | lanzamientos |')) f.push('una ruta (`advisor-runs/…`) cuenta como `pipeline.js advisor-runs`');
  if (esta('pipeline.js start', '- **clocki**: `start` · `stop`')) f.push('el `start` de otro script cuenta como `pipeline.js start`');
  if (!esta('marker.js adhoc', '- **marker.js**: `get` ·\n  `adhoc set|get|clear` · `clear`.')) f.push('la referencia rápida de dos renglones no cuenta');
  if (!esta('marker.js get', '- **marker.js**: `get` · `set`')) f.push('`get` en la referencia rápida no cuenta');
  if (frontmatter(lf('---\r\nname: x\r\n---\r\ncuerpo')) !== '---\nname: x\n---\n') f.push('el frontmatter con CRLF no se reconoce');
  if (parrafos(lf('primero\r\n\r\nsegundo')).length !== 2) f.push('los párrafos con CRLF no se separan');
  return f.map((x) => `T0 AutopruebaDeLaGuarda: ${x}`);
}

// Mínimos del contrato: un fixture vaciado (regeneración contra la base equivocada, git que falla a
// medias) daría «✅ contrato completo» sin haber verificado nada. Los números son la base con
// margen: 282 entradas y 161 párrafos.
const MIN_ENTRADAS = 200, MIN_PARRAFOS = 100;

function verificar(skillPath) {
  const fallas = autoprueba();
  const c = JSON.parse(fs.readFileSync(FIXTURE, 'utf8'));
  const skill = leer(skillPath);
  const nEntradas = Object.values(c.entradas || {}).reduce((a, v) => a + (Array.isArray(v) ? v.length : 0), 0);
  const nParrafos = Array.isArray(c.parrafos) ? c.parrafos.length : 0;
  if (!c.frontmatter || nEntradas < MIN_ENTRADAS || nParrafos < MIN_PARRAFOS) {
    fallas.push(`T0 ContratoPoblado: el contrato está vacío o incompleto (${nEntradas} entradas, ${nParrafos} párrafos, frontmatter ${c.frontmatter ? 'sí' : 'no'}; mínimos ${MIN_ENTRADAS}/${MIN_PARRAFOS}) — regeneralo con --generate`);
  }

  // T1 — tamaño y frontmatter
  const bytes = Buffer.byteLength(skill, 'utf8');
  if (bytes > TOPE_BYTES) fallas.push(`T1 SkillMd_Tamano_Frontmatter: el SKILL.md pesa ${bytes} bytes (tope ${TOPE_BYTES})`);
  if (frontmatter(skill) !== c.frontmatter) fallas.push('T1 SkillMd_Tamano_Frontmatter: el frontmatter del SKILL.md no es el de la base');

  // T2 — contrato
  const texto = sinFrontmatter(skill) + '\n' + textoSteps();
  const ex = extraer(texto);
  const hist_ = new Set((c.historicos || []).map((h) => h.id));
  for (const [tipo, lista] of Object.entries(c.entradas)) {
    for (const e of lista) {
      if (hist_.has(e)) continue;
      if (!presente(tipo, e, texto, ex))fallas.push(`T2 SkillContrato_NadaFalta: falta ${tipo} «${e}» (ni en SKILL.md ni en steps/, ni en historicos)`);
    }
  }
  for (const h of c.historicos || []) {
    if (!h.motivo || !String(h.motivo).trim()) fallas.push(`T2 SkillContrato_NadaFalta: el histórico «${h.id}» no dice su motivo`);
  }

  // T3 — párrafos conservados: los del SKILL.md y los que el contrato declara que salieron a propósito
  const tiene = new Set([...parrafos(skill).map(hash), ...(Array.isArray(c.en_historia) ? c.en_historia : [])]);
  const perdidos = c.parrafos.filter((p) => !tiene.has(p.h));
  for (const p of perdidos.slice(0, 20)) fallas.push(`T3 Historia_TodoParrafoConservado: párrafo perdido: «${p.inicio}…»`);
  if (perdidos.length > 20) fallas.push(`T3 Historia_TodoParrafoConservado: … y ${perdidos.length - 20} párrafos perdidos más`);

  // T4 — las tres correcciones obligatorias
  const cuerpo = sinFrontmatter(skill);
  if (!/test-gate[\s\S]{0,400}\b4\b[^\n]*(FRENO|frena)/i.test(cuerpo)) fallas.push('T4 SkillMd_CorreccionesLab: falta el exit 4 (FRENO) del test-gate');
  // los pasos, por su nombre llano: «Preparar el pull request» es el Step 8; «Hallazgos», el 7
  if (!/Preparar el pull request[^\n]*marker\.js clear[^\n]*review/i.test(cuerpo)) fallas.push('T4 SkillMd_CorreccionesLab: falta el cierre de «Preparar el pull request» (`marker.js clear` + story en review)');
  if (!/Corrido de verdad: N de T/.test(cuerpo)) fallas.push('T4 SkillMd_CorreccionesLab: falta el resumen de la matriz en «Hallazgos» («Corrido de verdad: N de T…»)');

  return fallas;
}

// ── CLI ─────────────────────────────────────────────────────────────────────────────────────
if (require.main === module) {
  const args = process.argv.slice(2);
  try {
    if (args.includes('--generate')) { generar(); process.exit(0); }
    const i = args.indexOf('--skill');
    const skillPath = i >= 0 ? path.resolve(args[i + 1]) : path.join(SKILL_DIR, 'SKILL.md');
    const fallas = verificar(skillPath);
    if (fallas.length) {
      console.log(`❌ test-skill-contract: ${fallas.length} falla(s)`);
      for (const f of fallas) console.log('   ' + f);
      process.exit(1);
    }
    console.log('✅ test-skill-contract (SkillMd_ContractWithinCap, T6 de la story 7.23): SKILL.md ≤ 25 KB, contrato completo, historia conservada, correcciones del laboratorio presentes');
  } catch (e) {
    console.log(`❌ test-skill-contract: no pude correr — ${e.message}`);
    process.exit(1);
  }
}

module.exports = { extraer, presente, parrafos, hash, verificar };
