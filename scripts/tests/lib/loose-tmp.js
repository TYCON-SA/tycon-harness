'use strict';
/**
 * loose-tmp.js — la carpeta temporal propia de una prueba corrida suelta, sin que la prueba la pida.
 *
 * POR QUÉ: por un corredor no queda nada, porque cada suite recibe su carpeta temporal y el corredor la borra. Una prueba
 * corrida suelta (`node --test <archivo>`) escribe en la del sistema, y la mayoría no borra lo que arma. own-tmp.js lo
 * resuelve, pero cada archivo lo tiene que pedir, y casi ninguno lo hace. Esta pieza la cargan los ayudantes que más
 * pruebas usan: la que pide uno queda cubierta sin saberlo.
 *
 * QUÉ HACE: carga own-tmp.js, que arma la carpeta, la borra al salir y borra las de corridas que ya murieron. Sólo si:
 *   · el programa que corre es un archivo de prueba. Un ayudante también lo cargan programas que la prueba lanza, y lo que
 *     ellos dejan para la prueba no se puede borrar cuando terminan;
 *   · no lo lanzó un corredor, que ya le dio una carpeta y la borra él. Así, por un corredor nada cambia: ni lo que mide
 *     de cada suite ni el largo de las rutas, que en Windows tiene tope.
 * Un corredor se reconoce por la casa de la cuenta que arma adentro de la carpeta de la suite (`entornoDeSuite`, de
 * lab-home.js). Si no se lo reconoce, la prueba tiene su carpeta adentro de la del corredor, y se borra igual.
 *
 * Uso: `require('./loose-tmp.js');` antes de cualquier otra carga del ayudante. No va en un ayudante que alguna prueba copia
 * solo a otro árbol: ahí esta pieza no está y la copia no cargaría.
 */
const os = require('os');
const path = require('path');

function underRunner() {
  const account = process.env.TYCON_TEST_ACCOUNT_HOME;
  return Boolean(account) && path.dirname(account) === path.resolve(os.tmpdir());
}

if (/\.test\.js$/.test(process.argv[1] || '') && !underRunner()) require('../../../skills/tycon-pipeline/scripts/tests/lib/own-tmp.js');
