'use strict';
/**
 * bash-gate-signed-folders.js — la consola no borra ni mueve las firmas de las exenciones del repo (T-572).
 *
 * Las exenciones de una historia (`.tycon/exemptions/`, y el archivo viejo `.tycon/exemptions.jsonl`) y las exenciones
 * en vivo de un criterio (`.tycon/runtime-waivers/`, y su `.jsonl`) son firmas de la persona. Escribirlas a mano ya frena
 * (bash-gate-records.js, como cualquier constancia). Este freno cubre lo otro: sacarlas del repo con `rm`, `mv`,
 * `git rm` (también con `--cached`, que las saca del commit), `git mv`, `trash`, `shred`, `find … -delete`, y los de
 * Windows (`del`, `rd`, `move`, `Remove-Item`, `Move-Item`, también dentro de `cmd /c`). Frena si lo que se borra o se
 * mueve es un archivo de esas carpetas, la carpeta misma o una carpeta que la contiene (`rm -rf .tycon`).
 *
 * El criterio es el de las constancias: una ruta que no se puede resolver sin correr el comando (una variable sin valor,
 * un `cd` a una variable) frena si nombra la carpeta. Lo que queda afuera, a propósito:
 *  - borrar el repo entero o una copia de trabajo (la carpeta con `.git`): las firmas commiteadas siguen en su
 *    historial, y una sin commitear la cuida el freno de la constancia sin commitear (bash-gate-scripts.js);
 *  - una carpeta fuera de un repo de git (una prueba en una carpeta temporal): no es la firma de un repo;
 *  - lo que borra en bloque sin nombrar la carpeta (`git clean -fd`, `git reset --hard`, `git stash -u`,
 *    `find . -delete` desde la raíz) y un texto que llega a un shell por otro lado (`echo "rm …" | sh`, el cuerpo de
 *    un heredoc a `bash`);
 *  - un programa que borra (`node -e "fs.unlinkSync(…)"`, `os.remove`, `shutil.rmtree`): leer su texto frena también
 *    los programas que sólo nombran la llamada en una cadena (como las pruebas de este freno), y el objetivo es cero
 *    frenos de más.
 * El freno cuida de errores, no de quien quiere esquivarlo. Lo que se commitea igual pasa por el portón de CI.
 * Vive aparte de bash-gate-records.js para que ese módulo quede debajo de su tope.
 */
const fs = require('fs');
const path = require('path');

const { expandirRuta } = require('./command-vars.js');
const { BORRA_O_MUEVE, PREFIJO, expandirLlaves, nativePath, palabras } = require('./bash-gate-words.js');
const { expandirComodin, nombreDeComando, palabrasEnteras, resolveTarget } = require('./bash-gate-expansions.js');
const { carpetasDeLosCdDeConstancias, origenesMovidos, quitarCuerposDeHeredoc, tramos } = require('./bash-gate-targets.js');
const { comandosAnidados, deshacenEnBloque, destinosBorrados } = require('./bash-gate-commands.js');

// las carpetas de un archivo por firma, por su nombre (el `.jsonl` viejo va al lado, con el mismo nombre)
const CARPETAS = ['exemptions', 'runtime-waivers'];
// un texto que nombra una de las carpetas, o su archivo viejo: `.tycon/exemptions`, `.tycon/runtime-waivers.jsonl`
const NOMBRA = /\.tycon[\\/]+(?:exemptions|runtime-waivers)(?:\.jsonl)?(?![\w-])/i;

const norm = (p) => String(p || '').replace(/\\/g, '/');
// ¿está en el disco? PowerShell toma la barra invertida como separador en cualquier sistema (pwsh en Mac y Linux
// también): fuera de Windows, `.tycon\exemptions` se mira además con la barra común
const existe = (p) => fs.existsSync(p) || (process.platform !== 'win32' && String(p).includes('\\') && fs.existsSync(norm(p)));

/** El tipo de firma de la ruta (`exemptions` o `runtime-waivers`) si es la carpeta, su archivo viejo o algo adentro; si no, null. */
function tipoDe(abs) {
  const m = /(?:^|\/)\.tycon\/(exemptions|runtime-waivers)(?:\.jsonl$|\/|$)/i.exec(norm(abs));
  return m ? m[1].toLowerCase() : null;
}

/** La carpeta de arriba más cercana con `.git` (archivo o carpeta), o null: la raíz del repo o de la copia de trabajo. */
function raizDelRepo(abs) {
  let d = path.dirname(abs);
  for (;;) {
    if (fs.existsSync(path.join(d, '.git'))) return d;
    const arriba = path.dirname(d);
    if (arriba === d) return null;
    d = arriba;
  }
}

/**
 * ¿Borrar o mover `abs` saca firmas de un repo? `[tipo]` de lo que alcanza, vacío si nada. Fuera de un repo no cuenta, y
 * la raíz del repo tampoco (se borra el repo entero, no una firma). Lo que no está en el disco no tiene firma que sacar:
 * una ruta mal leída de un texto no frena.
 */
function alcanzadas(abs) {
  if (fs.existsSync(path.join(abs, '.git'))) return [];
  const directo = tipoDe(abs);
  if (directo) return existe(abs) && raizDelRepo(abs) ? [directo] : [];
  // una carpeta que las contiene: `.tycon` o la de arriba de un `.tycon` (un subproyecto con el suyo)
  let st = null;
  try { st = fs.statSync(abs); } catch (_) { return []; }
  if (!st.isDirectory() || !raizDelRepo(path.join(abs, 'x'))) return [];
  const tycon = path.basename(abs).toLowerCase() === '.tycon' ? abs : path.join(abs, '.tycon');
  return CARPETAS.filter((c) => fs.existsSync(path.join(tycon, c)) || fs.existsSync(path.join(tycon, `${c}.jsonl`)));
}

/** Los orígenes de `git mv` y lo que saca `git rm` (con `--cached` también: lo saca del commit). */
function deGit(tramo) {
  const words = palabras(tramo.trim().replace(PREFIJO, '')).filter((w) => w !== '');
  if (nombreDeComando(words[0]) !== 'git') return [];
  let i = 1;
  let base = null;
  while (i < words.length && words[i].startsWith('-')) {
    if (words[i] === '-C') { base = base ? `${base}/${words[i + 1]}` : words[i + 1]; i += 2; continue; }
    if (['-c', '--git-dir', '--work-tree', '--namespace'].includes(words[i])) { i += 2; continue; }
    i++;
  }
  const sub = words[i];
  if (sub !== 'rm' && sub !== 'mv') return [];
  const sueltos = words.slice(i + 1).filter((w) => !w.startsWith('-'));
  return (sub === 'mv' ? sueltos.slice(0, -1) : sueltos).map((raw) => ({ raw, ...(base ? { base } : {}) }));
}

// los programas que borran y los que mueven, por su nombre (con los de Windows)
const BORRAN = ['rm', 'del', 'erase', 'remove-item', 'ri', 'rmdir', 'rd', 'unlink', 'trash', 'shred'];
const MUEVEN = ['mv', 'move', 'mi', 'move-item', 'rename-item', 'ren', 'rni'];
const programa = (w) => String(nombreDeComando(w) || '').toLowerCase();

/**
 * Lo que borra o mueve un tramo, leído con las palabras enteras del shell (`"$REPO"/.tycon/exemptions` es una sola
 * ruta), y las carpetas donde arranca un `find … -exec rm|mv`.
 */
function dePalabrasEnteras(tramo) {
  const words = palabrasEnteras(String(tramo).trim().replace(PREFIJO, '')).filter((w) => w !== '');
  const c = programa(words[0]);
  const sueltos = words.slice(1).filter((w) => !w.startsWith('-') && !/^\/[a-z]$/i.test(w));
  if (BORRAN.includes(c)) return sueltos.map((raw) => ({ raw }));
  // con el destino nombrado (`-t`, `-Destination`) todos los sueltos pueden ser orígenes; si no, el último es el destino
  if (MUEVEN.includes(c)) return (words.some((w) => /^(?:-t|--target-directory(?:=.*)?|-destination)$/i.test(w)) ? sueltos : sueltos.slice(0, -1)).map((raw) => ({ raw }));
  if (c !== 'find') return [];
  const k = words.findIndex((w) => /^-(?:exec|execdir|ok|okdir)$/.test(w));
  if (k < 0 || ![...BORRAN, ...MUEVEN, 'git'].includes(programa(words[k + 1]))) return [];
  const desde = [];
  for (const w of words.slice(1)) { if (w.startsWith('-') || w === '!' || w === '(') break; desde.push(w); }
  return (desde.length ? desde : ['.']).map((raw) => ({ raw }));
}

/** `… | xargs rm`: lo que nombran los comandos de antes en la tubería (`ls .tycon/exemptions/*`, `find .tycon -type f`). */
function deXargs(texto) {
  const out = [];
  for (const renglon of String(texto).split(/&&|\|\||;|\n/)) {
    const partes = renglon.split('|');
    for (let i = 1; i < partes.length; i++) {
      const w = palabrasEnteras(partes[i].trim().replace(PREFIJO, '')).filter((x) => x !== '');
      if (programa(w[0]) !== 'xargs' || !w.slice(1).some((x) => [...BORRAN, ...MUEVEN, 'git'].includes(programa(x)))) continue;
      for (const antes of partes.slice(0, i)) {
        const a = palabrasEnteras(antes.trim().replace(PREFIJO, '')).filter((x) => x !== '');
        for (const raw of a.slice(1)) if (!raw.startsWith('-')) out.push({ raw });
      }
    }
  }
  return out;
}

/**
 * Las firmas que el comando borra o mueve: `[{ ruta, tipo }]`, vacío si ninguna. `cwd` es la carpeta donde corre el
 * comando; las de sus `cd` se miran también, y basta una que caiga en una firma.
 */
function firmasBorradas(cmd, cwd) {
  // sin los cuerpos de los heredocs: lo que va a un archivo o a un intérprete (`python3 - <<EOF`) es texto, no comandos
  // de la consola
  const s = quitarCuerposDeHeredoc(String(cmd || ''));
  if (!BORRA_O_MUEVE.test(s)) return [];
  const out = [];
  // lo que corre: el comando y lo que corre adentro (`bash -c '…'`, `$(…)`). Un texto entre comillas que nadie corre
  // (`echo "rm -rf …"`, el mensaje de un commit) no es un borrado
  // `cmd /c "…"` y `cmd /k "…"` (Windows): lo de adentro es otro comando
  const conCmd = (t) => {
    const words = palabras(String(t).trim().replace(PREFIJO, '')).filter((w) => w !== '');
    return nombreDeComando(words[0]) === 'cmd' && /^\/[ck]$/i.test(words[1] || '') ? [t, words.slice(2).join(' ')] : [t];
  };
  const enteros = comandosAnidados(s).flatMap(conCmd);
  const anidados = enteros.flatMap((t) => tramos(t)).flatMap(conCmd);
  const todos = anidados.flatMap((t) => tramos(t));
  const candidatos = [
    ...anidados.flatMap((t) => destinosBorrados(t)).filter((d) => d.kind !== 'restore' && !d.git),
    ...todos.flatMap((t) => origenesMovidos(t)).map((raw) => ({ raw })),
    ...anidados.flatMap((t) => deshacenEnBloque(t)).filter((d) => d.op === 'find').flatMap((d) => d.desde.map((raw) => ({ raw }))),
    ...todos.flatMap(deGit),
    ...todos.flatMap(dePalabrasEnteras),
    ...enteros.flatMap(deXargs),
  ];
  if (!candidatos.length) return out;
  const cds = carpetasDeLosCdDeConstancias(todos, s, [cwd]);
  const vistas = new Set();
  for (const d of candidatos) {
    for (const x of expandirLlaves(String(d.raw))) {
      const ex = expandirRuta(s, x);
      const valor = String(ex.valor);
      // lo que no se resuelve sin correr el comando frena si nombra la carpeta
      const sinResolver = ex.sinResolver.length || /[$`]/.test(valor);
      if (sinResolver || (cds.sinResolver && !path.isAbsolute(valor))) {
        const nombrada = /(?:^|[\\/'"])(?:\.tycon[\\/]+)?(exemptions|runtime-waivers)(?:\.jsonl)?(?:[\\/'"]|$)/i.exec(x);
        if (nombrada && (/\.tycon/i.test(x) || cds.sinResolver)) out.push({ ruta: x, tipo: nombrada[1].toLowerCase() });
        if (sinResolver) continue;
      }
      for (const desde of cds.carpetas) {
        let base = desde;
        if (d.base) {
          const b = expandirRuta(s, d.base);
          if (b.sinResolver.length) continue;
          base = resolveTarget(b.valor, desde, process.platform, { homeVariable: true });
        }
        const abs = resolveTarget(valor, base, process.platform, { homeVariable: true });
        if (vistas.has(abs)) continue;
        vistas.add(abs);
        // un comodín: lo que nombra en el disco (como el shell, `*` no nombra `.tycon`; `.t*` sí), y en la carpeta de
        // las firmas, cualquier nombre es una firma
        const rutas = /[*?[]/.test(abs) ? [...expandirComodin(abs, base, null, { ocultos: false })] : [abs];
        if (/[*?[]/.test(abs) && tipoDe(path.dirname(abs)) && existe(path.dirname(abs)) && raizDelRepo(path.dirname(abs))) out.push({ ruta: abs, tipo: tipoDe(path.dirname(abs)) });
        for (const r of rutas) for (const tipo of alcanzadas(r)) out.push({ ruta: r, tipo });
      }
    }
  }
  const unicas = new Map();
  for (const f of out) if (!unicas.has(f.ruta)) unicas.set(f.ruta, f);
  return [...unicas.values()];
}

/** El cartel: qué es, por qué no se saca a mano y cómo seguir. */
function mensaje(firma, via) {
  const enVivo = firma.tipo === 'runtime-waivers';
  return [
    enVivo ? '⛔ la constancia de una exención en vivo no se borra ni se mueve a mano' : '⛔ la constancia de una exención no se borra ni se mueve a mano',
    `  (detectado en ${via})`,
    `  ${firma.ruta}`,
    enVivo
      ? '  Es la firma de la persona que deja cerrar un criterio sin su evidencia en vivo, y el cierre la lee.'
      : '  Es la firma de la persona sobre la exención de una historia, y los portones del commit y de CI la leen.',
    '  Sacarla a mano borra lo que la persona firmó, y nada lo vuelve a pedir.',
    '  Cómo seguir: si una firma sobra o está mal, decíselo a la persona; sacarla lo decide ella.',
  ].join('\n');
}

/** El freno: `{ block }` si el comando borra o mueve una firma, null si no. */
function firmasPorConsola(event) {
  if (event?.tool_name && event.tool_name !== 'Bash' && event.tool_name !== 'PowerShell') return null;
  const cmd = event?.tool_input?.command;
  if (!cmd) return null;
  const cwd = nativePath(event?.cwd || process.cwd());
  const [primera] = firmasBorradas(cmd, cwd);
  if (!primera) return null;
  return { block: `${mensaje(primera, `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`)}\n` };
}

module.exports = { firmasPorConsola, firmasBorradas, NOMBRA };
