/**
 * story-skill-gate.js — el freno que impide CREAR una story Mary+GOLD a mano, sin pasar por el
 * skill que la crea (`tycon-create-story` y familia). Lógica PURA: sin fs, sin Date, sin process.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────────
 * Un agente puede escribir la story completa con un
 * heredoc de Bash (`cat > specs/story-as1-….md <<'STORYEOF'`), siguiendo `story-format.md` de
 * memoria, sin que nadie avise. Esas stories quedan
 * BIEN FORMADAS: pasan el lint de frontmatter y el validator no les encuentra un CRITICAL. O sea que
 * el resultado se ve igual y por eso ninguna capa existente lo nota. Lo que se pierde al saltear
 * el skill no es el formato, es el PROCESO: el análisis de artefactos, la inteligencia de la story
 * previa y, sobre todo, el checklist de validación en contexto fresco (`checklist.md` del skill),
 * que existe justamente para atrapar lo que el que escribió la story no puede ver.
 *
 * El patrón de falla es específico y conviene tenerlo escrito: **cuanto MÁS contexto tiene ya
 * relevado el agente, más "sobra" el skill** — el relevamiento previo da la sensación de que sólo
 * falta tipear el archivo. Es exactamente al revés: ese contexto es el input ideal del skill. Por
 * eso un aviso pasivo no lo frena: en ese momento no se siente como un salteo sino como eficiencia.
 * La regla del equipo es la de siempre: un control que hay que acordarse de respetar es un control
 * que no corre — así que esto DENIEGA, como el portón de carril y el gate de ATDD.
 *
 * ── LA CONSTANCIA ES EL VALIDADOR, NO LA LLAMADA A LA SKILL ─────────────────────────────────────
 * Llamar a la skill no prueba que se siguieron sus pasos: un modelo abierto la invocó, no hizo nada de lo
 * que dice, escribió la historia y dijo «creada y verificada». Lo que prueba que la historia se revisó es
 * que el validador de historias corrió sobre ese archivo después de su última escritura, y eso queda en la
 * cadena de la conversación que guarda la herramienta, donde el agente no escribe (`validator-record.js`).
 * Por eso: una historia nueva sin esa constancia sólo nace en borrador (`status: draft`), y pasar un
 * borrador a cualquier otro estado la pide. Pide también la constancia vigente de la revisión adversaria de la
 * historia (`story-review-record.js`): la pasa a ready-for-dev quien la escribió, después de esa revisión. El pipeline no arranca sobre un borrador, y el cierre del turno
 * insiste con la orden concreta mientras quede uno sin validar (`story-claim-check.js`).
 *
 * ── CALIBRADO (dónde NO frena — cada punto es un falso positivo que mataría el control) ─────────
 *   1. EDITAR ≠ CREAR. El pipeline edita stories existentes todo el tiempo (status, Change Log,
 *      follow-ups, Dev Agent Record, `ado_work_item:`). Una historia que existe y no está en borrador pasa
 *      siempre; un borrador se edita libre mientras no le cambien el estado.
 *   2. Sólo lo que DECLARA identidad de story (`story:` en el frontmatter cerrado — el criterio
 *      canónico de `lib/story-discovery.js`, jamás la ruta). Un PRD, un épico, una guía: pasan.
 *   3. La forma del id NO abre el portón: un id que no sigue la numeración del repo (`isWorkStoryId` +
 *      `stories.id_pattern`) se frena igual, y el mensaje lo dice. Un modelo que se saltea la skill
 *      también inventa el número; las veces que eximir esos ids dejó pasar algo, eran historias de
 *      trabajo. El material de evaluación vive en los repos del arnés (punto 4) o pasa con el escape.
 *   4. Sólo en repos bajo el arnés (`.tycon/` o stories Mary+GOLD descubiertas). Un repo suelto
 *      pasa (medido como `unknown`). Los repos del propio harness pasan siempre (plantillas, casos).
 *   5. Escapes: la firma de la persona en la ventana sobre ese archivo (`marker.js sign-file story-skill-bypass
 *      <archivo>`; la consume el Edit o Write siguiente y queda en bypass.log; `marker.js story-skill-bypass` ya no deja
 *      constancia) · env `TYCON_STORY_SKILL_GATE=off` (el dev; el agente no setea env de hooks) ·
 *      `.tycon/advisors.yaml → pipeline.story_skill_gate: false` COMMITEADO (misma regla que el
 *      portón de carril: leído con `git show HEAD:`, nunca del working tree).
 *
 * ── LÍMITES CONOCIDOS Y ASUMIDOS ────────────────────────────────────────────────────────────────
 * · Creación en DOS pasos (esqueleto sin frontmatter + Write completo; `touch` y después heredoc;
 *   frontmatter sin cerrar y un Edit que lo cierra) esquiva el discriminante "no existe en disco".
 *   Es consecuencia directa de "editar ≠ crear" y se acepta: cerrar eso obligaría a juzgar cada Edit
 *   de cada `.md`, o sea el ruido que apaga un control. Igual que el resto del arnés: anti-olvido.
 * · Por Bash, sin contenido legible (`cp`/`mv`/`tee` de un pipe), se decide por NOMBRE (`story-*.md`,
 *   `stories/*.md`): puede frenar un índice o una nota con ese nombre. El mensaje lo dice ("por el
 *   nombre parece") y el log lo distingue (`*-by-name`) para medir cuánto ruido mete. Renombrar o
 *   copiar una story EXISTENTE (`mv a.md b.md`) pasa y queda medido (`unknown-rename`).
 * · Frena si la última validación terminó con `bloquea: sí`. Un informe sin su renglón de veredicto, o con uno
 *   que no se entiende, cuenta porque corrió, y queda anotado en gates.log.
 * · La constancia se busca en la conversación de la sesión que escribe: un validador de otra sesión no se ve.
 * · Codex:
 * Codex no expone la llamada a un revisor como evento ni deja leer la conversación, así que del lado
 * Codex NO hay constancia mecánica posible. Frenar ahí obligaría al escape en CADA story legítima.
 * Decisión: bajo Codex el freno NO bloquea y deja la línea `unknown-codex` en gates.log (asimetría
 * DECLARADA en `adapters/codex/hooks.json`).
 */

'use strict';

const path = require('path');

/** Skills cuya invocación HABILITA crear stories en la sesión (la familia que las crea). */
const CREATOR_SKILLS = Object.freeze([
  'tycon-create-story',
  'bmad-create-epics-and-stories',
  'bmad-correct-course',
  'gds-create-story',
  'gds-create-epics-and-stories',
]);

const DEFAULT_TTL_MIN = 120;
// `node ${MARKER_JS} …` imprime `node "$HOME/…"`, que anda también en PowerShell
const MARKER_JS = require('./home-command.js').homePath(require('./home-command.js').pipelineRel('scripts/marker.js'));

/**
 * ¿Este skill HABILITA crear stories?
 *
 * 🔴 Acepta el nombre PELADO y el CALIFICADO por directorio. Cuando un repo tiene
 * skills en `<repo>/.claude/skills/`, Claude Code expone variantes `<dir>:<skill>` —p. ej.
 * `Backend:tycon-create-story`— y su propio system-reminder RECOMIENDA usar la variante
 * cuando los archivos están bajo ese subdirectorio. Con una comparación exacta, esa forma
 * —la que el sistema sugiere— dejaría ciego al control: el skill corre, `on-skill-invoke.js` no
 * escribe la marca, y el portón de story-a-mano sigue cerrado sin explicar por qué.
 *
 * Caso: se invoca `Backend:tycon-create-story`, el skill corre entero, y la escritura se deniega igual;
 * habría que repetir toda la invocación con el nombre pelado para que apareciera la marca.
 *
 * Sólo se recorta el prefijo hasta el ÚLTIMO `:`, y el resto tiene que ser un creator exacto: así
 * `Backend:tycon-pipeline` sigue siendo `false` y `tycon-create-story:algo-mas` también
 * (el sufijo es lo que manda, no el hecho de contener el nombre).
 */
function isCreatorSkill(name) {
  const limpio = String(name || '').trim();
  if (!limpio) return false;
  const sinPrefijo = limpio.slice(limpio.lastIndexOf(':') + 1);
  return CREATOR_SKILLS.includes(sinPrefijo);
}

/** TTL efectivo en ms: env del dev (minutos) o el default. Un valor inválido cae al default. */
function ttlMsFrom(envValue) {
  const n = Number(envValue);
  const min = Number.isFinite(n) && n > 0 ? n : DEFAULT_TTL_MIN;
  return min * 60 * 1000;
}

/**
 * ¿La marca sigue vigente? `mark` = { skill, at (ISO), … } o null. Una marca sin `at` legible no
 * vale (mejor frenar y que se vea, que aceptar una marca corrupta como salvoconducto).
 */
function markState(mark, nowMs, ttlMs) {
  if (!mark || typeof mark !== 'object') return 'none';
  const t = Date.parse(mark.at);
  if (!Number.isFinite(t)) return 'none';
  return nowMs - t <= ttlMs ? 'valid' : 'expired';
}

/**
 * El `status:` del frontmatter de un texto, o null si no lo declara. Es LA lectura del estado para el freno, el cierre
 * del turno y el arranque del pipeline: si leyeran distinto, un borrador podría pasar el freno como borrador y arrancar
 * como listo. Acepta el BOM, `---` con espacios al final, un espacio antes de `:` y un comentario `# …`. Con dos
 * renglones `status:` distintos devuelve `mixed`: no es un borrador limpio, y en disco cuenta como borrador.
 */
function statusOf(text) {
  const fm = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(String(text || '').replace(/^﻿/, ''));
  if (!fm) return null;
  const vals = [];
  for (const l of fm[1].split(/\r?\n/)) {
    const m = /^status[ \t]*:[ \t]*(.*)$/.exec(l);
    if (m) vals.push(m[1].replace(/[ \t]+#.*$/, '').trim().replace(/^["']|["']$/g, '').trim().toLowerCase());
  }
  if (!vals.length) return null;
  return vals.every((v) => v === vals[0]) ? vals[0] : 'mixed';
}

/** ¿El estado en disco es de borrador? (`mixed` también: pasarlo a otro estado pide la constancia) */
const isDraftStatus = (s) => s === 'draft' || s === 'mixed';

/**
 * Veredicto del freno. PURA — recibe todo lo que necesita y devuelve la decisión.
 *
 * Una historia nueva sin la constancia del validador nace sólo en borrador (`status: draft`); pasar un borrador a
 * cualquier otro estado pide la constancia (`record`: el validador corrió sobre ese archivo después de su última
 * escritura, `validator-record.js`). Una historia que ya existe y no está en borrador se edita siempre: el pipeline la
 * toca todo el tiempo. La llamada a la skill no abre el freno: no prueba que se siguieron sus pasos.
 *
 * @param {object} a
 * @param {string}  a.filePath          archivo que el tool call quiere escribir
 * @param {boolean} a.existsOnDisk      ya existe → editar, no crear
 * @param {string|null} a.prevStatus    el estado en disco (si existe)
 * @param {string|null} a.status        el estado que queda después de escribir (null = no se puede ver: terminal)
 * @param {boolean} a.isStoryCandidate  el contenido (o, por Bash, el nombre) declara identidad de story
 * @param {boolean} a.isHarness         vive en un repo del propio harness
 * @param {boolean} a.repoUnderHarness  el repo trabaja con el arnés (.tycon/ o stories descubiertas)
 * @param {boolean} a.idIsWork          el id declarado sigue la numeración del repo (null = no se pudo leer); sólo cambia el texto
 * @param {boolean} [a.record]          hay constancia del validador
 * @param {boolean} [a.review]          hay constancia vigente de la revisión adversaria de la historia
 * @param {boolean} [a.gateEnabled]     config commiteada del repo (default true)
 * @param {boolean} [a.isCodex]         herramienta sin la conversación legible → no se frena (unknown)
 * @returns {{action:'pass'|'block', kind:string, reason:string}}
 */
const VALIDADA = 'el validador corrió sobre la historia después de su última escritura, y tiene su revisión adversaria vigente';

function computeStorySkillGate({
  filePath, existsOnDisk, prevStatus = null, status = null, isStoryCandidate, isHarness, repoUnderHarness, idIsWork,
  record = false, review = false, gateEnabled = true, isCodex = false,
}) {
  if (!isStoryCandidate) return { action: 'pass', kind: 'not-story', reason: 'no declara identidad de story' };
  if (existsOnDisk && !isDraftStatus(prevStatus)) return { action: 'pass', kind: 'exists', reason: 'la story ya existe y no está en borrador — editar no es crear' };
  if (isHarness) return { action: 'pass', kind: 'harness', reason: 'repo del propio harness (plantillas, casos del banco)' };
  if (!gateEnabled) return { action: 'pass', kind: 'repo-off', reason: 'apagado por .tycon/advisors.yaml (pipeline.story_skill_gate: false, commiteado)' };
  if (repoUnderHarness === false) return { action: 'pass', kind: 'unknown-no-harness', reason: 'el repo no trabaja con el arnés (sin .tycon/ ni stories) — no se frena, queda medido' };
  const name = path.basename(String(filePath || ''));
  if (existsOnDisk) {
    if (status === 'draft') return { action: 'pass', kind: 'draft-edit', reason: 'editar un borrador sin cambiarle el estado' };
    if (record && review) return { action: 'pass', kind: 'validated', reason: VALIDADA };
    if (isCodex) return { action: 'pass', kind: 'unknown-codex', reason: 'Codex no deja leer la conversación — sin constancia posible del validador, no se frena, queda medido' };
    if (record) return { action: 'block', kind: 'draft-promote-sin-revision', reason: `pasar el borrador ${name} a ${status || 'otro estado'} sin la revisión adversaria de la historia` };
    return {
      action: 'block', kind: 'draft-promote',
      reason: status == null
        ? `escribir sobre el borrador ${name} desde la terminal (no se ve qué cambia) sin constancia del validador`
        : `pasar el borrador ${name} a ${status} sin constancia del validador`,
    };
  }
  // Un id con otra forma que la del repo no abre el portón: un modelo que se saltea la skill también inventa el número
  // (G-1 en un repo que numera por épica); el mensaje lo dice.
  if (status === 'draft') return { action: 'pass', kind: 'new-draft', reason: 'historia nueva en borrador' };
  if (record && review) return { action: 'pass', kind: 'validated', reason: VALIDADA };
  if (isCodex) return { action: 'pass', kind: 'unknown-codex', reason: 'Codex no deja leer la conversación — sin constancia posible del validador, no se frena, queda medido' };
  if (record) return { action: 'block', kind: 'new-sin-revision', reason: `story nueva (${name}) en ${status || 'un estado que no se ve'} sin la revisión adversaria de la historia` };
  return {
    action: 'block', kind: 'new-not-draft',
    reason: `story nueva (${name}) en ${status || 'un estado que no se ve'} sin constancia del validador` +
      (idIsWork === false ? ' (y su número no sigue la numeración de las historias del repo)' : ''),
  };
}

/**
 * Las formas de pedir la firma sobre el archivo, como las armó story-skill-gate-io.js (`firma.renglones`, de
 * owner-window.js con la sesión del evento). Este archivo no arma el comando: sin las formas, dice qué firma pedir.
 */
function renglonesDeLaFirma(firma, filePath) {
  // sin lo que dijo la ventana, las dos formas salen igual de owner-window.js (sin sesión: la de la terminal no se da)
  let renglones = firma && Array.isArray(firma.renglones) && firma.renglones.length ? firma.renglones : null;
  if (!renglones) {
    try {
      renglones = require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'owner-window.js'))
        .formasDeFirmar('story-skill-bypass', filePath, null).renglones;
    } catch (e) {
      renglones = [`la firma de archivo story-skill-bypass sobre ${filePath}, en la ventana de permiso (no pude armar el comando: ${e.message})`];
    }
  }
  return renglones.map((l) => `       · ${l}`);
}

/** Texto del bloqueo: qué pasó, por qué frena, y la salida concreta. */
// `firma`: lo que dijo la ventana (`{ comando, comandoTerminal, renglones, motivo }`): el cartel da las dos formas.
// `reglas`: las de la última validación. `problem`: por qué repetir el cambio no va a alcanzar, si se sabe.
function blockMessage(r, { filePath, via, byName = false, firma = null, reglas = null, problem = null } = {}) {
  const rel = path.basename(String(filePath || ''));
  if (/-sin-revision$/.test(r.kind)) return mensajeSinRevision(r, { filePath, via, firma });
  if (/-validation-blocks\b/.test(r.kind)) return validationBlocksMessage({ filePath, via, firma, reglas });
  if (/-request-missing\b/.test(r.kind)) return requestMissingMessage({ filePath, via, problem, fromSubagent: /-subagent\b/.test(r.kind) });
  const promote = /^draft-promote/.test(r.kind);
  const terminal = promote && /terminal/.test(r.reason || '');
  const what = promote
    ? (terminal ? `está en borrador (status: draft) y este comando escribe sobre ella` : `está en borrador y la querés pasar a otro estado`)
    : byName
      ? 'por el NOMBRE parece una story Mary+GOLD NUEVA (no pude leer su contenido desde este comando)'
      : 'es una story Mary+GOLD NUEVA que no está en borrador';
  return [
    `🔴 HISTORIA SIN VALIDAR — escritura DENEGADA: "${rel}" ${what}, y en esta conversación no consta que el validador`,
    '   de historias (tycon-story-validator) haya corrido sobre ese archivo después de su última escritura.',
    via ? `   (vía ${via})` : '',
    /numeración/.test(r.reason || '') ? '   Además, su número no sigue la numeración de las historias del repo: el que corresponde lo elige la skill.' : '',
    byName ? '   Si NO es una story (un índice, una nota): escribila con la tool Write, o renombrala con `git mv` — el nombre es lo único que este comando deja ver.' : '',
    '',
    '   Por qué frena: una historia escrita sin los pasos de la skill (tycon-create-story) llegaba al pipeline como si',
    '   estuviera revisada, y el agente decía «creada y verificada» sin que el validador la hubiera visto.',
    '',
    '   Qué hacer AHORA:',
    '',
    promote
      ? (terminal ? '   (a) Editala con la tool Edit, no por la terminal. Para pasarla a ready-for-dev, primero corré el validador.'
        : '   (a) Corré el validador de historias (tycon-story-validator) sobre ese archivo y, si pasa, volvé a hacer este cambio.')
      : '   (a) Escribila con `status: draft`. Después corré el validador de historias (tycon-story-validator) sobre ese\n' +
        '       archivo y, si pasa, pasala a ready-for-dev. La skill tycon-create-story hace esos pasos en orden.',
    '',
    '   (b) Saltear el validador lo decide la persona, no vos. Si te lo pide, la firma:',
    ...renglonesDeLaFirma(firma, filePath),
    '       y, con su «Sí», repetí esta escritura con Edit o Write. La firma vale una vez y queda anotada.',
    firma && firma.motivo ? `       (No hay firma: ${firma.motivo}.)` : '',
  ].filter((l) => l !== '').join('\n');
}

/** El cartel cuando el validador ya corrió y falta la revisión adversaria de la historia. */
function mensajeSinRevision(r, { filePath, via, firma }) {
  const rel = path.basename(String(filePath || ''));
  return [
    `🔴 HISTORIA SIN REVISIÓN ADVERSARIA — escritura DENEGADA: "${rel}" no puede dejar el borrador: el validador corrió,`,
    '   pero no hay una revisión adversaria vigente de esta historia.',
    via ? `   (vía ${via})` : '',
    '',
    '   Por qué frena: una historia pasa a ready-for-dev cuando la escribió una sesión y pasó la revisión adversaria, que',
    '   busca lo que el validador no ve. Una revisión de un texto anterior, o que espera una respuesta, no cuenta.',
    '',
    '   Qué hacer AHORA:',
    '',
    '   (a) Lanzá la revisión adversaria (tycon-story-adversarial-reviewer) sobre ese archivo, resolvé lo que encuentre y',
    '       anotala con `pipeline.js story-review-record --story <archivo> --result <limpio | corregido | preguntado>`.',
    '       Si el portón de la revisión dice que no corresponde (`run: false`), anotá ese salteo como dice la skill.',
    '       Después volvé a hacer este cambio. La skill tycon-create-story hace esos pasos en orden.',
    '',
    '   (b) Saltear la revisión lo decide la persona, no vos. Si te lo pide, la firma:',
    ...renglonesDeLaFirma(firma, filePath),
    '       y, con su «Sí», repetí esta escritura con Edit o Write. La firma vale una vez y queda anotada.',
    firma && firma.motivo ? `       (No hay firma: ${firma.motivo}.)` : '',
  ].filter((l) => l !== '').join('\n');
}

/** El cartel cuando el validador corrió y su última respuesta dice que algo bloquea. */
function validationBlocksMessage({ filePath, via, firma, reglas }) {
  const cuales = Array.isArray(reglas) && reglas.length ? ` (${reglas.join(', ')})` : '';
  return [
    `🔴 LA VALIDACIÓN DICE QUE ALGO BLOQUEA — escritura DENEGADA: "${path.basename(String(filePath || ''))}" no puede dejar el borrador: la`,
    `   última vez que corrió, el validador de historias (tycon-story-validator) terminó con «bloquea: sí»${cuales}.`,
    via ? `   (vía ${via})` : '',
    '',
    '   Por qué frena: lo que el validador marca como bloqueo hace que la historia no se pueda programar tal como está.',
    '',
    '   Qué hacer AHORA:',
    '',
    '   (a) Arreglá lo que encontró y volvé a correr el validador sobre ese archivo. Cuando termine sin nada que bloquee,',
    '       hacé este cambio otra vez. Repetirlo sin eso se niega igual.',
    '',
    '   (b) Pasarla con el bloqueo lo decide la persona, no vos. Si te lo pide, la firma:',
    ...renglonesDeLaFirma(firma, filePath),
    '       y, con su «Sí», repetí esta escritura con Edit o Write. La firma vale una vez y queda anotada.',
    firma && firma.motivo ? `       (No hay firma: ${firma.motivo}.)` : '',
  ].filter((l) => l !== '').join('\n');
}

/** El cartel cuando el pedido que se juzga no apareció en la conversación: no se sabe si el validador corrió. */
function requestMissingMessage({ filePath, via, fromSubagent = false, problem = null }) {
  return [
    `🔴 NO PUDE COMPROBAR LA VALIDACIÓN — escritura DENEGADA: "${path.basename(String(filePath || ''))}" no cambió.`,
    via ? `   (vía ${via})` : '',
    ...(fromSubagent ? [
      '   Lo pidió un subagente, y su pedido no queda en la conversación principal: no se ve si el validador de historias',
      '   (tycon-story-validator) corrió antes. No quiere decir que falte validar.',
      '   Qué hacer AHORA: no lo repitas desde el subagente. Este cambio lo hace la conversación principal.',
    ] : [
      '   No quiere decir que falte validar: la herramienta escribe este pedido en la conversación recién después de esta',
      '   respuesta, y desde ahí se ve si el validador de historias (tycon-story-validator) corrió antes.',
      '   Qué hacer AHORA: repetí el cambio una vez, tal cual, sin tocar antes la historia. No hace falta correr de nuevo',
      '   el validador ni pedir una firma.',
      problem ? `   Ojo: ${problem}, y sin ese registro repetirlo no alcanza.` : '',
      '   Si lo repetís y vuelve a salir, avisale a la persona: es una falla del arnés, no de la historia.',
    ]),
  ].filter((l) => l !== '').join('\n');
}

module.exports = {
  CREATOR_SKILLS, DEFAULT_TTL_MIN, MARKER_JS,
  isCreatorSkill, ttlMsFrom, markState, statusOf, isDraftStatus, computeStorySkillGate, blockMessage,
};
