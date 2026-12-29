'use strict';
/**
 * bash-gate-signed-folders.js — la consola no borra ni mueve las firmas de las exenciones del repo (T-572).
 *
 * Las exenciones de una historia (`.tycon/exemptions/`, y el archivo viejo `.tycon/exemptions.jsonl`) y las exenciones
 * en vivo de un criterio (`.tycon/runtime-waivers/`, y su `.jsonl`) son firmas de la persona; el registro del modo de
 * trabajo (`.tycon/work-mode-choices/`) es la elección del dev, con su click. Escribirlas a mano ya frena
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
 *  - formas raras que frenan de más o de menos sin que lo valga leerlas: una ruta armada que nombra sólo `.tycon`
 *    (`rm -rf $(pwd)/.tycon`), el filtro de un `find .tycon -name '*.tmp' -exec rm`, y un `rm *` sin `-r` en la carpeta
 *    de arriba de un subproyecto con su propio `.tycon`;
 *  - un programa que borra (`node -e "fs.unlinkSync(…)"`, `os.remove`, `shutil.rmtree`): leer su texto frena también
 *    los programas que sólo nombran la llamada en una cadena (como las pruebas de este freno), y el objetivo es cero
 *    frenos de más.
 * El freno cuida de errores, no de quien quiere esquivarlo. Lo que se commitea igual pasa por el portón de CI.
 * Vive aparte de bash-gate-records.js para que ese módulo quede debajo de su tope.
 */
const fs = require('fs');
const path = require('path');

const { expandirRuta } = require('./command-vars.js');
const { BORRA_O_MUEVE, GUION_TOPE, PREFIJO, expandirLlaves, igualAMainDelArbolPropio, nativePath, palabras } = require('./bash-gate-words.js');
const { expandirComodin, nombreDeComando, palabrasEnteras, resolveTarget, sinPalabrasDelShell } = require('./bash-gate-expansions.js');
const { carpetasDeLosCdDeConstancias, origenesMovidos, quitarCuerposDeHeredoc, tramos } = require('./bash-gate-targets.js');
const { comandosAnidados } = require('./bash-gate-commands.js');
const { realPath } = require('./installed-tree.js');

// las carpetas de un archivo por firma o por constancia, por su nombre (el `.jsonl` viejo va al lado, con el mismo
// nombre), con el cartel de cada una. Es la única lista: las expresiones de abajo se arman de ella. `work-mode-choices`
// es el registro del modo de trabajo que eligió el dev (scripts/lib/work-mode-choice.js); su cartel es el mismo que da
// el freno de Edit y Write (story-gate.js)
const TIPOS = {
  exemptions: (ruta, via) => cartelDeFirma({ ruta, via, que: 'la constancia de una exención', porQue: 'Es la firma de la persona sobre la exención de una historia, y los portones del commit y de CI la leen.' }),
  'runtime-waivers': (ruta, via) => cartelDeFirma({ ruta, via, que: 'la constancia de una exención en vivo', porQue: 'Es la firma de la persona que deja cerrar un criterio sin su evidencia en vivo, y el cierre la lee.' }),
  'work-mode-choices': (ruta, via) => require('./story-gate.js').blockMessage({ kind: 'work-mode-choices' }, { filePath: ruta, via }),
};
const CARPETAS = Object.keys(TIPOS);
// cada nombre entra a las expresiones literal: el escape cubre todos los caracteres especiales, barra invertida incluida
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const ALTERNATIVAS = CARPETAS.map(escRe).join('|');
// un texto que nombra una de las carpetas, o su archivo viejo: `.tycon/exemptions`, `.tycon/runtime-waivers.jsonl`; el
// grupo 1 es el tipo
const NOMBRA = new RegExp(`\\.tycon[\\\\/]+(${ALTERNATIVAS})(?:\\.jsonl)?(?![\\w-])`, 'i');
const ES_DE_UNA_CARPETA = new RegExp(`(?:^|/)\\.tycon/(${ALTERNATIVAS})(?:\\.jsonl$|/|$)`, 'i');
// una ruta sin resolver que nombra la carpeta, con o sin el `.tycon/` delante
const NOMBRA_SIN_RESOLVER = new RegExp(`(?:^|[\\\\/'"])(?:\\.tycon[\\\\/]+)?(${ALTERNATIVAS})(?:\\.jsonl)?(?:[\\\\/'"]|$)`, 'i');

const norm = (p) => require('./path-resolver.js').slashPath(p);
// ¿está en el disco? PowerShell toma la barra invertida como separador en cualquier sistema (pwsh en Mac y Linux
// también): fuera de Windows, `.tycon\exemptions` se mira además con la barra común
const existe = (p) => fs.existsSync(p) || (process.platform !== 'win32' && String(p).includes('\\') && fs.existsSync(norm(p)));

/** El tipo de la ruta (una clave de `TIPOS`) si es la carpeta, su archivo viejo o algo adentro; si no, null. */
function tipoDe(abs) {
  const m = ES_DE_UNA_CARPETA.exec(norm(abs));
  return m ? m[1].toLowerCase() : null;
}

/** La carpeta de arriba más cercana con `.git` (archivo o carpeta), o null: la raíz del repo o de la copia de trabajo. */
const raizDelRepo = (abs) => require('./bash-gate-git-batch.js').raizDelRepo(path.dirname(abs));

/**
 * ¿Borrar o mover `abs` saca firmas de un repo? `[tipo]` de lo que alcanza, vacío si nada. Fuera de un repo no cuenta, y
 * la raíz del repo tampoco (se borra el repo entero, no una firma). Lo que no está en el disco no tiene firma que sacar:
 * una ruta mal leída de un texto no frena.
 */
function alcanzadas(ruta) {
  // con los `..` resueltos: la raíz se busca por las carpetas de verdad, no por las que nombra el texto
  const abs = path.resolve(ruta);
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

/** El lugar del subcomando de un `git` partido en palabras, y la carpeta que juntan sus `-C` (o null): `[i, base]`. */
function gitSubcommandAt(words) {
  let i = 1;
  let base = null;
  while (i < words.length && words[i].startsWith('-')) {
    if (words[i] === '-C') base = base ? `${base}/${words[i + 1]}` : words[i + 1];
    i += ['-C', '-c', '--git-dir', '--work-tree', '--namespace'].includes(words[i]) ? 2 : 1;
  }
  return [i, base];
}

/** Los orígenes de `git mv` y lo que saca `git rm` (con `--cached` también: lo saca del commit). */
function deGit(tramo) {
  const words = palabras(tramo.trim().replace(PREFIJO, '')).filter((w) => w !== '');
  if (nombreDeComando(words[0]) !== 'git') return [];
  const [i, base] = gitSubcommandAt(words);
  const sub = words[i];
  if (sub !== 'rm' && sub !== 'mv') return [];
  // un ensayo (`-n`, `--dry-run`) no borra ni mueve nada
  if (words.slice(i + 1).some((w) => w === '--dry-run' || /^-[a-zA-Z]*n[a-zA-Z]*$/.test(w))) return [];
  const sueltos = words.slice(i + 1).filter((w) => !w.startsWith('-'));
  return (sub === 'mv' ? sueltos.slice(0, -1) : sueltos).map((raw) => ({ raw, ...(base ? { base } : {}) }));
}

// los programas que borran y los que mueven, por su nombre (con los de Windows)
const BORRAN = ['rm', 'del', 'erase', 'remove-item', 'ri', 'rmdir', 'rd', 'unlink', 'trash', 'shred'];
const MUEVEN = ['mv', 'move', 'mi', 'move-item', 'rename-item', 'ren', 'rni'];
const programa = (w) => String(nombreDeComando(w) || '').toLowerCase();
// los de cmd y PowerShell, donde la barra invertida separa carpetas (`del .tycon\exemptions\a.json`)
const DE_WINDOWS = ['del', 'erase', 'rd', 'remove-item', 'ri', 'move', 'mi', 'move-item', 'rename-item', 'ren', 'rni'];
// ¿las palabras desde `k` corren un programa que borra o mueve? (`git` sólo con `rm` o `mv`)
const borraOMueve = (words, k) => [...BORRAN, ...MUEVEN].includes(programa(words[k]))
  || (programa(words[k]) === 'git' && ['rm', 'mv'].includes(words[k + 1]));
// una sustitución sin comillas pegada a la ruta (`$(git rev-parse --show-toplevel)/.tycon/exemptions`): el shell la parte
// en palabras, pero nombra la carpeta
const SUSTITUCION_QUE_NOMBRA = new RegExp(`(?:\\$\\([^()]*\\)|\`[^\`]*\`)[^\\s;&|'"]*\\.tycon[\\\\/]+(${ALTERNATIVAS})`, 'i');

/**
 * Lo que borra o mueve un tramo, leído con las palabras enteras del shell (`"$REPO"/.tycon/exemptions` es una sola
 * ruta), y las carpetas donde arranca un `find … -exec rm|mv`.
 */
function dePalabrasEnteras(tramo, { powershell = false } = {}) {
  // sin las palabras del shell de adelante (`do`, `then`, `!`, `time`, `{`)
  const texto = sinPalabrasDelShell(String(tramo)).trim().replace(PREFIJO, '');
  const primera = palabras(texto).filter((w) => w !== '');
  // en cmd y en PowerShell la barra invertida es una carpeta, no un escape
  const deWindows = powershell || DE_WINDOWS.includes(programa(primera[0])) || primera.some((w) => /^\/[a-z]$/i.test(w));
  const todas = deWindows ? primera : palabrasEnteras(texto).filter((w) => w !== '');
  // hasta un comentario (`rm x.log # mira .tycon/exemptions`); las llaves, abiertas (`mv .tycon/exemptions{,.bak}` mueve
  // la carpeta a `.tycon/exemptions.bak`)
  const fin = todas.findIndex((w, i) => i > 0 && w.startsWith('#'));
  const words = (fin < 0 ? todas : todas.slice(0, fin)).flatMap((w, i) => (i === 0 ? [w] : expandirLlaves(w)));
  const c = programa(words[0]);
  const sueltos = words.slice(1).filter((w) => !w.startsWith('-') && !/^\/[a-z]$/i.test(w));
  if (BORRAN.includes(c)) return sueltos.map((raw) => ({ raw }));
  // con el destino nombrado (`-t`, `-Destination`) todos los sueltos pueden ser orígenes; si no, el último es el destino
  if (MUEVEN.includes(c)) return (words.some((w) => /^(?:-t|--target-directory(?:=.*)?|-destination)$/i.test(w)) ? sueltos : sueltos.slice(0, -1)).map((raw) => ({ raw }));
  if (c !== 'find') return [];
  // `find … -delete` o `find … -exec rm|mv …`: las carpetas donde arranca
  const k = words.findIndex((w) => /^-(?:exec|execdir|ok|okdir)$/.test(w));
  if (!words.includes('-delete') && (k < 0 || !borraOMueve(words, k + 1))) return [];
  const desde = [];
  for (const w of words.slice(1)) { if (w.startsWith('-') || w === '!' || w === '(') break; desde.push(w); }
  return (desde.length ? desde : ['.']).map((raw) => ({ raw }));
}

/** Los renglones del texto partidos en los comandos de cada tubería, sin cortar adentro de comillas. */
function tuberias(texto) {
  const renglones = [];
  let partes = [''];
  let q = null;
  const t = String(texto);
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === '\\' && q !== "'") { partes[partes.length - 1] += ch + (t[i + 1] || ''); i++; continue; }
    if (q) { if (ch === q) q = null; partes[partes.length - 1] += ch; continue; }
    if (ch === "'" || ch === '"') { q = ch; partes[partes.length - 1] += ch; continue; }
    const doble = t.slice(i, i + 2);
    if (ch === ';' || ch === '\n' || doble === '&&' || doble === '||') {
      renglones.push(partes);
      partes = [''];
      if (doble === '&&' || doble === '||') i++;
      continue;
    }
    if (ch === '|') { partes.push(''); continue; }
    partes[partes.length - 1] += ch;
  }
  renglones.push(partes);
  return renglones;
}

/** `… | xargs rm`: lo que nombran los comandos de antes en la tubería (`ls .tycon/exemptions/*`, `find .tycon -type f`). */
function deXargs(texto) {
  const out = [];
  for (const partes of tuberias(texto)) {
    for (let i = 1; i < partes.length; i++) {
      const w = palabrasEnteras(partes[i].trim().replace(PREFIJO, '')).filter((x) => x !== '');
      if (programa(w[0]) !== 'xargs') continue;
      // el programa de `xargs`: la primera palabra que no es una opción ni su valor
      let k = 1;
      while (k < w.length && w[k].startsWith('-')) k += /^-[IinPLdEsa]$/.test(w[k]) ? 2 : 1;
      if (!borraOMueve(w, k)) continue;
      for (const antes of partes.slice(0, i)) {
        const a = palabrasEnteras(antes.trim().replace(PREFIJO, '')).filter((x) => x !== '');
        const sueltas = a.slice(1).filter((raw) => !raw.startsWith('-'));
        for (const raw of sueltas) out.push({ raw });
        // `ls` o `find` sin carpeta listan la carpeta donde corren (la de un `cd .tycon/exemptions`)
        if (!sueltas.length && ['ls', 'find'].includes(programa(a[0]))) out.push({ raw: '.' });
      }
    }
  }
  return out;
}

/**
 * Las firmas que el comando borra o mueve: `[{ ruta, tipo }]`, vacío si ninguna. `cwd` es la carpeta donde corre el
 * comando; las de sus `cd` se miran también, y basta una que caiga en una firma.
 */
function firmasBorradas(cmd, cwd, { powershell = false } = {}) {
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
  // un `&` suelto (al fondo) también separa comandos
  const todos = anidados.flatMap((t) => tramos(t)).flatMap((t) => t.split(/(?<![&>|])&(?![&>])/));
  for (const t of todos) {
    const words = palabras(String(t).trim().replace(PREFIJO, '')).filter((w) => w !== '');
    const m = borraOMueve(words, 0) && SUSTITUCION_QUE_NOMBRA.exec(t);
    if (m) out.push({ ruta: m[0], tipo: m[1].toLowerCase() });
  }
  const candidatos = [
    ...todos.flatMap((t) => origenesMovidos(t)).map((raw) => ({ raw })),
    ...todos.flatMap(deGit),
    ...todos.flatMap((t) => dePalabrasEnteras(t, { powershell })),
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
        const nombrada = NOMBRA_SIN_RESOLVER.exec(x);
        if (nombrada && (/\.tycon/i.test(x) || cds.sinResolver)) out.push({ ruta: x, tipo: nombrada[1].toLowerCase() });
        if (sinResolver) continue;
      }
      for (const desde of cds.carpetas) {
        let base = desde;
        if (d.base) {
          const b = expandirRuta(s, d.base);
          // `git -C "$R" rm .tycon/exemptions/…`: la carpeta no se sabe, y la ruta nombra la de las firmas
          if (b.sinResolver.length) {
            const nombrada = NOMBRA.exec(x);
            if (nombrada) out.push({ ruta: `${d.base}/${x}`, tipo: nombrada[1].toLowerCase() });
            continue;
          }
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

/** El cartel de una firma de la persona: qué es, por qué no se saca a mano y cómo seguir. */
function cartelDeFirma({ ruta, via, que, porQue }) {
  return [
    `⛔ ${que} no se borra ni se mueve a mano`,
    `  (detectado en ${via})`,
    `  ${ruta}`,
    `  ${porQue}`,
    '  Sacarla a mano borra lo que la persona firmó, y nada lo vuelve a pedir.',
    '  Cómo seguir: si una firma sobra o está mal, decíselo a la persona; sacarla lo decide ella.',
  ].join('\n');
}

/** El cartel del tipo de lo que se borra o se mueve. */
function mensaje(firma, via) { return TIPOS[firma.tipo](firma.ruta, via); }

/** El freno: `{ block }` si el comando borra o mueve una firma, null si no. */
function firmasPorConsola(event) {
  if (event?.tool_name && event.tool_name !== 'Bash' && event.tool_name !== 'PowerShell') return null;
  const cmd = event?.tool_input?.command;
  if (!cmd) return null;
  const cwd = nativePath(event?.cwd || process.cwd());
  const [primera] = firmasBorradas(cmd, cwd, { powershell: event?.tool_name === 'PowerShell' });
  if (!primera) return null;
  return { block: `${mensaje(primera, `Bash: ${String(cmd).replace(/\s+/g, ' ').slice(0, 120)}`)}\n` };
}

/**
 * Lo que hay debajo de `abs` (ella incluida) cuyo nombre cumple alguno de `nombres`, sin entrar a `.git` ni a
 * `node_modules`; null si pasa de 20000 entradas (entonces cuenta la carpeta entera). Un archivo suelto, él mismo si cumple.
 */
function alcanzadosPorNombre(abs, nombres) {
  const out = [];
  const cumple = (n) => nombres.some((f) => f(n));
  let st;
  try { st = fs.statSync(abs); } catch { return [abs]; }
  if (!st.isDirectory()) return cumple(path.basename(abs)) ? [abs] : [];
  if (cumple(path.basename(abs))) out.push(abs);
  const pendientes = [abs];
  let vistas = 0;
  while (pendientes.length) {
    const d = pendientes.pop();
    let hijos;
    try { hijos = fs.readdirSync(d, { withFileTypes: true }); } catch { return null; }
    for (const h of hijos) {
      if (++vistas > 20000) return null;
      const ruta = path.join(d, h.name);
      if (cumple(h.name)) out.push(ruta);
      if (h.isDirectory() && h.name !== '.git' && h.name !== 'node_modules') pendientes.push(ruta);
    }
  }
  return out;
}

/**
 * Las rutas que el comando escribe, borra o mueve por un camino que `extractWriteTargets` no lee (el pase del #2888):
 * lo de adentro de un envoltorio (`bash -c`, `sh -c`, `eval`, `$(…)`), la orden de un `find -exec` y la de un `xargs` con
 * lo que le llega, lo que un heredoc o un `<<<` le da a un shell, los renglones de un guion de shell que corre
 * (`bash g.sh`), lo que borra (`rm`, `git rm`), los orígenes de un `mv` y las dos puntas de un `git mv`. La carpeta de
 * partida de un `find` cuya orden no sólo lee cuenta entera: lo que encuentre adentro puede ser un control.
 * `[{ raw, carpeta }]`: `raw` sin expandir; `carpeta`, la de un guion de shell que corre en otra (o null).
 */
function rutasQueElLectorNoVe(cmd, cwd, guionesDeShell = []) {
  const C = require('./bash-gate-commands.js');
  const T = require('./bash-gate-targets.js');
  const W = require('./bash-gate-words.js');
  const E = require('./bash-gate-expansions.js');
  const { LECTORES_DE_XARGS } = E;
  const textos = [{ texto: String(cmd), carpeta: null }];
  for (const t of C.comandosAnidados(cmd).slice(1)) textos.push({ texto: t, carpeta: null });
  for (const t of C.comandosPorOtroPrograma(cmd, cwd)) textos.push({ texto: t, carpeta: null });
  for (const g of guionesDeShell) {
    textos.push(g);
    for (const t of C.comandosAnidados(g.texto).slice(1)) textos.push({ texto: t, carpeta: g.carpeta });
  }
  const out = [];
  const sumar = (raw, carpeta) => { if (raw && raw !== '{}' && !/^[;+]$/.test(raw)) out.push({ raw: String(raw), carpeta }); };
  for (const { texto, carpeta } of textos.slice(0, 400)) {
    // el de arriba ya lo leyó el lector de destinos; los de adentro, no
    if (texto !== textos[0].texto || carpeta) for (const raw of T.extractWriteTargets(texto, { keep: () => true, vacios: 1 })) sumar(raw, carpeta);
    for (const d of C.destinosBorrados(texto)) sumar(d.base ? `${d.base}/${d.raw}` : d.raw, carpeta);
    for (const raw of T.origenesMovidos(texto)) sumar(raw, carpeta);
    for (const tramo of T.tramos(texto)) {
      const words = W.palabras(tramo.trim().replace(W.PREFIJO, '')).filter((w) => w !== '');
      const programa = path.basename(String(words[0] || '')).toLowerCase();
      // `git [-C <carpeta>] mv <origen>… <destino>`: el destino se escribe y los orígenes dejan de estar
      if (programa === 'git') {
        const [i, base] = gitSubcommandAt(words);
        if (words[i] === 'mv') for (const w of words.slice(i + 1)) if (!w.startsWith('-')) sumar(base ? `${base}/${w}` : w, carpeta);
      }
      // `find [-H|-L|…] <carpeta>… <expresión>` con un `-exec`/`-execdir`/`-ok` (cualquiera de ellos) que no sólo lee, o
      // con `-delete`: lo que alcanza en cada carpeta de partida y cumple alguno de sus `-name`/`-iname`. Con una
      // negación, un `-o`, un `-prune`, una variable o un comodín en la carpeta, o más archivos de los que se recorren,
      // la carpeta entera
      if (programa === 'find') {
        const escribe = words.includes('-delete') || words.some((w, j) => /^-(?:exec|execdir|ok|okdir)$/.test(w)
          && !LECTORES_DE_XARGS.has(path.basename(String(words[j + 1] || '')).toLowerCase()));
        if (escribe) {
          let j = 1;
          const raices = [];
          for (; j < words.length; j++) {
            if (/^-[HLPEsxdX]+$/.test(words[j])) continue;
            if (words[j] === '-f' && words[j + 1] !== undefined) { raices.push(words[++j]); continue; }
            break;
          }
          for (; j < words.length && !/^[-!(]/.test(words[j]); j++) raices.push(words[j]);
          const expresion = words.slice(j);
          const nombres = [];
          expresion.forEach((w, k) => { if ((w === '-name' || w === '-iname') && expresion[k + 1] !== undefined) nombres.push(E.cumplePatronDeFind(expresion[k + 1], w === '-iname')); });
          const abierta = expresion.some((w) => ['!', '-not', '-o', '-or', '-prune', ','].includes(w));
          for (const w of raices.length ? raices : ['.']) {
            const abs = path.resolve(carpeta || cwd, w);
            const halladas = abierta || !nombres.length || /[$`*?[{~]/.test(w) ? null : alcanzadosPorNombre(abs, nombres);
            if (!halladas) { sumar(w, carpeta); continue; }
            for (const a of halladas) sumar(a, carpeta);
          }
        }
      }
    }
  }
  return out;
}

/**
 * Las rutas escritas a la vista en el texto de un guion que no se lee entero (`scripts/lib/x.js`, `.githooks/pre-commit`):
 * hasta `tope`. Con `escapadas`, también las absolutas entre comillas con las barras escapadas como las lee node
 * (`'C:\\Users\\x'`, `'\/Users\/x'`), menos una raíz sola. Lo que arma a pedazos lo busca rutasPorPiezas.
 */
function rutasNombradasEnTexto(texto, tope = 5000, { escapadas = false } = {}) {
  const out = new Set();
  // cada palabra se prueba sólo desde su principio: una de cien mil letras sin barras se recorría una vez por letra
  for (const m of String(texto || '').matchAll(/(?:~\/|\.{1,2}\/|\/)?(?<![\w.@+-])(?:[\w.@+-]+\/)+[\w.@+-]+/g)) {
    out.add(m[0]);
    if (out.size >= tope) return [...out];
  }
  if (escapadas) for (const m of String(texto || '').matchAll(/(['"])((?:[^'"\\\n]|\\[\\/]){0,512}?\\[\\/](?:[^'"\\\n]|\\[\\/]){0,512})\1/g)) {
    const valor = m[2].replace(/\\([\\/])/g, '$1');
    if (path.isAbsolute(valor) && path.dirname(valor) !== valor) out.add(valor);
    if (out.size >= tope) break;
  }
  return [...out];
}

// cuántas carpetas mira rutasPorPiezas: las del arnés entero que nombra un guion de 5 MB de código son unas 150
const TOPE_DE_CARPETAS = 4000;
// lo más largo que un disco acepta como ruta (Linux; en Mac es menos)
const RUTA_MAS_LARGA = 4096;

/** ¿Es una carpeta, también por un enlace? Lo que el disco no contesta (un argumento larguísimo) no lo es. */
function esCarpeta(p) {
  try { return fs.statSync(p).isDirectory(); } catch { return false; }
}

/** La raíz del repo donde está la carpeta, o ella misma si no está en uno. */
const raizOLaMisma = (carpeta) => raizDelRepo(path.join(carpeta, 'x')) || carpeta;

/** El texto sin lo que carga (`require(…)`, `from '…'`): nombrar un módulo para leerlo no es escribirlo. */
function sinCargas(texto) {
  const re = /\brequire(?:\.resolve)?\s*\(/g;
  let out = '';
  let desde = 0;
  for (let m = re.exec(texto); m; m = re.exec(texto)) {
    let j = re.lastIndex;
    let abiertos = 1;
    for (const fin = Math.min(texto.length, j + 400); j < fin && abiertos; j++) abiertos += texto[j] === '(' ? 1 : texto[j] === ')' ? -1 : 0;
    if (abiertos) continue;
    // `require('fs').writeFile(…)` sigue siendo una llamada de fs
    const esFs = /^\s{0,8}(['"])(?:node:)?(?:fs|fs\/promises|fs-extra|graceful-fs)\1\s{0,8}\)$/.test(texto.slice(m.index + m[0].length, j));
    out += `${texto.slice(desde, m.index)}${esFs ? 'fs' : ' '}`;
    desde = j;
    re.lastIndex = j;
  }
  return (out + texto.slice(desde)).replace(/\bfrom\s{1,8}(['"])[^'"\n]{1,400}\1/g, ' ');
}

// las llamadas que escriben, borran o mueven. Sin `Sync`, sólo sueltas o de algo que se llama como `fs`: `html.link(x)` no es
const ESCRITURA = /(?:(?<![\w$])(writeFile|appendFile|createWriteStream|unlink|rm|rename|copyFile|cp|open|truncate|symlink|link|chmod)Sync|(?:(?<![\w$.])|(?<=(?:\bfs\w{0,10}|\bpromises)\.))(writeFile|appendFile|createWriteStream|unlink|rm|rename|copyFile|cp|open|truncate|symlink|link|chmod))\s{0,8}\(/g;
const SOLO_EL_DESTINO = new Set(['copyFile', 'cp', 'symlink', 'link']);
// lo que puede haber entre el principio de un valor y la ruta: otra opción antes (`x || `, `x ?? `, `x ? y : `) y llamadas
// que devuelven una ruta. `JSON.parse(fs.readFileSync(LISTA))` o `path.basename(LISTA)` no dan la de LISTA
const OTRA_ANTES = '(?:[^;\\n{]{0,200}(?:\\|\\||\\?\\?|[?:])\\s{0,80})?';
const DA_RUTA = '(?:(?:[\\w$]{1,20}\\.){0,2}(?:join|resolve|normalize|dirname|realpathSync(?:\\.native)?|fileURLToPath|String|Path|PurePath|abspath|realpath)\\(\\s{0,80}){0,8}';
// lo que sube de carpeta pegado a una ruta de Python: `Path(__file__).resolve().parent.parents[1]` (T-1724)
const SUBE_DE_CARPETA = /(?:\s{0,80}\))*((?:\s{0,8}\.\s{0,8}(?:parent\b|parents\[\s{0,8}\d+\s{0,8}\]|resolve\(\s{0,8}\)|absolute\(\s{0,8}\)))+)/y;
// un pedazo que es una ruta cortada para volver a unirla: `, ...'../setup/x.json'.split('/')` (T-1714)
const CORTADA = /\s{0,80},\s{0,80}\.\.\.\s{0,8}(?:'([^'\n]{0,400})'|"([^"\n]{0,400})")\s{0,8}\.\s{0,8}split\(\s{0,8}(?:'\/'|"\/"|path\.sep)\s{0,8}\)/y;
// lo que un guion le hace a una ruta guardada que la escribe: `p.write_text(…)`, `p.open('w')`, `(raiz / 'x').touch()`
const LA_ESCRIBE_ELLA = /^[\s)]{0,80}\.\s{0,8}(?:write_text|write_bytes|touch|unlink|rmdir|rename|replace|symlink_to|hardlink_to|open\(\s{0,8}(?:mode\s{0,8}=\s{0,8})?['"][^'"]{0,8}[wax+])/;
const ABIERTAS = new RegExp(`${DA_RUTA}$`);
const ES_EL_VALOR = new RegExp(`^\\s{0,80}${OTRA_ANTES}(?:\`\\$\\{\\s{0,8})?${DA_RUTA}$`);
const GUARDA = new RegExp(`(?<![\\w$.])([A-Za-z_$][\\w$]*)\\s{0,8}=(?![=>])\\s{0,80}${OTRA_ANTES}(?:\`\\$\\{\\s{0,8})?${DA_RUTA}$`);
// cuánto trabaja rutasDesdeSuCarpeta antes de dejar de buscar: cada vez que aparece la carpeta cuenta uno, y cada 500
// letras recorridas, otro. Son pasos y no tiempo: con la máquina cargada contesta lo mismo
const TOPE_DE_TRABAJO = 100000;

/**
 * ¿Lo que sigue a `previo` es lo que escribe una llamada? La llamada tiene que seguir abierta y la ruta ser el argumento que
 * escribe: el segundo de una copia, cualquiera de los dos de un cambio de nombre, el primero de las demás. `despues` es lo
 * que sigue a la ruta: un `open` sin modo, o con `'r'`, lee.
 */
function escribeAhi(previo, despues) {
  const t = previo.replace(/'[^'\n]*'|"[^"\n]*"/g, "''");
  const escrituras = new Map([...t.matchAll(ESCRITURA)].map((m) => [m.index + m[0].length - 1, m[1] || m[2]]));
  if (!escrituras.size) return false;
  const abiertos = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '(' || c === '[' || c === '{') abiertos.push({ llamada: escrituras.get(i), argumento: 0, desde: i + 1 });
    else if (c === ')' || c === ']' || c === '}') abiertos.pop();
    else if (c === ';') abiertos.length = 0;
    else if (c === ',' && abiertos.length) { const a = abiertos[abiertos.length - 1]; a.argumento++; a.desde = i + 1; }
  }
  const de = abiertos.reverse().find((a) => a.llamada);
  if (!de || !ES_EL_VALOR.test(t.slice(de.desde))) return false;
  if (de.llamada === 'open' && !/^[\s)]{0,40},(?!\s{0,40}['"]r['"])/.test(despues)) return false;
  return de.llamada === 'rename' ? de.argumento < 2 : de.argumento === (SOLO_EL_DESTINO.has(de.llamada) ? 1 : 0);
}

/**
 * Las rutas que un guion que no se lee entero escribe desde su propia carpeta (`path.join(__dirname, '..', 'setup', 'x.json')`,
 * `${__dirname}/x.json`), también por una variable que las guarda (`const RAIZ = …`). Con un pedazo que no está escrito
 * (`path.join(__dirname, nombre)`) cuenta lo que hay de ahí para abajo y el guion nombra (`bajar`). Sólo lo que llega a una
 * llamada que escribe: un guion grande del repo nombra controles en sus carteles, los carga, los lee y los corre, y correrlo
 * desde afuera no los escribe. Pasado el tope de trabajo cuenta la raíz de su repo: lo que no se terminó de mirar no pasa
 * callado. En un guion de Python, también desde `__file__` con `.parent` y `os.path.dirname`, unida con `/` y escrita
 * llamándola (`p.write_text(…)`, T-1724); una ruta cortada y vuelta a unir (`...'a/b'.split('/')`) es la ruta entera, y
 * un pedazo unido que no se lee cuenta lo que hay debajo (T-1714). No se ven una carpeta entera ni una ruta que pasa por
 * una función propia.
 */
function rutasDesdeSuCarpeta(t, archivo, bajar) {
  const suya = path.dirname(archivo);
  const desde = new Map([['__dirname', suya], ['import.meta.dirname', suya], ['__filename', archivo], ['import.meta.filename', archivo], ['import.meta.url', archivo], ['__file__', archivo]]);
  // en Python la ruta se arma también con `/` (`raiz / 'setup' / 'x.json'`) y se escribe llamándola (`p.write_text(…)`).
  // Sólo en un guion de Python: en JavaScript, `p.replace(…)` es un texto y `a / b` una cuenta
  const python = /\.pyw?$/i.test(String(archivo));
  const sigueUnido = python ? /^[\s)]{0,80}(?:\+|\/(?![/*=]))/ : /^[\s)]{0,80}\+/;
  const out = new Set();
  // lo que el disco contestó de cada ruta, por si el guion la escribe miles de veces
  const carpetas = new Map();
  const carpeta = (p) => { if (!carpetas.has(p)) carpetas.set(p, esCarpeta(p)); return carpetas.get(p); };
  const bajadas = new Set();
  const unidos = python
    ? /(?:(?:\s{0,80},|[\s)]{0,80}\+|[\s)]{0,80}\/(?![/*=]))\s{0,80}(?:'[^'\n]{0,400}'|"[^"\n]{0,400}"|`[^`\n]{0,400}`|[A-Za-z_$][\w$.]{0,80})){1,40}/y
    : /(?:(?:\s{0,80},|[\s)]{0,80}\+)\s{0,80}(?:'[^'\n]{0,400}'|"[^"\n]{0,400}"|`[^`\n]{0,400}`|[A-Za-z_$][\w$.]{0,80})){1,40}/y;
  const pegados = /[\s)]{0,40}\}((?:\/[\w.@+-]{1,200}){1,40})/y;
  const cierre = /\s{0,80}\)/y;
  let trabajo = 0;
  // una variable puede salir de otra (`RAIZ`, después `LIB`): hasta que no aparece ninguna nueva
  for (let antes = 0; desde.size !== antes;) {
    antes = desde.size;
    trabajo += t.length / 500;
    const ancla = new RegExp(`(?<![\\w$.])(?:${[...desde.keys()].map(escRe).join('|')})(?![\\w$])`, 'g');
    for (const m of t.matchAll(ancla)) {
      if (++trabajo > TOPE_DE_TRABAJO) return [raizOLaMisma(suya)];
      const previo = t.slice(Math.max(0, m.index - 400), m.index);
      const llamadas = ABIERTAS.exec(previo)[0];
      let hasta = m.index + m[0].length;
      let lugar = desde.get(m[0]);
      for (let i = (llamadas.match(/dirname\(/g) || []).length; i > 0; i--) lugar = path.dirname(lugar);
      let sinEscribir = false;
      // las llamadas de adentro de la unión se cierran antes de los pedazos: `join(dirname(x), 'y')`
      const union = /^[\s\S]*(?:join|resolve)\(/.exec(llamadas);
      for (let i = union ? llamadas.slice(union[0].length).split('(').length - 1 : 0; i > 0; i--) {
        cierre.lastIndex = hasta;
        if (!cierre.test(t)) break;
        hasta = cierre.lastIndex;
      }
      // `Path(__file__).resolve().parent.parent`: cada `.parent` sube una carpeta, `.parents[N]`, N + 1
      if (!union) {
        SUBE_DE_CARPETA.lastIndex = hasta;
        const sube = SUBE_DE_CARPETA.exec(t);
        if (sube) {
          for (const p of sube[1].matchAll(/parent\b|parents\[\s{0,8}(\d+)/g)) for (let k = 0; k <= Number(p[1] || 0); k++) lugar = path.dirname(lugar);
          hasta = SUBE_DE_CARPETA.lastIndex;
        }
      }
      if (union || sigueUnido.test(t.slice(hasta, hasta + 100))) {
        // los pedazos, y entre ellos una ruta cortada y vuelta a unir (`...'../setup/x.json'.split('/')`), que es la ruta
        // entera (T-1714)
        for (let vuelta = 0; vuelta < 40; vuelta++) {
          const antes = hasta;
          unidos.lastIndex = hasta;
          const pedazos = unidos.exec(t);
          if (pedazos) hasta = unidos.lastIndex;
          for (const c of (pedazos?.[0] || '').matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`\n]*)`|[A-Za-z_$][\w$.]*/g)) {
            const escrito = c[1] ?? c[2] ?? c[3];
            if (escrito === undefined || escrito.includes('${')) { sinEscribir = true; break; }
            lugar = path.join(lugar, escrito);
          }
          if (sinEscribir) break;
          CORTADA.lastIndex = hasta;
          const cortada = CORTADA.exec(t);
          if (cortada) { lugar = path.join(lugar, cortada[1] ?? cortada[2]); hasta = CORTADA.lastIndex; }
          if (hasta === antes) break;
        }
        // lo que sigue unido y no se lee (`...partes`, una llamada): puede ser cualquier cosa de ahí para abajo
        if (union && /^\s{0,80},/.test(t.slice(hasta, hasta + 100))) sinEscribir = true;
      }
      // adentro de una plantilla, lo que le sigue pegado: `${path.join(__dirname, '..')}/setup/x.json`
      if (!sinEscribir && /\$\{\s{0,8}$/.test(previo.slice(0, previo.length - llamadas.length))) {
        pegados.lastIndex = hasta;
        const pegado = pegados.exec(t);
        if (pegado) { lugar = path.join(lugar, pegado[1]); hasta = pegados.lastIndex; }
      }
      const sigue = t.slice(hasta, hasta + 120);
      // sólo si el valor termina ahí: `fin = cierre[2]` no guarda la ruta que tiene `cierre`
      const guarda = !sinEscribir && /^`?(?:[\s)]{0,80}(?:[;,:{}]|\|\||\?\?|$)|[ \t)]{0,16}\r?\n)/.test(sigue) && GUARDA.exec(previo);
      if (guarda && !desde.has(guarda[1])) desde.set(guarda[1], lugar);
      if (!escribeAhi(previo, sigue) && !(python && LA_ESCRIBE_ELLA.test(sigue))) continue;
      if (!carpeta(lugar)) out.add(lugar);
      else if (sinEscribir) bajadas.add(lugar);
    }
  }
  return [...out, ...bajar([...bajadas])];
}

/**
 * Las rutas que un guion que no se lee entero puede armar con los pedazos que trae escritos (T-1711). Seguir sus variables
 * como en uno chico (rutasArmadasDelGuion) no termina a tiempo con uno de varios MB; esto lo recorre una sola vez:
 *  - los pedazos escritos uno al lado del otro (`path.join(d, 'scripts', 'x.json')`, `raiz / 'scripts' / 'x.json'`)
 *    cuentan como una ruta escrita entera desde cada base, exista o no el archivo;
 *  - los repartidos por el guion (la carpeta en una variable, el nombre en otra): desde cada carpeta de `bases` se baja
 *    sólo por las carpetas cuyo nombre está escrito, y cuenta cada archivo que hay ahí y que también está nombrado.
 *  - lo que escribe desde su propia carpeta (rutasDesdeSuCarpeta).
 * Es de más: que nombre los pedazos no prueba que escriba ahí, igual que con una ruta escrita entera. Un archivo que
 * todavía no existe y tiene los pedazos repartidos no se ve. Con más carpetas que el tope cuentan las bases mismas: lo que
 * no se terminó de mirar no pasa callado.
 */
function rutasPorPiezas(texto, bases, archivo) {
  // `'hooks-' + 'list.json'` es un solo nombre
  const t = sinCargas(String(texto || '')).replace(/(['"`]) {0,8}\+ {0,8}(['"`])/g, '');
  const armadas = new Set();
  const enFila = t.replace(/(['"`])\s{0,40}[,/]\s{0,40}(['"`])/g, '/');
  const out = new Set();
  // cada carpeta se lista una vez. La que no existe o es un archivo no tiene nada adentro; la que existe y no se deja leer
  // cuenta ella misma
  const listadas = new Map();
  const listar = (carpeta) => {
    if (!listadas.has(carpeta)) {
      let entradas = [];
      try { entradas = fs.readdirSync(carpeta, { withFileTypes: true }); } catch (e) { if (!['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(e.code)) out.add(carpeta); }
      listadas.set(carpeta, entradas);
    }
    return listadas.get(carpeta);
  };
  // sólo las que empiezan en algo que existe en la base: juzgar miles que no van a ningún lado tarda segundos. Una que
  // empieza con barra puede venir detrás de la carpeta en una plantilla (`${raiz}/scripts/x.json`). Más larga que lo que
  // un disco acepta no es una ruta: es una lista de palabras
  const porPrimera = new Map();
  for (const r of rutasNombradasEnTexto(enFila, Infinity)) {
    if (r.length > RUTA_MAS_LARGA) continue;
    const suelta = r.replace(/^\//, '');
    const primera = suelta.slice(0, suelta.indexOf('/')).toLowerCase();
    if (!porPrimera.has(primera)) porPrimera.set(primera, []);
    porPrimera.get(primera).push(suelta);
  }
  for (const base of bases) for (const primera of ['.', '..', ...listar(base).map((e) => e.name.toLowerCase())]) {
    for (const suelta of porPrimera.get(primera) || []) armadas.add(resolveTarget(suelta, base, process.platform, { homeVariable: true }));
  }
  const nombres = namesIn(t);
  // los archivos que hay bajo esas carpetas y están nombrados, bajando sólo por carpetas nombradas
  const bajar = (raices) => descendByNames(nombres, raices, raices, listar);
  const desdeLasBases = bajar(bases);
  // desde su carpeta, un `..` nombrado sube uno: `path.join(__dirname, ...partes)` con `partes = ['..', …]` (T-1714)
  const desdeLaSuya = rutasDesdeSuCarpeta(t, archivo, (raices) => bajar(nombres.has('..') ? [...raices, ...raices.map((r) => path.dirname(r))] : raices));
  // primero los archivos que existen
  return [...new Set([...out, ...desdeLasBases, ...armadas, ...desdeLaSuya])];
}

/**
 * La primera ruta grave (por `primeraGrave`) que el comando escribe, borra o mueve por un camino que el lector de destinos
 * no ve, o null. `porNombre`: lo que escriben los guiones corridos por nombre (`{ abs }`) y los que no se leen enteros
 * (`{ g, aqui, escribe }`: si escriben, cuentan las rutas que nombran a la vista y las que pueden armar con sus pedazos,
 * desde donde corren, desde el repo, desde su carpeta y desde cada argumento); `guionesDeShell`, los de shell que corre
 * (de uno grande, las rutas que nombra a la vista: cualquier renglón puede escribir). `dondeCae(raw, carpeta)` da las rutas
 * absolutas donde puede caer un destino crudo.
 * Si da una, se mira otra vez sin lo que los programas del repo cargan y nombran: uno igual al de main (`pending.js list`,
 * una prueba, los módulos que carga un guion) cuenta sólo por los archivos que le pasan. Lo que escribe por su cuenta ya
 * se revisó, y el freno de guardar mira lo que queda. Uno nuevo o cambiado cuenta como siempre, y si esta segunda mirada
 * falla vale la primera.
 */
function graveFueraDelLector(o) {
  const grave = graveInOnePass(o);
  if (!grave) return grave;
  try {
    // contra el arnés del freno, nunca contra el `origin/main` de la copia: ésa la escribe quien corre el comando
    const memo = { porRuta: new Map() };
    const isReviewed = (g) => Boolean(g) && igualAMainDelArbolPropio(realPath(g.archivo) || g.archivo, memo);
    const argsOf = (g, aqui) => (g.argv || []).map((a) => resolveTarget(String(a), aqui || o.cwd, process.platform, { homeVariable: true }));
    // la raíz de una copia es desde dónde mira el programa, no un destino; una carpeta de adentro sí puede serlo
    const withoutRoots = (abs) => ({ abs: abs.filter((a) => !esCarpeta(a) || raizOLaMisma(a) !== a) });
    return graveInOnePass({ ...o,
      guionesDeShell: o.guionesDeShell.filter((g) => !isReviewed(g)),
      porNombre: [...o.porNombre.map((p) => (isReviewed(p.g) ? withoutRoots(p.args || argsOf(p.g, p.aqui)) : p)),
        ...o.guionesDeShell.filter(isReviewed).map((g) => withoutRoots(argsOf(g, g.carpeta)))] });
  } catch (e) { require('./bash-gate-net.js').logHookError(e); return grave; }
}

function graveInOnePass({ cmd, cwd, guionesDeShell, porNombre, primeraGrave, dondeCae }) {
  const abs = [];
  const grandes = [];
  const nombradas = (texto, base, opciones) => { for (const r of rutasNombradasEnTexto(texto, 5000, opciones)) abs.push(resolveTarget(r, base, process.platform, { homeVariable: true })); };
  for (const p of porNombre) {
    if (p.abs) abs.push(...p.abs);
    else if (p.escribe) {
      nombradas(p.g.texto, p.aqui, { escapadas: true });
      // un módulo chico que quedó más allá del recorrido (más módulos o más niveles que el tope) también llega como uno
      // que no se lee entero, pero su texto está: las rutas que arma se siguen como en cualquier guion chico (T-1717)
      if (Buffer.byteLength(p.g.texto) > GUION_TOPE) grandes.push(p);
      else abs.push(...rutasArmadasDelGuion(p.g, p.aqui, cmd, false));
    }
  }
  for (const g of guionesDeShell) if (g.grande && g.texto) nombradas(g.texto, g.carpeta || cwd);
  const textos = guionesDeShell.filter((g) => !g.grande && g.texto).map((g) => ({ texto: g.texto, carpeta: g.carpeta || null }));
  for (const { raw, carpeta } of rutasQueElLectorNoVe(cmd, cwd, textos)) abs.push(...dondeCae(raw, carpeta));
  const grave = primeraGrave([...new Set(abs)]);
  if (grave) return grave;
  // lo que un guion grande arma por partes, sólo si nada de lo que está a la vista frenó, y de a tandas: juzgar cada ruta
  // consulta el disco, y la primera que es grave alcanza
  for (const { g, aqui } of grandes) {
    const deArgumentos = (g.argv || []).map((a) => resolveTarget(String(expandirRuta(cmd, String(a)).valor ?? a).replace(/^--?[\w-]+=/, ''), aqui, process.platform, { homeVariable: true }));
    // un archivo que le llega por argumento puede ser el destino; una carpeta, desde donde arma la ruta
    const bases = [...new Set([aqui, raizOLaMisma(aqui), ...deArgumentos.filter(esCarpeta)])];
    const piezas = [...deArgumentos.filter((a) => !esCarpeta(a)), ...rutasPorPiezas(g.texto, bases, g.archivo)];
    for (let i = 0; i < piezas.length; i += 100) {
      const armada = primeraGrave(piezas.slice(i, i + 100));
      if (armada) return armada;
    }
  }
  return null;
}

// las opciones de los programas del arnés que escriben el archivo exacto que se les da: cada opción cuyo valor llega a
// una escritura, mirada a mano. Las que reciben una carpeta y escriben adentro con un nombre fijo no van
const OPCIONES_QUE_ESCRIBEN = new Set(['--out', '--output', '--report-out', '--json-out', '--md', '--summary', '--destination',
  '--card', '--stamp', '--mark', '--rep', '--map', '--artifact', '--target', '--into', '--a', '--log', '--report', '--outside-out']);

/** Lo que `argv` le da a una opción que escribe: la palabra que sigue o lo pegado con `=`. */
function valoresQueEscriben(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = String(argv[i]);
    const m = /^(--[\w-]+)=([\s\S]+)$/.exec(a);
    if (m && OPCIONES_QUE_ESCRIBEN.has(m[1])) out.push(m[2]);
    else if (OPCIONES_QUE_ESCRIBEN.has(a) && i + 1 < argv.length) out.push(String(argv[i + 1]));
  }
  return out;
}

/**
 * El final del cartel cuando el comando corre un programa de una copia que el arnés instalado también trae: cómo
 * repetirlo con el instalado. No decide nada: el comando ya frenó. Una prueba no lleva el renglón, porque se corre para
 * probar esa copia; el programa de otro repo con la misma ruta, tampoco. Si algo falla, el cartel sale sin él y
 * `onError` lo anota.
 */
function installedHint(programs, roots, onError) {
  try {
    const found = new Map();
    for (const { archivo, interprete } of programs) {
      const rel = norm(path.relative(raizOLaMisma(path.dirname(archivo)), archivo));
      if (/(?:^|\/)tests\/|\.test\.\w+$/.test(rel) || !require('./story-gate-io.js').isHarnessRepo(archivo)) continue;
      const root = roots.find((r) => fs.existsSync(path.join(r, rel)));
      if (root) found.set(`   ${interprete || 'node'} "${norm(path.join(root, rel))}" <los mismos argumentos>`, path.basename(rel));
    }
    if (!found.size) return '';
    return `\n  Si sólo querés usar ${[...new Set(found.values())].join(' y ')} y no probar un cambio de esta copia, repetí el comando con el del arnés instalado:\n${[...found.keys()].join('\n')}\n  Ése usa el código instalado, no el de esta copia.`;
  } catch (e) { onError(e); return ''; }
}

// lo que el shell alcanza desde una ruta: con un comodín, lo que expande en el disco (también en una carpeta:
// `.githook?/pre-commit`, T-1310); con un nombre que no se lee (`$(…)`, comillas invertidas, una variable) en una
// carpeta escrita a la vista, la carpeta entera: puede ser cualquier archivo de adentro (`scripts/hooks/$(…)`, T-1311)
const NOMBRE_SIN_LEER = /\$\(|`|\$\{?[A-Za-z_]/;
function rutasAlcanzadas(v, logHookError, abs) {
  const out = [abs];
  if (/[*?[]/.test(abs)) {
    try {
      out.push(...expandirComodin(abs, path.sep, null, { ocultos: false }));
      // la carpeta expandida con el nombre de la ruta: el archivo puede no existir todavía
      if (/[*?[]/.test(path.dirname(abs))) for (const d of expandirComodin(path.dirname(abs), path.sep, null, { ocultos: false })) out.push(path.join(d, path.basename(abs)));
    } catch (e) { logHookError(e); }
  }
  if (NOMBRE_SIN_LEER.test(path.basename(abs)) && /[\\/]/.test(String(v)) && !/[$`]/.test(path.dirname(abs))) out.push(path.dirname(abs));
  // un comodín que zsh expande y este lector no (`**/x`, `x.(js|sh)`): cuenta la carpeta escrita antes de él entera. Si
  // esa carpeta trae otro comodín (`dir/*/**/x`), cuentan las que nombra en el disco: escrita tal cual no existe y lo de
  // adentro no se vería (T-1396). Con más de las que se miran, la de antes del primer comodín, entera
  const partes = abs.split(path.sep);
  const i = partes.findIndex((p) => /\*\*|\([^()]*\|[^()]*\)/.test(p));
  if (i >= 0) {
    const antes = partes.slice(0, i).join(path.sep) || path.sep;
    out.push(antes);
    if (/[*?[]/.test(antes)) {
      const aviso = {};
      try { out.push(...expandirComodin(antes, path.sep, aviso, { ocultos: false })); } catch (e) { logHookError(e); aviso.recortado = true; }
      if (aviso.recortado) out.push(partes.slice(0, partes.findIndex((p) => /[*?[]/.test(p))).join(path.sep) || path.sep);
    }
  }
  return out;
}

/** `texto` partido por `separador` donde no está entre comillas ni adentro de un paréntesis, un corchete o una llave. */
function partirAfuera(texto, separador) {
  const out = [];
  let nivel = 0;
  let q = null;
  let desde = 0;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '(' || c === '[' || c === '{') nivel++;
    else if (c === ')' || c === ']' || c === '}') nivel--;
    else if (nivel === 0 && texto.startsWith(separador, i)) { out.push(texto.slice(desde, i)); i += separador.length - 1; desde = i + 1; }
  }
  out.push(texto.slice(desde));
  return out.map((p) => p.trim());
}

/** El lado derecho de una asignación que empieza en `desde`: hasta el `;` o el salto de línea que queda afuera de todo. */
function ladoDerecho(texto, desde) {
  let nivel = 0;
  let q = null;
  const hasta = Math.min(texto.length, desde + 4096);
  for (let i = desde; i < hasta; i++) {
    const c = texto[i];
    if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
    if (c === '"' || c === "'" || c === '`') q = c;
    else if (c === '(' || c === '[' || c === '{') nivel++;
    else if (c === ')' || c === ']' || c === '}') { if (nivel === 0) return texto.slice(desde, i); nivel--; } else if ((c === ';' || c === '\n') && nivel === 0) return texto.slice(desde, i);
  }
  return texto.slice(desde, hasta);
}

const TOPE_DE_ARMADAS = 400;
// la marca de una ruta armada con una parte sin leer: lo de antes es una carpeta conocida (rutasArmadasDelGuion)
const SIN_LEER = '\u0000…';
// la carpeta de una ruta; la de una marcada, la de su parte conocida, y sigue marcada
const subir = (x) => (x.includes(SIN_LEER) ? path.dirname(x.slice(0, x.indexOf(SIN_LEER))) + SIN_LEER : path.dirname(x));

/**
 * Los archivos que un guion puede alcanzar debajo de cada carpeta de `raices` por los nombres que trae escritos: se baja
 * sólo por las carpetas cuyo nombre aparece en `texto` y cuenta cada archivo que hay ahí y también está nombrado. Una
 * raíz que no es una carpeta cuenta ella misma; con más carpetas que el tope, cuentan las raíces: lo que no se terminó de
 * mirar no pasa callado (T-1714).
 */
function bajarPorNombres(texto, raices) {
  const nombres = namesIn(texto);
  // una carpeta que no se deja listar cuenta ella misma
  const cerradas = [];
  const listar = (carpeta) => {
    try { return fs.readdirSync(carpeta, { withFileTypes: true }); } catch (e) { if (!['ENOENT', 'ENOTDIR'].includes(e.code)) cerradas.push(carpeta); return []; }
  };
  // un `..` nombrado puede subir uno desde la carpeta conocida
  const desde = raices.filter(esCarpeta).flatMap((r) => (nombres.has('..') ? [r, path.dirname(r)] : [r]));
  const hay = descendByNames(nombres, desde, raices, listar);
  return [...new Set([...raices.filter((r) => !esCarpeta(r)), ...hay, ...cerradas])];
}

// los nombres escritos entre comillas o barras, en minúsculas: en Mac y Windows `Scripts/Hooks` es la misma carpeta
const namesIn = (texto) => new Set([...String(texto).matchAll(/(?<=['"`/\\])[\w.@+-]+(?=['"`/\\])/g)].map((m) => m[0].toLowerCase()));

/** Los archivos nombrados que hay bajando de `desde` sólo por carpetas nombradas. Con más del tope, cuentan `raices`. */
function descendByNames(nombres, desde, raices, listar) {
  const hay = new Set();
  const vistas = new Set();
  const pendientes = [...desde];
  while (pendientes.length) {
    const carpeta = pendientes.pop();
    const real = realPath(carpeta) || carpeta;
    if (vistas.has(real)) continue;
    if (vistas.size >= TOPE_DE_CARPETAS) { for (const r of raices) hay.add(r); break; }
    vistas.add(real);
    for (const e of listar(carpeta)) {
      if (!nombres.has(e.name.toLowerCase())) continue;
      const p = path.join(carpeta, e.name);
      if (e.isDirectory() || (e.isSymbolicLink() && esCarpeta(p))) pendientes.push(p); else hay.add(p);
    }
  }
  return [...hay];
}
// lo que da la carpeta desde donde corre el guion, y lo que da la raíz de su repo
const CARPETA_DE_TRABAJO = /^(?:process\.cwd\(\)|process\.env\.PWD|os\.getcwd\(\)|(?:pathlib\.)?Path\.cwd\(\)|(['"])\.\1)$/;
const PIDE_LA_RAIZ = /\brev-parse\b[^)]*--show-toplevel/;
const UNE_RUTAS = /^(?:(?:os\.)?path(?:\.posix)?\.(?:join|resolve)|(?:pathlib\.)?Path)\s*\(/;
const ENVUELVE = /^(?:path\.normalize|String|str|os\.path\.(?:abspath|expanduser|realpath|normpath)|os\.fspath|fs\.realpathSync|path\.dirname|os\.path\.dirname)\s*\(/;
const EL_GUION = /^(?:__file__|__filename|import\.meta\.filename)$/;
// el final de un texto que está adentro de una llamada que parece escribir, con lo que va antes en sus argumentos
const PARECE_ESCRIBIR = /\b(?:write|append|create\w*Stream|rename|copy|replace|move|open|unlink|rm|truncate|symlink|link|chmod|Set-Content|Out-File|Add-Content)\w*\s{0,8}\((?:[^()]|\((?:[^()]|\([^()]{0,200}\)){0,200}\)){0,300}$/i;
const CARPETA_DEL_GUION = /^(?:__dirname|(?:os\.path\.dirname|path\.dirname)\(\s*(?:os\.path\.(?:abspath|realpath)\(\s*)?(?:__file__|__filename)\s*\)?\s*\))$/;

/**
 * Los bloques de llaves de un guion de JavaScript, `[abre, cierra]` por cada `{…}` (sin los de las plantillas), o null si
 * no se pueden contar bien: una cadena, un comentario o una expresión regular que no cierra, o llaves que no cierran.
 * Sin bloques, el lector de rutas no mira alcances y junta todos los valores de un nombre, como antes (T-1760). La lista
 * trae también `textos`: los tramos `[desde, hasta]` de las cadenas y del texto de las plantillas, en orden.
 */
function bloquesDe(texto) {
  const s = String(texto);
  const bloques = [];
  const textos = [];
  // lo abierto: 'b' una llave de bloque (con dónde abre), 't' el `${` de una plantilla
  const pila = [];
  // el último carácter con sentido: decide si una barra abre una expresión regular o es una división
  let previo = '';
  let palabra = '';
  // un blanco termina la palabra (`else return` no es `elsereturn`), sin olvidarla: decide si una barra abre una regex
  let cortada = false;
  const REGEX_DESPUES = /[(,=:[!&|?{};+*%<>~^-]/;
  const PALABRAS_ANTES_DE_REGEX = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'yield', 'await', 'instanceof']);
  // desde adentro de una plantilla hasta su cierre o un `${`: dónde sigue, o -1 si no cierra
  const plantilla = (i) => {
    for (let j = i; j < s.length; j++) {
      const c = s[j];
      if (c === '\\') { j++; continue; }
      if (c === '`') { textos.push([i, j]); return { fin: j + 1 }; }
      if (c === '$' && s[j + 1] === '{') { textos.push([i, j]); pila.push({ t: 't' }); return { fin: j + 2, abierta: true }; }
    }
    return { fin: -1 };
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { cortada = true; continue; }
    if (c === '/' && s[i + 1] === '/') { const n = s.indexOf('\n', i); if (n < 0) break; i = n; continue; }
    if (c === '/' && s[i + 1] === '*') { const n = s.indexOf('*/', i + 2); if (n < 0) return null; i = n + 1; continue; }
    if (c === "'" || c === '"') {
      let j = i + 1;
      for (; j < s.length && s[j] !== c; j++) { if (s[j] === '\\') j++; else if (s[j] === '\n') return null; }
      if (j >= s.length) return null;
      textos.push([i, j]);
      i = j; previo = c; palabra = ''; continue;
    }
    if (c === '`') {
      const p = plantilla(i + 1);
      if (p.fin < 0) return null;
      i = p.fin - 1; previo = p.abierta ? '{' : '`'; palabra = ''; continue;
    }
    if (c === '/' && (previo === '' || REGEX_DESPUES.test(previo) || PALABRAS_ANTES_DE_REGEX.has(palabra))) {
      let j = i + 1;
      let clase = false;
      for (; j < s.length; j++) {
        const d = s[j];
        if (d === '\\') { j++; continue; }
        if (d === '\n') return null;
        if (d === '[') clase = true; else if (d === ']') clase = false; else if (d === '/' && !clase) break;
      }
      if (j >= s.length) return null;
      i = j; previo = '/'; palabra = ''; continue;
    }
    // una barra leída como división que podría ser una regex (después de un `)` o de una palabra): si en el mismo renglón
    // hay otra barra con una llave o una comilla en el medio, no se sabe cuál es, y no se cuentan bloques
    if (c === '/' && /^[^\n/]*[{}'"`][^\n/]*\//.test(s.slice(i + 1, i + 2000))) return null;
    if (c === '{') pila.push({ t: 'b', abre: i });
    else if (c === '}') {
      const tope = pila.pop();
      if (!tope) return null;
      if (tope.t === 't') {
        const p = plantilla(i + 1);
        if (p.fin < 0) return null;
        i = p.fin - 1; previo = p.abierta ? '{' : '`'; palabra = ''; continue;
      }
      bloques.push([tope.abre, i]);
    }
    palabra = /[\w$]/.test(c) ? (/[\w$]/.test(previo) && !cortada ? palabra : '') + c : '';
    cortada = false;
    previo = c;
  }
  if (pila.length) return null;
  return Object.assign(bloques.sort((a, b) => a[0] - b[0]), { textos });
}

/**
 * Las rutas que un guion corrido por nombre puede escribir y que no están enteras en el comando ni en su texto (T-1462):
 * el destino armado desde un argumento, la carpeta de trabajo o la carpeta del guion (`path.join(process.argv[2],
 * 'scripts', 'x.json')`, `root + '/x'`, `os.path.join(os.getcwd(), …)`), siguiendo las variables, los bucles sobre una
 * lista escrita y el parámetro de una función propia. Con `sinSaber` (un destino que no se termina de leer), también
 * cada argumento como lo deja el shell: `"$PWD"` y `$(pwd)` son la carpeta desde donde corre. Lo que arranca de algo
 * que no se lee (una carpeta temporal, lo que devuelve una función) no cuenta: no se adivina dónde cae. Lo que arranca en
 * una carpeta conocida y sigue con un pedazo que no se lee cuenta lo que hay debajo y el guion nombra (T-1714). Cada
 * nombre vale lo que se le asigna en el bloque desde donde se escribe (T-1760).
 */
function rutasArmadasDelGuion(g, aqui, cmd, sinSaber, escapes = /\\[\\/]/.test(String(g.texto || ''))) {
  if (escapes === true) return [...new Set([...rutasArmadasDelGuion(g, aqui, cmd, sinSaber, false), ...rutasArmadasDelGuion(g, aqui, cmd, sinSaber, 'leídas')])];
  const W = require('./bash-gate-words.js');
  const T = require('./bash-gate-targets.js');
  const texto = String(g.texto || '');
  const raiz = raizOLaMisma(aqui);
  const resolver = (v) => resolveTarget(v, aqui, process.platform, { homeVariable: true });
  const deArgumento = (a) => {
    if (a == null) return null;
    // el argumento llega como lo parte el lector de guiones: a una sustitución le puede faltar su cierre (`$(pwd`)
    const v = String(a).replace(/^(?:\$\{?PWD\}?|\$\(pwd(?:[ \t]+-[LP])?\)?|`pwd`?)(?=[\\/]|$)/, aqui);
    if (PIDE_LA_RAIZ.test(v) && /^(?:\$\([^()]*\)?|`[^`]*`?)$/.test(v)) return [raiz];
    const r = resolver(String(expandirRuta(cmd, v).valor ?? v));
    return /[$`]/.test(r) ? null : [r];
  };
  const out = new Set();
  // `sinSaber === 'archivos'`: el destino es un valor tal cual (guionEscribeSoloValores), y una carpeta con algo adentro
  // no puede serlo (T-1937)
  if (sinSaber) for (const a of g.argv) for (const r of deArgumento(a) || []) if (sinSaber !== 'archivos' || !require('./bash-gate-script-values.js').carpetaConAlgo(r)) out.add(r);
  if (!texto) return [...out];
  // las carpetas conocidas de las rutas con una parte sin leer
  const bajadas = new Set();
  const python = /^python|^pypy/i.test(path.basename(String(g.interprete || '')));
  // un tope que corta deja rutas sin armar: se anota, y al final cuenta como una lectura que no terminó
  let cortado = false;
  const producto = (a, b, pegar) => {
    const r = [];
    for (const x of a) for (const y of b) { if (r.length >= TOPE_DE_ARMADAS) { cortado = true; return r; } r.push(pegar(x, y)); }
    return r;
  };
  const union = (listas) => {
    const u = [...new Set(listas.filter(Boolean).flat())];
    if (u.length > TOPE_DE_ARMADAS) cortado = true;
    return u.length ? u.slice(0, TOPE_DE_ARMADAS) : null;
  };
  // todas las partes se leen, o no se sabe: una parte sin leer puede llevar el destino a cualquier lado. Uniendo rutas,
  // lo leído antes de la parte sin leer es una carpeta conocida: el destino puede ser cualquier cosa de ahí para abajo, y
  // la ruta queda marcada (`SIN_LEER`) para contar lo que hay debajo y el guion nombra (T-1714). Si la primera no se lee,
  // no se sabe de dónde arranca: no cuenta
  const encadenar = (partes, pegar, ver, { bajar = false } = {}) => {
    let acc = null;
    for (const p of partes) {
      const v = ver(p);
      if (!v) return bajar && acc ? acc.map((x) => (x.includes(SIN_LEER) ? x : x + SIN_LEER)) : null;
      acc = acc ? producto(acc, v, pegar) : v;
    }
    return acc;
  };
  // los argumentos de una unión con los desparramados abiertos: `...'a/b'.split('/')` es la ruta `a/b`, y `...['a', 'b']`
  // son sus pedazos. Otro desparramado queda como está, y no se lee
  const abiertos = (args) => args.flatMap((a) => {
    const d = /^\.\.\.\s*([\s\S]+)$/.exec(String(a).trim());
    if (!d) return [a];
    const cortada = /^([\s\S]+?)\s*\.\s*split\(\s*(?:'\/'|"\/"|path\.sep)\s*\)$/.exec(d[1].trim());
    if (cortada) return [cortada[1]];
    const lista = /^\[([\s\S]*)\]$/.exec(d[1].trim());
    return lista ? partirAfuera(lista[1], ',').filter(Boolean) : [a];
  });
  // `path.resolve`, `os.path.join` y `Path(…)` arrancan de nuevo en un pedazo absoluto; `path.join` de Node lo pega
  const unir = (a, b) => (path.isAbsolute(b) ? b : path.join(a, b));
  const pegarSiempre = (a, b) => path.join(a, b);
  // los argumentos del guion desde el lugar `desde` (`process.argv.slice(2)`, `sys.argv[1:]`): cualquiera de ellos
  const argumentosDesde = (desde) => union(g.argv.slice(Math.max(0, desde)).map(deArgumento));
  // `receptor.metodo(argumentos)` cuando la llamada cierra la expresión: `{ receptor, metodo, dentro }`, o null
  const ultimaLlamada = (e) => {
    if (!e.endsWith(')')) return null;
    let nivel = 0;
    let q = null;
    let abre = -1;
    for (let i = 0; i < e.length; i++) {
      const c = e[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'" || c === '`') q = c;
      else if (c === '(' || c === '[' || c === '{') { if (nivel === 0 && c === '(') abre = i; nivel++; } else if (c === ')' || c === ']' || c === '}') nivel--;
    }
    const m = abre > 0 && /^([\s\S]+)\.[ \t]*([A-Za-z_]\w*)$/.exec(e.slice(0, abre).trim());
    return m ? { receptor: m[1], metodo: m[2], dentro: e.slice(abre + 1, -1) } : null;
  };
  const valores = (expr, nivel, viendo, donde = null) => {
    let e = String(expr || '').trim();
    if (!e) return null;
    if (nivel > 10) { cortado = true; return null; }
    while (e[0] === '(' && e.endsWith(')') && W.primerArgumento(e, 1).fin === e.length - 1) e = e.slice(1, -1).trim();
    const ver = (x) => valores(x, nivel + 1, viendo, donde);
    // un texto fijo; con barras escapadas (`'C:\\Users\\x'`; en Python `\/` no lo es) se lee sin y con ellas (arriba)
    const lit = (escapes === false ? /^(['"])((?:(?!\1)[^\\\n])*)\1$/ : python ? /^(['"])((?:\\\\|(?!\1)[^\\\n])*)\1$/ : /^(['"])((?:\\[\\/]|(?!\1)[^\\\n])*)\1$/).exec(e);
    const suValor = lit && lit[2].replace(/\\([\\/])/g, '$1');
    if (lit && (suValor === lit[2] || path.isAbsolute(suValor))) return [suValor];
    if (CARPETA_DE_TRABAJO.test(e)) return [aqui];
    if (CARPETA_DEL_GUION.test(e)) return [path.dirname(g.archivo)];
    // el guion mismo: `Path(__file__)`, `os.path.abspath(__file__)`, `__filename` (T-1724)
    if (EL_GUION.test(e)) return [g.archivo];
    if (PIDE_LA_RAIZ.test(e)) return [raiz];
    // `g.argv` son los argumentos del guion, sin él: `process.argv[2]` y `sys.argv[1]` son el primero
    const arg = /^(process|sys)\.argv\[(\d+)\]$/.exec(e);
    if (arg) return deArgumento(g.argv[Number(arg[2]) - (arg[1] === 'sys' ? 1 : 2)]);
    const varios = /^(?:process\.argv\.slice\((\d+)\)|sys\.argv\[(\d+):\])$/.exec(e);
    if (varios) return argumentosDesde(varios[1] != null ? Number(varios[1]) - 2 : Number(varios[2]) - 1);
    // `a || b`, `a ?? b`, `a or b`: cualquiera de las dos
    for (const sep of ['||', '??', ' or ']) {
      const partes = partirAfuera(e, sep);
      if (partes.length > 1) return union(partes.map(ver));
    }
    // `c ? a : b` y `a if c else b`: cualquiera de las dos salidas
    const pregunta = partirAfuera(e, '?');
    const salidas = pregunta.length === 2 && !pregunta[1].startsWith('.') ? partirAfuera(pregunta[1], ':') : [];
    if (salidas.length === 2) return union(salidas.map(ver));
    const condicion = python ? partirAfuera(e, ' if ') : [];
    if (condicion.length === 2 && partirAfuera(condicion[1], ' else ').length === 2) return union([ver(condicion[0]), ver(partirAfuera(condicion[1], ' else ')[1])]);
    // una plantilla: sus pedazos escritos y lo que lleva entre `${…}`
    if (e[0] === '`' && e.endsWith('`') && !e.slice(1, -1).includes('`')) {
      const partes = [];
      const cuerpo = e.slice(1, -1);
      let desde = 0;
      for (const m of cuerpo.matchAll(/\$\{([^{}]*)\}/g)) {
        if (m.index > desde) partes.push({ escrito: cuerpo.slice(desde, m.index) });
        partes.push({ expr: m[1] });
        desde = m.index + m[0].length;
      }
      if (desde < cuerpo.length) partes.push({ escrito: cuerpo.slice(desde) });
      return encadenar(partes, (a, b) => a + b, (p) => (p.expr === undefined ? [p.escrito] : ver(p.expr)));
    }
    const suma = partirAfuera(e, '+');
    if (suma.length > 1) return encadenar(suma, (a, b) => a + b, ver);
    if (python) {
      const barras = partirAfuera(e, '/');
      if (barras.length > 1) return encadenar(barras, unir, ver, { bajar: true });
    }
    const lista = /^\[([\s\S]*)\]$/.exec(e);
    if (lista) return union(partirAfuera(lista[1], ',').filter(Boolean).map(ver));
    // `ruta.joinpath('a', 'b')` y `texto.concat('/a')`: el receptor y lo que se le agrega
    const llamada = ultimaLlamada(e);
    if (llamada && (llamada.metodo === 'joinpath' || llamada.metodo === 'concat')) {
      const args = abiertos(partirAfuera(llamada.dentro, ',').filter(Boolean));
      return args.length ? encadenar([llamada.receptor, ...args], llamada.metodo === 'concat' ? (a, b) => a + b : unir, ver, { bajar: llamada.metodo === 'joinpath' }) : null;
    }
    const une = UNE_RUTAS.exec(e);
    if (une && e.endsWith(')')) {
      const args = W.argumentosDeLlamada(e, une[0].length);
      return args && args.length ? encadenar(abiertos(args), /^path(?:\.posix)?\.join/.test(une[0]) ? pegarSiempre : unir, ver, { bajar: true }) : null;
    }
    const envuelve = ENVUELVE.exec(e);
    if (envuelve && e.endsWith(')')) {
      const args = W.argumentosDeLlamada(e, envuelve[0].length);
      if (!args || args.length !== 1) return null;
      const v = ver(args[0]);
      return v && /dirname/.test(envuelve[0]) ? v.map(subir) : v;
    }
    const metodo = /^([\s\S]+)\.(?:trim|toString|strip|rstrip|resolve|absolute|decode)\(\s*\)$/.exec(e);
    if (metodo) return ver(metodo[1]);
    // la carpeta de una ruta de pathlib: `p.parent` sube una, `p.parents[1]` dos (T-1724)
    const padre = /^([\s\S]+)\.(?:parent|parents\[[ \t]*(\d+)[ \t]*\])$/.exec(e);
    if (padre) {
      const v = ver(padre[1]);
      return v && v.map((x) => { let d = x; for (let k = 0; k <= Number(padre[2] || 0); k++) d = subir(d); return d; });
    }
    if (!/^\$?[A-Za-z_][\w$]*$/.test(e)) return null;
    if (fijos.has(e)) return fijos.get(e);
    if (viendo.has(e)) { cortes++; return null; }
    // cada nombre se busca una vez en el guion: un guion largo con muchos destinos no lo recorre por cada uno. Lo que
    // se cortó por un nombre que se nombra a sí mismo no se guarda: preguntado desde otro lado da otra cosa
    // el valor de un nombre depende de qué asignaciones se ven desde ahí: se guarda por nombre y por esas asignaciones
    const clave = `${e}@${visibles(e, donde).join(',')}`;
    if (porNombre.has(clave)) return porNombre.get(clave);
    const antes = cortes;
    const r = deUnNombre(e, nivel, viendo, donde);
    if (cortes === antes) porNombre.set(clave, r);
    return r;
  };
  const porNombre = new Map();
  const fijos = new Map();
  let cortes = 0;
  // Los alcances (T-1760): un `const` o un `let` vale sólo adentro de su bloque, la variable de un `for (const x of …)`
  // sólo en ese for, y el parámetro de una función propia sólo en su cuerpo. Sin esto, una prueba que en un caso sólo
  // compara la ruta del registro de aprobaciones (`for (const f of ['/home/u/.tycon/state/owner-approvals/s.jsonl'])`)
  // y en otro escribe su propia `f` frenaba como si escribiera el registro. Lo que no se sabe (Python, llaves que no
  // cierran, una asignación sin `const` ni `let`) se ve desde todos lados, como antes: del lado seguro
  const bloques = python ? null : bloquesDe(texto);
  const bloqueDe = (i) => {
    let mejor = null;
    for (const b of bloques || []) { if (b[0] > i) break; if (b[1] > i && (!mejor || b[0] > mejor[0])) mejor = b; }
    return mejor;
  };
  const alcanceDeDeclaracion = (i) => {
    if (!bloques || !/(?:^|[^\w$.])(?:const|let)[ \t]+$/.test(texto.slice(Math.max(0, i - 16), i))) return null;
    return bloqueDe(i);
  };
  // el cuerpo de lo que empieza en `inicio` y sigue en `desde` (después de la cabecera o de `=>`): de `inicio` al cierre de
  // su bloque, o el bloque de afuera si no tiene llaves
  const cuerpoDesde = (desde, inicio) => {
    if (!bloques) return null;
    let j = desde;
    while (j < texto.length && /[\s)]/.test(texto[j])) j++;
    if (texto.startsWith('=>', j)) { j += 2; while (j < texto.length && /\s/.test(texto[j])) j++; }
    const abre = texto[j] === '{' ? j : texto[j - 1] === '{' ? j - 1 : -1;
    const b = abre >= 0 && bloques.find((x) => x[0] === abre);
    return b ? [inicio, b[1]] : bloqueDe(inicio);
  };
  const alcanceDelFor = (i) => {
    if (!bloques) return null;
    const abre = texto.indexOf('(', i);
    if (abre < 0) return null;
    let nivel = 0;
    let q = null;
    for (let j = abre; j < texto.length; j++) {
      const c = texto[j];
      if (q) { if (c === '\\') j++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'" || c === '`') q = c;
      else if (c === '(') nivel++;
      else if (c === ')') { nivel -= 1; if (nivel === 0) return cuerpoDesde(j + 1, i); }
    }
    return null;
  };
  // si la posición `i` está adentro de una cadena o del texto de una plantilla (búsqueda binaria: los tramos van en orden)
  const enUnTexto = (i) => {
    const t = (bloques && bloques.textos) || [];
    let a = 0;
    let b = t.length - 1;
    while (a <= b) {
      const k = (a + b) >> 1;
      if (t[k][1] < i) a = k + 1; else if (t[k][0] > i) b = k - 1; else return true;
    }
    return false;
  };
  const seVeDesde = (h, donde) => !h.alcance || donde == null || (donde >= h.alcance[0] && donde <= h.alcance[1]);
  // las asignaciones de `e` que se ven desde `donde`, por su orden: la clave de lo guardado
  const visibles = (e, donde) => {
    const { hallados, propias } = loDichoDe(e);
    return [...hallados, ...propias].map((h, k) => (seVeDesde(h, donde) ? k : -1)).filter((k) => k >= 0);
  };
  // dónde escribe el guion la expresión `expr`: los lugares donde es lo que escribe una llamada (`writeFileSync(expr, …)`).
  // `completo` es falso si no se sabe si están todos: más de 50, o una aparición adentro de una llamada que parece
  // escribir (`require('fs').writeFile(expr)`, `nodeFs.rename(x, expr)`) que la lectura de escrituras no reconoce. Ahí
  // el nombre se lee también desde ningún lugar, con todos sus valores, como antes
  const dondeSeEscribe = (expr) => {
    if (!bloques) return { lugares: [], completo: true };
    const lugares = [];
    const re = /^\$?[A-Za-z_][\w$]*$/.test(expr) ? new RegExp(`(?<![\\w$.])${escRe(expr)}(?![\\w$])`, 'g') : new RegExp(escRe(expr), 'g');
    for (const m of texto.matchAll(re)) {
      const previo = texto.slice(Math.max(0, m.index - 400), m.index);
      if (escribeAhi(previo, texto.slice(m.index + m[0].length, m.index + m[0].length + 120))) lugares.push(m.index);
      else {
        // lo de adentro de las comillas, cambiado por blancos del mismo largo: la llamada se ubica en el texto
        const llamada = PARECE_ESCRIBIR.exec(previo.replace(/'[^'\n]*'|"[^"\n]*"/g, (q) => q[0] + ' '.repeat(q.length - 2) + q[0]));
        // la que está escrita adentro de un texto (el comando de ejemplo de una prueba) no corre
        if (llamada && !enUnTexto(m.index - previo.length + llamada.index)) return { lugares, completo: false };
      }
      if (lugares.length >= 50) return { lugares, completo: false };
    }
    return { lugares, completo: true };
  };
  // Lo que se busca en el texto entero se busca una vez y se guarda: las funciones del guion, las llamadas a cada una, los
  // desempaquetados de los argumentos y, por nombre, los lugares que le dan un valor. El valor de un nombre puede
  // cambiar según desde dónde se lo pregunta (un ciclo cortado) y se calcula de nuevo; dónde está escrito, no. Sin esto,
  // un guion de 500 KB con 160 nombres se recorría entero miles de veces y el freno tardaba 20 s
  const guardado = (mapa, clave, leer) => { if (!mapa.has(clave)) mapa.set(clave, leer()); return mapa.get(clave); };
  const delTexto = new Map();
  const funcionesDelGuion = () => guardado(delTexto, 'funciones', () => [
    ...texto.matchAll(/(?:function|def)[ \t]+([A-Za-z_$][\w$]*)[ \t]*\(([^()]*)\)/g),
    ...texto.matchAll(/(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*=[ \t]*(?:async[ \t]+)?(?:function[ \t]*)?\(([^()]*)\)[ \t]*(?:=>|\{)/g),
    ...texto.matchAll(/(?:const|let|var)[ \t]+([A-Za-z_$][\w$]*)[ \t]*=[ \t]*(?:async[ \t]+)?([A-Za-z_$][\w$]*)[ \t]*=>/g),
  ].map((f) => ({ nombre: f[1], parametros: f[2].split(',').map((x) => x.trim().replace(/[ \t]*[=:][\s\S]*$/, '')), alcance: cuerpoDesde(f.index + f[0].length, f.index) })));
  // un desempaquetado de los argumentos: `const [, , root] = process.argv`, `[a, root] = process.argv.slice(2)`,
  // `_, root = sys.argv`
  const desempaquetados = () => guardado(delTexto, 'desempaquetados', () => [...texto.matchAll(/(?:\[([\w$,\s]{0,400})\]|(?:^|\n)[ \t]*(\w[\w \t]{0,200}(?:,[\w \t]{0,200}){1,16}))[ \t]{0,8}=(?!=)[ \t]*(?:process\.argv(?:\.slice\((\d+)\))?|sys\.argv(?:\[(\d+):\])?)[ \t]*(?=[;\n]|$)/g)]
    .map((m) => ({ nombres: String(m[1] != null ? m[1] : m[2]).split(',').map((x) => x.trim()), primero: Number(m[3] || m[4] || 0) - (/sys\.argv/.test(m[0]) ? 1 : 2) })));
  // los nombres que recibe la función de un `forEach`, `map`, `filter`, `some` o `every`: la búsqueda de su lista es la más
  // cara (mira cada `[` del texto), y sólo se hace para ellos
  const recorridosPorFuncion = () => guardado(delTexto, 'recorridos', () => new Set([...texto.matchAll(/\.[ \t]*(?:forEach|map|filter|some|every)[ \t]*\([ \t]*(?:async[ \t]+)?(?:\([ \t]*)?(\$?[A-Za-z_][\w$]*)[ \t]*[,)=]/g)].map((m) => m[1])));
  const llamadas = new Map();
  const llamadasA = (funcion) => guardado(llamadas, funcion, () => [...texto.matchAll(new RegExp(`(?<!(?:function|def)[ \\t]+)(?<![\\w$.])${escRe(funcion)}[ \\t]*\\(`, 'g'))]
    .map((c) => ({ args: W.argumentosDeLlamada(texto, c.index + c[0].length), pos: c.index })));
  const dichos = new Map();
  // `{ hallados, propias }`: los lugares del guion que le dan un valor a `e`, en orden. Cada hallado es una expresión por
  // leer (`expr`) o un valor ya leído (`valor`)
  const loDichoDe = (e) => guardado(dichos, e, () => {
    const n = escRe(e);
    const hallados = [];
    // cada `nombre = …` del guion (también con `const`, `let`, `var`). El que se nombra a sí mismo
    // (`d = path.join(d, 'scripts')`) se lee después, con lo que el nombre ya valía
    const propias = [];
    const seNombra = new RegExp(`(?<![\\w$.])${n}(?![\\w$])`);
    for (const m of texto.matchAll(new RegExp(`(?<![\\w$.])${n}[ \\t]*(?::[^=\\n;:]+)?=(?![=>])[ \\t]*`, 'g'))) {
      const derecho = ladoDerecho(texto, m.index + m[0].length);
      if (derecho.length >= 4096) cortado = true;
      const dicho = { expr: derecho, pos: m.index + m[0].length, alcance: alcanceDeDeclaracion(m.index) };
      // sin lo escrito entre comillas: `out = path.join(root, 'out')` no se nombra a sí misma
      if (seNombra.test(derecho.replace(/(['"])(?:\\.|(?!\1)[^\\\n])*\1/g, "''"))) propias.push(dicho); else hallados.push(dicho);
    }
    for (const d of desempaquetados()) {
      const k = d.nombres.indexOf(e);
      if (k >= 0) hallados.push({ valor: deArgumento(g.argv[k + d.primero]) });
    }
    // la variable de un bucle o de un `forEach`/`map` sobre una lista: cada elemento
    for (const m of texto.matchAll(new RegExp(`\\bfor[ \\t]*\\(?[ \\t]*(?:const[ \\t]+|let[ \\t]+|var[ \\t]+)?${n}[ \\t]+(?:in|of)[ \\t]+`, 'g'))) {
      const recorrido = ladoDerecho(texto, m.index + m[0].length);
      if (recorrido.length >= 4096) cortado = true;
      hallados.push({ expr: recorrido.replace(/[:{][\s\S]*$/, ''), pos: m.index, alcance: /\b(?:const|let)\b/.test(m[0]) ? alcanceDelFor(m.index) : null });
    }
    if (recorridosPorFuncion().has(e)) for (const m of texto.matchAll(new RegExp(`(\\[[^\\]]{0,2000}\\]|(?<![\\w$])[A-Za-z_$][\\w$]*)[ \\t\\n]*\\.[ \\t]*(?:forEach|map|filter|some|every)[ \\t]*\\([ \\t]*(?:async[ \\t]+)?(?:\\([ \\t]*)?${n}[ \\t]*[,)=]`, 'g'))) hallados.push({ expr: m[1], pos: m.index });
    // el parámetro de una función propia: lo que le pasa cada llamada en ese lugar
    for (const f of funcionesDelGuion()) {
      const k = f.parametros.indexOf(e);
      if (k < 0) continue;
      for (const { args, pos } of llamadasA(f.nombre)) if (args && args[k] != null) hallados.push({ expr: args[k], pos, alcance: f.alcance });
    }
    return { hallados, propias };
  });
  const deUnNombre = (e, nivel, viendo, donde) => {
    const dentro = new Set([...viendo, e]);
    // cada asignación se lee desde su lugar: los nombres de su lado derecho valen lo que se ve desde ahí
    const mas = (h) => valores(h.expr, nivel + 1, dentro, h.pos ?? donde);
    const todo = loDichoDe(e);
    const hallados = todo.hallados.filter((h) => seVeDesde(h, donde));
    const propias = todo.propias.filter((h) => seVeDesde(h, donde));
    let acc = union(hallados.map((h) => (h.expr === undefined ? h.valor : mas(h))));
    // sin otra asignación de dónde partir, las que parecían nombrarse a sí mismas se leen como cualquiera: el nombre
    // podía estar en un texto de una plantilla (`out = \`${root}/out\``)
    if (!acc && propias.length) return union(propias.map(mas));
    // hasta tres vueltas: cada una suma lo que agrega una asignación que parte de lo anterior
    for (let vuelta = 0; acc && propias.length && vuelta < 3; vuelta++) {
      fijos.set(e, acc);
      const mas2 = union([acc, ...propias.map(mas)]);
      fijos.delete(e);
      if (mas2.length === acc.length) break;
      if (vuelta === 2) cortado = true;
      acc = mas2;
    }
    return acc;
  };
  // una lectura que falla o que un tope corta cuenta como un destino que no se lee: puede ser la carpeta desde donde
  // corre o cada argumento
  const sinTerminar = () => {
    out.add(aqui);
    for (const a of g.argv) for (const r of deArgumento(a) || []) out.add(r);
  };
  try {
    const pendientes = T.destinosArmados('', [{ script: texto, argv: g.argv }]).filter((a) => !a.literal && !a.literales).map((a) => a.expr);
    // python: `p.write_text(…)` con `p` armada más arriba. Se busca desde la llamada hacia atrás: desde el nombre, un
    // texto largo sin blancos se recorre una vez por letra
    for (const m of texto.matchAll(/\.[ \t]*write_(?:text|bytes)[ \t]*\(/g)) {
      const previo = texto.slice(Math.max(0, m.index - 400), m.index).replace(/[ \t]+$/, '');
      // el receptor es una llamada o un paréntesis (`Path(a, 'x')`, `(root / 'x')`, `root.joinpath('x')`): desde su
      // cierre hacia atrás hasta donde abre, con el nombre que lleva delante
      let desde = previo.length;
      while (desde > 0 && previo[desde - 1] === ')') {
        let nivel = 0;
        let i = desde - 1;
        for (; i >= 0; i--) {
          if (previo[i] === ')') nivel++;
          else if (previo[i] === '(') { nivel -= 1; if (nivel === 0) break; }
        }
        if (i < 0) { desde = -1; break; }
        desde = i;
        while (desde > 0 && /[\w.]/.test(previo[desde - 1])) desde--;
      }
      if (desde < 0) { cortado = true; continue; }
      if (desde === previo.length) while (desde > 0 && /[\w.]/.test(previo[desde - 1])) desde--;
      const receptor = previo.slice(desde).replace(/^\.+/, '');
      if (/^[A-Za-z_(]/.test(receptor)) pendientes.push(receptor);
    }
    const distintos = [...new Set(pendientes)];
    if (distintos.length > 200) cortado = true;
    for (const expr of distintos.slice(0, 200)) {
      // desde cada lugar donde se escribe: un nombre vale lo que se ve desde ahí. Si no se halla ninguno, desde ningún
      // lugar: todos sus valores, como antes
      // dos lugares en el mismo bloque ven las mismas asignaciones: se lee una vez por bloque (un guion con miles de
      // llamadas iguales no lee la expresión miles de veces)
      const porBloque = new Map();
      const escrito = dondeSeEscribe(expr);
      for (const p of escrito.lugares) { const b = bloqueDe(p); const k = b ? b.join(':') : ''; if (!porBloque.has(k)) porBloque.set(k, p); }
      const lugares = [...porBloque.values()];
      if (!escrito.completo || !lugares.length) lugares.push(null);
      const leidos = union(lugares.map((p) => valores(expr, 0, new Set(), p)));
      for (const v of leidos || []) {
        if (out.size >= TOPE_DE_ARMADAS * 4) { cortado = true; break; }
        // lo marcado como sin leer cuenta lo que hay debajo de la carpeta conocida (abajo)
        const k = v.indexOf(SIN_LEER);
        if (k >= 0) bajadas.add(resolver(v.slice(0, k))); else out.add(resolver(v));
      }
    }
  } catch (e) {
    require('./bash-gate-net.js').logHookError(e);
    sinTerminar();
  }
  if (bajadas.size) for (const r of bajarPorNombres(texto, [...bajadas])) out.add(r);
  if (cortado) sinTerminar();
  return [...out];
}

module.exports = { firmasPorConsola, firmasBorradas, NOMBRA, escRe, rutasQueElLectorNoVe, rutasNombradasEnTexto, graveFueraDelLector, installedHint, valoresQueEscriben, rutasAlcanzadas, rutasArmadasDelGuion };
