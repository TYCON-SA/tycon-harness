'use strict';

/**
 * bmad-guard.test.js — el freno de comandos y BMAD 7 (scripts/lib/bmad-guard.js, llamado desde safety-guard-pre.sh).
 *
 * Tres reglas:
 *   · BMAD-C1: la limpieza de BMAD 6 (`migrate_v6.py --clean`, o su abreviatura) en un repo con historias nuestras, o en
 *     uno que no se pudo saber;
 *   · BMAD-C2: el instalador de skills (`npx skills add|update…`) sobre BMAD;
 *   · BMAD-C3: el instalador de BMAD (`npx bmad-method …`), salvo su ayuda o su versión.
 *
 * Tres capas: la función `juzgar` con repos de juguete; el ayudante como proceso (sale 0 o 3 con la regla); y el freno
 * entero (`safety-guard-pre.sh`) con una casa de prueba, que frena con la regla y deja pasar lo demás.
 * Nunca toca la HOME real: cada caso arma la suya.
 *
 * Correr: node --test scripts/tests/bmad-guard.test.js
 */
// stable-data: no lee la fecha.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const LIB = path.join(REPO, 'scripts', 'lib', 'bmad-guard.js');
const GUARD = path.join(REPO, 'scripts', 'hooks', 'safety-guard-pre.sh');
const { juzgar, repoEsNuestro } = require(LIB);
// la ruta de Windows dentro del comando va con `/`, como la escribe un agente: bash se come cada `\` sin comillas
const { sh } = require('./lib/shell-path.js');

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bmad-guard-')));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
let serial = 0;

/** Una casa de prueba y tres repos: con `.tycon/`, con una historia nuestra y sin nada nuestro. */
function lugar() {
  const base = path.join(tmp, `l${++serial}`);
  const home = path.join(base, 'home');
  const conTycon = path.join(base, 'con-tycon');
  const conHistoria = path.join(base, 'con-historia');
  const ajeno = path.join(base, 'ajeno');
  for (const d of [home, conTycon, conHistoria, ajeno]) fs.mkdirSync(d, { recursive: true });
  for (const d of [conTycon, conHistoria, ajeno]) fs.mkdirSync(path.join(d, '.git'));
  fs.mkdirSync(path.join(conTycon, '.tycon'));
  fs.mkdirSync(path.join(conHistoria, 'specs'));
  fs.writeFileSync(path.join(conHistoria, 'specs', 'story-2.3.md'), '---\nstory: "2.3"\nstatus: ready-for-dev\n---\n# Historia\n');
  fs.writeFileSync(path.join(ajeno, 'README.md'), '# un proyecto con BMAD a secas\n');
  return { base, home, conTycon, conHistoria, ajeno };
}

const MIG = '"$HOME/.claude/skills/bmad/scripts/migrate_v6.py"';
const limpiar = (extra = '') => `uv run ${MIG} --project-root . --skill "$HOME/.claude/skills/bmad"${extra}`;
const regla = (r) => (r ? r.regla : null);

function lock(home, skills) {
  fs.mkdirSync(path.join(home, '.agents'), { recursive: true });
  fs.writeFileSync(path.join(home, '.agents', '.skill-lock.json'), JSON.stringify({ version: 3, skills }, null, 2));
}
const ENTRADA_BMAD = { source: 'bmad-code-org/BMAD-METHOD', sourceType: 'github', ref: 'v7.1.0', skillPath: 'skills/core-tools/bmad/SKILL.md' };
const ENTRADA_OTRA = { source: 'vercel-labs/agent-skills', sourceType: 'github', skillPath: 'skills/web-design-guidelines/SKILL.md' };

// ── El repo «nuestro» ────────────────────────────────────────────────────────────────────────────────────────────

test('T1 RepoEsNuestro_ConTyconOConHistoria_SiSinNadaNo', () => {
  // 🔴 rojo si: el ayudante no existe o no reconoce una de las dos marcas
  const l = lugar();
  assert.strictEqual(repoEsNuestro(l.conTycon), true);
  assert.strictEqual(repoEsNuestro(l.conHistoria), true);
  assert.strictEqual(repoEsNuestro(path.join(l.conHistoria, 'specs')), true, 'una subcarpeta mira la raíz de su repo');
  assert.strictEqual(repoEsNuestro(l.ajeno), false);
});

// ── BMAD-C1: la limpieza de BMAD 6 ──────────────────────────────────────────────────────────────────────────────

test('T2 Limpieza_EnRepoConTycon_Frena', () => {
  const l = lugar();
  assert.strictEqual(regla(juzgar(limpiar(' --clean'), { cwd: l.conTycon, home: l.home })), 'BMAD-C1');
});

test('T3 Limpieza_EnRepoConHistoriaNuestra_Frena', () => {
  const l = lugar();
  assert.strictEqual(regla(juzgar(limpiar(' --clean'), { cwd: l.conHistoria, home: l.home })), 'BMAD-C1');
});

test('T4 Limpieza_EnRepoAjeno_Pasa', () => {
  const l = lugar();
  assert.strictEqual(juzgar(limpiar(' --clean'), { cwd: l.ajeno, home: l.home }), null);
});

test('T5 InformeSinLimpieza_EnRepoNuestro_Pasa', () => {
  // sin --clean el guion sólo lista lo que borraría
  const l = lugar();
  assert.strictEqual(juzgar(limpiar(''), { cwd: l.conTycon, home: l.home }), null);
});

test('T6 Limpieza_AbreviadaComoLaAceptaPython_Frena', () => {
  // 🔴 rojo si: sólo se mira «--clean» entero; argparse acepta cualquier prefijo único
  const l = lugar();
  // los prefijos de la opción de BMAD se arman desde su nombre: no son opciones nuestras
  for (let k = 1; k < 'clean'.length; k++) {
    const f = `--${'clean'.slice(0, k)}`;
    assert.strictEqual(regla(juzgar(limpiar(` ${f}`), { cwd: l.conTycon, home: l.home })), 'BMAD-C1', f);
  }
  const otra = `--clean${'x'}`;
  assert.strictEqual(juzgar(limpiar(` ${otra}`), { cwd: l.conTycon, home: l.home }), null, `${otra} no es la opción`);
});

test('T7 Limpieza_ConLaRaizEscritaEnteraOConIgual_MiraEsaRaiz', () => {
  const l = lugar();
  const cmd = (raiz) => sh`python3 ${MIG} --project-root=${raiz} --skill s --clean`;
  assert.strictEqual(regla(juzgar(cmd(l.conTycon), { cwd: l.ajeno, home: l.home })), 'BMAD-C1');
  assert.strictEqual(juzgar(cmd(l.ajeno), { cwd: l.conTycon, home: l.home }), null, 'la raíz absoluta manda, no la carpeta de la sesión');
  assert.strictEqual(regla(juzgar(sh`python3 ${MIG} --p ${l.conHistoria} --skill s --clean`, { cwd: l.ajeno, home: l.home })), 'BMAD-C1', '--p es --project-root abreviado');
});

test('T8 Limpieza_DespuesDeUnCd_MiraLaCarpetaDelCd', () => {
  const l = lugar();
  assert.strictEqual(regla(juzgar(sh`cd ${l.conTycon} && ${limpiar(' --clean')}`, { cwd: l.ajeno, home: l.home })), 'BMAD-C1');
  assert.strictEqual(regla(juzgar(sh`(cd ${l.ajeno}); ${limpiar(' --clean')}`, { cwd: l.conTycon, home: l.home })), 'BMAD-C1',
    'un cd en una subshell no se lleva la carpeta: ante la duda cuenta también la de la sesión');
});

test('T9 Limpieza_ConLaRaizEnUnaVariable_FrenaPorqueNoSePuedeMirar', () => {
  const l = lugar();
  const r = juzgar(`uv run ${MIG} --project-root "$R" --skill s --clean`, { cwd: l.ajeno, home: l.home });
  assert.strictEqual(regla(r), 'BMAD-C1');
  assert.match(r.motivo, /no se puede saber|no pude/i);
});

test('T10 Limpieza_DentroDeUnTextoQueSeCorre_Frena', () => {
  const l = lugar();
  assert.strictEqual(regla(juzgar(`bash -c "uv run migrate_v6.py --project-root . --skill s --clean"`, { cwd: l.ajeno, home: l.home })), 'BMAD-C1');
});

test('T11 MencionarElGuionYLaBandera_SinCorrerlo_Pasa', () => {
  const l = lugar();
  assert.strictEqual(juzgar('grep -n -- --clean scripts/migrate_v6.py', { cwd: l.conTycon, home: l.home }), null);
  assert.strictEqual(juzgar(`uv run --clean ${MIG} --project-root . --skill s`, { cwd: l.conTycon, home: l.home }), null,
    'una bandera antes del guion es de uv, no del guion');
});

test('T12 Limpieza_ConElGuionComoPrograma_Frena', () => {
  const l = lugar();
  assert.strictEqual(regla(juzgar('./bmad/scripts/migrate_v6.py --project-root . --skill s --clean', { cwd: l.conTycon, home: l.home })), 'BMAD-C1');
});

// ── BMAD-C2: el instalador de skills ────────────────────────────────────────────────────────────────────────────

test('T13 SkillsAdd_DeBmad_Frena', () => {
  const l = lugar();
  for (const c of [
    'npx skills add bmad-code-org/BMAD-METHOD#v7.1.0 --skill bmad -g -y',
    'npx -y skills@latest add https://github.com/bmad-code-org/BMAD-METHOD.git',
    'npx skills a vercel-labs/agent-skills --skill bmad-help',
    'bunx skills install bmad-code-org/BMAD-METHOD',
    'pnpm dlx skills add bmad-code-org/BMAD-METHOD',
    'npm exec skills -- add bmad-code-org/BMAD-METHOD',
  ]) assert.strictEqual(regla(juzgar(c, { cwd: l.ajeno, home: l.home })), 'BMAD-C2', c);
});

test('T14 SkillsAdd_DeOtraCosa_Pasa', () => {
  const l = lugar();
  assert.strictEqual(juzgar('npx skills add vercel-labs/agent-skills --skill web-design-guidelines -a claude-code', { cwd: l.ajeno, home: l.home }), null);
});

test('T15 SkillsAdd_ConLaFuenteEnUnaVariable_Frena', () => {
  const l = lugar();
  assert.strictEqual(regla(juzgar('npx skills add "$SRC" -g -y', { cwd: l.ajeno, home: l.home })), 'BMAD-C2');
});

test('T16 SkillsUpdate_QueNombraBmad_Frena', () => {
  const l = lugar();
  assert.strictEqual(regla(juzgar('npx skills update bmad -g', { cwd: l.ajeno, home: l.home })), 'BMAD-C2');
});

test('T17 SkillsUpdateDeTodo_ConBmadEnElRegistro_Frena_SinBmadPasa', () => {
  const l = lugar();
  assert.strictEqual(juzgar('npx skills upgrade -g -y', { cwd: l.ajeno, home: l.home }), null, 'sin registro, pasa');
  lock(l.home, { 'web-design-guidelines': ENTRADA_OTRA });
  assert.strictEqual(juzgar('npx skills update -g -y', { cwd: l.ajeno, home: l.home }), null, 'registro sin BMAD, pasa');
  lock(l.home, { 'web-design-guidelines': ENTRADA_OTRA, 'bmad': ENTRADA_BMAD });
  assert.strictEqual(regla(juzgar('npx skills update -g -y', { cwd: l.ajeno, home: l.home })), 'BMAD-C2');
  assert.strictEqual(regla(juzgar('npx skills upgrade', { cwd: l.ajeno, home: l.home })), 'BMAD-C2');
  assert.strictEqual(juzgar('npx skills update web-design-guidelines', { cwd: l.ajeno, home: l.home }), null, 'nombra otra: pasa');
});

test('T18 SkillsInstallSinFuente_ConBmadEnElRegistroDelProyecto_Frena', () => {
  const l = lugar();
  assert.strictEqual(juzgar('npx skills i', { cwd: l.ajeno, home: l.home }), null);
  fs.writeFileSync(path.join(l.ajeno, 'skills-lock.json'), JSON.stringify({ skills: { bmad: ENTRADA_BMAD } }));
  assert.strictEqual(regla(juzgar('npx skills install', { cwd: l.ajeno, home: l.home })), 'BMAD-C2');
});

test('T19 SkillsQueNoInstalan_Pasan', () => {
  const l = lugar();
  lock(l.home, { bmad: ENTRADA_BMAD });
  for (const c of ['npx skills use bmad-code-org/BMAD-METHOD@bmad', 'npx skills list', 'npx skills ls -g', 'npx skills remove bmad-help', 'npx skills check', 'npx skills find bmad']) {
    assert.strictEqual(juzgar(c, { cwd: l.ajeno, home: l.home }), null, c);
  }
});

// ── BMAD-C3: el instalador de BMAD ──────────────────────────────────────────────────────────────────────────────

test('T20 BmadMethod_CualquierSubcomando_Frena', () => {
  const l = lugar();
  for (const c of ['npx bmad-method install', 'npx bmad-method@6.0.0 install --directory .', 'npx bmad-method', 'npx --yes bmad-method@latest update', 'bunx bmad-method install']) {
    assert.strictEqual(regla(juzgar(c, { cwd: l.ajeno, home: l.home })), 'BMAD-C3', c);
  }
});

test('T21 BmadMethod_SoloAyudaOVersion_Pasa', () => {
  const l = lugar();
  for (const c of ['npx bmad-method --help', 'npx bmad-method -h', 'npx bmad-method --version', 'npx bmad-method -V']) {
    assert.strictEqual(juzgar(c, { cwd: l.ajeno, home: l.home }), null, c);
  }
});

test('T22 NombrarLosComandosSinCorrerlos_Pasa', () => {
  const l = lugar();
  for (const c of ['echo "npx bmad-method install"', 'git commit -m "frena npx skills add bmad"', 'ls ~/.claude/skills/bmad-help', 'grep -rn bmad-method docs/']) {
    assert.strictEqual(juzgar(c, { cwd: l.conTycon, home: l.home }), null, c);
  }
});

// ── El ayudante como proceso ────────────────────────────────────────────────────────────────────────────────────

function ayudante(cmd, { cwd, home }) {
  return spawnSync(process.execPath, [LIB, '--cwd', cwd], { input: cmd, encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
}

test('T23 Ayudante_FrenaConSalida3YTresRenglones_PasaConSalida0', () => {
  const l = lugar();
  const r = ayudante('npx bmad-method install', { cwd: l.ajeno, home: l.home });
  assert.strictEqual(r.status, 3, r.stderr);
  const [id, motivo, arreglo] = r.stdout.split('\n');
  assert.strictEqual(id, 'BMAD-C3');
  assert.ok(motivo && arreglo, r.stdout);
  const ok = ayudante('ls', { cwd: l.ajeno, home: l.home });
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(ok.stdout, '');
});

test('T24 Ayudante_LeeElRegistroDeLaCasaDelProceso', () => {
  const l = lugar();
  lock(l.home, { bmad: ENTRADA_BMAD });
  const r = ayudante('npx skills update', { cwd: l.ajeno, home: l.home });
  assert.strictEqual(r.status, 3, r.stderr);
  assert.match(r.stdout, /^BMAD-C2\n/);
});

// ── El freno entero ─────────────────────────────────────────────────────────────────────────────────────────────

const SKIP_WIN = process.platform === 'win32' && 'el freno es un guion de bash; se mide en la Mac y en Linux';

function freno(command, { cwd, home }) {
  const input = JSON.stringify({ tool_name: 'Bash', tool_input: { command }, session_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', cwd });
  return spawnSync('bash', [GUARD], { input, encoding: 'utf8', timeout: 60000, env: { ...process.env, HOME: home, USERPROFILE: home } });
}

test('T25 Freno_LasTresReglas_FrenanConSuNombre', { skip: SKIP_WIN }, () => {
  const l = lugar();
  lock(l.home, { bmad: ENTRADA_BMAD });
  const casos = [
    ['npx bmad-method install', l.ajeno, 'BMAD-C3'],
    ['npx skills add bmad-code-org/BMAD-METHOD -g -y', l.ajeno, 'BMAD-C2'],
    ['npx skills update', l.ajeno, 'BMAD-C2'],
    [limpiar(' --clean'), l.conHistoria, 'BMAD-C1'],
  ];
  for (const [c, cwd, id] of casos) {
    const r = freno(c, { cwd, home: l.home });
    assert.strictEqual(r.status, 2, `${c}\n${r.stderr}`);
    assert.match(r.stderr, new RegExp(id), c);
  }
});

test('T26 Freno_LoQueNombraBmadSinInstalar_Pasa', { skip: SKIP_WIN }, () => {
  const l = lugar();
  for (const [c, cwd] of [['ls ~/.claude/skills/bmad-help', l.conTycon], [limpiar(' --clean'), l.ajeno], ['npx skills list', l.ajeno]]) {
    const r = freno(c, { cwd, home: l.home });
    assert.strictEqual(r.status, 0, `${c}\n${r.stderr}`);
  }
});

// ── Vuelta 1 de la revisión doble (#2047) ───────────────────────────────────────────────────────────────────────────

test('T27 Limpieza_ConUvRunYUnInterpreteDelante_Frena', () => {
  // la revisión dijo que `uv run python3 migrate_v6.py --clean` pasaba: esta prueba lo deja fijado
  const l = lugar();
  for (const c of [
    `uv run python3 ${MIG} --project-root . --skill s --clean`,
    `uv run --with pyyaml python3 ${MIG} --project-root . --skill s --clean`,
    `uvx --from x python ${MIG} --project-root . --skill s --clean`,
    `eval uv run ${MIG} --project-root . --skill s --clean`,
  ]) assert.strictEqual(regla(juzgar(c, { cwd: l.conTycon, home: l.home })), 'BMAD-C1', c);
  // la forma literal que la revisión doble decía que pasaba, en un repo con una historia nuestra
  assert.strictEqual(regla(juzgar('uv run python3 migrate_v6.py --project-root . --clean', { cwd: l.conHistoria, home: l.home })), 'BMAD-C1');
});

test('T31 InformeSinLimpieza_ConLaRaizEnPWD_Pasa', () => {
  // 🔴 rojo si: "$PWD" se toma como una palabra que no se puede leer y podría ser la bandera (vuelta 2 de la revisión)
  const l = lugar();
  assert.strictEqual(juzgar(`python3 ${MIG} --project-root "$PWD" --skill s`, { cwd: l.conTycon, home: l.home }), null);
});

test('T28 BmadMethod_AyudaConOtrasOpciones_Pasa', () => {
  // 🔴 rojo si: sólo pasa la ayuda sola; `npx bmad-method -y --help` frenaba
  const l = lugar();
  for (const c of ['npx -y bmad-method --help', 'npx bmad-method -y --help', 'npx bmad-method --help -y', 'npx bmad-method --version --yes']) {
    assert.strictEqual(juzgar(c, { cwd: l.ajeno, home: l.home }), null, c);
  }
  assert.strictEqual(regla(juzgar('npx bmad-method install --help-me', { cwd: l.ajeno, home: l.home })), 'BMAD-C3', 'un subcomando con la ayuda mal escrita no es la ayuda');
});

test('T29 MirarElGuionConOtroPrograma_Pasa', () => {
  // 🔴 rojo si: el guion nombrado por sed, grep o xargs se tomaba como una llamada escondida
  const l = lugar();
  for (const c of ['sed -n 1,5p migrate_v6.py --clean', 'ls | xargs grep --clean migrate_v6.py', 'find . -name migrate_v6.py | xargs grep -n -- --clean']) {
    assert.strictEqual(juzgar(c, { cwd: l.conTycon, home: l.home }), null, c);
  }
  assert.strictEqual(regla(juzgar(`ls | xargs -I{} uv run ${MIG} --project-root {} --skill s --clean`, { cwd: l.conTycon, home: l.home })), 'BMAD-C1', 'xargs que corre la limpieza sí frena');
});

test('T30 Limpieza_ConLaRaizEnPWD_MiraLaCarpetaDondeCorre', () => {
  // 🔴 rojo si: "$PWD" se toma como una raíz que no se puede saber y frena también en un repo ajeno
  const l = lugar();
  const c = `python3 ${MIG} --project-root "$PWD" --skill s --clean`;
  assert.strictEqual(juzgar(c, { cwd: l.ajeno, home: l.home }), null);
  assert.strictEqual(regla(juzgar(c, { cwd: l.conTycon, home: l.home })), 'BMAD-C1');
  assert.strictEqual(regla(juzgar(sh`cd ${l.conHistoria} && python3 ${MIG} --project-root "\${PWD}" --skill s --clean`, { cwd: l.ajeno, home: l.home })), 'BMAD-C1');
});

test('T32 InformeConRmYHeredocQueNombraLaLimpieza_Pasa — A488', () => {
  // 🔴 rojo si: `rm` cuenta como un programa que corre texto. El comando real del laboratorio F18 (3/12): borra un
  // archivo de evidencia y suma al informe un heredoc cuyo texto sólo nombra la limpieza. Frenaba con «dentro de algo
  // que corre un texto»: nada ahí corre texto, el heredoc va a un archivo
  const l = lugar();
  const informe = "cd evidencia; rm -f 04d-respaldo-y-avisos.txt; cat >> ../laboratorio.md <<'EOF'\n"
    + '| 4d | Limpieza de la 6 sobre una copia (`migrate_v6.py --project-root <copia> --clean`) | **No medido.** |\nEOF';
  assert.strictEqual(juzgar(informe, { cwd: l.conTycon, home: l.home }), null);
  for (const c of [
    "rm -f viejo.md && tee -a informe.md >/dev/null <<'EOF'\nla limpieza: migrate_v6.py --clean\nEOF",
    "rm -rf tmp; cat > nota.md <<EOF\nno corras migrate_v6.py --clean acá\nEOF",
    // una redirección a un descriptor (`2>&1`, `>&2`, `&>`) no es un `&` que separa comandos (revisión de Fable)
    "rm -f x 2>&1; cat >> informe.md <<'EOF'\nmigrate_v6.py --clean\nEOF",
    "rm -f x >&2; cat >> informe.md <<'EOF'\nmigrate_v6.py --clean\nEOF",
    "rm -f x &>/dev/null; cat >> informe.md <<'EOF'\nmigrate_v6.py --clean\nEOF",
  ]) assert.strictEqual(juzgar(c, { cwd: l.conTycon, home: l.home }), null, c);
  // lo malo sigue frenando: el mismo texto cuando algo del comando sí lo corre
  for (const c of [
    "rm -f x; bash <<'EOF'\npython3 migrate_v6.py --project-root . --clean\nEOF",
    "rm -f x.sh; cat > x.sh <<'EOF'\npython3 migrate_v6.py --project-root . --clean\nEOF\nbash x.sh",
    "rm -f x; cat <<'EOF' | sh\npython3 migrate_v6.py --clean\nEOF",
    "rm -f x; sh -c 'python3 migrate_v6.py --clean'",
    "rm -f x; eval \"python3 migrate_v6.py --clean\"",
    "rm -f x 2>&1; bash <<'EOF'\npython3 migrate_v6.py --project-root . --clean\nEOF",
    "rm -f x & bash <<'EOF'\npython3 migrate_v6.py --project-root . --clean\nEOF",
  ]) assert.strictEqual(regla(juzgar(c, { cwd: l.conTycon, home: l.home })), 'BMAD-C1', c);
});

// En Windows, el freno corre con las rutas de Node de Windows: lo carga un proceso aparte con `path.win32`, la plataforma
// en `win32` y su disco de juguete (`C:\x` es la carpeta `x` de este lugar). Ningún comando corre: se le pregunta qué
// decide con el comando escrito.
const COMO_EN_WINDOWS = String.raw`
const fs = require('fs');
const path = require('path');
const Module = require('module');
const [lib, forma, base, pedido] = process.argv.slice(1);
const aDisco = (p) => { const m = typeof p === 'string' && /^[Cc]:[\\/](.*)$/.exec(p); return m ? path.join(base, ...m[1].split(/[\\/]+/).filter(Boolean)) : p; };
const fsWin = new Proxy(fs, { get: (t, k) => (typeof t[k] === 'function' && /Sync$/.test(String(k)) ? (p, ...r) => t[k](aDisco(p), ...r) : t[k]) });
Object.defineProperty(process, 'platform', { value: 'win32' });
const cargar = Module._load;
Module._load = function (q, padre, ...r) {
  if (padre && padre.filename === lib) {
    if (q === 'path') return path.win32;
    if (q === 'fs') return fsWin;
    if (/path-shape\.js$/.test(q)) return cargar.call(this, forma, padre, ...r);
  }
  return cargar.call(this, q, padre, ...r);
};
const r = require(lib).juzgar(pedido, { cwd: 'C:\\ajeno', home: 'C:\\home' });
process.stdout.write(JSON.stringify(r && { regla: r.regla, motivo: r.motivo }));
`;
const PATH_SHAPE = path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-shape.js');
function comoEnWindows(l, c, forma = PATH_SHAPE) {
  const r = spawnSync(process.execPath, ['-e', COMO_EN_WINDOWS, LIB, forma, l.base, c], { encoding: 'utf8', windowsHide: true });
  assert.strictEqual(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

test('T33 Limpieza_ConLaRaizDeGitBash_EnWindows_MiraElRepo @ficha-T-2248', () => {
  // 🔴 rojo si: la raíz con la forma de Git Bash (`/c/con-tycon`) no pasa por la regla común de rutas: Node la toma como
  // `C:\c\con-tycon`, una carpeta que no existe, y la limpieza de un repo nuestro pasa
  const l = lugar();
  for (const c of [
    `python3 ${MIG} --project-root /c/con-tycon --skill s --clean`,
    `python3 ${MIG} --project-root=/c/con-tycon --skill s --clean`,
    `python3 ${MIG} --project-root C:/con-tycon --skill s --clean`,
  ]) {
    const r = comoEnWindows(l, c);
    assert.strictEqual(r && r.regla, 'BMAD-C1', c);
    assert.match(r.motivo, /un repo con historias nuestras/, c);
  }
  // 🔴 rojo si: el destino de un `cd` con la forma de Git Bash no pasa por la regla común de rutas
  for (const c of [`cd /c/con-tycon && python3 ${MIG} --skill s --clean`, `pushd /c/con-tycon; python3 ${MIG} --skill s --clean`]) {
    const r = comoEnWindows(l, c);
    assert.strictEqual(r && r.regla, 'BMAD-C1', c);
    assert.match(r.motivo, /un repo con historias nuestras/, c);
  }
  // 🔴 rojo si: sin la regla de rutas (la pieza falta o falla al cargar) la ruta de Git Bash se toma tal cual y pasa, en
  // vez de frenar por no saber la carpeta
  const rota = path.join(l.base, 'pieza-de-rutas-rota.js');
  fs.writeFileSync(rota, "throw new Error('pieza rota');\n");
  for (const c of [`python3 ${MIG} --project-root /c/con-tycon --skill s --clean`, `cd /c/con-tycon && python3 ${MIG} --skill s --clean`]) {
    const r = comoEnWindows(l, c, rota);
    assert.strictEqual(r && r.regla, 'BMAD-C1', c);
    assert.match(r.motivo, /no se puede saber/, c);
  }
});
