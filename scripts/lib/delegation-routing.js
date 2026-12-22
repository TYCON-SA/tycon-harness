'use strict';
/**
 * delegation-routing.js — la firma delegable que pide la sesión que trabaja, para sí, va a la coordinadora.
 *
 * El freno (owner-window.js `decidir`) le pregunta a `delegable()` si esa firma, para esa sesión, la puede firmar la
 * coordinadora: las mismas llaves de `delegaSinVentana`, preguntadas como si la corriera ella desde su carpeta. Si sí, la
 * niega sin ventana ni cuadro y anota el renglón de la lista de firmas con el comando exacto que va a correr ella
 * (`delegable.comando`: las rutas absolutas y `--for-session <sesión>` al final). `owner-next` se lo da sólo a la
 * coordinadora, y sólo si el pedido está en la conversación de la sesión que lo pidió. Si ella no está o no lo firma en
 * el plazo (`approvals.delegation_wait_minutes`), el renglón se lee como del dueño.
 *
 * Nada de acá firma: la firma sale sólo del proceso de la coordinadora, por el freno, con la delegación de siempre.
 */
const path = require('path');

const SKILL_LIB = path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib');
const { stateDir } = require(path.join(SKILL_LIB, 'state-dir.js'));
const cat = require('./signatures.js');

const sl = () => require('./signature-list.js');
const ow = () => require('./owner-window.js');

const PLAZO_MIN = 10;

/**
 * Las firmas que se desvían y las rutas que su guion resuelve contra la carpeta: la coordinadora corre el comando desde
 * otra, así que van absolutas. `conPunto`: las que valen `.` si faltan, y se agregan. `contra`: la que el guion resuelve
 * contra otra opción y no contra la carpeta (`--story` de la vuelta extra, contra su `--repo`). Las demás opciones de
 * cada guion se resuelven contra estas (`--out` y `--file` de los controles, contra `--root`) o contra el marcador de la
 * sesión destino (`--story` de `compare-waiver`, contra su repo: por eso no está). Una firma que no está acá no se
 * desvía: el camino corto (`adhoc-lane`) quedaría a nombre de la coordinadora y en su carpeta, y no tendría el mismo
 * efecto.
 */
const RUTAS = Object.freeze({
  'refresh-after-main': Object.freeze({ rutas: ['--root'], conPunto: ['--root'] }),
  'extra-round': Object.freeze({ rutas: ['--repo', '--story'], conPunto: ['--repo'], contra: Object.freeze({ '--story': '--repo' }) }),
  'compare-waiver': Object.freeze({ rutas: [], conPunto: [] }),
  'write-after-release': Object.freeze({ rutas: [], conPunto: [] }),
  save: Object.freeze({ rutas: [], conPunto: [] }),
  'plan-approval': Object.freeze({ rutas: [], conPunto: [] }),
  'lost-run:particion': Object.freeze({ rutas: [], conPunto: [] }),
  // las excepciones de trámite que el perfil puede delegar y cuyo guion trabaja sobre el marcador de la sesión destino.
  // `absoluta`: la posición de una ruta sin opción (la historia de `runtime-waiver`); relativa, no se desvía
  'critical-waiver': Object.freeze({ rutas: [], conPunto: [] }),
  'runtime-waiver': Object.freeze({ rutas: [], conPunto: [], absoluta: 2 }),
  'manual-test': Object.freeze({ rutas: [], conPunto: [] }),
  'lost-run': Object.freeze({ rutas: [], conPunto: [] }),
  'escape:force-manual': Object.freeze({ rutas: [], conPunto: [] }),
  // cambiar a mano el estado de una historia (sign-file cambiar-el-estado <archivo>): la constancia es de la sesión
  // destino; el archivo, en la posición 3, tiene que venir absoluto
  'escape:cambiar-el-estado': Object.freeze({ rutas: [], conPunto: [], absoluta: 3 }),
  // los escapes del cierre que pide el marcador, sobre la ejecución abierta del destino: sin rutas
  'escape:set-autonomous': Object.freeze({ rutas: [], conPunto: [] }),
  'escape:cerrar-como-deuda': Object.freeze({ rutas: [], conPunto: [] }),
  'escape:rojo-esperado-de-la-matriz': Object.freeze({ rutas: [], conPunto: [] }),
});

const no = (motivo, callar = false) => ({ ok: false, motivo, callar });
// lo que no se pudo leer queda dicho en el registro de errores de los ganchos: el camino sigue, pero no en silencio
function anotarError(casa, texto) {
  try { require('fs').appendFileSync(path.join(stateDir(casa), 'hook-errors.log'), `[${new Date().toISOString()}] delegation-routing: ${texto}\n`); } catch (_) { /* sin registro tampoco */ }
}
// el guion de este arnés con ese nombre: el de los controles de la base vive en scripts/ci, los demás al lado del pipeline
const guionDelArnes = (nombre) => (nombre.endsWith('.sh')
  ? path.join(__dirname, '..', 'ci', nombre)
  : path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', nombre));
function mismoArchivo(a, b) {
  const real = (p) => { try { return require('fs').realpathSync(p); } catch (_) { return path.resolve(p); } };
  return real(a) === real(b);
}
const comillas = (w) => (/^[\w@%+=:,./-]+$/.test(String(w)) ? String(w) : `'${String(w).split("'").join("'\\''")}'`);

/**
 * Las palabras que corre la coordinadora: las de la sesión con la ruta del guion y las rutas de la tabla absolutas
 * (contra `cwd`, la carpeta del pedido, o contra la opción de `contra`, como las resuelve el guion), y
 * `--for-session <destino>` al final. Una opción seguida de otra bandera, o al final, no tiene ruta y queda como vino.
 * `{ palabras }`, o `{ motivo }` si no se pueden armar: la firma no está en la tabla, ya trae `--for-session`, una ruta
 * viene con `=` o más de una vez (el guion usa la última y la delegación miraría la primera), o hace falta la carpeta y
 * no se sabe.
 */
function rutear(firma, palabras, destino, cwd) {
  const t = RUTAS[firma];
  if (!t || !Array.isArray(palabras) || !palabras.length) return { motivo: `«${firma}» no tiene tabla de rutas` };
  const w = palabras.map(String);
  if (w.includes('--for-session') || w.some((x) => x.startsWith('--for-session='))) return { motivo: 'el comando ya trae --for-session' };
  const conIgual = t.rutas.find((o) => w.some((x) => x.startsWith(`${o}=`)));
  if (conIgual) return { motivo: `${conIgual} viene con «=» y no se puede volver absoluta` };
  const repetida = t.rutas.find((o) => w.indexOf(o) !== w.lastIndexOf(o));
  if (repetida) return { motivo: `${repetida} viene más de una vez: el guion usa la última y la delegación miraría la primera` };
  if (t.absoluta && w[t.absoluta] && !w[t.absoluta].startsWith('--') && !path.isAbsolute(w[t.absoluta])) return { motivo: `${w[t.absoluta]} viene con ruta relativa y no se puede volver absoluta` };
  const necesita = !path.isAbsolute(w[0]) || t.rutas.some((o) => w.includes(o)) || t.conPunto.length > 0;
  if (necesita && !(typeof cwd === 'string' && path.isAbsolute(cwd))) return { motivo: 'no sé desde qué carpeta se pidió la firma' };
  // la coordinadora lo corre sin ventana: sólo el guion de este arnés, nunca un archivo que eligió la sesión
  const delArnes = guionDelArnes(path.basename(w[0]));
  if (!mismoArchivo(path.resolve(cwd || '/', w[0]), delArnes)) return { motivo: `el guion no es el de este arnés (${w[0]})` };
  w[0] = delArnes;
  const contra = t.contra || {};
  const conValor = (i) => i + 1 < w.length && !w[i + 1].startsWith('--');
  // la base de una opción de `contra`: el valor de la otra (ya absoluto), o la carpeta
  const baseDe = (o) => {
    const i = w.indexOf(contra[o]);
    return i >= 0 && conValor(i) ? w[i + 1] : cwd;
  };
  // primero las que se resuelven contra la carpeta, después las que dependen de otra
  for (const o of [...t.rutas].sort((a, b) => Number(Boolean(contra[a])) - Number(Boolean(contra[b])))) {
    const i = w.indexOf(o);
    if (i >= 0 && conValor(i)) w[i + 1] = path.resolve(contra[o] ? baseDe(o) : cwd, w[i + 1]);
  }
  for (const o of t.conPunto) if (!w.includes(o)) w.push(o, path.resolve(cwd));
  return { palabras: [...w, '--for-session', String(destino)] };
}

/** Las palabras de `rutear`, o null si no se pueden armar. */
function palabrasRuteadas(firma, palabras, destino, cwd) {
  return rutear(firma, palabras, destino, cwd).palabras || null;
}

/** El comando de las palabras canónicas (la ruta del guion primero), con comillas sólo donde hacen falta. */
function comandoDe(palabras) {
  const lanzador = path.basename(palabras[0]).endsWith('.sh') ? 'bash' : 'node';
  return `${lanzador} ${palabras.map(comillas).join(' ')}`;
}

/** Los minutos que espera a la coordinadora un renglón desviado, en ms: `approvals.delegation_wait_minutes`, o 10. */
function plazoMs({ casa, arnes, env } = {}) {
  try {
    const v = require('./tycon-config.js').cargar({ home: casa, env: env || process.env, ...(arnes ? { arnes } : {}) }).valores.approvals.delegation_wait_minutes;
    return (Number.isInteger(v) && v >= 1 && v <= 60 ? v : PLAZO_MIN) * 60000;
  } catch (e) {
    anotarError(casa, `no pude leer approvals.delegation_wait_minutes (${e.message}): uso ${PLAZO_MIN} minutos`);
    return PLAZO_MIN * 60000;
  }
}

/**
 * El motivo por el que la firma `firma` para `destino` la da una persona aunque el perfil se la delegue a la coordinadora,
 * o null. Es el plan (y su maqueta, que se firma como el plan) de una historia delicada, medido como al aprobarlo
 * (plan-review.js `planParaDelegar`); sin poder saber si es delicada, también. Y el camino corto que el freno no deja
 * abrir por delegación (riesgo alto, más archivos que el cupo, sin lista o con un motivo vago: owner-window.js
 * `adhocDeUnaPersona`), con `palabras` (las canónicas del pedido) y `cwd` (la carpeta desde la que se pidió). Se mide como
 * lo va a medir el freno cuando la coordinadora corra el comando delegado: con `--for-session <destino>` y las rutas
 * absolutas, la lista va contra la carpeta de la transcripción del destino, o contra `--repo` resuelto desde `cwd`. Lo
 * preguntan el desvío (`delegable`) y owner-next (signature-list.js `viaQueAnda`) antes de ofrecerle la firma a la
 * coordinadora; el camino corto no tiene desvío (no está en `RUTAS`): ése lo pregunta sólo owner-next.
 */
function deUnaPersona({ firma, casa, destino, palabras = null, cwd = null, soloRiesgoBajo = undefined } = {}) {
  // pasar el tope (`adhoc-lane:sobre-cupo`) se mide como el camino corto, después de las dos mitades (who-signs.js
  // `sobreCupoDeUnaPersona`): el perfil que la nombra y la lista en los repos del arnés. Sin ellas, la persona (T-1946)
  const sobreCupo = firma === 'adhoc-lane:sobre-cupo';
  if (firma === 'adhoc-lane' || sobreCupo) {
    if (!palabras) return 'no pude leer el camino corto que se pide, y sin saber si es de riesgo alto lo abre una persona';
    const sinCarpeta = 'no sé desde qué carpeta se mide el camino corto, y sin ella no sé si es de riesgo alto: lo abre una persona';
    try {
      // las palabras del comando delegado: sin el `--for-session` que traía, con el del destino y `--repo` absoluto
      const comoLaCoordinadora = [];
      for (let i = 0; i < palabras.length; i++) {
        if (palabras[i] === '--for-session') { i++; continue; }
        comoLaCoordinadora.push(palabras[i]);
      }
      const r = comoLaCoordinadora.indexOf('--repo');
      if (r >= 0) {
        const dir = comoLaCoordinadora[r + 1];
        if (!dir) return sinCarpeta;
        // la misma resolución que el comando delegado y el guion (adhoc-list.js `rutaDelRepo`): `~/…` contra la casa,
        // una relativa contra cwd, y lo que no se puede resolver sin la terminal, con su motivo
        const ruta = ow().rutaDelRepoDeLaCuenta(dir, { cwd, casa });
        if (!ruta.ruta) return `${sinCarpeta} (${ruta.problema})`;
        comoLaCoordinadora[r + 1] = ruta.ruta;
      }
      comoLaCoordinadora.push('--for-session', destino);
      // `sesion: null`: quien corre el comando delegado no es el destino, así que la carpeta sale de su transcripción
      const carpeta = ow().carpetaYMotivoDelPedido({ palabras: comoLaCoordinadora, cwd: null, casa, sesion: null });
      if (!carpeta.carpeta) return `${sinCarpeta} (${carpeta.problema})`;
      if (sobreCupo) {
        const n = require('./who-signs.js').delegacion.sobreCupoDeUnaPersona({ casa, carril: { palabras: comoLaCoordinadora, cwd: null }, sesion: null });
        if (n) return n;
        // el riesgo alto lo abre una persona también con la suspensión, y el tope delegado no cuenta: se pasa
        return ow().adhocDeUnaPersona({ palabras: comoLaCoordinadora, cwd: null, casa, sesion: null, sobreCupo: true, porDelegacion: false });
      }
      // la que la coordinadora firma sólo de fábrica se le ofrece sólo con riesgo bajo, como lo mide el freno (T-1026): lo
      // dice la delegación que ya se consultó; sin ella, el perfil
      const deFabrica = soloRiesgoBajo !== undefined ? !!soloRiesgoBajo : require('./delegated-signing.js').delegadaDeFabrica('adhoc-lane', { home: casa });
      return ow().adhocDeUnaPersona({ palabras: comoLaCoordinadora, cwd: null, casa, sesion: null, soloRiesgoBajo: deFabrica, porDelegacion: true });
    } catch (e) {
      return `no pude medir el camino corto que se pide (${e.message}), y sin saber si es de riesgo alto lo abre una persona`;
    }
  }
  // eximir de la comparación con main: el control previo que corre marker.js por delegación, con el mismo marcador. Con
  // la historia delicada, desviada a la coordinadora se negaba y no le llegaba al dueño (T-542)
  if (firma === 'compare-waiver') {
    let c;
    try { c = require(path.join(SKILL_LIB, 'plan-review.js')).rutinaDelDestino({ estado: stateDir(casa), destino }); } catch (e) {
      c = { motivo: `historia delicada o sin saber (${e.message}), y sin persona no sale` };
    }
    return c ? String(c.motivo) : null;
  }
  if (firma !== 'plan-approval') return null;
  let r;
  try { r = require(path.join(SKILL_LIB, 'plan-review.js')).planParaDelegar({ estado: stateDir(casa), destino }); } catch (e) {
    r = { motivo: `el plan de una historia delicada lo aprueba una persona, y no sé si ésta lo es (${e.message})` };
  }
  return r ? String(r.motivo) : null;
}

/**
 * ¿La coordinadora puede firmar `firma` para `destino`? `{ ok, coordinadora, cwdCoord, palabras, comando }`, o
 * `{ ok: false, motivo, callar }`: con `callar`, el motivo es lo normal (la firma no se delega, o no hay a quién) y no se
 * dice; con `aLaPersona`, la firma la da una persona aunque el perfil la delegue (`deUnaPersona`). `palabras`: las
 * canónicas de la sesión, sin `--for-session`; `cwd`: la carpeta del pedido. `delegacion`: la de verdad
 * (`delegaSinVentana`) o la inyectada en las pruebas. Lo del perfil se pregunta antes de mirar si la coordinadora vive:
 * una firma que no se delega no dice «no hay coordinadora».
 */
function delegable({ firma, destino, casa, palabras, cwd, delegacion, plataforma = process.platform, arnes, env } = {}) {
  if (!sl().encendida({ casa, arnes, env })) return no('la lista de firmas está apagada', true);
  if (plataforma === 'win32') return no('en Windows no se delega');
  const s = cat.SIGNATURES.find((x) => x.id === firma);
  if (!s || s.kind !== 'guion' || s.otherSession !== 'yes') return no(`«${firma}» no se corre desde otra pestaña`, true);
  let d;
  try { d = require(path.join(SKILL_LIB, 'critical-waivers.js')).designacionVigente({ dir: stateDir(casa) }); } catch (e) { return no(`no pude leer la designación de la coordinadora (${e.message})`); }
  if (!d) return no('no hay coordinadora designada', true);
  if (d.error) return no(d.error);
  const coord = d.sesion;
  if (coord === destino) return no('la que pide es la coordinadora: lo suyo lo firma el dueño');
  const ses = sl().sesiones(casa);
  const x = ses.mapa.get(coord);
  const cwdCoord = (x && x.cwd) || null;
  const ruteo = rutear(firma, palabras, destino, cwd);
  const w = ruteo.palabras || null;
  let r;
  try {
    // `cwd` es la carpeta de la sesión que pide: con ella la delegación sabe si rige el modo suspendido
    r = (delegacion || ((o) => require('./delegated-signing.js').delegaSinVentana(o)))({ firma, sesion: coord, destino, home: casa, estado: stateDir(casa), ...(cwd ? { repo: cwd } : {}) });
  } catch (e) { r = { ok: false, motivo: `no pude consultar la delegación del perfil (${e.message})` }; }
  const motivo = (r && r.motivo) || 'la delegación no contestó';
  if (r && !r.ok && /no delega|sólo del dueño/.test(motivo)) return no(motivo, true);
  if (!RUTAS[firma]) return no(`«${firma}» no va a la coordinadora: su efecto depende de quién la corre`, true);
  // una excepción (nivel 2) sin delegar es lo normal: no se dice, cualquiera sea el motivo
  if ((!r || !r.ok) && cat.delegatedLevel(firma) >= 2) return no(motivo, true);
  // las que la coordinadora firma de fábrica, en un equipo sin coordinadora acá, tampoco (T-949)
  if ((!r || !r.ok) && require('./delegated-signing.js').callarSinCoordinadora(r)) return no(motivo, true);
  if (sl().coordinadoraViva(casa, ses) !== coord) return no('no hay coordinadora confirmada y viva');
  if (!r || !r.ok) return no(motivo);
  // con el perfil de acuerdo, el plan de una historia delicada igual lo da una persona: no se le ofrece a la coordinadora
  const dePersona = deUnaPersona({ firma, casa, destino });
  if (dePersona) return { ...no(dePersona), aLaPersona: true };
  if (!cwdCoord) return no('no sé desde qué carpeta trabaja la coordinadora');
  if (!w) return no(ruteo.motivo);
  // la última palabra es la del freno: la misma regla que aplica cuando la coordinadora corra el comando
  // (owner-window.js `delegacionDelFreno`). Lo que el freno no le deja firmar va a una persona, no a ella (T-1452)
  let fr;
  try {
    const base = delegacion || ((o) => require('./delegated-signing.js').delegaSinVentana(o));
    fr = ow().delegacionDelFreno({ pendientes: [firma], firmaGuion: firma, sesion: coord, destino, casa, palabras: w, cwd: cwdCoord, delegacion: base, enWindows: plataforma === 'win32' });
  } catch (e) { return no(`no pude consultar la delegación del freno (${e.message})`); }
  if (!fr.delegada) return { ...no(fr.sinDelegar || 'el freno no la deja firmar por delegación cuando la corre la coordinadora: la da una persona'), aLaPersona: true };
  return { ok: true, coordinadora: coord, cwdCoord, palabras: w, comando: comandoDe(w) };
}

/**
 * ¿El pedido que anotó el renglón está en la conversación de `sesion`? `{ ok }` o `{ ok: false, motivo }`. Busca el
 * `tool_use` de Bash con ese id en la cadena de su pedido (`enLaCadena`), con el comando byte por byte, y algún registro
 * que lo tenga de padre (el `tool_result` que Claude Code escribe después de negarlo): uno agregado al final por fuera no
 * tiene hijos. Límite: dos registros escritos a mano pasan, como en el resto de `person-ok.js`.
 */
function pedidoEnLaConversacion({ casa, sesion, toolUseId, comando } = {}) {
  const nop = (motivo) => ({ ok: false, motivo });
  if (!toolUseId) return nop('el renglón no dice qué pedido lo anotó');
  const P = require(path.join(SKILL_LIB, 'person-ok.js'));
  const conv = P.leerConversacion({ home: casa, sesion, env: {} });
  if (!conv.legible) return nop(`no pude leer la conversación de ${sesion} (${conv.motivo})`);
  const contenido = (r) => (r && r.message && Array.isArray(r.message.content) ? r.message.content : []);
  const esElPedido = (b) => b && b.type === 'tool_use' && b.id === toolUseId;
  const reg = P.enLaCadena(conv.registros, { pedido: toolUseId }).find((r) => r.type === 'assistant' && contenido(r).some(esElPedido));
  if (!reg) return nop(`el pedido ${toolUseId} no está en la conversación de ${sesion}`);
  const uso = contenido(reg).find(esElPedido);
  if (uso.name !== 'Bash' || !uso.input || uso.input.command !== comando) return nop(`el pedido ${toolUseId} de la conversación de ${sesion} no es ese comando`);
  const conHijo = conv.registros.some((r) => r && r !== reg && !r.isSidechain && (r.parentUuid === reg.uuid || r.logicalParentUuid === reg.uuid));
  if (!conHijo) return nop(`el pedido ${toolUseId} no tiene nada escrito después en la conversación de ${sesion}`);
  return { ok: true };
}

/** ¿El renglón desviado sigue siendo de la coordinadora `coord` (confirmada y viva) a la hora `ahora`? */
function vigente(f, { coord, ahora, plazo }) {
  return Boolean(f && f.delegable && coord && f.delegable.coordinadora === coord && Number.isFinite(f.at) && ahora - f.at <= plazo);
}

/**
 * Lo que `owner-next` comprueba antes de darle el comando a la coordinadora: la forma del comando desviado, las llaves
 * (repetidas con lo que pidió la sesión, y tienen que dar el mismo comando) y el pedido en la conversación. `{ saltado }`
 * si el renglón no se da (no tiene la forma o no pasa las llaves); `{ ok: false, motivo }` si el pedido no se encuentra
 * o si la firma la da una persona (el plan de una historia delicada): el renglón pasa a la persona; `{ ok: true, cwd }`
 * si se da.
 */
function comprobarRenglon({ f, casa, delegacion, arnes, env }) {
  const d = f.delegable;
  const forma = `su comando no tiene la forma de su firma «${f.firma}»`;
  const can = ow().canonicaDe(d.comando);
  const deSuFirma = (c) => c && (c.id === f.firma || (f.firma === 'refresh-after-main' && c.id === 'control-change'));
  if (!deSuFirma(can)) return { saltado: forma };
  const i = can.palabras.indexOf('--for-session');
  if (i < 0 || i !== can.palabras.length - 2 || can.palabras[i + 1] !== f.destino) return { saltado: forma };
  const pedido = ow().canonicaDe(f.comando);
  if (!deSuFirma(pedido)) return { saltado: forma };
  const r = delegable({ firma: f.firma, destino: f.destino, casa, palabras: pedido.palabras, cwd: f.cwd, delegacion, arnes, env });
  if (!r.ok) return r.aLaPersona ? { ok: false, motivo: r.motivo } : { saltado: r.motivo };
  if (r.comando !== d.comando) return { saltado: 'su comando no es el que arma el desvío para ese pedido' };
  const c = pedidoEnLaConversacion({ casa, sesion: f.destino, toolUseId: d.tool_use_id, comando: f.comando });
  return c.ok ? { ok: true, cwd: r.cwdCoord } : { ok: false, motivo: c.motivo };
}

/** El renglón abierto con esa clave que se desvió a la coordinadora, o null: su firma lleva `routed`. */
function renglonDesviado({ casa, key, ahora = Date.now(), arnes, env } = {}) {
  if (!key) return null;
  let leida;
  try { leida = sl().abiertos(casa, { arnes, env, ahora }); } catch (e) {
    anotarError(casa, `no pude leer la lista de firmas para saber si la firma cerró un renglón desviado (${e.message}): queda sin routed`);
    return null;
  }
  const f = leida.filas.find((x) => x.key === key && x.delegable) || null;
  // un renglón que no se entiende sale de `filas`: si era éste, la firma queda sin routed, y queda dicho
  if (!f && leida.problemas.length) anotarError(casa, `renglones de la lista que no se entienden (${leida.problemas.join('; ').slice(0, 300)}): si la firma cerraba uno desviado, queda sin routed`);
  return f;
}

/** Los ids de `filas` que firma la coordinadora (desviados, dentro del plazo y con ella viva): no esperan al dueño. */
function deLaCoordinadora({ casa, filas, ahora = Date.now(), arnes, env } = {}) {
  const ids = new Set();
  if (!(filas || []).some((f) => f && f.delegable)) return ids;
  const coord = sl().coordinadoraViva(casa);
  const plazo = plazoMs({ casa, arnes, env });
  for (const f of filas) if (sl().tipoDe(f) === 'firma' && vigente(f, { coord, ahora, plazo })) ids.add(f.id);
  return ids;
}

module.exports = { RUTAS, PLAZO_MIN, palabrasRuteadas, comandoDe, plazoMs, deUnaPersona, delegable, pedidoEnLaConversacion, vigente, comprobarRenglon, renglonDesviado, deLaCoordinadora };
