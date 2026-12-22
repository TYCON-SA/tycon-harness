'use strict';
// startup-snapshot.js — la foto de una mirada lenta del arranque, que se renueva de fondo.
//
// Un aviso de arranque que tarda (mirar todas las corridas, revisar la memoria de todos los repos) no se espera: el
// arranque dice la foto que dejó la mirada anterior, con su edad, y lanza de fondo la de ahora, que deja la foto para el
// arranque siguiente. Lo usan scripts/hooks/finished-open-notice.js y scripts/hooks/engram-drift-notice.js; cada uno
// decide cuándo una foto vale y cuándo hace falta otra. Esto guarda las piezas comunes, todas en la carpeta del estado
// y con el nombre de quien las usa:
//   · `<nombre>.json`: la foto, escrita de una vez (un archivo aparte y un cambio de nombre): quien la lee nunca ve una
//     a medias. Lleva `ts` (cuándo se miró) y lo que guarde quien la usa.
//   · `<nombre>.attempt`: cuándo se lanzó la última vuelta de fondo. Una vuelta lanzada que no renovó la foto en un rato
//     se nota: quien la usa decide cuánto espera.
//   · `<nombre>.lock`: una vuelta de fondo a la vez por máquina. El candado de un proceso que ya no vive, o uno vencido,
//     se toma; uno sin número de proceso y reciente es de otro que lo está creando, y no se toca.
// La vuelta de fondo es otro proceso, separado del que lo lanzó (no muere con su padre), sin consola ni ventana (también
// en Windows), y corre desde la carpeta del estado: en Windows, una carpeta de trabajo tomada no se deja borrar.
// Nada de esto rompe el arranque: un error deja la foto como estaba y lo dice quien la usa.
const fs = require('fs');
const path = require('path');

const archivo = (stateDir, nombre, ext) => path.join(stateDir, `${nombre}.${ext}`);

/** La foto guardada, o null si no está o no se lee. Sin `ts` numérico no es una foto. */
function leerFoto(stateDir, nombre) {
  try {
    const f = JSON.parse(fs.readFileSync(archivo(stateDir, nombre, 'json'), 'utf8'));
    return f && typeof f === 'object' && Number.isFinite(f.ts) ? f : null;
  } catch { return null; }
}

/** Deja la foto de una vez, con `ts` de ahora (o el que traiga `datos`). true si quedó. */
function guardarFoto(stateDir, nombre, datos) {
  const tmp = path.join(stateDir, `${nombre}.json.${process.pid}.tmp`);
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, ts: Date.now(), ...datos }));
    fs.renameSync(tmp, archivo(stateDir, nombre, 'json'));
    return true;
  } catch {
    try { fs.rmSync(tmp, { force: true }); } catch { /* queda el temporal */ }
    return false;
  }
}

/** Cuándo se lanzó la última vuelta de fondo, o null. */
function ultimoIntento(stateDir, nombre) {
  try {
    const ts = JSON.parse(fs.readFileSync(archivo(stateDir, nombre, 'attempt'), 'utf8')).ts;
    return Number.isFinite(ts) ? ts : null;
  } catch { return null; }
}

/** Anota el intento y lanza `script` con `args` de fondo. Sin poder lanzarla, la foto envejece y lo nota quien la usa. */
function lanzarDeFondo(stateDir, nombre, script, args = ['--background']) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(archivo(stateDir, nombre, 'attempt'), JSON.stringify({ ts: Date.now() }));
    const { spawn } = require('child_process');
    const hijo = spawn(process.execPath, [script, ...args], { cwd: stateDir, detached: true, stdio: 'ignore', windowsHide: true });
    hijo.on('error', () => { /* idem */ });
    hijo.unref();
  } catch { /* idem */ }
}

/** El candado de la vuelta de fondo: true si lo tomó. */
function tomarCandado(stateDir, nombre, venceMs) {
  const ruta = archivo(stateDir, nombre, 'lock');
  for (let intento = 0; intento < 2; intento++) {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      fs.writeFileSync(ruta, String(process.pid), { flag: 'wx' });
      return true;
    } catch (e) {
      if (e.code !== 'EEXIST') return false;
      let vivo = false;
      try {
        const texto = fs.readFileSync(ruta, 'utf8').trim();
        const pid = Number(texto);
        const reciente = Date.now() - fs.statSync(ruta).mtimeMs < venceMs;
        if (reciente && !/^[0-9]+$/.test(texto)) vivo = true;
        else if (reciente && Number.isInteger(pid) && pid > 0) { try { process.kill(pid, 0); vivo = true; } catch (k) { vivo = k.code === 'EPERM'; } }
      } catch { vivo = false; }
      if (vivo) return false;
      try { fs.rmSync(ruta, { force: true }); } catch { return false; }
    }
  }
  return false;
}

/** Suelta el candado sólo si es el propio: si venció y lo tomó otro, es de ese otro. */
function soltarCandado(stateDir, nombre) {
  try {
    const ruta = archivo(stateDir, nombre, 'lock');
    if (fs.readFileSync(ruta, 'utf8').trim() === String(process.pid)) fs.rmSync(ruta, { force: true });
  } catch { /* vence solo */ }
}

module.exports = { leerFoto, guardarFoto, ultimoIntento, lanzarDeFondo, tomarCandado, soltarCandado };
