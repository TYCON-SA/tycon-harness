'use strict';
// La entrada de node de `run-base-controls.sh`: corre el mismo programa, leído del guion de su misma carpeta. Tiene dos
// usos, los dos de Windows:
//   · la firma desde una pestaña (`node <esta entrada> approve …`, con los argumentos del guion): la ventana de
//     permiso comprueba la cadena de procesos desde la consola hasta node, y con el bash del guion en el medio esa cadena
//     se corta. Con esta entrada, node es hijo directo de la consola;
//   · la ventana nueva de `approve --terminal`: el guion de bash le pasa su programa a node por la entrada estándar, y en
//     la ventana la entrada tiene que ser la consola, donde se escriben las tres palabras.
// Deja el ambiente como lo deja el guion de bash antes de lanzar el programa.
try { require('../lib/script-output.js').salidaEntera(); } catch { /* sin la pieza, la salida queda como estaba */ } // la salida llega entera aunque salga en el acto
const fs = require('fs');
const path = require('path');
const Module = require('module');

const guion = path.join(__dirname, 'run-base-controls.sh');
const texto = fs.readFileSync(guion, 'utf8');
const inicio = /<<'JS'\r?\n/.exec(texto);
const fin = inicio ? texto.slice(inicio.index).search(/\r?\nJS\r?\n/) : -1;
if (!inicio || fin < 0) {
  console.error(`🔒 run-base-controls approve: no encuentro el programa dentro de ${guion}: no se firmó nada.`);
  process.exit(9);
}
// las variables de git de quien llama no eligen el repo que mira el programa
for (const v of ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_PREFIX', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES']) delete process.env[v];
// la carpeta del guion y si la entrada es una terminal las pone siempre quien lanza el programa, nunca el ambiente
process.env.BASE_CONTROLS_SELF_DIR = __dirname;
process.env.BASE_CONTROLS_STDIN_INTERACTIVE = process.stdin.isTTY ? '1' : '0';
const programa = new Module(guion, module);
programa.filename = guion;
programa.paths = Module._nodeModulePaths(__dirname);
programa._compile(texto.slice(inicio.index + inicio[0].length, inicio.index + fin + 1), guion);
