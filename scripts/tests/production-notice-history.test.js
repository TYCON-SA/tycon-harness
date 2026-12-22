#!/usr/bin/env node
/**
 * production-notice-history.test.js — con el freno instalado viejo, el aviso de arranque del freno de producción busca
 * en la historia publicada sin lanzar un git por commit.
 *
 * El caso (A341): en una máquina con el freno instalado y desactualizado, el aviso tardaba unos 4 s en CADA arranque.
 * Para decir «quedó viejo» o «alguien lo cambió» buscaba lo instalado en los últimos 100 commits de cada pieza, con un
 * `git rev-parse` por commit: cientos de procesos por arranque.
 *
 * Correr: node --test scripts/tests/production-notice-history.test.js
 */
'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const AVISO = path.join(__dirname, '..', 'hooks', 'production-notice.js');
const COMMITS = 30;
const RUTA = 'scripts/hooks/pieza.js';

function carpeta(t, prefijo) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefijo));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Un clon de juguete con `COMMITS` versiones de la pieza y su origin/main; y un git que anota cada vez que lo lanzan. */
function laboratorio(t) {
  const repo = carpeta(t, 'aviso-historia-repo-');
  const g = (...a) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-c', 'gc.auto=0', '-C', repo, '-c', 'user.name=lab', '-c', 'user.email=lab@example.invalid', '-c', 'commit.gpgsign=false', ...a],
      { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: '2030-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2030-01-01T00:00:00Z' } });
    assert.strictEqual(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  g('init', '-q', '-b', 'main');
  fs.mkdirSync(path.join(repo, path.dirname(RUTA)), { recursive: true });
  for (let i = 1; i <= COMMITS; i++) {
    fs.writeFileSync(path.join(repo, RUTA), `// versión ${i}\n`);
    g('add', RUTA);
    g('commit', '-q', '-m', `v${i}`);
  }
  g('update-ref', 'refs/remotes/origin/main', 'HEAD');
  // `sh` del PATH: en Windows no hay /bin/sh para Node, y el de Git sí está en el PATH
  const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
  const shims = carpeta(t, 'aviso-historia-git-');
  const anotadas = path.join(shims, 'llamadas.log');
  fs.writeFileSync(path.join(shims, 'git'), `#!/bin/sh\necho x >> '${anotadas}'\nexec '${real}' "$@"\n`, { mode: 0o755 });
  // en Windows Node no lanza un guion sin extensión: el git de mentira lleva su .exe
  require('./lib/fake-tool.js').windowsShim(path.join(shims, 'git'));
  return { repo, shims, anotadas, casa: carpeta(t, 'aviso-historia-casa-') };
}

/** Lo que dice el aviso de un archivo instalado con ese contenido, y cuántas veces lanzó git para decirlo. */
function juzgar(lab, t, contenido) {
  const instalado = path.join(carpeta(t, 'aviso-historia-opt-'), 'pieza.js');
  fs.writeFileSync(instalado, contenido);
  fs.rmSync(lab.anotadas, { force: true });
  const r = spawnSync(process.execPath, ['-e',
    `const a = require(${JSON.stringify(AVISO)}); process.stdout.write(a.estadoContraPublicado(${JSON.stringify(instalado)}, ${JSON.stringify(RUTA)}))`],
  { encoding: 'utf8', env: { ...process.env, HOME: lab.casa, TYCON_GUIDES_DIR: lab.repo, PATH: `${lab.shims}${path.delimiter}${process.env.PATH}` } });
  assert.strictEqual(r.status, 0, r.stderr);
  let llamadas = 0;
  try { llamadas = fs.readFileSync(lab.anotadas, 'utf8').split('\n').filter(Boolean).length; } catch (_) { llamadas = 0; }
  return { estado: r.stdout, llamadas };
}

// 🔴 Falla con: un `git rev-parse` por commit de la historia: con 30 versiones, más de 30 procesos para decir «vieja».
test('T1 FrenoViejo_BuscaEnLaHistoriaConPocasLlamadas — «vieja», «alterada» y «al-dia», cada uno con pocas llamadas a git', (t) => {
  const lab = laboratorio(t);
  const vieja = juzgar(lab, t, '// versión 1\n');
  assert.strictEqual(vieja.estado, 'vieja', 'la primera versión publicada es una versión vieja');
  assert.ok(vieja.llamadas <= 5, `«vieja» lanzó git ${vieja.llamadas} veces`);
  const alterada = juzgar(lab, t, '// nadie publicó esto\n');
  assert.strictEqual(alterada.estado, 'alterada');
  assert.ok(alterada.llamadas <= 5, `«alterada» lanzó git ${alterada.llamadas} veces`);
  const alDia = juzgar(lab, t, `// versión ${COMMITS}\n`);
  assert.strictEqual(alDia.estado, 'al-dia');
});
