'use strict';
/**
 * coordination-writes.test.js — la sesión designada coordinadora no cambia archivos de los repos ni de la copia instalada
 * del arnés: el freno se lo niega por Edit, Write y la consola, y le dice que lo encargue a una sesión. Lo suyo (la
 * memoria, lo de fuera de los repos) pasa; las demás sesiones, y todas sin coordinadora, no notan nada. Todo con una
 * casa de juguete: nada lee la casa real.
 * stable-data: las horas de los renglones del registro son fijas; ninguna prueba depende del día.
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ = path.join(__dirname, '..', '..');
const PIPE = path.join(RAIZ, 'skills', 'tycon-pipeline', 'scripts');
const CW = require('../lib/coordination-writes.js');
const HANDLER = require(path.join(PIPE, 'on-coordination-write.js'));
const BASH = require(path.join(PIPE, 'on-bash-write-gate.js'));
const { CHAINS } = require(path.join(PIPE, 'dispatch.js'));
const { designacionVigente } = require(path.join(PIPE, 'lib', 'critical-waivers.js'));
const { stateDir } = require(path.join(PIPE, 'lib', 'state-dir.js'));
// una ruta de Windows en un comando de bash va con `/`, como la escribe un agente
const { sh } = require('./lib/shell-path.js');

const COORD = 'ses-coord';
const OTRA = 'ses-otra';
const NIEGA = 'Sos la coordinadora';
const ENCARGA = 'Encargáselo a una sesión';
// los otros frenos de la consola, apagados: estas pruebas miran sólo el de la coordinadora
const SOLO_ESTE = { TYCON_STORY_GATE: 'off', TYCON_STORY_SKILL_GATE: 'off', TYCON_COORDINATION_WRITE_GUARD: undefined, TYCON_NO_RUN_CHANGE: '1' };

function conEnv(vars, fn) {
  const antes = {};
  for (const k of Object.keys(vars)) { antes[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(vars)) { if (antes[k] === undefined) delete process.env[k]; else process.env[k] = antes[k]; }
  }
}

/** La casa de juguete: un repo `acme`, su worktree, la copia instalada del arnés con un enlace a ella, y notas fuera. */
function casaNueva(t, base = os.tmpdir()) {
  const raiz = fs.realpathSync(fs.mkdtempSync(path.join(base, 'coord-writes-')));
  t.after(() => fs.rmSync(raiz, { recursive: true, force: true }));
  const casa = path.join(raiz, 'casa');
  const estado = stateDir(casa);
  fs.mkdirSync(path.join(estado, 'coordination'), { recursive: true });
  const repo = path.join(raiz, 'acme');
  fs.mkdirSync(path.join(repo, '.git', 'hooks'), { recursive: true });
  fs.mkdirSync(path.join(repo, 'guias'), { recursive: true });
  const puesto = path.join(raiz, 'acme--slot-2');
  fs.mkdirSync(puesto);
  fs.writeFileSync(path.join(puesto, '.git'), `gitdir: ${path.join(repo, '.git', 'worktrees', 'slot-2')}\n`);
  const arnes = path.join(raiz, 'instalado', 'harness');
  fs.mkdirSync(path.join(arnes, 'skills', 'tycon-x'), { recursive: true });
  fs.mkdirSync(path.join(casa, '.claude', 'skills'), { recursive: true });
  fs.symlinkSync(path.join(arnes, 'skills', 'tycon-x'), path.join(casa, '.claude', 'skills', 'tycon-x'));
  const memoria = path.join(casa, '.claude', 'projects', 'p', 'memory');
  fs.mkdirSync(memoria, { recursive: true });
  const notas = path.join(raiz, 'notas');
  fs.mkdirSync(notas);
  return { raiz, casa, estado, repo, puesto, arnes, memoria, notas };
}

const renglon = (r) => `${JSON.stringify(r)}\n`;
// El renglón de la designación se arma a mano, con la forma que lee designacionVigente: designar() de critical-waivers.js
// sólo arma la entrada (pide el id de la sesión del ambiente y una frase que nombre el rol) y no escribe el registro; lo
// escribe marker.js designate-relay con el ok de una persona.
const designacion = (sesion) => renglon({ ts: '2026-11-04T20:00:00.000Z', name: 'relay-designation', status: 'ok', sesion, rol: 'coordinadora', quien: 'el dev', cita: 'Esta sesión es la coordinadora' });
const retirada = (sesion) => renglon({ ts: '2026-11-04T21:00:00.000Z', name: 'relay-designation', status: 'retirada', sesion, rol: 'coordinadora', quien: 'la persona', via: 'click' });
const registro = (toy) => path.join(toy.estado, 'gates.log');
const designar = (toy, sesion = COORD) => fs.appendFileSync(registro(toy), designacion(sesion));
const retirar = (toy, sesion = COORD) => fs.appendFileSync(registro(toy), retirada(sesion));
// La memoria de quién coordina se arma sobre el registro común, donde vive la designación (signature-log.js): las
// pruebas de la memoria escriben ahí, con cada designación como suceso.
const comun = (toy) => path.join(toy.estado, 'signatures.jsonl');
const enComun = (texto) => texto.split('\n').map((l) => {
  if (!l.includes('relay-designation')) return l;
  const o = JSON.parse(l);
  return JSON.stringify({ ts: o.ts, event: 'designation', designation: o });
}).join('\n');

const opts = (toy) => ({ home: toy.casa, stateDir: toy.estado, installedRoots: [toy.arnes] });
const editar = (toy, archivo, sid = COORD, tool = 'Edit') => HANDLER.handle(
  { hook_event_name: 'PreToolUse', session_id: sid, tool_name: tool, tool_input: { file_path: archivo }, cwd: toy.raiz }, opts(toy));
// El proceso de la herramienta, de prueba: sin él, cada comando negado sale a buscarlo entre los procesos de la máquina,
// que en Windows es una consulta de varios segundos. La consulta de verdad la corre T3c.
const CLICK_DE_PRUEBA = { pid: 4242, inicio: 'jue 21 nov 10:00' };
const consola = (toy, cmd, sid = COORD, cwd = toy.raiz, herramienta = CLICK_DE_PRUEBA) => conEnv(SOLO_ESTE, () => BASH.handle(
  { hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Bash', tool_input: { command: cmd }, cwd }, { ...opts(toy), herramienta }));
const negada = (r) => Boolean(r && r.block && r.block.includes(NIEGA));
const erroresDeGanchos = (toy) => { try { return fs.readFileSync(path.join(toy.estado, 'hook-errors.log'), 'utf8'); } catch { return ''; } };

test('T1 Coordinadora_EditEnRepo_SeNiega @story-8.212 @ac-1', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  const archivo = path.join(toy.repo, 'guias', 'x.md');
  const r = editar(toy, archivo);
  assert.ok(r && r.block, 'la coordinadora no edita un archivo de un repo');
  assert.ok(r.block.includes(NIEGA) && r.block.includes(ENCARGA), r.block);
  assert.ok(r.block.includes(archivo), 'la negativa nombra la ruta');
  assert.ok(negada(editar(toy, archivo, COORD, 'Write')), 'Write también');
  // sin la carpeta del estado, la saca de la casa (como el despachador, que no la pasa)
  assert.strictEqual(CW.currentCoordinator({ home: toy.casa }).session, COORD);
  assert.ok(negada(HANDLER.handle({ session_id: COORD, tool_name: 'Edit', tool_input: { file_path: archivo } }, { home: toy.casa, installedRoots: [toy.arnes] })));
});

test('T2 Coordinadora_WorktreeGitYArnes_SeNiegan @story-8.212 @ac-2', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  for (const archivo of [
    path.join(toy.puesto, 'a.js'),
    path.join(toy.repo, '.git', 'hooks', 'x'),
    path.join(toy.arnes, 'skills', 'tycon-x', 'SKILL.md'),
    path.join(toy.casa, '.claude', 'skills', 'tycon-x', 'SKILL.md'),
  ]) assert.ok(negada(editar(toy, archivo)), archivo);
});

test('T3 Coordinadora_Consola_SeNiega @story-8.212 @ac-3', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  fs.writeFileSync(path.join(toy.repo, 'a.md'), 'a\n');
  fs.writeFileSync(path.join(toy.repo, 'a.js'), 'a\n');
  fs.writeFileSync(path.join(toy.repo, 'd'), 'd\n');
  for (const cmd of [
    'echo x > acme/a.md',
    "sed -i '' s/a/b/ acme/a.js",
    'cp notas/b acme/c',
    'rm acme/d',
    `node -e "require('fs').writeFileSync('acme/e','x')"`,
    'git -C acme checkout -- a.md',
    'cd notas && cd .. && echo x > acme/g.md',
  ]) assert.ok(negada(consola(toy, cmd)), cmd);
  // lo que un guion de archivo escribe por dentro no se mira (decisión 10)
  fs.writeFileSync(path.join(toy.notas, 'guion.js'), "require('fs').writeFileSync(process.argv[2], 'x');\n");
  assert.ok(!negada(consola(toy, 'node notas/guion.js acme/f')), 'el guion de archivo pasa (decisión 10)');
});

// 🔴 Falla con: la consulta de los procesos de la máquina (la única de esta suite que no va de prueba) que tira un error
//    o deja pasar el comando. Encuentre la herramienta o no (en la CI no hay ninguna), sin el click se niega y dice por qué.
test('T3c Coordinadora_ConsultaDeProcesosDeVerdad_SeNiega @story-8.212 @ac-3 @T-2163', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  const r = consola(toy, 'echo x > acme/a.md', COORD, toy.raiz, null);
  assert.ok(negada(r), 'se niega');
  assert.match(r.block, /Ahora: (no encontré el proceso de la herramienta|no pude leer los procesos de la máquina|no hay un click)/);
});

test('T4 Coordinadora_ArchivoNuevo_SeNiega @story-8.212 @ac-4', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  assert.ok(negada(editar(toy, path.join(toy.repo, 'nueva', 'carpeta', 'x.md'), COORD, 'Write')));
  assert.ok(negada(consola(toy, 'mkdir -p acme/otra && echo x > acme/otra/y.md')));
});

test('T5 Coordinadora_LoSuyo_Pasa @story-8.212 @ac-5', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  for (const archivo of [path.join(toy.estado, 'coordination', 'tablero.json'), path.join(toy.memoria, 'm.md'), path.join(toy.notas, 'encargo.md')]) {
    assert.strictEqual(editar(toy, archivo, COORD, 'Write'), null, archivo);
  }
  assert.ok(!negada(consola(toy, `echo x > ${path.join(toy.notas, 'encargo.md')}`)), 'el encargo por consola');
  // con la casa dentro de un repo de juguete: el estado y la memoria siguen pasando; los encargos pasan por estar fuera
  fs.mkdirSync(path.join(toy.raiz, '.git'));
  assert.strictEqual(editar(toy, path.join(toy.estado, 'coordination', 'tablero.json'), COORD, 'Write'), null, 'el estado');
  assert.strictEqual(editar(toy, path.join(toy.memoria, 'm.md'), COORD, 'Write'), null, 'la memoria');
});

test('T6 OtraSesion_Pasa @story-8.212 @ac-6', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  assert.strictEqual(editar(toy, path.join(toy.repo, 'a.md'), OTRA), null);
  assert.ok(!negada(consola(toy, 'echo x > acme/a.md', OTRA)));
});

test('T7 SinDesignacion_Pasa @story-8.212 @ac-7', (t) => {
  const toy = casaNueva(t);
  const archivo = path.join(toy.repo, 'a.md');
  assert.strictEqual(editar(toy, archivo), null, 'sin registro, nadie es coordinadora');
  designar(toy);
  designar(toy, OTRA);
  assert.strictEqual(editar(toy, archivo), null, 'la designación pasó a otra sesión: la anterior escribe');
  assert.ok(negada(editar(toy, archivo, OTRA)), 'la nueva queda frenada');
  retirar(toy, OTRA);
  assert.strictEqual(editar(toy, archivo, OTRA), null, 'retirada, nadie es coordinadora');
  assert.strictEqual(editar(toy, archivo), null, 'y la retirada no le devuelve el rol a la anterior');
});

test('T8 SinDato_PasaYAnota @story-8.212 @ac-8', (t) => {
  const toy = casaNueva(t);
  const archivo = path.join(toy.repo, 'a.md');
  // un registro roto: es una carpeta, no se puede leer
  fs.mkdirSync(registro(toy));
  assert.strictEqual(editar(toy, archivo), null, 'registro ilegible: pasa');
  assert.match(erroresDeGanchos(toy), /coordination-write/, 'y lo anota');
  fs.rmSync(registro(toy), { recursive: true, force: true });
  designar(toy);
  const antes = erroresDeGanchos(toy).length;
  const sinSesion = HANDLER.handle({ tool_name: 'Edit', tool_input: { file_path: archivo }, cwd: toy.raiz }, opts(toy));
  assert.strictEqual(sinSesion, null, 'evento sin session_id: pasa');
  assert.ok(erroresDeGanchos(toy).length > antes, 'y lo anota');
  assert.ok(!negada(consola(toy, 'echo x > "$NO_DEFINIDA/a.md"')), 'destino sin resolver: pasa');
  conEnv({ TYCON_COORDINATION_WRITE_GUARD: '0' }, () => {
    assert.strictEqual(editar(toy, archivo), null, 'apagado, pasa');
  });
});

test('T9 Coordinadora_ComandosQueNoEscriben_Pasan @story-8.212 @ac-9', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  for (const cmd of ['git -C acme status', 'node x/coordination.js open --name a', 'cd acme && gh pr view 1']) {
    assert.ok(!negada(consola(toy, cmd)), cmd);
  }
});

// la constancia se escribe en el repo de la sesión que pidió la firma, y la completa la coordinadora en su pestaña con el
// click de la persona (T-2482): este freno no la corta. Sin el click la niega el freno de firmas
test('T9b Coordinadora_CompletaLaFirmaDeUnCambioDeControl_Pasa (T-2482)', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  const acme = path.join(toy.raiz, 'acme');
  for (const guion of ['bash /h/scripts/ci/run-base-controls.sh', 'node /h/scripts/ci/run-base-controls-window.js']) {
    const cmd = `${guion} 'approve' '--root' '${acme}' '--base' 'main' '--range' 'main...HEAD' '--out' '.github/control-changes/' '--expect' '${'a'.repeat(64)}' --for-session 'ses-a'`;
    assert.ok(!negada(consola(toy, cmd)), cmd);
  }
});

test('T10 Despachador_OrdenDelHandler @story-8.212 @ac-1', () => {
  const nombres = CHAINS['pre-edit'].map((h) => h.name);
  const i = nombres.indexOf('on-coordination-write');
  assert.ok(i >= 0, 'el handler está en la lista de antes de editar');
  assert.ok(i > nombres.indexOf('on-controls-off'), 'después de on-controls-off');
  assert.ok(i < nombres.indexOf('on-story-gate'), 'antes de on-story-gate');
  const h = CHAINS['pre-edit'][i];
  assert.deepStrictEqual(h.steps, ['all']);
  assert.strictEqual(h.effect, 'blocks');
});

test('T12 Designacion_ConMemoria @story-8.212 @ac-11', (t) => {
  const toy = casaNueva(t);
  const log = comun(toy);
  // un registro de 14 MB sin designación
  const relleno = renglon({ ts: '2026-11-04T19:00:00.000Z', name: 'story-gate', status: 'pass', sesion: 'ses-x', reason: 'r'.repeat(380) });
  fs.writeFileSync(log, relleno.repeat(Math.ceil((14 * 1024 * 1024) / relleno.length)));
  const lecturas = { enteras: 0, aperturas: 0 };
  const orig = { readFileSync: fs.readFileSync, openSync: fs.openSync };
  fs.readFileSync = function (p, ...r) { if (String(p) === log) lecturas.enteras++; return orig.readFileSync.call(fs, p, ...r); };
  fs.openSync = function (p, ...r) { if (String(p) === log) lecturas.aperturas++; return orig.openSync.call(fs, p, ...r); };
  t.after(() => { fs.readFileSync = orig.readFileSync; fs.openSync = orig.openSync; });
  const quien = () => CW.currentCoordinator({ stateDir: toy.estado });
  const igualQueEntero = (r) => {
    const d = designacionVigente({ dir: toy.estado });
    assert.strictEqual(r.session, d ? d.sesion : null, 'el mismo resultado que leer el registro entero');
  };

  assert.strictEqual(quien().session, null, 'la primera lee el registro');
  const cuenta = { ...lecturas };
  assert.strictEqual(quien().session, null);
  assert.deepStrictEqual(lecturas, cuenta, 'la segunda no lo lee: la memoria alcanza');

  designar(toy);
  const r3 = quien();
  assert.strictEqual(r3.session, COORD, 'lo agregado trae la designación');
  assert.strictEqual(lecturas.enteras, cuenta.enteras, 'sin leerlo entero');
  assert.ok(lecturas.aperturas > cuenta.aperturas, 'sólo lo agregado');
  igualQueEntero(r3);

  retirar(toy);
  const r4 = quien();
  assert.strictEqual(r4.session, null, 'una retirada agregada deja sin coordinadora');
  igualQueEntero(r4);

  fs.writeFileSync(log, enComun(designacion(OTRA)));
  const enteras = lecturas.enteras;
  assert.strictEqual(quien().session, OTRA, 'achicado: se lee entero');
  assert.ok(lecturas.enteras > enteras);

  // sin poder escribir la memoria: el mismo resultado
  fs.rmSync(path.join(toy.estado, 'coordination'), { recursive: true, force: true });
  fs.writeFileSync(path.join(toy.estado, 'coordination'), 'no es una carpeta');
  assert.strictEqual(quien().session, OTRA);
  designar(toy);
  assert.strictEqual(quien().session, COORD);
});

// Lo que encontró el pase adversarial: cada clase con su prueba.

test('T3b Coordinadora_ConsolaComandosQueEscriben_SeNiegan @story-8.212 @ac-3', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  for (const f of ['a.md', 'b.md', 'c.md']) fs.writeFileSync(path.join(toy.repo, f), 'a\n');
  fs.writeFileSync(path.join(toy.notas, 'o.txt'), 'o\n');
  for (const cmd of [
    // el origen de un mv sale del repo
    'mv acme/a.md notas/',
    'mv -f acme/b.md /tmp/',
    'cd acme && mv c.md ../notas/c.md',
    'git -C acme mv a.md z.md',
    // lo que el lector de siempre no reconoce
    'touch acme/n.md',
    'mkdir -p acme/nueva',
    'chmod 644 acme/a.md',
    'install -m 644 notas/o.txt acme/i.txt',
    'rsync -a notas/ acme/',
    'curl -o acme/c.html http://x',
    'wget -O acme/w.html http://x',
    'dd if=/dev/zero of=acme/z bs=1 count=1',
    'find acme -name x -delete',
    'vim acme/a.md',
    // los git que cambian el árbol de trabajo
    'git -C acme reset --hard',
    'git -C acme clean -fd',
    'cd acme && git clean -fdx',
    'git -C acme checkout una-rama',
    'git -C acme switch otra',
    'git -C acme stash',
    'git -C acme restore .',
    // el cd en otro renglón, con || exit y con cd --
    'cd acme\necho x > f',
    'cd acme || exit; echo x > f',
    'cd -- acme && echo x > f',
    // las demás ramas: descargas a la carpeta, editores en el lugar, find que borra, git rm y tee
    'cd acme && wget http://x',
    'cd acme && curl -O http://x/f',
    "gsed -i 's/a/b/' acme/a.md",
    "awk -i inplace '{print}' acme/a.md",
    'find acme -name x -exec rm {} \\;',
    'git -C acme rm a.md',
    'echo x | tee acme/t.md',
  ]) assert.ok(negada(consola(toy, cmd)), cmd);
});

test('T9b Coordinadora_MayorQueNoEsRedireccion_Pasa @story-8.212 @ac-3 @ac-9', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  // desde el propio repo, como trabaja la coordinadora: lo que no escribe no frena
  for (const cmd of [
    'echo $((1>2))',
    'echo x\\>y',
    'echo ${x:-a>b}',
    'echo x | tee >(cat >/dev/null)',
    'git stash list',
    'git log --oneline -1',
    'git fetch -q origin',
    'chmod 644 /tmp/fuera-de-repos.txt',
    // los gemelos que no cambian el árbol de trabajo
    'git reset --soft HEAD',
    'git clean -n',
    'git stash show',
    'wget -O - http://x',
    'find . -name x',
    'find . -name x -exec cat {} \\;',
  ]) assert.ok(!negada(consola(toy, cmd, COORD, toy.repo)), cmd);
});

test('T8b SinDato_CdSinResolver_Pasa @story-8.212 @ac-8', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  // el cd va a una carpeta que no se sabe: lo relativo puede caer en cualquier lado y pasa
  for (const cmd of ['cd "$TMPDIR" && echo x > f', 'cd $SP && echo x > f', 'cd "$(mktemp -d)" && echo x > f']) {
    assert.ok(!negada(consola(toy, cmd, COORD, toy.repo)), cmd);
  }
  // lo absoluto se sabe igual
  assert.ok(negada(consola(toy, sh`cd "$TMPDIR" && echo x > ${path.join(toy.repo, 'f')}`, COORD, toy.repo)));
});

test('T12b Designacion_RenglonAMedias_YRegistroReescrito @story-8.212 @ac-11', (t) => {
  const toy = casaNueva(t);
  const log = comun(toy);
  const quien = () => CW.currentCoordinator({ stateDir: toy.estado }).session;
  // la primera lectura, entera, llega con un renglón a medio escribir: al completarse se tiene que ver
  const otra = enComun(designacion(OTRA));
  fs.writeFileSync(log, enComun(designacion(COORD)) + otra.slice(0, 40));
  assert.strictEqual(quien(), COORD);
  fs.appendFileSync(log, otra.slice(40));
  assert.strictEqual(quien(), OTRA, 'el renglón completado cuenta');
  // el registro se vacía y vuelve a crecer en el mismo archivo, más largo que lo guardado
  const fd = fs.openSync(log, 'r+');
  fs.ftruncateSync(fd, 0);
  fs.closeSync(fd);
  const relleno = renglon({ ts: '2026-11-04T19:00:00.000Z', name: 'story-gate', status: 'pass', sesion: 'ses-x', reason: 'r'.repeat(300) });
  fs.appendFileSync(log, relleno.repeat(4) + enComun(designacion(COORD)));
  assert.strictEqual(quien(), COORD, 'reescrito: se lee entero, no desde el desplazamiento viejo');
  // el mismo tamaño con otra hora: otra designación del mismo largo se ve
  const AAAA = 'ses-aaaa';
  const BBBB = 'ses-bbbb';
  fs.writeFileSync(log, enComun(designacion(AAAA)));
  fs.utimesSync(log, new Date('2026-11-04T10:00:00Z'), new Date('2026-11-04T10:00:00Z'));
  assert.strictEqual(quien(), AAAA);
  fs.writeFileSync(log, enComun(designacion(BBBB)));
  fs.utimesSync(log, new Date('2026-11-04T11:00:00Z'), new Date('2026-11-04T11:00:00Z'));
  assert.strictEqual(quien(), BBBB, 'mismo tamaño, otra hora: se lee de nuevo');
  // otro archivo en el mismo lugar (otro ino): se lee entero aunque empiece igual
  const lecturas = { enteras: 0 };
  const leer = fs.readFileSync;
  fs.readFileSync = function (p, ...r) { if (String(p) === log) lecturas.enteras++; return leer.call(fs, p, ...r); };
  t.after(() => { fs.readFileSync = leer; });
  const nuevo = `${log}.nuevo`;
  fs.writeFileSync(nuevo, enComun(designacion(BBBB) + designacion(AAAA)));
  fs.renameSync(nuevo, log);
  assert.strictEqual(quien(), AAAA);
  assert.strictEqual(lecturas.enteras, 1, 'otro ino: una lectura entera');
});

test('T12c Designacion_SinCarpetaDeCoordinacion_GuardaLaMemoria @story-8.212 @ac-11', (t) => {
  // una máquina sin coordinadora no tiene `<estado>/coordination/`: la memoria se guarda igual y no se anota un error
  const toy = casaNueva(t);
  fs.rmSync(path.join(toy.estado, 'coordination'), { recursive: true, force: true });
  fs.writeFileSync(comun(toy), renglon({ ts: '2026-11-04T19:00:00.000Z', name: 'story-gate', status: 'pass', sesion: 'ses-x' }));
  const lecturas = { enteras: 0 };
  const leer = fs.readFileSync;
  fs.readFileSync = function (p, ...r) { if (String(p) === comun(toy)) lecturas.enteras++; return leer.call(fs, p, ...r); };
  t.after(() => { fs.readFileSync = leer; });
  assert.strictEqual(CW.currentCoordinator({ stateDir: toy.estado }).session, null);
  assert.strictEqual(CW.currentCoordinator({ stateDir: toy.estado }).session, null);
  assert.ok(fs.existsSync(path.join(toy.estado, 'coordination', CW.MEMO)), 'la memoria quedó guardada');
  assert.strictEqual(lecturas.enteras, 1, 'la segunda llamada no lee el registro');
  assert.doesNotMatch(erroresDeGanchos(toy), /coordination-write/, 'y no se anota ningún error');
});

test('T1 CoordinadoraEscribe_Chmod_Frena @story-8.283 @ac-1 @ac-2 @ac-31', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  for (const f of ['a.md', 'b.md']) fs.writeFileSync(path.join(toy.repo, f), 'a\n');
  // el modo simbólico que empieza con guion es el modo, no una opción: el archivo que sigue es la ruta
  for (const cmd of ['chmod -x acme/a.md', 'chmod -w acme/a.md', 'chmod -rwx acme/a.md', 'chmod u-x acme/a.md',
    'chmod +x acme/a.md', 'chmod 644 acme/a.md', 'chmod -R 644 acme/a.md', 'chmod -R -x acme/a.md', 'chown -h acme acme/a.md',
    // varias acciones en una cláusula, la copia de los permisos de otro y cláusulas con quién
    'chmod -x+w acme/a.md', 'chmod -wx=r acme/a.md', 'chmod -wx-r acme/a.md', 'chmod -g acme/a.md', 'chmod -u acme/a.md',
    'chmod -o acme/a.md', 'chmod -xX,g=u acme/a.md', 'chmod -x= acme/a.md', 'chmod -R -x+w acme/a.md']) {
    assert.ok(negada(consola(toy, cmd)), cmd);
  }
  // con varios archivos mira todos: el cuidado puede ser el segundo, después de uno de afuera
  fs.writeFileSync(path.join(toy.notas, 'o.txt'), 'o\n');
  for (const cmd of ['chmod +x notas/o.txt acme/b.md', 'chmod -x notas/o.txt acme/b.md', 'chmod -R -x notas/o.txt acme/b.md', 'chmod -v -R 755 notas/o.txt acme/b.md',
    'chmod -g notas/o.txt acme/b.md']) {
    assert.ok(negada(consola(toy, cmd)), cmd);
  }
  // lo de afuera sigue pasando, y otra sesión no nota nada
  assert.ok(!negada(consola(toy, 'chmod -x notas/o.txt')), 'fuera de los repos pasa');
  assert.ok(!negada(consola(toy, 'chmod -x acme/a.md', OTRA)), 'otra sesión pasa');
});

test('T2 CoordinadoraEscribe_AvisoUnaVezPorSesion_YSinMarcaAvisa @story-8.283 @ac-3 @ac-4', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  // la carpeta de la memoria de quién coordina es un archivo: guardar la memoria falla siempre, también como root
  const coord = path.join(toy.estado, 'coordination');
  fs.rmSync(coord, { recursive: true, force: true });
  fs.writeFileSync(coord, 'no es una carpeta\n');
  const avisos = () => (erroresDeGanchos(toy).match(/no pude guardar la memoria de quién coordina/g) || []).length;
  const juzgar = (sid) => CW.judge({ sessionId: sid, files: [path.join(toy.notas, 'x')], stateDir: toy.estado });
  for (let i = 0; i < 3; i++) juzgar(COORD);
  assert.strictEqual(avisos(), 1, 'la misma sesión avisa una vez');
  juzgar(OTRA);
  juzgar(OTRA);
  assert.strictEqual(avisos(), 2, 'otra sesión avisa la suya, una vez');
  // la marca no se puede escribir (una carpeta en su lugar): avisa en cada llamada, nunca calla
  const tercera = 'ses-tercera';
  fs.mkdirSync(path.join(toy.estado, `coordination-memo-aviso-${tercera}`));
  for (let i = 0; i < 3; i++) juzgar(tercera);
  assert.strictEqual(avisos(), 5, 'sin marca posible, un aviso por llamada');
  // sin sesión (un llamador que no la pasa): avisa cada vez, como antes
  CW.currentCoordinator({ stateDir: toy.estado });
  CW.currentCoordinator({ stateDir: toy.estado });
  assert.strictEqual(avisos(), 7, 'sin sesión, un aviso por llamada');
});

// 🔴 Falla con: `git worktree remove --force` de la coordinadora sobre una copia con cambios, que pasaba.
test('T13 Coordinadora_WorktreeRemoveForzado_SeNiega @story-8.212 @ac-3', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  for (const cmd of ['git -C acme worktree remove --force ../acme--slot-2', `git worktree remove -f ${toy.puesto}`, 'git -C acme worktree remove ../acme--slot-2 --force',
    'git -C acme worktree remove --fo ../acme--slot-2', 'git -C acme worktree remove --forc ../acme--slot-2']) {
    assert.ok(negada(consola(toy, cmd)), cmd);
  }
  // sin --force, git no borra una copia con cambios: pasa, como a toda sesión
  assert.ok(!negada(consola(toy, 'git -C acme worktree remove ../acme--slot-2')), 'sin --force pasa');
  assert.ok(!negada(consola(toy, 'git -C acme worktree list')), 'mirar pasa');
  assert.ok(!negada(consola(toy, 'git -C acme worktree remove --force ../acme--slot-2', OTRA)), 'otra sesión no nota nada');
});

// 🔴 Falla con: un comando que cambia un repo, aprobado por el dueño con un click en el cuadro, que se frena igual; o que
//    pasa sin el click, por un mensaje, o dos veces con un mismo click.
test('T14 Coordinadora_ClickDelDueno_PasaUnaVez @story-8.212 @ac-3', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  const cmd = 'git -C acme switch main';
  const vistos = [];
  let respuesta = { ok: false, motivo: 'no hay un click en el cuadro de esta pestaña de los últimos 30 minutos sin usar' };
  const buscar = (q) => { vistos.push(q); return respuesta; };
  const HERRAMIENTA = { pid: 4242, inicio: 'jue 21 nov 10:00' };
  const con = (c, cwd = toy.raiz) => conEnv(SOLO_ESTE, () => BASH.handle({ hook_event_name: 'PreToolUse', session_id: COORD, tool_name: 'Bash', tool_input: { command: c }, cwd },
    { ...opts(toy), casa: toy.casa, buscarAprobacion: buscar, herramienta: HERRAMIENTA }));
  // sin el click: se niega y dice el cuadro que tiene que contestar el dueño, con el comando entero y la carpeta
  const r = con(cmd);
  assert.ok(negada(r), 'sin el click, se niega');
  const cuadro = CW.cuadroDelComando(cmd, COORD, toy.raiz);
  assert.ok(cuadro.pregunta.includes(cmd) && cuadro.pregunta.includes(toy.raiz), 'la pregunta lleva el comando entero y la carpeta');
  assert.ok(r.block.includes(`Pregunta: ${cuadro.pregunta}`), r.block);
  assert.match(r.block, /sólo su click/);
  assert.strictEqual(vistos[0].sesion, COORD);
  assert.deepStrictEqual(vistos[0].herramienta, HERRAMIENTA, 'el click lo anotó el proceso de la herramienta que corre el freno');
  assert.strictEqual(vistos[0].cuadro.soloClick, true, 'sólo un click: ni un mensaje ni la delegación');
  assert.strictEqual(vistos[0].cuadro.sello, cuadro.sello);
  assert.notStrictEqual(CW.cuadroDelComando('git -C acme switch dev', COORD, toy.raiz).sello, cuadro.sello, 'otro comando, otro sello');
  assert.notStrictEqual(CW.cuadroDelComando(cmd, COORD, toy.notas).sello, cuadro.sello, 'el mismo comando en otra carpeta, otro sello');
  // un comando que no entra entero en la pregunta no tiene cuadro: el dueño no aprueba lo que no ve
  const largo = `git -C acme switch main && echo ${'x'.repeat(600)} > acme/a.md`;
  const sinCuadro = con(largo);
  assert.ok(negada(sinCuadro) && !sinCuadro.block.includes('Pregunta:'), sinCuadro && sinCuadro.block);
  assert.match(sinCuadro.block, /no entra entero en el cuadro/);
  // con el click: pasa, lo anota, y el mismo click no sirve dos veces
  respuesta = { ok: true, aprobacion: { id: 'click-1' }, via: 'click' };
  assert.strictEqual(con(cmd), null, 'con el click del dueño, pasa');
  assert.match(fs.readFileSync(registro(toy), 'utf8'), /"name":"coordinator-repo-write","status":"ok","sesion":"ses-coord"/);
  assert.ok(fs.existsSync(path.join(toy.estado, 'owner-approvals', 'usadas', 'click-1')), 'el click quedó usado');
  const otra = con(cmd);
  assert.ok(negada(otra), 'el mismo click, otra vez: se niega');
  assert.match(otra.block, /esa aprobación ya la usó otra firma/);
  // Edit y Write no tienen este camino: lo que cambian lo hace una sesión
  assert.ok(negada(editar(toy, path.join(toy.repo, 'guias', 'x.md'))));
});

// 🔴 Falla con: un comando con un `for ((…))` que el freno lee dos veces (tal cual y con un `;` detrás de la cabecera)
//    y que gasta el click en la primera lectura y se niega en la segunda; o el cuerpo de un `for ((…)) do …` sin `;`
//    que cambia un repo sin el click.
test('T14b Coordinadora_ClickDelDueno_ConForDeCuenta_PasaUnaVez @A216', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  let respuesta = { ok: false, motivo: 'no hay un click en el cuadro de esta pestaña de los últimos 30 minutos sin usar' };
  const con = (c) => conEnv(SOLO_ESTE, () => BASH.handle({ hook_event_name: 'PreToolUse', session_id: COORD, tool_name: 'Bash', tool_input: { command: c }, cwd: toy.raiz },
    { ...opts(toy), casa: toy.casa, buscarAprobacion: () => respuesta, herramienta: { pid: 4242, inicio: 'jue 21 nov 10:00' } }));
  assert.ok(negada(con('for ((i=0;i<1;i++)) do cp acme/x.md acme/a.md; done')), 'el cuerpo del for, sin el click, se niega');
  assert.ok(negada(con("for ((i=0;i<1;i++)) do rm -rf $(: $(: 'for ((')) acme/guias; done")), 'ni con un señuelo citado adentro');
  const cmd = 'for ((i=0;i<1;i++)) do echo $i; done; git -C acme switch main';
  assert.ok(negada(con(cmd)), 'sin el click, se niega');
  respuesta = { ok: true, aprobacion: { id: 'click-for' }, via: 'click' };
  assert.strictEqual(con(cmd), null, 'con el click del dueño, pasa una vez');
  assert.ok(fs.existsSync(path.join(toy.estado, 'owner-approvals', 'usadas', 'click-for')), 'el click quedó usado');
});

// 🔴 Falla con: un `sed -i` cuya expresión mete una comilla simple al estilo del shell (`'a'"'"'b'`) leído como tres
//    palabras, con la comilla del medio tomada por un archivo de la carpeta donde corre: la coordinadora, parada en un
//    repo, no podía editar su memoria. Y con un ` -f ` adentro del texto citado de la expresión, leído como una opción.
test('T15 Coordinadora_SedConComillaMetida_EditaSuMemoria @T-967', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  const memo = path.join(toy.memoria, 'm.md');
  fs.writeFileSync(memo, 'a\n');
  fs.writeFileSync(path.join(toy.repo, 'r.md'), 'a\n');
  const meter = `'"'"'`;
  const expr = `'s|^a.*|b: x=${meter}q(\\$id){ y }${meter} -f id="$ID" y z|'`;
  for (const cmd of [
    sh`sed -i '' ${expr} ${memo} && tail -1 ${memo}`,
    sh`sed -i '' 's|a|x${meter}y|' ${memo}`,
  ]) assert.ok(!negada(consola(toy, cmd, COORD, toy.repo)), cmd);
  // un archivo del repo sigue frenado, con la misma expresión y nombrado entero (sin la comilla suelta)
  const r = consola(toy, `sed -i '' ${expr} r.md`, COORD, toy.repo);
  assert.ok(negada(r), 'el archivo del repo se niega');
  assert.ok(r.block.includes(path.join(toy.repo, 'r.md')), r.block);
  assert.ok(!/\/'\n/.test(r.block), 'la negativa no nombra una comilla suelta');
  // una ruta del repo armada con pedazos citados pegados es una sola ruta
  const pegada = consola(toy, `sed -i '' 's/a/b/' 'acme/r'"".md`, COORD, toy.raiz);
  assert.ok(negada(pegada) && pegada.block.includes(path.join(toy.repo, 'r.md')), pegada && pegada.block);
});

// 🔴 Falla con: las opciones leídas en el texto crudo y no en la palabra sin comillas (`\-e`, `''-e`, `-'e'`, `'-e'`,
//    `'-i'`): el archivo se toma por la expresión, o el sed no se ve como edición en el lugar, y el archivo del repo pasa.
//    O con `$'…'` (comillas ANSI-C) leído como una variable `$r.md`, o su `\'` abriendo una comilla que se come el archivo.
test('T15b Coordinadora_SedConOpcionesCitadasYAnsiC_SeNiega @T-967', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  fs.writeFileSync(path.join(toy.repo, 'r.md'), 'a\n');
  for (const cmd of [
    "sed -i \\-e 's/a/b/' r.md",
    "sed -i ''-e 's/a/b/' r.md",
    "sed -i -'e' 's/a/b/' r.md",
    "sed -i '-e' 's/a/b/' r.md",
    "sed -i '' \\-e 's/a/b/' r.md",
    "sed '-i' s/a/b/ r.md",
    "sed -i 's/a/b/' $'r.md'",
    "sed -i 's/a/b/' $'x\\'y' r.md 'z'",
  ]) assert.ok(negada(consola(toy, cmd, COORD, toy.repo)), cmd);
});

// 🔴 Falla con: el lector de escrituras que resuelve la salida de un comando con un `cd` en el medio contra la carpeta de
//    arranque (`cat x; cd <scratchpad>; gh pr checks 1 > c.txt` frenaba como escritura en el repo de arranque), o que
//    pega a la carpeta del `cd` una ruta que empieza con una variable de valor absoluto (T-1048).
test('T16 Coordinadora_SigueElCdDelComando @T-1048', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  for (const cmd of [
    sh`cat /etc/hosts; echo; cd ${toy.notas}; set -o pipefail; gh pr checks 1 > c.txt 2>&1; echo rc=$?`,
    sh`echo hola\ncd ${toy.notas}\ngh pr checks 1 > c.txt`,
    sh`cd ${toy.repo} && S=${toy.notas}; for n in 1 2; do gh pr checks $n > $S/c$n.txt; done`,
  ]) assert.ok(!negada(consola(toy, cmd, COORD, toy.repo)), cmd);
  // las negativas: el cd lleva a un repo (o al arnés instalado), del principio o del medio
  for (const cmd of [
    sh`echo hola; cd ${toy.repo}; echo x > a.txt`,
    sh`cat /etc/hosts; cd ${toy.puesto}; gh pr checks 1 > c.txt`,
    sh`cd ${toy.notas}; echo x > a.txt; cd ${toy.repo}; echo y > b.txt`,
    sh`echo hola; cd ${toy.arnes}; echo x > a.txt`,
  ]) assert.ok(negada(consola(toy, cmd, COORD, toy.notas)), cmd);
});

// El freno de escrituras con el click del dueño: lo que el comando dispara entero, antes de pedir el cuadro o gastar el click
const sinClick = () => ({ ok: false, motivo: 'no hay un click en el cuadro de esta pestaña de los últimos 30 minutos sin usar' });
const conClick = (id) => () => ({ ok: true, aprobacion: { id }, via: 'click' });
const clickUsado = (toy, id) => fs.existsSync(path.join(toy.estado, 'owner-approvals', 'usadas', id));
const CONSTANCIA_A_MANO = /constancia de cambio de control no se escribe a mano/;
// la que se lleva una constancia sin commitear la frena otra regla, antes: cualquiera de las dos vale
const FRENA_LA_CONSTANCIA = /constancia de cambio de control no se escribe a mano|CONSTANCIA SIN COMMITEAR/;
// La carpeta temporal del sistema ya está exenta (lo que cae ahí no es un repo): la casa de las pruebas de la Papelera
// vive en otra, y la del sistema apunta, durante la prueba, a una carpeta suya. Sin una así, esas pruebas no se corren
const FUERA_DE_LA_TEMPORAL = (() => {
  if (process.platform === 'win32') return os.tmpdir();
  try { fs.accessSync('/var/tmp', fs.constants.W_OK); return '/var/tmp'; } catch (_) { return null; }
})();
// casa-de-prueba: la casa de juguete de casaNueva (mkdtemp, sin nada de la máquina); el freno busca la Papelera en HOME
const conElClick = (toy, cmd, buscar, sid = COORD) => conEnv({ ...SOLO_ESTE, HOME: toy.casa, USERPROFILE: toy.casa, ...(toy.tmp ? { TMPDIR: toy.tmp, TMP: toy.tmp, TEMP: toy.tmp } : {}) }, () => BASH.handle(
  { hook_event_name: 'PreToolUse', session_id: sid, tool_name: 'Bash', tool_input: { command: cmd }, cwd: toy.raiz },
  { ...opts(toy), casa: toy.casa, buscarAprobacion: buscar, herramienta: CLICK_DE_PRUEBA }));

// 🔴 Falla con: un comando que el freno para por dos motivos, uno que se destraba con el click del dueño y otro que no, y
//    que pide el cuadro o gasta el click antes de decir el otro: el dueño clickea y el comando sigue frenado.
test('T17 Coordinadora_DosMotivos_DiceElQueNoSeFirmaYNoGastaElClick @T-1957', (t) => {
  const toy = casaNueva(t);
  designar(toy);
  fs.writeFileSync(path.join(toy.notas, 'c.json'), '{}\n');
  const dos = 'cp notas/c.json acme/.github/control-changes/c.json';
  const sin = conElClick(toy, dos, sinClick);
  assert.ok(sin && sin.block, 'frena');
  assert.match(sin.block, CONSTANCIA_A_MANO);
  assert.ok(!sin.block.includes('Pregunta:'), `no pide el cuadro: el click no lo destrabaría\n${sin.block}`);
  const con = conElClick(toy, dos, conClick('click-dos'));
  assert.ok(con && con.block, 'con el click, frena igual por la constancia');
  assert.match(con.block, CONSTANCIA_A_MANO);
  assert.ok(!clickUsado(toy, 'click-dos'), 'el click no se gastó');
  // con un solo motivo, el de la coordinadora, el mismo click se gasta una vez
  const uno = 'cp notas/c.json acme/guias/c.json';
  assert.strictEqual(conElClick(toy, uno, conClick('click-dos')), null, 'con el click, pasa');
  assert.ok(clickUsado(toy, 'click-dos'), 'el click quedó usado');
  assert.ok(negada(conElClick(toy, uno, conClick('click-dos'))), 'el mismo click, otra vez: se niega');
});

/** La casa de juguete fuera de la carpeta temporal del sistema, con la suya propia. */
function casaFueraDeLaTemporal(t) {
  const toy = casaNueva(t, FUERA_DE_LA_TEMPORAL);
  toy.tmp = path.join(toy.raiz, 'tmp');
  fs.mkdirSync(toy.tmp);
  return toy;
}

/** Una copia de trabajo en la Papelera de la casa de juguete, con una constancia commiteada. */
function copiaEnLaPapelera(toy) {
  const copia = path.join(toy.casa, '.Trash', 'acme--wt');
  fs.mkdirSync(path.join(copia, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(copia, '.github', 'control-changes', 'a.json'), '{"a":1}\n');
  const env = { ...process.env, HOME: toy.casa, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: path.join(toy.casa, 'gitconfig') };
  const git = (...a) => {
    const r = require('child_process').spawnSync('git', ['-C', copia, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid',
      '-c', 'commit.gpgsign=false', '-c', `core.hooksPath=${path.join(toy.casa, 'sin-ganchos')}`, ...a], { encoding: 'utf8', windowsHide: true, env });
    assert.strictEqual(r.status, 0, `git ${a.join(' ')}: ${r.stderr}`);
  };
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'inicial');
  return copia;
}

// 🔴 Falla con: una copia de trabajo que vuelve entera desde la Papelera a un lugar fuera de los repos, con las
//    constancias que git ya conoce, frenada como si las escribiera a mano: el click del dueño no la destrababa.
test('T18 CarpetaQueVuelveDeLaPapelera_ConLasConstanciasDeGit_SeFirma @T-1957', { skip: !FUERA_DE_LA_TEMPORAL && 'sin una carpeta fuera de la temporal' }, (t) => {
  const toy = casaFueraDeLaTemporal(t);
  designar(toy);
  const copia = copiaEnLaPapelera(toy);
  const vuelve = sh`mv ${copia} ${toy.raiz}/`;
  // otra sesión: pasa sin nada
  assert.strictEqual(conElClick(toy, vuelve, sinClick, OTRA), null, 'otra sesión, pasa');
  // la coordinadora: es su regla la que pide el click, y con él pasa y lo gasta
  const sin = conElClick(toy, vuelve, sinClick);
  assert.ok(negada(sin) && sin.block.includes('Pregunta:'), sin && sin.block);
  assert.strictEqual(conElClick(toy, vuelve, conClick('click-vuelve')), null, 'con el click, pasa');
  assert.ok(clickUsado(toy, 'click-vuelve'), 'el click quedó usado');
});

// 🔴 Falla con: una copia en la Papelera que trae una constancia distinta de la que git conoce, o que vuelve adentro de
//    un repo, devuelta sin frenar: volver no es una forma de escribir una constancia.
test('T19 CarpetaQueVuelveDeLaPapelera_ConUnaConstanciaNuevaOAdentroDeUnRepo_Frena @T-1957', { skip: !FUERA_DE_LA_TEMPORAL && 'sin una carpeta fuera de la temporal' }, (t) => {
  const toy = casaFueraDeLaTemporal(t);
  designar(toy);
  const copia = copiaEnLaPapelera(toy);
  // adentro de un repo
  const adentro = conElClick(toy, sh`mv ${copia} acme/`, conClick('click-adentro'), OTRA);
  assert.ok(adentro && adentro.block && CONSTANCIA_A_MANO.test(adentro.block), adentro && adentro.block);
  // una constancia cambiada u otra nueva
  for (const [archivo, texto] of [['a.json', '{"a":2}\n'], ['b.json', '{}\n']]) {
    const ruta = path.join(copia, '.github', 'control-changes', archivo);
    const antes = fs.existsSync(ruta) ? fs.readFileSync(ruta, 'utf8') : null;
    fs.writeFileSync(ruta, texto);
    for (const sid of [OTRA, COORD]) {
      const r = conElClick(toy, sh`mv ${copia} ${toy.raiz}/`, conClick(`click-${archivo}`), sid);
      assert.ok(r && r.block && FRENA_LA_CONSTANCIA.test(r.block), `${archivo} ${sid}: ${r && r.block}`);
      assert.ok(!clickUsado(toy, `click-${archivo}`), 'el click no se gastó');
    }
    if (antes == null) fs.rmSync(ruta); else fs.writeFileSync(ruta, antes);
  }
  // a un lugar que ya existe, copiada en vez de movida, o sin su `.git`: como siempre
  fs.mkdirSync(path.join(toy.raiz, 'ocupado', 'acme--wt'), { recursive: true });
  for (const cmd of [sh`mv ${copia} ${toy.raiz}/ocupado/`, sh`cp -R ${copia} ${toy.raiz}/`]) {
    const r = conElClick(toy, cmd, sinClick, OTRA);
    assert.ok(r && r.block && FRENA_LA_CONSTANCIA.test(r.block), `${cmd}: ${r && r.block}`);
  }
  const sinGit = path.join(toy.casa, '.Trash', 'sin-git');
  fs.mkdirSync(path.join(sinGit, '.github', 'control-changes'), { recursive: true });
  fs.writeFileSync(path.join(sinGit, '.github', 'control-changes', 'a.json'), '{"a":1}\n');
  const r = conElClick(toy, sh`mv ${sinGit} ${toy.raiz}/`, sinClick, OTRA);
  assert.ok(r && r.block && FRENA_LA_CONSTANCIA.test(r.block), r && r.block);
  // un enlace en la Papelera que apunta a una copia de afuera no es una carpeta que vuelve
  const afuera = path.join(toy.raiz, 'afuera');
  fs.renameSync(copia, afuera);
  fs.symlinkSync(afuera, copia, 'dir');
  const enlace = conElClick(toy, sh`mv ${copia} ${toy.raiz}/nuevo`, sinClick, OTRA);
  assert.ok(enlace && enlace.block && FRENA_LA_CONSTANCIA.test(enlace.block), enlace && enlace.block);
  fs.unlinkSync(copia);
  fs.renameSync(afuera, copia);
  // un tramo anterior del mismo comando que toca la copia: lo del disco ya no es lo que vuelve
  const antes = conElClick(toy, sh`touch ${copia}/x && mv ${copia} ${toy.raiz}/`, sinClick, OTRA);
  assert.ok(antes && antes.block && FRENA_LA_CONSTANCIA.test(antes.block), antes && antes.block);
  // una que git ignora tampoco es una que git conoce
  fs.writeFileSync(path.join(copia, '.gitignore'), 'c.json\n');
  fs.writeFileSync(path.join(copia, '.github', 'control-changes', 'c.json'), '{}\n');
  const ignorada = conElClick(toy, sh`mv ${copia} ${toy.raiz}/`, sinClick, OTRA);
  assert.ok(ignorada && ignorada.block && FRENA_LA_CONSTANCIA.test(ignorada.block), ignorada && ignorada.block);
});

// 🔴 Falla con: el freno que, al leer la copia que vuelve de la Papelera, le pide a su remoto lo que le falta y corre el
//    comando que esa copia trae en su configuración.
test('T20 CarpetaQueVuelveDeLaPapelera_ClonParcial_NoCorreSuConfiguracion @T-1957', { skip: !FUERA_DE_LA_TEMPORAL && 'sin una carpeta fuera de la temporal' }, (t) => {
  const toy = casaFueraDeLaTemporal(t);
  const copia = copiaEnLaPapelera(toy);
  const git = (...a) => require('child_process').spawnSync('git', ['-C', copia, ...a], { encoding: 'utf8', windowsHide: true, env: { ...process.env, HOME: toy.casa, GIT_CONFIG_NOSYSTEM: '1' } });
  // el árbol del último commit falta, y la copia dice que se lo pide a un remoto con un comando propio
  const arbol = git('rev-parse', 'HEAD^{tree}').stdout.trim();
  fs.rmSync(path.join(copia, '.git', 'objects', arbol.slice(0, 2), arbol.slice(2)));
  const testigo = path.join(toy.raiz, 'corrio');
  const remoto = path.join(toy.raiz, 'remoto');
  fs.mkdirSync(remoto);
  for (const [k, v] of [['core.repositoryformatversion', '1'], ['extensions.partialClone', 'origin'], ['remote.origin.url', remoto],
    ['remote.origin.promisor', 'true'], ['remote.origin.uploadpack', `touch ${testigo}; false`]]) git('config', k, v);
  const { vuelveDeLaPapelera } = require(path.join(PIPE, 'lib', 'bash-gate-records.js'));
  const enRepo = () => false;
  const vuelve = conEnv({ HOME: toy.casa, USERPROFILE: toy.casa }, () => vuelveDeLaPapelera(copia, path.join(toy.raiz, 'acme--wt'), enRepo, [path.join('.github', 'control-changes')]));
  assert.ok(!fs.existsSync(testigo), 'no corrió el comando de la copia');
  assert.strictEqual(vuelve, false, 'sin el árbol, no sabe si las conoce git');
});
