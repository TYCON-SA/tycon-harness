'use strict';
// integrations.js — las integraciones que la organización puede enchufar, leídas de sus manifiestos.
//
// Cada integración es una carpeta `integrations/<nombre>/` con su `integration.json`: el nombre (igual al de la carpeta),
// el nombre para mostrar, de qué tipo es (`kind`), el guion que escucha el evento de trabajo (`onWork`), sus hooks, sus
// entradas del despachador y los ajustes que pide. El núcleo no conoce ninguna por su nombre: lo que sabe está acá.
//
// Los ajustes son de dos clases:
//   · de la organización (`from: "profile"`): `integrations.<nombre>.<clave>` en el perfil del equipo (la URL de una
//     instancia, por ejemplo). Tipos: `texto`, `url`, `canales` o `puerto`.
//   · de cada persona (`type: "secreto"`): `<nombre>.<clave>`, en `<casa del arnés>/secrets/<nombre>.json`, carpeta 700 y
//     archivo 600 (en Windows, sólo la cuenta), o en la variable que declare el manifiesto. Van aparte de `config.json`
//     porque el freno de producción instalado lee ese archivo con su propia copia del lector de configuración, que no
//     conoce secciones nuevas: un secreto ahí dejaría la configuración rota para el freno hasta reinstalarlo.
// El valor de un secreto nunca se imprime ni se repite en un motivo: se dice si está o si falta.
//
// Casos: scripts/tests/work-signal.test.js, scripts/tests/time-tracking-config.test.js.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/;
const KEY_RE = /^[a-z][A-Za-z0-9_]*$/;
const ENV_RE = /^TYCON_[A-Z0-9_]+$/;
// `canales`: una lista de canales de aviso (los del canal único de los avisos); `puerto`: un entero de 1 a 65535
const PROFILE_TYPES = Object.freeze(['texto', 'url', 'canales', 'puerto']);
const KIND_RE = /^[a-z][A-Za-z0-9]*$/;
// los tipos que el núcleo busca por nombre; `toggle` es el de prender y apagar: está o no está, según su llave;
// `platform`, un conector de plataforma (scripts/lib/platform/platform.js); `mailbox`, el conector de un servicio de
// almacenamiento para el buzón de ejecuciones (la subida, scripts/metrics/upload-runs.js, y el sitio, scripts/site/sources.js)
const KINDS = Object.freeze(['timeTracking', 'notify', 'toggle', 'platform', 'mailbox']);
// las plataformas del sitio que atiende el núcleo (update-site.js); otra la trae un conector con `sitePlatform`
const SITE_PLATFORMS_CORE = Object.freeze(['azure', 'render', 'local']);
// el nombre de un proveedor de buzón, el valor de `site.mailbox.provider` y de `provider` en la llave
const PROVIDER_RE = /^[a-z][a-z0-9-]*$/;
// las operaciones del contrato de la capa, para validar un conector; se cargan recién ahí: este lector también guarda
// y lee los secretos, y un árbol al que le falte scripts/lib/platform/ no puede quedarse sin ellos
function contractOperations() {
  try { return { operations: require('./platform/contract.js').OPERATIONS }; } catch (e) {
    return { problem: `no pude cargar scripts/lib/platform/contract.js (${(e && e.code) || (e && e.message) || 'error'}): las operaciones del conector no se pueden validar` };
  }
}
const TOOLS = Object.freeze(['claude', 'codex']);
const DISPATCH_ON = Object.freeze(['post-edit']);
// Un hook de una integración, en la lista del instalador: `@int:<integración>/<ruta dentro de su carpeta>`.
const INT_PREFIX = '@int:';

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** La carpeta de las integraciones: la del árbol, o `TYCON_INTEGRATIONS_DIR` (las pruebas). */
function integrationsDir(env = process.env) {
  const v = String(env.TYCON_INTEGRATIONS_DIR || '').trim();
  return v ? path.resolve(v) : path.join(ROOT, 'integrations');
}

/** Una ruta dentro de la carpeta de la integración: sólo letras, números, punto, guion y guion bajo, separados por `/`. */
const SAFE_REL = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/;
const inside = (p) => typeof p === 'string' && SAFE_REL.test(p) && !p.split('/').some((s) => s === '..' || s === '.');
// el vocabulario de un hook, el mismo que valida la lista del aplicador (scripts/setup/apply-hooks.js): un hook que el
// aplicador rechazaría deja al manifiesto roto, con su motivo, en vez de frenar la instalación de todo lo demás
const EVENTS = Object.freeze(['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'SessionStart', 'Notification', 'SessionEnd', 'PermissionRequest', 'SubagentStop']);
const STEP_RE = /^(all|[a-z][a-z0-9-]*)$/;
const EFFECTS = Object.freeze(['blocks', 'warns', 'records']);

/**
 * El motivo por el que `name` no puede ser una integración de prender y apagar (null si puede): tiene que ser una llave
 * del lector de configuración. El lector se carga recién acá porque él también carga esta biblioteca.
 */
function toggleKeyProblem(name) {
  let cfg;
  try { cfg = require('./tycon-config.js'); } catch (e) { return `no pude cargar el lector de configuración para saber si «${name}» es una llave (${e.code || e.message})`; }
  if (typeof cfg.esIntegracion !== 'function') return `el lector de configuración no dice cuáles son sus llaves: no sé si «${name}» es una`;
  return cfg.esIntegracion(name) ? null
    : `«${name}» no es una llave del lector de configuración (integrations.<llave>): una integración de prender y apagar se prende con la suya`;
}

// `control`: qué hace el control, en una línea que no nombra la herramienta, como lo muestra «Cómo trabaja» en castellano y
// en inglés
const CONTROL_SHAPE = '«control» es { "es": "<qué hace>", "en": "<what it does>" }';
const controlText = (c) => isObject(c) && ['es', 'en'].every((k) => typeof c[k] === 'string' && c[k].trim()) && Object.keys(c).length === 2;

/**
 * Los motivos por los que el `install` de un hook no pasaría la validación de la lista de efectos
 * (scripts/setup/harness/managed.js), con la entrada que arma `effectEntries`. Sin el validador (un árbol sin él), ninguno.
 */
function installProblems(m, h) {
  const validator = path.join(__dirname, '..', 'setup', 'harness', 'managed.js');
  if (!fs.existsSync(validator)) return [];
  let effectProblems;
  // el validador que está y no carga se dice: sin él, un texto malo pasaría como bueno
  try { ({ effectProblems } = require(validator)); } catch (e) { return [`no pude cargar el validador de la lista de efectos (${e.code || e.message})`]; }
  if (typeof effectProblems !== 'function') return ['el validador de la lista de efectos no sabe validar una entrada'];
  const when = m.kind === 'toggle' ? (h.always ? 'always' : `integration:${m.name}`) : `time:${m.name}`;
  const entry = Object.assign({ id: `${h.event}:${INT_PREFIX}${m.name}/${h.script}`, kind: 'hook' }, h.install, { when, windows: Boolean(h.platforms && h.platforms.windows === true) });
  return effectProblems({ effects: [entry] }).map((p) => p.replace(/^[^:]+:@int:[^:]+: /, ''));
}

// Una opción de un comando crudo, como la declara un conector: `{ name, separateValue }`. El nombre es corto (`-d`) o
// largo (`--draft`); `separateValue` dice si el programa le lee el valor separado (`--draft false`) o sólo junto
// (`--draft=false`, y entonces `--draft false` es la opción sola y otra palabra).
const OPTION_NAME = /^(-[A-Za-z0-9]|--[A-Za-z0-9][A-Za-z0-9-]*)$/;
function optionProblems(opts, who) {
  const out = [];
  for (const o of opts) {
    const name = isObject(o) ? o.name : o;
    if (!isObject(o) || typeof o.name !== 'string' || !OPTION_NAME.test(o.name)) out.push(`${who}: la opción «${String(name)}» se escribe corta (-x) o larga (--draft)`);
    else if (typeof o.separateValue !== 'boolean') out.push(`${who}: «${o.name}»: «separateValue» es true o false`);
    else if (o.values !== undefined && !(Array.isArray(o.values) && o.values.length && o.values.every((v) => typeof v === 'string' && v.trim()))) {
      out.push(`${who}: «${o.name}»: «values» es una lista de valores escritos`);
    }
  }
  return out;
}

/**
 * Los motivos por los que los campos del borrador de un conector no valen. Los lee el freno de guardar:
 *   · `draftOptions`: por cada comando que crea un pedido (uno de `changeRequestCommands`), las opciones que lo hacen
 *     borrador, si el programa acepta una opción larga acortada (`abbreviations`) y con qué letra empieza una palabra
 *     que el programa cambia por lo que trae un archivo antes de leer sus opciones (`argumentFiles`, por ejemplo `@`);
 *   · `readyCommands`: los comandos que pasan un borrador a listo. Cada uno lleva la opción que tiene que aparecer en
 *     falso para marcarlo listo (`when`), o la que lo descarta (`unless`); sin ninguna de las dos, siempre lo marca.
 * Un campo mal escrito deja el manifiesto roto: el freno no puede adivinar qué es un borrador.
 */
function draftFieldProblems(m) {
  const out = [];
  const palabras = (c) => String(c).trim().split(/\s+/).filter(Boolean).join(' ');
  const pedidos = Array.isArray(m.changeRequestCommands) ? m.changeRequestCommands.map(palabras) : [];
  const abrevia = (x, who) => [
    ...(x.abbreviations !== undefined && typeof x.abbreviations !== 'boolean' ? [`${who}: «abbreviations» es true o false`] : []),
    ...(x.argumentFiles !== undefined && !(typeof x.argumentFiles === 'string' && /^[^\sA-Za-z0-9-]$/.test(x.argumentFiles)) ? [`${who}: «argumentFiles» es un solo signo (por ejemplo «@»)`] : []),
  ];
  if (m.draftOptions !== undefined) {
    if (!Array.isArray(m.draftOptions)) out.push('«draftOptions» es una lista: por cada comando que crea un pedido, las opciones que lo hacen borrador');
    else {
      const vistos = new Set();
      for (const d of m.draftOptions) {
        if (!isObject(d) || typeof d.command !== 'string' || !d.command.trim()) { out.push('«draftOptions»: cada entrada lleva su «command»'); continue; }
        const c = palabras(d.command);
        const who = `«draftOptions»: «${c}»`;
        if (vistos.has(c)) out.push(`${who} está dos veces`);
        vistos.add(c);
        if (!pedidos.includes(c)) out.push(`${who} no está en «changeRequestCommands»: el borrador es de un comando que crea un pedido`);
        if (!Array.isArray(d.options) || !d.options.length) out.push(`${who} lleva una lista de opciones («options»)`);
        else out.push(...optionProblems(d.options, who));
        out.push(...abrevia(d, who));
      }
    }
  }
  if (m.readyCommands !== undefined) {
    if (!Array.isArray(m.readyCommands)) out.push('«readyCommands» es una lista: los comandos que pasan un borrador a listo');
    else {
      const vistos = new Set();
      for (const r of m.readyCommands) {
        const c = isObject(r) && typeof r.command === 'string' ? palabras(r.command) : '';
        if (c.split(' ').length < 2) { out.push('«readyCommands»: un comando con su programa y su verbo («command»)'); continue; }
        const who = `«readyCommands»: «${c}»`;
        if (vistos.has(c)) out.push(`${who} está dos veces`);
        vistos.add(c);
        if (pedidos.includes(c)) out.push(`${who} crea un pedido: va en «changeRequestCommands», no acá`);
        if (r.when !== undefined && r.unless !== undefined) out.push(`${who} lleva «when» o «unless», no los dos`);
        else {
          for (const k of ['when', 'unless']) {
            if (r[k] === undefined) continue;
            if (!Array.isArray(r[k]) || !r[k].length) out.push(`${who}: «${k}» es una lista de opciones`);
            else out.push(...optionProblems(r[k], `${who}: «${k}»`));
          }
        }
        out.push(...abrevia(r, who));
      }
    }
  }
  return out;
}

/**
 * La forma del repo de un conector de plataforma (`repoShape`): sus claves en orden, la última el nombre del repo; la
 * expresión (`name`, con sus `flags`) de qué nombre vale; `nameHint`, lo que vale dicho en palabras; y, si hacen falta,
 * `optional` (claves que el repo puede no traer) y `rules` (la regla propia de una clave). La lee
 * scripts/lib/team-repos.js para validar los repos de `team-repos.json`. El problema, o null.
 */
const CLAVE_DE_REPO = /^[a-z][a-z_]*$/;
function repoShapeProblem(s) {
  if (!isObject(s)) return '«repoShape» es un objeto: las claves del repo, la expresión de qué nombre vale y su explicación';
  if (!Array.isArray(s.keys) || !s.keys.length || !s.keys.every((k) => typeof k === 'string' && CLAVE_DE_REPO.test(k)) || new Set(s.keys).size !== s.keys.length) return '«repoShape.keys» es una lista de claves distintas, en minúsculas';
  if (s.keys[s.keys.length - 1] !== 'repo') return '«repoShape.keys» termina en «repo», el nombre del repo';
  if (s.keys.includes('platform')) return '«repoShape.keys» no lleva «platform»: es la clave que elige el conector';
  if (typeof s.name !== 'string' || !s.name.startsWith('^') || !s.name.endsWith('$')) return '«repoShape.name» es una expresión de un nombre entero, de «^» a «$»';
  if (s.flags !== undefined && (typeof s.flags !== 'string' || !/^u?$/.test(s.flags))) return '«repoShape.flags» es «u» o vacío';
  try { new RegExp(s.name, s.flags || ''); } catch (e) { return `«repoShape.name» no compila (${e.message})`; }
  if (typeof s.nameHint !== 'string' || !s.nameHint.trim()) return '«repoShape.nameHint» dice en palabras qué nombre vale';
  // `optional`: las claves que un repo puede traer además de las suyas; van delante en la identidad del repo
  if (s.optional !== undefined) {
    if (!Array.isArray(s.optional) || !s.optional.every((k) => typeof k === 'string' && CLAVE_DE_REPO.test(k)) || new Set(s.optional).size !== s.optional.length) return '«repoShape.optional» es una lista de claves distintas, en minúsculas';
    if (s.optional.some((k) => k === 'platform' || s.keys.includes(k))) return '«repoShape.optional» no repite una de «keys» ni lleva «platform»';
  }
  // `defaults`: el valor que vale cuando un repo no trae una clave optativa (el servidor público, sin `host`): con él, un
  // repo sin la clave y otro que la nombra con ese valor son el mismo
  if (s.defaults !== undefined) {
    if (!isObject(s.defaults)) return '«repoShape.defaults» es un objeto: por clave optativa, su valor cuando el repo no la trae';
    for (const [k, v] of Object.entries(s.defaults)) {
      if (!Array.isArray(s.optional) || !s.optional.includes(k)) return `«repoShape.defaults.${k}»: «${k}» no es una clave de «optional»`;
      if (typeof v !== 'string' || !v.trim()) return `«repoShape.defaults.${k}» es un texto`;
    }
  }
  // `rules`: la regla propia de una clave, cuando no es la del nombre: otra expresión (`name`) o tramos (`parts`)
  if (s.rules !== undefined) {
    if (!isObject(s.rules)) return '«repoShape.rules» es un objeto: por clave, su regla';
    const todas = [...s.keys, ...(Array.isArray(s.optional) ? s.optional : [])];
    for (const [k, r] of Object.entries(s.rules)) {
      const who = `«repoShape.rules.${k}»`;
      if (!todas.includes(k)) return `${who}: «${k}» no es una clave de «keys» ni de «optional»`;
      if (!isObject(r) || (r.name === undefined) === (r.parts === undefined)) return `${who} lleva «name» o «parts», uno de los dos`;
      if (typeof r.nameHint !== 'string' || !r.nameHint.trim()) return `${who}: «nameHint» dice en palabras qué vale`;
      if (r.name !== undefined) {
        if (typeof r.name !== 'string' || !r.name.startsWith('^') || !r.name.endsWith('$')) return `${who}: «name» es una expresión de un valor entero, de «^» a «$»`;
        if (r.flags !== undefined && (typeof r.flags !== 'string' || !/^u?$/.test(r.flags))) return `${who}: «flags» es «u» o vacío`;
        try { new RegExp(r.name, r.flags || ''); } catch (e) { return `${who}: «name» no compila (${e.message})`; }
      } else {
        if (typeof r.parts !== 'string' || !/^[^\sA-Za-z0-9]$/.test(r.parts)) return `${who}: «parts» es el signo que separa los tramos (por ejemplo «/»)`;
        if (typeof r.partsHint !== 'string' || !r.partsHint.trim()) return `${who}: «partsHint» dice en palabras cómo van los tramos`;
      }
    }
  }
  return null;
}

/** Los motivos por los que un manifiesto no vale (vacío si vale). */
function problemsOf(m, folder) {
  const out = [];
  if (!isObject(m)) return ['no es un objeto JSON'];
  if (m.name !== folder) out.push(`«name» tiene que ser el nombre de la carpeta (${folder})`);
  if (!NAME_RE.test(String(m.name || ''))) out.push('«name» lleva sólo minúsculas, números y guiones');
  if (typeof m.label !== 'string' || !m.label.trim()) out.push('falta «label»');
  // el tipo se compara tal cual: uno conocido con otras mayúsculas no se encontraría nunca
  const parecido = typeof m.kind === 'string' ? KINDS.find((k) => m.kind !== k && m.kind.toLowerCase() === k.toLowerCase()) : undefined;
  if (parecido) out.push(`«kind» se escribe ${parecido}`);
  else if (typeof m.kind !== 'string' || !KIND_RE.test(m.kind)) out.push('falta «kind»');
  if (m.onWork !== undefined && !(inside(m.onWork) && /\.js$/.test(m.onWork))) out.push('«onWork» es un .js dentro de la carpeta');
  for (const k of ['hooks', 'dispatch', 'skills', 'settings']) if (m[k] !== undefined && !Array.isArray(m[k])) out.push(`«${k}» es una lista`);
  // el aplicador rechaza dos registros con el mismo evento, matcher (sin importar el orden de sus partes) y guion
  const seen = new Set();
  for (const h of Array.isArray(m.hooks) ? m.hooks : []) {
    const who = h && typeof h.script === 'string' ? h.script : 'un hook';
    if (h && typeof h === 'object') {
      const key = `${h.event}\0${String(h.matcher || '').split('|').map((x) => x.trim()).filter(Boolean).sort().join('|')}\0${h.script}`;
      if (seen.has(key)) out.push(`${who}: está dos veces para ${h.event}${h.matcher ? ` (${h.matcher})` : ''}`);
      seen.add(key);
    }
    if (!h || typeof h !== 'object' || !inside(h.script) || !/\.(js|sh|py)$/.test(h.script)) { out.push(`${who}: «script» es un .js, .sh o .py dentro de la carpeta (letras, números, «.», «-», «_» y «/»)`); continue; }
    if (!EVENTS.includes(h.event)) out.push(`${who}: «event» fuera del vocabulario (${EVENTS.join(', ')})`);
    if (h.matcher !== undefined && typeof h.matcher !== 'string') out.push(`${who}: «matcher» es un texto`);
    if (typeof h.label !== 'string' || !h.label) out.push(`${who}: falta «label»`);
    if (!h.platforms || typeof h.platforms.windows !== 'boolean') out.push(`${who}: falta platforms.windows (true o false)`);
    if (h.async !== undefined && h.async !== true) out.push(`${who}: «async» sólo puede ser true`);
    if (h.steps !== undefined && !(Array.isArray(h.steps) && h.steps.length && h.steps.every((s) => typeof s === 'string' && STEP_RE.test(s)))) out.push(`${who}: «steps» es una lista de pasos del pipeline o ["all"]`);
    if (h.effect !== undefined && !EFFECTS.includes(h.effect)) out.push(`${who}: «effect» es ${EFFECTS.join(', ')}`);
    if (h.tools !== undefined && !(Array.isArray(h.tools) && h.tools.length && h.tools.every((t) => TOOLS.includes(t)))) out.push(`${who}: «tools» es una lista de ${TOOLS.join(', ')}`);
    // `install`: los textos del hook en la lista de efectos (título, qué hace, en inglés…); su detalle lo valida la lista
    // (scripts/setup/harness/managed.js). Va en un hook que corre en Claude Code: el que corre sólo en Codex no tiene entrada
    if (h.install !== undefined) {
      if (!isObject(h.install) || typeof h.install.title !== 'string' || !h.install.title.trim()) out.push(`${who}: «install» es un objeto con su «title» y los demás textos de la lista de efectos`);
      else if (h.tools && !h.tools.includes('claude')) out.push(`${who}: «install» va sólo en un hook que corre en Claude Code`);
      else if (m.kind !== 'timeTracking' && m.kind !== 'toggle') out.push(`${who}: «install» va sólo en una integración de horas o de prender y apagar: las de otro tipo no registran hooks`);
      else {
        for (const k of ['id', 'kind', 'when', 'windows']) if (k in h.install) out.push(`${who}: «install.${k}» sale del hook, no se escribe`);
        // los textos con las mismas reglas que la lista de efectos: uno malo deja roto este manifiesto, no la lista entera
        for (const p of installProblems(m, h)) out.push(`${who}: «install»: ${p}`);
      }
    }
    if (h.control !== undefined && !controlText(h.control)) out.push(`${who}: ${CONTROL_SHAPE}`);
    // `always`: el hook corre también con la integración apagada (para decir algo de ese estado)
    if (h.always !== undefined) {
      if (h.always !== true) out.push(`${who}: «always» sólo puede ser true`);
      else if (m.kind !== 'toggle') out.push(`${who}: «always» va sólo en una integración de prender y apagar (kind toggle)`);
    }
  }
  if (m.kind === 'toggle') {
    // la llave que la prende es la del lector de configuración (`integrations.<nombre>`, con su variable): una integración
    // nueva de este tipo suma su llave al vocabulario del lector
    const key = toggleKeyProblem(m.name);
    if (key) out.push(key);
    if ((Array.isArray(m.settings) ? m.settings : []).some((s) => isObject(s) && s.from === 'profile')) out.push(`una integración de prender y apagar no lleva ajustes del perfil: integrations.${m.name} es su llave`);
  }
  if (m.kind === 'platform') {
    // un conector: el guion que atiende las operaciones, cuáles declara (sólo las del contrato), lo que puede y no
    // puede (`capabilities`) y los comandos crudos de su plataforma que miran los frenos (`rawCommands`)
    if (m.connector === undefined) out.push('falta «connector»');
    else if (!(inside(m.connector) && /\.js$/.test(m.connector))) out.push('«connector» es un .js dentro de la carpeta');
    const contrato = contractOperations();
    if (!Array.isArray(m.operations) || !m.operations.length) out.push('«operations» es una lista no vacía de operaciones del contrato');
    else if (contrato.problem) out.push(contrato.problem);
    else for (const o of m.operations) if (!contrato.operations.includes(o)) out.push(`operación desconocida: ${o} (las del contrato: ${contrato.operations.join(', ')})`);
    if (m.capabilities !== undefined && !isObject(m.capabilities)) out.push('«capabilities» es un objeto');
    if (m.rawCommands !== undefined && !(Array.isArray(m.rawCommands) && m.rawCommands.every((c) => typeof c === 'string' && c.trim()))) out.push('«rawCommands» es una lista de textos');
    // la forma la pide team-repos.js a los conectores de las plataformas que admite; si está, tiene que valer
    const forma = m.repoShape === undefined ? null : repoShapeProblem(m.repoShape);
    if (forma) out.push(forma);
    // los comandos crudos que crean o juntan un pedido: los mira el freno de guardar, que los pasa por la ventana de la
    // persona. Cada uno es uno de `rawCommands`: una sola lista de los comandos de la plataforma
    if (m.changeRequestCommands !== undefined) {
      const crudos = Array.isArray(m.rawCommands) ? m.rawCommands.map((c) => String(c).trim()) : [];
      if (!(Array.isArray(m.changeRequestCommands) && m.changeRequestCommands.every((c) => typeof c === 'string' && c.trim()))) out.push('«changeRequestCommands» es una lista de textos');
      else for (const c of m.changeRequestCommands) if (!crudos.includes(c.trim())) out.push(`«changeRequestCommands»: «${c}» no está en «rawCommands»`);
    }
    out.push(...draftFieldProblems(m));
    // la API de pedidos de la plataforma (`changeRequestApi`) y los cambios que prenden el auto-completar
    // (`changeRequestAutoComplete`): también los mira el freno de guardar
    if (m.changeRequestApi !== undefined) out.push(...problemasDeLaApi(m.changeRequestApi));
    if (m.changeRequestAutoComplete !== undefined) {
      const ok = Array.isArray(m.changeRequestAutoComplete) && m.changeRequestAutoComplete.every((c) => isObject(c)
        && typeof c.command === 'string' && c.command.trim().split(/\s+/).length >= 2 && typeof c.option === 'string' && /^--[a-z][a-z0-9-]*$/.test(c.option));
      if (!ok) out.push('«changeRequestAutoComplete» es una lista de { command: "<programa> <palabras>", option: "--<opción>" }');
    }
  } else {
    for (const k of ['changeRequestCommands', 'changeRequestApi', 'changeRequestAutoComplete', 'draftOptions', 'readyCommands']) if (m[k] !== undefined) out.push(`«${k}» es sólo de un conector de plataforma (kind platform)`);
  }
  if (m.kind === 'mailbox') {
    // un conector de buzón: el guion que lo atiende y el proveedor que lee (`site.mailbox.provider` y la llave)
    if (m.connector === undefined) out.push('falta «connector»');
    else if (!(inside(m.connector) && /\.js$/.test(m.connector))) out.push('«connector» es un .js dentro de la carpeta');
    if (typeof m.provider !== 'string' || !PROVIDER_RE.test(m.provider)) out.push('«provider» es el nombre del proveedor del buzón (minúsculas, números y guiones)');
    else if (m.provider === 'azure-blob') out.push('«provider»: azure-blob lo atiende el núcleo');
    if (!(Array.isArray(m.mailboxFields) && m.mailboxFields.length && m.mailboxFields.every((c) => typeof c === 'string' && /^[a-z][a-z0-9_]*$/.test(c) && c !== 'provider' && c !== 'threads'))) out.push('«mailboxFields» es la lista de los campos de site.mailbox del proveedor (sin provider ni threads)');
  } else if (m.mailboxFields !== undefined) out.push('«mailboxFields» es sólo de un conector de buzón (kind mailbox)');
  // `sitePlatform`: una plataforma más donde el actualizador del sitio (scripts/site/deploy/update-site.js) sabe poner la
  // imagen al día: su nombre (el de `--platform`), el guion que la atiende y las opciones que pide (`--<opción> <valor>`)
  if (m.sitePlatform !== undefined) {
    const sp = m.sitePlatform;
    if (!isObject(sp)) out.push('«sitePlatform» es { name, module, options }');
    else {
      if (typeof sp.name !== 'string' || !PROVIDER_RE.test(sp.name) || SITE_PLATFORMS_CORE.includes(sp.name)) out.push(`«sitePlatform.name» es el nombre de la plataforma (minúsculas, números y guiones; no ${SITE_PLATFORMS_CORE.join(', ')}, que atiende el núcleo)`);
      if (!(inside(sp.module) && /\.js$/.test(sp.module))) out.push('«sitePlatform.module» es un .js dentro de la carpeta');
      if (!(Array.isArray(sp.options) && sp.options.every((x) => typeof x === 'string' && /^[a-z][a-z0-9-]*$/.test(x)))) out.push('«sitePlatform.options» es la lista de las opciones que pide (minúsculas y guiones)');
    }
  }
  // `hardSignals`: los patrones de un comando o una dirección de su plataforma que el núcleo no puede sumar (los cuenta el
  // candado, scripts/ci/check-core-neutrality.js): así el núcleo no escribe ninguno
  if (m.hardSignals !== undefined) {
    if (m.kind !== 'platform' && m.kind !== 'mailbox') out.push('«hardSignals» es sólo de un conector de plataforma o de buzón (kind platform o mailbox)');
    else if (!Array.isArray(m.hardSignals)) out.push('«hardSignals» es una lista de patrones');
    else {
      for (const s of m.hardSignals) {
        if (typeof s !== 'string' || !s.trim()) { out.push('«hardSignals»: un patrón vacío contaría cualquier línea'); continue; }
        try { new RegExp(s); } catch (e) { out.push(`«hardSignals»: el patrón ${JSON.stringify(s)} no compila (${e.message})`); }
      }
    }
  }
  for (const d of Array.isArray(m.dispatch) ? m.dispatch : []) {
    if (!d || typeof d !== 'object' || !inside(d.script) || !/\.js$/.test(d.script)) { out.push('una entrada del despachador: «script» es un .js dentro de la carpeta'); continue; }
    if (!DISPATCH_ON.includes(d.on)) out.push(`${d.script}: «on» es ${DISPATCH_ON.join(' o ')}`);
    if (typeof d.name !== 'string' || !NAME_RE.test(d.name)) out.push(`${d.script}: falta «name»`);
    if (d.steps !== undefined && !(Array.isArray(d.steps) && d.steps.length && d.steps.every((s) => typeof s === 'string' && STEP_RE.test(s)))) out.push(`${d.script}: «steps» es una lista de pasos del pipeline o ["all"]`);
    if (d.effect !== undefined && !EFFECTS.includes(d.effect)) out.push(`${d.script}: «effect» es ${EFFECTS.join(', ')}`);
    if (d.control !== undefined && !controlText(d.control)) out.push(`${d.script}: ${CONTROL_SHAPE}`);
  }
  for (const s of Array.isArray(m.skills) ? m.skills : []) if (!inside(s)) out.push(`la skill «${s}» es una carpeta dentro de la integración`);
  // `mcp`: el servidor MCP de la integración (su tabla en Codex y su clave en `~/.claude.json`), definido en cada máquina.
  // Hoy sólo se sabe resolver el que sale de cada máquina: `machine` va en true (uno sin definición nadie lo registraría,
  // y el despliegue sacaría su tabla en cada vuelta)
  // `offer`: lo que dice la pregunta de la instalación de una herramienta de horas (qué hace y qué pide tener)
  if (m.offer !== undefined) {
    if (!isObject(m.offer) || typeof m.offer.does !== 'string' || !m.offer.does.trim() || typeof m.offer.needs !== 'string' || !m.offer.needs.trim()) out.push('«offer» es { "does": "<qué hace>", "needs": "<qué pide tener>" }');
    else if (m.kind !== 'timeTracking') out.push('«offer» va sólo en una integración de horas: la ofrece la pregunta de la instalación');
  }
  // Sólo lo declaran las de horas y las de prender y apagar: son las que el despliegue sabe si están prendidas. `null` es
  // «sin servidor»
  if (m.mcp !== undefined && m.mcp !== null) {
    if (!isObject(m.mcp) || typeof m.mcp.server !== 'string' || !/^[A-Za-z0-9_-]+$/.test(m.mcp.server)) out.push('«mcp» es { "server": "<letras, números, - o _>", "machine": true }');
    else if (m.mcp.machine !== true) out.push('«mcp.machine» va en true: hoy sólo se registra el servidor que se define en cada máquina');
    else if (m.kind !== 'timeTracking' && m.kind !== 'toggle') out.push(`«mcp» sólo va en una integración de horas o de prender y apagar (ésta es «${m.kind}»): de otro tipo, el despliegue no sabe si está prendida`);
  }
  for (const s of Array.isArray(m.settings) ? m.settings : []) {
    if (!isObject(s) || typeof s.key !== 'string') { out.push('un ajuste sin «key»'); continue; }
    const parts = s.key.split('.');
    if (s.type === 'secreto') {
      if (parts.length !== 2 || parts[0] !== m.name || !KEY_RE.test(parts[1])) out.push(`el secreto «${s.key}» va como ${m.name}.<clave>`);
      if (s.env !== undefined && !ENV_RE.test(String(s.env))) out.push(`la variable de «${s.key}» empieza con TYCON_`);
    } else if (s.from === 'profile') {
      if (parts.length !== 3 || parts[0] !== 'integrations' || parts[1] !== m.name || !KEY_RE.test(parts[2])) out.push(`el ajuste «${s.key}» va como integrations.${m.name}.<clave>`);
      if (!PROFILE_TYPES.includes(s.type)) out.push(`el ajuste «${s.key}» es de tipo ${PROFILE_TYPES.join(' o ')}`);
    } else out.push(`el ajuste «${s.key}» es un secreto o viene del perfil (from: "profile")`);
  }
  return out;
}

const cache = new Map();   // carpeta → { read: [{ name, text, error }], result }
/**
 * Los manifiestos de la carpeta: `{ manifests: [{ name, label, kind, dir, onWork, hooks, dispatch, settings }], problems:
 * [{ name, reasons }] }`. Uno que no se lee o no vale queda en `problems` y no se usa. Sin carpeta, ninguno.
 */
/**
 * Lo que está mal en `changeRequestApi`: `{ command: "<programa> api", routes: [{ method, path }], graphql: [nombres] }`.
 * Un `path` va sin la barra del principio, con un asterisco por cada tramo que cambia (el dueño, el repo, el número); `graphql`, los nombres de
 * las mutaciones que crean, juntan o encolan un pedido.
 */
function problemasDeLaApi(api) {
  const out = [];
  if (!isObject(api) || typeof api.command !== 'string' || api.command.trim().split(/\s+/).length !== 2) {
    return ['«changeRequestApi» es { command: "<programa> <subcomando>", routes, graphql }'];
  }
  const rutas = api.routes === undefined ? [] : api.routes;
  if (!Array.isArray(rutas) || !rutas.every((r) => isObject(r) && /^(POST|PUT|PATCH|DELETE)$/.test(r.method) && typeof r.path === 'string' && /^[A-Za-z0-9_*.-]+(\/[A-Za-z0-9_*.-]+)*$/.test(r.path))) {
    out.push('«changeRequestApi.routes» es una lista de { method: POST|PUT|PATCH|DELETE, path: "a/*/b" }');
  }
  const muts = api.graphql === undefined ? [] : api.graphql;
  if (!Array.isArray(muts) || !muts.every((n) => typeof n === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(n))) out.push('«changeRequestApi.graphql» es una lista de nombres de mutación');
  if (!rutas.length && !muts.length) out.push('«changeRequestApi» sin rutas ni mutaciones no mira nada');
  return out;
}

function listManifests({ env = process.env, dir = integrationsDir(env) } = {}) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort(); } catch (e) {
    // sin carpeta, ninguna; una carpeta que está y no se puede leer es un problema que se dice, no «sin integraciones»
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return { manifests: [], problems: [] };
    return { manifests: [], problems: [{ name: '(integrations/)', reasons: [`la carpeta no se puede leer (${e.code || e.message})`] }] };
  }
  // lo ya leído se reconoce por el texto de cada manifiesto, no por su fecha: dos escrituras seguidas pueden caer en la misma
  const read = entries.map((name) => {
    const file = path.join(dir, name, 'integration.json');
    try { return { name, text: fs.readFileSync(file, 'utf8'), error: null }; } catch (e) { return { name, text: null, error: fs.existsSync(file) ? e.message : null }; }
  });
  const hit = cache.get(dir);
  if (hit && hit.read.length === read.length && read.every((r, i) => ['name', 'text', 'error'].every((k) => r[k] === hit.read[i][k]))) return hit.result;
  const manifests = [];
  const problems = [];
  for (const { name, text, error } of read) {
    if (error !== null) { problems.push({ name, reasons: [`integration.json no se lee (${error})`] }); continue; }
    if (text === null) continue;
    let m;
    try { m = JSON.parse(text); } catch (e) { problems.push({ name, reasons: [`integration.json no se lee (${e.message})`] }); continue; }
    const reasons = problemsOf(m, name);
    if (reasons.length) { problems.push({ name, reasons }); continue; }
    manifests.push({
      name: m.name, label: m.label.trim(), kind: m.kind, dir: path.join(dir, name),
      onWork: m.onWork ? path.join(dir, name, m.onWork) : null,
      hooks: Array.isArray(m.hooks) ? m.hooks : [], dispatch: Array.isArray(m.dispatch) ? m.dispatch : [],
      skills: Array.isArray(m.skills) ? m.skills : [], settings: Array.isArray(m.settings) ? m.settings : [],
      mcp: m.mcp ? { server: m.mcp.server, machine: m.mcp.machine === true } : null,
      ...(m.kind === 'platform' ? { connector: m.connector, operations: m.operations, capabilities: isObject(m.capabilities) ? m.capabilities : {}, rawCommands: Array.isArray(m.rawCommands) ? m.rawCommands : [], changeRequestCommands: Array.isArray(m.changeRequestCommands) ? m.changeRequestCommands : [], hardSignals: Array.isArray(m.hardSignals) ? m.hardSignals : [],
        changeRequestApi: isObject(m.changeRequestApi) ? m.changeRequestApi : null, changeRequestAutoComplete: Array.isArray(m.changeRequestAutoComplete) ? m.changeRequestAutoComplete : [],
        draftOptions: Array.isArray(m.draftOptions) ? m.draftOptions : [], readyCommands: Array.isArray(m.readyCommands) ? m.readyCommands : [], repoShape: m.repoShape } : {}),
      ...(m.kind === 'mailbox' ? { connector: m.connector, provider: m.provider, mailboxFields: Array.isArray(m.mailboxFields) ? m.mailboxFields : [], hardSignals: Array.isArray(m.hardSignals) ? m.hardSignals : [] } : {}),
      offer: m.offer ? { does: m.offer.does, needs: m.offer.needs } : null,
      ...(m.sitePlatform ? { sitePlatform: { name: m.sitePlatform.name, file: path.join(dir, name, m.sitePlatform.module), options: m.sitePlatform.options } } : {}),
    });
  }
  const result = { manifests, problems };
  cache.set(dir, { read, result });
  return result;
}

/** El manifiesto de una integración por nombre (y tipo, si se pide), o null. */
function find(name, { kind = null, env = process.env, dir } = {}) {
  const n = String(name || '').trim().toLowerCase();
  return listManifests({ env, dir }).manifests.find((m) => m.name === n && (!kind || m.kind === kind)) || null;
}

/** Los conectores de buzón (kind mailbox): `[{ provider, label, file }]`, con la ruta absoluta de su guion. */
function mailboxConnectors(opts) {
  return listManifests(opts).manifests.filter((m) => m.kind === 'mailbox').map((m) => ({ provider: m.provider, label: m.label, file: path.join(m.dir, m.connector) }));
}

/** Las plataformas del sitio que traen los conectores: `[{ name, file, options }]`. */
function sitePlatforms(opts) {
  return listManifests(opts).manifests.filter((m) => m.sitePlatform).map((m) => m.sitePlatform);
}

/** El módulo del conector de buzón de un proveedor, cargado, o null si ningún conector lo atiende. Si no carga, tira. */
function mailboxConnector(provider, opts) {
  const c = mailboxConnectors(opts).find((x) => x.provider === provider);
  return c ? require(c.file) : null;
}

/**
 * Le da al lector del perfil del equipo (operations-config.js, que viaja solo y no carga integraciones) los conectores de
 * buzón ya cargados. Uno que no carga se deja afuera: su proveedor queda desconocido. Un lector viejo sin
 * `useMailboxConnectors` sigue como está.
 */
function giveMailboxConnectors(reader, opts) {
  if (!reader || typeof reader.useMailboxConnectors !== 'function') return;
  const list = [];
  for (const c of mailboxConnectors(opts)) {
    try { list.push({ provider: c.provider, module: require(c.file) }); } catch (_) { /* sin cargar, su proveedor no se conoce */ }
  }
  reader.useMailboxConnectors(list);
}

/** Los ajustes de la organización de una integración: `{ <clave>: tipo }`, o null si la integración no existe. */
function profileSettings(name, opts) {
  const m = find(name, opts);
  if (!m) return null;
  const out = {};
  for (const s of m.settings) if (s.from === 'profile') out[s.key.split('.')[2]] = s.type;
  return out;
}

/** Los secretos que declaran todas las integraciones: `[{ key: 'nombre.clave', integration, name, env }]`. */
function secretKeys(opts) {
  const out = [];
  for (const m of listManifests(opts).manifests) {
    for (const s of m.settings) if (s.type === 'secreto') out.push({ key: s.key, integration: m.name, name: s.key.split('.')[1], env: s.env || null });
  }
  return out;
}
function isSecretKey(key, opts) { return secretKeys(opts).some((s) => s.key === key); }

/** La casa del arnés (la de tycon-home.js: `TYCON_HOME`, o `~/.tycon`). */
function tyconHome(env = process.env) {
  try { return require('../setup/harness/tycon-home.js').home({ env }); } catch (_) { /* sin esa biblioteca, la misma regla acá */ }
  const v = String(env.TYCON_HOME || '').trim();
  if (v && path.isAbsolute(v)) return v;
  return path.join(env.HOME || env.USERPROFILE || os.homedir(), '.tycon');
}
function secretsDir(env = process.env) { return path.join(tyconHome(env), 'secrets'); }
function secretsFile(integration, env = process.env) { return path.join(secretsDir(env), `${integration}.json`); }

/**
 * El archivo de secretos de una integración: `{ data, damaged }`. Que no exista es `{}`; uno que no se lee o no es un
 * objeto es `damaged: true` (nunca se lee como vacío: guardar encima borraría los otros secretos que tenga).
 */
function readSecretsFile(integration, env) {
  let raw;
  try { raw = fs.readFileSync(secretsFile(integration, env), 'utf8'); } catch (e) { return e && e.code === 'ENOENT' ? { data: {}, damaged: false } : { data: {}, damaged: true }; }
  try {
    const j = JSON.parse(raw);
    return isObject(j) ? { data: j, damaged: false } : { data: {}, damaged: true };
  } catch (_) { return { data: {}, damaged: true }; }
}

/** El valor de un secreto (de su variable, o de su archivo), o null. Para pasarlo a la integración, nunca para mostrarlo. */
function readSecret(key, { env = process.env, dir } = {}) {
  const s = secretKeys({ env, dir }).find((x) => x.key === key);
  if (!s) return null;
  if (s.env && String(env[s.env] || '').trim()) return String(env[s.env]).trim();
  const v = readSecretsFile(s.integration, env).data[s.name];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/** «está» o «falta» (con el motivo si el archivo está dañado), sin el valor. */
function secretState(key, opts = {}) {
  if (readSecret(key, opts)) return 'está';
  const s = secretKeys(opts).find((x) => x.key === key);
  return s && readSecretsFile(s.integration, opts.env || process.env).damaged ? 'falta (el archivo de secretos está dañado)' : 'falta';
}

/** Sólo el usuario: 700/600 en posix; en Windows, `icacls` deja sólo a la cuenta. */
function restrictToUser(p, { platform = process.platform, dir = false } = {}) {
  if (platform !== 'win32') {
    try { fs.chmodSync(p, dir ? 0o700 : 0o600); return { ok: true }; } catch (e) { return { ok: false, reason: e.code || 'chmod falló' }; }
  }
  const user = process.env.USERNAME || os.userInfo().username;
  const r = spawnSync('icacls', [p, '/inheritance:r', '/grant:r', `${user}:${dir ? '(OI)(CI)F' : 'F'}`], { windowsHide: true, encoding: 'utf8' });
  return r.status === 0 ? { ok: true } : { ok: false, reason: `icacls salió ${r.status === null ? 'matado' : r.status}` };
}

/**
 * Guarda (o saca, con `null`) un secreto declarado en su archivo: atómico, carpeta y archivo sólo del usuario. Si no se
 * puede dejar sólo para el usuario, no queda nada escrito y falla: un secreto legible por otros no se guarda.
 * @returns {{ ok: boolean, file?: string, reason?: string }}
 */
function writeSecret(key, value, { env = process.env, platform = process.platform, dir } = {}) {
  const s = secretKeys({ env, dir }).find((x) => x.key === key);
  if (!s) return { ok: false, reason: `«${key}» no es un secreto de ninguna integración` };
  if (value !== null && (typeof value !== 'string' || !value.trim() || /\s/.test(value.trim()))) return { ok: false, reason: `${key} tiene que ser un texto sin espacios (el valor no se muestra)` };
  const folder = secretsDir(env);
  const file = secretsFile(s.integration, env);
  const current = readSecretsFile(s.integration, env);
  if (current.damaged) return { ok: false, reason: `${file} está dañado (no se lee como JSON): no lo piso, porque puede tener otros secretos — arreglalo o borralo y volvé a guardar ${key}` };
  const data = current.data;
  if (value === null) delete data[s.name]; else data[s.name] = value.trim();
  const tmpFile = `${file}.tmp-${process.pid}`;
  try {
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    const rd = restrictToUser(folder, { platform, dir: true });
    if (!rd.ok) return { ok: false, reason: `no pude dejar ${folder} sólo para tu usuario (${rd.reason}); no guardé nada` };
    if (!Object.keys(data).length) { fs.rmSync(file, { force: true }); return { ok: true, file }; }
    fs.writeFileSync(tmpFile, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    const rf = restrictToUser(tmpFile, { platform });
    if (!rf.ok) { fs.rmSync(tmpFile, { force: true }); return { ok: false, reason: `no pude dejar el archivo sólo para tu usuario (${rf.reason}); lo borré y no guardé nada` }; }
    fs.renameSync(tmpFile, file);
    return { ok: true, file };
  } catch (e) {
    try { fs.rmSync(tmpFile, { force: true }); } catch (_) { /* ya no está */ }
    return { ok: false, reason: `no pude escribir ${file} (${e.code || 'error'})` };
  }
}

/** `@int:<integración>/<ruta>` → `{ name, rel }`, o null si el spec no es de una integración. */
function parseIntSpec(spec) {
  const s = String(spec || '');
  if (!s.startsWith(INT_PREFIX)) return null;
  const rest = s.slice(INT_PREFIX.length);
  const i = rest.indexOf('/');
  if (i <= 0) return null;
  const name = rest.slice(0, i);
  const rel = rest.slice(i + 1);
  // la misma regla que el manifiesto: un spec con `..`, `\`, espacios o comillas no es de una integración
  if (!NAME_RE.test(name) || !inside(rel)) return null;
  return { name, rel };
}
/** La ruta de un spec `@int:` dentro del árbol (`integrations/<integración>/<ruta>`), o null. */
function intSpecRepoPath(spec) { const p = parseIntSpec(spec); return p ? `integrations/${p.name}/${p.rel}` : null; }
/** La ruta absoluta de un spec `@int:`, con la carpeta de las integraciones dada. */
function intSpecPath(spec, dir) { const p = parseIntSpec(spec); return p ? path.join(dir, p.name, p.rel) : null; }

/**
 * Los hooks de una integración como registros de la lista del instalador: `spec` = `@int:<integración>/<script>` y
 * `when` = `time:<integración>` para una de horas (el instalador los prende sólo si es la elegida) o
 * `integration:<integración>` para una de prender y apagar (sólo prendida; `always` en uno con `always: true`). `tool`
 * filtra por herramienta (`claude` o `codex`; un hook sin `tools` es de las dos).
 */
function hookEntries(m, { tool = null } = {}) {
  if (m.kind !== 'timeTracking' && m.kind !== 'toggle') return [];
  return m.hooks.filter((h) => !tool || !h.tools || h.tools.includes(tool)).map((h) => {
    const when = m.kind === 'toggle' ? (h.always ? 'always' : `integration:${m.name}`) : `time:${m.name}`;
    const e = { event: h.event, matcher: h.matcher || '', spec: `${INT_PREFIX}${m.name}/${h.script}`, when, platforms: { windows: h.platforms.windows }, label: h.label };
    for (const k of ['async', 'steps', 'effect']) if (h[k] !== undefined) e[k] = h[k];
    return e;
  });
}

/**
 * Las entradas de la lista de efectos de los hooks de una integración que corren en Claude Code, con los textos de su
 * manifiesto (`install`): el id, el tipo, cuándo existe y si corre en Windows salen del hook.
 */
function effectEntries(m) {
  const when = new Map(hookEntries(m, { tool: 'claude' }).map((e) => [`${e.event}:${e.spec}`, e.when]));
  return m.hooks.filter((h) => (!h.tools || h.tools.includes('claude')) && isObject(h.install)).map((h) => {
    const id = `${h.event}:${INT_PREFIX}${m.name}/${h.script}`;
    return Object.assign({ id, kind: 'hook' }, h.install, { when: when.get(id), windows: h.platforms.windows === true });
  });
}

/** Las entradas del despachador de una integración para el modo dado: `[{ name, path, steps, effect, integration, control }]`. */
function dispatchEntries(m, mode) {
  return m.dispatch.filter((d) => d.on === mode).map((d) => ({ name: d.name, path: path.join(m.dir, d.script), steps: d.steps || ['all'], effect: d.effect || 'warns', integration: m.name, control: d.control || null }));
}

module.exports = {
  INT_PREFIX, TOOLS, parseIntSpec, intSpecRepoPath, intSpecPath, hookEntries, dispatchEntries, effectEntries,
  integrationsDir, listManifests, find, mailboxConnectors, mailboxConnector, giveMailboxConnectors, sitePlatforms, SITE_PLATFORMS_CORE, profileSettings, secretKeys, isSecretKey,
  tyconHome, secretsDir, secretsFile, readSecret, secretState, writeSecret, PROFILE_TYPES,
};
