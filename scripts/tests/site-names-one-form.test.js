'use strict';
// Un nombre en una sola forma entre pantallas (recorrido F21): el producto declarado manda sobre la carpeta y el proyecto
// de la plataforma; el modelo va con su apodo corto y el nombre completo al pasar el mouse; Ejecuciones dice por qué sus
// pasos no se numeran como «Cómo trabaja».
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..', '..');
const runs = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs.js'));
const views = require(path.join(ROOT, 'scripts', 'site', 'views.js'));
const { modelNickname } = require(path.join(ROOT, 'scripts', 'lib', 'model-nickname.js'));
const { tokensCard } = require(path.join(ROOT, 'scripts', 'tools', 'office.js'));

const REPOS = [
  { producto: 'Junco', ruta: 'JuncoFF/JuncoBackend', ado: 'JuncoFF/JuncoBackend' },
  { producto: 'Totora', ruta: 'Totora/TotoraForms', ado: 'Totora%20Creditos/TotoraForms' },
  { producto: 'Ceibo', ruta: 'Ceibo/CeiboBackend', ado: 'Ceibo/CeiboBackend' },
];

test('T1 Ejecuciones: la carpeta de una máquina pasa al producto declarado', () => {
  const corridas = [
    { producto: 'JuncoFF/JuncoHistorias', remoto: 'JuncoFF/JuncoHistorias' },
    { producto: 'Copias/JuncoHistorias', remoto: 'JuncoFF/JuncoHistorias' },
    { producto: 'CeiboBackend' },
    { producto: 'workspace/OtroApi', remoto: 'Otro/OtroApi' },
    { producto: 'tmp/x', lab: true },
  ];
  runs.agruparRepos(corridas, REPOS);
  assert.deepStrictEqual(corridas.map((c) => [c.producto, c.grupo]), [
    ['Junco/JuncoHistorias', 'Junco'],
    ['Junco/JuncoHistorias', 'Junco'],
    ['Ceibo/CeiboBackend', 'Ceibo'],
    ['workspace/OtroApi', null],
    ['tmp/x', 'laboratorio'],
  ]);
  // se puede volver a correr: el nombre ya traducido sigue cruzando con su producto
  runs.agruparRepos(corridas, REPOS);
  assert.deepStrictEqual(corridas.slice(0, 3).map((c) => [c.producto, c.grupo]), [['Junco/JuncoHistorias', 'Junco'], ['Junco/JuncoHistorias', 'Junco'], ['Ceibo/CeiboBackend', 'Ceibo']]);
});

test('T2 Ejecuciones: una carpeta que declaran dos productos no cruza', () => {
  const corridas = [{ producto: 'Comun/Otro' }];
  runs.agruparRepos(corridas, [{ producto: 'A', ruta: 'Comun/A1' }, { producto: 'B', ruta: 'Comun/B1' }]);
  assert.deepStrictEqual([corridas[0].producto, corridas[0].grupo], ['Comun/Otro', null]);
});

test('T3 Inicio: el proyecto de la plataforma de un pull request se nombra por su producto declarado', () => {
  const nombrar = views.nombradorDeProductos([
    { producto: 'Junco', proyectos: ['JuncoFF'], repos: ['JuncoFF/JuncoBackend'] },
    { producto: 'Totora', proyectos: ['Totora Creditos'], repos: ['Totora Creditos/TotoraForms'] },
  ]);
  assert.strictEqual(nombrar('JuncoFF', 'JuncoHistorias'), 'Junco');
  assert.strictEqual(nombrar('totora creditos', 'TotoraForms'), 'Totora');
  assert.strictEqual(nombrar('Otro', 'OtroApi'), 'Otro');
  const [, texto] = views.renglonDePr({ numero: 7, proyecto: 'JuncoFF', repo: 'JuncoHistorias', dias: 3 }, 'es', nombrar);
  assert.match(texto, /^#7 Junco \/ JuncoHistorias · 3 días$/);
});

test('T4 el modelo: apodo corto, y el id que no se conoce va tal cual', () => {
  assert.strictEqual(modelNickname('claude-opus-5-5'), 'Opus 5.5');
  assert.strictEqual(modelNickname('claude-opus-5'), 'Opus 5');
  assert.strictEqual(modelNickname('claude-haiku-5-5-20261001'), 'Haiku 5.5');
  assert.strictEqual(modelNickname('claude-opus-5-5[1m]'), 'Opus 5.5 (1M)');
  assert.strictEqual(modelNickname('gpt-x'), 'gpt-x');
});

test('T5 Oficinas: la tarjeta lleva el apodo y aparte el nombre completo, que la página pone al pasar el mouse', () => {
  const c = tokensCard({ noMedido: true, modelo: 'claude-opus-5', esfuerzo: 'high' });
  assert.strictEqual(c.modelo, 'Opus 5');
  assert.strictEqual(c.modeloCompleto, 'claude-opus-5');
  const page = fs.readFileSync(path.join(ROOT, 'scripts', 'tools', 'office', 'page.js'), 'utf8');
  assert.match(page, /add\("Modelo",[^;]*\{title:a\.modeloCompleto\|\|""\}\)/, 'el panel');
  assert.match(page, /sm\.title=quienEs\.modeloCompleto/, 'la tarjeta');
  const { FIELDS } = require(path.join(ROOT, 'scripts', 'tools', 'office', 'fields.js'));
  assert.ok(JSON.stringify(FIELDS).includes('modeloCompleto'), 'el nombre completo viaja al sitio');
});

test('T6 Ejecuciones: el detalle dice el modelo corto y el completo en el title; la página explica los pasos', () => {
  assert.match(runs.CLIENTE, /'<span title="' \+ esc\(m\) \+ '">' \+ esc\(modelNickname\(m\)\)/);
  const nickname = vm.runInNewContext(`(${runs.CLIENTE.match(/var modelNickname = (function modelNickname[\s\S]*?\n\});/)[1]})`);
  assert.strictEqual(nickname('claude-opus-5-5'), 'Opus 5.5');
  const textos = require(path.join(ROOT, 'scripts', 'nightly', 'dashboard', 'runs-texts.js'));
  const k = textos.TEXTOS;
  assert.ok(k, 'falta el texto de los pasos');
  assert.match(k['corridas.v.pasosComoTrabaja'].es, /«Cómo trabaja» muestra 11/);
});
