'use strict';
/**
 * model-nickname.js — el nombre de un modelo en una sola forma, la corta: «Opus 5.5», «Sonnet 5», «Opus 5.5 (1M)».
 *
 * Oficinas y Ejecuciones lo escriben igual; el nombre completo (`claude-opus-5-5`) va en el `title`, al pasar el mouse.
 * Acepta el id con versión menor o sin ella (`claude-opus-5`), con fecha al final (`claude-haiku-5-5-20261001`) y con la
 * marca de ventana entre corchetes (`[1m]`). Un id que no es de esa forma va tal cual: no se inventa un apodo.
 *
 * Escrita sin flechas ni plantillas: el cliente de Ejecuciones la lleva copiada en su código (runs.js, `/*APODO_MODELO*\/`).
 */
function modelNickname(id) {
  if (typeof id !== 'string' || !id) return id;
  var marca = /\[([^\]]*)\]$/.exec(id);
  var pelado = id.replace(/\[[^\]]*\]$/, '');
  var m = /^claude-(opus|sonnet|haiku|fable)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(pelado);
  var nombre = m ? m[1].charAt(0).toUpperCase() + m[1].slice(1) + ' ' + m[2] + (m[3] ? '.' + m[3] : '') : pelado;
  return marca ? nombre + ' (' + marca[1].toUpperCase() + ')' : nombre;
}

module.exports = { modelNickname };
