#!/usr/bin/env node
'use strict';
/*
 * guard-record.js — LA CONSTANCIA DE LOS FRENOS PREVIOS A LA HERRAMIENTA
 *
 * Los frenos que corren ANTES de cada comando necesitan dejar un rastro utilizable: anotar sólo el
 * escape, o sólo los bloqueos, o nada, hace que un freno que funcionó todo el mes
 * se vea igual que uno que nunca se disparó: ausente. Y ése es el número que decide si un freno se
 * queda o se saca por molesto.
 *
 * Acá se anota UNA línea por decisión, en `frenos.jsonl` de la carpeta del estado (`stateDir` de tycon-home.js):
 *
 *   {"ts":"…","freno":"test-scope-guard","regla":"suite-completa","veredicto":"bloqueo","sha256":"…"}
 *
 * Un `escape` puede llevar además por qué camino se autorizó (`via`, de la lista `VIAS`) y, si vino por
 * relevo, la sesión que lo reenvió (`relevo`). Los dos son de una forma cerrada, no texto libre. Un `bloqueo` de una
 * regla que frena por causas distintas lleva además su `motivo`, un código de la lista `MOTIVOS`. Un `escape` puede
 * llevar también `detalle`: la huella (sha256) de lo que se firmó, como la lista y la fecha de un rojo esperado de la
 * matriz, para que quien la usa compruebe que es la de su pedido.
 *
 * 🔴 LA LÍNEA NO LLEVA EL CONTENIDO. El registro sube al buzón y lo que el reductor publica lo ve
 *    todo el equipo. Del comando va su HUELLA, nunca su texto — el patrón es el de `registrar()` del
 *    freno de producción que guarda el sha256 de la sentencia y no la sentencia. No van:
 *    `cmd`, `cwd`, `command`, `repoPath`, `story`, ni motivo en prosa. El motivo es un CÓDIGO de una
 *    lista cerrada por freno; uno libre sale `otra` y la línea se escribe igual (perder la decisión
 *    es peor que perder su etiqueta, y así el denominador no miente).
 *
 * 🔴 ES AYUDA, NO EVIDENCIA. Nada de acá puede cambiar lo que un freno decide ni con qué código sale.
 *    Todo va envuelto: si no se puede escribir, el fallo va a `hook-errors.log` y el freno sigue su
 *    camino. Un freno que se rompe por no poder anotar es peor que un freno sin constancia.
 *
 * 🔴 EL COMANDO ENTRA POR STDIN, NUNCA POR ARGV: un comando como argumento lo ve cualquier usuario de
 *    la máquina con un `ps`.
 *
 * QUÉ CUENTA COMO «TUVO ALGO QUE DECIDIR» (el denominador): cada freno anota
 * sólo cuando el comando le compete. `safety-guard` NO anota los `paso`: corre en CADA comando de
 * bash, así que su denominador es «veces que una regla peligrosa matcheó», no «comandos que
 * corrieron» — anotarlo todo sería medio disco de no-eventos y ~50 ms por comando, y el número
 * («frenó 12 de 40.000») no contestaría si el freno sirve. La ficha del tablero lo dice.
 *
 * Uso desde un hook en node:
 *   require('.../guard-record.js').anotar({ freno, regla, veredicto, cmd });
 * Uso desde un hook en bash (el comando por stdin):
 *   printf '%s' "$CMD" | node .../guard-record.js --guard safety-guard --rule GIT-C1 \
 *                                                 --verdict bloqueo --cmd-stdin
 *
 * Contrato de salida del CLI: SIEMPRE 0. Nunca puede tumbar al freno que lo llama.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Los frenos previos a la herramienta, los tres del cierre y el de nombres nuevos, con su vocabulario cerrado. Agregar uno es una entrada
// acá + su lista de valores en `scripts/nightly/dashboard/sources.json` (si no, el reductor lo publica como `otro`).
const FRENOS = {
  // Sus reglas YA tienen id estable del catálogo de reglas (FS-C1, GIT-C4, SQL-C1, HARNESS-C1…),
  // así que la lista es la FORMA del id: enumerarlas obligaría a tocar este archivo cada vez que
  // alguien agrega una regla al freno, y una lista que se desactualiza sola publica todo como `otra`.
  // `sin-lector`: la regla necesitaba un lector que no corrió (GIT-C6, HARNESS-C2) y el comando siguió sin mirarse
  'safety-guard': { forma: /^[A-Z]{2,8}-[CW][0-9]{1,2}$/, veredictos: ['bloqueo', 'escape', 'sin-lector'] },
  // 'pase-abierto' (scripts/lib/pass-open-tests.js): regla nueva, pregunta al modo sombra antes de frenar. 'salida-cortada'
  // (scripts/lib/test-output-cut.js) nunca frena: anota `aviso`. 'CMD-C1': el comando trae un carácter que el freno no sabe leer
  'test-scope-guard': { reglas: ['suite-completa', 'pase-abierto', 'salida-cortada', 'CMD-C1'], veredictos: ['bloqueo', 'paso', 'escape', 'aviso'], sombra: true },
  'pr-uno-por-repo': { reglas: ['pr-duplicado'], veredictos: ['bloqueo', 'paso', 'escape', 'paso-por-perfil'] },
  'pr-sin-auto-complete': { reglas: ['sin-auto-complete'], veredictos: ['bloqueo', 'paso', 'escape'] },
  // Nunca bloquea: todas sus salidas son 0. Que la ficha lo diga es parte de la medición — «avisó N
  // veces y nadie hizo nada» es lo que decide si algún día tiene que pasar a frenar.
  'push-referencia-fantasma': { reglas: ['referencia-fantasma'], veredictos: ['aviso', 'paso'] },
  // `nombre-indecidible`: una escritura en alcance protegido con un nombre que el freno no sabe leer
  // como el shell. No es una falla del freno —ésa es `no-pude-mirar`— y por eso tiene su propia regla.
  // `borrado-de-azure`: un borrado de grupo, candado o recurso de Azure que puede llevarse un servidor de producción.
  // `puerta-subagente`: un subagente llamó a la puerta; el cuadro lo contesta una persona que mira la sesión principal.
  // `puerta-de-fondo`: la puerta pedida de fondo (con `run_in_background` o por el Monitor); su cuadro vence sin que nadie lo vea.
  'prod-access-guard': {
    reglas: ['host-no-declarado', 'produccion', 'no-pude-mirar', 'puerta-no-canonica', 'nombre-indecidible', 'borrado-de-azure', 'puerta-subagente',
      'puerta-de-fondo'],
    veredictos: ['bloqueo', 'paso'],
  },
  // Los tres hooks del CIERRE (viven en agent-skills y llaman acá vía
  // `lib/constancia-cierre.js`). Anotan sólo cuando tuvieron algo que decidir: una transición de una
  // story a `review`/`done` (una línea por story) o una escritura a `.advisors/dod-runtime/*.md`.
  // Su número —cuántas evidencias rechazaron— es el que dice si el cierre recortado alcanza.
  'on-frontmatter-write': {
    // `exencion-nueva`: la exención de la prueba en vivo agregada a una historia en implementación (frena sin la frase de
    // la persona; con ella, `escape` con la sesión). `estado-a-mano`: una historia pasada a review o done con la
    // herramienta de edición (frena sin la frase; con ella, `escape`)
    reglas: ['evidencia-ausente', 'evidencia-vieja', 'e2e-gate-rojo', 'evidencia-ok', 'sin-superficie-runtime', 'exenta', 'exencion-nueva',
      'estado-a-mano'],
    veredictos: ['bloqueo', 'paso', 'escape'],
  },
  // `aviso` es la transición interna `review → done`: hoy avisa en vez de frenar (TYCON_REVIEW_A_DONE).
  // `amend-empujado` y `merge-sin-no-ff` (lib/git-history-rules.js) y `copia-compartida` (lib/shared-clone-rule.js)
  // frenan, y `commit-fuera` (un `git commit` fuera de una ejecución, en una pestaña que pide permisos) pregunta; las
  // cuatro pasan por el modo sombra (lib/shadow-mode.js).
  'on-pre-commit': {
    reglas: [
      'advisors-gate', 'roster', 'evidencia-ausente', 'evidencia-fallida', 'evidencia-incompleta',
      'sin-playwright', 'matriz-roja', 'matriz-estructural', 'self-audit', 'convergencia',
      'evidencia-ok', 'sin-superficie-runtime', 'exenta', 'amend-empujado', 'merge-sin-no-ff', 'commit-fuera', 'copia-compartida',
    ],
    veredictos: ['bloqueo', 'paso', 'aviso'],
    sombra: true,
  },
  // El cruce del índice de memoria contra sus archivos, en el commit. Anota `paso` en
  // CADA commit de un repo con memoria (a diferencia de `safety-guard`): el denominador es «commits
  // en repos con engram», que es exactamente la pregunta que decide si este freno vale la pena.
  // `aviso` = deriva heredada o no se pudo medir; `escape` = el interruptor o el prefijo del comando.
  'engram-manifest': {
    reglas: ['entradas-perdidas', 'chunk-sin-entrada', 'deriva-heredada', 'no-pude-medir', 'sano'],
    veredictos: ['bloqueo', 'aviso', 'paso', 'escape'],
  },
  // `aviso` = el flag de un solo uso dejó pasar una escritura manual (queda también en bypass.log).
  'on-dod-evidence-guard': {
    reglas: ['escritura-manual', 'archivo-exento'],
    veredictos: ['bloqueo', 'paso', 'aviso'],
  },
  // El freno de escrituras por consola (skills/tycon-pipeline/scripts/lib/bash-gate-decision-record.js). Anota cada
  // freno con la regla de su cartel, cada `aviso` de una carpeta que no pudo mirar en un comando que no escribe, y cada
  // `paso` de un comando con una forma de escribir: el denominador es «comandos que escriben», no todos los comandos.
  'on-bash-write-gate': {
    reglas: ['historia-por-consola', 'estado-del-pipeline', 'constancia', 'carril', 'guardar', 'otra', 'carpeta-sin-resolver', 'escritura'],
    veredictos: ['bloqueo', 'aviso', 'paso'],
  },
  // El freno de nombres reales nuevos en lo que se publica (scripts/publishing/new-names.js). Anota en
  // cada commit que tuvo algo que mirar (un archivo que sale o un disparador), también los `paso`: el denominador es
  // «commits que tocaron lo que se publica», y es el número que dice, dos semanas después, cuánto frena de verdad.
  // `escape` = apagado con TYCON_NEW_NAMES=0. La huella es de las rutas y las líneas, nunca del texto encontrado.
  // En un clon de la forma publicada mira con la lista de la máquina: `no-list` = pasó sin
  // mirar, en una máquina del equipo que no declara la lista (lo dijo); `list-from-env` = pasó mirando con la lista
  // que nombra TYCON_PUBLISH_DENYLIST, que también va como `escape` (alguien eligió con qué lista se miró).
  'new-names': {
    reglas: [
      'new-name', 'unclassified-entry', 'ceiling-raised', 'product-without-term', 'term-without-pair',
      'exception-same-commit', 'could-not-look', 'other-repo-missing', 'disabled', 'clean', 'no-list', 'list-from-env',
    ],
    veredictos: ['bloqueo', 'paso', 'escape'],
  },
  // El freno de nombres nuevos en castellano en lo que ejecuta la máquina (scripts/publishing/spanish-names.js).
  // Mismo denominador que el de nombres reales: cada commit que tocó un ejecutable, configuración o prueba que sale. `escape` =
  // apagado con TYCON_SPANISH_NAMES=0. La huella es de las rutas, las categorías y las líneas, nunca del nombre encontrado.
  'spanish-names': {
    reglas: ['new-spanish-name', 'ceiling-raised', 'could-not-look', 'other-repo-missing', 'disabled', 'clean'],
    veredictos: ['bloqueo', 'paso', 'escape'],
  },
  // El freno antes de publicar (scripts/hooks/public-push-guard.js). Anota cada empuje a un remoto
  // público desde un árbol del arnés y cada `gh` que publica ahí, también los `paso`: el denominador es «veces que algo
  // iba a salir al público». No tiene `escape`: ninguna variable lo apaga. `generic-only` = pasó sin lista (una máquina
  // que no es del equipo). `main-branch` = el empuje iba a la rama principal del arnés público (entra por la cola). `api-push`
  // = una llamada a la API de la plataforma que escribe archivos en una rama sin empujar (la de contenidos, la de
  // datos de git, la mutación que crea un commit). Sin huella del comando: el cuerpo de un pedido viaja en él.
  'public-push-guard': {
    reglas: ['finding', 'could-not-look', 'unreadable-text', 'clean', 'generic-only', 'main-branch', 'api-push'],
    veredictos: ['bloqueo', 'paso'],
  },
  // El control de historia interna en la prosa que se publica (scripts/publishing/internal-history.js), desde que frena.
  // Anota cada commit que tocó prosa que sale, también los `paso`: el denominador es «commits que tocaron una guía, una
  // skill, un revisor o un bloque». `aviso` = una forma que sólo avisa, o el control escrito en aviso; `escape` = apagado
  // o bajado a aviso con TYCON_INTERNAL_HISTORY cuando había algo que frenar (bajarlo no «escapa» de una forma que sólo
  // avisa). Apagado anota un `escape` en CADA commit, toque prosa o no: sin mirar
  // no se sabe, y un control apagado tiene que verse. `could-not-look` con `bloqueo` es también el rechazo del pre-commit
  // cuando falta el guion en un clon del equipo. La huella es de las rutas, las líneas y las formas, nunca del texto.
  'internal-history': {
    reglas: ['finding', 'could-not-look', 'disabled', 'clean'],
    veredictos: ['bloqueo', 'aviso', 'paso', 'escape'],
  },
  // El tope de sesiones trabajando (scripts/hooks/session-cap-guard.js): anota sólo cuando niega abrir una sesión de
  // fondo. No tiene `escape`: ninguna variable lo apaga, el tope lo cambia una persona.
  'session-cap-guard': { reglas: ['tope'], veredictos: ['bloqueo'] },
  // Cerrar la ejecución de otra sesión (`marker.js clear-session <sesión>`): anota cada una. `paso` = estaba completa y
  // salió sin firma; `escape` = estaba abierta y pasó por la firma del dueño, que el freno de seguridad anota aparte.
  'clear-session': { reglas: ['otra-sesion'], veredictos: ['paso', 'escape'] },
  // Las pruebas de lo tocado que corre el empuje (scripts/hooks/pre-push-repo-rules.js con scripts/tools/test-changed.js):
  // un rojo es lo que frenaría. Está en sombra desde el código (lib/shadow-mode.js, IN_CODE): anota y deja salir.
  'pre-push-repo-rules': { reglas: ['pruebas-de-lo-tocado'], veredictos: ['bloqueo', 'paso'], sombra: true },

  // Las reglas de los modos de trabajo en el camino corto (skills/tycon-pipeline/scripts/lib/rule-check.js, al correr
  // `adhoc test`): nunca frena. `sombra` = una regla habría sumado un control que hoy no se pide, una vez por carril y por
  // regla; `paso` con `sin-hallazgo` = un carril sin nada de más. La regla es el id de una regla de trabajo (de fábrica o
  // de la organización, que es texto libre: lo que no tiene la forma de un id se anota «otra»), `no-medido` o `sin-hallazgo`.
  'reglas-de-trabajo': { forma: /^[a-z0-9][a-z0-9-]{0,63}$/, veredictos: ['sombra', 'paso'], sombra: true },
};

const REGLA_DESCONOCIDA = 'otra';

// El motivo de un bloqueo, para las reglas que frenan por causas distintas: medirlas juntas mezcla un freno que acierta
// con uno que molesta. Lista cerrada por regla; un motivo fuera de la lista no se escribe y la línea sale igual.
// Por qué una firma de la persona no tuvo un click que se pudiera comprobar (owner-window-rules.js): el click que no se
// pudo leer, el que no valió, el que no se anotó (los tres, al tercer cuadro del mismo pedido, una sola vez), y los casos
// donde no hay click posible: la consola PowerShell, sin Git Bash, los procesos ilegibles, la herramienta no encontrada y,
// en Windows, un escape o un guion de consola, que no pasan por la pestaña.
// Van en el lugar del motivo de la negativa, no en un renglón aparte: el freno no cuenta dos veces la misma negativa
const CAUSAS_SIN_CLICK = ['click-sin-leer', 'click-que-no-vale', 'click-sin-anotar',
  'consola-powershell', 'sin-git-bash', 'procesos-ilegibles', 'sin-herramienta', 'escape-en-windows', 'guion-en-windows'];
// las reglas con que frena la ventana de permiso (safety-guard-pre.sh `ow_regla`): cualquiera puede quedarse sin click
const REGLAS_DE_LA_VENTANA = ['ESC-C1', 'ESC-C4', 'ESC-C6', 'ESC-C7', 'GIT-C5', 'GIT-C7', 'GIT-C8', 'GIT-C9'];

const MOTIVOS = {
  'safety-guard': {
    'ESC-C3': ['trust-ran', 'force-manual', 'no-deep-review', 'set-autonomous', 'cerrar-la-ejecucion',
      'firma-fuera-de-la-ventana', 'ejecucion-perdida', 'lector-caido', ...CAUSAS_SIN_CLICK],
    ...Object.fromEntries(REGLAS_DE_LA_VENTANA.map((r) => [r, CAUSAS_SIN_CLICK])),
  },
  'prod-access-guard': {
    produccion: ['escritura-protegida', 'nombre-armado', 'servidor-no-literal', 'base-de-produccion', 'llavero'],
  },
  'session-cap-guard': {
    tope: ['en-el-tope', 'no-pude-contar', 'no-pude-decidir', 'revision-llena'],
  },
};

// la carpeta del estado la sabe setup/harness/tycon-home.js, que está siempre al lado: en el repo, y en
// /opt/tycon/setup/harness/ por el instalador del freno. En una copia de scripts/lib sola (los laboratorios de los ganchos)
// no está: la carpeta del estado de siempre
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
function casaDelPipeline(home) {
  return stateDirOf(home || os.homedir());
}

/** El motivo es un código de la lista del freno; cualquier otra cosa (prosa, ruta, vacío) → `otra`. */
function reglaNormalizada(freno, regla) {
  const def = FRENOS[freno];
  if (!def) return REGLA_DESCONOCIDA;
  if (typeof regla !== 'string' || !regla) return REGLA_DESCONOCIDA;
  if (def.forma) return def.forma.test(regla) ? regla : REGLA_DESCONOCIDA;
  return def.reglas.includes(regla) ? regla : REGLA_DESCONOCIDA;
}

// `sombra`: el freno habría frenado y no frenó, porque su regla está en sombra (lib/shadow-mode.js). Vale sólo para un
// freno que declara `sombra: true`: el que sabe preguntar antes de frenar. Todo freno nuevo lo declara o está en los
// excluidos de shadow-mode.js (lo mira shadow-mode.test.js)
function veredictoValido(freno, veredicto) {
  const def = FRENOS[freno];
  if (!!def && def.sombra === true && veredicto === 'sombra') return true;
  return !!def && typeof veredicto === 'string' && def.veredictos.includes(veredicto);
}

function anotarFallo(home, motivo) {
  try {
    const dir = casaDelPipeline(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(
      path.join(dir, 'hook-errors.log'),
      `[${new Date().toISOString()}] constancia-freno NO PUDO ANOTAR: ${motivo}\n`,
      'utf8'
    );
  } catch (_) {
    /* si ni el registro de fallos se puede escribir, el freno sigue igual: es ayuda, no evidencia */
  }
}

/**
 * Anota una decisión. Devuelve `{ escrito, motivo? }` para los tests; NUNCA tira y nunca cambia el
 * comportamiento de quien la llama.
 */
// Por qué camino se autorizó un escape (lista cerrada) y, si vino por relevo o por delegación, qué sesión lo reenvió o
// lo aprobó: el rol que declara el perfil del equipo, un nombre corto. Un valor fuera de la forma no se anota (la línea
// se escribe igual). `delegacion`: la sesión designada lo aprobó en nombre del dueño (lib/owner-window.js). `persona`,
// `reenvio` y `sin-conversacion` son de antes de la ventana de permiso, cuando la autorización salía de la
// conversación: ya no se escriben, y siguen en la lista para leer los renglones viejos. `click` y `mensaje`: la persona lo
// aprobó en el cuadro de opciones o con un «aprobado» escrito (lib/owner-approvals.js). `aviso`: pasó sin firma, avisado,
// antes de la fecha de corte de su escape (`enforce_from` en lib/env-switches.json).
const VIAS = ['persona', 'reenvio', 'delegacion', 'ambiente', 'sin-conversacion', 'ventana', 'click', 'mensaje', 'automatica', 'aviso'];
const RELEVO = /^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u;
// Qué escape con nombre se usó y en qué sesión: `marker.js clear` busca acá quién autorizó cerrar una ejecución abierta,
// y `close-as-debt` quién autorizó la deuda. Lista cerrada; un valor fuera de la lista no se anota y queda el aviso.
const ESCAPES_CON_NOMBRE = ['TYCON_SAFETY_OFF', 'TYCON_PROD_LINT', 'TYCON_NEW_NAMES', 'set-autonomous', 'cerrar-la-ejecucion', 'story-skill-bypass', 'cerrar-como-deuda',
  'TYCON_TEST_GATE', 'DOD_BYPASS', 'force-manual', 'trust-ran', 'ALLOW_DOD_EVIDENCE_WRITE', 'dod_runtime_exempt', 'advisors_exempt', 'aflojar-el-repo',
  'TYCON_NO_DEEP_REVIEW', 'no-deep-review', 'TYCON_STATUS_GATE', 'cambiar-el-estado', 'merge-bypass', 'external-pr', 'red-control-test-edit', 'TYCON_PRIVATE_PR_PUBLISH',
  'rojo-esperado-de-la-matriz', 'TYCON_MUTATION_CHECK', 'TYCON_STORY_REVIEW', 'no-mutation',
  // las firmas del carril corto, que el freno de seguridad anota con su nombre cuando las aprueba la ventana
  'adhoc-lane', 'adhoc-lane:sobre-cupo', 'adhoc-lane:ci-rojo', 'adhoc-lane:datos', 'adhoc-lane:guardado-ajeno',
  // cambiar a dónde apunta origin (GIT-C8, T-546) y la configuración global de git (GIT-C9), que el freno de seguridad
  // anota con su nombre al aprobarlas
  'origin-change', 'global-git-config'];
const SESION = /^[\w-]{1,80}$/;
// Las firmas de guion del catálogo (compare-waiver, control-change…): el freno de seguridad anota con su nombre la que
// aprueba. Sin ellas en la lista, la línea se escribía sin el nombre y dejaba un aviso por cada firma (T-542). En una
// copia de scripts/lib sin el catálogo, sólo la lista de arriba
function esFirmaDelCatalogo(nombre) {
  try {
    return require('./signatures.js').SIGNATURES.some((s) => s.id === nombre && !s.id.startsWith('escape:'));
  } catch (_) { return false; }
}

function anotar({ freno, regla, veredicto, cmd, home, via, relevo, sesion, escape, motivo, detalle } = {}) {
  try {
    if (!FRENOS[freno]) {
      anotarFallo(home, `freno desconocido: ${String(freno).slice(0, 40)}`);
      return { escrito: false, motivo: 'freno-desconocido' };
    }
    if (!veredictoValido(freno, veredicto)) {
      anotarFallo(home, `veredicto inválido para ${freno}: ${String(veredicto).slice(0, 40)}`);
      return { escrito: false, motivo: 'veredicto-invalido' };
    }
    const linea = {
      ts: new Date().toISOString(),
      freno,
      regla: reglaNormalizada(freno, regla),
      veredicto,
      // la huella permite correlacionar dos decisiones sobre el MISMO comando sin guardar el comando
      sha256: typeof cmd === 'string' && cmd ? crypto.createHash('sha256').update(cmd).digest('hex') : null,
    };
    if (veredicto === 'escape' && VIAS.includes(via)) linea.via = via;
    if (linea.via === 'reenvio' || linea.via === 'delegacion') {
      if (typeof relevo === 'string' && RELEVO.test(relevo)) linea.relevo = relevo;
      // la línea se escribe igual, sin quién lo reenvió: que quede dicho por qué
      else anotarFallo(home, `relevo fuera de forma en un escape de ${freno}: no se anotó quién lo reenvió`);
    }
    if (motivo !== undefined && veredicto === 'bloqueo') {
      const lista = (MOTIVOS[freno] || {})[linea.regla] || [];
      if (lista.includes(motivo)) linea.motivo = motivo;
      else anotarFallo(home, `motivo fuera de la lista en ${freno} ${linea.regla}: no se anotó`);
    }
    if (typeof sesion === 'string' && SESION.test(sesion)) linea.sesion = sesion;
    if (escape !== undefined) {
      if (ESCAPES_CON_NOMBRE.includes(escape) || esFirmaDelCatalogo(escape)) linea.escape = escape;
      else anotarFallo(home, `escape fuera de la lista en ${freno}: ${String(escape).slice(0, 40)}`);
    }
    // la huella de lo que se firmó: sólo en un escape y sólo con la forma de un sha256; otra cosa no se anota
    if (detalle !== undefined && veredicto === 'escape') {
      if (/^[0-9a-f]{64}$/.test(String(detalle))) linea.detalle = detalle;
      else anotarFallo(home, `huella fuera de forma en un escape de ${freno}: no se anotó`);
    }
    const dir = casaDelPipeline(home);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'frenos.jsonl'), JSON.stringify(linea) + '\n', 'utf8');
    return { escrito: true };
  } catch (e) {
    anotarFallo(home, (e && e.code) || (e && e.message) || 'error desconocido');
    return { escrito: false, motivo: 'no-se-pudo-escribir' };
  }
}

function leerStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch (_) {
    return '';
  }
}

function main(argv) {
  const val = (n) => {
    const i = argv.indexOf(n);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
  };
  const cmd = argv.includes('--cmd-stdin') ? leerStdin() : undefined;
  anotar({ freno: val('--guard'), regla: val('--rule'), veredicto: val('--verdict'), cmd, via: val('--via'), relevo: val('--relay'), sesion: val('--session'), escape: val('--escape'), motivo: val('--reason'), detalle: val('--detail') });
  return 0; // SIEMPRE 0: el freno que nos llamó decide su propio código de salida
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { anotar, reglaNormalizada, veredictoValido, FRENOS, MOTIVOS, CAUSAS_SIN_CLICK, REGLA_DESCONOCIDA };
