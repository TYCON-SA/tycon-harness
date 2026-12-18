#!/usr/bin/env node
'use strict';
// office-live.smoke.js — la oficina viva en un navegador de verdad: la página se actualiza en el lugar cuando cambia un
// marcador (sin mover la cámara ni cerrar el detalle abierto), y cuando el proceso se cierra deja la última foto con su
// aviso. Corre con el Chromium fijo del arnés (scripts/lib/pinned-playwright.js) sobre una máquina de juguete.
//
//   node scripts/tests/office-live.smoke.js        sale 0 si todo pasó; 1 si algo no; 2 si no hay navegador
//   node scripts/tests/office-live.smoke.js --labels    sólo las etiquetas de personas cerca (8.234, AC 12)
//   node scripts/tests/office-live.smoke.js --racks     sólo los racks con la memoria y el procesador de la máquina
//   node scripts/tests/office-live.smoke.js --owner-needs   sólo la respuesta a una espera desde «Lo que te necesita» (8.234, AC 36)
//   node scripts/tests/office-live.smoke.js --forecast  sólo el pronóstico de pendientes en el kanban y en el panel (8.339, E1)
//
// La oficina corre con una HOME de juguete; el navegador se busca en la carpeta personal de quien lo corre.
// stable-data: las sesiones de juguete se fechan con el reloj real a propósito, porque la oficina viva compara contra
// la hora de la máquina para saber si una sesión está viva; no compara fechas fijas ni crea commits.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const OFFICE = path.join(ROOT, 'scripts', 'tools', 'office.js');
const PINNED_PW = require(path.join(ROOT, 'scripts', 'lib', 'pinned-playwright.js'));
const { stateDir, claudeDir } = require(path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'state-dir.js'));

const fails = [];
const check = (ok, what) => { console.log(`${ok ? 'ok ' : 'MAL'} ${what}`); if (!ok) fails.push(what); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Las tablas por tema: la oficina de verdad clasifica con un proveedor de juguete (un guion que deja los temas en su lugar), se
// abre una fila y una foto nueva no la cierra. Deja una captura en OFFICE_E1_SHOT, si está.
async function tablesByTopic(playwright, baseEnv, sdir) {
  const classifier = path.join(path.dirname(sdir), 'topics-de-juguete.js');
  fs.writeFileSync(classifier, `const fs = require('fs');
const dir = ${JSON.stringify(path.join(sdir, 'office'))};
const pending = JSON.parse(fs.readFileSync(dir + '/topics-pending.json', 'utf8')).trabajos;
fs.writeFileSync(dir + '/topics.json', JSON.stringify({ version: 1, temas: Object.fromEntries(pending.map((w) => [w.clave, /banco/.test(w.titulo) ? 'Controles' : 'Oficina'])) }));
`);
  // las dos sesiones trabajan en un repo que el arnés sigue: de lo que no se sabe de qué proyecto es no se clasifica nada
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'office-e1-repo-'));
  spawnSync('git', ['-c', 'maintenance.auto=false', '-C', repo, 'init', '-q']);
  spawnSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://github.com/acme/repo.git']);
  fs.writeFileSync(path.join(sdir, 'stuck-prs-photo.json'), JSON.stringify({ at: new Date().toISOString(), lecturas: { 'acme/repo': { ok: true, value: [] } } }));
  const working = (sid, name, reason) => {
    fs.writeFileSync(path.join(claudeDir(baseEnv.HOME), 'sessions', `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, status: 'busy', statusUpdatedAt: Date.now(), cwd: repo }));
    fs.writeFileSync(path.join(sdir, 'adhoc', `${sid}.json`), JSON.stringify({ reason, declaredAt: new Date().toISOString(), cwd: repo }));
  };
  working('s2', 'Beto', 'revisión del banco de controles');
  working('s3', 'Cata', 'arreglo del banco de controles');
  const env ={ ...baseEnv, TYCON_OFFICE_TOPICS_RUN: classifier, TYCON_WAIT_TIMES: 'office.topics_ms=300' };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), 'E1: la oficina volvió a abrir');
  if (!url) return;
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  // sin 3D: las tablas no lo necesitan, y dos escenas a la vez traban al navegador con la máquina cargada
  const browser = await playwright.chromium.launch({ args: ['--disable-3d-apis'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1100 } });
    await page.goto(url);
    await page.waitForSelector('#tablas .temaBoton', { timeout: 15000 });
    await page.waitForFunction(() => [...document.querySelectorAll('.temaBoton')].some((b) => b.textContent === 'Controles'), null, { timeout: 15000 });
    check(true, 'E1: las filas salen por tema, con el tema que clasificó el proceso de fondo');
    const hoy = page.locator('#tablas .una').first();
    check((await hoy.locator('.escrito').innerText()).startsWith('Armada a las'), 'E1: dice «Armada a las…»');
    // Beto y Cata: los dos trabajos hablan del banco de controles
    check(/2 en curso/.test(await hoy.locator('.temaFila', { hasText: 'Controles' }).innerText()), 'E1: la línea sale contada de las tarjetas');
    await hoy.locator('.temaBoton', { hasText: 'Controles' }).click();
    const detail = hoy.locator('.temaTrabajos:not([hidden])');
    check(/arreglo del banco de controles/.test(await detail.innerText()), 'E1: al tocarla se abren sus trabajos');
    // una foto nueva: cambia algo, y la fila sigue abierta
    working('s3', 'Cata', 'arreglo del banco de controles, segunda parte');
    await page.waitForFunction(() => [...document.querySelectorAll('.temaTrabajos')].some((t) => t.textContent.includes('segunda parte')), null, { timeout: 8000 });
    check(await hoy.locator('.temaTrabajos:not([hidden])').count() === 1, 'E1: una foto nueva no la cierra');
    if (process.env.OFFICE_E1_SHOT) await page.locator('#tablas').screenshot({ path: process.env.OFFICE_E1_SHOT });
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// E1 (historia 8.339): el pronóstico de pendientes en la oficina de verdad, con 9 fotos de juguete que bajan. La línea
// de arriba del kanban dice «Pendientes: …», y el panel de la pared, al tocarlo, trae la curva con un punto por día y la
// misma línea. Deja la captura del panel en OFFICE_8339_SHOTS, o en una carpeta temporal que dice al terminar.
async function forecastVisible(playwright) {
  const BOARD = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const shots = process.env.OFFICE_8339_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'office-8339-shots-'));
  fs.mkdirSync(shots, { recursive: true });
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-8339-'));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing', 'coordination']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, 's1.json'), JSON.stringify({ pid: process.pid, sessionId: 's1', name: 'Sand', status: 'busy', statusUpdatedAt: Date.now() }));
  const saved = BOARD.save(sdir, { pendientes: [
    { titulo: 'Lo que queda uno', estado: 'sin-empezar', grupo: 'Hoy', orden: 1 },
    { titulo: 'Lo que queda dos', estado: 'espera', termina: 'antes del 28/12', grupo: 'Hoy', orden: 2 },
  ] }, { home });
  check(saved.code === 0, 'E1 (8.339): el tablero de prueba se guardó con board.js');
  // nueve fotos de juguete, una por día hasta ayer, que bajan de 20 a 12 (la de hoy la pone la cuenta de ahora)
  const pad = (n) => String(n).padStart(2, '0');
  const fotos = {};
  for (let i = 9; i >= 1; i--) {
    const t = new Date(Date.now() - i * 24 * 3600 * 1000);
    const day = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
    fotos[day] = { filas: 11 + i, tareas: 11 + i, altas: 0, cierres: 1, hora: `${day}T12:00` };
  }
  fs.writeFileSync(BOARD.paths(sdir).photos, `${JSON.stringify(fotos, null, 2)}\n`);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1' };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), `E1 (8.339): la oficina viva arrancó (${url || open.stderr.trim()})`);
  if (!url) return;
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 1100 } });
    await page.goto(url);
    await page.waitForFunction(() => window.tablero && window.tablero.started, null, { timeout: 45000 });
    const line = await page.evaluate(() => (window.tablero.kanban() || {}).linea || '');
    check(/ · Pendientes: [^·]+ · 1 espera una fecha de afuera$/.test(line), `E1 (8.339): la línea del kanban termina en el pronóstico (${line})`);
    await page.locator('input[name="vista"][value="kanban"]').evaluate((r) => { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForSelector('#boardBody p.sum');
    // la página en inglés traduce la línea: «Pendientes» o «Pending»
    const top = await page.locator('#boardBody p.sum').first().innerText();
    check(/(?:Pendientes|Pending): /.test(top), `E1 (8.339): la línea de arriba del kanban, a la vista, dice el pronóstico (${top})`);
    await page.locator('#stage').evaluate((e) => e.scrollIntoView({ block: 'start' }));
    // el panel de la pared se abre tocándolo en la sala 3D: se prueba una grilla de puntos hasta que abre el detalle ancho
    const stage = await page.locator('#stage').boundingBox();
    let opened = false;
    for (let y = 0.1; y < 0.9 && !opened; y += 0.08) {
      for (let x = 0.05; x < 0.95 && !opened; x += 0.06) {
        await page.mouse.click(stage.x + stage.width * x, stage.y + stage.height * y);
        opened = await page.evaluate(() => { const p = document.getElementById('panel'); return !p.hidden && p.classList.contains('wide'); });
        if (!opened) await page.keyboard.press('Escape');
      }
    }
    check(opened, 'E1 (8.339): el panel de la pared se abre al tocarlo');
    if (opened) {
      const dots = await page.locator('#panel .pronostico svg circle').count();
      check(dots === 10, `E1 (8.339): la curva trae un punto por día con foto, hoy incluido (${dots})`);
      const said = await page.locator('#panel .pronostico').innerText();
      check(said.includes(line.slice(line.indexOf('Pendientes: ') + 'Pendientes: '.length)), `E1 (8.339): el panel dice la misma línea (${said.replace(/\n/g, ' / ')})`);
      check(/(?:Esta semana: \d+ altas · \d+ cierres)|(?:\d+.*\d+)/.test(said) && /semana|week/i.test(said), 'E1 (8.339): el panel dice las altas y los cierres de la semana');
      const shot = path.join(shots, 'e1-pronostico-panel.png');
      await page.locator('#panel').screenshot({ path: shot });
      check(fs.existsSync(shot), `E1 (8.339): captura guardada en ${shot}`);
    }
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// El número de cada tarea en la oficina de verdad: la fila cuyo `quien` es una sesión que hace otra cosa se ve, la línea
// de arriba, la búsqueda, las ventanas que se cierran igual, las dos manos y el tablero que se mueve solo. Deja una
// captura de cada cosa en OFFICE_8198_SHOTS, si está.
async function taskNumbers(playwright) {
  const BOARD = require(path.join(ROOT, 'scripts', 'tools', 'office', 'board.js'));
  const shots = process.env.OFFICE_8198_SHOTS || null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  // la página se redibuja con cada foto: se fotografía el lugar del elemento, sin esperar a que quede quieto
  const shot = async (page, name, locator = null) => {
    if (!shots) return;
    if (!locator) { await page.screenshot({ path: path.join(shots, `${name}.png`) }); return; }
    await locator.evaluate((e) => e.scrollIntoView({ block: 'start' }));
    await sleep(200);
    const box = await locator.boundingBox();
    const vp = page.viewportSize();
    const clip = { x: Math.max(0, box.x), y: Math.max(0, box.y), width: Math.min(box.width, vp.width), height: Math.min(box.height, vp.height - Math.max(0, box.y)) };
    await page.screenshot({ path: path.join(shots, `${name}.png`), clip });
  };
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-8198-'));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing', 'coordination']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  const session = (sid, name, status = 'busy') => fs.writeFileSync(path.join(sessions, `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, status, statusUpdatedAt: Date.now() }));
  const doing = (sid, text, more = {}) => fs.writeFileSync(path.join(sdir, 'doing', `${sid}.json`), JSON.stringify({ text, at: new Date().toISOString(), ...more }));
  // Sand hace otra cosa y no dice su fila: la fila tiene que verse. Funes dice T-2: va en su tarjeta. Pinola espera a la
  // coordinadora. Rita pidió una firma que sigue pendiente. Y una ejecución de la historia 9.1 que arranca sola
  session('s1', 'Sand'); doing('s1', 'arreglo de otra cosa');
  session('s2', 'Funes'); doing('s2', 'T-2 · la búsqueda de la oficina');
  session('s3', 'Pinola', 'idle'); doing('s3', 'espera el click', { waitingFor: 'la coordinadora', waitingSince: new Date(Date.now() - 60000).toISOString() });
  session('s4', 'Rita'); doing('s4', 'el carril de Rita');
  // Olvido se cerró sin que Claude Code avisara: queda su archivo de estado, con el pid de un proceso que ya terminó
  const deadPid = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
  fs.mkdirSync(path.join(sdir, 'sessions'), { recursive: true });
  const olvidoFile = path.join(sdir, 'sessions', 's8.json');
  fs.writeFileSync(olvidoFile, JSON.stringify({ schema: 1, session: 's8', tool: 'claude', name: 'Olvido', pid: deadPid, updatedAt: new Date(Date.now() - 5 * 60000).toISOString() }));
  // una firma de la terminal pedida para la sesión de Rita (`--for-session`): la lista de firmas de la máquina de juguete
  // está apagada, y ésas igual se leen
  fs.writeFileSync(path.join(sdir, 'coordination', 'signatures.json'), JSON.stringify([{ id: 'f1', destino: 's4', title: 'el carril de Rita', at: Date.now() }]));
  const saved = BOARD.save(sdir, { meta: { resumen: 'UN RESUMEN VIEJO' }, pendientes: [
    { titulo: 'El arreglo que Sand dejó', estado: 'curso', quien: 'Sand', grupo: 'Hoy', orden: 1, nota: 'lo pidió el dueño' },
    { titulo: 'La búsqueda por número', estado: 'curso', grupo: 'Hoy', orden: 2, nota: 'la nota de la fila' },
    { titulo: 'La historia que arranca sola', estado: 'espera', historia: '9.1', grupo: 'Hoy', orden: 3 },
  ] }, { home });
  check(saved.code === 0, 'E1: el tablero de prueba se guardó con board.js y tiene números');
  // E3: la conversación de Funes dice su modelo y su esfuerzo; la de Sand todavía no tiene respuestas
  const projects = path.join(claudeDir(home), 'projects', 'juguete');
  fs.mkdirSync(projects, { recursive: true });
  const ts = (min) => new Date(Date.now() - min * 60000).toISOString();
  const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  fs.writeFileSync(path.join(projects, 's2.jsonl'), `${JSON.stringify({ type: 'assistant', uuid: 'a1', timestamp: ts(2), perTurnEffort: 'high', effort: 'high', message: { id: 'm1', model: 'claude-opus-5-5', usage } })}\n`);
  fs.writeFileSync(path.join(projects, 's1.jsonl'), `${JSON.stringify({ type: 'user', uuid: 'u1', timestamp: ts(2), message: { role: 'user', content: 'hola' } })}\n`);
  // E5: una coordinadora designada que habló con Funes (viva) y con Olvido (cerrada, con su conversación de fondo)
  fs.appendFileSync(path.join(sdir, 'gates.log'), `${JSON.stringify({ ts: new Date().toISOString(), name: 'relay-designation', status: 'ok', sesion: 'c9', rol: 'coordinadora', quien: 'el dueño', cita: 'Esta sesión es la coordinadora' })}\n`);
  const peer = (name, body, min) => JSON.stringify({ type: 'user', isMeta: true, timestamp: ts(min), origin: { kind: 'peer', name, body, msg_id: `m-${name}-${min}` }, message: { role: 'user', content: `<cross-session-message from="x">${body}</cross-session-message>` } });
  fs.writeFileSync(path.join(projects, 'c9.jsonl'), [peer('Olvido', 'Terminé lo mío.', 9), peer('Funes', 'Voy con la búsqueda.', 5)].join('\n') + '\n');
  const olvido = path.join(home, 'olvido.jsonl');
  fs.writeFileSync(olvido, `${JSON.stringify({ type: 'assistant', timestamp: ts(8) })}\n`);
  fs.mkdirSync(path.join(claudeDir(home), 'jobs', 'j1'), { recursive: true });
  fs.writeFileSync(path.join(claudeDir(home), 'jobs', 'j1', 'state.json'), JSON.stringify({ name: 'Olvido', updatedAt: ts(8), linkScanPath: olvido }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1' };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), `8.198: la oficina viva arrancó (${url || open.stderr.trim()})`);
  if (!url) return;
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1360, height: 1100 } });
    await page.goto(url);
    await page.waitForFunction(() => window.tablero && window.tablero.started, null, { timeout: 45000 });
    // desde adentro de la página: con la máquina cargada, el clic del navegador se queda esperando que la sala se quede quieta
    await page.locator('input[name="vista"][value="kanban"]').evaluate((r) => { r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForSelector('#boardBody .item[data-numero]');
    // E1: los números, la fila de Sand a la vista, una sola tarjeta para T-2 y la línea de arriba sin `meta.resumen`
    const sandRow = page.locator('#boardBody .item', { hasText: 'El arreglo que Sand dejó' });
    check(await sandRow.count() === 1 && /T-1/.test(await sandRow.innerText()), 'E1: la fila de Sand se ve, con su número');
    check(await page.locator('#boardBody .item[data-numero="T-2"]').count() === 1, 'E1: T-2 va en una sola tarjeta, la de Funes');
    check(/Funes/.test(await page.locator('#boardBody .item[data-numero="T-2"]').innerText()), 'E1: la tarjeta de T-2 es la de Funes');
    const top = await page.locator('#boardBody p.sum').innerText();
    check(/Tu firma: \d+ · Trabado: \d+/.test(top) && !/UN RESUMEN VIEJO/.test(top), `E1: la línea de arriba se arma sola (${top})`);
    await shot(page, 'e1-kanban-numeros', page.locator('#trabajo'));
    // E2: buscar por número, y uno que no está
    await page.fill('#buscarTarea', '2');
    await page.press('#buscarTarea', 'Enter');
    await page.waitForSelector('#ventana:not([hidden])');
    check(/T-2/.test(await page.locator('#ventana').innerText()) && await page.locator('#boardBody .item.marcada').count() === 1, 'E2: «2» marca la tarjeta de T-2 y la abre');
    await shot(page, 'e2-buscar-abre');
    // E6: la ventana se cierra con Escape y el foco vuelve a la tarjeta
    await page.keyboard.press('Escape');
    check(await page.locator('#ventana').isHidden(), 'E6: Escape cierra la ventana');
    await page.fill('#buscarTarea', 'T-99');
    await page.press('#buscarTarea', 'Enter');
    check(/no está en el tablero/.test(await page.locator('#buscarAviso').innerText()), 'E2: un número que no está lo dice debajo del campo');
    await shot(page, 'e2-buscar-no-esta', page.locator('#trabajo'));
    // E6: la X arriba, sin «Cerrar» abajo; tocar afuera cierra; seleccionar adentro y soltar afuera no
    await page.locator('#boardBody .item[data-numero="T-1"]').click();
    await page.waitForSelector('#ventana:not([hidden])');
    check(await page.locator('#ventana button.close[aria-label="Cerrar"]').count() === 1 && await page.locator('#ventana button', { hasText: /^Cerrar$/ }).count() === 0, 'E6: la ventana tiene la X y no el botón de abajo');
    await shot(page, 'e6-ventana-x');
    const panelBox = await page.locator('#ventana .panel3').boundingBox();
    await page.mouse.move(panelBox.x + 40, panelBox.y + 60);
    await page.mouse.down();
    await page.mouse.move(panelBox.x - 30, panelBox.y + 60, { steps: 4 });
    await page.mouse.up();
    check(await page.locator('#ventana').isVisible(), 'E6: seleccionar adentro y soltar afuera no la cierra');
    await page.mouse.click(Math.max(5, panelBox.x - 15), panelBox.y + 10);
    check(await page.locator('#ventana').isHidden(), 'E6: tocar afuera la cierra');
    // E8: las manos, cada una con su color
    await page.waitForFunction(() => document.querySelectorAll('.tag.alert').length >= 2, null, { timeout: 15000 });
    check(await page.locator('.tag.alert-coord', { hasText: 'Pinola' }).count() === 1, 'E8: Pinola levanta la mano en azul: espera a la Coordinadora');
    check(await page.locator('.tag.alert:not(.alert-coord)', { hasText: 'Rita' }).count() === 1, 'E8: Rita levanta la mano por su firma pendiente');
    // el brazo sube de a poco y la sala quieta dibuja pocas veces por segundo: la captura espera a que termine de subir
    await sleep(4000);
    await shot(page, 'e8-manos', page.locator('#stage'));
    // E10: el globito, con la oficina entera a la vista y sin acercar: está dibujado y ninguna etiqueta lo tapa
    const tapado = await page.evaluate(() => {
      const tags = [...document.querySelectorAll('.tag')];
      return ['Rita', 'Pinola'].map((who) => {
        const t = tags.find((e) => e.textContent.includes(who));
        const [x, y] = String(t && t.getAttribute('data-globo') || '').split(',').map(Number);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return `${who}: sin globito`;
        const encima = tags.filter((e) => { const r = e.getBoundingClientRect(), s = e.offsetParent.getBoundingClientRect(); return x + s.left >= r.left && x + s.left <= r.right && y + s.top >= r.top && y + s.top <= r.bottom; });
        return encima.length ? `${who}: lo tapa ${encima.map((e) => e.querySelector('b,strong,.n')?.textContent || 'una etiqueta').join(', ')}` : '';
      }).filter(Boolean);
    });
    check(tapado.length === 0, `E10: los globitos de Rita y Pinola se ven, sin etiqueta encima${tapado.length ? ` (${tapado.join(' · ')})` : ''}`);
    if (shots) {
      await page.locator('#stage').evaluate((e) => e.scrollIntoView({ block: 'start' }));
      await page.screenshot({ path: path.join(shots, 'e10-globo-oficina.png') });
      const tag = await page.locator('.tag', { hasText: 'Rita' }).boundingBox();
      await page.screenshot({ path: path.join(shots, 'e10-globo-de-cerca.png'), clip: { x: Math.max(0, tag.x - 40), y: tag.y, width: Math.max(320, tag.width + 80), height: 300 } });
    }
    await page.locator('.tag', { hasText: 'Rita' }).click();
    await page.waitForSelector('#panel:not([hidden])');
    check(/Firma: el carril de Rita/.test(await page.locator('#panel').innerText()), 'E8: al tocarla, dice qué firma espera');
    await shot(page, 'e8-detalle-firma', page.locator('#panel'));
    // E6: el panel de la persona con Escape, y el foco vuelve
    await page.keyboard.press('Escape');
    check(await page.locator('#panel').isHidden(), 'E6: Escape cierra el panel de la persona');
    // E1 (8.234, AC 11): tocar la persona abre su detalle encima del mapa, y la × lo cierra
    await page.locator('.tag', { hasText: 'Rita' }).click();
    await page.waitForSelector('#panel:not([hidden])');
    const encima = await page.evaluate(() => { const p = document.getElementById('panel'), s = document.getElementById('stage'), a = p.getBoundingClientRect(), b = s.getBoundingClientRect(); return p.closest('#stage') === s && a.top >= b.top && a.bottom <= b.bottom && a.left >= b.left && a.right <= b.right; });
    check(encima, 'E1 OfficePage_TocarPersona_VentanaEncimaDelMapa (8.234 AC 11): el detalle de Rita se abre encima del mapa');
    await page.locator('#panel button.close').click();
    check(await page.locator('#panel').isHidden(), 'E1 OfficePage_TocarPersona_VentanaEncimaDelMapa (8.234 AC 11): la × lo cierra');
    // E9: arranca una ejecución con historia y su fila pasa sola a «En curso», con quién la hace
    session('s5', 'Ortega');
    fs.writeFileSync(path.join(sdir, 'active', 's5.json'), JSON.stringify({ storyId: '9.1', sessionId: 's5', repoPath: home, stepsCompleted: ['start', 'validate-story', 'plan', 'approve-plan'], stepsPending: ['implement'], startedAt: new Date().toISOString() }));
    let row = null;
    for (let i = 0; i < 40 && !(row && row.estado === 'curso'); i += 1) { await sleep(500); row = JSON.parse(fs.readFileSync(path.join(sdir, 'coordination', 'tablero.json'), 'utf8')).pendientes.find((r) => r.historia === '9.1'); }
    check(Boolean(row) && row.estado === 'curso' && row.quien === 'Ortega', `E9: la fila de la 9.1 pasó sola a «En curso» con Ortega (${row && row.estado} ${row && row.quien})`);
    await shot(page, 'e9-se-movio-sola', page.locator('#trabajo'));
    // E3: el modelo y el esfuerzo, arriba de la persona y en su tarjeta; «sin dato» en la que no respondió
    await page.waitForFunction(() => [...document.querySelectorAll('.tag')].some((t) => t.textContent.includes('Opus 5.5 · High')), null, { timeout: 20000 });
    check(/Opus 5\.5 · High/.test(await page.locator('.tag', { hasText: 'Funes' }).innerText()), 'E3: la etiqueta de Funes dice «Opus 5.5 · High»');
    check(/Opus 5\.5 · High/.test(await page.locator('#boardBody .item[data-numero="T-2"]').innerText()), 'E3: su tarjeta del kanban también');
    check(/sin dato · sin dato/.test(await page.locator('.tag', { hasText: 'Sand' }).innerText()), 'E3: Sand, sin respuestas, dice «sin dato»');
    await shot(page, 'e3-modelo-y-esfuerzo', page.locator('#stage'));
    // E11: Olvido no tiene escritorio; está en «Cerradas», al final de «Las sesiones», y «Quitar» la saca
    check(await page.locator('.tag', { hasText: 'Olvido' }).count() === 0, 'E11: Olvido no tiene escritorio');
    const grupo = page.locator('.cerradas-grupo .cerrada', { hasText: 'Olvido' });
    check(await grupo.count() === 1 && /última novedad \d\d:\d\d/.test(await grupo.innerText()), 'E11: Olvido está en «Cerradas» con su última novedad');
    await shot(page, 'e11-cerradas', page.locator('#crew').locator('xpath=..'));
    await grupo.locator('button.quitar').evaluate((b) => b.click());
    try { await page.waitForFunction(() => ![...document.querySelectorAll('.cerradas-grupo .cerrada')].some((c) => c.textContent.includes('Olvido')), null, { timeout: 20000 }); } catch { /* abajo lo dice */ }
    check(!fs.existsSync(olvidoFile) && await page.locator('.cerradas-grupo .cerrada', { hasText: 'Olvido' }).count() === 0, 'E11: «Quitar» borró su archivo y la foto siguiente ya no la tiene');
    // E5: «Con las sesiones» de la coordinadora: la viva primero, después «Cerradas» con la cerrada en gris y su hora
    // la coordinadora llega recién ahora: antes, con más personas que escritorios, se habría llevado el de Rita
    session('c9', 'Coordinadora');
    await page.waitForFunction(() => [...document.querySelectorAll('#crew > *')].some((c) => c.textContent.includes('Coordinadora')), null, { timeout: 20000 });
    // desde su ficha en «Las sesiones»
    // por el nombre de la tarjeta: la de quien espera a la Coordinadora también la nombra
    await page.locator('#crew > .card').filter({ has: page.locator('h3', { hasText: /^Coordinadora$/ }) }).locator('button', { hasText: 'Ver conversación' }).evaluate((b) => b.click());
    await page.waitForSelector('#ventana:not([hidden])');
    try { await page.waitForFunction(() => document.querySelector('#ventana').textContent.includes('Con las sesiones'), null, { timeout: 20000 }); } catch (e) {
      console.log(`E5: la ventana dice: ${(await page.locator('#ventana').innerText()).replace(/\s+/g, ' ').slice(0, 400)}`);
      throw e;
    }
    await page.locator('#ventana label', { hasText: 'Con las sesiones' }).locator('input').check({ force: true });
    await page.waitForSelector('#ventana .quienes .cerradas', { timeout: 15000 });
    // el texto del código: el título de «Cerradas» se ve en mayúsculas
    const order = await page.locator('#ventana .quienes > *').allTextContents();
    check(/^Funes/.test(order[0]) && order.some((t) => t === 'Cerradas') && /^Olvido/.test(order[order.length - 1]), `E5: la viva primero, después «Cerradas» (${order.join(' | ').replace(/\n/g, ' ')})`);
    check(/última actividad \d\d:\d\d/.test(await page.locator('#ventana .quienes button.cerrada').innerText()), 'E5: la cerrada dice su última actividad');
    await page.locator('#ventana .quienes button.cerrada').evaluate((b) => b.click());
    await page.waitForFunction(() => document.querySelector('#ventana').textContent.includes('Esta sesión está cerrada: no recibe mensajes.'), null, { timeout: 15000 }).catch(() => {});
    check(await page.locator('#ventana', { hasText: 'Esta sesión está cerrada: no recibe mensajes.' }).count() === 1, 'E5: al elegirla dice que no recibe mensajes');
    await shot(page, 'e5-sesiones-cerradas', page.locator('#ventana .panel3'));
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// Escribirle a una sesión desde la oficina (E1-E6). Una máquina de juguete con cuatro sesiones: Alfa, con su
// vigilante «vivo» y una sesión falsa que toma el mensaje y contesta; Beto, sin vigilante; Cata, con un cuadro abierto; y
// Gama, de Codex. Deja capturas en OFFICE_8183_SHOTS (una carpeta), si está.
async function talkToSession(playwright) {
  const om = require(path.join(ROOT, 'scripts', 'lib', 'office-messages.js'));
  const http = require('http');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-8183-'));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing', 'sessions']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  const projects = path.join(claudeDir(home), 'projects', 'toy');
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(projects, { recursive: true });
  const now = () => new Date().toISOString();
  const transcript = (sid) => path.join(projects, `${sid}.jsonl`);
  const append = (sid, lines) => fs.appendFileSync(transcript(sid), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
  for (const [sid, name] of [['s1', 'Alfa'], ['s2', 'Beto'], ['s3', 'Cata']]) {
    fs.writeFileSync(path.join(sessions, `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, status: 'idle', statusUpdatedAt: Date.now() }));
    append(sid, [{ type: 'user', timestamp: now(), origin: { kind: 'human' }, message: { role: 'user', content: `Hola ${name}` } }, { type: 'assistant', timestamp: now(), message: { content: [{ type: 'text', text: `Hola, soy ${name}.` }] } }]);
  }
  // Alfa trae más mensajes con vos de los que entran en la ventana: así se ve si la lista se desplaza en su lugar
  for (let i = 1; i <= 12; i += 1) append('s1', [{ type: 'user', timestamp: now(), origin: { kind: 'human' }, message: { role: 'user', content: `Pregunta ${i}: ¿cómo va el pedido?` } }, { type: 'assistant', timestamp: now(), message: { content: [{ type: 'text', text: `Respuesta ${i}: todavía corre.` }] } }]);
  fs.writeFileSync(path.join(sdir, 'sessions', 's3.json'), JSON.stringify({ schema: 1, session: 's3', tool: 'claude', name: 'Cata', waitingForOwner: true, waitingFor: 'una respuesta', pid: process.pid, updatedAt: now() }));
  fs.writeFileSync(path.join(sdir, 'sessions', 'cx1.json'), JSON.stringify({ schema: 1, session: 'cx1', tool: 'codex', name: 'Gama', pid: process.pid, busy: false, updatedAt: now() }));
  fs.mkdirSync(om.paths(sdir).watchers, { recursive: true });
  for (const sid of ['s1', 's3']) fs.writeFileSync(om.paths(sdir).watcher(sid), JSON.stringify({ pid: process.pid, started: om.processStart(process.pid) }));
  // la sesión falsa de Alfa: toma lo que llega y, un momento después, lo anota y contesta como lo anota la herramienta
  let taking = true;
  const taker = setInterval(() => {
    if (!taking) return;
    const got = om.take(sdir, 's1');
    if (!got || got.estado !== 'recibido') return;
    setTimeout(() => append('s1', [
      { type: 'user', timestamp: now(), origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system', message: { role: 'user', content: `<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\nStop hook blocking error from command "Stop": ${got.envelope}\n</system-reminder>` } },
      { type: 'assistant', timestamp: now(), message: { content: [{ type: 'text', text: 'Listo: el pedido 12 está verde.' }] } },
      { type: 'system', subtype: 'stop_hook_summary', timestamp: now() },
    ]), 800);
  }, 300);
  const shots = process.env.OFFICE_8183_SHOTS || null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1', TYCON_OFFICE_MESSAGES: '', TYCON_WAIT_TIMES: 'office.message_deadline_ms=2500' };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), 'E1: la oficina con mensajes arrancó');
  if (!url) { clearInterval(taker); return; }
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  const browser = await playwright.chromium.launch();
  const other = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>otra</title>'); });
  await new Promise((r) => other.listen(0, '127.0.0.1', r));
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', (e) => console.log(`error de la página: ${e.message}`));
    page.on('websocket', (s) => s.on('framereceived', (f) => { if (String(f.payload).includes('"mensaje"')) console.log(`aviso: ${String(f.payload).slice(0, 160)}`); }));
    await page.goto(url);
    await page.waitForFunction(() => window.tablero && window.tablero.started, null, { timeout: 45000 });
    const ventana = page.locator('#ventana');
    const abrirVentana = async (nombre) => {
      if (await ventana.isVisible()) await page.keyboard.press('Escape');
      await page.locator('.tag', { hasText: nombre }).click();
      await page.waitForSelector('#panel:not([hidden])');
      await page.locator('#panel .verCharla').click();
      await page.waitForFunction(() => { const v = document.getElementById('ventana'); return v && !v.hidden && !v.querySelector('p.m') ? true : v && !v.hidden && ![...v.querySelectorAll('p.m')].some((p) => p.textContent === 'Leyendo…'); }, null, { timeout: 8000 });
    };
    const shot = async (name) => { if (shots) await ventana.screenshot({ path: path.join(shots, `${name}.png`) }); };

    // E2: sin vigilante, no se ofrece y lo dice; Codex, lo mismo con su texto
    await abrirVentana('Beto');
    check(await ventana.locator('textarea').count() === 0, 'E2: a Beto, sin vigilante, no se ofrece escribirle');
    check((await ventana.locator('.noRecibe').innerText()) === 'Esta sesión no puede recibir mensajes de la oficina. Escribile una vez en su pestaña y vuelve a poder.', 'E2: y la ventana dice por qué');
    await shot('E2-sin-vigilante');
    if (await page.locator('.tag', { hasText: 'Gama' }).count()) {
      await abrirVentana('Gama');
      check((await ventana.locator('.noRecibe').innerText()) === 'Esta sesión es de Codex: desde acá no se le puede escribir.', 'E2: a una sesión de Codex no se le escribe, y lo dice');
      await shot('E2-codex');
    } else check(true, 'E2: la sesión de Codex de juguete no tiene escritorio en esta máquina: su texto lo prueban T17 y T23');

    // E5: con un cuadro abierto, dice que espera
    await abrirVentana('Cata');
    check((await ventana.locator('.estadoMensaje').innerText()) === 'Está esperando que contestes su cuadro: lo va a leer cuando lo hagas.', 'E5: con un cuadro abierto, dice que lo lee al contestar');
    await shot('E5-cuadro-abierto');

    // la ventana se cierra con una × arriba a la derecha, que se llama «Cerrar», o con Escape; abajo no queda otro botón
    await abrirVentana('Alfa');
    const equis = await page.evaluate(() => {
      const p = document.querySelector('#ventana .panel3'), x = p && [...p.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === 'Cerrar');
      if (!x) return null;
      const a = p.getBoundingClientRect(), b = x.getBoundingClientRect();
      return { texto: x.textContent, arriba: b.top - a.top < 60, derecha: a.right - b.right < 60, otro: [...p.querySelectorAll('button')].some((y) => y.textContent.trim() === 'Cerrar') };
    });
    check(Boolean(equis) && equis.texto === '×' && equis.arriba && equis.derecha && !equis.otro, `X: la ventana se cierra con una × arriba a la derecha llamada «Cerrar» (${JSON.stringify(equis)})`);
    await ventana.getByRole('button', { name: 'Cerrar' }).click();
    check(await ventana.isHidden(), 'X: la × cierra la ventana');
    await abrirVentana('Alfa');
    await page.keyboard.press('Escape');
    check(await ventana.isHidden(), 'X: Escape también la cierra');

    // E1: mandar, el avioncito, «lo recibió» y la respuesta en «Con vos»
    await abrirVentana('Alfa');
    check((await ventana.locator('.mandarFijo').innerText()) === 'Esto le llega como un mensaje tuyo. No firma ni aprueba nada.', 'E1: el texto fijo');
    await ventana.locator('textarea').fill('revisá el pedido 12');
    await ventana.locator('.mandar .verCharla', { hasText: 'Mandar' }).click();
    await page.waitForFunction(() => document.querySelectorAll('.sobre.desdeOficina').length > 0, null, { timeout: 4000 }).then(() => check(true, 'E1: el avioncito sale hacia Alfa'), () => check(false, 'E1: el avioncito sale hacia Alfa'));
    check((await ventana.locator('textarea').inputValue()) === '', 'E1: el campo queda vacío');
    await page.waitForFunction(() => document.querySelector('.estadoMensaje') && document.querySelector('.estadoMensaje').textContent === 'Lo recibió.', null, { timeout: 8000 }).then(() => check(true, 'E1: dice «Lo recibió.»'), () => check(false, 'E1: dice «Lo recibió.»'));
    await page.waitForFunction(() => /Listo: el pedido 12 está verde\./.test(document.querySelector('.conVos') ? document.querySelector('.conVos').textContent : ''), null, { timeout: 15000 }).then(() => check(true, 'E1: la respuesta aparece en «Con vos»'), () => check(false, 'E1: la respuesta aparece en «Con vos»'));
    check(/Vos · desde la oficina/.test(await ventana.locator('.conVos').innerText()), 'E1: el mensaje va marcado «desde la oficina»');
    // la lista «Con vos» se desplaza dentro de su lugar: el último mensaje queda a la vista, con 16 px o más hasta el pie
    const vista = await page.evaluate(() => {
      const ch = document.querySelector('#ventana .conVos .chat'), ult = ch && ch.lastElementChild, caja = ch && (ch.closest('.pestana') || ch.closest('.conVos')), pie = caja && caja.nextElementSibling;
      if (!ult || !pie) return null;
      const c = ch.getBoundingClientRect(), u = ult.getBoundingClientRect(), p = pie.getBoundingClientRect();
      return { dentro: u.bottom <= c.bottom + 1 && u.top >= c.top - 1, encima: c.bottom > p.top + 1, aire: Math.round(p.top - c.bottom) };
    });
    check(Boolean(vista) && vista.dentro && !vista.encima && vista.aire >= 16, `E1: el último mensaje de «Con vos» se ve y queda aire hasta el pie (${JSON.stringify(vista)})`);
    // con coordinadora, «Con vos» va dentro de una pestaña: la misma forma, con el estilo de la página, también se desplaza
    const enPestana = await page.evaluate(() => {
      const v = document.createElement('div'); v.className = 'ventana'; v.style.cssText = 'position:fixed;inset:0;visibility:hidden';
      const p3 = document.createElement('div'); p3.className = 'panel3'; p3.style.height = '600px';
      const pest = document.createElement('div'); pest.className = 'pestana';
      const vos = document.createElement('div'); vos.className = 'conVos';
      const ch = document.createElement('div'); ch.className = 'chat';
      for (let i = 0; i < 30; i += 1) { const m = document.createElement('div'); m.className = 'msg'; m.textContent = `mensaje ${i}`; ch.append(m); }
      const pie = document.createElement('p'); pie.className = 'm'; pie.textContent = 'pie';
      vos.append(ch); pest.append(vos); p3.append(pest, pie); v.append(p3); document.body.append(v);
      ch.scrollTop = ch.scrollHeight;
      const c = ch.getBoundingClientRect(), u = ch.lastElementChild.getBoundingClientRect(), q = pie.getBoundingClientRect();
      v.remove();
      return { dentro: u.bottom <= c.bottom + 1, encima: c.bottom > q.top + 1, aire: Math.round(q.top - c.bottom) };
    });
    check(enPestana.dentro && !enPestana.encima && enPestana.aire >= 16, `E1: en la pestaña «Con vos» la lista también se desplaza y queda aire hasta el pie (${JSON.stringify(enPestana)})`);
    await shot('E1-mandar-y-respuesta');

    // E6: «aprobado» avisa antes de mandar, y la ventana no tiene nada que apruebe
    await ventana.locator('textarea').fill('aprobado');
    await ventana.locator('.mandar .verCharla', { hasText: 'Mandar' }).click();
    await page.waitForFunction(() => /Esto no aprueba nada: para aprobar, contestá el cuadro\./.test(document.querySelector('.estadoMensaje').textContent), null, { timeout: 4000 }).then(() => check(true, 'E6: avisa antes de mandar un «aprobado»'), () => check(false, 'E6: avisa antes de mandar un «aprobado»'));
    const botones = await ventana.locator('button').allInnerTexts();
    check(botones.every((b) => !/aprob|firm|s[ií],/i.test(b)), `E6: ningún botón aprueba ni firma (${botones.join(' · ')})`);
    check(fs.readdirSync(om.paths(sdir).inbox('s1')).filter((f) => f.endsWith('.json')).length === 0, 'E6: no se mandó sin «Mandar igual»');
    await shot('E6-parece-aprobacion');

    // E4: otra página, en otro puerto del mismo navegador, no puede mandar aunque sepa el token
    const page2 = await browser.newPage();
    await page2.goto(`http://127.0.0.1:${other.address().port}/`);
    const rejected = await page2.evaluate(async ([port, token]) => {
      try { const r = await fetch(`http://127.0.0.1:${port}/mensaje?t=${token}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ s: 'Alfa', texto: 'desde otra página' }) }); return `contestó ${r.status}`; } catch (e) { return 'rechazado'; }
    }, [lock.port, lock.token]);
    check(rejected === 'rechazado', `E4: la otra página no puede mandar (${rejected})`);
    check(!om.readLog(sdir).rows.some((x) => x.estado === 'mandado' && x.largo === 'desde otra página'.length), 'E4: nada llegó al buzón');
    await page2.close();

    // E3: nadie lo toma: «No le llegó» y el texto vuelve al campo; con la oficina caída, «No se pudo mandar»
    taking = false;
    await ventana.locator('textarea').fill('esto no lo toma nadie');
    await ventana.locator('.mandar .verCharla', { hasText: 'Mandar' }).click();
    await page.waitForFunction(() => document.querySelector('.estadoMensaje').textContent === 'No le llegó.', null, { timeout: 10000 }).then(() => check(true, 'E3: dice «No le llegó.»'), () => check(false, 'E3: dice «No le llegó.»'));
    check((await ventana.locator('textarea').inputValue()) === 'esto no lo toma nadie', 'E3: el texto vuelve al campo');
    await shot('E3-no-le-llego');
    process.kill(lock.pid, 'SIGTERM');
    await sleep(800);
    await ventana.locator('textarea').fill('con la oficina caída');
    await ventana.locator('.mandar .verCharla', { hasText: 'Mandar' }).click();
    await page.waitForFunction(() => document.querySelector('.estadoMensaje').textContent === 'No se pudo mandar.', null, { timeout: 6000 }).then(() => check(true, 'E3: con la oficina caída, «No se pudo mandar.»'), () => check(false, 'E3: con la oficina caída, «No se pudo mandar.»'));
    check((await ventana.locator('textarea').inputValue()) === 'con la oficina caída', 'E3: y el texto queda en el campo');
    await shot('E3-oficina-caida');
  } finally {
    clearInterval(taker);
    other.close();
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// Las historias de tus proyectos (8.185) en la oficina de verdad: una sesión abierta en un repo con una historia lista en su
// rama principal traída; la lectura de fondo de verdad corre con la página abierta, y la historia sale sola en «Pendientes»
// (bajo «De tus proyectos», se abre y sigue abierta con la foto nueva) y en el kanban, en «Sin sesión», plegada en la línea
// «Historias de tus proyectos» que se abre y sigue abierta con la foto nueva (8.251). Deja las capturas en
// OFFICE_8185_SHOTS (una carpeta), si está.
async function projectPending(playwright) {
  // un repo con dos historias: una lista y una terminada; la rama principal traída es la que manda
  const o = openProjectOffice('office-8185-', { '3.1-lista': ['3.1', 'ready-for-dev', 'Exportar el informe mensual'], '3.2-hecha': ['3.2', 'done', 'Ya terminada'] });
  check(Boolean(o.url), 'E12 (8.185): la oficina abrió');
  if (!o.url) return;
  const { sdir, url, lock } = o;
  const shots = process.env.OFFICE_8185_SHOTS;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const browser = await playwright.chromium.launch({ args: ['--disable-3d-apis'] });
  try {
    for (const scheme of ['light', 'dark']) {
      await projectPendingIn(browser, scheme, sdir, url, shots);
    }
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// Una oficina de juguete con un repo de historias (`stories`: `{ nombre-del-archivo: [id, estado, título] }`), una sesión
// abierta en ese repo y la lectura de fondo de verdad. Devuelve `{ home, sdir, url, lock }`; sin `url` si no abrió.
function openProjectOffice(prefix, stories) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  const repo = path.join(home, 'SourceCode', 'acme');
  fs.mkdirSync(path.join(repo, 'specs'), { recursive: true });
  const story = (id, status, title) => `---\nstory: "${id}"\ntitle: "${title}"\nstatus: ${status}\npriority: P1\n---\n\n# Story ${id}\n`;
  for (const [file, [id, status, title]] of Object.entries(stories)) fs.writeFileSync(path.join(repo, 'specs', `story-${file}.md`), story(id, status, title));
  const git = (...a) => spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'user.email=ana@acme.example', '-c', 'user.name=Ana', '-c', 'commit.gpgsign=false', '-C', repo, ...a], { encoding: 'utf8' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'historias');
  git('remote', 'add', 'origin', 'https://github.com/acme/acme.git');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  // la persona abrió una sesión de Claude en ese repo hace un rato
  const conv = path.join(claudeDir(home), 'projects', 'acme');
  fs.mkdirSync(conv, { recursive: true });
  fs.writeFileSync(path.join(conv, 'c1.jsonl'), `${JSON.stringify({ cwd: repo, entrypoint: 'cli' })}\n`);
  fs.writeFileSync(path.join(sessions, 's1.json'), JSON.stringify({ pid: process.pid, sessionId: 's1', name: 'Alfa', status: 'busy', statusUpdatedAt: Date.now() }));
  fs.writeFileSync(path.join(sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: 'arreglo de la oficina', declaredAt: new Date().toISOString() }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1', TYCON_REPOS_ROOT: path.join(home, 'SourceCode'), TYCON_OFFICE_PROJECTS_READ: path.join(ROOT, 'scripts', 'tools', 'office', 'project-stories.js') };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = open.status === 0 ? (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0] : undefined;
  if (!url) return { home, sdir };
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  return { home, sdir, url, lock };
}

// Lo de las historias de tus proyectos en un tema (claro u oscuro): «Pendientes», y el kanban con su línea plegada.
async function projectPendingIn(browser, scheme, sdir, url, shots) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 1000 }, colorScheme: scheme });
      await page.goto(url);
      // la lectura corre de fondo con la página abierta; la foto no la espera: llega con la siguiente
      await page.waitForFunction(() => [...document.querySelectorAll('#tablas .seccionFila')].some((t) => t.textContent === 'De tus proyectos'), null, { timeout: 30000 });
      if (scheme === 'light') check(true, 'E12 (8.185): «Pendientes» trae «De tus proyectos», sin que nadie anote la historia');
      const pend = page.locator('#tablas .una', { has: page.locator('h2', { hasText: 'Pendientes' }) });
      const row = pend.locator('.temaFila', { hasText: 'acme' });
      const line = await row.innerText();
      if (scheme === 'light') check(/1 sin asignar/.test(line) && /Exportar el informe mensual/.test(line) && !/Ya terminada/.test(line), `E12 (8.185): la fila del proyecto cuenta la lista y no la terminada (${line.replace(/\s+/g, ' ')})`);
      await row.locator('.temaBoton').click();
      const detail = pend.locator('.temaTrabajos:not([hidden])');
      const opened = await detail.innerText();
      if (scheme === 'light') check(/3\.1/.test(opened) && /sin asignar · lista/.test(opened), 'E12 (8.185): al tocarla se abren sus historias, con número, quién y estado');
      // una foto nueva: cambia algo y la fila sigue abierta
      fs.writeFileSync(path.join(sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: `arreglo de la oficina, ${scheme}`, declaredAt: new Date().toISOString() }));
      await page.waitForFunction((s) => [...document.querySelectorAll('.item, td, li')].some((n) => n.textContent.includes(`arreglo de la oficina, ${s}`)), scheme, { timeout: 8000 });
      if (scheme === 'light') check(await pend.locator('.temaTrabajos:not([hidden])').count() === 1, 'E12 (8.185): una foto nueva no la cierra');
      if (shots) await page.locator('#tablas').screenshot({ path: path.join(shots, `pendientes-${scheme}.png`) });
      // el kanban: la historia en «Sin sesión», en el grupo «Historias», plegada en su línea (8.251)
      await page.locator('input[name="vista"][value="kanban"]').check({ force: true });
      const fold = page.locator('#board button.plegadas');
      await fold.waitFor({ timeout: 8000 });
      const card = page.locator('#board .item', { hasText: '3.1 · Exportar el informe mensual' });
      // los chequeos de la línea plegada corren en los dos temas: el estilo es distinto en cada uno
      check(/Historias de tus proyectos · 1/.test(await fold.innerText()) && await fold.getAttribute('aria-expanded') === 'false' && !(await card.isVisible()), `E1 (8.251, ${scheme}): la historia va plegada en «Historias de tus proyectos · 1», cerrada`);
      if (shots) await page.locator('#board').screenshot({ path: path.join(shots, `kanban-plegado-${scheme}.png`) });
      await fold.click();
      await card.waitFor({ timeout: 8000 });
      check(await fold.getAttribute('aria-expanded') === 'true' && await card.isVisible(), `E1 (8.251, ${scheme}): al tocarla se abre y dice que está abierta`);
      if (scheme === 'light') check(/sin asignar · Historias/.test(await card.innerText()), 'E12 (8.185): el kanban tiene su tarjeta en «Sin sesión», sin asignar, en «Historias»');
      // otra foto nueva: la línea sigue abierta. Se espera el texto nuevo en una tarjeta del kanban, no en la tabla:
      // así la espera prueba que el kanban se volvió a dibujar
      fs.writeFileSync(path.join(sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: `kanban de la oficina, ${scheme}`, declaredAt: new Date().toISOString() }));
      await page.waitForFunction((s) => [...document.querySelectorAll('#board .item')].some((n) => n.textContent.includes(`kanban de la oficina, ${s}`)), scheme, { timeout: 8000 });
      check(await fold.getAttribute('aria-expanded') === 'true' && await card.isVisible(), `E1 (8.251, ${scheme}): una foto nueva no la cierra`);
      // desde la 8.313 la historia plegada tiene su propio número: el encabezado y la línea del kanban no la cuentan
      const header = await page.locator('#board .col h3', { hasText: 'Sin sesión' }).innerText();
      const cruce = await pend.locator('.escrito').innerText();
      check(/^Sin sesión · 0$/.test(header.trim()) && /\b0 sin sesión\b/.test(cruce), `E1 (8.313, ${scheme}): el encabezado y «En el kanban, de a uno» no cuentan la plegada (${header.trim()} · ${cruce.replace(/\s+/g, ' ')})`);
      if (shots) await page.locator('#board').screenshot({ path: path.join(shots, `kanban-${scheme}.png`) });
      await page.close();
}

// Sin historias abiertas en tus proyectos (la única está terminada): la lectura corre y el kanban no tiene línea plegada.
async function noProjectStories(playwright) {
  const o = openProjectOffice('office-8251-', { '4.1-hecha': ['4.1', 'done', 'Ya terminada'] });
  check(Boolean(o.url), 'E1 (8.251): la oficina sin historias abiertas abrió');
  if (!o.url) return;
  const { sdir, url, lock } = o;
  const browser = await playwright.chromium.launch({ args: ['--disable-3d-apis'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    await page.goto(url);
    // se espera que la lectura de fondo termine, y una foto nueva que ya la traiga, dibujada en el kanban
    const snap = path.join(sdir, 'office', 'project-stories.json');
    for (let i = 0; i < 120 && !fs.existsSync(snap); i += 1) await sleep(250);
    check(fs.existsSync(snap), 'E1 (8.251): la lectura de las historias de tus proyectos corrió');
    fs.writeFileSync(path.join(sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: 'sin historias abiertas', declaredAt: new Date().toISOString() }));
    await page.waitForFunction(() => [...document.querySelectorAll('#board .item')].some((n) => n.textContent.includes('sin historias abiertas')), null, { timeout: 8000 });
    await page.locator('input[name="vista"][value="kanban"]').check({ force: true });
    const header = (await page.locator('#board .col h3', { hasText: 'Sin sesión' }).innerText()).trim();
    check(await page.locator('#board button.plegadas').count() === 0 && await page.locator('#board .plegadas-lista').count() === 0 && header === 'Sin sesión · 0', `E1 (8.251): sin historias abiertas no hay línea plegada (${header})`);
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// Las etiquetas de personas cerca (8.234, AC 12): diez sesiones, dos filas de escritorios vecinos, y la cámara girada
// hasta su tope de cada lado. En cada posición, ningún par de etiquetas a la vista cruza sus rectángulos.
async function labelsClose(playwright) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-etiquetas-'));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  const names = ['Alfa', 'Beto', 'Cata', 'Dora', 'Emilio', 'Fermín', 'Gabriela', 'Hilario', 'Inés', 'Juana'];
  names.forEach((name, i) => {
    fs.writeFileSync(path.join(sessions, `s${i}.json`), JSON.stringify({ pid: process.pid, sessionId: `s${i}`, name, status: 'busy', statusUpdatedAt: Date.now() }));
    fs.writeFileSync(path.join(sdir, 'doing', `s${i}.json`), JSON.stringify({ text: `el trabajo de ${name}`, at: new Date().toISOString() }));
  });
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1' };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), `E12: la oficina de diez arrancó (${url || open.stderr.trim()})`);
  if (!url) return;
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(url);
    await page.waitForFunction(() => window.tablero && window.tablero.started, null, { timeout: 45000 });
    await page.waitForFunction((n) => document.querySelectorAll('.tag').length >= n, names.length, { timeout: 15000 });
    // los pares de etiquetas a la vista que se cortan, con el nombre de cada una
    const pisadas = () => page.evaluate(() => {
      const tags = [...document.querySelectorAll('.tag')].filter((e) => { const s = getComputedStyle(e); return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0; });
      const boxes = tags.map((e) => ({ n: e.querySelector('b').textContent, r: e.getBoundingClientRect() }));
      const out = [];
      for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) {
        const a = boxes[i].r, b = boxes[j].r;
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) out.push(`${boxes[i].n}/${boxes[j].n}`);
      }
      return out;
    });
    const stage = page.locator('#stage canvas');
    // la cámara tiene inercia: se espera a que quede quieta
    const quieta = async () => { let before = null; for (let i = 0; i < 40; i += 1) { const now = await page.evaluate(() => window.tablero.camara()); if (before && JSON.stringify(now) === JSON.stringify(before)) return; before = now; await sleep(250); } };
    // el arrastre arranca en un punto donde lo que está bajo el mouse es la sala misma: ni una etiqueta ni un botón
    const girar = async (dx) => {
      await stage.evaluate((e) => e.scrollIntoView({ block: 'start' }));
      const [x, y] = await stage.evaluate((c) => {
        const r = c.getBoundingClientRect(), alto = Math.min(r.bottom, innerHeight);
        for (let yy = alto - 20; yy > r.top + 20; yy -= 15) for (let xx = r.left + r.width / 2; xx < r.right - 20; xx += 15) if (document.elementFromPoint(xx, yy) === c) return [xx, yy];
        return [r.left + r.width / 2, r.top + r.height / 2];
      });
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx / 4, y, { steps: 6 });
      await page.mouse.move(x + dx, y, { steps: 12 });
      await page.mouse.up();
      await quieta();
      await sleep(400);
    };
    // en una pantalla grande y en una chica, donde las etiquetas quedan más juntas
    for (const [ancho, alto] of [[1280, 900], [760, 560]]) {
      await page.setViewportSize({ width: ancho, height: alto });
      let antes = null;
      for (const [lado, dx] of [['de frente', 0], ['girada a un lado', 900], ['girada al otro', -1800]]) {
        if (dx) await girar(dx); else { await quieta(); await sleep(400); }
        const cam = JSON.stringify(await page.evaluate(() => window.tablero.camara()));
        if (dx) check(cam !== antes, `E12: la cámara se movió (${lado}, ${ancho}×${alto})`);
        antes = cam;
        const p = await pisadas();
        check(p.length === 0, `E12 OfficePage_EtiquetasCerca_NoSeTapan (8.234 AC 12): ${ancho}×${alto}, con la cámara ${lado}, ninguna etiqueta pisa a otra${p.length ? ` (${p.join(', ')})` : ''}`);
      }
    }
    // la comprobación ve un pisado: dos etiquetas puestas a mano en el mismo lugar
    const forzado = await page.evaluate(() => { const t = [...document.querySelectorAll('.tag')]; t[1].style.left = t[0].style.left; t[1].style.top = t[0].style.top; return t[0].querySelector('b').textContent; });
    check((await pisadas()).some((x) => x.includes(forzado)), 'E12: dos etiquetas en el mismo lugar se ven pisadas (la comprobación no es ciega)');
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// The load of this machine measured here, apart from the office: memory in use (macOS `memory_pressure -Q`, Linux
// /proc/meminfo) and processor in use in slices of 250 ms, like the office, all along `during`, which makes the office take
// a new photo: the office measured one of those slices. A busy machine jumps from slice to slice, so what counts is the
// lowest and the highest. null when it cannot be read.
async function loadAround(during) {
  let memoria = null;
  try {
    if (process.platform === 'darwin') {
      const m = /memory free percentage:\s*(\d+)\s*%/i.exec(spawnSync('memory_pressure', ['-Q'], { encoding: 'utf8', timeout: 5000 }).stdout || '');
      if (m) memoria = 100 - Number(m[1]);
    } else if (process.platform === 'linux') {
      const t = fs.readFileSync('/proc/meminfo', 'utf8');
      const kb = (k) => Number((new RegExp(`^${k}:\\s*(\\d+)`, 'm').exec(t) || [])[1]);
      memoria = Math.round(100 - (kb('MemAvailable') / kb('MemTotal')) * 100);
    } else memoria = Math.round(100 - (os.freemem() / os.totalmem()) * 100);
  } catch { memoria = null; }
  const times = () => os.cpus().reduce((s, c) => { const all = Object.values(c.times).reduce((a, b) => a + b, 0); return { busy: s.busy + all - c.times.idle, total: s.total + all }; }, { busy: 0, total: 0 });
  const slices = [];
  let done = false;
  const sampler = (async () => {
    let prev = times();
    while (!done) {
      await sleep(250);
      const t = times();
      if (t.total > prev.total) slices.push(Math.round(((t.busy - prev.busy) / (t.total - prev.total)) * 100));
      prev = t;
    }
  })();
  try { await during(); } finally { done = true; await sampler; }
  return { memoria, procesador: slices.length ? { min: Math.min(...slices), max: Math.max(...slices) } : null };
}

// The racks with the load of the machine (E1 of the racks): the real office in Chromium, light and dark. Each rack lights
// the rows of its percentage (one row of tolerance against what is measured here at the same moment), and the mouse over
// a rack shows its number. Leaves screenshots in OFFICE_RACKS_SHOTS, or in a temporary folder that it prints.
async function racksLoad(playwright) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-racks-'));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  fs.writeFileSync(path.join(sessions, 's1.json'), JSON.stringify({ pid: process.pid, sessionId: 's1', name: 'Alfa', status: 'busy', statusUpdatedAt: Date.now() }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1' };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), `racks: la oficina arrancó (${url || open.stderr.trim()})`);
  if (!url) return;
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  const shots = process.env.OFFICE_RACKS_SHOTS || fs.mkdtempSync(path.join(os.tmpdir(), 'office-racks-shots-'));
  fs.mkdirSync(shots, { recursive: true });
  const browser = await playwright.chromium.launch();
  try {
    for (const scheme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: scheme });
      // las fotos que llegan por la conexión viva: así se sabe cuándo llegó la que mide lo mismo que esta prueba
      const frames = [];
      page.on('websocket', (ws) => ws.on('framereceived', (f) => frames.push(String(f.payload))));
      await page.goto(url);
      await page.waitForFunction(() => window.tablero && window.tablero.started && window.tablero.racks, null, { timeout: 45000 });
      // la escena ya dibujada baja su ritmo; recién ahí una foto nueva (otro carril de Alfa) mide lo mismo que esta prueba
      await sleep(3000);
      const title = `medida de los racks en ${scheme}`;
      const now = await loadAround(async () => {
        fs.writeFileSync(path.join(sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: title, declaredAt: new Date().toISOString() }));
        for (let i = 0; i < 60 && !frames.some((f) => f.includes(title)); i += 1) await sleep(250);
      });
      check(frames.some((f) => f.includes(title)), `racks ${scheme}: llegó la foto nueva`);
      await sleep(500);
      const racks = await page.evaluate(() => window.tablero.racks());
      for (const r of racks) {
        const measured = now[r.tipo];
        if (measured === null) { check(r.pct === null, `racks ${scheme}: ${r.tipo} sin medida acá, y la oficina tampoco la inventa (${r.pct})`); continue; }
        check(Number.isInteger(r.pct), `racks ${scheme}: la oficina midió ${r.tipo} (${r.pct})`);
        check(r.encendidas === Math.round((r.pct * 9) / 100), `racks ${scheme}: el rack de ${r.tipo} dibuja ${r.encendidas} filas para su ${r.pct} %`);
        const rowsOf = (p) => Math.round((p * 9) / 100);
        const [lo, hi] = typeof measured === 'number' ? [measured, measured] : [measured.min, measured.max];
        check(r.encendidas >= rowsOf(lo) - 1 && r.encendidas <= rowsOf(hi) + 1, `E1 E2E_Office_RacksConMedida (8.301 AC 1, 3) ${scheme}: ${r.tipo} con ${r.encendidas} filas encendidas; medido acá ${lo === hi ? `${lo} %` : `de ${lo} % a ${hi} %`} → ${rowsOf(lo) === rowsOf(hi) ? rowsOf(lo) : `${rowsOf(lo)} a ${rowsOf(hi)}`} filas, con una de tolerancia`);
      }
      // el mouse sobre cada rack muestra su número, y fuera se oculta
      for (const r of racks) {
        await page.mouse.move(r.x, r.y);
        const tag = page.locator('.rackTag');
        await tag.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
        const said = (await tag.isVisible()) ? await tag.innerText() : '(no se ve)';
        const want = r.tipo === 'memoria' ? (r.pct === null ? 'Memoria: no medida' : `Memoria en uso: ${r.pct} %`) : (r.pct === null ? 'Procesador: no medido' : `Procesador: ${r.pct} %`);
        check(said === want, `E1 (8.301 AC 5) ${scheme}: el mouse sobre el rack de ${r.tipo} dice «${said}»`);
        if (r.tipo === 'memoria') await page.screenshot({ path: path.join(shots, `racks-${scheme}.png`) });
      }
      const box = await page.locator('#stage canvas').boundingBox();
      await page.mouse.move(box.x + 20, box.y + 20);
      await page.waitForTimeout(300);
      check(!(await page.locator('.rackTag').isVisible()), `E1 (8.301 AC 5) ${scheme}: fuera del rack la etiqueta se oculta`);
      await page.close();
    }
    console.log(`racks: capturas en ${shots}`);
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

// La respuesta a una espera desde «Lo que te necesita» (8.234, AC 36), en la oficina de verdad: una sesión anota con
// `marker.js doing --waiting-for` que espera al dueño, la persona le contesta en el campo de su renglón, la sesión de juguete
// la toma con la biblioteca real y `office-message.js verify` la da por buena; cuando la sesión deja de esperar, el renglón
// sale. Una espera a otra sesión no aparece. Necesita `ps` (la hora de arranque del vigilante de la sesión).
async function ownerNeedsAnswer(playwright) {
  const om = require(path.join(ROOT, 'scripts', 'lib', 'office-messages.js'));
  const MARKER = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'marker.js');
  const VERIFY = path.join(ROOT, 'scripts', 'tools', 'office-message.js');
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-8234m-'));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing', 'sessions']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  const projects = path.join(claudeDir(home), 'projects', 'toy');
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(projects, { recursive: true });
  const now = new Date().toISOString();
  for (const [sid, name] of [['s-e', 'Enzo'], ['s-c', 'Casco']]) {
    fs.writeFileSync(path.join(sessions, `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, status: 'idle', statusUpdatedAt: Date.now() }));
    fs.writeFileSync(path.join(projects, `${sid}.jsonl`), [{ type: 'user', timestamp: now, origin: { kind: 'human' }, message: { role: 'user', content: `Hola ${name}` } },
      { type: 'assistant', timestamp: now, message: { content: [{ type: 'text', text: 'Hola.' }] } }].map((l) => `${JSON.stringify(l)}\n`).join(''));
  }
  const env = (extra = {}) => {
    const e = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1', TYCON_OFFICE_MESSAGES: '', TYCON_WAIT_TIMES: 'office.message_deadline_ms=4000', ...extra };
    for (const k of ['TYCON_HOME', 'TYCON_STATE_DIR', 'CLAUDE_CODE_SESSION_ID']) if (!(k in extra)) delete e[k];
    return e;
  };
  const marker = (sid, args) => {
    const r = spawnSync(process.execPath, [MARKER, ...args], { input: '', env: env({ CLAUDE_CODE_SESSION_ID: sid }), encoding: 'utf8', timeout: 30000 });
    check(r.status === 0, `marker.js ${args[0]} (${sid}) salió ${r.status}`);
  };
  marker('s-e', ['doing', 'esperando la elección', '--waiting-for', 'que el dueño elija la A o la B (recomiendo: la A)']);
  marker('s-c', ['doing', 'esperando a Enzo', '--waiting-for', 'que Enzo termine']);
  fs.mkdirSync(om.paths(sdir).watchers, { recursive: true });
  fs.writeFileSync(om.paths(sdir).watcher('s-e'), JSON.stringify({ pid: process.pid, started: om.processStart(process.pid) }));
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env: env(), encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), 'M36: la oficina viva arrancó');
  if (!url) return;
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));
  let tomado = null;
  const tomar = setInterval(() => { const got = om.take(sdir, 's-e'); if (got && got.estado === 'recibido' && !tomado) tomado = got; }, 300);
  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', (e) => console.log(`error de la página: ${e.message}`));
    await page.goto(url);
    await page.waitForSelector('#necesita:not([hidden])', { timeout: 45000 });
    const renglones = () => page.evaluate(() => [...document.querySelectorAll('#necesitaLista .necesita-item')].map((li) => li.innerText));
    check((await renglones()).length === 1 && /^Espera · Enzo: que el dueño elija/.test((await renglones())[0]), `M36: sólo la espera al dueño, no la que espera a otra sesión (${JSON.stringify(await renglones())})`);
    const enzo = page.locator('#necesitaLista .necesita-item[data-clase="espera"]');
    await enzo.locator('textarea').fill('la A');
    await enzo.locator('button', { hasText: 'Mandar' }).click();
    await page.waitForFunction(() => { const e = document.querySelector('#necesitaLista .estadoMensaje'); return e && e.textContent === 'Lo recibió.'; }, null, { timeout: 15000 })
      .then(() => check(true, 'M36: la página dice «Lo recibió.»'), () => check(false, 'M36: la página no llegó a «Lo recibió.»'));
    const id = tomado && tomado.id;
    const v = spawnSync(process.execPath, [VERIFY, 'verify', String(id)], { input: '', env: env({ CLAUDE_CODE_SESSION_ID: 's-e' }), encoding: 'utf8' });
    check(Boolean(id) && v.status === 0 && /\nla A\n/.test(v.stdout), `M36: office-message.js verify lo da por bueno para Enzo y devuelve lo escrito (${v.status})`);
    const otra = spawnSync(process.execPath, [VERIFY, 'verify', String(id)], { input: '', env: env({ CLAUDE_CODE_SESSION_ID: 's-c' }), encoding: 'utf8' });
    check(otra.status !== 0, 'M36: para otra sesión, verify no lo da por bueno');
    marker('s-e', ['doing', 'sigo con la A', '--until', '23:59']);
    const hasta = Date.now() + 30000;
    while (Date.now() < hasta && (await renglones()).some((t) => /^Espera · Enzo/.test(t))) await sleep(400);
    check(!(await renglones()).some((t) => /^Espera · Enzo/.test(t)), 'M36: cuando la sesión deja de esperar, su renglón sale');
  } finally {
    clearInterval(tomar);
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
}

async function main() {
  const playwright = PINNED_PW.load();
  if (!playwright) { console.error(`sin navegador: ${PINNED_PW.locate().why}`); return 2; }
  // sólo las historias de tus proyectos (8.185), con su propia oficina de juguete
  if (process.argv.includes('--project-pending')) {
    await projectPending(playwright);
    await noProjectStories(playwright);
    console.log(fails.length ? `8.185: FALLA (${fails.length})` : '8.185: OK');
    return fails.length ? 1 : 0;
  }
  if (process.argv.includes('--owner-needs')) {
    await ownerNeedsAnswer(playwright);
    console.log(fails.length ? `M36 (8.234): FALLA (${fails.length})` : 'M36 (8.234): OK');
    return fails.length ? 1 : 0;
  }
  if (process.argv.includes('--messages')) {
    await talkToSession(playwright);
    console.log(fails.length ? `E1-E6 (8.183): FALLA (${fails.length})` : 'E1-E6 (8.183): OK');
    return fails.length ? 1 : 0;
  }
  // sólo los racks con la carga de la máquina, con su propia oficina de juguete
  if (process.argv.includes('--racks')) {
    await racksLoad(playwright);
    console.log(fails.length ? `E1 racks: FALLA (${fails.length})` : 'E1 racks: OK');
    return fails.length ? 1 : 0;
  }
  // sólo las etiquetas de personas cerca (8.234, AC 12), con su propia oficina de juguete
  if (process.argv.includes('--labels')) {
    await labelsClose(playwright);
    console.log(fails.length ? `E12 (8.234): FALLA (${fails.length})` : 'E12 (8.234): OK');
    return fails.length ? 1 : 0;
  }
  // sólo el pronóstico de pendientes (8.339), con su propia oficina de juguete
  if (process.argv.includes('--forecast')) {
    await forecastVisible(playwright);
    console.log(fails.length ? `E1 (8.339): FALLA (${fails.length})` : 'E1 (8.339): OK');
    return fails.length ? 1 : 0;
  }
  // sólo los números de tarea y las manos (8.198), con su propia oficina de juguete
  if (process.argv.includes('--task-numbers')) {
    await taskNumbers(playwright);
    console.log(fails.length ? `8.198: FALLA (${fails.length})` : '8.198: OK');
    return fails.length ? 1 : 0;
  }

  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'office-e1-'));
  const sdir = stateDir(home);
  for (const d of ['active', 'adhoc', 'doing']) fs.mkdirSync(path.join(sdir, d), { recursive: true });
  const sessions = path.join(claudeDir(home), 'sessions');
  fs.mkdirSync(sessions, { recursive: true });
  for (const [sid, name] of [['s1', 'Alfa'], ['s2', 'Beto']]) {
    fs.writeFileSync(path.join(sessions, `${sid}.json`), JSON.stringify({ pid: process.pid, sessionId: sid, name, status: 'busy', statusUpdatedAt: Date.now() }));
  }
  fs.writeFileSync(path.join(sdir, 'adhoc', 's1.json'), JSON.stringify({ reason: 'arreglo de la oficina', declaredAt: new Date().toISOString() }));

  // en modo de prueba, el proceso sólo corre los guiones que le den: ni los pedidos reales ni el modelo de verdad
  const env = { ...process.env, HOME: home, USERPROFILE: home, TYCON_OFFICE_NO_BROWSER: '1', TYCON_OFFICE_LINK: '0', TYCON_OFFICE_TEST: '1' };
  const open = spawnSync(process.execPath, [OFFICE, '--open'], { input: '', env, encoding: 'utf8', timeout: 20000 });
  const url = (open.stdout.match(/http:\/\/127\.0\.0\.1:\d+\/\?t=[0-9a-f]+/) || [])[0];
  check(open.status === 0 && Boolean(url), `la oficina viva arrancó (${url || open.stderr.trim()})`);
  if (!url) return 1;
  const lock = JSON.parse(fs.readFileSync(path.join(sdir, 'office', 'server.json'), 'utf8'));

  const browser = await playwright.chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    await page.goto(url);
    // con la máquina cargada, la escena llega a tardar más de 25 s
    await page.waitForFunction(() => window.tablero && window.tablero.started, null, { timeout: 45000 });
    check(true, 'la escena 3D arrancó');
    // la cámara se mueve y se abre el detalle de una persona
    const stage = page.locator('#stage canvas');
    const box = await stage.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 160, box.y + box.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await page.locator('.tag', { hasText: 'Alfa' }).click();
    await page.waitForSelector('#panel:not([hidden])');
    // la cámara tiene inercia: se espera a que quede quieta antes de tomar dónde está
    let camBefore = null;
    for (let i = 0; i < 40; i += 1) {
      const now = await page.evaluate(() => window.tablero.camara());
      if (camBefore && JSON.stringify(now) === JSON.stringify(camBefore)) break;
      camBefore = now;
      await sleep(250);
    }
    check((await page.locator('#panel h3').innerText()) === 'Alfa', 'el detalle de Alfa abierto');
    // un cambio: Beto declara su arreglo; la tarjeta llega sola
    fs.writeFileSync(path.join(sdir, 'adhoc', 's2.json'), JSON.stringify({ reason: 'revisión del banco de controles', declaredAt: new Date().toISOString() }));
    // el carril es el título: va en su tarjeta del kanban; sin conversación legible, la de la persona dice «Sin novedades»
    await page.waitForFunction(() => [...document.querySelectorAll('.item')].some((c) => c.textContent.includes('revisión del banco de controles')), null, { timeout: 5000 });
    check(true, 'la tarjeta de Beto cambió sola');
    check(await page.locator('#panel').isVisible() && (await page.locator('#panel h3').innerText()) === 'Alfa', 'el detalle sigue abierto');
    await sleep(300);
    const camAfter = await page.evaluate(() => window.tablero.camara());
    check(JSON.stringify(camAfter) === JSON.stringify(camBefore), `la cámara no se movió (${camBefore} → ${camAfter})`);
    // cambia quiénes están: Alfa se va con su detalle abierto y llega Cata. Los escritorios se rehacen y el detalle se cierra
    fs.unlinkSync(path.join(sdir, 'adhoc', 's1.json'));
    fs.unlinkSync(path.join(sessions, 's1.json'));
    fs.writeFileSync(path.join(sessions, 's3.json'), JSON.stringify({ pid: process.pid, sessionId: 's3', name: 'Cata', status: 'busy', statusUpdatedAt: Date.now() }));
    await page.waitForFunction(() => [...document.querySelectorAll('.tag')].some((t) => t.textContent.includes('Cata')), null, { timeout: 5000 });
    check(true, 'los escritorios se rehicieron con Cata');
    check(await page.locator('.tag', { hasText: 'Alfa' }).count() === 0, 'Alfa ya no tiene escritorio');
    check(!(await page.locator('#panel').isVisible()), 'el detalle de Alfa se cerró');
    // se cierra el proceso: la última foto queda y el aviso aparece
    process.kill(lock.pid, 'SIGTERM');
    await page.waitForFunction(() => document.getElementById('ovl').textContent.includes('La oficina se cerró'), null, { timeout: 5000 });
    check(true, 'el aviso «La oficina se cerró…» apareció');
    check(await page.locator('.item', { hasText: 'revisión del banco de controles' }).count() === 1, 'la última foto quedó');
    await tablesByTopic(playwright, env, sdir);
    await taskNumbers(playwright);
    await labelsClose(playwright);
    await racksLoad(playwright);
  } finally {
    await browser.close();
    try { process.kill(lock.pid, 'SIGKILL'); } catch { /* ya salió */ }
  }
  console.log(fails.length ? `E1: FALLA (${fails.length})` : 'E1: OK');
  return fails.length ? 1 : 0;
}

main().then((code) => { process.exitCode = code; }, (e) => { console.error(`E1: ${e && e.stack ? e.stack : e}`); process.exitCode = 1; });
