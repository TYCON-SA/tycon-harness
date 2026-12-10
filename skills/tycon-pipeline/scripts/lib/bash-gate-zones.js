'use strict';
// Los registros del estado que un comando borra o mueve, uno por registro. Los usa el freno de escrituras por medio de
// bash-gate-commands.js; viven aparte para que ese módulo quede debajo del tope de tamaño. `zonaTocada` se pide al
// llamar, no al cargar: bash-gate-commands.js carga este módulo.
const path = require('path');
const zonaTocada = (...a) => require('./bash-gate-commands.js').zonaTocada(...a);

/**
 * Lo que el comando borra o mueve del registro de las sesiones que abrió la coordinadora (`coordination/launched.json`, de
 * cualquier estado): sacar un renglón deja a esa sesión preguntarle a la persona. Sin interruptor.
 */
function lanzadasTocadas(cmd, cwd, stateDir) {
  const { isLaunchedSessionsRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: path.join('coordination', 'launched.json'), nombres: [path.join('coordination', 'launched.json')], pieza: isLaunchedSessionsRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])coordination[\\/]launched\.json(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve del buzón de la oficina (`office/inbox`, `tomados`, `usados` y el registro, de cualquier
 * estado): borrar lo usado devuelve un mensaje ya gastado, y mover algo al buzón finge uno de la persona. Sin interruptor.
 */
function buzonTocado(cmd, cwd, stateDir) {
  const { isOfficeMailboxRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  const { isInside } = require('./atdd-preedit.js');
  const installedTree = require('./installed-tree.js');
  const oficinas = [...new Set([stateDir, installedTree.realPath(stateDir)].filter(Boolean))].map((b) => path.join(b, 'office'));
  // por la ruta (el estado de cualquier cuenta) o por estar en el buzón de este estado, se llame como se llame su carpeta
  const pieza = (r) => isOfficeMailboxRecord(r) || oficinas.some((o) => r === path.join(o, 'messages.jsonl') || r === path.join(o, 'messages.jsonl.1')
    || ['inbox', 'tomados', 'usados', 'vigilantes'].some((n) => r === path.join(o, n) || isInside(path.join(o, n), r)));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: path.join('office', 'inbox'), nombres: ['office'], pieza,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])office[\\/](?:inbox|tomados|usados|vigilantes|messages\.jsonl(?:\.1)?)(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve del registro de los críticos que reportaron los revisores (`reported-criticals/`, de
 * cualquier estado): borrar un renglón es borrar lo que dijo un revisor. Sin interruptor.
 */
function criticosTocados(cmd, cwd, stateDir) {
  const { isReportedCriticalsRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'reported-criticals', nombres: ['reported-criticals'], pieza: isReportedCriticalsRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])reported-criticals(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve del registro de corridas de los revisores (`advisor-runs/`, de cualquier estado): el
 * cierre lo lee para ver lo que dijo un revisor fuera del registro de críticos, y borrarlo es saltear esa revisión. El
 * subcomando `pipeline.js advisor-runs` no es una ruta y no cuenta. Sin interruptor.
 */
function corridasDeRevisoresTocadas(cmd, cwd, stateDir) {
  const { isAdvisorRunsRecord } = require('./story-gate.js');
  // `pipeline.js advisor-runs` es un subcomando que lee el registro, no una ruta: se saca antes de buscar la palabra
  // (sólo si `pipeline.js` es lo que corre node: `rm pipeline.js advisor-runs` borra la carpeta)
  // (con opciones de node antes del guion, y con la ruta entre comillas si tiene espacios)
  cmd = String(cmd || '').replace(/(\bnode(?:\.exe)?["']?(?:\s+-{1,2}[\w-]+(?:=[^\s;&|]*)?)*\s+(?:"[^"]*pipeline\.js"|'[^']*pipeline\.js'|[^\s;&|'"]*pipeline\.js)\s+)advisor-runs(?![\w.\/-])/gi, '$1(subcomando)');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(cmd);
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'advisor-runs', nombres: ['advisor-runs'], pieza: isAdvisorRunsRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])advisor-runs(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve de las fotos de lo protegido (`write-photos/`, de cualquier estado): sin la foto, lo
 * que escribió el comando no se compara con nada. Lo que se escribe ahí lo frena el freno del estado. Sin interruptor.
 */
function fotosTocadas(cmd, cwd, stateDir) {
  const { isWritePhotosRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'write-photos', nombres: ['write-photos'], pieza: isWritePhotosRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])write-photos(?![\w.-])/i.test(t) });
}

/**
 * Lo que el comando borra o mueve de la revisión automática del plan (`plan-review/`, de cualquier estado): el pedido, el
 * resultado del corredor y la constancia con el veredicto. Moverlo o borrarlo deja otra constancia en su lugar. Lo que
 * se escribe ahí lo frena el freno del estado; pasan sólo `marker.js plan-review` y el corredor del pase del arnés
 * (`corredorDelPase`). Sin interruptor.
 */
function revisionDelPlanTocada(cmd, cwd, stateDir) {
  const { isPlanReviewRecord } = require('./story-gate.js');
  const conCd = /(^|[;&|(\s])(?:cd|pushd)\s/.test(String(cmd || ''));
  const noSeResuelve = (t) => /[\s$`(),'"]/.test(t) || (conCd && !/^(?:\/|~)/.test(t));
  return zonaTocada(cmd, cwd, stateDir, { carpeta: 'plan-review', nombres: ['plan-review'], pieza: isPlanReviewRecord,
    enTexto: (t) => noSeResuelve(t) && /(^|[^\w.-])plan-review[\\/](?![\w.-]*\.md\b)/i.test(t) });
}

module.exports = { lanzadasTocadas, buzonTocado, criticosTocados, corridasDeRevisoresTocadas, fotosTocadas, revisionDelPlanTocada };
