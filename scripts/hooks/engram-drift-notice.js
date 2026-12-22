#!/usr/bin/env node
/**
 * engram-drift-notice.js — hook SessionStart: grita si la memoria persistente de algún repo está
 * partida en varios nombres, no tiene nombre fijado, o nunca salió de esta máquina.
 *
 * ── POR QUÉ EXISTE ───────────────────────────────────────────────────────────────────────────
 * engram autodetecta el project name desde el basename del cwd cuando el repo no lo fija. Cada
 * variante —un rename de carpeta, una sesión desde una subcarpeta, alguien tipeando el nombre a
 * mano— abre un cajón nuevo. Y **falla en silencio**: `mem_search` con el nombre equivocado
 * devuelve "no memories found", que es EXACTAMENTE lo mismo que devuelve un repo sin historia. Una
 * sesión puede arrancar sin ninguna referencia previa y nadie se entera.
 *
 * Sin este aviso, un repo termina con su memoria partida en varios nombres y con muchas observaciones que
 * nunca se exportaron a ningún chunk — o sea que viven en UNA sola máquina y se pierden con el
 * disco.
 *
 * 🔴 La razón de que esto sea un HOOK y no sólo un check del scorecard: los tres chequeos ya
 * existían en `harness-audit.js`, pero ese script **sólo corre si alguien se acuerda de correrlo**.
 * Un repo nuevo sin nombre declarado no avisaría hasta la próxima revisión manual. Es la misma
 * regla que el arnés ya tiene escrita: *un control que hay que acordarse de invocar es un control
 * que no corre.* Acá se cobra solo, al arrancar la sesión.
 *
 * Diseño:
 *   · Reusa los chequeos de harness-audit.js — NO los reimplementa. Una sola fuente de verdad:
 *     si el criterio cambia allá (normalizar mayúsculas, excluir transversales, exigir memoria
 *     viva), este hook lo hereda sin tocarse.
 *   · Throttle 24h. La consulta toca sqlite y descomprime chunks; en cada arranque sería un peaje
 *     por nada, y un aviso que aparece siempre se lee como ruido.
 *   · El arranque NO la espera (T-2068: tardaba de 13 a 58 s, y la sesión esperaba). Dice lo que vio la
 *     revisión anterior, con su fecha, y cuando toca la lanza de fondo (`--background`): el resultado sale
 *     en un arranque siguiente. La foto, el intento y el candado son los de scripts/lib/deferred-notice.js,
 *     la misma pieza que usa el aviso de lo terminado sin cerrar. Lo que se avisaba se sigue avisando:
 *       - los problemas de una revisión completa salen UNA vez (como antes, una por día);
 *       - lo que NO se pudo verificar sale en CADA arranque, hasta que una revisión verifique todo;
 *       - sin verificar, se reintenta como mucho una vez por hora (antes, en cada arranque y esperándola);
 *       - dos arranques a la vez no corren dos revisiones: la de fondo toma un candado;
 *       - la primera vez, sin foto, el arranque no espera: lo dice el arranque siguiente;
 *       - una revisión que falló se dice con su motivo, y una lanzada que no terminó, también.
 *     `--force` la corre en línea, como siempre, y también sin scripts/lib/ al lado (el gancho suelto).
 *   · Silencio total en verde. Sólo habla cuando hay algo que hacer.
 *   · Fail-open absoluto: cualquier excepción → exit 0 mudo. Un hook de arranque NUNCA puede
 *     romper el arranque.
 *
 * Además, una vez por actualización: lo que falta después de que engram se actualizó solo (ver «Lo que falta después
 * de que engram se actualizó solo», abajo). No tiene throttle ni lo apaga TYCON_ENGRAM_DRIFT.
 *
 * Opt-out (de la revisión diaria): TYCON_ENGRAM_DRIFT=0
 * Forzar (ignora el throttle y corre en línea): --force
 */

'use strict';

try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const os = require('os');
const path = require('path');

// La carpeta del estado la sabe scripts/setup/harness/tycon-home.js. Se carga SI ESTÁ, por su ruta: este
// archivo viaja suelto (al banco, a laboratorios de pruebas); ahí vale la ruta de siempre, que es la misma (T5 de
// scripts/tests/tycon-home.test.js). Si está y no carga, tira.
const stateDirOf = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib).stateDir : (h) => path.join(h || require('os').homedir(), '.claude', '.tycon-pipeline'); })();
// El comando con la carpeta de la persona lo arma skills/tycon-pipeline/scripts/lib/home-command.js; suelto, este
// archivo escribe el mismo texto.
const homeCommand = (() => { const lib = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'home-command.js'); return require('fs').existsSync(lib) ? require(lib).homeCommand : (r) => `node "$HOME/${r}"`; })();
// El lugar del arnés lo sabe tycon-home.js. Suelto, la carpeta del estado de respaldo (la de arriba) vive en la carpeta
// de Claude Code, y el lugar está al lado, como siempre.
const homeLib = (() => { const lib = path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js'); return require('fs').existsSync(lib) ? require(lib) : null; })();
const placeOf = (h) => (homeLib ? homeLib.placePath(h) : path.join(path.dirname(stateDirOf(h)), 'tycon-harness'));
const harnessCommand = (r) => homeCommand(`${path.relative(os.homedir(), placeOf(os.homedir())).split(path.sep).join('/')}/${r}`);
if (process.env.TYCON_EVAL_SANDBOX === '1') process.exit(0);
// la vuelta de fondo que lanza el arranque: no tiene consola, y lo que diga sólo va a la foto
const DE_FONDO = process.argv.includes('--background');

// ── Lo que falta después de que engram se actualizó solo ────────────────────────────────────────────────────────
// La actualización automática (scripts/hooks/engram-auto-upgrade.js) deja en engram-auto-upgrade.json, en la carpeta
// del estado, lo que dijo engram-upgrade.js: si salió bien, también lo que queda para que el plugin de Claude Code tome
// la versión nueva («engram setup claude-code», y jq o curl si faltan). El chequeo de la versión
// (scripts/setup/check-engram-version.sh y .ps1) corre dentro del instalador del arranque, y esa salida va al registro
// del arranque, no a la conversación: sin esto, engram queda actualizado pero desconectado de Claude Code y nadie se
// entera. Este gancho sí llega a la conversación: lo dice en UNA línea y anota `avisado` en el mismo archivo, así que
// sale UNA vez por actualización (un intento nuevo reescribe el archivo entero y vuelve a avisar).
//   · Sólo en una sesión que lee una persona (CLAUDE_CODE_ENTRYPOINT `cli`, `claude-vscode` o `claude-desktop`, la app
//     de escritorio): un `claude -p` o una sesión de Codex no lo dicen ni lo gastan. Tampoco una sesión
//     de fondo (la que abre la coordinadora, por ejemplo), que también entra como `cli`: Claude Code le pone
//     CLAUDE_JOB_DIR, el mismo dato que usa scripts/hooks/background-question-guard.js cuando no tiene su archivo.
//   · Sólo con la integración de engram prendida; no depende de la revisión diaria de abajo ni de su interruptor
//     (TYCON_ENGRAM_DRIFT=0 apaga la revisión diaria, no esto).
//   · Las herramientas se miran de nuevo en el PATH de ahora: lo que ya se instaló no se pide.
//   · Antes de anotar se relee el archivo: si el gancho del cierre escribió otro intento en el medio, no se pisa.
//   · Un archivo que ya contó avisos (`avisos`, lo escribía el chequeo de la versión antes de este arreglo) y tiene más
//     de OLD_NOTICE_DAYS días no se dice: esa máquina ya pudo haberlo resuelto.
//   · Los dos textos que se buscan son los que imprime engram-upgrade.js; scripts/tests/engram-drift.test.js (T-707) los
//     ata al guion.
// TYCON_ENGRAM_NOTICE_PLATFORM: sólo para las pruebas (la plataforma de los comandos y del PATH). Nunca frena.
const OLD_NOTICE_DAYS = 7;
const NOTICE_ENTRYPOINTS = ['cli', 'claude-vscode', 'claude-desktop'];
const INSTALL_HINTS = {
  jq: { win32: 'winget install jqlang.jq', darwin: 'brew install jq', other: 'sudo apt install -y jq' },
  curl: { win32: 'winget install cURL.cURL', darwin: 'brew install curl', other: 'sudo apt install -y curl' },
};
const SETUP_RE = /engram setup claude-code/;
// «necesita jq y curl en el PATH» (la forma anterior) o «(necesita jq)» (engram-upgrade.js cuando no pudo conectar solo)
const TOOLS_RE = /necesita ([a-z][a-z ,]*?)(?: en el PATH|\))/;
function onPath(name, platform) {
  const exts = platform === 'win32'
    ? ['', ...String(process.env.PATHEXT || '.EXE;.CMD;.BAT').split(';').filter(Boolean)] : [''];
  return String(process.env.PATH || '').split(path.delimiter).filter(Boolean)
    .some((d) => exts.some((e) => { try { return fs.statSync(path.join(d, name + e)).isFile(); } catch (_) { return false; } }));
}
function installHint(tool, platform) {
  const c = INSTALL_HINTS[tool];
  const cmd = c && (c[platform] || c.other);
  return cmd ? `instalá ${tool} (\`${cmd}\`)` : `instalá ${tool}`;
}
function autoUpgradeNotice() {
  try {
    // por dónde entró la sesión lo lee scripts/lib/claude-versions.js; sin esa lib al lado, no se dice
    if (!NOTICE_ENTRYPOINTS.includes(require(path.join(__dirname, '..', 'lib', 'claude-versions.js')).entrypointOf())) return;
    if (process.env.CLAUDE_JOB_DIR) return;
    try {
      const cfg = require(path.join(__dirname, '..', 'lib', 'tycon-config.js'));
      if (typeof cfg.integracionParaHook === 'function') {
        const e = cfg.integracionParaHook('engram');
        if (!e.ok || !e.prendida) return;
      }
    } catch (e) { if (!(e && e.code === 'MODULE_NOT_FOUND')) return; }
    const platform = process.env.TYCON_ENGRAM_NOTICE_PLATFORM || process.platform;
    const file = path.join(stateDirOf(os.homedir()), 'engram-auto-upgrade.json');
    const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; } };
    const a = read();
    if (!a || typeof a !== 'object' || a.estado !== 'terminado' || a.salida !== 0 || a.avisado) return;
    const t = Date.parse(a.terminado || a.intento);
    if (a.avisos !== undefined && (!Number.isFinite(t) || Date.now() - t > OLD_NOTICE_DAYS * 864e5)) return;
    const resumen = String(a.resumen || '');
    const tools = ((TOOLS_RE.exec(resumen) || [])[1] || '')
      .split(/\s+y\s+|,\s*/).map((x) => x.trim()).filter(Boolean).filter((x) => !onPath(x, platform));
    const steps = tools.map((x) => installHint(x, platform));
    if (SETUP_RE.test(resumen)) steps.push('en una terminal, `engram setup claude-code` (hace preguntas)');
    const detail = a.registro ? ` Detalle: ${a.registro}` : '';
    console.log(steps.length
      ? `⚠ tycon (decíselo a la persona): engram se actualizó solo a la ${a.hasta}; para que el plugin de Claude Code quede al día falta: ${steps.join('; después, ')}; y reiniciá las sesiones${platform === 'win32' ? ' (VS Code entero, para que vean el PATH nuevo)' : ''}.${detail}`
      : `✓ tycon: engram se actualizó solo, de la ${a.desde} a la ${a.hasta}.${detail}`);
    // se relee: si el gancho del cierre escribió otro intento mientras tanto, ése no se pisa (y se avisará solo)
    const now = read();
    if (!now || now.intento !== a.intento || now.estado !== 'terminado' || now.salida !== 0) return;
    const tmpFile = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmpFile, JSON.stringify({ ...now, avisado: new Date().toISOString() }, null, 2) + '\n');
      fs.renameSync(tmpFile, file);
    } catch (_) { try { fs.rmSync(tmpFile, { force: true }); } catch (__) { /* queda el temporal */ } }
  } catch (_) { /* nunca frena el arranque */ }
}
if (!DE_FONDO) autoUpgradeNotice();

if (process.env.TYCON_ENGRAM_DRIFT === '0') process.exit(0);

// engram: con la integración apagada (sin perfil del equipo ni llave) no hay memoria que revisar —
// se dice en UNA línea y sale 0, nunca «0 repos» en verde. El instalador no registra este hook apagada; esto cubre la
// corrida a mano y la máquina que lo tiene registrado. Configuración ROTA: el aviso en cada arranque, sin revisar
// Sin la lib al lado (hook copiado a un arnés de mentira): con la integración prendida — fail-open.
try {
  const cfg = require(path.join(__dirname, '..', 'lib', 'tycon-config.js'));
  if (typeof cfg.integracionParaHook === 'function') {
    const e = cfg.integracionParaHook('engram', { interruptor: 'TYCON_ENGRAM_DRIFT' });   // =1 manda sobre la llave apagada
    if (!e.ok) { if (!DE_FONDO) console.log(e.aviso); process.exit(0); }
    if (!e.prendida) { if (!DE_FONDO) console.log(`${e.apagada} — la revisión diaria de la memoria no corre`); process.exit(0); }
  }
} catch (e) {
  // sin la lib al lado: como hoy. Otro error del lector se dice y se sigue (un hook no frena ni calla).
  if (!(e && e.code === 'MODULE_NOT_FOUND')) console.log(`engram-drift-notice: el lector de configuración falló (${e && e.message}) — sigo como si engram estuviera prendida`);
}

const FORCE = process.argv.includes('--force');
const STAMP = path.join(stateDirOf(os.homedir()), 'engram-drift-last-run');
const CADA_MS = 24 * 60 * 60 * 1000;

function vencido() {
  if (FORCE) return true;
  try {
    const t = Date.parse(fs.readFileSync(STAMP, 'utf8').trim());
    // Un stamp ilegible cuenta como vencido: preferimos un chequeo de más a un silencio que no
    // sabemos si es verde o una fecha rota.
    return isNaN(t) || (Date.now() - t) > CADA_MS;
  } catch { return true; }
}

function sellar() {
  try {
    fs.mkdirSync(path.dirname(STAMP), { recursive: true });
    fs.writeFileSync(STAMP, new Date().toISOString());
  } catch { /* no poder sellar no es motivo para no avisar */ }
}

/** La revisión: `{ salida, sinVerificar }`. `salida` es el texto del aviso ('' en verde); `sinVerificar`, si algo no corrió. */
function revisar() {
  let salida = '';
  const decir = (t) => { salida += `${t}\n`; };
  try {
  const audit = require(path.join(__dirname, '..', 'lib', 'harness-audit.js'));
  const problemas = [];
  // 🔴 Lo que NO se pudo verificar se rastrea aparte y BLOQUEA el sello del día.
  // Sin esto, un error de escaneo o una consulta rota saldrían por un catch,
  // el hook no diría nada, Y sellaría igual — con lo que la máquina quedaría 24 h sin chequear y
  // sin que nadie lo supiera. Un chequeo que no corrió no puede consumir su propia ventana.
  const sinVerificar = [];

  // 🔴 "No pude revisar" NO es "está todo bien". Tres de los cuatro chequeos consultan la base de
  // engram con `sqlite3`, y sin ese binario devuelven null — que el hook se tragaría en
  // silencio. O sea: en una máquina sin sqlite3 (Windows sin instalarlo, por ejemplo) TODO esto
  // quedaría inerte y nadie se enteraría. Es exactamente el modo de falla que este hook existe para
  // cazar, adentro del hook. Se detecta una vez y se dice, con cómo resolverlo.
  // Si NO hay base de engram, no hay nada que verificar: los chequeos que la leen se saltean sin
  // ruido. Distinto de "la base está y no se pudo leer", que sí es no saber.
  const HAY_BASE = fs.existsSync(path.join(os.homedir(), '.engram', 'engram.db'));

  const haySqlite = (() => {
    try { require('child_process').execFileSync(process.env.TYCON_SQLITE_BIN || 'sqlite3', ['-version'], { windowsHide: true, stdio: 'ignore' }); return true; }
    catch { return false; }
  })();
  if (!haySqlite && HAY_BASE) {
    problemas.push(
      'No puedo revisar el estado de la memoria en esta máquina: falta `sqlite3`.\n' +
      '     Quedan SIN correr 2 de los 4 chequeos: memoria partida en varios nombres, y memoria que\n' +
      '     nunca se exportó. Eso NO es lo mismo que estar bien: es no saber. Los otros dos —repos\n' +
      '     sin nombre declarado, y chunks fuera del índice— SÍ corrieron: sólo miran archivos.\n' +
      '     🔴 Tener engram no alcanza: engram lleva su propio SQLite compilado adentro\n' +
      '     (modernc.org/sqlite), así que NO instala el comando `sqlite3`. En macOS/Linux viene con\n' +
      '     el sistema; en Windows hay que instalarlo aparte: `winget install SQLite.SQLite`.');
  }

  // 1. Repos sin el nombre fijado — la CAUSA. Barato, no toca la DB.
  const escaneo = audit.scanEngramRepos();
  // 🔴 El arreglo se imprime con RUTA ABSOLUTA y por repo. Una ruta relativa como
  // `node scripts/…/engram-rescue-unexported.js --reindex --apply` sólo existe si estás parado
  // en el clon del arnés: desde cualquier otra carpeta —que es donde estás cuando leés este aviso
  // al abrir una sesión— el comando no corre. Y sin `--repo` tocaría todos los repos, no el que
  // está roto. `__dirname` lo resuelve para cualquier clon, en cualquier máquina.
  // En índice local el arreglo es rehacer el índice: lo decide `comandoDeArreglo`.
  const arregloDe = (r) => require(path.join(__dirname, '..', 'lib', 'manifest-engram.js'))
    .comandoDeArreglo(r.dir || path.join(escaneo.root, r.repo));   // con varias carpetas de repos, la del propio repo
  const { unpinned } = escaneo;
  // 🔴 SIN RAÍZ DE REPOS: el arnés no sabe dónde están los repos de esta máquina. Eso deja sin correr los
  // chequeos que miran repos —y el de la memoria nunca exportada devuelve null por eso, que este aviso leería como «¿base
  // corrupta?» con la base sana. Se dice UNA vez, con el motivo y cómo declararla, y los chequeos que la necesitan no corren.
  const sinRaiz = !escaneo.root;
  if (sinRaiz) {
    let motivo = '';
    try { const rr = require(path.join(__dirname, '..', 'lib', 'repos-root.js')); motivo = rr.describir(rr.resolveReposRoot()); } catch (_) { motivo = 'sin raíz de repos'; }
    sinVerificar.push(`no sé dónde están tus repos, así que no pude revisar su memoria (repos sin nombre fijado, memoria partida, chunks fuera del índice ni memoria sin exportar) — ${motivo}. No es la base de engram: es que falta saber dónde mirar`);
  } else if (escaneo.error) sinVerificar.push(`no se pudieron escanear los repos — ${escaneo.error}`);
  if (unpinned.length) {
    problemas.push(
      `${unpinned.length} repo(s) con memoria pero SIN nombre de proyecto fijado: ${unpinned.map((r) => r.repo).join(', ')}.\n` +
      '     Sin eso engram lo adivina desde el nombre de la carpeta y la memoria se parte sola, sin dar error.\n' +
      '     Arreglo: crear <repo>/.engram/config.json con {"project_name": "<el nombre>"} y commitearlo.');
  }

  // 2. Memoria ya partida — el SÍNTOMA. Acá el hook NO se limita a avisar: lo que es inequívoco lo
  //    UNE SOLO. El nombre canónico ya viaja por git (`.engram/config.json`), pero el arreglo de la
  //    base LOCAL no viaja: cada máquina importó los chunks viejos con el nombre viejo y el import
  //    dedupea por sync_id, así que sin esto cada dev tendría que entender el problema y correr la
  //    unificación a mano.
  //
  //    Se une SÓLO lo que no puede estar bien de otra manera — tres guardas por datos, probadas en
  //    `scripts/tests/engram-autoheal.test.js`. Lo ambiguo se reporta con el motivo. La guarda que
  //    más importa: si la carpeta de un producto guarda observaciones de OTRO, un automatismo ingenuo
  //    se las lleva adentro sin vuelta atrás.
  try {
    if (sinRaiz) throw Object.assign(new Error('sin raíz de repos'), { sinRaiz: true });
    if (!haySqlite || !HAY_BASE) throw new Error('sin sqlite3 o sin base');
    const heal = require(path.join(__dirname, '..', 'lib', 'engram-autoheal.js'));
    const { plan, motivo, sinBase } = heal.planificar();
    if (motivo && !sinBase) sinVerificar.push(`no se pudo planificar la unificación — ${motivo}`);
    const conAuto = plan.filter((r) => r.auto.length);
    const conHumano = plan.filter((r) => r.humano.length);

    // 🔴 EL APPLY AUTOMÁTICO ESTÁ APAGADO. Se avisa y se da el comando; NO se ejecuta solo.
    //
    // Por qué está apagado, en orden de gravedad:
    //  · La COMPROBACIÓN POSTERIOR no comprueba lo que dice. Exige que el cajón de origen
    //    quede en cero y que ningún otro DISMINUYA. Un BORRADO deja el origen en cero, así
    //    que pasa como éxito. Un destino EQUIVOCADO hace que ese cajón AUMENTE, y sólo se
    //    miran disminuciones: también pasa. Y nunca se verifica que el pin correcto
    //    haya recibido nada. O sea: la red con la que se justificaría automatizar algo
    //    irreversible no atrapa ni el borrado ni el destino errado.
    //  · CARRERA en la selección. El motor es `engram projects consolidate`, una interfaz
    //    NUMERADA para humanos: el script lee la lista con `--dry-run` y responde el número en
    //    OTRA invocación. Si la oferta cambia en el medio —dos sesiones abiertas a la vez, por
    //    ejemplo— el mismo número significa otro proyecto. Un candado y comparar la lista entera
    //    REDUCEN el riesgo; no lo eliminan. El arreglo de fondo es que engram exponga una unión
    //    no interactiva por nombre: es un pedido upstream, no algo parchable desde acá.
    //  · Las guardas se apoyan en la lista de repos con pin, así que un repo no clonado, borrado
    //    o con su config corrupta deja de proteger a su proyecto.
    //
    // El resto (detectar, avisar, el rescate manual) queda intacto: no muta nada solo.
    // Reactivar exige, como mínimo: verificación por IDENTIDAD de observaciones —no por
    // conteos— y una operación de unión no interactiva del lado de engram.
    if (conAuto.length) {
      problemas.push(
        'Memoria partida que se puede unificar sin ambigüedad — hay que correrlo A MANO:\n' +
        conAuto.flatMap((r) => r.auto.map((a) =>
          `       · en ${r.repo}: '${a.nombre}' (${a.obs} obs) → '${r.pin}'`)).join('\n') + '\n' +
        `     Revisá y aplicá:  ${harnessCommand('scripts/lib/engram-autoheal.js')}\n` +
        '     (sin --apply muestra el plan · con --apply lo ejecuta)\n' +
        '     🔴 El apply automático está APAGADO a propósito: su verificación posterior no\n' +
        '     detectaba un borrado ni un destino equivocado, y el motor tiene una carrera.\n' +
        '     Detalle en el comentario de este archivo.');
    }

    if (conHumano.length) {
      problemas.push(
        'Memoria partida que NO se toca sola, porque no es inequívoca:\n' +
        conHumano.flatMap((r) => r.humano.map((h) =>
          `       · en ${r.repo}: '${h.nombre}' (${h.obs} obs) — ${h.motivo}`)).join('\n') + '\n' +
        '     Si son del mismo producto, unilos vos:\n' +
        conHumano.map((r) => `       cd ${r.dir} && engram projects consolidate --dry-run`).join('\n') + '\n' +
        '     Elegí por número SÓLO los que correspondan. NUNCA `all`: su emparejador ofrece proyectos ajenos.');
    }
  } catch (e) {
    if (e && e.sinRaiz) { /* dicho arriba, una vez */ } else if (haySqlite && HAY_BASE) sinVerificar.push(`falló el chequeo de memoria partida: ${String(e && e.message || e).slice(0, 120)}`);
    // Sin el autoheal (clon viejo), se cae al aviso de siempre: mejor avisar que callar.
    const partida = haySqlite && !sinRaiz ? audit.engramDirsWithMultipleProjects() : null;
    if (partida && partida.length) {
      problemas.push(
        `${partida.length} directorio(s) con memoria repartida en varios nombres: ` +
        partida.map((d) => path.basename(d.dir)).join(', ') + '\n' +
        '     Unificar: fijar el nombre en .engram/config.json y después `engram projects consolidate`,\n' +
        '     con selección EXPLÍCITA por número — NUNCA `--all`.');
    }
  }

  // 3. Chunks fuera del índice: commiteados y de todos modos ilegibles para el equipo. Es el
  //    eslabón entre el archivo y el índice, y no lo cubre ninguno de los otros tres.
  try {
    const desind = sinRaiz ? null : audit.engramChunksSinIndexar();   // no necesita sqlite3: sólo archivos
    if (desind && desind.length) {
      const totSin = desind.reduce((a, r) => a + (r.sinIndexar || []).length, 0);
      problemas.push(
        `${totSin} chunk(s) de memoria están en el repo pero NO en su índice — commiteados y aun así ilegibles para el equipo:\n` +
        desind.map((r) => `       · ${r.repo}: ${(r.sinIndexar || []).join(', ') || '(entradas sin archivo)'}`).join('\n') + '\n' +
        '     `engram sync --import` usa el índice para saber qué levantar: un chunk sin entrada se ve\n' +
        '     igual que un archivo que no existe. Arreglo, por repo:\n' +
        desind.map((r) => `       ${arregloDe(r)}`).join('\n'));
    }
  } catch (e) { sinVerificar.push(`falló el chequeo de chunks fuera del índice: ${String(e && e.message || e).slice(0, 120)}`); }

  // 4. Memoria que nunca viajó — la más cara: no se recupera.
  const varadas = (haySqlite && HAY_BASE && !sinRaiz) ? audit.engramUnexportedByRepo() : null;
  if (haySqlite && HAY_BASE && !sinRaiz && varadas === null) sinVerificar.push('no se pudo leer la base de engram para ver qué memoria nunca se exportó (¿base corrupta, permisos, sqlite3 roto?)');
  if (varadas && varadas.length) {
    const total = varadas.reduce((a, r) => a + r.varadas, 0);
    problemas.push(
      `${total} observación(es) existen SÓLO en esta máquina — nunca se exportaron a .engram/chunks:\n` +
      varadas.map((r) => `       · ${r.repo} (${r.project}): ${r.varadas} de ${r.total}`).join('\n') + '\n' +
      '     Si se pierde el disco, se pierden. Nadie más del equipo las tiene.\n' +
      '     Arreglo por repo: `engram sync --project <nombre>` y commitear .engram/');
  }

  if (sinVerificar.length) {
    problemas.push(
      'Hay chequeos que NO pudieron correr — esto NO es "está todo bien", es "no sé":\n' +
      sinVerificar.map((x) => `       · ${x}`).join('\n') + '\n' +
      '     Por eso NO se sella el día: se vuelve a intentar, como mucho una vez por hora.');
  }

  // Sólo se sella si se pudo verificar todo (lo hace quien la llama). Si algo quedó sin correr, el día no se
  // consume: volver a intentar mañana sería tarde, y peor: parecería verde.
  if (problemas.length) {
    decir('🧠 memoria de engram — revisión diaria:');
    problemas.forEach((p, i) => decir(`  ${i + 1}. ${p}`));
    decir(`  Detalle y score: ${harnessCommand('scripts/lib/harness-audit.js')} --verbose`);
    decir('  Silenciar: TYCON_ENGRAM_DRIFT=0');
  }
  return { salida, sinVerificar: sinVerificar.length > 0 };
  } catch (e) {
  // Fail-open absoluto — ver cabecera. Con UNA excepción que se dice: la configuración del
  // arnés rota (~/.tycon/config.json o el perfil) no se lee como «todo bien» ni como «sin repos»: se avisa en
  // CADA arranque, sin sello, y esta revisión no corre. Nunca sale ≠ 0 por esto.
  if (e && e.name === 'ConfigError') {
    try { decir(require(path.join(__dirname, '..', 'lib', 'tycon-config.js')).avisoParaHook(e.errores)); }
    catch { decir(String(e.message || e)); }
    decir('  (la revisión diaria de la memoria no corrió por eso)');
  } else if (!(e && e.code === 'MODULE_NOT_FOUND')) {
    // otro error tampoco es «todo bien»: se dice, para que la foto no lo guarde como un silencio. Una pieza que falta
    // es el gancho suelto (el banco lo copia sin scripts/lib/): ahí calla, como siempre
    decir(`🧠 memoria de engram: la revisión diaria falló (${String((e && e.message) || e).split('\n')[0].slice(0, 160)}); se reintenta dentro de una hora.`);
  }
  // un error no sella
  return { salida, sinVerificar: true };
  }
}

// ── El arranque no espera la revisión (T-2068) ──────────────────────────────────────────────────────────────────
// La pieza de la foto vive en scripts/lib/; sin ella al lado (el gancho suelto), la revisión corre en línea como antes.
const SNAP = (() => { const lib = path.join(__dirname, '..', 'lib', 'deferred-notice.js'); return fs.existsSync(lib) ? require(lib).snapshot : null; })();
const NOMBRE = 'engram-drift-notice';
// sin verificar, o con una vuelta lanzada que no entregó, se reintenta como mucho una vez por hora
const REINTENTO_MS = 60 * 60 * 1000;
// la revisión tarda de segundos a un minuto: un candado de más de 10 minutos es de una vuelta que murió, y una vuelta
// lanzada hace más de 10 minutos que no dejó su foto no entregó
const CANDADO_VENCE_MS = 10 * 60 * 1000;
const SIN_ENTREGAR_MS = 10 * 60 * 1000;

const fechaDe = (ms) => { const d = new Date(ms); const dos = (n) => String(n).padStart(2, '0'); return `${dos(d.getDate())}/${dos(d.getMonth() + 1)} ${dos(d.getHours())}:${dos(d.getMinutes())}`; };

/** En línea: la revisión, el sello si verificó todo, y su aviso. Con --force o sin la pieza de la foto. */
function enLinea() {
  const r = revisar();
  if (!r.sinVerificar) sellar();
  if (r.salida) process.stdout.write(r.salida);
  // con la pieza, la foto queda al día: un «no sé» viejo no se repite después de un --force que verificó todo
  if (SNAP) SNAP.guardarFoto(path.dirname(STAMP), NOMBRE, { salida: r.salida, sinVerificar: r.sinVerificar, dicha: true });
}

/** La vuelta de fondo: una a la vez; deja la foto (y el sello, si verificó todo). Nunca escribe en la consola. */
function deFondo() {
  const stateDir = path.dirname(STAMP);
  if (!SNAP.tomarCandado(stateDir, NOMBRE, CANDADO_VENCE_MS)) return;
  try {
    const r = revisar();
    if (SNAP.guardarFoto(stateDir, NOMBRE, { salida: r.salida, sinVerificar: r.sinVerificar, dicha: false }) && !r.sinVerificar) sellar();
  } finally { SNAP.soltarCandado(stateDir, NOMBRE); }
}

/** El arranque: dice la foto que corresponde y, si toca, lanza la revisión de fondo. No la espera. */
function arranque() {
  const stateDir = path.dirname(STAMP);
  const ahora = Date.now();
  const foto = SNAP.leerFoto(stateDir, NOMBRE);
  const salida = foto && typeof foto.salida === 'string' ? foto.salida : '';
  // lo no verificado, en cada arranque; los problemas de una revisión completa, una vez
  if (salida && (foto.sinVerificar || !foto.dicha)) {
    process.stdout.write(`ℹ️ memoria de engram: lo de abajo es lo que vio la revisión del ${fechaDe(foto.ts)}; la revisión corre de fondo y lo nuevo sale en un arranque siguiente.\n${salida}`);
    // se marca dicha sólo la foto que se dijo: si una vuelta de fondo dejó otra en el medio, ésa no se pisa
    const ahoraEnDisco = SNAP.leerFoto(stateDir, NOMBRE);
    if (!foto.sinVerificar && ahoraEnDisco && ahoraEnDisco.ts === foto.ts) SNAP.guardarFoto(stateDir, NOMBRE, { ...foto, dicha: true });
  }
  // toca: venció el día, y lo que no verificó o no entregó se reintenta como mucho una vez por hora
  const intento = SNAP.ultimoIntento(stateDir, NOMBRE);
  const sinEntregar = intento !== null && intento > (foto ? foto.ts : 0);
  // una vuelta lanzada que no dejó su foto no se calla: la revisión no está corriendo, aunque nada lo diga
  if (sinEntregar && ahora - intento > SIN_ENTREGAR_MS) {
    process.stdout.write(`⚠ memoria de engram: la revisión diaria que se lanzó de fondo el ${fechaDe(intento)} no terminó; se reintenta como mucho una vez por hora (en línea, con --force del gancho scripts/hooks/engram-drift-notice.js).\n`);
  }
  const toca = vencido()
    && (!foto || !foto.sinVerificar || ahora - foto.ts >= REINTENTO_MS || foto.ts > ahora)
    && (!sinEntregar || ahora - intento >= REINTENTO_MS || intento > ahora);
  if (toca) SNAP.lanzarDeFondo(stateDir, NOMBRE, __filename);
}

try {
  if (DE_FONDO) { if (SNAP) deFondo(); }
  else if (FORCE || !SNAP) { if (vencido()) enLinea(); }
  else arranque();
} catch (_) { /* nunca rompe el arranque */ }
process.exit(0);
