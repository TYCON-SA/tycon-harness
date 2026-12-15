'use strict';
// node-temp-like-windows.js — el proceso se ve como Node en Windows: process.platform es `win32` y la carpeta temporal
// sale de TEMP. Lo cargan con `--require` las pruebas de un freno que en Windows lee distinto una ruta: así la rama de
// Windows corre también en la Mac y en Linux. Las rutas siguen siendo las de la máquina (`path` no cambia).
const os = require('os');

Object.defineProperty(process, 'platform', { value: 'win32' });
os.tmpdir = () => process.env.TEMP || '/temporal-sin-TEMP';
