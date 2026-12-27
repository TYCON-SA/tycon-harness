'use strict';
// renamed-settings.js — el aviso, una sola vez por máquina, a quien todavía tiene puesto un ajuste del arnés (una variable
// de entorno) con su nombre anterior, que ya no se lee: sin esto, un ajuste deja de tener efecto y nadie lo dice.
//
// La lista y el último día en que avisa están en renamed-settings.json, al lado. Sólo avisa: el nombre anterior sigue sin
// leerse. Nombra las variables, nunca sus valores. Lo llama scripts/hooks/extension-notices.js al arrancar la sesión.
//
// La marca de «ya se dijo» es un archivo en la carpeta del estado y se escribe ANTES de avisar, creándolo sólo si no
// está: de dos sesiones que arrancan a la vez, avisa una. Si no se puede escribir, el aviso sale igual y dice que se va a
// repetir y por qué: callarlo dejaría a la persona sin saber que su ajuste no anda.
//
// Una sesión de Claude Code que nadie lee (`claude -p`, o una de fondo) no lo dice ni lo gasta. En Codex eso no se puede
// saber: un `codex exec` lo dice y lo gasta. También se pierde si el arranque lo deja para el próximo mensaje (tardó más
// que su plazo) y la persona cierra la sesión sin escribir nada.
//
// Pasada la fecha, se borran los dos archivos, su llamada en el gancho y sus pruebas (extension-notices.test.js).
const fs = require('fs');
const path = require('path');

const { entrypointOf } = require('./claude-versions.js');

const LIST = require('./renamed-settings.json');
const MARK = 'renamed-settings-notice.json';
// por dónde entra una sesión que lee una persona, igual que en scripts/hooks/engram-drift-notice.js; vacío: Codex, que no
// dice por dónde entró
const READ_BY_A_PERSON = ['cli', 'claude-vscode', 'claude-desktop', ''];

/** El aviso para esta máquina, o '' si no hay nada que decir, si ya se dijo o si pasó la fecha. `today`: AAAA-MM-DD. */
function renamedSettingsNotice({ stateDir, env = process.env, today = new Date().toISOString().slice(0, 10) }) {
  if (today > LIST.until) return '';
  const found = Object.keys(LIST.renamed).filter((name) => name in env);
  if (!found.length || env.CLAUDE_JOB_DIR || !READ_BY_A_PERSON.includes(entrypointOf(env))) return '';

  let ending = 'Este aviso sale una sola vez.';
  const mark = path.join(stateDir, MARK);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(mark, `${JSON.stringify({ notified_at: today })}\n`, { flag: 'wx' });
  } catch (e) {
    // EEXIST es también lo que da una carpeta del estado que es un archivo: ahí la marca no está
    if (e.code === 'EEXIST' && fs.existsSync(mark)) return '';
    ending = `Este aviso va a salir en cada sesión hasta el ${LIST.until}, porque no se pudo anotar que ya se dijo (${e.code || e.message} en ${mark}).`;
  }
  const names = found.map((name) => (LIST.renamed[name] ? `${name} ahora se llama ${LIST.renamed[name]}` : `${name} ya no existe`));
  return `⚠️ Esta máquina tiene puestos ajustes del arnés con un nombre que ya no se lee, así que no tienen efecto: ${names.join('; ')}. `
    + `Se cambian donde se pusieron: el perfil de la consola, las variables de entorno del sistema o la configuración de la herramienta. ${ending}`;
}

module.exports = { renamedSettingsNotice, LIST, MARK };
