'use strict';
/**
 * periodic-exam-mac.test.js — los casos del examen periódico que instalan la tarea programada de la Mac (launchd) o le
 * preguntan su PATH al shell de inicio. El resto del examen lo prueba periodic-exam.test.js.
 *
 * Corre en Mac y Linux, con un `launchctl` falso. En Windows no hay launchd ni shell de inicio: la suite entera está
 * declarada en NOT_ON_WINDOWS (scripts/ci/windows-pr.js), y lo que el examen contesta ahí lo mide T47b de
 * periodic-exam.test.js.
 *
 * 🔴 Ningún caso gasta una llamada al modelo ni toca la tarea real: cada banco trae su HOME, su runner y su `launchctl`.
 */
// casa-de-prueba: qué hace el examen según la HOME que recibe es lo que los casos prueban; la del banco es de juguete.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  TCG, EXAMEN, SIN_MAPA, viejoD2, haceDias, limpiar, ejecutable, revisarEjecutables, banco, escribir,
  PATH_DE_LAUNCHD, copiarNode, binDeNode, correrComoLaunchd, instalarEn, maquinaConClonDeMantenimiento, ambienteDeLaMaquina,
  herramientasEn, shellDeInicio, rutaDeLaAnotacion, leerAnotacion,
} = require('./lib/exam-lab.js');

test.after(limpiar);

// ── El disparador: se instala, se reinstala igual y se retira ───────────────────────────────────────────────

test('T25b en la máquina designada el disparador queda instalado, con sus días', () => {
  const b = banco();
  const mini = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(mini.r.status, 0);
  assert.ok(fs.existsSync(mini.plist), 'en el mini sí');
  const xml = fs.readFileSync(mini.plist, 'utf8');
  assert.match(xml, /<key>Weekday<\/key><integer>2<\/integer>/, 'martes');
  assert.match(xml, /<key>Weekday<\/key><integer>5<\/integer>/, 'viernes');
  assert.match(xml, /periodic-exam\.js/);
});

test('T33 el_disparador_se_retira_de_la_maquina_que_dejo_de_serlo', () => {
  const b = banco();
  const mini = instalarEn(b, 'Devas-Mac-mini');
  assert.ok(fs.existsSync(mini.plist));
  // Mañana se designa otra máquina: ésta tiene que dejar de correr sola.
  const ex = instalarEn(b, 'equipo-deva');
  assert.ok(!fs.existsSync(ex.plist), 'un disparador huérfano seguiría gastando la cuota del dev');
  assert.match(fs.readFileSync(path.join(b.raiz, 'launchctl.log'), 'utf8'), /bootout/);
});

test('T34 instalar_el_disparador_es_idempotente', () => {
  const b = banco();
  const a = instalarEn(b, 'Devas-Mac-mini');
  const antes = fs.statSync(a.plist).mtimeMs;
  const dos = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(fs.statSync(dos.plist).mtimeMs, antes, 'no toca el archivo si el contenido es el mismo');
  assert.ok(!/programado/.test(dos.r.stdout), 'y no anuncia un cambio que no hubo');
});

test('T34b el_log_de_launchd_pasa_al_nombre_nuevo_al_reescribir_el_plist (story 8.9, D2)', { skip: SIN_MAPA }, () => {
  const b = banco();
  const st = path.join(b.casa, '.claude', '.tycon-pipeline');
  const viejo = path.join(st, viejoD2('periodic-exam.log'));
  const nuevo = path.join(st, 'periodic-exam.log');
  fs.writeFileSync(viejo, 'ejecución del martes: el motivo de la última falla\n');
  const mini = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(mini.r.status, 0, `${mini.r.stdout}\n${mini.r.stderr}`);
  const xml = fs.readFileSync(mini.plist, 'utf8');
  assert.ok(xml.includes(`<key>StandardOutPath</key><string>${nuevo}</string>`), 'la salida va al log con nombre nuevo');
  assert.ok(xml.includes(`<key>StandardErrorPath</key><string>${nuevo}</string>`), 'y los errores también');
  assert.ok(!xml.includes(path.basename(viejo)), 'el plist ya no nombra el log viejo');
  // 🔴 launchd abre el log por su cuenta: si la copia no pasa antes de cargar la tarea, el log nuevo nace vacío y
  //    la historia de las corridas anteriores queda en un archivo que nadie mira.
  assert.strictEqual(fs.readFileSync(nuevo, 'utf8'), 'ejecución del martes: el motivo de la última falla\n',
    'la historia del log viejo pasa al nuevo');
  assert.ok(fs.existsSync(viejo), 'el viejo queda intacto hasta el retiro');

  // Sin plist que reescribir no hay nada que preparar: la reinstalación idéntica no toca el log.
  fs.rmSync(nuevo);
  const dos = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(dos.r.status, 0);
  assert.ok(!fs.existsSync(nuevo), 'idempotente: sin cambio en el plist no se copia nada');
});

test('T47 --install-task se NIEGA (y sale ≠ 0) si no alcanza a las herramientas', () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const r = correrComoLaunchd(b, nodeFalso, ['--install-task'], {
    TYCON_EXAM_LAUNCHAGENTS: agentes,
    TYCON_EXAM_REAL_HOME: b.casa,
    LAUNCHCTL_BIN: '/usr/bin/true',
  });

  assert.notStrictEqual(r.status, 0, 'negarse a instalar tiene que salir ≠ 0');
  assert.ok(!fs.existsSync(path.join(agentes, 'ar.com.tycon.examen-periodico.plist')),
    'no puede quedar escrito un disparador que no puede trabajar');
  assert.match(`${r.stderr}${r.stdout}`, /NO instalo el disparador/);
  assert.match(`${r.stderr}${r.stdout}`, /claude/);
});

test('T48 …y SÍ instala cuando las alcanza: el freno no es "no instalar nunca"', () => {
  const b = banco();
  const nodeFalso = binDeNode(b);
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const r = correrComoLaunchd(b, nodeFalso, ['--install-task'], {
    TYCON_EXAM_LAUNCHAGENTS: agentes,
    TYCON_EXAM_REAL_HOME: b.casa,
    LAUNCHCTL_BIN: '/usr/bin/true',
  });

  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const plist = fs.readFileSync(path.join(agentes, 'ar.com.tycon.examen-periodico.plist'), 'utf8');
  assert.match(plist, /StartCalendarInterval/);
  // 🔴 El plist NO puede depender de una variable de entorno: la ruta se deduce en cada corrida.
  assert.ok(!/EnvironmentVariables/.test(plist),
    'el disparador no lleva PATH: se reescribiría en cada arranque de sesión y volvería a depender del entorno');
});

// ── La HOME: con la del usuario se instala; con otra, no se toca launchd (T24 de periodic-exam.test.js) ─────

test('T24 (8.4) control — con esa misma HOME declarada como la del usuario, --install-task instala y registra la tarea', () => {
  const b = banco();
  const { r, plist } = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.ok(fs.existsSync(plist), 'con la HOME real, instala');
  assert.match(fs.readFileSync(path.join(b.raiz, 'launchctl.log'), 'utf8'), /bootstrap/, 'y registra la tarea');
});

test('T32 (8.4) ExamenPeriodico_HomeConOtraCaja_EsLaMisma — la misma carpeta escrita con otra caja es la misma HOME', (t) => {
  const b = banco();
  const otraCaja = path.join(path.dirname(b.casa), path.basename(b.casa).toUpperCase());
  if (!fs.existsSync(otraCaja)) {
    t.skip('ℹ NO MEDIDO: este disco distingue mayúsculas — la misma HOME no se puede escribir con otra caja');
    return;
  }
  const nodeFalso = binDeNode(b);
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const plist = path.join(agentes, 'ar.com.tycon.examen-periodico.plist');
  const bitacora = path.join(b.raiz, 'launchctl.log');
  const launchctlFalso = path.join(b.raiz, 'launchctl-falso.sh');
  ejecutable(launchctlFalso, '#!/bin/sh\necho "$@" >> "$LAUNCHCTL_LOG"\nexit 0\n');
  const r = spawnSync(nodeFalso, [EXAMEN, '--install-task'], {
    encoding: 'utf8',
    env: {
      PATH: PATH_DE_LAUNCHD, HOME: otraCaja, TYCON_EXAM_REAL_HOME: b.casa,
      TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner, TYCON_EXAM_REPO: b.repo,
      TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes,
      LAUNCHCTL_BIN: launchctlFalso, LAUNCHCTL_LOG: bitacora,
    },
  });
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /no es la del usuario/, 'la HOME escrita con otra caja no es «ajena»');
  assert.ok(fs.existsSync(plist), 'instala el disparador');
  assert.match(fs.readFileSync(bitacora, 'utf8'), /bootstrap/, 'y registra la tarea');
});

// ── Los días y el clon de mantenimiento ─────────────────────────────────────────────────────────────────────

// La negativa sale por la salida normal, no sólo por la de error: el instalador llama
// al guion con esa salida tapada, y en la máquina designada nadie se enteraría. Además un valor que no es lista no escribe el
// disparador con los días de siempre antes de caerse. 🔴 Falla si la salida normal viene vacía, o si con "monday" queda plist.
test('T72 exam_refusal_visible al instalar: con un día que no existe, o un valor que no es lista, se niega por la salida normal y no deja disparador', () => {
  for (const scheduled_days of [['tuesday', 'friyay'], 'monday']) {
    for (const extra of [[], ['--check']]) {
      const b = banco({ config: { scheduled_days } });
      const { r, plist } = instalarEn(b, 'Devas-Mac-mini', extra);
      const caso = `${JSON.stringify(scheduled_days)} ${extra.join(' ')}`;
      assert.strictEqual(r.status, 2, `${caso}: se niega (${r.stderr})`);
      assert.ok(!fs.existsSync(plist), `${caso}: no escribe el disparador`);
      assert.match(r.stdout || '', /NO instalo el disparador del examen/, `${caso}: lo dice por la salida normal — «${r.stdout}»`);
    }
  }
});

test('T72 exam_unknown_day_refused: con un día que no existe --install-task se niega (sale 2), lo nombra y no deja disparador; con --install-task --check, lo mismo', () => {
  const b = banco({ config: { scheduled_days: ['tuesday', 'friyay'] } });
  const { r, plist } = instalarEn(b, 'Devas-Mac-mini');
  assert.strictEqual(r.status, 2, 'un disparador que correría menos días de los que dice la configuración no se instala');
  assert.ok(!fs.existsSync(plist), 'no quedó disparador');
  const salida = `${r.stdout || ''}${r.stderr || ''}`;
  assert.match(salida, /friyay/, 'dice cuál es el día que no conoce');
  assert.match(salida, /monday.*sunday|sunday.*saturday/, 'y cuáles valen');
  // `--check` sólo vale junto a `--install-task` (solo, el guion decide si le toca y corre): con el día desconocido
  // tampoco lo pasa por alto. Corrido de verdad, en otra HOME de laboratorio: lo nombra, sale 2 y no escribe nada.
  const b2 = banco({ config: { scheduled_days: ['tuesday', 'friyay'] } });
  const chk = instalarEn(b2, 'Devas-Mac-mini', ['--check']);
  assert.strictEqual(chk.r.status, 2, `--install-task --check con un día que no existe sale 2 (${chk.r.stderr})`);
  assert.match(`${chk.r.stdout || ''}${chk.r.stderr || ''}`, /friyay/, 'y nombra el día');
  assert.ok(!fs.existsSync(chk.plist), '--check no escribe el disparador');
  const logCheck = path.join(b2.raiz, 'launchctl.log');
  assert.ok(!fs.existsSync(logCheck) || !fs.readFileSync(logCheck, 'utf8').trim(), '--check no llama a launchctl');
  // controles: con días que existen se instala; y `--install-task --check` sobre lo instalado sale 0 sin decir nada
  const b3 = banco();
  const ok = instalarEn(b3, 'Devas-Mac-mini');
  assert.strictEqual(ok.r.status, 0, `control: con días que existen se instala (${ok.r.stderr})`);
  assert.ok(fs.existsSync(ok.plist), 'control: quedó el disparador');
  const alDia = instalarEn(b3, 'Devas-Mac-mini', ['--check']);
  assert.strictEqual(alDia.r.status, 0, `control: --install-task --check con el disparador al día sale 0 (${alDia.r.stderr})`);
  assert.doesNotMatch(`${alDia.r.stdout || ''}`, /falta \(o cambió\)/, 'y no dice que falte');
});

test('T74 exam_task_installed_from_maintainers_clone: en la versión bajada, --install-task programa el examen desde el árbol instalado', () => {
  const b = maquinaConClonDeMantenimiento();
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const launchctlFalso = path.join(b.raiz, 'launchctl-falso.sh');
  ejecutable(launchctlFalso, '#!/bin/sh\necho "$@" >> "$LAUNCHCTL_LOG"\nexit 0\n');
  const nodeFalso = binDeNode(b);
  const r = spawnSync(nodeFalso, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--install-task'], {
    encoding: 'utf8',
    env: ambienteDeLaMaquina(b, {
      PATH: PATH_DE_LAUNCHD, TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes,
      TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: launchctlFalso, LAUNCHCTL_LOG: path.join(b.raiz, 'launchctl.log'),
    }),
  });
  assert.strictEqual(r.status, 0, `${r.stdout}${r.stderr}`);
  const plist = path.join(agentes, 'ar.com.tycon.examen-periodico.plist');
  assert.ok(fs.existsSync(plist), `quedó el disparador — «${r.stdout}»`);
  assert.ok(fs.readFileSync(plist, 'utf8').includes(path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js')),
    'y corre el código del árbol instalado');
  // control: la misma máquina sin el clon de mantenimiento declarado no programa nada (la copia pública no designa)
  fs.rmSync(path.join(b.casa, '.tycon', 'config.json'));
  fs.rmSync(plist);
  const sin = spawnSync(nodeFalso, [path.join(b.arbol, 'scripts', 'controls-bench', 'periodic-exam.js'), '--install-task'], {
    encoding: 'utf8',
    env: ambienteDeLaMaquina(b, {
      PATH: PATH_DE_LAUNCHD, TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes,
      TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: launchctlFalso, LAUNCHCTL_LOG: path.join(b.raiz, 'launchctl.log'),
    }),
  });
  assert.strictEqual(sin.status, 0, sin.stderr);
  assert.ok(!fs.existsSync(plist), 'control: sin clon declarado, la copia pública no programa el examen');
});

// ── T24: el disparador del examen con el Node propio del arnés ──────────────────────────────────────────
test('T24 Examen_NodeDelArnes_PlistConCurrentYHerramientas @story-8.39 @ac-9', () => {
  const b = banco();
  // las herramientas del dev, en OTRA carpeta del PATH de quien instala, con su node al lado (codex es
  // `#!/usr/bin/env node`): copias, nunca un enlace al node real
  const delDev = path.join(b.raiz, 'npm-global', 'bin');
  fs.mkdirSync(delDev, { recursive: true });
  copiarNode(process.execPath, path.join(delDev, 'node'));
  ejecutable(path.join(delDev, 'claude'), '#!/bin/sh\necho ok\nexit 0\n');
  ejecutable(path.join(delDev, 'codex'), '#!/usr/bin/env node\nconsole.log("ok");\n');
  // el Node del arnés: una COPIA del node real en versions/<v>/bin/node y el enlace current
  const nodo = (v) => {
    const d = path.join(b.casa, '.tycon', 'node', 'versions', v, 'bin');
    fs.mkdirSync(d, { recursive: true });
    if (!fs.existsSync(path.join(d, 'node'))) copiarNode(process.execPath, path.join(d, 'node'));
    const cur = path.join(b.casa, '.tycon', 'node', 'current');
    try { fs.unlinkSync(cur); } catch (_) { /* no había */ }
    fs.symlinkSync(path.join('versions', v), cur, 'dir');
    return path.join(cur, 'bin', 'node');
  };
  const current = nodo('v24.21.0');
  const agentes = path.join(b.raiz, 'LaunchAgents');
  const instalar = (bin, extra = []) => spawnSync(bin, [EXAMEN, '--install-task', ...extra], { encoding: 'utf8', env: {
    PATH: `${delDev}:${PATH_DE_LAUNCHD}`, HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner, TYCON_EXAM_REPO: b.repo,
    TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes, TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: '/usr/bin/true',
  } });
  const plistFile = path.join(agentes, 'ar.com.tycon.examen-periodico.plist');
  const r = instalar(current);
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const plist = fs.readFileSync(plistFile, 'utf8');
  assert.ok(plist.includes(`<string>${current}</string>`), `el plist nombra current, no la carpeta numerada — ${plist}`);
  assert.ok(!plist.includes('versions/v24.21.0'), 'nunca la carpeta numerada');
  const anotado = JSON.parse(fs.readFileSync(path.join(b.casa, '.claude', '.tycon-pipeline', 'exam-tools.json'), 'utf8'));
  assert.strictEqual(anotado.claude, delDev, 'exam-tools.json anota la carpeta de claude');
  assert.strictEqual(anotado.codex, delDev, 'y la de codex');
  // bajo el PATH mínimo de launchd, con el Node del arnés: encuentra las dos por la carpeta anotada y codex corre con su node
  const probe = spawnSync(current, ['-e', `
    const R = require(${JSON.stringify(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'))});
    R.asegurarPathDeHerramientas();
    const c = R.rutaDeHerramienta('codex'), cl = R.rutaDeHerramienta('claude');
    const run = require('child_process').spawnSync(c, ['--version'], { encoding: 'utf8' });
    process.stdout.write(JSON.stringify({ c, cl, status: run.status, out: (run.stdout || '').trim() }));`], { encoding: 'utf8', env: { PATH: PATH_DE_LAUNCHD, HOME: b.casa } });
  const pj = JSON.parse(probe.stdout || '{}');
  assert.strictEqual(pj.c, path.join(delDev, 'codex'), `codex por la carpeta anotada — ${probe.stdout}${probe.stderr}`);
  assert.strictEqual(pj.cl, path.join(delDev, 'claude'));
  assert.deepStrictEqual([pj.status, pj.out], [0, 'ok'], 'codex corre bajo el PATH de launchd (encuentra el node de su carpeta)');
  // cambiar current de versión no cambia el plist
  const antes = fs.readFileSync(plistFile, 'utf8');
  nodo('v24.22.0');
  const chk = instalar(current, ['--check']);
  assert.strictEqual(chk.status, 0);
  assert.doesNotMatch(chk.stdout, /falta \(o cambió\)/, 'cambiar de versión no pide reinstalar el disparador');
  assert.strictEqual(fs.readFileSync(plistFile, 'utf8'), antes);
  // sin current: process.execPath, como hoy
  fs.unlinkSync(path.join(b.casa, '.tycon', 'node', 'current'));
  const viejo = path.join(delDev, 'node');
  const r2 = instalar(viejo);
  assert.strictEqual(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  const p2 = fs.readFileSync(plistFile, 'utf8');
  assert.ok([viejo, fs.realpathSync(viejo)].some((x) => p2.includes(`<string>${x}</string>`)), `sin el Node del arnés, el node que corre — ${p2}`);
});

// ── La anotación de las herramientas: se renueva al instalar, se revalida al lanzar, y un PATH pobre no la pisa ──

function instalarConPath(b, nodeBin, pathDeQuienInstala, extra = {}) {
  const agentes = path.join(b.raiz, 'LaunchAgents');
  return spawnSync(nodeBin, [EXAMEN, '--install-task'], { encoding: 'utf8', env: Object.assign({
    PATH: pathDeQuienInstala, HOME: b.casa, TYCON_EXAM_CONFIG: b.rutaCfg, TYCON_EXAM_RUNNER: b.rutaRunner, TYCON_EXAM_REPO: b.repo,
    TYCON_EXAM_MACHINE: 'Devas-Mac-mini', TYCON_EXAM_LAUNCHAGENTS: agentes, TYCON_EXAM_REAL_HOME: b.casa, LAUNCHCTL_BIN: '/usr/bin/true',
  }, extra) });
}

test('T1 StaleAnnotation_AsksLoginShellBeforeLaunch @ac-1: la carpeta anotada ya no tiene claude; el shell de inicio sí', () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const viejas = path.join(b.raiz, 'nvm-viejo', 'bin');
  fs.mkdirSync(viejas, { recursive: true });
  const buenas = herramientasEn(path.join(b.raiz, 'nvm-nuevo', 'bin'));
  escribir(rutaDeLaAnotacion(b), { claude: viejas, codex: viejas, at: haceDias(9) });
  const sh = shellDeInicio(b, `${buenas}:${PATH_DE_LAUNCHD}`);
  const r = correrComoLaunchd(b, nodeFalso, ['--force'], { SHELL: sh.shell });
  assert.ok(fs.existsSync(b.bitacora), `no llegó al runner:\n${r.stdout}\n${r.stderr}`);
  const a = leerAnotacion(b);
  assert.strictEqual(a.claude, buenas, 'anota la carpeta que resuelve el PATH del usuario');
  assert.strictEqual(a.codex, buenas);
  assert.strictEqual(sh.consultas(), 1, 'el shell de inicio se consulta una sola vez');
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /ruido del rc/, 'nada de la salida del shell va a la salida del examen');
});

test('T2 AnnotationRefreshedWithUnchangedTask @ac-1: con el disparador idéntico, la anotación se renueva igual', () => {
  const b = banco();
  const delDev = herramientasEn(path.join(b.raiz, 'npm-global', 'bin'));
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const r1 = instalarConPath(b, nodeFalso, `${delDev}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r1.status, 0, `${r1.stdout}\n${r1.stderr}`);
  const plist = path.join(b.raiz, 'LaunchAgents', 'ar.com.tycon.examen-periodico.plist');
  const antes = fs.readFileSync(plist, 'utf8');
  escribir(rutaDeLaAnotacion(b), { claude: '/no/existe', codex: '/no/existe', at: haceDias(9) });
  const r2 = instalarConPath(b, nodeFalso, `${delDev}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r2.status, 0, `${r2.stdout}\n${r2.stderr}`);
  assert.strictEqual(fs.readFileSync(plist, 'utf8'), antes, 'el disparador no cambió');
  assert.strictEqual(leerAnotacion(b).claude, delDev, 'y la anotación vieja se renovó');
  assert.strictEqual(leerAnotacion(b).codex, delDev);
});

test('T2b InstallRenewsEvenIfOldFolderStillExists @ac-1: con la carpeta vieja todavía en el disco, --install-task anota la nueva', () => {
  const b = banco();
  const viejas = herramientasEn(path.join(b.raiz, 'nvm-viejo', 'bin'), { engram: true });
  const nuevas = herramientasEn(path.join(b.raiz, 'nvm-nuevo', 'bin'), { engram: true });
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  escribir(rutaDeLaAnotacion(b), { claude: viejas, codex: viejas, engram: viejas, at: haceDias(9) });
  const r = instalarConPath(b, nodeFalso, `${nuevas}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  const a = leerAnotacion(b);
  for (const h of ['claude', 'codex', 'engram']) assert.strictEqual(a[h], nuevas, `${h}: anota la del PATH de quien instala, no la vieja que sigue existiendo`);
});

test('T3 PoorPathKeepsGoodAnnotation @ac-1: un PATH sin las herramientas no pisa la anotación buena', () => {
  const b = banco();
  const delDev = herramientasEn(path.join(b.raiz, 'npm-global', 'bin'));
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  assert.strictEqual(instalarConPath(b, nodeFalso, `${delDev}:${PATH_DE_LAUNCHD}`).status, 0);
  const r = instalarConPath(b, nodeFalso, PATH_DE_LAUNCHD);
  assert.strictEqual(r.status, 0, `con la anotación buena alcanza las herramientas:\n${r.stdout}\n${r.stderr}`);
  assert.strictEqual(leerAnotacion(b).claude, delDev, 'la anotación buena sigue');
  assert.strictEqual(leerAnotacion(b).codex, delDev);
});

test('T3c LoginShellFails_MotivoSaysWhy @ac-1: si el shell de inicio no devuelve su PATH, el motivo lo dice', () => {
  const b = banco();
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const viejas = path.join(b.raiz, 'nvm-viejo', 'bin');
  fs.mkdirSync(viejas, { recursive: true });
  escribir(rutaDeLaAnotacion(b), { claude: viejas, codex: viejas, at: haceDias(9) });
  correrComoLaunchd(b, nodeFalso, ['--force'], { SHELL: '/usr/bin/false' });
  const i = JSON.parse(fs.readFileSync(b.intento, 'utf8'));
  assert.strictEqual(i.estado, 'incompleto');
  assert.match(i.motivo, /claude no está en la carpeta anotada, y el shell de inicio no devolvió su PATH/);
  assert.doesNotMatch(i.motivo, /ni en el PATH del usuario/, 'no culpa al PATH del usuario sin haberlo mirado');
});

test('T4 EngramAnnotatedAndOnPath @ac-2: engram del PATH de quien instala, alcanzable con el PATH de launchd', () => {
  const b = banco();
  const delDev = herramientasEn(path.join(b.raiz, 'npm-global', 'bin'));
  const suyo = path.join(b.raiz, 'otra-carpeta', 'bin');
  fs.mkdirSync(suyo, { recursive: true });
  ejecutable(path.join(suyo, 'engram'), '#!/bin/sh\necho engram\nexit 0\n');
  const nodeFalso = binDeNode(b, { conHerramientas: false });
  const r = instalarConPath(b, nodeFalso, `${delDev}:${suyo}:${PATH_DE_LAUNCHD}`);
  assert.strictEqual(r.status, 0, `${r.stdout}\n${r.stderr}`);
  assert.strictEqual(leerAnotacion(b).engram, suyo, 'anota la carpeta de engram');
  const probe = spawnSync(nodeFalso, ['-e', `
    const R = require(${JSON.stringify(path.join(TCG, 'scripts', 'controls-bench', 'tools-path.js'))});
    R.asegurarPathDeHerramientas();
    const run = require('child_process').spawnSync('engram', [], { encoding: 'utf8' });
    process.stdout.write(JSON.stringify({ ruta: R.rutaDeHerramienta('engram'), out: (run.stdout || '').trim() }));`],
  { encoding: 'utf8', env: { PATH: PATH_DE_LAUNCHD, HOME: b.casa } });
  const pj = JSON.parse(probe.stdout || '{}');
  assert.strictEqual(pj.ruta, path.join(suyo, 'engram'), `${probe.stdout}${probe.stderr}`);
  assert.strictEqual(pj.out, 'engram', 'por nombre pelado también lo encuentra: el PATH del proceso lo trae');
});

// 🔴 Falla con: un caso que reescribe un ejecutable falso compartido, o le cambia los permisos. Corre al final de la suite.
test('T99 los ejecutables falsos compartidos de esta suite siguen como se escribieron', () => {
  revisarEjecutables();
});
