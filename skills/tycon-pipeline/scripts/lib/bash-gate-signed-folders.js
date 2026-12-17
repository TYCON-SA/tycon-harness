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
const { BORRA_O_MUEVE, PREFIJO, expandirLlaves, nativePath, palabras } = require('./bash-gate-words.js');
const { expandirComodin, nombreDeComando, palabrasEnteras, resolveTarget, sinPalabrasDelShell } = require('./bash-gate-expansions.js');
const { carpetasDeLosCdDeConstancias, origenesMovidos, quitarCuerposDeHeredoc, tramos } = require('./bash-gate-targets.js');
const { comandosAnidados } = require('./bash-gate-commands.js');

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

const norm = (p) => String(p || '').replace(/\\/g, '/');
// ¿está en el disco? PowerShell toma la barra invertida como separador en cualquier sistema (pwsh en Mac y Linux
// también): fuera de Windows, `.tycon\exemptions` se mira además con la barra común
const existe = (p) => fs.existsSync(p) || (process.platform !== 'win32' && String(p).includes('\\') && fs.existsSync(norm(p)));

/** El tipo de la ruta (una clave de `TIPOS`) si es la carpeta, su archivo viejo o algo adentro; si no, null. */
function tipoDe(abs) {
  const m = ES_DE_UNA_CARPETA.exec(norm(abs));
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
        let i = 1;
        let base = null;
        while (i < words.length && words[i].startsWith('-')) {
          if (words[i] === '-C') { base = base ? `${base}/${words[i + 1]}` : words[i + 1]; i += 2; continue; }
          if (['-c', '--git-dir', '--work-tree', '--namespace'].includes(words[i])) { i += 2; continue; }
          i++;
        }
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
 * hasta 5000. Lo que arma a pedazos no se ve, como en uno chico que el lector no termina de leer.
 */
function rutasNombradasEnTexto(texto) {
  const out = new Set();
  for (const m of String(texto || '').matchAll(/(?:~\/|\.{1,2}\/|\/)?(?:[\w.@+-]+\/)+[\w.@+-]+/g)) {
    out.add(m[0]);
    if (out.size >= 5000) break;
  }
  return [...out];
}

/**
 * La primera ruta grave (por `primeraGrave`) que el comando escribe, borra o mueve por un camino que el lector de destinos
 * no ve, o null. `porNombre`: lo que escriben los guiones corridos por nombre (`{ abs }`) y los que no se leen enteros
 * (`{ g, aqui, escribe }`: cuentan las rutas que nombran a la vista si escriben); `guionesDeShell`, los de shell que corre
 * (de uno grande, las rutas que nombra a la vista: cualquier renglón puede escribir). `dondeCae(raw, carpeta)` da las rutas
 * absolutas donde puede caer un destino crudo.
 */
function graveFueraDelLector({ cmd, cwd, guionesDeShell, porNombre, primeraGrave, dondeCae }) {
  const abs = [];
  const nombradas = (texto, base) => { for (const r of rutasNombradasEnTexto(texto)) abs.push(resolveTarget(r, base, process.platform, { homeVariable: true })); };
  for (const p of porNombre) {
    if (p.abs) abs.push(...p.abs);
    else if (p.escribe) nombradas(p.g.texto, p.aqui);
  }
  for (const g of guionesDeShell) if (g.grande && g.texto) nombradas(g.texto, g.carpeta || cwd);
  const textos = guionesDeShell.filter((g) => !g.grande && g.texto).map((g) => ({ texto: g.texto, carpeta: g.carpeta || null }));
  for (const { raw, carpeta } of rutasQueElLectorNoVe(cmd, cwd, textos)) abs.push(...dondeCae(raw, carpeta));
  return primeraGrave([...new Set(abs)]);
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

module.exports = { firmasPorConsola, firmasBorradas, NOMBRA, escRe, rutasQueElLectorNoVe, rutasNombradasEnTexto, graveFueraDelLector, rutasAlcanzadas };
