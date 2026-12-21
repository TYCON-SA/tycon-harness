'use strict';
/**
 * trash-folder.js — manda una carpeta a la Papelera de la máquina, sin borrar nada.
 *
 * POR QUÉ. Una carpeta de trabajo cuyo trabajo ya entró a main puede guardar lo que git no ve: la evidencia ignorada de
 * `.advisors/`, notas, un `.env`. Borrarla lo pierde; dejarla la acumula (82 carpetas en la MacBook el 21/12, T-1905) y
 * la oficina las recorre con git. Moverla a la Papelera la saca del camino y deja todo recuperable hasta que la persona
 * la vacíe.
 *
 * DÓNDE. macOS: `~/.Trash`. Linux: la Papelera de freedesktop (`$XDG_DATA_HOME/Trash`, de fábrica
 * `~/.local/share/Trash`), con su archivo `.trashinfo` para que el escritorio la sepa restaurar. Windows: la carpeta
 * `papelera/` de la carpeta del estado del arnés (mover a la Papelera de Windows pide una API que Node no trae).
 *
 * CÓMO. Un `rename`: la carpeta y la Papelera están casi siempre en el mismo disco. Si no (otro volumen), no copia: dice
 * que no pudo y la carpeta queda donde estaba. Un nombre que ya está en la Papelera se desambigua con la hora.
 *
 * Una carpeta de trabajo de git la mueve el barrido (scripts/hooks/worktree-sweep.js) con su registro del repo
 * (`.git/worktrees/<nombre>`) adentro, como `.git-worktree-entry`: para volver a usarla se devuelve la carpeta a su
 * lugar y ese registro a `.git/worktrees/<nombre>`, y queda como estaba.
 *
 *   trash(dir, { home, platform, stateDir, now }) → { ok: true, dest } | { ok: false, why }
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

/** La carpeta de la Papelera donde van los archivos, según el sistema. */
function trashDir({ home = os.homedir(), platform = process.platform, env = process.env, stateDir = null } = {}) {
  if (platform === 'darwin') return { files: path.join(home, '.Trash'), info: null };
  if (platform === 'win32') {
    const sdir = stateDir || require(path.join(__dirname, '..', 'setup', 'harness', 'tycon-home.js')).stateDir(home);
    return { files: path.join(sdir, 'papelera'), info: null };
  }
  const base = env.XDG_DATA_HOME && path.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : path.join(home, '.local', 'share');
  return { files: path.join(base, 'Trash', 'files'), info: path.join(base, 'Trash', 'info') };
}

/** `hijo` es `padre` o está adentro, como compara rutas el sistema (mayúsculas en macOS y Windows). */
const dentroDe = (hijo, padre) => require(path.join(__dirname, '..', '..', 'skills', 'tycon-pipeline', 'scripts', 'lib', 'path-resolver.js')).isInside(hijo, padre);

const stamp = (now) => new Date(now).toISOString().replace(/[-:]/g, '').replace(/\..*$/, '');

/** Mueve `dir` a la Papelera. Nunca borra: si no puede mover, la carpeta queda y dice por qué. */
function trash(dir, { home = os.homedir(), platform = process.platform, env = process.env, stateDir = null, now = Date.now() } = {}) {
  const src = path.resolve(String(dir || ''));
  if (!dir || !fs.existsSync(src)) return { ok: false, why: 'la carpeta ya no está' };
  if (path.dirname(src) === src) return { ok: false, why: 'no muevo la raíz del disco' };
  const t = trashDir({ home, platform, env, stateDir });
  const resolvedHome = path.resolve(home);
  if (dentroDe(resolvedHome, src)) return { ok: false, why: 'no muevo la casa ni una carpeta que la contiene' };
  try { fs.mkdirSync(t.files, { recursive: true }); if (t.info) fs.mkdirSync(t.info, { recursive: true }); } catch (e) {
    return { ok: false, why: `no pude preparar la Papelera ${t.files} (${e.code || e.message})` };
  }
  let name = path.basename(src);
  if (fs.existsSync(path.join(t.files, name))) name = `${name}-${stamp(now)}`;
  for (let i = 2; fs.existsSync(path.join(t.files, name)); i += 1) name = `${path.basename(src)}-${stamp(now)}-${i}`;
  const dest = path.join(t.files, name);
  // freedesktop: el `.trashinfo` va antes del archivo, así el escritorio nunca ve uno sin el otro
  const infoFile = t.info ? path.join(t.info, `${name}.trashinfo`) : null;
  if (infoFile) {
    try { fs.writeFileSync(infoFile, `[Trash Info]\nPath=${encodeURI(src)}\nDeletionDate=${new Date(now).toISOString().replace(/\..*$/, '')}\n`, { flag: 'wx' }); } catch (e) {
      return { ok: false, why: `no pude anotarla en la Papelera (${e.code || e.message})` };
    }
  }
  try { fs.renameSync(src, dest); } catch (e) {
    if (infoFile) { try { fs.rmSync(infoFile, { force: true }); } catch { /* queda un .trashinfo sin archivo: el escritorio lo ignora */ } }
    const why = e.code === 'EXDEV' ? 'la Papelera está en otro disco: no la copio' : (e.code || e.message);
    return { ok: false, why: `no pude moverla a la Papelera (${why})` };
  }
  return { ok: true, dest };
}

module.exports = { trash, trashDir };
