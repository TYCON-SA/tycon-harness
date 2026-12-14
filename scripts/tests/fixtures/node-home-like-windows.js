'use strict';
// node-home-like-windows.js — hace que os.homedir() salga de USERPROFILE, como en Node para Windows (ahí HOME no cuenta).
// Lo cargan con `--require` las pruebas que lanzan un freno con una casa de laboratorio: una prueba que fija sólo HOME
// pasa en la Mac y en Linux y en Windows el freno escribe y lee en la casa de verdad de la máquina (T-1112). Con esto la
// falla se ve también en la Mac. Sin USERPROFILE, la casa no existe: nada cae en la casa de verdad.
const os = require('os');

os.homedir = () => process.env.USERPROFILE || '/casa-sin-USERPROFILE';
