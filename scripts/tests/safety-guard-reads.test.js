#!/usr/bin/env node
'use strict';
// safety-guard-reads.test.js — ninguna lectura interna del freno de la consola que llega vacía o se cae deja pasar.
//
// El freno le pregunta a sus lectores y parte lo que le contestan. Partirlo con otro proceso (una sustitución de proceso,
// un `grep`) agrega algo que puede entregar vacío: el freno no ve la respuesta y el comando pasa sin una palabra. Acá se
// mide que lo parte el mismo bash, que las tres sustituciones que quedan frenan vacías o caídas, y que la búsqueda de
// los tramos de git da lo mismo que `grep`. El censo del final mira también la puerta de pruebas (test-gate.sh).
// stable-data: los comandos son el texto que se le da al freno; nadie los corre.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { casaDePrueba } = require('../lib/lab-home.js');

const REPO = path.resolve(__dirname, '..', '..');
const GUARD = path.join(REPO, 'scripts', 'hooks', 'safety-guard-pre.sh');
const SOURCE = fs.readFileSync(GUARD, 'utf8');
const GATE = path.join(REPO, 'skills', 'tycon-pipeline', 'scripts', 'test-gate.sh');
const USER = os.userInfo().username;
const DATE = '2026-01-01T00:00:00Z';
const slash = (p) => p.replace(/\\/g, '/');
const isComment = (l) => /^\s*#/.test(l);

function tmpdir(t, prefix) {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

/** Una casa de prueba con los ganchos del arnés en su configuración, y un repo con un cambio sin guardar. */
function lab(t) {
  const house = casaDePrueba('safety-guard-reads');
  t.after(house.limpiar);
  const { dir: root, home } = house;
  const repo = path.join(house.repos, 'demo');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'bash safety-guard-pre.sh' }] }] } }));
  const git = (...a) => {
    const r = spawnSync('git', ['-c', 'maintenance.auto=false', '-C', repo, ...a], { encoding: 'utf8', env: { ...house.env, GIT_AUTHOR_DATE: DATE, GIT_COMMITTER_DATE: DATE } });
    assert.equal(r.status, 0, `git ${a[0]}: ${r.stderr}`);
  };
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'uno\n');
  git('add', 'a.txt'); git('commit', '-q', '-m', 'base');
  git('config', 'alias.nuke', 'reset --hard');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'dos\n');
  return { root, repo, env: house.env };
}

function ask(guard, { repo, env }, [tool, command], extra = {}) {
  const input = JSON.stringify({ hook_event_name: 'PreToolUse', session_id: 'sg-reads', tool_name: tool, cwd: repo, tool_input: { command } });
  const r = spawnSync('bash', [guard], { input, encoding: 'utf8', timeout: 60000, cwd: repo, env: { ...env, USER, ...extra } });
  return { code: r.status, err: String(r.stderr), rule: (/BLOCK \[([^\]]+)\]/.exec(String(r.stderr)) || [])[1] || '' };
}

// la regla que tiene que frenar y el comando: uno, por lo menos, por cada respuesta que el freno parte
const PROTECTION = '-X DELETE repos/acme/demo/branches/main/protection';
const STOPS = [
  ['ESC-C3', 'Bash', 'node --env-file=x skills/tycon-pipeline/scripts/pipeline.js start --story s'],
  ['ESC-C3', 'Bash', 'node skills/tycon-pipeline/scripts/marker.js clear-session $X --lost'],
  ['ESC-C3', 'Bash', 'node skills/tycon-pipeline/scripts/marker.js restore abc'],
  ['GIT-C5', 'Bash', `gh api ${PROTECTION}`],
  ['GIT-C5', 'Bash', `eval "gh api ${PROTECTION}"`],
  ['GIT-C7', 'Bash', 'gh pr merge 5 --merge'],
  ['GIT-C1', 'Bash', 'git push --force origin main'],
  ['GIT-C1', 'PowerShell', 'git push --force origin main'],
  ['GIT-C1', 'PowerShell', 'git push origin dev; git push origin +main'],
  ['GIT-C2', 'PowerShell', 'git commit -n -m x'],
  ['GIT-C3', 'Bash', 'git clean -fdx'],
  ['GIT-C6', 'Bash', 'git reset --hard'],
  ['GIT-C6', 'Bash', 'git nuke'],
  ['HARNESS-C2', 'Bash', 'echo \'{"disableAllHooks":true}\' > ~/.claude/settings.json'],
];

// 🔴 Falla con: un tramo que se busca con `grep`, que contesta «no encontré» cuando no recibe nada o se cae.
test('T1 GuardReads_GrepEmptyOrDown_EveryCommandStillStops — con un grep que no contesta o que se cae, cada comando frena igual', (t) => {
  const L = lab(t);
  for (const [mode, body] of [['sano', ''], ['vacío', 'cat > /dev/null 2>&1; return 1;'], ['caído', 'return 2;']]) {
    // una función que bash carga al arrancar: el mismo programa de mentira en los tres sistemas
    const fake = path.join(L.root, `${mode}.sh`);
    fs.writeFileSync(fake, body ? `grep() { ${body} }\n` : '');
    for (const [rule, tool, command] of STOPS) {
      const r = ask(GUARD, L, [tool, command], { BASH_ENV: slash(fake) });
      assert.equal(r.code, 2, `grep ${mode}: pasó «${command}»\n${r.err}`);
      assert.equal(r.rule, rule, `grep ${mode}: «${command}»\n${r.err}`);
    }
  }
});

const substitutions = (src) => src.split('\n').map((l, i) => ({ l, i })).filter(({ l }) => !isComment(l) && l.includes('< <('));
/** El renglón con su sustitución de proceso cambiada por `target`. */
function swap(line, target) {
  const at = line.indexOf('< <(');
  let depth = 0; let quote = ''; let j = at + 3;
  for (; j < line.length; j++) {
    const c = line[j];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === "'" || c === '"') { quote = c; continue; }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) break;
  }
  return `${line.slice(0, at)}< ${target}${line.slice(j + 1)}`;
}

// 🔴 Falla con: una respuesta partida otra vez con `< <(printf …)`, o una de las tres que quedan que vacía deje pasar.
test('T2 GuardReads_RemainingSubstitutions_StopWhenEmptyOrDown — quedan tres sustituciones de proceso, y vacías o caídas frenan', (t) => {
  const L = lab(t);
  const found = substitutions(SOURCE);
  assert.equal(found.length, 3, `lo que contesta un lector se parte con sg_split:\n${found.map((x) => `${x.i + 1}: ${x.l.trim().slice(0, 100)}`).join('\n')}`);
  const copy = path.join(L.root, 'copia');
  fs.cpSync(path.join(REPO, 'scripts', 'lib'), path.join(copy, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(copy, 'scripts', 'hooks'));
  for (const { l, i } of found) {
    for (const target of ['/dev/null', '/no-existe/x']) {
      const lines = SOURCE.split('\n');
      lines[i] = swap(l, target);
      assert.notEqual(lines[i], l);
      const guard = path.join(copy, 'scripts', 'hooks', 'safety-guard-pre.sh');
      fs.writeFileSync(guard, lines.join('\n'), { mode: 0o755 });
      for (const command of ['rm -rf /', 'cat ~/.ssh/id_rsa']) {
        const r = ask(guard, L, ['Bash', command]);
        assert.equal(r.code, 2, `renglón ${i + 1} con ${target}: pasó «${command}»\n${r.err}`);
      }
    }
  }
});

// 🔴 Falla con: una llamada a un lector sin `pipefail`: el que le manda el comando se cae, el lector recibe vacío, contesta
// «nada que frenar» y sale bien.
test('T7 GuardReads_CommandNeverReachesTheReader_Stops — si el comando no le llega al lector, el freno no lo da por mirado', (t) => {
  const L = lab(t);
  const fake = path.join(L.root, 'sin-envio.sh');
  // se cae sólo el envío del comando (con SIN_CAMPO, el de un campo del evento que se lee suelto), después de que el freno ya leyó la entrada
  fs.writeFileSync(fake, `printf() {
  if [ "$#" = 2 ] && [ "\${_SG_TOOL_NAME_OK:-}" = 1 ] && { if [ -n "\${SIN_CAMPO:-}" ]; then [ "\${FUNCNAME[1]:-}" = read_field ]; else [ "$2" = "\${CMD:-}" ]; fi; }; then
    case "$1" in %s|'%s\\n') return 1 ;; esac
  fi
  builtin printf "$@"
}
`);
  for (const [rule, tool, command] of [
    ['ESC-C3', 'Bash', 'node --env-file=x skills/tycon-pipeline/scripts/pipeline.js start --story s'],
    ['GIT-C5', 'Bash', `gh api ${PROTECTION}`],
    ['GIT-C1', 'Bash', 'git push --force origin main'],
    ['GIT-C6', 'Bash', 'git reset --hard'],
    ['GIT-C9', 'Bash', 'git config --global user.email otra@ejemplo.invalid'],
    ['GIT-C5', 'Bash', `gh "api" ${PROTECTION}`],
    ['FS-C2', 'Bash', 'rm -rf /'],
    ['SEC-C1', 'Bash', 'cat ~/.ssh/id_rsa'],
    ['SEC-C1', 'PowerShell', 'svn add a.txt; Get-Content C:\\Users\\demo\\.ssh\\id_rsa'],
    ['CMD-C2', 'Bash', "cat > notas.md <<'FIN'\nhola\nFIN"],
    ['ESC-C3', 'Bash', 'node scripts/lib/harness-sign.js consume'],
  ]) {
    const r = ask(GUARD, L, [tool, command], { BASH_ENV: slash(fake) });
    assert.equal(r.code, 2, `pasó «${command}»\n${r.err}`);
    assert.equal(r.rule, rule, `«${command}»\n${r.err}`);
  }
  // sin la sesión del evento no se sabe si hay una ejecución abierta: cerrarla pide la firma, así que frena y lo dice
  const clear = ['Bash', 'node skills/tycon-pipeline/scripts/marker.js clear'];
  assert.equal(ask(GUARD, L, clear).code, 0, 'sin una ejecución abierta no hay nada que firmar');
  const blind = ask(GUARD, L, clear, { BASH_ENV: slash(fake), SIN_CAMPO: '1' });
  assert.equal(blind.code, 2, `pasó sin saber la sesión\n${blind.err}`);
  assert.match(blind.err, /no pudo leer este comando y lo frenó/);
  // el `git add` masivo de PowerShell con barras invertidas, en las skills instaladas: en una carpeta sin alias, para que la
  // regla de los alias no frene antes
  const skills = path.join(L.env.HOME, '.claude', 'agent-skills');
  fs.mkdirSync(skills, { recursive: true });
  const add = ['PowerShell', `cd ${skills.replace(/\//g, '\\')}; git add -A`];
  for (const extra of [{}, { BASH_ENV: slash(fake) }]) {
    const r = ask(GUARD, { ...L, repo: L.env.HOME }, add, extra);
    assert.equal(r.code, 2, `pasó «${add[1]}»\n${r.err}`);
    assert.equal(r.rule, 'GIT-C4', r.err);
  }
});

// El censo de los dos guiones enteros, el freno y la puerta de pruebas: todo lugar donde le preguntan algo a otro programa (un
// `$(…)`, un caño, una sustitución de proceso, un here-string o un programa suelto). Cada uno está tratado en su renglón, o está
// acá abajo con lo que pasa si no contesta. Una lectura nueva, o una protección que se saca, no está en la lista y da rojo.
const PROGRAMS = 'node|jq|git|gh|awk|sed|grep|tr|cut|head|tail|sort|uniq|paste|wc|find|ls|cat|cmp|diff|stat|date|mktemp|readlink|realpath|dirname|basename|id|ps|pgrep|xargs|perl|cygpath|bash|wait|read_field|_tg_tree_field';
const READS = new RegExp(`\\$\\((?!\\()|="?\`|[<>]\\(|<<<\\s*["$]\\S|(?<!\\|)\\| (?:\\w+=\\S+ )*"\\$\\w+"|(?:^|[;&|({!]|^[^()=]*\\)|\\b(?:if|then|else|elif|do|while|until)\\b)\\s*(?:\\w+=(?:"[^"]*"|\\S*)\\s+)*(?:command\\s+|exec\\s+)?(?:"\\$HNODE"|(?:${PROGRAMS})(?=\\s|$|;))`);
// tratada en su renglón: la caída de cualquiera de los dos lados se ve (`pipefail`, la marca `.ok`), su código se guarda, o frena ahí
const HANDLED = [/set -o pipefail;/, /&& : >"\$_salida\.ok"; \} \|/, /\|\| (?:\{[^}]*)?(?:cannot_read|_tg_sin_lectura|block )/, /\|\| \w+=\$\?/, /&& rc=0 \|\| rc=\$\?/];
// Un caño pide dos cosas: que la caída de quien manda se vea (`pipefail` o la marca) y que alguien mire el código (un `||` que no
// sea `|| true`, o un `if`). Sin `pipefail`, la corrida que guarda su salida con `tee` sale con el código de `tee`: una suite
// roja se leería verde.
const PIPE = new RegExp(`(?<!\\|)\\| (?:\\w+=\\S+ )*(?:"\\$\\w+"|(?:${PROGRAMS}|tee)(?=\\s|$))`);
const isHandled = (l) => {
  if (!PIPE.test(l)) return HANDLED.some((re) => re.test(l));
  return HANDLED[1].test(l) || (HANDLED[0].test(l) && (/\|\| (?!true)/.test(l) || /^(?:el)?if /.test(l)));
};
// la carpeta del propio guion: si no sale, el archivo que se arma con ella no está, y eso se mira antes de usarlo
const OWN_PATH = /^(?:local )?\w+="\$\((?:cd "\$\()?dirname "\$\{BASH_SOURCE\[0\]\}"\)[^|]*?(?:&& pwd\)[^"]*)?"(?: \|\| (?:\w+=""|return [01]))?$/;

/** Los renglones sin comentarios, juntando el que sigue en el de abajo (`\` al final). */
function logicalLines(source) {
  const out = []; let acc = ''; let at = 0;
  source.split('\n').forEach((raw, i) => {
    if (!acc) at = i + 1;
    if (isComment(raw) && !acc) return;
    if (/\\$/.test(raw)) { acc += `${raw.slice(0, -1).trim()} `; return; }
    out.push({ at, l: (acc + raw.trim()).trim() }); acc = '';
  });
  return out;
}
const openReads = (source) => logicalLines(source).filter(({ l }) => READS.test(l) && !isHandled(l) && !OWN_PATH.test(l));
const assigned = (l) => [...l.matchAll(/(\w+)="?\$\((?!\()/g)].map((m) => m[1]);

/** `names`: las variables que reciben una respuesta, una vez por lectura; `lines`: [un pedazo del renglón, el motivo, cuántas];
 *  `needs`: el control, más abajo en el guion, del que depende el motivo. */
function checkCensus(source, { names, lines, needs }) {
  const expected = Object.values(names).join(' ').split(' ').sort();
  const found = []; const unknown = []; const seen = new Map(lines.map(([mark]) => [mark, 0]));
  for (const { at, l } of openReads(source)) {
    const mark = lines.find(([m]) => l.includes(m));
    if (mark) { seen.set(mark[0], seen.get(mark[0]) + 1); continue; }
    const vars = assigned(l);
    if (vars.length) found.push(...vars.map((name) => ({ name, at }))); else unknown.push(`${at}: ${l.slice(0, 140)}`);
  }
  const left = [...expected];
  for (const { name, at } of found) { const i = left.indexOf(name); if (i >= 0) left.splice(i, 1); else unknown.push(`${at}: ${name}=`); }
  const stale = [...left.map((n) => `${n}=`), ...lines.filter(([m, , times = 1]) => seen.get(m) !== times).map(([m, , times = 1]) => `«${m}»: ${seen.get(m)} de ${times}`)];
  return { unknown, stale, missing: needs.filter((n) => !source.includes(n)) };
}

const GUARD_CENSUS = {
  names: {
    'el reloj, el registro o la traza: no deciden': '_sg_t0 SG_TRACE fin s TYCON_SAFETY_STAGE_FILE SG_WATCHER _sg_id _sg_now hallados dir dir _sg_pre_n _sg_file_n tope LOGFILE ses ts _c3_sid',
    'sólo el texto de un cartel: ya está frenando': 'etapa hjs _esc_marker regla _c5_sid _c5_out _c5_lv j _bmad_regla _bmad_motivo _bmad_arreglo',
    'sin node, los lectores faltan y cada regla frena o lo dice la tabla': 'HNODE _raiz',
    'vacío no es un documento JSON: prueba con el otro lector y, si tampoco, frena (T2)': 'out',
    'la ventana de permiso sin respuesta niega; la emergencia sin el comando no vale': 'out out',
    'sin el renglón final de awk, decide la expresión de este bash': '_sec_out',
    'sin la cuenta no hay casa, y consulta igual': 'u',
    'una función de este bash, sin otro programa': '_cmd_c1',
    'vacío se arma adentro del bash (T7)': '_esc_cmd _esc_sep _PS_GC4',
    'vacío no es la respuesta que deja pasar': '_salida _respuesta _repo _salida _respuesta _esc_low _esc_sin0 _esc_low _esc_sin0 _c5_min _c5_min _c5_suyo _c5_sin_borrar _esc_claude real',
    'vacío no suma la firma, y frena el freno de escrituras': '_c8_url',
    'reescrito vacío frena': '_PS_GC4 _PS_GC4 _PS_GC4',
    'sin la carpeta de las skills frena': 'GIT_C4_CLAUDE GIT_C4_INSTALLED',
    'sin poder entrar a la carpeta se dice, y decide el texto': 'SKILLS_PROBE SKILLS_PROBE',
    'el lector de SQL sin contestar: la regla de texto decide y queda en el registro': '_salida _r _sql_corre',
  },
  lines: [
    ['sg_ms() { perl', 'el reloj de la traza'], ['mkdir -p "$(dirname "$SG_TRACE")"', 'la traza'], ['printf \'{"ts":"%s","corrida"', 'la traza'],
    ['SG_PASO="$SG_PASO (su última nota', 'el registro'], ['_sg_tree() {', 'cortar el freno al vencer el reloj'], ['safety-guard ERR-FAIL-OPEN', 'el registro'],
    ['safety-guard %s: %s', 'el registro'], ['NODE_OPTIONS="$_sg_opts" "$HNODE" -e 0', 'la traza'],
    ['"$INPUT" | jq -b -rs', 'vacío no es un documento JSON: prueba con node'], ['"$INPUT" | "$HNODE" -e', 'vacío no es un documento JSON: sale mal, y quien llama frena'],
    ['2>/dev/null < <(printf \'%s\' "$INPUT"))" || out=""', 'vacío no es un documento JSON: prueba con el otro lector, o frena (T2)', 2], ['"$HNODE" "$lib" sweep', 'sin el evento sale mal, y frena'],
    ['constancia() {', 'un comentario'], ['"$HNODE" "$lib" --guard safety-guard', 'la constancia: no decide'], ['{ IFS= read -r -d \'\' _r &&', 'sin una respuesta entera, el reglamento frena (T2)'],
    ['"$1" | awk -v Q', 'cmd_c2_suelto se llama con pipefail (T7)'], ['cmp = linea', 'el programa de awk'], ['if (cmp == palabra', 'el programa de awk'], ['for (j = k; j <= largo', 'el programa de awk'],
    ['"$_lib" --without-written-text', 'sin el comando contesta que no sacó ningún texto: se mira entero'], ['_arm_cargar=" Si son variables', 'un texto'], ['block "GIT-C5" "Mergear', 'un texto'],
    ['constancia "$(ow_regla', 'la constancia: no decide', 3], ['FS_OPEN_', 'una expresión', 4], ['block "GIT-C4" "Este comando trae', 'un texto'], ['"$c" == *\'$(\'*', 'una comparación de texto'],
    ['if [[ -e "$_salida.ok" ]]; then cat', 'vacío es «no contestó»'], ['fix="que node (requisito', 'un texto'], ['wait "$_pid"', 'decide lo que dejó escrito el lector, no su código', 3], ['wait "$_sg_s"', 'el reloj del freno'],
    ['shopt -s nocasematch   #', 'un comentario'], ['block "SUP-C1"', 'un texto'],
  ],
  needs: ['if [[ -z "$_c5_sin_borrar" ]]; then _c5_sin_borrar="$_c5_min"; fi', 'if [[ -z "$_c5_min" ]]; then _c5_min="touch ',
    'consume 2>/dev/null)" && rc=0 || rc=$?', '[[ "$rc" == "0" && -n "$out" ]] && return 0', 'END { printf "sec %d %d\\n", fb, fp }\' 2>/dev/null)" || _sec_out=""', '_sec_out="$(set -o pipefail;', '[[ -n "$_PS_GC4" ]] || cannot_read', 'if [[ -z "$GIT_C4_CLAUDE" || -z "$GIT_C4_INSTALLED" ]]; then', 'if [[ -z "$_PS_GC4" ]]; then _PS_GC4="${CMD//\\\\//}"; fi', 'if [[ "$_c3_out" == hay=* ]]; then _c3_leido=1; fi', '|| "$_c6_rc" -gt 1 ]]', '_cmd_c2="$(set -o pipefail; cmd_c2_suelto "$CMD")" || _cmd_c2_rc=$?', '[[ "$l" =~ $re ]] || rc=$?; (( rc != 1 ))'],
};

const GATE_CENSUS = {
  names: {
    'una carpeta o un archivo que no sale: lo que se hace con él falla y no es verde': 'REPO REPO REPO story_abs story_abs err RESULTS_DIR',
    'el nombre, la hora o el texto de la constancia': '_TG_KEY TS _TG_SIN_REPO _MIRADAS _TGF_DESC _tg_rama _tg_equipo _TG_T0_S _tg_viejas _tg_norep _tg_suites _SID_ERR GATE_SESSION_ID _NO_ARRANCO id',
    'sin saber de qué repo es, no se acota': 'd _TG_TOP_REPO _TG_TOP_STORY',
    'sin el número del portón no hay turno, o el corredor corta: rojo': 'n TG_GATE_PID',
    'si no se pudo, sale en rojo ahí mismo': 'blancos _MOTIVO_LANZA TG_PRIVATE_TREE_DIR _TG_TREE_JSON',
    'vacío no es cero: no es verde': 'final final _VERDE',
    'sin la huella de una parte, esa parte corre': 'rama huella motivo despues',
    'vacío sale en rojo, más abajo': 'DEDUC_TSV GENERICO_JSON',
    'sin el comando no corre ninguna prueba, y eso no es verde': 'GENERICO_JSON',
    'vacío sale en rojo: no mide contra el arnés instalado': '_TG_PUB_ROOT _TG_PRIV_ROOT _TG_PUB_SOURCE _TG_TREE_DIR _TG_TREE_SKILLS',
    'sin la base o sin el filtro corre entero': 'BASE_JSON TG_FILTER_JSON _TGF_Q BASE_JSON',
    'sin el .sln corre la solución entera (T4 de test-gate-reads)': '_sln_texto',
    'sin foto, la repetición no se suma y la completa corre entera': '_TG_ONE_TREE _TG_ONE_TREE',
    'sin decisión corre la completa': '_tg_dec',
    'sin el nombre del paquete, el rojo queda en rojo': 'TG_COV_MISSING',
    'la cobertura y la huella del informe: sin ellas lo dice, y no cambian el verde': 'DECLARED_NEW DECLARED_NEW DECLARED_NEW CODE_STATE_JSON BASE_JSON BASE_REF',
  },
  lines: [
    [').unscoped===true?0:1', 'sin contestar es un rojo'], ['.env_not_ready===true', 'sin contestar queda el código del hermano'], ['.suite_green===true?0:1', 'sin contestar no es verde'],
    ['node "$MARKER_JS" run-check tests-suite -- node -e', 'anota en el marcador'], ['node "$MARKER_JS" run-check tests -- node -e', 'anota en el marcador', 6],
    ['node "$MARKER_JS" run-check tests -- node "$SCRIPT_DIR/lib/run-suites-json.js"', 'su código se espera en el renglón de abajo', 2],
    ['node "$MARKER_JS" mark-tests-not-', 'anota en el marcador', 7], ['node "$MARKER_JS" waiting-on-main', 'anota la espera; si no pudo, sigue roja', 4],
    ['node "$MARKER_JS" tests-failed', 'anota lo que falló o lo guardado; si no pudo, la próxima corre entera', 6], ['export TYCON_TEST_GATE_RUN=', 'el nombre de la corrida'],
    ['node "$HEAVY_TURN_JS"', 'sin turno no corre', 2], ['basename "$root"', 'un texto', 7], ['no pude averiguar', 'un texto', 3], ['echo "[test-gate] 🔴 no encontré la story', 'un texto'], ['cat "$err" >&2', 'un texto'],
    ['lib/part-keep.js" stamp', 'sin sello, la parte vuelve a correr'], ['_tgf; do [[', 'sin filtro corre entero'], ['_TGF_BASE _TGF_BASE_SRC <', 'sin base corre entero'], ['"$_TGF_STORY" "$_TGF_BASE"', 'sin lo tocado corre entero'],
    ['for _sln in $(find', 'un texto'], ['$(dirname "$_sln")"', 'un texto'], ['exec node "$SCRIPT_DIR/lib/test-environment.js" run', 'la puerta sale con su código'], ['lib/old-gate-results.js', 'limpia carpetas viejas'],
    ['--results "$RESULTS_DIR" >', 'sin el comando no corre ninguna prueba, y eso no es verde'], ['grep -q "unrecognized arguments: --cov"', 'sin contestar queda el rojo'], ['TEST_PROJECTS+=("$tp"); done', 'sin la lista corre la solución entera'],
    ['$(basename "$SLN_FILE")', 'un texto'], ['SEQ_CMD+=', 'printf es de este bash'], ['_tg_tree_field() {', 'la función: cada uso se juzga'], ['case "$(_tg_tree_field teamSource)"', 'un texto'], ['teamProblem', 'un texto'],
    ['echo "[test-gate] árbol armado del privado adelgazado', 'un texto', 2], ['snapshot-tree "$_TG_PRIV_ROOT"', 'after-main.js compara las huellas: vacías, no hay foto', 2], ['$(_tg_espera_suites)', 'una variable de este bash', 5],
    ['lib/private-tree.js" touched', 'sin lo tocado no acota en verde: salida 7'], ['"$_TG_STORY_FILE" "$_TG_BASE"', 'sin lo tocado corre entero'], ['"${_tg_foto[@]}" >', 'sin foto corre lo de siempre'],
    ['TG_RUN_TEXTO="la carpeta es', 'un texto'], ['if node -e \'const [f, dec, base]', 'sin las listas corre la completa'], ['lib/after-main.js" "$_tg_anotar"', 'sin anotar, corre lo de siempre'],
    ['_TG_FOTO_NO _TG_FOTO_CAMBIO <', 'sin leer la foto no guarda'], ['echo "[test-gate] guardé este verde', 'un texto'], ['lib/test-gate-report.js"', 'sin informe no es verde'],
    ['j.gate_exit=3', 'ya salió «sin medir»'], ['_tg_acoto _tg_tope <', 'un texto'], ['"$_TG_GET" | node "$GATE_READ" marker', 'sin el marcador corren las suites de siempre'], ['exec bash "$SCRIPT_DIR/test-gate.sh"', 'la puerta sale con su código'], ['wait "$TG_SUITES_PID" 2>/dev/null || true', 'la corrida ya se cortó: sale con el código de la señal'],
  ],
  needs: ['|| _tg_sin_lectura "el marcador de la corrida"', '[[ -r "$2" ]] || _tg_sin_lectura', '"$DEDUC_TSV" != [01]$\'\\x1f\'*', '[[ -n "$GENERICO_JSON" ]] || _tg_sin_lectura', 'rm -f "$OUT_FILE"\n  marcar_tests_en_rojo "$codigo" "no pude leer $1',
    'if [[ -z "$_TG_PUB_ROOT" || -z "$_TG_PRIV_ROOT" || -z "$_TG_PUB_SOURCE" || -z "$_TG_TREE_DIR" || -z "$_TG_TREE_SKILLS" ]]; then', 'elif _tg_paquete "$_TG_RE_VITEST" "$REPO/package.json"; then', 'if [[ -z "$_HAY_DOTNET" ]] && _tg_csproj_adentro "$REPO"; then', 'no pude leer los archivos que la story declara crear'],
};
// los `node -e '` de varios renglones: escriben la constancia, o su condición se lee en el renglón de arriba
const SCRIPTS = /^(?:if )?node -e '$/;

// 🔴 Falla con: una lectura nueva que descarta la falla, una protección sacada, o una declarada que ya no está.
for (const [n, name, file, census, scripts] of [['T9', 'del freno', GUARD, GUARD_CENSUS, 0], ['T10', 'de la puerta de pruebas', GATE, GATE_CENSUS, 8]]) {
  test(`${n} Reads_Census_EveryReadIsHandledOrJudged — cada lectura ${name} está tratada, o dice qué pasa si no llega`, () => {
    const source = fs.readFileSync(file, 'utf8');
    const open = openReads(source).filter(({ l }) => SCRIPTS.test(l)).length;
    const r = checkCensus(source.split('\n').map((l) => (SCRIPTS.test(l.trim()) ? '' : l)).join('\n'), census);
    assert.deepEqual(r.unknown, [], 'lectura sin juzgar: tratá la falla en su renglón (pipefail y el código, cannot_read, _tg_sin_lectura) o partila con sg_split o _tg_split; sólo si no puede dejar pasar se declara en el censo');
    assert.deepEqual(r.stale, [], 'el censo quedó viejo: una lectura que declara ya no está');
    assert.deepEqual(r.missing, [], 'falta el control del que depende lo que el censo declara');
    assert.equal(open, scripts, 'los node -e de varios renglones');
  });
}

// 🔴 Falla con: un detector que no ve alguna forma en la que los dos guiones dejaban pasar.
test('T11 Reads_Census_SeesEveryOldForm — el censo ve cada forma vieja, y no toma por lectura una expresión ni un texto', () => {
  const nl = '\\\\n';
  for (const old of ['x="$(printf \'%s\' "$CMD" | "$HNODE" "$_lib")" || x=""', `done < <(printf '%s${nl}' "$x")`, 'read -r a <<< "$x"', 'x="$(echo "$CMD" | grep -c a)"', 'printf \'%s\' "$CMD" | LC_ALL=C tr a b',
    '_c3_sid="$(read_field session_id 2>/dev/null)" || _c3_sid=""', '_TG_ENTORNO="$(node "$D/lib/test-environment.js" name "$REPO")" || _TG_ENTORNO=""', 'if ls "$REPO"/*.sln >/dev/null 2>&1; then',
    '*.json) grep -q a "$f" ;;', 'x="`git status`"',
    'elif [ -f "$REPO/package.json" ] && grep -q \'"vitest"\' "$REPO/package.json" 2>/dev/null; then', 'if git config --get-regexp x | grep -q reset; then', 'TREE=(--skills "$(_tg_tree_field skills)")']) {
    assert.equal(openReads(old).length, 1, old);
  }
  for (const text of ["_re='(cat|less|more|head|tail)[[:space:]]+'", '"irm | iex ejecuta código remoto"', 'if a || b; then', 'if [[ "$a" == x || "$b" == y ]]; then', '# x="$(git status)"']) assert.equal(openReads(text).length, 0, text);
});

// 🔴 Falla con: la biblioteca de la emergencia que sale bien sin contestar tomada por una firma.
test('T12 GuardReads_EmergencyWithoutAnswer_Stops — la emergencia vale sólo si su biblioteca contesta', (t) => {
  const L = lab(t);
  const copy = path.join(L.root, 'copia');
  const link = (from, to, skip) => { fs.mkdirSync(to, { recursive: true }); for (const n of fs.readdirSync(from)) if (!skip.includes(n)) fs.symlinkSync(path.join(from, n), path.join(to, n)); };
  link(REPO, copy, ['scripts']);
  link(path.join(REPO, 'scripts'), path.join(copy, 'scripts'), ['lib', 'hooks']);
  link(path.join(REPO, 'scripts', 'lib'), path.join(copy, 'scripts', 'lib'), ['harness-sign.js']);
  fs.writeFileSync(path.join(copy, 'scripts', 'lib', 'harness-sign.js'), '// nada\n');
  fs.mkdirSync(path.join(copy, 'scripts', 'hooks'));
  const guard = path.join(copy, 'scripts', 'hooks', 'safety-guard-pre.sh');
  fs.copyFileSync(GUARD, guard);
  const r = ask(guard, L, ['Bash', 'git push --force origin main']);
  assert.equal(r.code, 2, `pasó sin una firma\n${r.err}`);
  assert.equal(r.rule, 'GIT-C1', r.err);
});

// 🔴 Falla con: una respuesta vacía de run-close.js leída como «no hay nada que firmar».
test('T3 GuardReads_RunCloseWithoutAnswer_StopsAndSaysWhatToDo — el lector de los guiones del pipeline que sale bien sin contestar frena', (t) => {
  const L = lab(t);
  const copy = path.join(L.root, 'copia');
  fs.cpSync(path.join(REPO, 'scripts', 'lib'), path.join(copy, 'scripts', 'lib'), { recursive: true });
  fs.mkdirSync(path.join(copy, 'scripts', 'hooks'));
  const guard = path.join(copy, 'scripts', 'hooks', 'safety-guard-pre.sh');
  fs.writeFileSync(guard, SOURCE, { mode: 0o755 });
  const reader = path.join(copy, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'run-close.js');
  fs.mkdirSync(path.dirname(reader), { recursive: true });
  fs.writeFileSync(reader, '// sale bien y no dice nada\n');
  const r = ask(guard, L, ['Bash', 'node skills/tycon-pipeline/scripts/pipeline.js status']);
  assert.equal(r.code, 2, r.err);
  assert.equal(r.rule, 'ESC-C3');
  assert.match(r.err, /No pude leer el comando/);
  assert.match(r.err, /Alternativa: Revisá el intérprete del arnés/);
  // con el lector que contesta «no hay ninguna», el freno no dice que no pudo leer
  fs.writeFileSync(reader, "process.stdout.write('hay=0\\n');\n");
  assert.doesNotMatch(ask(guard, L, ['Bash', 'node skills/tycon-pipeline/scripts/pipeline.js status']).err, /No pude leer el comando/);
});

/** Los ayudantes del freno y sus patrones de git, sueltos, para correrlos en un bash aparte. */
function helpers() {
  const cut = (from, to) => { const a = SOURCE.indexOf(from); assert.ok(a >= 0, `no encontré «${from}» en el freno`); return SOURCE.slice(a, SOURCE.indexOf(to, a) + to.length); };
  const patterns = SOURCE.split('\n').filter((l) => /^_GIT_(SQ|DQ|BT|WORD|OPTS|POS)=/.test(l));
  assert.equal(patterns.length, 6, 'los patrones de git del freno');
  return `set -u\n${cut('SG_PARTS=()\nsg_split()', '\n}\n')}${cut('sg_segments() {', '\n}\n')}${patterns.join('\n')}\n`;
}
function bash(t, script, input = '') {
  const f = path.join(tmpdir(t, 'sg-reads-sh-'), 'x.sh');
  fs.writeFileSync(f, script);
  const r = spawnSync('bash', [f], { input, encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

// 🔴 Falla con: un tramo perdido o cortado distinto que con `grep -o`: el segundo de un renglón, uno con un separador
// entre comillas, uno que sólo parece empezar el renglón después de otro tramo.
test('T4 GuardReads_Segments_SameAsGrep — los tramos de git son los mismos que da grep', (t) => {
  const texts = ['git push -f origin main', 'git push a; git push -f origin main', 'x; GIT PUSH origin +main && git commit -n', 'echo git push -f origin main',
    'git -c a="b;c" push -f origin main', "git -c 'x|y' commit -n -m z", 'X=a;b git push -f origin main', 'a;b/git push origin main', 'sudo env A=b timeout 30 git push --force',
    'git commit-tree git commit -n', 'git commit/git commit -n', 'git commits; git commit', 'bash -c "git push -f origin main"', '(git push) | { git commit -n; }',
    'uno\ngit push a\n\n  git commit -m "x\ny" -n\ntres', 'año; git push origin año', 'git push *', 'then git push -f dev', 'git\tpush\t-f', '',
    // un tramo cuyo final depende de cuál se toma más largo, muchos en un renglón, y uno lejos del principio
    'git -P -C push -c "a=b;c" push origin x', `${'git push a; '.repeat(90)}git push -f main`, `${'x '.repeat(900)}; git commit -n; ${'y '.repeat(300)}&& git push b`];
  const script = `${helpers()}
while IFS= read -r -d '' T; do
  for w in push commit; do
    if [ $w = push ]; then p="\${_GIT_POS}push[^;&|]*"; f=-oiE; m=nocase; else p="\${_GIT_POS}commit([[:space:]][^;&|]*)?"; f=-oE; m=""; fi
    sg_segments "$p" "$T" $w $m
    for x in \${SG_PARTS[@]+"\${SG_PARTS[@]}"}; do printf 'N[%s]\\n' "$x"; done
    printf '%s\\n' "$T" | grep $f "$p" | while IFS= read -r x; do printf 'G[%s]\\n' "$x"; done
    printf '\\0'
  done
done
`;
  const blocks = bash(t, script, `${texts.join('\0')}\0`).split('\0').slice(0, -1);
  assert.equal(blocks.length, texts.length * 2);
  let segments = 0;
  blocks.forEach((b, k) => {
    const of = (mark) => b.split('\n').filter((l) => l.startsWith(mark)).map((l) => l.slice(1));
    assert.deepEqual(of('N'), of('G'), `«${texts[Math.floor(k / 2)]}»`);
    segments += of('G').length;
  });
  assert.ok(segments > 20, `la comparación no midió nada: ${segments} tramos`);
});

// 🔴 Falla con: una expresión que bash no pudo evaluar (sale 2) leída como «no hay ningún tramo».
test('T8 GuardReads_ExpressionNotEvaluated_Stops — si bash no puede evaluar la búsqueda, frena y lo dice', (t) => {
  const run = (pattern, text = 'git push -f origin main') => bash(t, `${helpers()}
block() { builtin printf 'FRENA %s: %s' "$1" "$2"; exit 0; }
sg_segments '${pattern}' '${text}' push
printf 'sigue %s' "\${#SG_PARTS[@]}"
`);
  assert.match(run('(^|x)git push[^;'), /^FRENA GIT-C1: No pude buscar/);
  assert.equal(run('(^|x)git push[^;]*'), 'sigue 1');
  assert.equal(run('(^|x)git pull'), 'sigue 0');
  // un renglón sin `git` o sin el subcomando no evalúa la expresión (con miles de renglones es lo que hace lento al freno):
  // la misma expresión rota no llega a fallar
  assert.equal(run('(^|x)git push[^;', 'lista.push(x);\ngit status\nhola'), 'sigue 0');
});

// 🔴 Falla con: un tope de tramos por renglón que deja de mirar los que sobran.
test('T5 GuardReads_ManySegmentsInOneLine_TheLastOneStops — el push forzado al final de un renglón con cien frena', (t) => {
  const r = ask(GUARD, lab(t), ['PowerShell', `${'git push origin dev; '.repeat(100)}git push --force origin main`]);
  assert.equal(r.code, 2, r.err);
  assert.equal(r.rule, 'GIT-C1');
});

// 🔴 Falla con: un pedazo con `*` cambiado por los archivos de la carpeta, o una lista cortada en un byte que no es UTF-8.
test('T6 GuardReads_Split_KeepsEveryPiece — partir conserva comodines, blancos y bytes que no son UTF-8, y no toca las opciones del shell', (t) => {
  const out = bash(t, `${helpers()}
cd /
sg_split $'\\n' $'frena=*\\n\\n  con blancos  \\nx\\xffy\\nultimo'
printf '%s|' "\${#SG_PARTS[@]}" "\${SG_PARTS[0]}" "\${SG_PARTS[1]}" "\${SG_PARTS[3]}"
sg_split $'\\t' $'a\\t\\tb c\\td'; printf '%s|' "\${SG_PARTS[@]}"
sg_split $'\\n' ''; printf '%s|' "\${#SG_PARTS[@]}"
case $- in *f*) printf 'sin comodines' ;; *) printf 'igual' ;; esac
`);
  assert.equal(out, '4|frena=*|  con blancos  |ultimo|a|b c|d|0|igual');
});
