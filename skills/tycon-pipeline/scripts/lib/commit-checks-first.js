'use strict';
/**
 * commit-checks-first.js — los controles del commit, en seco, ANTES de lanzar los revisores o el pase adversarial.
 *
 * POR QUÉ EXISTE. Los controles del commit (los nombres reales, la historia interna, y todo lo que corre el gancho
 * pre-commit del repo) corrían recién al commitear, después de revisores y pase. Un freno ahí obligaba a corregir una
 * línea; la huella del cambio cambiaba y vencían las constancias de los revisores y del pase, que había que volver a
 * correr enteros (una historia los repitió seis veces, cada vez del orden del pase entero, sin un hallazgo que frenara).
 * Corridos antes, el arreglo entra antes de revisar y lo revisado es lo que se guarda.
 *
 * QUÉ HACE. Por cada repo de la vuelta: el gancho pre-commit que git correría, sobre el commit de todo lo del disco, con
 * un índice aparte y en sólo lectura (`controlesDelCommit` de save-ok.js con `para: 'revision'`: es el mismo chequeo que
 * corre antes de la firma de guardar; lo que otra sesión viva declara suyo queda afuera, T-870). Si frena, o no se
 * puede correr, la vuelta de revisores o el pase no se lanzan y el motivo dice qué dijeron. En el repo del arnés corre además la prueba de la CI que frena nombres de plataforma
 * nuevos en el núcleo (`nombresDePlataforma`): el gancho del commit no los cuenta. El gancho no corre dos veces sobre un
 * árbol que ya pasó en esta sesión: la huella del repo (el árbol que daría el commit de todo, con la historia y la
 * evidencia) se anota al pasar. Los nombres se miden en cada llamada, sin anotar nada: comparan con una base que puede
 * cambiar con el mismo árbol, y tardan unos segundos. La prueba recibe el pedido de contar los archivos nuevos sin
 * seguimiento (TYCON_DIFF_UNTRACKED=1, sólo en el entorno de su proceso): sin él, un cambio de sólo archivos nuevos no se
 * medía hasta su commit (T-917). Con él, cualquier archivo suelto del núcleo cuenta, también una nota que nunca se va a
 * commitear; lo ignorado por git, no.
 *
 * Lo llaman `pipeline.js advisors` y `smart-reloop` (por `congelarVuelta`) y `marker.js freeze-adversarial` y
 * `mark-adversarial-launched` (por `congelarPase`), antes de sellar y copiar lo que se va a mirar. Y antes que ellos, el
 * cierre de «Correr las pruebas» (`complete-step run-tests`) y cada verde de `adhoc test` en el camino corto (T-822): el
 * arreglo que piden (un comentario «stable-data», un nombre real) entra antes de pedir los revisores, y el pedido llega
 * con el árbol ya pasado, sin gastar la vuelta.
 *
 * Apagado: TYCON_COMMIT_CHECKS_FIRST=0 (lo dice en cada vuelta). `TYCON_PRECOMMIT_READ_ONLY` lo pone el chequeo, nunca
 * quien llama.
 */
const fs = require('fs');
const path = require('path');

const ARCHIVO = (stateDir, sid) => path.join(stateDir, 'commit-checks-first', `${String(sid || '_nosession').replace(/[^\w.-]/g, '_')}.json`);

// ¿El repo no tiene ningún commit? Sólo con la respuesta clara de git (salida 1 de `rev-parse --verify --quiet HEAD`);
// cualquier otra cosa no es «sin commits»
function sinCommits(repo) {
  if (typeof repo !== 'string' || !fs.existsSync(repo)) return false;
  const r = require('child_process').spawnSync('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', 'HEAD'], { windowsHide: true, encoding: 'utf8' });
  return !r.error && r.status === 1;
}

function leer(stateDir, sid) {
  try { const o = JSON.parse(fs.readFileSync(ARCHIVO(stateDir, sid), 'utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch (_) { return {}; }
}

function anotar(stateDir, sid, repo, arbol) {
  const f = ARCHIVO(stateDir, sid);
  try {
    const o = leer(stateDir, sid);
    o[repo] = { arbol, at: new Date().toISOString() };
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, JSON.stringify(o, null, 2) + '\n');
  } catch (_) { /* sin anotar, la próxima vuelta los vuelve a correr: más caro, nunca menos seguro */ }
}

// En el repo del arnés, el núcleo no suma nombres de plataforma. Lo mide la CI de cada pedido con esta prueba,
// distinto del gancho del commit (que cuenta comandos y direcciones, no nombres): corrida acá, el nombre nuevo sale
// antes de la primera vuelta y no después de revisores y firmas. Un repo sin la prueba no es el arnés: no se mira.
const PRUEBA_DE_NOMBRES = ['scripts', 'tests', 'nightly-sources.test.js'];
const CASO_DE_NOMBRES = '^T17 ';

/**
 * `{ ok: true }` si el cambio del repo no suma nombres de plataforma al núcleo (o el repo no tiene la prueba), o
 * `{ error }` con las líneas que los suman. La prueba compara con la base del cambio, lo commiteado y lo que no.
 */
function nombresDePlataforma(repo, env = process.env) {
  const prueba = path.join(repo, ...PRUEBA_DE_NOMBRES);
  if (!fs.existsSync(prueba)) return { ok: true, sinPrueba: true };
  // sin las variables que git le pasa a un gancho (leería otro repo) ni la marca de un corredor de pruebas de afuera
  // y con el pedido de contar los archivos nuevos: antes del commit, un arreglo que sólo agrega archivos es eso (T-917)
  const entorno = { ...Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/.test(k) && k !== 'NODE_TEST_CONTEXT')), TYCON_DIFF_UNTRACKED: '1' };
  const r = require('child_process').spawnSync(process.execPath, ['--test', '--test-reporter=tap', '--test-name-pattern', CASO_DE_NOMBRES, prueba],
    { cwd: repo, env: entorno, encoding: 'utf8', timeout: 180000, maxBuffer: 32 * 1024 * 1024, windowsHide: true });
  const salida = `${r.stdout || ''}`;
  if (r.error || r.status === null) return { error: `no pude correr la prueba de los nombres de plataforma (${(r.error && r.error.code) || r.signal || 'sin salida'})` };
  if (r.status === 0) {
    // el renglón del caso: sin él no se eligió ninguno (el caso cambió de nombre), y salir 0 no es haber medido
    const caso = salida.split('\n').find((l) => /^\s*ok \d+ - /.test(l) && l.replace(/^\s*ok \d+ - /, '').startsWith(CASO_DE_NOMBRES.slice(1)));
    if (!caso) {
      process.stderr.write(`⚠️  commit-checks-first: la prueba de los nombres de plataforma no midió: ningún caso de ${PRUEBA_DE_NOMBRES.join('/')} se llama «${CASO_DE_NOMBRES.slice(1).trim()}…»; lo mide la CI del pedido\n`);
      return { ok: true, sinMedir: true };
    }
    const salteada = caso.match(/# SKIP (.+)/);
    if (salteada) process.stderr.write(`ℹ️  commit-checks-first: la prueba de los nombres de plataforma no midió: ${salteada[1]}\n`);
    return { ok: true };
  }
  const lineas = salida.split('\n');
  // sin el renglón del caso en rojo, la prueba no llegó a medir (no carga o se cayó antes): frena igual, con ese motivo
  const caso = lineas.findIndex((l) => /^\s*not ok \d+ - /.test(l) && l.replace(/^\s*not ok \d+ - /, '').startsWith(CASO_DE_NOMBRES.slice(1)));
  if (caso < 0) {
    const causa = lineas.map((l) => l.replace(/^#\s*/, '')).find((l) => /^\w*Error\b/.test(l));
    return { error: `la prueba de los nombres de plataforma no pudo correr (no carga o se cayó antes de medir)${causa ? `: ${causa.trim()}` : ''}` };
  }
  // el mensaje de la prueba: cada línea que suma un nombre, «archivo: línea» (en TAP, el `error:` en una línea o en
  // un bloque `|-` hasta la comparación de la aserción)
  const desde = lineas.findIndex((l, i) => i > caso && /^\s+error: /.test(l));
  let detalle = [];
  if (desde >= 0) {
    const [, sangria, valor] = lineas[desde].match(/^(\s+)error: (.*)$/);
    if (valor !== '|-') detalle = [valor.replace(/^'(.*)'$/, '$1')];
    else {
      for (const l of lineas.slice(desde + 1)) {
        if (!l.startsWith(`${sangria} `) || !l.trim() || /^\s*\+ actual - expected/.test(l)) break;
        detalle.push(l.trim());
      }
    }
    detalle = detalle.slice(0, 8);
  }
  return { error: `el cambio suma nombres de plataforma al núcleo (lo frenaría la CI del pedido)${detalle.length ? `: ${detalle.join(' · ')}` : ''}` };
}

/**
 * `{ ok: true, mirados, salteados }` o `{ error }`; `salteados`, los repos donde el gancho no corrió.
 * `repos`: rutas de los repos de la vuelta. `quien`: «los revisores»
 * o «el pase», para el motivo, y `accion` lo que no pasa («no se lanza»; en el cierre de un paso, «no cierra»), y
 * `volver` qué hacer después del arreglo (por defecto «volvé a lanzar»; en el cierre de un paso, «volvé a cerrar el paso»).
 * `controles`, `huella`, `neutralidad` y `home` (el de los marcadores de las otras sesiones) se inyectan en las pruebas.
 */
function antesDeRevisar({ repos, stateDir, sid, quien = 'la revisión', accion = 'no se lanza', volver = null, story = null, env = process.env, controles = null, huella = null, neutralidad = null, home = null } = {}) {
  if (String(env.TYCON_COMMIT_CHECKS_FIRST || '') === '0') {
    process.stderr.write(`⚠️  commit-checks-first: apagado (TYCON_COMMIT_CHECKS_FIRST=0): ${quien} sigue sin correr antes los controles del commit; si frenan al commitear, vencen sus constancias.\n`);
    return { ok: true, mirados: [], salteados: [], apagado: true };
  }
  const so = require('./save-ok.js');
  const correr = controles || ((o) => so.controlesDelCommit(o));
  // el atajo compara el árbol del commit entero, papeleo incluido: el gancho lo mira, y un cambio sólo en la historia
  // tiene que volver a correrlo
  // y sin lo que declara otra sesión viva, como los controles: si esa sesión muere, su parte vuelve a entrar, el árbol
  // cambia y los controles corren de nuevo. Los marcadores se leen una vez por repo: el atajo y los controles dejan
  // afuera lo mismo, aunque otra sesión declare algo entre medio
  const medir = huella || ((r, ajenos) => so.huella(r, { conPapeleo: true, sinAjenos: ajenos ? ajenos.rels : [] }));
  const vistos = leer(stateDir, sid);
  const mirados = [];
  const salteados = [];
  for (const repo of [...new Set((repos || []).filter(Boolean))]) {
    // un repo sin ningún commit todavía no tiene contra qué armar el commit en seco: se dice y se sigue; sus controles
    // corren en su primer commit, como siempre
    if (sinCommits(repo)) {
      process.stderr.write(`ℹ️  commit-checks-first: ${path.basename(repo)} no tiene commits todavía: sus controles corren en su primer commit, no antes de ${quien}.\n`);
      salteados.push(repo);
      continue;
    }
    // sin huella los controles corren igual y no se anota nada: no saber el árbol sólo quita el atajo, nunca el control
    const ajenos = huella && controles ? null : so.ajenosDe(repo, { sesion: sid, ...(home ? { casa: home } : {}) });
    const h = medir(repo, ajenos);
    const arbol = h && !h.error && h.arbol ? h.arbol : null;
    if (arbol && vistos[repo] && vistos[repo].arbol === arbol) salteados.push(repo);
    else {
      // lo que otra sesión viva declara suyo no entra (T-870): `sid` es la propia
      const r = correr({ repos: [repo], para: 'revision', story, ...(volver ? { volver } : {}), ...(sid ? { sesion: sid } : {}), ...(home ? { casa: home } : {}), ...(ajenos ? { ajenos } : {}) });
      if (!r || r.codigo !== 0) {
        return { error: `${quien} ${accion}: ${(r && r.motivo) || 'los controles del commit no contestaron'}. Arreglalo antes de revisar: después, el arreglo cambia la huella y vence lo revisado` };
      }
      // lo anotado sólo evita repetir el gancho: los nombres se miden igual, frenen o no
      if (arbol) anotar(stateDir, sid, repo, arbol);
      mirados.push(repo);
    }
    const n = (neutralidad || nombresDePlataforma)(repo, env);
    if (n && n.error) return { error: `${quien} ${accion}: ${n.error}. Arreglalo y ${volver || 'volvé a lanzar'}: después de revisar, el arreglo cambia la huella y vence lo revisado` };
  }
  return { ok: true, mirados, salteados };
}

module.exports = { antesDeRevisar, nombresDePlataforma, ARCHIVO };
