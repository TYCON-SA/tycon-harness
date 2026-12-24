#!/usr/bin/env node
'use strict';
/**
 * settings-hooks-diff.js — ¿dos `settings.json` tienen los mismos hooks del arnés?
 *
 * Los compara por evento, matcher, nombre del guion, comando entero y `async`. Lo ajeno y su orden no cuentan. La línea
 * de arranque (`git pull` / `bootstrap.js`) se informa aparte y no decide.
 *
 * Uso: node scripts/tests/lib/settings-hooks-diff.js <antes.json> <despues.json>
 * Salida: 0 iguales · 1 con la lista · 2 si un archivo no se pudo leer (un listado que falló no es «sin diferencias»).
 *
 * Lo usan harness-install.test.sh, harness-profile.test.sh, harness-place.test.js y pre-bash-group.test.js.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const PLACE = require('../../setup/harness/place.js');
const { claudeDir } = require('../../setup/harness/tycon-home.js');

const SCRIPT_FILE = '\\.(?:js|sh|ps1|py|command)';

/** Un clon del arnés puede vivir en cualquier carpeta: se reconoce por su instalador, no por su nombre. */
function isHarnessClone(dir) {
  return Boolean(dir) && fs.existsSync(path.join(dir, 'scripts', 'install-tycon-hooks.sh'));
}

/**
 * Un hook es del arnés si su comando nombra el lugar del arnés (por cualquiera de sus dos nombres, como segmento de
 * ruta), una skill de agent-skills o los hooks de un clon.
 */
function isHarnessHook(cmd) {
  const names = `(?:${PLACE.PLACE_NAME}|${PLACE.LEGACY_PLACE_NAME})`;
  const claude = path.basename(claudeDir(os.homedir())).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  if (new RegExp(`(?:^|[\\s"'/\\\\])${names}[/\\\\]scripts[/\\\\]hooks[/\\\\]|agent-skills/skills/|${claude}[/\\\\]${names}(?![\\w.-])`).test(cmd)) return true;
  const m = /([^\s"']*)\/scripts\/hooks\/[\w.-]+/.exec(cmd);
  return Boolean(m && isHarnessClone(m[1].replace(/^~(?=\/)/, os.homedir()).replace(/^\$HOME(?=\/)/, os.homedir())));
}

/** La línea de arranque: la vieja (`git pull` o `git -C <repo> pull` sobre los clones) o la nueva (la copia fija). */
function isStartupLine(cmd) { return /\bgit\s+(?:-C\s+\S+\s+)?pull\b|\.tycon-pipeline\/harness\/bootstrap\.js/.test(cmd); }

/**
 * El guion que corre un hook, con lo que lo distingue: su ruta dentro de agent-skills o de integrations (dos hooks
 * distintos pueden llamarse `on-prompt.js`), o `hooks/<archivo>`.
 */
function scriptName(command) {
  // con el lanzador del freno de publicación delante, el nombre es el del guion que lanza; y la entrada única de los
  // frenos de consola es pre-bash.js, no un freno de sus argumentos (`--member "<ruta>" "<matcher>"`)
  const cmd = command.replace(/^\s*bash\s+"[^"]*node-missing-launcher\.sh"\s+/, '').replace(/(?:\s+--member\s+"[^"]*"\s+"[^"]*")+\s*$/, '');
  for (const [prefix, folder] of [['', 'agent-skills/skills'], ['integrations/', '/integrations'], ['hooks/', '/scripts/hooks'], ['', '']]) {
    const m = new RegExp(folder ? `${folder}/([\\w./-]+${SCRIPT_FILE})\\b` : `([\\w.-]+${SCRIPT_FILE})\\b`).exec(cmd);
    if (m) return prefix + m[1];
  }
  return null;
}

/**
 * Los hooks del arnés de un settings.json ya leído, por `evento · matcher · nombre`, y aparte las líneas de arranque.
 * Un nombre repetido bajo el mismo evento y matcher lleva ` #2`, ` #3`… para no perderse.
 */
function harnessHooks(settings) {
  const hooks = {};
  const startup = [];
  for (const [event, entries] of Object.entries((settings && settings.hooks) || {})) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const matcher = (entry && entry.matcher) || '*';
      for (const h of (entry && Array.isArray(entry.hooks)) ? entry.hooks : []) {
        const command = h && typeof h.command === 'string' ? h.command : '';
        const cmd = command.replace(/\\/g, '/');   // Windows escribe con barras invertidas: se mira igual
        const async = Boolean(h) && h.async === true;
        if (event === 'SessionStart' && isStartupLine(cmd)) { startup.push(`${command}${async ? '' : ' [async: false]'}`); continue; }
        if (!isHarnessHook(cmd)) continue;
        const name = scriptName(cmd) || command;
        const base = `${event} · ${matcher} · ${name}`;
        let key = base;
        for (let n = 2; Object.prototype.hasOwnProperty.call(hooks, key); n++) key = `${base} #${n}`;
        hooks[key] = { event, matcher, name, command, async };
      }
    }
  }
  return { hooks, startup: startup.sort() };
}

const short = (s) => (String(s).length > 160 ? `${String(s).slice(0, 157)}…` : String(s));

/** Las diferencias entre dos resultados de `harnessHooks`, un renglón por cada una. */
function hookDiffs(before, after) {
  const out = [];
  for (const key of [...new Set([...Object.keys(before.hooks), ...Object.keys(after.hooks)])].sort()) {
    const a = before.hooks[key], b = after.hooks[key];
    const where = `❌ ${(a || b).event} (${(a || b).matcher}) · ${(a || b).name}`;
    if (!b) out.push(`${where} · falta en después: «${short(a.command)}»`);
    else if (!a) out.push(`${where} · sobra en después: «${short(b.command)}»`);
    else {
      if (a.command !== b.command) out.push(`${where} · cambió el comando: «${short(a.command)}» → «${short(b.command)}»`);
      if (a.async !== b.async) out.push(`${where} · cambió async: ${a.async} → ${b.async}`);
    }
  }
  return out;
}

function readSettings(file) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!data || typeof data !== 'object') throw new Error('no es un objeto JSON');
  return harnessHooks(data);
}

function main([beforeFile, afterFile]) {
  if (!beforeFile || !afterFile) { console.error('uso: settings-hooks-diff.js <antes.json> <despues.json>'); return 2; }
  const read = [];
  for (const f of [beforeFile, afterFile]) {
    try { read.push(readSettings(f)); } catch (e) { console.error(`❌ NO MEDIDO: ${f}: ${e.message}`); return 2; }
  }
  const [before, after] = read;
  const diffs = hookDiffs(before, after);
  const startup = [before, after].map((x) => short(x.startup.join(' | ')) || 'ninguna');
  console.log([
    `hooks del arnés: antes ${Object.keys(before.hooks).length} (${beforeFile}) · después ${Object.keys(after.hooks).length} (${afterFile}) — por evento, matcher, nombre y valor; lo ajeno no cuenta`,
    ...diffs,
    diffs.length ? `❌ ${diffs.length} diferencia(s) en los hooks del arnés` : '✅ los hooks del arnés son los mismos por nombre y valor',
    before.startup.join('\n') === after.startup.join('\n') ? `startup-line: igual (${startup[0]})`
      : `startup-line: distinta — antes «${startup[0]}» · después «${startup[1]}» (se informa; no cuenta para el veredicto)`,
  ].join('\n'));
  return diffs.length ? 1 : 0;
}

module.exports = { harnessHooks, isHarnessHook };
if (require.main === module) process.exitCode = main(process.argv.slice(2));
