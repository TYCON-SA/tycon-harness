'use strict';

/**
 * nightly-model.test.js — cómo un proceso de la noche elige proveedor y modelo (scripts/lib/nightly-model.js). Lo
 * consume el proceso de la noche que redacta los aprendizajes del equipo.
 *
 * Lo que no se puede perder: el modelo sale de `models.nightly` y de la tabla de su proveedor, con el tope y la lista
 * de permitidos; sin configuración, sin modelo, fuera de la lista o sin llave no cae en otra cosa (un estado y una
 * salida); el JSON trae siempre las mismas once claves; el valor de la llave no se imprime nunca. Todo en laboratorios
 * (`team-repos.json` de acme); el ambiente de cada caso se pasa por argumento, nunca el de la máquina.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const CLI = path.join(ROOT, 'scripts', 'lib', 'nightly-model.js');
const NM = require(CLI);
const CLAVES = ['ok', 'status', 'provider', 'level', 'model', 'capped_from', 'secret', 'warnings', 'message', 'access', 'url'];

/** Un `team-repos.json` de laboratorio (acme) con `models`; un texto se escribe tal cual. */
function org(models, nombre = 'team-repos.json') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-model-'));
  const doc = {
    version: 1,
    public: { platform: 'github', org: 'acme', repo: 'harness' },
    profile: { platform: 'github', org: 'acme', repo: 'harness-profile' },
    operations: { platform: 'github', org: 'acme', repo: 'harness-ops' },
    ...(models !== undefined ? { models } : {}),
  };
  const file = path.join(d, nombre);
  fs.writeFileSync(file, typeof models === 'string' ? models : JSON.stringify(doc, null, 2));
  return file;
}
function correr(orgConfig, env = {}) {
  const r = spawnSync(process.execPath, [CLI, '--org-config', orgConfig, '--json'], { encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
  let json = null;
  try { json = JSON.parse(r.stdout); } catch (_) { /* no es JSON */ }
  return { status: r.status, stdout: r.stdout, stderr: r.stderr, json };
}
const OLLAMA = { providers: { ollama: { economy: 'gemma4:31b-cloud', balanced: 'gpt-oss:120b-cloud' } } };

test('T27 Nightly_OllamaEconomy_Gemma @story-2.73 @ac-21', () => {
  const r = correr(org({ ...OLLAMA, nightly: { provider: 'ollama', level: 'economy' } }), { OLLAMA_API_KEY: 'x' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual([r.json.ok, r.json.status, r.json.provider, r.json.level, r.json.model], [true, 'ok', 'ollama', 'economy', 'gemma4:31b-cloud']);
  assert.deepStrictEqual(r.json.secret, { env: 'OLLAMA_API_KEY', present: true });
  // la función, con la ruta del archivo y el ambiente por argumento
  const f = NM.resolveNightly({ orgConfig: org({ ...OLLAMA, nightly: { provider: 'ollama' } }), env: { OLLAMA_API_KEY: 'x' } });
  assert.deepStrictEqual([f.ok, f.level, f.model], [true, 'economy', 'gemma4:31b-cloud'], 'sin nivel, economy');
  assert.deepStrictEqual(NM.NIGHTLY_SECRETS, { anthropic: 'ANTHROPIC_API_KEY', ollama: 'OLLAMA_API_KEY' });
});

test('T28 Nightly_CambioAAnthropic_Haiku @story-2.73 @ac-22', () => {
  const file = org({ ...OLLAMA, nightly: { provider: 'anthropic' } });
  const antes = fs.readFileSync(file, 'utf8');
  const r = correr(file, { ANTHROPIC_API_KEY: 'x' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual([r.json.provider, r.json.model, r.json.secret.env], ['anthropic', 'haiku', 'ANTHROPIC_API_KEY']);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), antes, 'no toca el archivo');
});

test('T29 Nightly_SinConfigurar_Sale3 @story-2.73 @ac-23', () => {
  for (const models of [OLLAMA, undefined]) {
    const r = correr(org(models), { OLLAMA_API_KEY: 'x', ANTHROPIC_API_KEY: 'x' });
    assert.strictEqual(r.status, 3, r.stdout);
    assert.deepStrictEqual([r.json.ok, r.json.status, r.json.model], [false, 'not-configured', null], 'sin modelo por defecto');
    assert.match(r.json.message, /models\.nightly/);
  }
});

test('T30 Nightly_SinModeloOFueraDeLaLista_Sale3 @story-2.73 @ac-23', () => {
  const casos = [
    [{ providers: { ollama: { balanced: 'gpt-oss:120b-cloud' } }, nightly: { provider: 'ollama' } }, 'no-model'],
    [{ providers: { ollama: { economy: 'inherit' } }, nightly: { provider: 'ollama' } }, 'no-model'],
    [{ ...OLLAMA, allowed: { ollama: ['gpt-oss:120b-cloud'] }, nightly: { provider: 'ollama' } }, 'not-allowed'],
    [{ allowed: { anthropic: ['sonnet'] }, nightly: { provider: 'anthropic' } }, 'not-allowed'],
  ];
  for (const [models, status] of casos) {
    const r = correr(org(models), { OLLAMA_API_KEY: 'x', ANTHROPIC_API_KEY: 'x' });
    assert.strictEqual(r.status, 3, JSON.stringify(models));
    assert.deepStrictEqual([r.json.ok, r.json.status], [false, status], JSON.stringify(models));
    assert.ok(r.json.message, 'dice qué falta');
  }
});

test('T31 Nightly_SinLlave_Sale4_NoImprimeElValor @story-2.73 @ac-24', () => {
  const file = org({ ...OLLAMA, nightly: { provider: 'ollama' } });
  for (const env of [{}, { OLLAMA_API_KEY: '' }, { OLLAMA_API_KEY: '$(OLLAMA_API_KEY)' }]) {
    const r = correr(file, env);
    assert.strictEqual(r.status, 4, JSON.stringify(env));
    assert.deepStrictEqual([r.json.status, r.json.provider, r.json.model, r.json.secret.env, r.json.secret.present], ['no-secret', 'ollama', 'gemma4:31b-cloud', 'OLLAMA_API_KEY', false]);
  }
  const con = correr(file, { OLLAMA_API_KEY: 's3cr3t' });
  assert.strictEqual(con.status, 0);
  for (const r of [con, correr(file, { OLLAMA_API_KEY: '$(OLLAMA_API_KEY)' })]) assert.doesNotMatch(r.stdout + r.stderr, /s3cr3t/);
  const texto = spawnSync(process.execPath, [CLI, '--org-config', file], { encoding: 'utf8', env: { PATH: process.env.PATH, OLLAMA_API_KEY: 's3cr3t' } });
  assert.doesNotMatch(texto.stdout + texto.stderr, /s3cr3t/, 'tampoco en texto');
});

test('T32 Nightly_ArchivoIlegible_Sale2 @story-2.73 @ac-24', () => {
  const casos = [org('{ roto'), path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'nightly-model-')), 'team-repos.json'), org({ nightly: { provider: 'ollama' } }, 'otro.json')];
  for (const file of casos) {
    const r = correr(file, { OLLAMA_API_KEY: 'x' });
    assert.strictEqual(r.status, 2, `${file}: ${r.stdout}`);
    assert.deepStrictEqual([r.json.ok, r.json.status, r.json.model], [false, 'unreadable', null], file);
    assert.ok(r.json.message, file);
  }
});

test('T32b Nightly_LectorQueNoCarga_Sale2 @story-2.73 @ac-24 — un lector que está y pide un módulo que falta no se reemplaza callado', () => {
  const file = org({ ...OLLAMA, nightly: { provider: 'ollama' } });
  const lib = path.join(path.dirname(file), 'scripts', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, 'team-repos.js'), "require('./no-existe-acme.js');\n");
  const r = correr(file, { OLLAMA_API_KEY: 'x' });
  assert.strictEqual(r.status, 2, r.stdout);
  assert.strictEqual(r.json.status, 'unreadable');
  assert.match(r.json.message, /no-existe-acme/);
});

test('T33 Nightly_TechoRecortaElNivel @story-2.73 @ac-25', () => {
  const models = { mandatory_ceiling: true, ceiling: 'economy', providers: { ollama: { economy: 'gemma4:31b-cloud', strong: 'qwen3:480b-cloud' } }, nightly: { provider: 'ollama', level: 'strong' } };
  const r = correr(org(models), { OLLAMA_API_KEY: 'x' });
  assert.strictEqual(r.status, 0, r.stderr);
  assert.deepStrictEqual([r.json.level, r.json.capped_from, r.json.model], ['economy', 'strong', 'gemma4:31b-cloud']);
  assert.strictEqual(r.json.warnings.length, 1);
  assert.match(r.json.warnings[0], /tope/);
});

test('T34 Nightly_JsonContrato_ClavesFijas @story-2.73 @ac-26', () => {
  const ok = correr(org({ ...OLLAMA, nightly: { provider: 'ollama' } }), { OLLAMA_API_KEY: 'x' }).json;
  const mal = correr(org(OLLAMA), {}).json;
  for (const j of [ok, mal]) assert.deepStrictEqual(Object.keys(j), CLAVES);
  assert.strictEqual(ok.capped_from, null);
  assert.deepStrictEqual([mal.provider, mal.level, mal.model, mal.capped_from, mal.secret], [null, null, null, null, null]);
  assert.deepStrictEqual(mal.warnings, []);
});

const KEY = 'NIGHTLY_MODEL_KEY';
const nueva = (nightly, extra = {}) => org({ ...OLLAMA, ...extra, nightly });

test('T14 NightlyModel_ResolvesTheChoiceAndOneKey @story-4.15 @ac-9', () => {
  // cada combinación que existe, con la llave única (local, sin llave)
  const casos = [
    [{ access: 'subscription', provider: 'anthropic', model: 'haiku' }, { level: 'economy', secret: KEY }],
    [{ access: 'api_key', provider: 'anthropic', model: 'sonnet' }, { level: 'balanced', secret: KEY }],
    [{ access: 'api_key', provider: 'openai', model: 'gpt-5-mini' }, { level: null, secret: KEY }],
    [{ access: 'api_key', provider: 'ollama', model: 'gemma4:31b-cloud' }, { level: 'economy', secret: KEY }],
  ];
  for (const [nightly, esperado] of casos) {
    const r = correr(nueva(nightly), { [KEY]: 'x' });
    assert.strictEqual(r.status, 0, `${JSON.stringify(nightly)}: ${r.stdout}`);
    assert.deepStrictEqual([r.json.access, r.json.provider, r.json.model, r.json.level, r.json.url], [nightly.access, nightly.provider, nightly.model, esperado.level, null]);
    assert.deepStrictEqual(r.json.secret, { env: esperado.secret, present: true });
    assert.deepStrictEqual(Object.keys(r.json), CLAVES);
  }
  const local = correr(nueva({ access: 'local', provider: 'ollama', model: 'llama3:8b', url: 'http://ollama.interno:11434' }), {});
  assert.strictEqual(local.status, 0, local.stdout);
  assert.deepStrictEqual([local.json.access, local.json.url, local.json.secret], ['local', 'http://ollama.interno:11434', null]);
  const localFabrica = NM.resolveNightly({ orgConfig: nueva({ access: 'local', provider: 'ollama', model: 'llama3:8b' }), env: {} });
  assert.strictEqual(localFabrica.url, 'http://localhost:11434');

  // los permitidos y el tope
  const fuera = correr(nueva({ access: 'api_key', provider: 'ollama', model: 'otro:7b' }, { allowed: { ollama: ['gemma4:31b-cloud'] } }), { [KEY]: 'x' });
  assert.deepStrictEqual([fuera.status, fuera.json.status], [3, 'not-allowed']);
  const tope = correr(nueva({ access: 'api_key', provider: 'anthropic', model: 'opus' }, { mandatory_ceiling: true, ceiling: 'balanced' }), { [KEY]: 'x' });
  assert.deepStrictEqual([tope.json.ok, tope.json.model, tope.json.capped_from], [true, 'sonnet', 'opus']);
  assert.match(tope.json.warnings.join(' '), /tope/);
  const sinTabla = correr(nueva({ access: 'api_key', provider: 'ollama', model: 'sin-tabla:1b' }, { mandatory_ceiling: true, ceiling: 'economy' }), { [KEY]: 'x' });
  assert.deepStrictEqual([sinTabla.json.ok, sinTabla.json.model], [true, 'sin-tabla:1b']);
  assert.match(sinTabla.json.warnings.join(' '), /tope no se pudo mirar/);

  // una combinación que no existe: no llama a nada, sale 3, y dice forma y proveedor
  const ninguna = correr(nueva({ access: 'local', provider: 'anthropic', model: 'haiku' }), { [KEY]: 'x' });
  assert.strictEqual(ninguna.status, 3);
  assert.deepStrictEqual([ninguna.json.ok, ninguna.json.status, ninguna.json.access, ninguna.json.provider], [false, 'not-supported', 'local', 'anthropic']);
  assert.match(ninguna.json.message, /Anthropic no tiene modelos locales/);

  // la forma vieja, como hoy: la llave de su proveedor, como llave de API
  const vieja = correr(org({ ...OLLAMA, nightly: { provider: 'anthropic' } }), { ANTHROPIC_API_KEY: 'x' });
  assert.deepStrictEqual([vieja.json.access, vieja.json.secret.env, vieja.json.model], ['api_key', 'ANTHROPIC_API_KEY', 'haiku']);
  const viejaOllama = correr(org({ ...OLLAMA, nightly: { provider: 'ollama' } }), { OLLAMA_API_KEY: 'x' });
  assert.deepStrictEqual([viejaOllama.json.access, viejaOllama.json.secret.env], ['api_key', 'OLLAMA_API_KEY']);

  // sin la llave: no-secret con la variable, y con la forma y el proveedor para el paso que instala la CLI
  const sinLlave = correr(nueva({ access: 'subscription', provider: 'anthropic', model: 'haiku' }), { ANTHROPIC_API_KEY: 'x', OLLAMA_API_KEY: 'x' });
  assert.deepStrictEqual([sinLlave.status, sinLlave.json.status, sinLlave.json.access, sinLlave.json.provider], [4, 'no-secret', 'subscription', 'anthropic']);
  assert.deepStrictEqual(sinLlave.json.secret, { env: KEY, present: false });
  assert.match(sinLlave.json.message, /NIGHTLY_MODEL_KEY/);
});

test('T24 NightlyCombos_SameTableEverywhere @story-4.15 @ac-20', async () => {
  const TEAM = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  const NC = require(path.join(ROOT, 'scripts', 'lib', 'nightly-call.js'));
  const { TEXTOS } = require(path.join(ROOT, 'scripts', 'site', 'texts.js'));
  const nada = () => { throw new Error('no tenía que llamar'); };
  let vistas = 0;
  for (const [provider, formas] of Object.entries(NM.NIGHTLY_COMBOS)) {
    for (const [access, combo] of Object.entries(formas)) {
      vistas += 1;
      const nightly = { access, provider, model: provider === 'anthropic' ? 'haiku' : 'modelo:1b' };
      const lector = TEAM.modelsProblems({ nightly }).map((p) => p.path);
      const r = NM.resolveNightly({ orgConfig: nueva(nightly), env: { [KEY]: 'x' } });
      const c = await NC.call({ choice: nightly, secretEnv: KEY, env: { [KEY]: 'x' }, prompt: 'p', maxTokens: 10,
        // una combinación no soportada no llama: si lo hace, `nada` tira
        fetchImpl: combo.status === 'ok' ? async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ content: [{ type: 'text', text: 'a' }], choices: [{ message: { content: 'a' } }], message: { content: 'a' } }) }) : nada,
        spawnSync: combo.status === 'ok' ? () => ({ status: 0, stdout: 'a' }) : nada });
      const texto = TEXTOS[`pantalla.nocheCombo.${provider}.${access}`];
      if (combo.status === 'ok') {
        assert.deepStrictEqual(lector, [], `${provider}/${access}: el lector la acepta`);
        assert.notStrictEqual(r.status, 'not-supported', `${provider}/${access}`);
        assert.strictEqual(c.ok, true, `${provider}/${access}: la llamada llama`);
      } else {
        assert.ok(['none', 'later'].includes(combo.status), `${provider}/${access}: ${combo.status}`);
        assert.deepStrictEqual(lector, ['models.nightly.access'], `${provider}/${access}: el lector la niega`);
        assert.strictEqual(r.status, 'not-supported', `${provider}/${access}`);
        assert.deepStrictEqual(c, { ok: false, fallo: 'combinacion_no_soportada' }, `${provider}/${access}`);
        assert.ok(texto && texto.es && texto.en, `${provider}/${access}: el sitio la explica en los dos idiomas`);
      }
    }
  }
  assert.strictEqual(vistas, 9, 'tres proveedores por tres formas');
});

// El tope obligatorio y «inherit» con la elección nueva: la noche no corre un modelo que el tope no permite
test('R1 NightlyModel_Ceiling_NoTableModelAtCeiling_NoModel @story-4.15 @ac-9 — el tope no se salta en silencio', () => {
  const tope = { mandatory_ceiling: true, ceiling: 'economy' };
  // la tabla pone el modelo por encima del tope y no tiene modelo en el nivel del tope: la noche no corre, como la forma vieja
  for (const [provider, tabla, model] of [['ollama', { strong: 'big-model' }, 'big-model'], ['openai', { max: 'gpt-big' }, 'gpt-big']]) {
    const r = NM.resolveNightly({ orgConfig: org({ ...tope, providers: { [provider]: tabla }, nightly: { access: 'api_key', provider, model } }), env: { [KEY]: 'x' } });
    assert.deepStrictEqual([r.ok, r.status], [false, 'no-model'], `${provider}: ${r.message}`);
    assert.match(r.message, /economy/);
  }
  // el modelo del tope es «inherit»: tampoco vale de noche
  const inh = NM.resolveNightly({ orgConfig: org({ ...tope, providers: { ollama: { economy: 'inherit', strong: 'big-model' } }, nightly: { access: 'api_key', provider: 'ollama', model: 'big-model' } }), env: { [KEY]: 'x' } });
  assert.deepStrictEqual([inh.ok, inh.status], [false, 'no-model'], inh.message);
  assert.notStrictEqual(inh.model, 'inherit');
  // un identificador de Anthropic de su tabla fija tiene el nivel de su apodo, y el tope lo recorta
  for (const [id, ceiling, esperado] of [['claude-opus-5-5', 'economy', 'haiku'], ['claude-fable-5-1', 'balanced', 'sonnet']]) {
    const r = NM.resolveNightly({ orgConfig: org({ mandatory_ceiling: true, ceiling, nightly: { access: 'api_key', provider: 'anthropic', model: id } }), env: { [KEY]: 'x' } });
    assert.deepStrictEqual([r.ok, r.model, r.capped_from], [true, esperado, id], `${id}: ${r.message}`);
    assert.ok(!r.warnings.some((w) => /no se pudo mirar/.test(w)), `${id}: ${r.warnings.join(' | ')}`);
  }
});

test('R2 NightlyModel_InheritIsNotANightModel @story-4.15 @ac-9 — «inherit» como modelo elegido no corre', () => {
  for (const nightly of [{ access: 'api_key', provider: 'ollama', model: 'inherit' }, { access: 'api_key', provider: 'openai', model: 'inherit' }, { access: 'local', provider: 'ollama', model: 'inherit' }]) {
    const r = NM.resolveNightly({ orgConfig: org({ nightly }), env: { [KEY]: 'x' } });
    assert.deepStrictEqual([r.ok, r.status], [false, 'no-model'], JSON.stringify(nightly));
  }
});
