#!/usr/bin/env node
'use strict';
/**
 * nightly-model.js — cómo un proceso de la noche elige proveedor y modelo. Lo consume el proceso de la noche que redacta los
 * aprendizajes del equipo.
 *
 * POR QUÉ EXISTE: un proceso de la noche no es la máquina de un dev: no tiene `models.provider` ni sesión, así que
 * «inherit» no quiere decir nada. El modelo sale de `team-repos.json → models.nightly` (`{ provider, level }`) y de la
 * tabla de ese proveedor (la de Anthropic es fija; la de Ollama la carga la organización), con el tope y la lista de
 * permitidos. Cambiar de Ollama a Haiku es elegir Anthropic en la misma fila del sitio: no toca código ni pipeline.
 * Sin configuración, sin modelo, fuera de la lista o sin llave, devuelve un estado y no cae en otro proveedor ni en
 * un modelo por defecto. La llamada al proveedor no es de acá: es de quien lo consume.
 *
 * Uso: node scripts/lib/nightly-model.js --org-config <team-repos.json> [--json]
 * Salidas: 0 listo · 2 no se pudo leer el archivo · 3 sin configurar, sin modelo o fuera de la lista · 4 falta la llave.
 * El JSON trae siempre las mismas nueve claves (CLAVES), con null donde no aplica. El valor de la llave no se imprime.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const MODELS_JS = path.join(ROOT, 'skills', 'tycon-pipeline', 'scripts', 'lib', 'models.js');

/**
 * El nombre de la variable secreta de cada proveedor de la noche: la crea la organización en el pipeline de la noche
 * y nunca pasa por el perfil. `OLLAMA_API_KEY` es provisorio hasta medirlo contra la documentación de Ollama (P4 de la
 * story): si cambia, se cambia acá.
 */
const NIGHTLY_SECRETS = Object.freeze({ anthropic: 'ANTHROPIC_API_KEY', ollama: 'OLLAMA_API_KEY' });
/** La llave única de la forma nueva (`{ access, provider, model }`): lo que pida la combinación elegida. */
const NIGHTLY_MODEL_KEY = 'NIGHTLY_MODEL_KEY';
/** Las formas de la elección de la noche. */
const NIGHTLY_ACCESS = Object.freeze(['subscription', 'api_key', 'local']);
/**
 * Las combinaciones de proveedor y forma: `ok` se llama (por la CLI o por HTTP); `none` no existe; `later` existe y
 * todavía no se hace. La leen el lector de team-repos.json, este archivo, la llamada (nightly-call.js) y el sitio, que
 * muestra deshabilitadas las que no son `ok`, con el texto `pantalla.nocheCombo.<proveedor>.<forma>` de texts.js.
 */
const NIGHTLY_COMBOS = Object.freeze({
  anthropic: Object.freeze({
    subscription: Object.freeze({ status: 'ok', via: 'cli' }),
    api_key: Object.freeze({ status: 'ok', via: 'http' }),
    local: Object.freeze({ status: 'none', why: 'Anthropic no tiene modelos locales' }),
  }),
  openai: Object.freeze({
    subscription: Object.freeze({ status: 'later', why: 'la suscripción de OpenAI todavía no: falta medir cuánto dura su token' }),
    api_key: Object.freeze({ status: 'ok', via: 'http' }),
    local: Object.freeze({ status: 'none', why: 'los modelos abiertos de OpenAI se corren con Ollama: elegí Ollama, local' }),
  }),
  ollama: Object.freeze({
    subscription: Object.freeze({ status: 'none', why: 'Ollama Cloud se usa con su llave, aunque se pague por plan' }),
    api_key: Object.freeze({ status: 'ok', via: 'http' }),
    local: Object.freeze({ status: 'ok', via: 'http' }),
  }),
});
const CLAVES = ['ok', 'status', 'provider', 'level', 'model', 'capped_from', 'secret', 'warnings', 'message', 'access', 'url'];
const SALIDA = { ok: 0, unreadable: 2, 'not-configured': 3, 'no-model': 3, 'not-allowed': 3, 'not-supported': 3, 'no-secret': 4 };
const DEFAULT_LEVEL = 'economy';
const OLLAMA_LOCAL = 'http://localhost:11434';

/** Un resultado con las once claves, en orden. */
function resultado(campos) {
  const base = { ok: false, status: null, provider: null, level: null, model: null, capped_from: null, secret: null, warnings: [], message: null, access: null, url: null };
  const r = Object.assign(base, campos);
  return Object.fromEntries(CLAVES.map((k) => [k, r[k]]));
}

/** Una llave presente: con valor, y no el `$(NOMBRE)` que deja Azure DevOps cuando la variable secreta no existe. */
function llavePresente(valor) {
  return typeof valor === 'string' && valor.trim() !== '' && !/^\$\([^)]*\)$/.test(valor.trim());
}

/**
 * La elección nueva (`{ access, provider, model, url? }`): la combinación, el modelo con el tope y los permitidos, y la
 * llave única (ninguna con local).
 */
function resolverEleccion({ M, data, noche, env }) {
  const { access, provider } = noche;
  const warnings = [];
  const base = { provider, access, warnings, url: access === 'local' ? String(noche.url || OLLAMA_LOCAL) : null };
  const combo = NIGHTLY_COMBOS[provider] && NIGHTLY_COMBOS[provider][access];
  if (!combo || combo.status !== 'ok') {
    return resultado({ ...base, status: 'not-supported', message: `${provider} con ${access}: ${(combo && combo.why) || 'esa combinación no existe'}` });
  }
  let model = noche.model;
  // en la noche no hay un modelo del dev a qué caer: «inherit» no es un modelo de la noche
  if (model === M.INHERIT) return resultado({ ...base, model, status: 'no-model', message: `el modelo de la noche no puede ser «${M.INHERIT}»: elegí un modelo de ${provider} en el sitio` });
  const tabla = provider !== 'anthropic' && data.providers && typeof data.providers[provider] === 'object' ? data.providers[provider] : {};
  // con Anthropic, el nivel de un apodo o de un identificador de su tabla fija (`ANTHROPIC_API_IDS`)
  const idAnthropic = (m) => Object.keys(M.ANTHROPIC_API_IDS).find((apodo) => M.ANTHROPIC_API_IDS[apodo] === m) || null;
  const nivelDe = (m) => (provider === 'anthropic' ? M.levelOf(m) || M.levelOf(idAnthropic(m)) : M.LEVELS.find((n) => tabla[n] === m) || null);
  let level = nivelDe(model);
  let cappedFrom = null;
  const techo = M.ceilingOf(data);
  if (techo && level) {
    const nivelTope = M.levelOf(techo);
    if (M.LEVELS.indexOf(level) > M.LEVELS.indexOf(nivelTope)) {
      const delTope = provider === 'anthropic' ? M.modelOf(nivelTope) : tabla[nivelTope];
      // sin un modelo en el nivel del tope, la noche no corre por encima de él: como la forma vieja, sin modelo
      if (typeof delTope !== 'string' || !delTope || delTope === M.INHERIT) {
        return resultado({ ...base, model, level, status: 'no-model', message: `${model} pasa el tope obligatorio de la organización (${nivelTope}) y la tabla de ${provider} no trae modelo para ${nivelTope}: cargalo en el sitio (en la noche «inherit» no vale)` });
      }
      warnings.push(`el modelo de la noche (${model}) pasa el tope obligatorio de la organización (${nivelTope}): uso ${delTope}`);
      cappedFrom = model;
      model = delTope;
      level = nivelTope;
    }
  } else if (techo) {
    warnings.push(`el tope no se pudo mirar: ${model} no está en ninguna tabla de ${provider}`);
  }
  const lista = data.allowed && Array.isArray(data.allowed[provider]) && data.allowed[provider].length ? data.allowed[provider] : null;
  const conModelo = { ...base, model, level, capped_from: cappedFrom };
  if (lista && !lista.includes(model)) return resultado({ ...conModelo, status: 'not-allowed', message: `${model} no está entre los permitidos de ${provider}: la noche no corre (en la noche no hay un modelo del dev a qué caer)` });
  if (access === 'local') return resultado({ ...conModelo, ok: true, status: 'ok', message: `${provider} local · ${model} (${base.url})` });
  const secret = { env: NIGHTLY_MODEL_KEY, present: llavePresente(env[NIGHTLY_MODEL_KEY]) };
  if (!secret.present) return resultado({ ...conModelo, secret, status: 'no-secret', message: `falta la llave: la variable secreta ${NIGHTLY_MODEL_KEY} del pipeline de la noche no está definida` });
  return resultado({ ...conModelo, secret, ok: true, status: 'ok', message: `${provider} · ${model} (${access})` });
}

/**
 * El modelo de la noche: `{ ok, status, provider, level, model, capped_from, secret, warnings, message, access, url }`.
 * opts: orgConfig (la ruta del `team-repos.json` de la organización) · env (el ambiente donde se busca la llave).
 * `status`: ok · unreadable · not-configured · no-model · not-allowed · not-supported · no-secret. Nunca tira.
 * Con la forma vieja (`{ provider, level }`), `access` es `api_key` y la llave es la de su proveedor (`NIGHTLY_SECRETS`).
 */
function resolveNightly({ orgConfig, env = process.env } = {}) {
  const M = require(MODELS_JS);
  if (!orgConfig || path.basename(String(orgConfig)) !== 'team-repos.json') {
    return resultado({ status: 'unreadable', message: `no pude leer la configuración de la organización: --org-config tiene que ser un team-repos.json (es ${orgConfig || 'nada'})` });
  }
  const file = path.resolve(String(orgConfig));
  if (!fs.existsSync(file)) return resultado({ status: 'unreadable', message: `no pude leer la configuración de la organización: no existe ${file}` });
  const dir = path.dirname(file);
  // una elección con una combinación que no se hace la niega el lector (y con eso, el archivo entero): se dice cuál
  let crudo = null;
  try { crudo = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* lo dice el lector, abajo */ }
  const eleccion = crudo && crudo.models && crudo.models.nightly && typeof crudo.models.nightly === 'object' ? crudo.models.nightly : null;
  if (eleccion && eleccion.access !== undefined) {
    const combo = NIGHTLY_COMBOS[eleccion.provider] && NIGHTLY_COMBOS[eleccion.provider][eleccion.access];
    if (!combo || combo.status !== 'ok') {
      return resultado({ status: 'not-supported', provider: typeof eleccion.provider === 'string' ? eleccion.provider : null, access: typeof eleccion.access === 'string' ? eleccion.access : null, message: `${eleccion.provider} con ${eleccion.access}: ${(combo && combo.why) || 'esa combinación no existe'}` });
    }
    // «inherit» elegido también lo niega el lector: se dice cuál es el problema, no «ilegible»
    if (eleccion.model === 'inherit') {
      return resultado({ status: 'no-model', provider: eleccion.provider, access: eleccion.access, model: 'inherit', message: 'el modelo de la noche no puede ser «inherit»: elegí un modelo en el sitio' });
    }
  }
  // el lector del árbol de la organización; si ese árbol no lo trae, el de este árbol. Uno que está y no carga se dice
  const propio = path.join(dir, 'scripts', 'lib', 'team-repos.js');
  let teamRepos;
  try { teamRepos = require(propio); } catch (e) {
    // (la primera línea nombra el archivo que falta; las siguientes, la cadena de quién lo pidió)
    if (!(e && e.code === 'MODULE_NOT_FOUND' && String(e.message).split('\n')[0].includes(propio))) {
      return resultado({ status: 'unreadable', message: `no pude cargar el lector ${propio} (${String((e && e.message) || e).split('\n')[0]})` });
    }
    teamRepos = require(path.join(ROOT, 'scripts', 'lib', 'team-repos.js'));
  }
  const org = M.readOrgModels({ dir, teamRepos });
  if (org.problem) return resultado({ status: 'unreadable', message: org.problem });
  const data = org.declared ? org.data : null;
  const noche = data && data.nightly && typeof data.nightly === 'object' ? data.nightly : null;
  if (!noche) return resultado({ status: 'not-configured', message: 'sin modelo configurado: la organización no declara models.nightly (se elige en el sitio, en la fila «El proceso de la noche»)' });
  if (noche.access !== undefined) return resolverEleccion({ M, data, noche, env });
  const provider = noche.provider;
  const warnings = [];
  let level = M.isLevel(noche.level) ? noche.level : DEFAULT_LEVEL;
  let cappedFrom = null;
  // el tope antes de traducir: el nivel se recorta y recién después se busca el modelo del proveedor
  const techo = M.ceilingOf(data);
  if (techo) {
    const recortado = M.levelOf(M.capAt(M.modelOf(level), techo));
    if (recortado !== level) {
      warnings.push(`el proceso de la noche en ${level} pasa el tope obligatorio de la organización (${M.levelOf(techo)}): uso ${recortado}`);
      cappedFrom = level;
      level = recortado;
    }
  }
  const avisos = [];
  const r = M.resolveProviderModel({ org: data, provider, level, warnings: avisos });
  const secretEnv = NIGHTLY_SECRETS[provider] || null;
  const base = { provider, access: 'api_key', level, capped_from: cappedFrom, warnings };
  if (r.outside) return resultado({ ...base, status: 'not-allowed', message: `${r.outside} no está entre los permitidos de ${provider}: la noche no corre (en la noche no hay un modelo del dev a qué caer)` });
  if (!r.model || r.model === M.INHERIT) return resultado({ ...base, status: 'no-model', message: `la tabla de ${provider} no trae modelo para ${level}: cargalo en el sitio (en la noche «inherit» no vale)` });
  const secret = { env: secretEnv, present: llavePresente(env[secretEnv]) };
  if (!secret.present) return resultado({ ...base, model: r.model, secret, status: 'no-secret', message: `falta la llave: la variable secreta ${secretEnv} del pipeline de la noche no está definida` });
  return resultado({ ...base, model: r.model, secret, ok: true, status: 'ok', message: `${provider} · ${r.model} (${level})` });
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf('--org-config');
  const r = resolveNightly({ orgConfig: i >= 0 ? argv[i + 1] : null, env: process.env });
  if (argv.includes('--json')) process.stdout.write(`${JSON.stringify(r, null, 2)}\n`);
  else {
    process.stdout.write(`${r.ok ? 'listo' : r.status}: ${r.message}\n`);
    if (r.secret) process.stdout.write(`llave: ${r.secret.env} (${r.secret.present ? 'presente' : 'ausente'})\n`);
    for (const w of r.warnings) process.stdout.write(`aviso: ${w}\n`);
  }
  process.exitCode = SALIDA[r.status];
}

module.exports = { resolveNightly, NIGHTLY_SECRETS, NIGHTLY_MODEL_KEY, NIGHTLY_ACCESS, NIGHTLY_COMBOS, OLLAMA_LOCAL, CLAVES };
