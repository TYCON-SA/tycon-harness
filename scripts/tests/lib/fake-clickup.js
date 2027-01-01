'use strict';
/*
 * fake-clickup.js — la API v2 de ClickUp que usa el conector de integrations/clickup/, en un servidor local.
 *
 * Sirve en http://127.0.0.1:<puerto>/api/v2/... lo que el conector llama: la persona del token (`GET /user`), una lista
 * con sus estados (`GET /list/:id`), crear una tarea en una lista (`POST /list/:id/task`) y leer sus tareas por páginas (`GET /list/:id/task`, con `tags[]`,
 * `include_closed` y `page`), leer y cambiar una tarea
 * (`GET|PUT /task/:id`), comentarla (`POST /task/:id/comment`), leer sus comentarios de a 25, del más nuevo al más viejo
 * (`GET /task/:id/comment`, con `start` y `start_id` para los más viejos), editar uno (`PUT /comment/:id`), enlazarla con otra (`POST /task/:id/link/:otra`), las
 * tareas del workspace por páginas (`GET /team/:id/task`, con `tags[]`, `assignees[]`, `include_closed`, `subtasks`,
 * `page`) y una entrada de tiempo (`POST /team/:id/time_entries`). Anota CADA llamada (`llamadas`: method, ruta, query,
 * auth, cuerpo). NUNCA habla con la red.
 *
 *   const c = await arrancarClickupFalso({ token, st });
 *   c.base (la raíz de la API, con /api/v2) · c.llamadas · c.st · await c.cerrar()
 *
 * `st`: user ({ id, username }) · listas ({ <id>: { statuses: [{ status, type }] } }) · tareas ({ <id>: tarea }) ·
 * equipo (el id del workspace) · porPagina (de fábrica 100, como la API) · fallar ([{ method, ruta, page?, status }]: esa
 * llamada contesta ese código; `ruta` es el pathname sin /api/v2, un texto exacto o una RegExp) · enlaces, entradas y
 * comentarios (lo que quedó escrito: { tarea, texto }) · hilo ({ <tarea>: [{ id, comment_text, user, date }] }, del más viejo
 * al más nuevo: los comentarios con su autor, los de antes y los que se escriben) · borradas (ids de tareas que existieron y se borraron) · cortar ([{ method, ruta }]:
 * esa llamada hace lo suyo y corta la respuesta a la mitad, como una conexión que se cae mientras llega) · colgar
 * ([{ method, ruta }]: esa llamada hace lo suyo y cierra la conexión sin contestar nada) · sinJson ([{ method, ruta }]:
 * esa llamada hace lo suyo y contesta 200 con un cuerpo vacío) · sinEtiquetas (true: crear una tarea descarta sus etiquetas,
 * como con una cuenta que no puede ponerlas).
 * Como la API real: una tarea que nunca existió contesta 401 «Team not authorized» (OAUTH_027); una borrada, 404.
 * Una tarea: { id, name, status: { status, type }, list: { id }, tags: [{ name }], assignees: [{ id, username }],
 * parent, url, time_estimate, markdown_description }; el markdown viene sólo con `include_markdown_description=true`.
 */
const http = require('http');

function leerCuerpo(req) {
  return new Promise((resolve) => {
    let t = '';
    req.on('data', (c) => { t += c; });
    req.on('end', () => { try { resolve(t ? JSON.parse(t) : null); } catch { resolve({ __ilegible: t }); } });
  });
}

const cerradoTipo = (t) => t && t.status && ['done', 'closed'].includes(t.status.type);

function arrancarClickupFalso({ token, st = {} } = {}) {
  st.user = st.user || { id: 7001, username: 'ana' };
  st.listas = st.listas || {};
  st.tareas = st.tareas || {};
  st.equipo = String(st.equipo || '1234567');
  st.porPagina = st.porPagina || 100;
  st.fallar = st.fallar || [];
  st.enlaces = st.enlaces || [];
  st.entradas = st.entradas || [];
  st.comentarios = st.comentarios || [];
  st.hilo = st.hilo || {};
  st.borradas = st.borradas || [];
  st.cortar = st.cortar || [];
  st.colgar = st.colgar || [];
  st.sinJson = st.sinJson || [];
  let siguiente = 1;
  const llamadas = [];

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const cuerpo = ['POST', 'PUT'].includes(req.method) ? await leerCuerpo(req) : null;
    const ruta = u.pathname.replace(/^\/api\/v2/, '');
    const query = {};
    for (const [k, v] of u.searchParams) (query[k] = query[k] || []).push(v);
    llamadas.push({ method: req.method, ruta, query, auth: req.headers.authorization || null, tipo: req.headers['content-type'] || null, cuerpo });
    const pide = (lista) => lista.some((f) => f.method === req.method && (f.ruta instanceof RegExp ? f.ruta.test(ruta) : f.ruta === ruta));
    const corta = pide(st.cortar);
    const json = (status, doc) => {
      if (pide(st.colgar)) return res.socket.destroy();
      if (pide(st.sinJson)) { res.writeHead(200); return res.end(); }
      const texto = JSON.stringify(doc);
      if (!corta) { res.writeHead(status, { 'Content-Type': 'application/json' }); return res.end(texto); }
      // la cabecera dice el largo entero y llega la mitad: el cliente ve la respuesta cortada
      res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(texto) });
      res.write(texto.slice(0, Math.floor(texto.length / 2)));
      setTimeout(() => res.socket && res.socket.destroy(), 10);
    };
    // la API real: un id que nunca existió es 401; uno borrado, 404
    const faltante = (id) => (st.borradas.includes(id) ? json(404, { err: 'Task not found, deleted', ECODE: 'ITEM_013' }) : json(401, { err: 'Team not authorized', ECODE: 'OAUTH_027' }));
    if (!u.pathname.startsWith('/api/v2/')) return json(404, { err: 'Route not found' });
    if (token && req.headers.authorization !== token) return json(401, { err: 'Token invalid', ECODE: 'OAUTH_025' });
    const pagina = Number(u.searchParams.get('page') || 0);
    const igualRuta = (f) => (f.ruta instanceof RegExp ? f.ruta.test(ruta) : f.ruta === ruta);
    const falla = st.fallar.find((f) => f.method === req.method && igualRuta(f) && (f.page === undefined || f.page === pagina));
    if (falla) return json(falla.status, { err: `falla pedida (${falla.status})` });

    if (req.method === 'GET' && ruta === '/user') return json(200, { user: st.user });

    let m = /^\/list\/([^/]+)$/.exec(ruta);
    if (m && req.method === 'GET') {
      const l = st.listas[m[1]];
      return l ? json(200, { id: m[1], name: `lista ${m[1]}`, statuses: l.statuses }) : json(404, { err: 'List not found' });
    }
    m = /^\/list\/([^/]+)\/task$/.exec(ruta);
    // las tareas de una lista, por páginas, como las del workspace: con `tags[]` y, sin `include_closed`, sólo abiertas
    if (m && req.method === 'GET') {
      if (!st.listas[m[1]]) return json(404, { err: 'List not found' });
      const tags = (query['tags[]'] || []).map((x) => x.toLowerCase());
      const conCerradas = u.searchParams.get('include_closed') === 'true';
      const todas = Object.values(st.tareas).filter((t) => t.list && t.list.id === m[1] && (conCerradas || !cerradoTipo(t))
        && (!tags.length || (t.tags || []).some((x) => tags.includes(String(x.name).toLowerCase()))));
      // la descripción en markdown viene sólo si se la pide, como en ClickUp
      const conMarkdown = u.searchParams.get('include_markdown_description') === 'true';
      // `escapaMarkdown`: devuelve el markdown con la puntuación escapada (`Historia\: 9\.4`), como puede devolverlo ClickUp
      const escapado = (t) => (st.escapaMarkdown && typeof t.markdown_description === 'string' ? { ...t, markdown_description: t.markdown_description.replace(/([\\:.])/g, '\\$1') } : t);
      const tareas = todas.slice(pagina * st.porPagina, (pagina + 1) * st.porPagina).map((t) => (conMarkdown ? escapado(t) : (({ markdown_description: _, ...resto }) => resto)(t)));
      return json(200, { tasks: tareas, last_page: (pagina + 1) * st.porPagina >= todas.length });
    }
    if (m && req.method === 'POST') {
      const l = st.listas[m[1]];
      if (!l) return json(404, { err: 'List not found' });
      const id = `86c${String(siguiente++).padStart(5, '0')}`;
      const t = {
        id, name: cuerpo.name, status: { ...(l.statuses[0] || { status: 'to do', type: 'open' }) }, list: { id: m[1] },
        // `sinEtiquetas`: la cuenta no puede poner etiquetas, y ClickUp crea la tarea sin ellas, callado
        tags: st.sinEtiquetas ? [] : (cuerpo.tags || []).map((n) => ({ name: String(n).toLowerCase() })), assignees: [], parent: null,
        url: `https://app.clickup.com/t/${id}`, time_estimate: cuerpo.time_estimate === undefined ? null : cuerpo.time_estimate,
        markdown_description: cuerpo.markdown_description,
      };
      st.tareas[id] = t;
      return json(200, t);
    }
    m = /^\/task\/([^/]+)$/.exec(ruta);
    if (m) {
      const t = st.tareas[m[1]];
      if (!t) return faltante(m[1]);
      // la descripción en markdown viene sólo si se la pide, como en ClickUp
      if (req.method === 'GET') return json(200, u.searchParams.get('include_markdown_description') === 'true' ? t : (({ markdown_description: _, ...resto }) => resto)(t));
      if (req.method === 'PUT') {
        if (cuerpo.status !== undefined) {
          const l = st.listas[t.list.id];
          const s = l && l.statuses.find((x) => x.status.toLowerCase() === String(cuerpo.status).toLowerCase());
          if (!s) return json(400, { err: 'Status does not exist', ECODE: 'CRTSK_001' });
          t.status = { ...s };
        }
        if (cuerpo.time_estimate !== undefined) t.time_estimate = cuerpo.time_estimate;
        return json(200, t);
      }
    }
    m = /^\/task\/([^/]+)\/comment$/.exec(ruta);
    if (m && req.method === 'POST') {
      if (!st.tareas[m[1]]) return faltante(m[1]);
      st.comentarios.push({ tarea: m[1], texto: cuerpo.comment_text });
      const id = `c${siguiente++}`;
      const hilo = (st.hilo[m[1]] = st.hilo[m[1]] || []);
      hilo.push({ id, comment_text: cuerpo.comment_text, user: { id: st.user.id, username: st.user.username }, date: String(Date.parse('2026-12-05T12:00:00Z') + hilo.length * 1000) });
      return json(200, { id });
    }
    if (m && req.method === 'GET') {
      if (!st.tareas[m[1]]) return faltante(m[1]);
      // como la API: 25 por página, del más nuevo al más viejo; con start_id, los más viejos que ése
      let lista = [...(st.hilo[m[1]] || [])].reverse();
      const desde = u.searchParams.get('start_id');
      if (desde) lista = lista.slice(lista.findIndex((k) => String(k.id) === desde) + 1);
      return json(200, { comments: lista.slice(0, 25) });
    }
    m = /^\/comment\/([^/]+)$/.exec(ruta);
    if (m && req.method === 'PUT') {
      const k = Object.values(st.hilo).flat().find((x) => String(x.id) === m[1]);
      if (!k) return json(404, { err: 'Comment not found' });
      if (String(k.user.id) !== String(st.user.id)) return json(401, { err: 'Not your comment' });
      k.comment_text = cuerpo.comment_text;
      return json(200, {});
    }
    m = /^\/task\/([^/]+)\/link\/([^/]+)$/.exec(ruta);
    if (m && req.method === 'POST') {
      if (!st.tareas[m[1]]) return faltante(m[1]);
      if (!st.tareas[m[2]]) return faltante(m[2]);
      st.enlaces.push({ de: m[1], a: m[2] });
      return json(200, { task: st.tareas[m[1]] });
    }
    m = /^\/team\/([^/]+)\/task$/.exec(ruta);
    if (m && req.method === 'GET') {
      if (m[1] !== st.equipo) return json(401, { err: 'Team not authorized', ECODE: 'OAUTH_027' });
      const tags = (query['tags[]'] || []).map((x) => x.toLowerCase());
      const asignados = (query['assignees[]'] || []).map(String);
      const conCerradas = u.searchParams.get('include_closed') === 'true';
      const conSub = u.searchParams.get('subtasks') === 'true';
      const todas = Object.values(st.tareas).filter((t) => (conCerradas || !cerradoTipo(t)) && (conSub || !t.parent)
        && (!tags.length || (t.tags || []).some((x) => tags.includes(String(x.name).toLowerCase())))
        && (!asignados.length || (t.assignees || []).some((a) => asignados.includes(String(a.id)))));
      const tareas = todas.slice(pagina * st.porPagina, (pagina + 1) * st.porPagina);
      return json(200, { tasks: tareas, last_page: (pagina + 1) * st.porPagina >= todas.length });
    }
    m = /^\/team\/([^/]+)\/time_entries$/.exec(ruta);
    if (m && req.method === 'POST') {
      if (m[1] !== st.equipo) return json(401, { err: 'Team not authorized' });
      if (!st.tareas[cuerpo && cuerpo.tid]) return json(404, { err: 'Task not found' });
      st.entradas.push({ equipo: m[1], ...cuerpo });
      return json(200, { data: { id: `e${siguiente++}` } });
    }
    return json(404, { err: 'Route not found' });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const base = `http://127.0.0.1:${server.address().port}/api/v2`;
      resolve({ base, llamadas, st, cerrar: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

module.exports = { arrancarClickupFalso };
