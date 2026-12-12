#!/usr/bin/env node
'use strict';
// operations-config.js — la configuración de los nocturnos de una organización.
//
// POR QUÉ EXISTE: a quién se asigna un Bug de dependencias y quiénes revisan los pedidos que abren los nocturnos lo
// declara cada organización, sin un mail escrito en el código ni variables de las definiciones de Azure.
// `operations.json`, en la raíz del repo de operaciones de la organización, lo declara.
// Ese repo NO se instala en las máquinas: la lista de personas no le llega a todo el equipo.
// La leen los pipelines de operaciones y el sitio de la organización. Quién puede cambiarla lo deciden los
// permisos de ese repo.
//
// LA FORMA (versión 1):
//   { "version": 1,
//     "owners": { "default": <identidad>,                    obligatorio — a quién, cuando no se deduce un dueño
//                 "by_project": { "<proyecto>": <identidad> } },  opcional — el responsable de cada proyecto
//     "reviewers": { "dependencies": [<identidad>, …],      opcional — quiénes revisan los pedidos de dependencias
//                    "watcher": [<identidad>, …] },         opcional — y los del vigilante
//     "site": { "access": [ { "role": "maintainer" | "dev",  opcional — quién entra al sitio y qué ve: una
//                             "emails": [<correo>, …] }, … ],   entrada por persona, con uno o más correos; un correo no
//                                                            está en dos entradas. Sin ella, el sitio la arma con
//                                                            `maintainers` y las personas de `people.machines`
//               "maintainers": [<correo>, …],                la forma corta: quiénes mantienen. Con `access` puesta,
//                                                            no va (una sola fuente)
//               "mailbox": { "provider": "azure-blob",        opcional — el buzón de corridas que lee el sitio
//                            "account": <texto>, "container": <texto>, "threads": <bool> },  threads: true baja también
//                                                            las conversaciones y los cambios de git para el detalle de
//                                                            la pestaña Corridas, si el sitio tiene disco
//               "refresh_minutes": <5 a 120>,              opcional — cada cuánto se releen las fuentes
//               "url": "https://…",                           opcional — la dirección del sitio, sólo https y sin usuario
//                                                            ni clave: va en el aviso de la mañana
//               "auto_apply": <bool>,                       opcional — true: «Proponer» de quien mantiene el sitio
//                                                            aprueba y completa el pedido con la identidad del sitio, si
//                                                            las políticas de main lo dejan; sin la clave, false
//               "update": "auto" | "notice",               opcional — cómo se mantiene al día el sitio:
//                                                            "auto", el nocturno instala la versión nueva de stable, la
//                                                            prueba y vuelve atrás si falla; sin la clave, "notice"
//               "brand": { "name": <texto>,                 opcional — la marca del sitio: el nombre de la organización,
//                          "logo": <ruta en este repo, .png o .svg>, el logo (vive acá, en el repo de operaciones) y
//                          "dark": "invert" | "keep" },       qué hacer con él en el tema oscuro (por defecto, invertirlo)
//               "prices": { "<modelo>": { "lectura": <n>,    opcional — los precios del costo estimado de la pestaña
//                   "escritura": <n>, "cache": <n>,          «Horas y tokens», en dólares por millón de tokens (lectura:
//                   "cache_escrita_5m": <n>,                 la entrada sin caché; escritura: la salida; cache: la lectura
//                   "cache_escrita_1h": <n>,                 de caché; cache_escrita_*: la escritura de caché de 5 minutos
//                   "fuente": "https://…",                   y de 1 hora, opcionales), con la página de donde salió cada
//                   "fecha": "AAAA-MM-DD" } } },             uno y el día en que se tomó. Un modelo sin precio no se
//                                                            cuenta como cero
//     "work_items": { "type": <tipo de work item>,             opcional — el pedido de una vulnerabilidad: su tipo; si
//                                                            no existe en un proyecto, va su elemento de backlog
//         "fixed_fields": { <campo>: texto | número },        los campos de todos los pedidos de ese tipo
//         "by_severity": { "critical"|"high"|"moderate"|"low": { <campo>: texto | número } } },
//                                                            los de cada gravedad; pisan a los fijos. Sin la clave, el
//                                                            pedido es el elemento de backlog de cada proyecto
//         "org": <organización>, "project": <proyecto> },     dónde va el pedido de un arreglo de ejecuciones o del
//                                                            vigilante (con `type`, su tipo). Sin las dos, ese pedido
//                                                            no se crea y la noche dice que falta configurarlo
//     "notify": { "channel": "telegram" | "slack" | "teams" }, opcional — por dónde sale el aviso de los nocturnos
//                                                            Sin `notify` no se manda nada. El destino
//                                                            (el chat, el token, la dirección del webhook) va en los
//                                                            secretos del pipeline, nunca acá.
//     "findings": { "resolve_after_nights": 1..30 },          opcional — cuántas noches medidas seguidas sin aparecer
//                                                            resuelven una ficha de la noche. Sin la
//                                                            clave, 3. Lo lee scripts/nightly/findings/cycle.js
//     "nightly": { "sources": [ { "platform": <plataforma>,  opcional — las fuentes cuyos repos mide la noche: cada
//                                 …claves de la fuente } ] }, una con la forma del repo de su conector sin `repo` (el
//                                                            dueño o el grupo). Un problema adentro no anula el archivo:
//                                                            sale en `sectionProblems.nightly` y `data` viene sin la
//                                                            sección. Lo lee scripts/nightly/sources.js
//     "people": {                                            opcional — quién es quién
//       "machines": { "<máquina>": {                         opcional — cada máquina confirmada por un mantenedor
//           "person": <correo>,                              la persona dueña de las corridas de esa máquina
//           "reported_sha256": <64 hexadecimales> | null,    la huella del correo que informaba la máquina al confirmar
//           "confirmed_by": <correo>,                        quién la confirmó
//           "confirmed_on": "AAAA-MM-DD" } },                y qué día
//       "hidden_machines": { "<máquina>": {                  opcional — las máquinas que el sitio no muestra
//           "reason": "not_team" | "hidden",                 no es del equipo (nunca se confirmó) u ocultada
//           "hidden_by": <correo>,                           quién la ocultó
//           "hidden_on": "AAAA-MM-DD" } },                   y qué día. Su carpeta del buzón y su entrada de
//                                                            `machines`, si tiene, quedan como están
//       "projects": { "<correo>": {                          opcional — en qué productos trabaja cada persona
//           "add": [<producto>, …],                          los productos que ve: sólo los declarados acá
//           "remove": [<producto>, …] } } } }              se sigue leyendo sin efecto; el sitio lo limpia al proponer
//   En `site`, una clave con forma de secreto (token, secret, sas, password, key…) es un problema en cualquier nivel: los
//   secretos del sitio van en las variables de su plataforma.
//   <identidad> = el nombre único de la plataforma: el principalName de Azure (el que viaja en System.AssignedTo) o
//   el usuario de GitHub. Nunca un chat de Telegram ni un token: esos siguen en el grupo de variables secreto.
//   <máquina> = la carpeta de la máquina en el buzón de corridas, con la forma FORMA_MAQUINA (minúsculas, sin espacios).
//   <correo> = un correo con forma de correo; se compara sin mayúsculas ni espacios alrededor (lo hace people.js).
//   `reported_sha256` es el sha256 del correo informado, en minúsculas y sin espacios alrededor; NUNCA el correo en
//   claro: el archivo queda en la historia de git del repo de operaciones para siempre. `null` si la máquina no
//   informaba correo al confirmarla.
//     "deployments": {                                       opcional — de qué sistema se leen los despliegues
//       "provider": "azure" | "github",
//       "products": { "<producto>": { "staging": [<entrada>…], "production": [<entrada>…] } } }   listas no vacías
//   Una entrada de Azure: { "pipeline": "<proyecto>/<nombre exacto de la definición>", "stages": ["<identificador>", …] }
//   (el identificador del YAML, exacto: nunca el nombre visible ni un pedazo de texto). Una de GitHub: { "repo":
//   "<dueño>/<repo>", "environment": "<nombre>", "workflow": "<archivo>" } (`workflow` opcional, sólo en staging). Un
//   proveedor desconocido es un problema, no se ignora.
//   Las claves que empiezan con `__` son comentarios; cualquier otra desconocida es un problema en su ruta.
//
// EL CONTRATO: el mismo de scripts/lib/team-repos.js — `parse(text)` → `{ ok, data, problems: [{ path, message }] }`,
// sin datos a medias; `load(file)` suma `couldNotRead`.
//
// A mano: node scripts/lib/operations-config.js <archivo> [--json]   → exit 0 válido · 1 con problemas · 2 no pude leer

if (require.main === module) try { require('./script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');

const VERSION = 1;
const KEYS = ['version', 'owners', 'reviewers', 'site', 'people', 'deployments', 'notify', 'work_items', 'findings', 'nightly'];
const NIGHTLY_KEYS = ['sources'];
// el pedido de trabajo de una vulnerabilidad: el tipo de work item y sus campos (lo lee la revisión nocturna)
const WORK_ITEM_KEYS = ['type', 'fixed_fields', 'by_severity', 'org', 'project'];
const SEVERITIES = ['critical', 'high', 'moderate', 'low'];
// el ciclo de lo que encuentra la noche cuántas noches medidas seguidas sin aparecer resuelven una ficha
const FINDINGS_KEYS = ['resolve_after_nights'];
const RESOLVE_AFTER_MIN = 1;
const RESOLVE_AFTER_MAX = 30;
// De qué sistema se leen los despliegues de cada producto. Sin nombres por defecto: todo lo declara la
// organización (el identificador EXACTO de cada stage, o el environment de GitHub).
const DEPLOYMENT_PROVIDERS = ['azure', 'github'];
const DEPLOYMENT_SIDES = ['staging', 'production'];
const AZURE_ENTRY_KEYS = ['pipeline', 'stages'];
const GITHUB_ENTRY_KEYS = ['repo', 'environment', 'workflow'];
// sin segmentos hechos sólo de puntos: «../..» desviaría la ruta de la API adonde va el token
const GITHUB_REPO = /^(?!\.+\/)[A-Za-z0-9_.-]+\/(?!\.+$)[A-Za-z0-9_.-]+$/;
const OWNER_KEYS = ['default', 'by_project'];
const REVIEWER_KEYS = ['dependencies', 'watcher'];
// el sitio de la organización. Todas opcionales; la pestaña Configuración del sitio la edita.
const SITE_KEYS = ['access', 'maintainers', 'mailbox', 'refresh_minutes', 'url', 'brand', 'auto_apply', 'update', 'hidden_cards', 'invitations', 'offices', 'prices'];
// los precios del costo estimado: tres números por modelo, en dólares por millón, con su fuente y su fecha
const PRICE_KEYS = ['lectura', 'escritura', 'cache', 'cache_escrita_5m', 'cache_escrita_1h', 'fuente', 'fecha'];
const PRICE_PARTS = ['lectura', 'escritura', 'cache'];
// la escritura de caché de 5 minutos y de 1 hora: opcionales (sin ellas, esa parte del costo no se cuenta y se dice)
const PRICE_OPTIONAL_PARTS = ['cache_escrita_5m', 'cache_escrita_1h'];
// el nombre de un modelo como lo escriben las conversaciones (claude-opus-5-5, gpt-5.6-terra, kimi-k2.7-code:cloud): la
// misma forma que sube cada máquina (scripts/lib/transcript-tokens.js)
const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const OFFICES_KEYS = ['visibility'];
const OFFICES_VISIBILITY = ['maintainers', 'everyone'];
// la marca de cada persona invitada desde el sitio: quién la invitó y cuándo (la invitación la manda el sitio)
const INVITATION_KEYS = ['por', 'el'];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
// la lista de quién entra al sitio (el rol de cada uno sale sólo de ahí, con cualquier proveedor)
const ACCESS_KEYS = ['role', 'emails'];
const ACCESS_ROLES = ['maintainer', 'dev'];
const BRAND_KEYS = ['name', 'logo', 'dark'];
const BRAND_THEME_OPTIONS = ['invert', 'keep'];
// el logo: una ruta relativa dentro del repo de operaciones, sin subir de carpeta, a un .png o un .svg
const BRAND_LOGO = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[A-Za-z0-9._\/-]{1,200}\.(png|svg)$/;
const BRAND_NAME_MAX = 80;
// el canal del aviso. Sin canal por defecto: sin `notify`, no se manda (un canal por defecto sería un valor de
// una organización en el código). Lo lee scripts/lib/notify.js (`canalDe`).
// `channel` es el nombre viejo de la lista de canales: los elige el perfil del equipo (integrations.notify.channels) y la
// noche usa éste sólo si el perfil no trae la lista. `mail_from` y `mail_to` (destinatarios separados por coma) son el
// remitente y los destinatarios del correo de la noche: direcciones de la organización, no credenciales.
const NOTIFY_KEYS = ['channel', 'mail_from', 'mail_to'];
const NOTIFY_CHANNELS = ['telegram', 'slack', 'teams', 'mail'];
const MAILBOX_KEYS = ['provider', 'account', 'container', 'threads'];
// los proveedores del buzón: azure-blob, que atiende el núcleo, y los de los conectores de buzón de integrations/
// (kind mailbox). Este lector viaja solo y no carga su código: de cada uno lee su manifiesto como JSON (el proveedor, su
// nombre y sus campos de site.mailbox, `mailboxFields`). Sin la carpeta integrations/ al lado, sólo azure-blob. La forma
// de cada campo la valida el conector (`problemasDelBuzon`) cuando quien tiene el arnés completo se lo da ya cargado
// (`useMailboxConnectors`, desde integrations.js → giveMailboxConnectors); si no, la valida al usarlo
const PROVIDER_NAME = /^[a-z][a-z0-9-]*$/;
const FIELD_NAME = /^[a-z][a-z0-9_]*$/;
function mailboxManifests() {
  const dir = String(process.env.TYCON_INTEGRATIONS_DIR || '').trim() || `${__dirname}/../../integrations`;
  const out = new Map();
  let nombres = [];
  try { nombres = fs.readdirSync(dir); } catch (_) { return out; }
  for (const n of nombres) {
    let m;
    try { m = JSON.parse(fs.readFileSync(`${dir}/${n}/integration.json`, 'utf8')); } catch (_) { continue; }
    if (!m || m.kind !== 'mailbox' || typeof m.provider !== 'string' || !PROVIDER_NAME.test(m.provider) || m.provider === 'azure-blob') continue;
    const campos = Array.isArray(m.mailboxFields) && m.mailboxFields.every((c) => typeof c === 'string' && FIELD_NAME.test(c) && c !== 'provider' && c !== 'threads') ? [...m.mailboxFields] : null;
    out.set(m.provider, { label: typeof m.label === 'string' ? m.label : m.provider, campos });
  }
  return out;
}
const MAILBOX_MANIFESTS = mailboxManifests();
const MAILBOX_PROVIDERS = ['azure-blob', ...MAILBOX_MANIFESTS.keys()];
let mailboxGiven = null;
/** Los conectores de buzón ya cargados (`[{ provider, module }]`): con ellos, el lector valida la forma de sus campos. */
function useMailboxConnectors(list) {
  mailboxGiven = new Map();
  for (const c of Array.isArray(list) ? list : []) if (c && typeof c.provider === 'string' && c.module) mailboxGiven.set(c.provider, c.module);
}
/** El conector de buzón de un proveedor, ya dado, o null. */
const mailboxConnector = (provider) => (mailboxGiven && mailboxGiven.get(provider)) || null;
/** Los campos de `site.mailbox` de un proveedor, además de provider y threads; null si no se conocen. */
function mailboxFields(provider) {
  if (provider === 'azure-blob') return ['account', 'container'];
  const m = MAILBOX_MANIFESTS.get(provider);
  return m && m.campos ? [...m.campos] : null;
}
/** El nombre para mostrar de cada proveedor del buzón: `{ <proveedor>: <nombre> }`. */
function mailboxLabels() {
  const out = { 'azure-blob': 'Azure Blob Storage' };
  for (const [provider, m] of MAILBOX_MANIFESTS) out[provider] = m.label;
  return out;
}
const REFRESH_MIN = 5;
const REFRESH_MAX = 120;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACCOUNT = /^[a-z0-9]{3,24}$/;
const CONTAINER = /^[a-z0-9](?:[a-z0-9-]{1,61})[a-z0-9]$/;
// Una clave con forma de secreto, en cualquier nivel de `site`: los secretos van a las variables de la plataforma, nunca a
// un archivo que cambia por pedido y que leen los nocturnos.
const SECRET_KEY = /token|secret|sas|password|passwd|pwd|key|credential/i;
// Una identidad: sin espacios ni controles; un principalName de Azure (usuario@dominio) o un usuario de GitHub.
const IDENTITY = /^[^\s@]+(@[^\s@]+)?$/;
// Quién es quién
const PEOPLE_KEYS = ['machines', 'hidden_machines', 'projects'];
const MACHINE_KEYS = ['person', 'reported_sha256', 'confirmed_by', 'confirmed_on'];
const HIDDEN_KEYS = ['reason', 'hidden_by', 'hidden_on'];
const HIDDEN_REASONS = ['not_team', 'hidden'];
const PROJECT_KEYS = ['add', 'remove'];
// El nombre de la carpeta de una máquina en el buzón. COPIADA de scripts/metrics/upload-runs.js (no se importa: este
// lector viaja solo y no carga nada fuera de fs). T23 de scripts/tests/team-repos.test.js exige que las dos sean iguales.
const FORMA_MAQUINA = /^[a-z0-9][a-z0-9._-]*$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

const isObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
// `comment`: la clave de un dato (una máquina, un producto, un proyecto) que es un comentario; `fieldComment`: la de un
// objeto de campos fijos, donde un nombre con «_» no puede ser un campo (`_comment`, `_note`). «__» es comentario con
// cualquier valor (`__token_doc` explica, no es una credencial: lo cuida team-repos.test.js); un «_» solo, sólo si es
// texto y su nombre no tiene forma de secreto.
const comment = (k) => k.startsWith('__');
const fieldComment = (k, v) => comment(k) || (k.startsWith('_') && !SECRET_KEY.test(k) && (typeof v === 'string' || (Array.isArray(v) && v.every((s) => typeof s === 'string'))));

function identityProblems(v, at) {
  if (typeof v !== 'string' || !v.trim()) return [{ path: at, message: 'tiene que ser una identidad (un texto no vacío)' }];
  if (!IDENTITY.test(v)) return [{ path: at, message: `«${v}» no es una identidad: el principalName de Azure o el usuario de GitHub, sin espacios` }];
  return [];
}

function unknownKeys(obj, allowed, at) {
  return Object.keys(obj).filter((k) => !fieldComment(k, obj[k]) && !allowed.includes(k)).map((k) => ({ path: at ? `${at}.${k}` : k, message: 'clave desconocida' }));
}

/** Las claves de `obj` (y de sus objetos, en cualquier nivel) que no van: con forma de secreto o desconocidas. */
function siteKeyProblems(obj, allowed, at) {
  const problems = [];
  for (const k of Object.keys(obj)) {
    if (fieldComment(k, obj[k])) continue;
    const here = `${at}.${k}`;
    if (SECRET_KEY.test(k)) { problems.push({ path: here, message: 'clave con forma de secreto: los secretos van en las variables de la plataforma del sitio, nunca en operations.json' }); continue; }
    if (allowed && allowed.includes(k)) continue;
    problems.push({ path: here, message: 'clave desconocida' });
    if (isObject(obj[k])) problems.push(...siteKeyProblems(obj[k], null, here));
  }
  return problems;
}

/** La lista de quién entra al sitio: cada problema con su ruta; un correo en dos entradas, con la otra. */
function accessProblems(list) {
  if (!Array.isArray(list)) return [{ path: 'site.access', message: 'tiene que ser una lista de entradas { role, emails }' }];
  const problems = [];
  const visto = new Map();   // correo → índice de su entrada
  list.forEach((e, i) => {
    const at = `site.access.${i}`;
    if (!isObject(e)) { problems.push({ path: at, message: 'tiene que ser un objeto { role, emails }' }); return; }
    problems.push(...siteKeyProblems(e, ACCESS_KEYS, at));
    if (e.role === undefined) problems.push({ path: `${at}.role`, message: 'falta: maintainer (mantiene el sitio) o dev' });
    else if (!ACCESS_ROLES.includes(e.role)) problems.push({ path: `${at}.role`, message: `tiene que ser «maintainer» o «dev» (es ${JSON.stringify(e.role)})` });
    if (!Array.isArray(e.emails) || !e.emails.length) { problems.push({ path: `${at}.emails`, message: 'tiene que ser una lista con al menos un correo' }); return; }
    e.emails.forEach((m, j) => {
      if (typeof m !== 'string' || !EMAIL.test(m.trim())) { problems.push({ path: `${at}.emails.${j}`, message: `«${typeof m === 'string' ? m : JSON.stringify(m)}» no es un correo` }); return; }
      const k = m.trim().toLowerCase();
      if (visto.has(k)) problems.push({ path: `${at}.emails.${j}`, message: `«${m}» ya está en site.access.${visto.get(k)}: un correo es de una sola persona` });
      else visto.set(k, i);
    });
  });
  return problems;
}

/**
 * Las invitaciones: `{ "<correo>": { por, el } }`. Cada correo es de alguna entrada de site.access (comparado en
 * minúsculas y sin espacios); `por`, un correo; `el`, una fecha AAAA-MM-DD.
 */
function invitationsProblems(inv, access) {
  if (!isObject(inv)) return [{ path: 'site.invitations', message: 'tiene que ser un objeto { "<correo>": { por, el } }' }];
  const norm = (m) => String(m).trim().toLowerCase();
  const enLista = new Set((Array.isArray(access) ? access : []).flatMap((e) => (isObject(e) && Array.isArray(e.emails) ? e.emails : [])).filter((m) => typeof m === 'string').map(norm));
  const problems = [];
  for (const [correo, marca] of Object.entries(inv)) {
    // las claves son datos (correos): sólo «__» es un comentario
    if (comment(correo)) continue;
    const at = `site.invitations.${correo}`;
    if (!EMAIL.test(correo.trim())) { problems.push({ path: at, message: `«${correo}» no es un correo` }); continue; }
    if (!enLista.has(norm(correo))) { problems.push({ path: at, message: `«${correo}» no está en site.access: una invitación es de una persona de la lista` }); continue; }
    if (!isObject(marca)) { problems.push({ path: at, message: 'tiene que ser un objeto { por, el }' }); continue; }
    problems.push(...siteKeyProblems(marca, INVITATION_KEYS, at));
    if (typeof marca.por !== 'string' || !EMAIL.test(marca.por.trim())) problems.push({ path: `${at}.por`, message: 'falta quién invitó (un correo)' });
    if (typeof marca.el !== 'string' || !FECHA.test(marca.el) || Number.isNaN(Date.parse(`${marca.el}T00:00:00Z`)) || new Date(`${marca.el}T00:00:00Z`).toISOString().slice(0, 10) !== marca.el) problems.push({ path: `${at}.el`, message: 'tiene que ser la fecha de la invitación (AAAA-MM-DD)' });
  }
  return problems;
}

/** Los precios del costo estimado: `{ "<modelo>": { lectura, escritura, cache, fuente, fecha } }`. */
function pricesProblems(prices) {
  if (!isObject(prices)) return [{ path: 'site.prices', message: 'tiene que ser un objeto { "<modelo>": { lectura, escritura, cache, fuente, fecha } }' }];
  const problems = [];
  for (const [modelo, p] of Object.entries(prices)) {
    if (comment(modelo)) continue;
    const at = `site.prices.${modelo}`;
    if (!MODEL_NAME.test(modelo)) { problems.push({ path: at, message: `«${modelo}» no es el nombre de un modelo (letras, números, «.», «_», «:» y «-», sin espacios)` }); continue; }
    if (!isObject(p)) { problems.push({ path: at, message: 'tiene que ser un objeto { lectura, escritura, cache, fuente, fecha }' }); continue; }
    problems.push(...siteKeyProblems(p, PRICE_KEYS, at));
    for (const k of PRICE_PARTS) {
      if (typeof p[k] !== 'number' || !Number.isFinite(p[k]) || p[k] < 0) problems.push({ path: `${at}.${k}`, message: 'tiene que ser un número de cero en adelante: dólares por millón de tokens' });
    }
    for (const k of PRICE_OPTIONAL_PARTS) {
      if (p[k] !== undefined && (typeof p[k] !== 'number' || !Number.isFinite(p[k]) || p[k] < 0)) problems.push({ path: `${at}.${k}`, message: 'tiene que ser un número de cero en adelante: dólares por millón de tokens' });
    }
    if (!siteUrlOk(p.fuente)) problems.push({ path: `${at}.fuente`, message: 'tiene que ser la dirección https:// de la página de precios de donde salió' });
    problems.push(...dayProblems(p.fecha, `${at}.fecha`));
  }
  return problems;
}

function siteProblems(site) {
  if (!isObject(site)) return [{ path: 'site', message: 'tiene que ser un objeto' }];
  const problems = siteKeyProblems(site, SITE_KEYS, 'site');
  if (site.maintainers !== undefined) {
    if (!Array.isArray(site.maintainers)) problems.push({ path: 'site.maintainers', message: 'tiene que ser una lista de correos' });
    else site.maintainers.forEach((m, i) => {
      if (typeof m !== 'string' || !EMAIL.test(m)) problems.push({ path: `site.maintainers.${i}`, message: `«${typeof m === 'string' ? m : JSON.stringify(m)}» no es un correo` });
    });
  }
  if (site.access !== undefined) {
    problems.push(...accessProblems(site.access));
    if (site.maintainers !== undefined) problems.push({ path: 'site.maintainers', message: 'no va con site.access: la lista de site.access la reemplaza (quien mantiene es una entrada con role «maintainer»)' });
  }
  const mb = site.mailbox;
  if (mb !== undefined) {
    if (!isObject(mb)) problems.push({ path: 'site.mailbox', message: 'tiene que ser un objeto { provider, account, container }' });
    else if (MAILBOX_MANIFESTS.has(mb.provider)) {
      // un proveedor de un conector: sus campos; la forma de cada uno, su conector si está dado. Un conector cuya
      // validación tira es un problema del proveedor: nunca tira la lectura del perfil entero
      const campos = mailboxFields(mb.provider);
      if (!campos) problems.push({ path: 'site.mailbox.provider', message: `el conector de «${mb.provider}» no declara sus campos (mailboxFields en su manifiesto): no se puede validar el buzón` });
      else problems.push(...siteKeyProblems(mb, ['provider', ...campos, 'threads'], 'site.mailbox'));
      const c = mailboxConnector(mb.provider);
      let delConector = [];
      try { delConector = c && typeof c.problemasDelBuzon === 'function' ? c.problemasDelBuzon(mb) : []; } catch (e) { delConector = [{ path: 'site.mailbox.provider', message: `el conector de «${mb.provider}» falló al validar el buzón (${e.message})` }]; }
      for (const p of (Array.isArray(delConector) ? delConector : [])) problems.push({ path: p.path, message: p.message });
      if (mb.threads !== undefined && typeof mb.threads !== 'boolean') problems.push({ path: 'site.mailbox.threads', message: 'tiene que ser true o false' });
    } else {
      // con un proveedor desconocido, el problema es el proveedor: los campos de cualquier proveedor no se cuentan aparte
      const conocido = mb.provider === 'azure-blob' || mb.provider === undefined;
      const todos = conocido ? MAILBOX_KEYS : [...MAILBOX_KEYS, ...MAILBOX_PROVIDERS.flatMap((p) => mailboxFields(p) || [])];
      problems.push(...siteKeyProblems(mb, todos, 'site.mailbox'));
      if (!MAILBOX_PROVIDERS.includes(mb.provider)) problems.push({ path: 'site.mailbox.provider', message: `tiene que ser uno de: ${MAILBOX_PROVIDERS.join(', ')}` });
      // 🔴 la cuenta y el contenedor arman el host y la ruta adonde va la credencial del buzón: sólo la forma de Azure
      //    Storage (la misma que exige upload-runs.js). Un «host.malo/x?» mandaría la SAS o el token a otro servidor.
      //    Con un proveedor desconocido no se piden: el problema es el proveedor
      if (conocido) {
        if (typeof mb.account !== 'string' || !ACCOUNT.test(mb.account)) problems.push({ path: 'site.mailbox.account', message: 'tiene que tener la forma de una cuenta de almacenamiento (3 a 24 minúsculas o números)' });
        if (typeof mb.container !== 'string' || !CONTAINER.test(mb.container)) problems.push({ path: 'site.mailbox.container', message: 'tiene que tener la forma de un contenedor (3 a 63 minúsculas, números o guiones)' });
      }
      if (mb.threads !== undefined && typeof mb.threads !== 'boolean') problems.push({ path: 'site.mailbox.threads', message: 'tiene que ser true o false' });
    }
  }
  const rm = site.refresh_minutes;
  if (rm !== undefined && (!Number.isInteger(rm) || rm < REFRESH_MIN || rm > REFRESH_MAX)) {
    problems.push({ path: 'site.refresh_minutes', message: `tiene que ser un entero de ${REFRESH_MIN} a ${REFRESH_MAX} (es ${JSON.stringify(rm)})` });
  }
  if (site.url !== undefined && !siteUrlOk(site.url)) {
    problems.push({ path: 'site.url', message: 'tiene que ser una dirección https://, sin usuario ni clave' });
  }
  if (site.auto_apply !== undefined && typeof site.auto_apply !== 'boolean') problems.push({ path: 'site.auto_apply', message: 'tiene que ser true o false' });
  // las fichas del tablero que el sitio no muestra: una lista de identificadores de scripts/site/tabs/cards.js
  if (site.hidden_cards !== undefined) problems.push(...hiddenCardsProblems(site.hidden_cards));
  if (site.invitations !== undefined) problems.push(...invitationsProblems(site.invitations, site.access));
  if (site.offices !== undefined) {
    if (!isObject(site.offices)) problems.push({ path: 'site.offices', message: 'tiene que ser un objeto { visibility }' });
    else {
      problems.push(...siteKeyProblems(site.offices, OFFICES_KEYS, 'site.offices'));
      if (site.offices.visibility !== undefined && !OFFICES_VISIBILITY.includes(site.offices.visibility)) problems.push({ path: 'site.offices.visibility', message: `tiene que ser una de: ${OFFICES_VISIBILITY.join(', ')}` });
    }
  }
  if (site.prices !== undefined) problems.push(...pricesProblems(site.prices));
  if (site.update !== undefined && site.update !== 'auto' && site.update !== 'notice') problems.push({ path: 'site.update', message: 'tiene que ser "auto" o "notice"' });
  const b = site.brand;
  if (b !== undefined) {
    if (!isObject(b)) problems.push({ path: 'site.brand', message: 'tiene que ser un objeto { name, logo, dark }' });
    else {
      problems.push(...siteKeyProblems(b, BRAND_KEYS, 'site.brand'));
      if (b.name !== undefined && !(typeof b.name === 'string' && b.name.trim() && b.name.length <= BRAND_NAME_MAX)) problems.push({ path: 'site.brand.name', message: `tiene que ser el nombre de la organización (hasta ${BRAND_NAME_MAX} caracteres)` });
      if (b.logo !== undefined && !(typeof b.logo === 'string' && BRAND_LOGO.test(b.logo))) problems.push({ path: 'site.brand.logo', message: 'tiene que ser la ruta de un .png o un .svg dentro del repo de operaciones (sin «..» ni «/» al principio)' });
      if (b.dark !== undefined && !BRAND_THEME_OPTIONS.includes(b.dark)) problems.push({ path: 'site.brand.dark', message: 'tiene que ser «invert» (invertir el logo en el tema oscuro) o «keep» (dejarlo como está)' });
    }
  }
  return problems;
}

/**
 * Los identificadores de ficha que el sitio sabe mostrar. Es una copia de los de scripts/site/tabs/cards.js porque el
 * lector viaja solo (no carga nada fuera de fs); una prueba compara las dos listas (Casos: scripts/tests/site-config.test.js).
 */
const CARD_IDS = Object.freeze([
  'contrato_v2', 'fechas_declaradas', 'backlog', 'estados_sin_diccionario', 'tiempo_por_etapa', 'edad_estado', 'sin_historia', 'dod', 'rework',
  'rework_por_causa', 'rework_por_mes', 'rework_por_carril', 'mutacion', 'cobertura_tocada_evaluo', 'qa_guia', 'gates_dur', 'bloqueos', 'frenos',
  'evidencia_cierre', 'escapes_regla_dominante', 'reglas_candidatas', 'reglas_probadas', 'revisores_costo_beneficio', 'corridas', 'pasos', 'carriles', 'vueltas_atras', 'origen_freno',
  'bus_factor', 'sin_pipeline_de_prod',
]);

function hiddenCardsProblems(v) {
  if (!Array.isArray(v)) return [{ path: 'site.hidden_cards', message: 'tiene que ser una lista de identificadores de ficha' }];
  const ids = CARD_IDS;
  const problems = [];
  const vistas = new Set();
  v.forEach((id, i) => {
    const at = `site.hidden_cards.${i}`;
    if (typeof id !== 'string' || !id) problems.push({ path: at, message: 'tiene que ser el identificador de una ficha (un texto)' });
    else if (!ids.includes(id)) problems.push({ path: at, message: `«${id.slice(0, 60)}» no es una ficha del sitio` });
    else if (vistas.has(id)) problems.push({ path: at, message: `«${id}» está repetida` });
    else vistas.add(id);
  });
  return problems;
}

/** La dirección del sitio: https, con host, sin usuario ni clave (viaja en un aviso que lee cualquiera del chat). */
function siteUrlOk(v) {
  if (typeof v !== 'string') return false;
  let u;
  try { u = new URL(v); } catch { return false; }
  return u.protocol === 'https:' && Boolean(u.hostname) && !u.username && !u.password;
}

function notifyProblems(notify) {
  if (!isObject(notify)) return [{ path: 'notify', message: 'tiene que ser un objeto { "channel": … }' }];
  const problems = [];
  for (const k of Object.keys(notify)) {
    if (NOTIFY_KEYS.includes(k)) continue;
    // un «_» solo no esconde el nombre del destino del aviso (el chat, el webhook): eso es una credencial
    if (comment(k) || (fieldComment(k, notify[k]) && !/webhook|chat|url/i.test(k))) continue;
    // el chat, el token o la dirección del webhook: el destino es una credencial y va en los secretos del pipeline
    if (SECRET_KEY.test(k) || /webhook|chat|url/i.test(k)) problems.push({ path: `notify.${k}`, message: 'clave con forma de secreto: el destino del aviso va en los secretos del pipeline, nunca en operations.json' });
    else problems.push({ path: `notify.${k}`, message: 'clave desconocida' });
  }
  const conCorreo = notify.mail_from !== undefined || notify.mail_to !== undefined;
  if ((notify.channel !== undefined || !conCorreo) && !NOTIFY_CHANNELS.includes(notify.channel)) problems.push({ path: 'notify.channel', message: `tiene que ser uno de: ${NOTIFY_CHANNELS.join(', ')}` });
  if (notify.mail_from !== undefined) problems.push(...emailProblems(notify.mail_from, 'notify.mail_from'));
  if (notify.mail_to !== undefined) {
    const lista = typeof notify.mail_to === 'string' ? notify.mail_to.split(',').map((x) => x.trim()) : null;
    if (!lista || !lista.length || lista.some((x) => !x)) problems.push({ path: 'notify.mail_to', message: 'tiene que ser uno o más correos separados por coma' });
    else for (const x of lista) problems.push(...emailProblems(x, 'notify.mail_to'));
  }
  return problems;
}

function emailProblems(v, at) {
  if (typeof v !== 'string' || !v.trim()) return [{ path: at, message: 'tiene que ser un correo (un texto no vacío)' }];
  if (!EMAIL.test(v)) return [{ path: at, message: `«${v}» no tiene forma de correo (usuario@dominio, sin espacios)` }];
  return [];
}

function dayProblems(v, at) {
  const m = typeof v === 'string' ? DAY.exec(v) : null;
  if (!m) return [{ path: at, message: 'tiene que ser un día con la forma AAAA-MM-DD' }];
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCFullYear() !== +m[1] || d.getUTCMonth() !== +m[2] - 1 || d.getUTCDate() !== +m[3]) return [{ path: at, message: `«${v}» no es un día que exista` }];
  return [];
}

// Quién es quién. Una máquina con nombre mal formado se marca y su entrada se revisa igual.
function peopleProblems(people) {
  if (!isObject(people)) return [{ path: 'people', message: 'tiene que ser un objeto { "machines": …, "projects": … }' }];
  const problems = [...unknownKeys(people, PEOPLE_KEYS, 'people')];
  const { machines, projects, hidden_machines: hidden } = people;
  if (hidden !== undefined) {
    if (!isObject(hidden)) problems.push({ path: 'people.hidden_machines', message: 'tiene que ser un objeto { "<máquina>": { reason, hidden_by, hidden_on } }' });
    else for (const [name, entry] of Object.entries(hidden)) {
      if (comment(name)) continue;
      const at = `people.hidden_machines.${name}`;
      if (!FORMA_MAQUINA.test(name)) problems.push({ path: at, message: `«${name}» no es un nombre de máquina: el de su carpeta en el buzón, en minúsculas, sin espacios` });
      if (!isObject(entry)) { problems.push({ path: at, message: 'tiene que ser un objeto { reason, hidden_by, hidden_on }' }); continue; }
      problems.push(...unknownKeys(entry, HIDDEN_KEYS, at));
      for (const k of HIDDEN_KEYS) if (entry[k] === undefined) problems.push({ path: `${at}.${k}`, message: 'falta' });
      if (entry.reason !== undefined && !HIDDEN_REASONS.includes(entry.reason)) problems.push({ path: `${at}.reason`, message: `tiene que ser ${HIDDEN_REASONS.join(' o ')}` });
      if (entry.hidden_by !== undefined) problems.push(...emailProblems(entry.hidden_by, `${at}.hidden_by`));
      if (entry.hidden_on !== undefined) problems.push(...dayProblems(entry.hidden_on, `${at}.hidden_on`));
    }
  }
  if (machines !== undefined) {
    if (!isObject(machines)) problems.push({ path: 'people.machines', message: 'tiene que ser un objeto { "<máquina>": { person, reported_sha256, confirmed_by, confirmed_on } }' });
    else for (const [name, entry] of Object.entries(machines)) {
      if (comment(name)) continue;
      const at = `people.machines.${name}`;
      if (!FORMA_MAQUINA.test(name)) problems.push({ path: at, message: `«${name}» no es un nombre de máquina: el de su carpeta en el buzón, en minúsculas, sin espacios` });
      if (!isObject(entry)) { problems.push({ path: at, message: 'tiene que ser un objeto { person, reported_sha256, confirmed_by, confirmed_on }' }); continue; }
      problems.push(...unknownKeys(entry, MACHINE_KEYS, at));
      for (const k of MACHINE_KEYS) if (entry[k] === undefined) problems.push({ path: `${at}.${k}`, message: k === 'reported_sha256' ? 'falta (null si la máquina no informaba correo)' : 'falta' });
      if (entry.person !== undefined) problems.push(...emailProblems(entry.person, `${at}.person`));
      if (entry.confirmed_by !== undefined) problems.push(...emailProblems(entry.confirmed_by, `${at}.confirmed_by`));
      if (entry.confirmed_on !== undefined) problems.push(...dayProblems(entry.confirmed_on, `${at}.confirmed_on`));
      const sha = entry.reported_sha256;
      // el mensaje no repite el valor: si alguien pegó el correo en claro, no se copia a la salida ni al registro
      if (sha !== undefined && sha !== null && (typeof sha !== 'string' || !SHA256.test(sha))) problems.push({ path: `${at}.reported_sha256`, message: 'tiene que ser la huella del correo informado (64 hexadecimales en minúsculas) o null; nunca el correo en claro' });
    }
  }
  if (projects !== undefined) {
    if (!isObject(projects)) problems.push({ path: 'people.projects', message: 'tiene que ser un objeto { "<correo>": { "add": […], "remove": […] } }' });
    else {
      // los correos se comparan sin mayúsculas ni espacios: dos claves que son el mismo correo se pisarían
      const vistas = new Map();
      for (const who of Object.keys(projects)) {
        if (comment(who)) continue;
        const norm = who.trim().toLowerCase();
        if (vistas.has(norm)) problems.push({ path: `people.projects.${who}`, message: `es el mismo correo que «${vistas.get(norm)}» (sin distinguir mayúsculas): va en una sola clave` });
        else vistas.set(norm, who);
      }
    }
    if (isObject(projects)) for (const [who, fix] of Object.entries(projects)) {
      if (comment(who)) continue;
      const at = `people.projects.${who}`;
      if (!EMAIL.test(who)) { problems.push({ path: at, message: `«${who}» no tiene forma de correo (usuario@dominio, sin espacios)` }); continue; }
      if (!isObject(fix)) { problems.push({ path: at, message: 'tiene que ser un objeto { "add": […], "remove": […] }' }); continue; }
      problems.push(...unknownKeys(fix, PROJECT_KEYS, at));
      for (const k of PROJECT_KEYS) {
        const list = fix[k];
        if (list === undefined) continue;
        if (!Array.isArray(list)) { problems.push({ path: `${at}.${k}`, message: 'tiene que ser una lista de productos' }); continue; }
        list.forEach((p, i) => { if (typeof p !== 'string' || !p.trim()) problems.push({ path: `${at}.${k}.${i}`, message: 'tiene que ser el nombre de un producto (un texto no vacío)' }); });
      }
      if (Array.isArray(fix.add) && Array.isArray(fix.remove)) {
        fix.remove.forEach((p, i) => { if (typeof p === 'string' && p.trim() && fix.add.includes(p)) problems.push({ path: `${at}.remove.${i}`, message: `«${p}» está en add y en remove: va en una sola` }); });
      }
    }
  }
  return problems;
}

const texto = (v) => typeof v === 'string' && v.trim() !== '';

// { provider, products: { "<producto>": { staging: [entrada…], production: [entrada…] } } }
function deploymentsProblems(dep) {
  if (!isObject(dep)) return [{ path: 'deployments', message: 'tiene que ser un objeto { "provider": …, "products": … }' }];
  const problems = [...unknownKeys(dep, ['provider', 'products'], 'deployments')];
  const prov = dep.provider;
  if (!DEPLOYMENT_PROVIDERS.includes(prov)) problems.push({ path: 'deployments.provider', message: `tiene que ser uno de: ${DEPLOYMENT_PROVIDERS.join(', ')}` });
  if (!isObject(dep.products)) { problems.push({ path: 'deployments.products', message: 'tiene que ser un objeto { "<producto>": { "staging": […], "production": […] } }' }); return problems; }
  for (const [prod, sides] of Object.entries(dep.products)) {
    if (comment(prod)) continue;
    const at = `deployments.products.${prod}`;
    if (!prod.trim()) { problems.push({ path: at, message: 'un producto sin nombre' }); continue; }
    if (!isObject(sides)) { problems.push({ path: at, message: 'tiene que ser un objeto { "staging": […], "production": […] }' }); continue; }
    problems.push(...unknownKeys(sides, DEPLOYMENT_SIDES, at));
    if (sides.staging === undefined && sides.production === undefined) problems.push({ path: at, message: 'tiene que declarar staging, production o los dos' });
    for (const side of DEPLOYMENT_SIDES) {
      const list = sides[side];
      if (list === undefined) continue;
      if (!Array.isArray(list) || list.length === 0) { problems.push({ path: `${at}.${side}`, message: 'tiene que ser una lista no vacía de entradas' }); continue; }
      list.forEach((e, i) => {
        const ea = `${at}.${side}.${i}`;
        if (!isObject(e)) { problems.push({ path: ea, message: 'tiene que ser un objeto' }); return; }
        if (prov === 'azure') {
          problems.push(...unknownKeys(e, AZURE_ENTRY_KEYS, ea));
          const p = e.pipeline;
          if (!texto(p) || p.indexOf('/') <= 0 || p.indexOf('/') === p.length - 1) problems.push({ path: `${ea}.pipeline`, message: 'tiene que ser "<proyecto>/<nombre exacto de la definición>"' });
          if (!Array.isArray(e.stages) || e.stages.length === 0) problems.push({ path: `${ea}.stages`, message: 'tiene que ser una lista no vacía de identificadores de stage (el nombre del YAML, exacto)' });
          else e.stages.forEach((s, j) => { if (!texto(s)) problems.push({ path: `${ea}.stages.${j}`, message: 'tiene que ser un identificador de stage (un texto no vacío)' }); });
        } else if (prov === 'github') {
          problems.push(...unknownKeys(e, GITHUB_ENTRY_KEYS, ea));
          if (!texto(e.repo) || !GITHUB_REPO.test(e.repo)) problems.push({ path: `${ea}.repo`, message: 'tiene que ser "<dueño>/<repo>"' });
          if (!texto(e.environment)) problems.push({ path: `${ea}.environment`, message: 'tiene que ser el nombre del environment (un texto no vacío)' });
          if (e.workflow !== undefined) {
            if (side !== 'staging') problems.push({ path: `${ea}.workflow`, message: 'sólo va en staging: de ahí sale «main roto»' });
            else if (!texto(e.workflow)) problems.push({ path: `${ea}.workflow`, message: 'tiene que ser el archivo del workflow (un texto no vacío)' });
          }
        }
      });
    }
  }
  return problems;
}

function validate(doc) {
  if (!isObject(doc)) return [{ path: '', message: 'el archivo tiene que ser un objeto JSON' }];
  const problems = [...unknownKeys(doc, KEYS, '')];
  if (doc.version === undefined) problems.push({ path: 'version', message: 'falta' });
  else if (doc.version !== VERSION) problems.push({ path: 'version', message: `tiene que ser ${VERSION} (es ${JSON.stringify(doc.version)})` });

  if (doc.owners === undefined) problems.push({ path: 'owners', message: 'falta' });
  else if (!isObject(doc.owners)) problems.push({ path: 'owners', message: 'tiene que ser un objeto' });
  else {
    problems.push(...unknownKeys(doc.owners, OWNER_KEYS, 'owners'));
    if (doc.owners.default === undefined) problems.push({ path: 'owners.default', message: 'falta' });
    else problems.push(...identityProblems(doc.owners.default, 'owners.default'));
    const bp = doc.owners.by_project;
    if (bp !== undefined) {
      if (!isObject(bp)) problems.push({ path: 'owners.by_project', message: 'tiene que ser un objeto { "<proyecto>": identidad }' });
      else for (const [proj, who] of Object.entries(bp)) {
        if (comment(proj)) continue;
        if (!proj.trim()) problems.push({ path: 'owners.by_project', message: 'un proyecto sin nombre' });
        else problems.push(...identityProblems(who, `owners.by_project.${proj}`));
      }
    }
  }

  if (doc.reviewers !== undefined) {
    if (!isObject(doc.reviewers)) problems.push({ path: 'reviewers', message: 'tiene que ser un objeto' });
    else {
      problems.push(...unknownKeys(doc.reviewers, REVIEWER_KEYS, 'reviewers'));
      for (const k of REVIEWER_KEYS) {
        const list = doc.reviewers[k];
        if (list === undefined) continue;
        if (!Array.isArray(list)) problems.push({ path: `reviewers.${k}`, message: 'tiene que ser una lista de identidades' });
        else list.forEach((who, i) => problems.push(...identityProblems(who, `reviewers.${k}.${i}`)));
      }
    }
  }
  if (doc.site !== undefined) problems.push(...siteProblems(doc.site));
  if (doc.people !== undefined) problems.push(...peopleProblems(doc.people));
  if (doc.deployments !== undefined) problems.push(...deploymentsProblems(doc.deployments));
  if (doc.notify !== undefined) problems.push(...notifyProblems(doc.notify));
  if (doc.work_items !== undefined) problems.push(...workItemsProblems(doc.work_items));
  if (doc.findings !== undefined) problems.push(...findingsProblems(doc.findings));
  return problems;
}

// La referencia de un campo de work item («Custom.Algo», «Microsoft.VSTS.Common.Priority»). Los campos van como
// argumentos de la línea de comandos de la plataforma: un nombre que empieza con «--» sería una opción.
const WORK_ITEM_FIELD = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_-]+)+$/;
// el nombre de un tipo de work item, que también va a la línea de comandos y a la ruta de la API
const WORK_ITEM_TYPE = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,127}$/u;
// la organización: un nombre, o la dirección de la plataforma
const WORK_ITEM_ORG = /^([A-Za-z0-9][A-Za-z0-9._-]{0,99}|https:\/\/[A-Za-z0-9][A-Za-z0-9.-]{0,252}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,99})?)$/;
// los que el pedido ya fija (su identidad, a quién va, su texto): la configuración no los pisa
const WORK_ITEM_RESERVED = new Set(['system.tags', 'system.assignedto', 'system.title', 'system.description', 'system.state',
  'system.teamproject', 'system.workitemtype', 'system.areapath', 'system.iterationpath', 'system.areaid', 'system.iterationid',
  'microsoft.vsts.tcm.reprosteps', 'microsoft.vsts.common.severity']);
// un nombre de campo con forma de secreto. Los términos largos cuentan en cualquier parte del nombre («Custom.authtoken»,
// «Custom.clientsecret»); los cortos, sólo como palabra entera (partida por «.», «_», «-» y mayúsculas), para que
// «Custom.ApiKey» lo sea y «Custom.Keyword» o «Custom.Monkey», no
const SECRET_LONG = /token|secret|passw|credential|apikey|accesskey|bearer/i;
const SECRET_WORD = /^(sas|pwd|key|pat)s?$/i;
const secretField = (k) => SECRET_LONG.test(k) || String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s._-]+/).some((w) => SECRET_WORD.test(w));

/** ¿Puede viajar este campo de la configuración al pedido? Las mismas reglas que valida el lector; los comentarios, no. */
function workItemFieldOk(k, v) {
  if (comment(k) || !WORK_ITEM_FIELD.test(k) || WORK_ITEM_RESERVED.has(k.toLowerCase()) || secretField(k)) return false;
  if (typeof v === 'number') return Number.isFinite(v);
  return typeof v === 'string' && v.trim() !== '' && !v.startsWith('@') && !/[\r\n]/.test(v);
}

/** Un mapa de campos de work item: referencia de campo → texto o número. Un nombre con forma de secreto no va. */
function workItemFieldsProblems(v, at) {
  if (!isObject(v)) return [{ path: at, message: 'tiene que ser un objeto { "<referencia de campo>": texto o número }' }];
  const problems = [];
  for (const [k, val] of Object.entries(v)) {
    if (fieldComment(k, val)) continue;
    if (!k.trim()) { problems.push({ path: at, message: 'un campo sin nombre' }); continue; }
    if (!WORK_ITEM_FIELD.test(k)) { problems.push({ path: `${at}.${k}`, message: 'no es la referencia de un campo (como «Microsoft.VSTS.Common.Priority»)' }); continue; }
    if (WORK_ITEM_RESERVED.has(k.toLowerCase())) { problems.push({ path: `${at}.${k}`, message: 'lo fija el pedido (su identidad, su asignación o su texto): la configuración no lo pisa' }); continue; }
    if (secretField(k)) { problems.push({ path: `${at}.${k}`, message: 'tiene forma de secreto: los secretos no van en este archivo' }); continue; }
    if (typeof val === 'number' && Number.isFinite(val)) continue;
    if (!(typeof val === 'string' && val.trim())) problems.push({ path: `${at}.${k}`, message: 'tiene que ser un texto no vacío o un número' });
    // «@» al principio hace que la línea de comandos lea un archivo; un salto de línea parte el argumento
    else if (val.startsWith('@') || /[\r\n]/.test(val)) problems.push({ path: `${at}.${k}`, message: 'no puede empezar con «@» ni tener saltos de línea' });
  }
  return problems;
}

function workItemsProblems(w) {
  if (!isObject(w)) return [{ path: 'work_items', message: 'tiene que ser un objeto { type, fixed_fields, by_severity, org, project }' }];
  const problems = [...unknownKeys(w, WORK_ITEM_KEYS, 'work_items')];
  // el nombre va a la línea de comandos y a la ruta de la API: sólo letras, números, espacios, «.», «-» y «_»
  if (w.type !== undefined && !(typeof w.type === 'string' && WORK_ITEM_TYPE.test(w.type))) problems.push({ path: 'work_items.type', message: 'tiene que ser el nombre de un tipo de work item (letras, números, espacios, «.», «-», «_»)' });
  // la organización y el proyecto también van a la línea de comandos: nada que empiece con «-» ni salte de renglón
  if (w.org !== undefined && !(typeof w.org === 'string' && WORK_ITEM_ORG.test(w.org))) problems.push({ path: 'work_items.org', message: 'tiene que ser el nombre de la organización o su dirección https://' });
  if (w.project !== undefined && !(typeof w.project === 'string' && WORK_ITEM_TYPE.test(w.project))) problems.push({ path: 'work_items.project', message: 'tiene que ser el nombre de un proyecto (letras, números, espacios, «.», «-», «_»)' });
  if (w.fixed_fields !== undefined) problems.push(...workItemFieldsProblems(w.fixed_fields, 'work_items.fixed_fields'));
  if (w.by_severity !== undefined) {
    if (!isObject(w.by_severity)) problems.push({ path: 'work_items.by_severity', message: `tiene que ser un objeto con ${SEVERITIES.join(', ')}` });
    else for (const [sev, campos] of Object.entries(w.by_severity)) {
      if (fieldComment(sev, campos)) continue;
      if (!SEVERITIES.includes(sev)) problems.push({ path: `work_items.by_severity.${sev}`, message: `gravedad desconocida (son ${SEVERITIES.join(', ')})` });
      else problems.push(...workItemFieldsProblems(campos, `work_items.by_severity.${sev}`));
    }
  }
  return problems;
}

function findingsProblems(f) {
  if (!isObject(f)) return [{ path: 'findings', message: 'tiene que ser un objeto { resolve_after_nights }' }];
  const problems = [...unknownKeys(f, FINDINGS_KEYS, 'findings')];
  const n = f.resolve_after_nights;
  if (n !== undefined && !(Number.isInteger(n) && n >= RESOLVE_AFTER_MIN && n <= RESOLVE_AFTER_MAX)) {
    problems.push({ path: 'findings.resolve_after_nights', message: `tiene que ser un entero de ${RESOLVE_AFTER_MIN} a ${RESOLVE_AFTER_MAX}` });
  }
  return problems;
}

/** `{ ok, data, problems }` del texto de un operations.json. */
// La validación de la forma de una fuente: la da quien tiene el arnés completo (`useSourceValidator`, desde
// scripts/nightly/sources.js, con el lector de team-repos.js y la forma de repo de cada conector). Este archivo viaja
// solo y no la carga: sin ella, valida lo mínimo (la plataforma con forma de nombre y valores de texto).
let sourceValidator = null;
/** `fn(source, at)` → `[{ path, message }]`: los problemas de la forma de una fuente sin su `repo`. */
function useSourceValidator(fn) { sourceValidator = typeof fn === 'function' ? fn : null; }

/**
 * Los problemas de la sección `nightly`: `{ sources: [ { platform, …claves de la fuente } ] }`, las fuentes cuyos repos
 * mide la noche. Cada fuente se valida con la forma de repo que declara el conector de su plataforma (`repoShape`), sin
 * su última clave: una fuente es un dueño o un grupo, no trae `repo`.
 */
function nightlyProblems(n) {
  const at = 'nightly';
  if (!isObject(n)) return [{ path: at, message: 'tiene que ser un objeto: { "sources": [ … ] }' }];
  const out = unknownKeys(n, NIGHTLY_KEYS, at);
  if (n.sources === undefined) return out;
  if (!Array.isArray(n.sources)) return [...out, { path: `${at}.sources`, message: 'tiene que ser una lista de fuentes: { "platform": …, y las claves del dueño o del grupo }' }];
  const vistas = new Set();
  n.sources.forEach((s, i) => {
    const p = `${at}.sources.${i}`;
    if (!isObject(s)) { out.push({ path: p, message: 'tiene que ser un objeto con platform y las claves del dueño o del grupo' }); return; }
    if (Object.prototype.hasOwnProperty.call(s, 'repo')) { out.push({ path: `${p}.repo`, message: 'una fuente no lleva repo: es el dueño o el grupo cuyos repos mide la noche' }); return; }
    const malos = sourceValidator ? sourceValidator(s, p) : [
      ...(typeof s.platform === 'string' && PROVIDER_NAME.test(s.platform) ? [] : [{ path: `${p}.platform`, message: 'tiene que ser el nombre de una plataforma' }]),
      ...Object.keys(s).filter((k) => k !== 'platform' && !comment(k) && !(typeof s[k] === 'string' && s[k].trim())).map((k) => ({ path: `${p}.${k}`, message: 'tiene que ser un texto no vacío' })),
    ];
    if (malos.length) { out.push(...malos); return; }
    const clave = JSON.stringify(Object.keys(s).sort().map((k) => [k, String(s[k]).toLowerCase()]));
    if (vistas.has(clave)) out.push({ path: p, message: 'la misma fuente está dos veces' });
    vistas.add(clave);
  });
  return out;
}

function parse(text) {
  let doc;
  try { doc = JSON.parse(String(text)); } catch (e) {
    return { ok: false, data: null, problems: [{ path: '', message: `no es JSON válido: ${String((e && e.message) || e).split('\n')[0]}` }] };
  }
  const problems = validate(doc);
  // un problema dentro de `nightly` no anula el archivo (como `models` en team-repos.json): sale en
  // sectionProblems.nightly y `data` viene sin la sección (la noche sigue con lo de hoy, diciéndolo)
  const np = isObject(doc) && doc.nightly !== undefined ? nightlyProblems(doc.nightly) : [];
  let data = problems.length ? null : doc;
  if (data && np.length) { data = { ...doc }; delete data.nightly; }
  return { ok: problems.length === 0, data, problems, ...(np.length ? { sectionProblems: { nightly: np } } : {}) };
}

/** Lo mismo desde un archivo; si no se pudo leer, `couldNotRead: true` con el motivo. */
function load(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    return { ok: false, data: null, couldNotRead: true, problems: [{ path: '', message: `no pude leer ${file}: ${(e && e.code) || (e && e.message) || e}` }] };
  }
  return { ...parse(text), couldNotRead: false };
}

/** El responsable de un proyecto: el declarado para él o, si no hay, el de respaldo. */
function ownerFor(data, project) {
  if (!data || !data.owners) return null;
  const bp = data.owners.by_project || {};
  return Object.prototype.hasOwnProperty.call(bp, project) ? bp[project] : data.owners.default;
}

module.exports = { useSourceValidator, NIGHTLY_KEYS, VERSION, KEYS, OWNER_KEYS, REVIEWER_KEYS, SITE_KEYS, OFFICES_KEYS, OFFICES_VISIBILITY, INVITATION_KEYS, CARD_IDS,ACCESS_KEYS, ACCESS_ROLES, BRAND_KEYS, BRAND_LOGO, NOTIFY_CHANNELS, MAILBOX_PROVIDERS, useMailboxConnectors, mailboxFields, mailboxLabels, REFRESH_MIN, REFRESH_MAX, EMAIL, ACCOUNT, CONTAINER, PEOPLE_KEYS, MACHINE_KEYS, HIDDEN_KEYS, HIDDEN_REASONS, PROJECT_KEYS, FORMA_MAQUINA, DEPLOYMENT_PROVIDERS, DEPLOYMENT_SIDES, GITHUB_REPO, SEVERITIES, WORK_ITEM_KEYS, FINDINGS_KEYS, RESOLVE_AFTER_MIN, RESOLVE_AFTER_MAX, WORK_ITEM_RESERVED, parse, load, ownerFor, workItemFieldOk };

if (require.main === module) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith('--'));
  if (!file) { process.stderr.write('uso: node scripts/lib/operations-config.js <operations.json> [--json]\n'); process.exit(2); }
  const r = load(file);
  if (args.includes('--json')) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else if (r.ok) process.stdout.write(`✅ ${file}: válido\n`);
  else for (const p of r.problems) process.stdout.write(`❌ ${p.path || '(el archivo)'}: ${p.message}\n`);
  if (!args.includes('--json')) for (const ps of Object.values(r.sectionProblems || {})) for (const p of ps) process.stdout.write(`⚠️  ${p.path}: ${p.message} (la sección no se usa)\n`);
  process.exit(r.ok ? 0 : (r.couldNotRead ? 2 : 1));
}
