'use strict';
// bash-gate-frozen.js — la puerta de la consola no deja escribir ni borrar una lista de pendientes congelada (renglón 1
// con `tycon:congelada`): los pendientes van al tablero. El criterio vive en scripts/lib/frozen-lists.js; el freno de Edit
// y Write es on-frozen-list-write.js. Vive aparte de bash-gate-records.js para que ese módulo quede debajo de su tope.
const path = require('path');

const { expandirRuta } = require('./command-vars.js');
const { variantesConSeparador, nativePath } = require('./bash-gate-words.js');
const { resolveTarget } = require('./bash-gate-expansions.js');
const { carpetasDelComando, destinosBorrados } = require('./bash-gate-commands.js');
const { cdSinResolver, conLosCdDeSiempre, destinosResueltos, sinMayoresQueNoRedirigen } = require('./bash-gate-scripts.js');

// Una lista de pendientes congelada (renglón 1 con `tycon:congelada`, scripts/lib/frozen-lists.js) no se escribe ni se
// borra por consola: lo que el comando escribe o borra, con cada carpeta donde puede caer una escritura relativa, igual
// que para la coordinadora. Lo que no se resuelve sin ejecutar pasa.
function listasCongeladasPorConsola(event, opts = {}) {
  if (event?.tool_name && event.tool_name !== 'Bash' && event.tool_name !== 'PowerShell') return null;
  if (event?.comandoTalCual != null) return null;
  const original = event?.tool_input?.command;
  if (!original) return null;
  const baseCwd = nativePath(event?.cwd || process.cwd());
  const archivos = () => {
    const out = [];
    for (const cmd of new Set([original, ...variantesConSeparador(original)].map(sinMayoresQueNoRedirigen))) {
      const soloAbsolutos = cdSinResolver(cmd);
      const absoluta = (raw) => {
        const v = String(expandirRuta(cmd, raw).valor);
        return path.isAbsolute(v) || /^~(?:\/|$)/.test(v) || /^\$\{?HOME\}?(?:\/|$)/.test(v);
      };
      for (const cwd of carpetasDelComando(conLosCdDeSiempre(cmd), baseCwd)) {
        for (const d of destinosResueltos(cmd, cwd, process.platform, { keep: () => true })) {
          if (d.sinResolver.length || (soloAbsolutos && !absoluta(d.raw))) continue;
          out.push(d.abs);
        }
        for (const d of destinosBorrados(cmd)) {
          const ruta = expandirRuta(cmd, d.raw);
          if (ruta.sinResolver.length || (soloAbsolutos && !absoluta(d.raw))) continue;
          let base = cwd;
          if (d.base) {
            const b = expandirRuta(cmd, d.base);
            if (b.sinResolver.length) continue;
            base = resolveTarget(b.valor, cwd, process.platform, { homeVariable: true });
          }
          out.push(resolveTarget(ruta.valor, base, process.platform, { homeVariable: true }));
        }
      }
    }
    // PowerShell toma la barra invertida como separador en cualquier sistema (pwsh en Mac y Linux también): fuera de
    // Windows, `.\lista.md` se mira además con la barra común
    if (event?.tool_name === 'PowerShell' && process.platform !== 'win32') {
      for (const f of [...out]) if (f.includes('\\')) out.push(path.resolve(require('./path-resolver.js').slashPath(f)));
    }
    return [...new Set(out)];
  };
  return require(path.join(__dirname, '..', '..', '..', '..', 'scripts', 'lib', 'frozen-lists.js')).judge({
    files: archivos, stateDir: opts.stateDir, home: opts.home,
  });
}

module.exports = { listasCongeladasPorConsola };
