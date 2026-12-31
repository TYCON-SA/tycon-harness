'use strict';
/**
 * scripts/lib/ready-to-queue.js — el veredicto único de «¿listo para encolar?» de un pedido, con sus motivos.
 *
 * POR QUÉ EXISTE. Un pedido con todos sus controles a la vista en verde podía entrar a main con algo que ningún control
 * miró: el análisis de CodeQL sin correr o en rojo en la mezcla, un hallazgo de calidad nuevo, o main con un hallazgo
 * abierto que había que arreglar antes. Cada sesión lo revisaba a mano, con memorias. Esta función lo decide una vez, sin
 * red, sobre lo que ya trae la lista de pedidos de la capa de plataforma (`change-request.list`) y la calidad de main
 * (`quality-findings.list`). La usan el comando `scripts/tools/ready-to-queue.js` y el re-encolado de fondo
 * (`scripts/hooks/stuck-pr-notice.js`).
 *
 * LA CONSTANCIA DEL DUEÑO. La CI puede dar verde a un cambio de control sin firmar (una pausa con fecha, o la aprobación
 * dejada a la plataforma), así que su verde solo no alcanza. Si a esta punta le falta la firma lo contesta el mismo guion
 * que usa la CI (`run-base-controls.sh approval-state`): `medirConstancia` se lo pregunta, con red y con el clon del repo
 * en esta máquina, y deja la respuesta en el pedido (`p.constancia`); el veredicto sólo la lee. Vale para la punta que se
 * midió: la de una anterior no cuenta. Sin medir, o sin poder medir, es un motivo como los demás.
 *
 * QUÉ CONTESTA: `{ listo, motivos: [{ codigo, texto }] }`, con los motivos en el orden en que hay que resolverlos.
 * `listo` es true sólo sin ningún motivo. Lo que no se sabe (sin la lectura, con un estado que no se conoce) es un motivo:
 * nunca «sí».
 *
 *   borrador        el pedido es un borrador
 *   en-cola         ya está en la cola (o no se sabe si está)
 *   choque          choca con su destino
 *   revision        la revisión exigida no está aprobada
 *   no-limpio       la plataforma no lo da por limpio para entrar
 *   ci              sus comprobaciones de la punta no están en verde
 *   analisis        su análisis de seguridad no está en verde: sin correr, en rojo o corriendo, alertas en la punta o en
 *                   la mezcla, o hallazgos de calidad nuevos (el `codeScanning` del conector)
 *   no-encolar      su título empieza con «No encolar»: alguien lo retiene a propósito (`retenidoPorTitulo`)
 *   sin-titulo      no se pudo leer su título: no se sabe si alguien lo retiene
 *   constancia      cambia controles y a esta punta le falta la constancia del dueño, o no se sabe
 *   sin-id          la plataforma no dio su identificador: sin él no se puede encolar
 *   calidad-main    main de su repo tiene hallazgos de calidad abiertos, o no se sabe
 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

// lo que llega de la plataforma va al contexto de un agente: en una línea, sin invisibles ni `<>` (como el aviso de arranque)
const limpio = (t, n) => String(t || '').replace(/#{2,}/g, '#').replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cf}<>]/gu, '').trim().slice(0, n);
// el motivo de una lectura que dijo que no, en una línea y sin etiquetas
const motivoBreve = (x) => limpio(String((x && (x.detail || x.reason)) || '').replace(/<[^>]*>/g, ' '), 120) || 'sin motivo';
// el identificador opaco que da la plataforma (base64: también `+` y `/`); nunca empieza con `-`
const ID_PEDIDO = /^[A-Za-z0-9_=+/][A-Za-z0-9_=+/-]*$/;

/**
 * Por qué el título de un pedido no deja encolarlo ni traerle main solo, `{ codigo, texto }`, o null. Con «No encolar» al
 * principio, siga lo que siga, alguien lo retiene a propósito: todo lo que toca un pedido sin que se lo pidan, o propone
 * encolarlo, pregunta acá. Sin poder leer el título no se sabe si está retenido, y tampoco.
 */
function retenidoPorTitulo(p) {
  const titulo = p && typeof p.title === 'string' ? limpio(p.title, 200) : '';
  if (!titulo) return { codigo: 'sin-titulo', texto: 'no pude leer su título, y puede decir «No encolar»: sin saberlo no lo encolo' };
  return /^no encolar/i.test(titulo) ? { codigo: 'no-encolar', texto: 'su título dice «No encolar»' } : null;
}

/** Por qué el análisis de seguridad del pedido no deja darlo por listo, o null (`no-aplica` y `verde` no frenan). */
function analisisNoVerde(p) {
  const a = p && p.codeScanning;
  if (!a || a.estado === 'verde' || a.estado === 'no-aplica') return null;
  return limpio(a.motivo || `el análisis de seguridad está ${a.estado}`, 120);
}

/**
 * Por qué la calidad de main del repo no deja encolar, o null si está en cero o apagada. `lectura` es la respuesta de
 * `quality-findings.list` (`{ ok, value }` o `{ ok: false, reason, detail }`); sin ella, no se sabe.
 */
function calidadDeMain(lectura, nombre) {
  const noSe = (por) => `no sé si main de ${nombre} tiene hallazgos de calidad abiertos (${por}): sin saberlo no lo encolo`;
  if (!lectura || typeof lectura !== 'object') return noSe('no hay una lectura de hoy');
  if (lectura.reason === 'no_soportado') return null;
  if (!lectura.ok) return noSe(motivoBreve(lectura));
  if (!Array.isArray(lectura.value)) return noSe('la lectura no trajo una lista');
  if (!lectura.value.length) return null;
  const [h] = lectura.value.slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) || b.number - a.number);
  const n = lectura.value.length;
  return `main de ${nombre} tiene ${n >= 100 ? '100 o más' : n} ${n > 1 ? 'hallazgos de calidad abiertos' : 'hallazgo de calidad abierto'}`
    + ` (el más nuevo, #${Number(h.number)} ${limpio(h.rule, 80)}): se arregla con un pedido antes de encolar el siguiente`;
}

// «a, b y 3 más»: los archivos, sin llenar el renglón
const nombrar = (xs) => `${xs.slice(0, 2).map((x) => limpio(x, 100)).join(', ')}${xs.length > 2 ? ` y ${xs.length - 2} más` : ''}`;

/** Por qué la constancia del dueño no deja encolar el pedido, o null si no hace falta o está. Lee `p.constancia`. */
function constanciaQueFalta(p) {
  const c = p && p.constancia;
  const noSe = (por) => `no sé si le falta la constancia del dueño (${por}): sin saberlo no lo encolo`;
  if (!c || typeof c !== 'object') return noSe('todavía no se midió');
  if (!p.sourceCommit || c.punta !== p.sourceCommit) return noSe('lo medido es de otra punta');
  const archivos = Array.isArray(c.archivos) ? c.archivos : [];
  if (c.estado === 'no-aplica' || c.estado === 'no-hace-falta' || c.estado === 'firmada') return null;
  if (c.estado === 'falta') return `cambia controles y le falta la constancia del dueño en esta punta (${c.motivo ? limpio(c.motivo, 200) : nombrar(archivos)})`;
  // la revisión la pide sólo si la base frena: cuando la exige, su verde ya contestó; en una pausa no contesta nada
  if (c.estado === 'depende') return c.exige === true ? null : noSe(`cambia ${nombrar(archivos)} sin firmar, y hoy la CI no la exige`);
  return noSe(limpio(c.motivo, 160) || 'no se pudo medir');
}

/**
 * Por qué no pedir que se encole un pedido que se ve en verde, o null: lo retiene su título, le falta la constancia, o no se
 * midió porque le falta otra cosa para entrar (entonces dice ésa, que es la que hay que resolver).
 */
function porQueNoEncolar(p) {
  const titulo = retenidoPorTitulo(p);
  if (titulo) return titulo.texto;
  const sinFirma = constanciaQueFalta(p);
  if (!sinFirma || (p.constancia && p.constancia.punta === p.sourceCommit)) return sinFirma;
  const otro = veredicto(p).motivos.find((m) => m.codigo !== 'constancia');
  return otro ? otro.texto : sinFirma;
}

const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const ESTADOS = new Set(['no-aplica', 'no-hace-falta', 'firmada', 'falta', 'depende']);
const GUION = path.join(__dirname, '..', 'ci', 'run-base-controls-window.js');

/**
 * Le pregunta al guion de la CI si a la punta de `p` le falta la constancia del dueño: `{ estado, punta, archivos, exige,
 * base, motivo? }`, con `estado: 'no-se-pudo'` y su motivo si no se pudo saber. Mide con el clon del repo en `reposRoot`, y
 * trae sólo los dos commits, por su identificador: no mueve ninguna rama ni copia del remoto del clon, que otra sesión
 * puede estar usando. `topeMs` es para todo junto. `previa` es la respuesta de antes: vale si la punta y la base son las
 * mismas, salvo `depende`, que cambia cuando vence la pausa.
 *
 * Mide sólo contra la rama principal: el guion corre código de la base (el que clasifica la refirma), y en otra rama ese
 * código lo puede haber escrito cualquiera que empuje al repo.
 */
function medirConstancia(repo, p, { reposRoot, topeMs = 60000, run = spawnSync, previa = null } = {}) {
  const punta = String((p && p.sourceCommit) || '');
  let vencido = false;
  const no = (por) => ({ estado: 'no-se-pudo', punta, motivo: vencido ? 'no hubo tiempo de medirla' : limpio(por, 160) });
  if (!SHA.test(punta)) return no('la plataforma no dio la punta del pedido');
  if (!repo || !repo.org || !repo.repo) return no('no sé de qué repo es');
  if (!reposRoot) return no('no sé dónde están los repos en esta máquina');
  const clon = path.join(reposRoot, String(repo.repo));
  if (!fs.existsSync(path.join(clon, '.git'))) return no(`esta máquina no tiene el clon de ${limpio(repo.repo, 60)}`);
  const hasta = Date.now() + topeMs;
  // sin las variables de git de quien llama, que elegirían otro repo, y sin preguntar una clave que nadie va a contestar
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|INDEX_FILE|WORK_TREE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES)$/.test(k))), GIT_TERMINAL_PROMPT: '0' };
  const correr = (cmd, args) => {
    const queda = hasta - Date.now();
    if (queda <= 0) { vencido = true; return { status: null, stdout: '', stderr: '' }; }
    const r = run(cmd, args, { encoding: 'utf8', timeout: queda, windowsHide: true, env, maxBuffer: 1 << 26 });
    if (r.error && r.error.code === 'ETIMEDOUT') vencido = true;
    return { status: r.error ? null : r.status, stdout: String(r.stdout || ''), stderr: r.error ? r.error.message : String(r.stderr || '') };
  };
  const git = (...args) => correr('git', ['-C', clon, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args]);
  const origen = git('config', '--get', 'remote.origin.url').stdout.trim().replace(/\\/g, '/').replace(/\/+$/, '').replace(/\.git$/i, '').toLowerCase();
  const literal = (t) => String(t).toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // entre la organización y el repo puede haber un proyecto, según la plataforma
  if (!new RegExp(`(^|[/:])${literal(repo.org)}/(.+/)?${literal(repo.repo)}$`).test(origen)) return no(`el clon de ${limpio(repo.repo, 60)} no es de ${limpio(repo.org, 60)}`);
  // en una sola lectura, la rama principal (HEAD del remoto) y la de destino: si no están en el mismo commit, va a otra rama
  const destino = p.baseBranch ? `refs/heads/${p.baseBranch}` : 'HEAD';
  const remota = git('ls-remote', 'origin', ...new Set(['HEAD', destino]));
  const puntas = new Map(remota.stdout.split(/\r?\n/).map((l) => l.split('\t')).filter((x) => x.length === 2).map(([sha, ref]) => [ref, sha]));
  const base = puntas.get('HEAD') || '';
  if (remota.status !== 0 || !SHA.test(base)) return no(`no pude leer la punta de la rama principal (${limpio(remota.stderr, 80) || 'sin respuesta'})`);
  if (puntas.get(destino) !== base) return no(`va a ${limpio(p.baseBranch, 60)}, y sólo se mide contra la rama principal`);
  if (previa && previa.punta === punta && previa.base === base && ESTADOS.has(previa.estado) && previa.estado !== 'depende') return previa;
  const esta = (sha) => git('cat-file', '-e', `${sha}^{commit}`).status === 0;
  const faltan = [base, punta].filter((sha) => !esta(sha));
  if (faltan.length) {
    const t = git('fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--refmap=', 'origin', ...faltan);
    if (t.status !== 0) return no(`no pude traer la punta del pedido (${limpio(t.stderr, 80) || 'sin respuesta'})`);
  }
  const r = correr(process.execPath, [GUION, 'approval-state', '--root', clon, '--base', base, '--range', `${base}...${punta}`]);
  const ultima = r.stdout.trim().split('\n').pop() || '';
  let d = null;
  if (r.status === 0) { try { d = JSON.parse(ultima); } catch { d = null; } }
  if (!d || !ESTADOS.has(d.estado)) return no(ultima || r.stderr || 'el guion de la CI no contestó');
  const out = { estado: d.estado, punta, base, archivos: Array.isArray(d.archivos) ? d.archivos.map(String) : [], exige: d.exige === true, ...(d.motivo ? { motivo: limpio(d.motivo, 200) } : {}) };
  // las constancias que trae una copia ajena del repo no firman nada (la CI tampoco las cuenta)
  if (p.fromFork === true && out.estado === 'firmada') return { ...out, estado: 'falta', motivo: 'viene de una copia ajena del repo, y las constancias que trae no cuentan' };
  return out;
}

/**
 * El veredicto de un pedido de la lista de la capa. `calidad` es la lectura de calidad de main de su repo; `undefined`
 * no se mira (quien llama ya la mira aparte); `null` es «no hay lectura». `nombre` nombra el repo en los textos.
 */
function veredicto(p, { calidad, nombre = 'su repo' } = {}) {
  const motivos = [];
  const m = (codigo, texto) => motivos.push({ codigo, texto });
  if (!p || typeof p !== 'object') return { listo: false, motivos: [{ codigo: 'no-medido', texto: 'no hay datos del pedido' }] };
  if (p.draft) m('borrador', 'es un borrador');
  if (p.inQueue === true) m('en-cola', 'ya está en la cola');
  else if (p.inQueue !== false) m('en-cola', 'no sé si ya está en la cola');
  if (p.mergeState === 'conflict') m('choque', 'choca con su destino: traé main y resolvé el choque');
  if (p.reviewDecision === 'CHANGES_REQUESTED') m('revision', 'le pidieron cambios');
  else if (p.reviewDecision === 'REVIEW_REQUIRED') m('revision', 'le falta la aprobación');
  else if (p.reviewDecision != null && p.reviewDecision !== 'APPROVED') m('revision', `la revisión dice ${limpio(p.reviewDecision, 30)}`);
  if (p.mergeStatus !== 'CLEAN') m('no-limpio', `no está limpio (${limpio(p.mergeStatus || 'sin estado', 20)})`);
  if (p.ciState !== 'SUCCESS') m('ci', `sus comprobaciones no están en verde (${limpio(p.ciState || 'sin leer', 20)})`);
  const sinAnalisis = analisisNoVerde(p);
  if (sinAnalisis) m('analisis', `su análisis de seguridad no está en verde (${sinAnalisis})`);
  // después de lo que está en rojo, que se dice igual, y antes de la constancia, que a uno retenido no se le mide
  const titulo = retenidoPorTitulo(p);
  if (titulo) motivos.push(titulo);
  const sinFirma = constanciaQueFalta(p);
  if (sinFirma) m('constancia', sinFirma);
  if (!ID_PEDIDO.test(String(p.nodeId || ''))) m('sin-id', 'la plataforma no dio su identificador: sin identificador no se puede encolar');
  if (calidad !== undefined) {
    const c = calidadDeMain(calidad, nombre);
    if (c) m('calidad-main', c);
  }
  return { listo: motivos.length === 0, motivos };
}

module.exports = { veredicto, retenidoPorTitulo, analisisNoVerde, calidadDeMain, constanciaQueFalta, porQueNoEncolar, medirConstancia };
